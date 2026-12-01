"use client";

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { format } from 'date-fns';
import type { Appointment } from '@/lib/types';
import { getAppointmentsByDate } from '@/lib/api';
import { isSupabaseConfigured } from '@/lib/supabaseClient';
import { isActiveUpcomingStatus } from '@/lib/appointment-status';
import { useAuth } from './AuthProvider';

export const APPOINTMENTS_UPDATED_EVENT = 'clinic:appointments-updated';
const STORAGE_KEY_PREFIX = 'clinic_upcoming_hour_dismissed_';
const NOTIFIED_STORAGE_KEY_PREFIX = 'clinic_upcoming_hour_notified_';

export type DeviceNotificationStatus =
  | 'unsupported'
  | 'ios_requires_home_screen'
  | 'default'
  | 'granted'
  | 'denied';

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
  notificationStatus: DeviceNotificationStatus;
  isRequestingNotificationPermission: boolean;
  requestNotificationPermission: () => Promise<DeviceNotificationStatus>;
  dismissAppointment: (appointmentId: string) => void;
  restoreAppointment: (appointmentId: string) => void;
  dismissAllPending: () => void;
  refreshNow: () => Promise<void>;
}

const UpcomingAppointmentsContext =
  React.createContext<UpcomingAppointmentsContextValue | null>(null);

