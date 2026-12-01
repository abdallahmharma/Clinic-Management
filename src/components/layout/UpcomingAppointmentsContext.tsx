"use client";

import * as React from 'react';
import { format } from 'date-fns';
import type { Appointment } from '@/lib/types';
import { getAppointmentsByDate } from '@/lib/api';
import { isSupabaseConfigured } from '@/lib/supabaseClient';
import { isActiveUpcomingStatus } from '@/lib/appointment-status';

export const APPOINTMENTS_UPDATED_EVENT = 'clinic:appointments-updated';
const STORAGE_KEY_PREFIX = 'clinic_upcoming_hour_dismissed_';

export interface UpcomingHourAppointment {
  appointment: Appointment;
  timeShort: string;
  minutesRemaining: number;
  isDismissed: boolean;
}

interface UpcomingAppointmentsContextValue {
  upcomingWithinHour: UpcomingHourAppointment[];
  pendingNotifications: UpcomingHourAppointment[];
  isLoading: boolean;
  dismissAppointment: (appointmentId: string) => void;
  restoreAppointment: (appointmentId: string) => void;
  dismissAllPending: () => void;
  refreshNow: () => Promise<void>;
}

const UpcomingAppointmentsContext =
  React.createContext<UpcomingAppointmentsContextValue | null>(null);

function getStorageKeyForDate(dateString: string): string {
  return `${STORAGE_KEY_PREFIX}${dateString}`;
}

function readDismissedIdsForDate(dateString: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const key = getStorageKeyForDate(dateString);
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

function writeDismissedIdsForDate(dateString: string, ids: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    const currentKey = getStorageKeyForDate(dateString);
    window.localStorage.setItem(currentKey, JSON.stringify(Array.from(ids)));

    // Clean up older days' dismissal keys so localStorage stays tidy
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(STORAGE_KEY_PREFIX) && k !== currentKey) {
        keysToDelete.push(k);
      }
    }
    for (const k of keysToDelete) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function computeMinutesRemaining(timeStr: string, now: Date): number | null {
  if (!timeStr) return null;
  const parts = timeStr.trim().split(':');
  if (parts.length < 2) return null;

  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }

  const nowMinuteStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    now.getHours(),
    now.getMinutes(),
    0,
    0
  );
  const appointmentTime = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    hours,
    minutes,
    0,
    0
  );

  return Math.round((appointmentTime.getTime() - nowMinuteStart.getTime()) / 60_000);
}

export function formatMinutesRemainingArabic(minutes: number): string {
  if (minutes <= 0) return 'الآن';
  if (minutes === 1) return 'بعد دقيقة واحدة';
  if (minutes === 2) return 'بعد دقيقتين';
  if (minutes >= 3 && minutes <= 10) return `بعد ${minutes} دقائق`;
  return `بعد ${minutes} دقيقة`;
}

