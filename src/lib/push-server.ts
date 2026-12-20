import {
  sendNotification,
  setVapidDetails,
  type PushSubscription as WebPushLibSubscription,
} from 'web-push';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './database.types';
import { sanitizeSupabaseEnvValue, isValidSupabaseHttpUrl } from './supabase/config';

export const CLINIC_TIMEZONE = 'Asia/Amman';

export interface WebPushEnvConfig {
  publicKey: string | null;
  privateKey: string | null;
  subject: string;
  hasCronSecret: boolean;
  hasServiceRoleKey: boolean;
  isPushReady: boolean;
}

export interface ClinicPushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface StoredPushSubscriptionRow {
  id: string;
  user_id: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  is_active: boolean;
}

export interface PushDispatchResult {
  attempted: number;
  sent: number;
  deactivated: number;
  failed: number;
  errors: string[];
}

function getNormalizedVapidSubject(): string {
  const configured = sanitizeSupabaseEnvValue(process.env.VAPID_SUBJECT);
  if (configured && (configured.startsWith('mailto:') || configured.startsWith('https://'))) {
    return configured;
  }
  const domain = sanitizeSupabaseEnvValue(process.env.NEXT_PUBLIC_AUTH_DOMAIN) || 'clinic.com';
  return `mailto:admin@${domain.replace(/^@+/, '')}`;
}

export function getWebPushEnvConfig(): WebPushEnvConfig {
  const publicKey = sanitizeSupabaseEnvValue(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) || null;
  const privateKey = sanitizeSupabaseEnvValue(process.env.VAPID_PRIVATE_KEY) || null;
  const subject = getNormalizedVapidSubject();
  const hasCronSecret = Boolean(sanitizeSupabaseEnvValue(process.env.CRON_SECRET));
  const hasServiceRoleKey = Boolean(sanitizeSupabaseEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY));

  return {
    publicKey,
    privateKey,
    subject,
    hasCronSecret,
    hasServiceRoleKey,
    isPushReady: Boolean(publicKey && privateKey),
  };
}

export function getCronSecretFromEnv(): string | null {
  return sanitizeSupabaseEnvValue(process.env.CRON_SECRET) || null;
}

export function getAdminSupabaseClient(): SupabaseClient<Database> | null {
  const supabaseUrl = sanitizeSupabaseEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const serviceKey = sanitizeSupabaseEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);

  if (
    !supabaseUrl ||
    !serviceKey ||
    !isValidSupabaseHttpUrl(supabaseUrl) ||
    supabaseUrl.includes('your_supabase_url')
  ) {
    return null;
  }

  return createClient<Database>(supabaseUrl, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

/**
 * Validates that a browser push endpoint is a genuine HTTPS push service URL
 * and does not point to localhost or private/link-local network ranges.
 */
export function isValidPushEndpointUrl(rawEndpoint: string): boolean {
  try {
    const parsed = new URL(rawEndpoint);
    if (parsed.protocol !== 'https:') {
      return false;
    }

    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }

    // Reject IPv4 literals in private / loopback / link-local ranges
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
      const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
      if (
        a === 10 ||
        a === 127 ||
        a === 0 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      ) {
        return false;
      }
    }

    if (host.startsWith('[') && (host.includes('::1') || host.includes('fe80') || host.includes('fc') || host.includes('fd'))) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

export function isMissingPushInfrastructureError(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const code = error.code || '';
  const msg = (error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

/**
 * Computes current clinic date & minute-of-day in Asia/Amman timezone, plus tomorrow's date string
 * for midnight rollover safety.
 */
export function getClinicAmmanClock(referenceDate = new Date()): {
  todayDate: string;
  tomorrowDate: string;
  currentTimeHHMM: string;
  currentEpochMinutes: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const parts = formatter.formatToParts(referenceDate);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }

  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour === '24' ? '0' : map.hour);
  const minute = Number(map.minute);

  const todayDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const currentTimeHHMM = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  const utcDateObj = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0));
  const tomorrowUtc = new Date(Date.UTC(year, month - 1, day + 1));
  const tomorrowDate = `${tomorrowUtc.getUTCFullYear()}-${String(tomorrowUtc.getUTCMonth() + 1).padStart(2, '0')}-${String(tomorrowUtc.getUTCDate()).padStart(2, '0')}`;

  return {
    todayDate,
    tomorrowDate,
    currentTimeHHMM,
    currentEpochMinutes: Math.floor(utcDateObj.getTime() / 60_000),
  };
}