function readStringSetForDate(prefix: string, dateString: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const key = `${prefix}${dateString}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

function writeStringSetForDate(
  prefix: string,
  dateString: string,
  ids: Set<string>
): void {
  if (typeof window === 'undefined') return;
  try {
    const currentKey = `${prefix}${dateString}`;
    window.localStorage.setItem(currentKey, JSON.stringify(Array.from(ids)));

    // Clean up older days' keys so localStorage stays tidy
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(prefix) && k !== currentKey) {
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

function detectDeviceNotificationStatus(): DeviceNotificationStatus {
  if (typeof window === 'undefined') {
    return 'unsupported';
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
  const maxTouchPoints =
    typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  const isIos =
    /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (typeof navigator !== 'undefined' &&
      (navigator as { standalone?: boolean }).standalone === true);

  if (
    !window.isSecureContext ||
    !('Notification' in window) ||
    typeof window.Notification === 'undefined'
  ) {
    if (isIos && !isStandalone) {
      return 'ios_requires_home_screen';
    }
    return 'unsupported';
  }

  const perm = window.Notification.permission;
  if (perm === 'granted' || perm === 'denied' || perm === 'default') {
    return perm;
  }
  return 'unsupported';
}

function buildNotifiedKey(appointment: Appointment, timeShort: string): string {
  return `${appointment.id}__${appointment.date}__${timeShort}`;
}

async function showBrowserNotification(params: {
  title: string;
  body: string;
  tag: string;
  onClick?: () => void;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (window.Notification.permission !== 'granted') {
    return false;
  }

  const options: NotificationOptions = {
    body: params.body,
    dir: 'rtl',
    lang: 'ar',
    tag: params.tag,
  };

  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration && typeof registration.showNotification === 'function') {
        await registration.showNotification(params.title, options);
        return true;
      }
    }
  } catch {
    // Fall back to direct Notification constructor below
  }

  try {
    const notification = new window.Notification(params.title, options);
    notification.onclick = () => {
      try {
        window.focus();
        params.onClick?.();
        notification.close();
      } catch {
        // ignore focus errors
      }
    };
    return true;
  } catch {
    return false;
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
  const pathname = usePathname();
  const router = useRouter();
  const { user, isAuthLoading, isSigningOut } = useAuth();
  const canPollAppointments =
    isSupabaseConfigured &&
    pathname !== '/login' &&
    !isAuthLoading &&
    !isSigningOut &&
    Boolean(user);

  const [now, setNow] = React.useState<Date>(() => new Date());
  const [todayAppointments, setTodayAppointments] = React.useState<Appointment[]>([]);
  const [dismissedIds, setDismissedIds] = React.useState<Set<string>>(() => new Set());
  const [notifiedKeys, setNotifiedKeys] = React.useState<Set<string>>(() => new Set());
  const [isLoading, setIsLoading] = React.useState(false);
  const [notificationStatus, setNotificationStatus] =
    React.useState<DeviceNotificationStatus>('unsupported');
  const [isRequestingNotificationPermission, setIsRequestingNotificationPermission] =
    React.useState(false);

  const todayString = format(now, 'yyyy-MM-dd');
  const activeDateRef = React.useRef<string>(todayString);
  const notifiedKeysRef = React.useRef<Set<string>>(new Set());

  // Sync dismissed & notified keys whenever date changes (or on initial client mount)
  React.useEffect(() => {
    activeDateRef.current = todayString;
    setDismissedIds(readStringSetForDate(STORAGE_KEY_PREFIX, todayString));
    const storedNotified = readStringSetForDate(NOTIFIED_STORAGE_KEY_PREFIX, todayString);
    notifiedKeysRef.current = storedNotified;
    setNotifiedKeys(storedNotified);
  }, [todayString]);

  // Detect browser/device Web Notification support & listen for permission changes
  React.useEffect(() => {
    const syncPermissionStatus = () => {
      setNotificationStatus(detectDeviceNotificationStatus());
    };

    syncPermissionStatus();

    let permissionStatusObj: PermissionStatus | null = null;
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((status) => {
          permissionStatusObj = status;
          status.onchange = syncPermissionStatus;
        })
        .catch(() => {
          // Permissions query for notifications may not be supported on all browsers
        });
    }

    window.addEventListener('focus', syncPermissionStatus);
    document.addEventListener('visibilitychange', syncPermissionStatus);

    return () => {
      if (permissionStatusObj) {
        permissionStatusObj.onchange = null;
      }
      window.removeEventListener('focus', syncPermissionStatus);
      document.removeEventListener('visibilitychange', syncPermissionStatus);
    };
  }, []);

  const fetchTodayAppointments = React.useCallback(async () => {
    if (!canPollAppointments) {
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
  }, [canPollAppointments]);

  // Fetch on mount/auth & refresh every 60 seconds + on appointment mutation/focus
  React.useEffect(() => {
    if (!canPollAppointments) {
      setTodayAppointments([]);
      return;
    }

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
  }, [canPollAppointments, fetchTodayAppointments]);

  const requestNotificationPermission =
    React.useCallback(async (): Promise<DeviceNotificationStatus> => {
      const currentStatus = detectDeviceNotificationStatus();
      setNotificationStatus(currentStatus);

      if (
        currentStatus === 'unsupported' ||
        currentStatus === 'ios_requires_home_screen' ||
        currentStatus === 'granted' ||
        currentStatus === 'denied'
      ) {
        return currentStatus;
      }

      if (typeof window === 'undefined' || !('Notification' in window)) {
        setNotificationStatus('unsupported');
        return 'unsupported';
      }

      setIsRequestingNotificationPermission(true);
      try {
        const result = await new Promise<NotificationPermission>((resolve) => {
          const maybePromise = window.Notification.requestPermission((cbPermission) => {
            resolve(cbPermission);
          });
          if (maybePromise && typeof maybePromise.then === 'function') {
            maybePromise.then(resolve).catch(() => resolve(window.Notification.permission));
          }
        });

        const updatedStatus: DeviceNotificationStatus =
          result === 'granted' || result === 'denied' || result === 'default'
            ? result
            : detectDeviceNotificationStatus();
        setNotificationStatus(updatedStatus);
        return updatedStatus;
      } catch {
        const fallback = detectDeviceNotificationStatus();
        setNotificationStatus(fallback);
        return fallback;
      } finally {
        setIsRequestingNotificationPermission(false);
      }
    }, []);

  const dismissAppointment = React.useCallback((appointmentId: string) => {
    const dateKey = activeDateRef.current;
    setDismissedIds((prev) => {
      if (prev.has(appointmentId)) return prev;
      const next = new Set(prev);
      next.add(appointmentId);
      writeStringSetForDate(STORAGE_KEY_PREFIX, dateKey, next);
      return next;
    });
  }, []);

  const restoreAppointment = React.useCallback((appointmentId: string) => {
    const dateKey = activeDateRef.current;
    setDismissedIds((prev) => {
      if (!prev.has(appointmentId)) return prev;
      const next = new Set(prev);
      next.delete(appointmentId);
      writeStringSetForDate(STORAGE_KEY_PREFIX, dateKey, next);
      return next;
    });
  }, []);

  const upcomingWithinHour = React.useMemo<UpcomingHourAppointment[]>(() => {
    if (!canPollAppointments) {
      return [];
    }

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
  }, [canPollAppointments, todayAppointments, todayString, now, dismissedIds]);

  const pendingNotifications = React.useMemo(
    () => upcomingWithinHour.filter((item) => !item.isDismissed),
    [upcomingWithinHour]
  );

  // Send native browser/device notifications once per appointment (id + date + time) while authenticated
  React.useEffect(() => {
    if (!canPollAppointments || notificationStatus !== 'granted') {
      return;
    }

    if (pendingNotifications.length === 0) {
      return;
    }

    const dateKey = activeDateRef.current;
    const unnotifiedItems = pendingNotifications.filter((item) => {
      const key = buildNotifiedKey(item.appointment, item.timeShort);
      return !notifiedKeysRef.current.has(key) && !notifiedKeys.has(key);
    });

    if (unnotifiedItems.length === 0) {
      return;
    }

    // Record keys immediately before dispatching to guarantee no duplicate notifications across ticks
    const nextKeys = new Set(notifiedKeysRef.current);
    for (const item of unnotifiedItems) {
      nextKeys.add(buildNotifiedKey(item.appointment, item.timeShort));
    }
    notifiedKeysRef.current = nextKeys;
    setNotifiedKeys(nextKeys);
    writeStringSetForDate(NOTIFIED_STORAGE_KEY_PREFIX, dateKey, nextKeys);

    for (const { appointment, timeShort, minutesRemaining } of unnotifiedItems) {
      const titlePrefix = minutesRemaining <= 0 ? 'موعد الآن' : 'موعد قادم خلال ساعة';
      const title = `${titlePrefix}: ${appointment.patientName}`;
      const bodyParts = [
        `الوقت: ${timeShort} (${formatMinutesRemainingArabic(minutesRemaining)})`,
      ];
      if (appointment.type) {
        bodyParts.push(`الجلسة: ${appointment.type}`);
      }

      void showBrowserNotification({
        title,
        body: bodyParts.join(' • '),
        tag: `clinic-upcoming-${appointment.id}-${appointment.date}-${timeShort}`,
        onClick: () => {
          router.push(`/patients/${appointment.patientId}`);
        },
      });
    }
  }, [canPollAppointments, notificationStatus, pendingNotifications, notifiedKeys, router]);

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
      writeStringSetForDate(STORAGE_KEY_PREFIX, dateKey, next);
      return next;
    });
  }, [upcomingWithinHour]);

  const value = React.useMemo<UpcomingAppointmentsContextValue>(
    () => ({
      upcomingWithinHour,
      pendingNotifications,
      isLoading,
      notificationStatus,
      isRequestingNotificationPermission,
      requestNotificationPermission,
      dismissAppointment,
      restoreAppointment,
      dismissAllPending,
      refreshNow: fetchTodayAppointments,
    }),
    [
      upcomingWithinHour,
      pendingNotifications,
      isLoading,
      notificationStatus,
      isRequestingNotificationPermission,
      requestNotificationPermission,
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
