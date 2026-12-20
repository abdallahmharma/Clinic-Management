"use client";

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { format } from 'date-fns';
import type { Appointment } from '@/lib/types';
import { getAppointmentsByDate } from '@/lib/api';
import { isSupabaseConfigured } from '@/lib/supabaseClient';
import { isActiveUpcomingStatus } from '@/lib/appointment-status';
import {
  detectDeviceLabel,
  ensureBrowserPushSubscription,
  getActiveBrowserPushSubscription,
  isWebPushApiSupportedInBrowser,
  registerClinicServiceWorker,
} from '@/lib/push-client';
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

export interface PushActionResult {
  ok: boolean;
  message: string;
}

interface PushServerStatusPayload {
  supabaseConfigured?: boolean;
  isPushConfigured?: boolean;
  publicKey?: string | null;
  hasCronSecret?: boolean;
  hasServiceRoleKey?: boolean;
  dbReady?: boolean;
  isCurrentEndpointSubscribed?: boolean;
  activeSubscriptionsCount?: number;
}

interface UpcomingAppointmentsContextValue {
  upcomingWithinHour: UpcomingHourAppointment[];
  pendingNotifications: UpcomingHourAppointment[];
  isLoading: boolean;
  notificationStatus: DeviceNotificationStatus;
  isRequestingNotificationPermission: boolean;
  isSubscribingPush: boolean;
  isSendingTestPush: boolean;
  isDevicePushSubscribed: boolean;
  isPushServerConfigured: boolean;
  isPushDbReady: boolean;
  activeDevicesCount: number;
  hasCronSecretConfigured: boolean;
  hasServiceRoleConfigured: boolean;
  pushStatusMessage: string | null;
  requestNotificationPermission: () => Promise<DeviceNotificationStatus>;
  enableMobilePushNotifications: () => Promise<PushActionResult>;
  sendTestPushNotification: () => Promise<PushActionResult>;
  refreshPushStatus: () => Promise<void>;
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
  url?: string;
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
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    dir: 'rtl',
    lang: 'ar',
    tag: params.tag,
    data: {
      url: params.url || '/appointments',
    },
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