/**
 * Given an appointment date (YYYY-MM-DD) and time (HH:MM or HH:MM:SS) in Asia/Amman local time,
 * computes whole minutes remaining until the appointment starts relative to `currentEpochMinutes`.
 */
export function computeClinicMinutesUntilAppointment(
  appointmentDate: string,
  appointmentTime: string,
  currentEpochMinutes: number
): number | null {
  const dateMatch = appointmentDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = appointmentTime.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }

  const apptUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const apptEpochMinutes = Math.floor(apptUtcMs / 60_000);
  return apptEpochMinutes - currentEpochMinutes;
}

export function formatMinutesArabicShort(minutesRemaining: number): string {
  if (minutesRemaining <= 0) return 'الآن';
  if (minutesRemaining === 1) return 'بعد دقيقة واحدة';
  if (minutesRemaining === 2) return 'بعد دقيقتين';
  if (minutesRemaining >= 3 && minutesRemaining <= 10) {
    return `بعد ${minutesRemaining} دقائق`;
  }
  return `بعد ${minutesRemaining} دقيقة`;
}

export async function dispatchWebPushToSubscriptions(params: {
  subscriptions: StoredPushSubscriptionRow[];
  payload: ClinicPushPayload;
  supabaseClient?: SupabaseClient<Database> | null;
}): Promise<PushDispatchResult> {
  const envConfig = getWebPushEnvConfig();
  if (!envConfig.isPushReady || !envConfig.publicKey || !envConfig.privateKey) {
    throw new Error('مفاتيح VAPID غير مضبوطة على الخادم.');
  }

  setVapidDetails(envConfig.subject, envConfig.publicKey, envConfig.privateKey);

  const activeSubs = params.subscriptions.filter((s) => s.is_active && isValidPushEndpointUrl(s.endpoint));
  const result: PushDispatchResult = {
    attempted: activeSubs.length,
    sent: 0,
    deactivated: 0,
    failed: 0,
    errors: [],
  };

  if (activeSubs.length === 0) {
    return result;
  }

  const serializedPayload = JSON.stringify(params.payload);
  const nowIso = new Date().toISOString();

  await Promise.all(
    activeSubs.map(async (sub) => {
      const webPushSub: WebPushLibSubscription = {
        endpoint: sub.endpoint,
        keys: {
          p256dh: sub.p256dh,
          auth: sub.auth,
        },
      };

      try {
        await sendNotification(webPushSub, serializedPayload, {
          TTL: 60 * 30, // 30 minutes TTL so phone delivers promptly when waking
          urgency: 'high',
        });
        result.sent += 1;

        if (params.supabaseClient) {
          await params.supabaseClient
            .from('push_subscriptions')
            .update({
              last_success_at: nowIso,
              last_error: null,
              updated_at: nowIso,
            })
            .eq('id', sub.id);
        }
      } catch (err) {
        const pushErr = err as { statusCode?: number; body?: string; message?: string };
        const statusCode = pushErr?.statusCode;
        const message = pushErr?.message || 'Push send failed';

        // 404 / 410 means browser subscription expired or was revoked on the device
        if (statusCode === 404 || statusCode === 410) {
          result.deactivated += 1;
          if (params.supabaseClient) {
            await params.supabaseClient
              .from('push_subscriptions')
              .update({
                is_active: false,
                last_error: `Expired (${statusCode})`,
                updated_at: nowIso,
              })
              .eq('id', sub.id);
          }
        } else {
          result.failed += 1;
          result.errors.push(
            statusCode ? `HTTP ${statusCode}: ${message}` : message
          );
          if (params.supabaseClient) {
            await params.supabaseClient
              .from('push_subscriptions')
              .update({
                last_error: message.slice(0, 240),
                updated_at: nowIso,
              })
              .eq('id', sub.id);
          }
        }
      }
    })
  );

  return result;
}