export function UpcomingAppointmentsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [now, setNow] = React.useState<Date>(() => new Date());
  const [todayAppointments, setTodayAppointments] = React.useState<Appointment[]>([]);
  const [dismissedIds, setDismissedIds] = React.useState<Set<string>>(() => new Set());
  const [isLoading, setIsLoading] = React.useState(false);

  const todayString = format(now, 'yyyy-MM-dd');
  const activeDateRef = React.useRef<string>(todayString);

  // Sync dismissed IDs whenever date changes (or on initial client mount)
  React.useEffect(() => {
    activeDateRef.current = todayString;
    setDismissedIds(readDismissedIdsForDate(todayString));
  }, [todayString]);

  const fetchTodayAppointments = React.useCallback(async () => {
    if (!isSupabaseConfigured) {
      setTodayAppointments([]);
      return;
    }

    const targetDate = format(new Date(), 'yyyy-MM-dd');
    setIsLoading(true);
    try {
      const list = await getAppointmentsByDate(targetDate);
      setTodayAppointments(list);
    } catch (error) {
      console.warn('Could not refresh upcoming 1-hour appointments:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Fetch on mount & refresh every 60 seconds + on appointment mutation/focus
  React.useEffect(() => {
    fetchTodayAppointments();

    const fetchInterval = window.setInterval(() => {
      setNow(new Date());
      fetchTodayAppointments();
    }, 60_000);

    // Also update clock tick every 30s so minute countdown stays responsive
    const clockInterval = window.setInterval(() => {
      setNow(new Date());
    }, 30_000);

    const handleAppointmentsUpdated = () => {
      setNow(new Date());
      fetchTodayAppointments();
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        setNow(new Date());
        fetchTodayAppointments();
      }
    };

    window.addEventListener(APPOINTMENTS_UPDATED_EVENT, handleAppointmentsUpdated);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(fetchInterval);
      window.clearInterval(clockInterval);
      window.removeEventListener(APPOINTMENTS_UPDATED_EVENT, handleAppointmentsUpdated);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [fetchTodayAppointments]);

  const dismissAppointment = React.useCallback((appointmentId: string) => {
    const dateKey = activeDateRef.current;
    setDismissedIds((prev) => {
      if (prev.has(appointmentId)) return prev;
      const next = new Set(prev);
      next.add(appointmentId);
      writeDismissedIdsForDate(dateKey, next);
      return next;
    });
  }, []);

  const restoreAppointment = React.useCallback((appointmentId: string) => {
    const dateKey = activeDateRef.current;
    setDismissedIds((prev) => {
      if (!prev.has(appointmentId)) return prev;
      const next = new Set(prev);
      next.delete(appointmentId);
      writeDismissedIdsForDate(dateKey, next);
      return next;
    });
  }, []);

  const upcomingWithinHour = React.useMemo<UpcomingHourAppointment[]>(() => {
    const items: UpcomingHourAppointment[] = [];

    for (const appt of todayAppointments) {
      if (appt.date !== todayString) continue;
      if (!isActiveUpcomingStatus(appt.status)) continue;

      const diff = computeMinutesRemaining(appt.time, now);
      if (diff === null || diff < 0 || diff > 60) continue;

      items.push({
        appointment: appt,
        timeShort: appt.time.slice(0, 5),
        minutesRemaining: diff,
        isDismissed: dismissedIds.has(appt.id),
      });
    }

    return items.sort((a, b) => a.minutesRemaining - b.minutesRemaining);
  }, [todayAppointments, todayString, now, dismissedIds]);

  const pendingNotifications = React.useMemo(
    () => upcomingWithinHour.filter((item) => !item.isDismissed),
    [upcomingWithinHour]
  );

  const dismissAllPending = React.useCallback(() => {
    const dateKey = activeDateRef.current;
    setDismissedIds((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const item of upcomingWithinHour) {
        if (!next.has(item.appointment.id)) {
          next.add(item.appointment.id);
          changed = true;
        }
      }
      if (!changed) return prev;
      writeDismissedIdsForDate(dateKey, next);
      return next;
    });
  }, [upcomingWithinHour]);

  const value = React.useMemo<UpcomingAppointmentsContextValue>(
    () => ({
      upcomingWithinHour,
      pendingNotifications,
      isLoading,
      dismissAppointment,
      restoreAppointment,
      dismissAllPending,
      refreshNow: fetchTodayAppointments,
    }),
    [
      upcomingWithinHour,
      pendingNotifications,
      isLoading,
      dismissAppointment,
      restoreAppointment,
      dismissAllPending,
      fetchTodayAppointments,
    ]
  );

  return (
    <UpcomingAppointmentsContext.Provider value={value}>
      {children}
    </UpcomingAppointmentsContext.Provider>
  );
}

export function useUpcomingAppointments() {
  const ctx = React.useContext(UpcomingAppointmentsContext);
  if (!ctx) {
    throw new Error(
      'useUpcomingAppointments must be used within an UpcomingAppointmentsProvider'
    );
  }
  return ctx;
}