  const [isSubscribingPush, setIsSubscribingPush] = React.useState(false);
  const [isSendingTestPush, setIsSendingTestPush] = React.useState(false);
  const [isDevicePushSubscribed, setIsDevicePushSubscribed] = React.useState(false);
  const [isPushServerConfigured, setIsPushServerConfigured] = React.useState(
    Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)
  );
  const [isPushDbReady, setIsPushDbReady] = React.useState(true);
  const [activeDevicesCount, setActiveDevicesCount] = React.useState(0);
  const [hasCronSecretConfigured, setHasCronSecretConfigured] = React.useState(false);
  const [hasServiceRoleConfigured, setHasServiceRoleConfigured] = React.useState(false);
  const [vapidPublicKey, setVapidPublicKey] = React.useState<string | null>(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null
  );
  const [pushStatusMessage, setPushStatusMessage] = React.useState<string | null>(null);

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

  // Register Service Worker early on authenticated browser sessions so PWA & Push stay ready
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    if ('serviceWorker' in navigator) {
      void registerClinicServiceWorker();
    }
  }, []);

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

  const refreshPushStatus = React.useCallback(async () => {
    if (!canPollAppointments) {
      setIsDevicePushSubscribed(false);
      return;
    }

    try {
      const existingSub = await getActiveBrowserPushSubscription();
      const queryUrl = existingSub?.endpoint
        ? `/api/push/subscribe?endpoint=${encodeURIComponent(existingSub.endpoint)}`
        : '/api/push/subscribe';

      const response = await fetch(queryUrl, {
        method: 'GET',
        cache: 'no-store',
      });
      if (!response.ok) return;

      const data = (await response.json()) as PushServerStatusPayload;
      setIsPushServerConfigured(Boolean(data.isPushConfigured));
      if (data.publicKey) {
        setVapidPublicKey(data.publicKey);
      }
      setIsPushDbReady(Boolean(data.dbReady));
      setActiveDevicesCount(data.activeSubscriptionsCount ?? 0);
      setHasCronSecretConfigured(Boolean(data.hasCronSecret));
      setHasServiceRoleConfigured(Boolean(data.hasServiceRoleKey));
      setIsDevicePushSubscribed(
        Boolean(existingSub && data.isCurrentEndpointSubscribed)
      );

      if (!data.isPushConfigured) {
        setPushStatusMessage('مفاتيح VAPID غير مضبوطة في متغيرات البيئة بعد.');
      } else if (!data.dbReady) {
        setPushStatusMessage('يرجى تنفيذ ملف supabase/setup_web_push.sql في Supabase.');
      } else {
        setPushStatusMessage(null);
      }
    } catch (error) {
      console.warn('Could not fetch Web Push server status:', error);
    }
  }, [canPollAppointments]);

  React.useEffect(() => {
    if (canPollAppointments) {
      void refreshPushStatus();
    }
  }, [canPollAppointments, refreshPushStatus]);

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

  const syncSubscriptionToServer = React.useCallback(
    async (resolvedPublicKey: string): Promise<PushActionResult> => {
      const subscription = await ensureBrowserPushSubscription(resolvedPublicKey);
      const subJson = subscription.toJSON();
      const endpoint = subJson.endpoint || subscription.endpoint;
      const p256dh = subJson.keys?.p256dh;
      const auth = subJson.keys?.auth;

      if (!endpoint || !p256dh || !auth) {
        return {
          ok: false,
          message: 'تعذر قراءة مفاتيح الاشتراك من المتصفح.',
        };
      }

      const response = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          endpoint,
          keys: { p256dh, auth },
          deviceLabel: detectDeviceLabel(),
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!response.ok) {
        const errorMsg =
          payload?.error || 'تعذر حفظ اشتراك الإشعارات على الخادم.';
        setPushStatusMessage(errorMsg);
        return { ok: false, message: errorMsg };
      }

      setIsDevicePushSubscribed(true);
      setIsPushDbReady(true);
      setPushStatusMessage(null);
      await refreshPushStatus();

      return {
        ok: true,
        message: 'تم تفعيل إشعارات الهاتف وربط الجهاز بنجاح.',
      };
    },
    [refreshPushStatus]
  );

  const enableMobilePushNotifications = React.useCallback(async (): Promise<PushActionResult> => {
    setIsSubscribingPush(true);
    try {
      const permStatus = await requestNotificationPermission();

      if (permStatus === 'ios_requires_home_screen') {
        return {
          ok: false,
          message:
            'على iPhone وiPad: أضف الموقع للشاشة الرئيسية (Add to Home Screen) من Safari ثم افتحه لتفعيل الإشعارات.',
        };
      }

      if (permStatus === 'unsupported') {
        return {
          ok: false,
          message: 'هذا المتصفح أو الجهاز لا يدعم إشعارات الدفع (Web Push).',
        };
      }

      if (permStatus === 'denied') {
        return {
          ok: false,
          message:
            'تم حظر الإشعارات في إعدادات المتصفح. يرجى السماح بالإشعارات للموقع ثم إعادة المحاولة.',
        };
      }

      if (!isWebPushApiSupportedInBrowser()) {
        return {
          ok: false,
          message:
            'المتصفح الحالي يسمح بالتنبيهات أثناء فتح الصفحة فقط ولا يدعم PushManager في الخلفية.',
        };
      }

      let publicKeyToUse = vapidPublicKey || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null;
      if (!publicKeyToUse) {
        const statusRes = await fetch('/api/push/subscribe', { cache: 'no-store' });
        if (statusRes.ok) {
          const statusData = (await statusRes.json()) as PushServerStatusPayload;
          publicKeyToUse = statusData.publicKey || null;
          setIsPushServerConfigured(Boolean(statusData.isPushConfigured));
          setIsPushDbReady(Boolean(statusData.dbReady));
          if (publicKeyToUse) setVapidPublicKey(publicKeyToUse);
        }
      }

      if (!publicKeyToUse) {
        const msg =
          'مفتاح NEXT_PUBLIC_VAPID_PUBLIC_KEY غير مضبوط بعد. تم منح إذن المتصفح المحلي، أضف مفاتيح VAPID على الخادم لتفعيل الإشعارات والهاتف مغلق.';
        setPushStatusMessage(msg);
        return { ok: false, message: msg };
      }

      return await syncSubscriptionToServer(publicKeyToUse);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'حدث خطأ غير متوقع أثناء تفعيل إشعارات الهاتف.';
      setPushStatusMessage(message);
      return { ok: false, message };
    } finally {
      setIsSubscribingPush(false);
    }
  }, [requestNotificationPermission, syncSubscriptionToServer, vapidPublicKey]);

  const sendTestPushNotification = React.useCallback(async (): Promise<PushActionResult> => {
    setIsSendingTestPush(true);
    try {
      const currentPerm = detectDeviceNotificationStatus();
      setNotificationStatus(currentPerm);

      if (currentPerm !== 'granted') {
        const enableRes = await enableMobilePushNotifications();
        if (!enableRes.ok) {
          return enableRes;
        }
      }

      let existingSub = await getActiveBrowserPushSubscription();
      if (!existingSub && (vapidPublicKey || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)) {
        const key = vapidPublicKey || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';
        if (key) {
          const syncRes = await syncSubscriptionToServer(key);
          if (!syncRes.ok) {
            return syncRes;
          }
          existingSub = await getActiveBrowserPushSubscription();
        }
      }

      const response = await fetch('/api/push/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          endpoint: existingSub?.endpoint,
        }),
      });

      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        sent?: number;
        error?: string;
      } | null;

      if (!response.ok || !payload?.ok) {
        const errMessage =
          payload?.error || 'تعذر إرسال الإشعار التجريبي للجهاز.';
        await refreshPushStatus();
        return { ok: false, message: errMessage };
      }

      await refreshPushStatus();
      return {
        ok: true,
        message: 'تم إرسال الإشعار التجريبي بنجاح! تحقق من شاشة الإشعارات في جهازك.',
      };
    } catch (error) {
      return {
        ok: false,
        message:
          error instanceof Error
            ? error.message
            : 'حدث خطأ أثناء إرسال الإشعار التجريبي.',
      };
    } finally {
      setIsSendingTestPush(false);
    }
  }, [enableMobilePushNotifications, refreshPushStatus, syncSubscriptionToServer, vapidPublicKey]);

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

  // Send foreground browser notifications once per appointment while authenticated & open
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
        tag: `clinic-reminder-1h-${appointment.id}-${appointment.date}-${timeShort}`,
        url: `/patients/${appointment.patientId}`,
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
      isSubscribingPush,
      isSendingTestPush,
      isDevicePushSubscribed,
      isPushServerConfigured,
      isPushDbReady,
      activeDevicesCount,
      hasCronSecretConfigured,
      hasServiceRoleConfigured,
      pushStatusMessage,
      requestNotificationPermission,
      enableMobilePushNotifications,
      sendTestPushNotification,
      refreshPushStatus,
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
      isSubscribingPush,
      isSendingTestPush,
      isDevicePushSubscribed,
      isPushServerConfigured,
      isPushDbReady,
      activeDevicesCount,
      hasCronSecretConfigured,
      hasServiceRoleConfigured,
      pushStatusMessage,
      requestNotificationPermission,
      enableMobilePushNotifications,
      sendTestPushNotification,
      refreshPushStatus,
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
