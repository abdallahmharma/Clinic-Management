import { NextRequest, NextResponse } from 'next/server';
import { getSupabasePublicConfig } from '@/lib/supabase/config';
import { getAuthenticatedServerUser } from '@/lib/supabase/server';
import { timingSafeStringEqual } from '@/lib/whatsapp-server';
import {
  CLINIC_TIMEZONE,
  computeClinicMinutesUntilAppointment,
  dispatchWebPushToSubscriptions,
  formatMinutesArabicShort,
  getAdminSupabaseClient,
  getClinicAmmanClock,
  getCronSecretFromEnv,
  getWebPushEnvConfig,
  isMissingPushInfrastructureError,
  type StoredPushSubscriptionRow,
} from '@/lib/push-server';

const MIN_REMINDER_WINDOW_MINUTES = 0;
const MAX_REMINDER_WINDOW_MINUTES = 65;

interface CandidateAppointmentRow {
  id: string;
  patient_id: string;
  date: string;
  time: string;
  type: string;
  status: string;
  reminder_1h_sent_at: string | null;
  patients: { name?: string | null; phone?: string | null } | Array<{ name?: string | null; phone?: string | null }> | null;
}

function extractCronToken(request: NextRequest): string | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  const headerSecret = request.headers.get('x-cron-secret')?.trim();
  if (headerSecret) return headerSecret;

  return null;
}

function extractPatientName(row: CandidateAppointmentRow): string {
  if (!row.patients) return 'مريض';
  if (Array.isArray(row.patients)) {
    return row.patients[0]?.name?.trim() || 'مريض';
  }
  return row.patients.name?.trim() || 'مريض';
}

async function handleAppointmentRemindersCron(request: NextRequest) {
  const supabaseConfig = getSupabasePublicConfig();
  if (!supabaseConfig) {
    return NextResponse.json(
      { error: 'Supabase غير مهيأ بعد.' },
      { status: 503 }
    );
  }

  const providedToken = extractCronToken(request);
  const configuredCronSecret = getCronSecretFromEnv();
  let authorizedViaCronSecret = false;
  let authenticatedSessionClient: Awaited<ReturnType<typeof getAuthenticatedServerUser>>['supabase'] = null;
  let hasAuthenticatedSession = false;

  if (providedToken) {
    if (!configuredCronSecret) {
      return NextResponse.json(
        { error: 'CRON_SECRET غير مضبوط على الخادم.' },
        { status: 503 }
      );
    }
    if (!timingSafeStringEqual(providedToken, configuredCronSecret)) {
      return NextResponse.json(
        { error: 'Unauthorized: رمز Cron غير صحيح.' },
        { status: 401 }
      );
    }
    authorizedViaCronSecret = true;
  } else {
    const authRes = await getAuthenticatedServerUser();
    if (!authRes.user) {
      return NextResponse.json(
        { error: 'Unauthorized: يرجى تمرير CRON_SECRET أو تسجيل الدخول.' },
        { status: 401 }
      );
    }
    authenticatedSessionClient = authRes.supabase;
    hasAuthenticatedSession = true;
  }

  const envConfig = getWebPushEnvConfig();
  if (!envConfig.isPushReady) {
    return NextResponse.json(
      {
        error:
          'مفاتيح VAPID غير مضبوطة على الخادم (NEXT_PUBLIC_VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY).',
      },
      { status: 503 }
    );
  }

  const adminClient = getAdminSupabaseClient();
  if (authorizedViaCronSecret && !adminClient) {
    return NextResponse.json(
      {
        error:
          'SUPABASE_SERVICE_ROLE_KEY مطلوب لتشغيل فحص التذكيرات التلقائي في الخلفية مع سياسات RLS.',
      },
      { status: 503 }
    );
  }

  const client = adminClient ?? (hasAuthenticatedSession ? authenticatedSessionClient : null);
  if (!client) {
    return NextResponse.json(
      { error: 'تعذر الاتصال بقاعدة البيانات.' },
      { status: 503 }
    );
  }

  const now = new Date();
  const clock = getClinicAmmanClock(now);
  const datesToCheck =
    clock.tomorrowDate !== clock.todayDate
      ? [clock.todayDate, clock.tomorrowDate]
      : [clock.todayDate];

  try {
    const [apptsRes, subsRes] = await Promise.all([
      client
        .from('appointments')
        .select('id, patient_id, date, time, type, status, reminder_1h_sent_at, patients(name, phone)')
        .in('date', datesToCheck)
        .in('status', ['confirmed', 'pending'])
        .is('reminder_1h_sent_at', null)
        .order('date', { ascending: true })
        .order('time', { ascending: true })
        .limit(200),
      client
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth, is_active')
        .eq('is_active', true),
    ]);

    if (isMissingPushInfrastructureError(apptsRes.error) || isMissingPushInfrastructureError(subsRes.error)) {
      return NextResponse.json(
        {
          error:
            'بنية التذكيرات غير مكتملة في قاعدة البيانات (reminder_1h_sent_at أو push_subscriptions). نفّذ supabase/setup_web_push.sql أولاً.',
        },
        { status: 503 }
      );
    }

    if (apptsRes.error) throw apptsRes.error;
    if (subsRes.error) throw subsRes.error;

    const candidates = ((apptsRes.data || []) as unknown as CandidateAppointmentRow[])
      .map((appt) => {
        const minutesUntil = computeClinicMinutesUntilAppointment(
          appt.date,
          appt.time,
          clock.currentEpochMinutes
        );
        return { appt, minutesUntil };
      })
      .filter(
        (item): item is { appt: CandidateAppointmentRow; minutesUntil: number } =>
          item.minutesUntil !== null &&
          item.minutesUntil >= MIN_REMINDER_WINDOW_MINUTES &&
          item.minutesUntil <= MAX_REMINDER_WINDOW_MINUTES
      );

    const activeSubscriptions = (subsRes.data || []) as StoredPushSubscriptionRow[];

    if (candidates.length === 0) {
      return NextResponse.json({
        ok: true,
        timezone: CLINIC_TIMEZONE,
        clinicDate: clock.todayDate,
        clinicTime: clock.currentTimeHHMM,
        dueCount: 0,
        activeDevices: activeSubscriptions.length,
        notifiedAppointments: 0,
        pushSentCount: 0,
        deactivatedDevices: 0,
      });
    }

    if (activeSubscriptions.length === 0) {
      return NextResponse.json({
        ok: true,
        timezone: CLINIC_TIMEZONE,
        clinicDate: clock.todayDate,
        clinicTime: clock.currentTimeHHMM,
        dueCount: candidates.length,
        activeDevices: 0,
        notifiedAppointments: 0,
        pushSentCount: 0,
        deactivatedDevices: 0,
        message: 'توجد مواعيد مستحقة لكن لا توجد أجهزة مشتركة بالإشعارات حالياً.',
      });
    }

    let notifiedAppointments = 0;
    let totalPushSent = 0;
    let totalDeactivated = 0;
    let totalFailed = 0;
    const processedAppointmentIds: string[] = [];

    for (const { appt, minutesUntil } of candidates) {
      const claimIso = new Date().toISOString();

      // Atomic claim prevents duplicate notifications if two cron invocations overlap
      const { data: claimedRows, error: claimError } = await client
        .from('appointments')
        .update({ reminder_1h_sent_at: claimIso })
        .eq('id', appt.id)
        .is('reminder_1h_sent_at', null)
        .select('id');

      if (claimError) {
        console.error(`Failed claiming appointment ${appt.id} for 1h reminder:`, claimError);
        continue;
      }

      if (!claimedRows || claimedRows.length === 0) {
        continue;
      }

      const patientName = extractPatientName(appt);
      const timeShort = appt.time.slice(0, 5);
      const sessionType = appt.type?.trim() || 'جلسة في العيادة';
      const remainingLabel = formatMinutesArabicShort(minutesUntil);

      const dispatchResult = await dispatchWebPushToSubscriptions({
        subscriptions: activeSubscriptions,
        supabaseClient: client,
        payload: {
          title: `موعد قادم (${remainingLabel}): ${patientName}`,
          body: `الوقت: ${timeShort} • الجلسة: ${sessionType}`,
          url: `/patients/${appt.patient_id}`,
          tag: `clinic-reminder-1h-${appt.id}-${appt.date}-${timeShort}`,
        },
      });

      totalPushSent += dispatchResult.sent;
      totalDeactivated += dispatchResult.deactivated;
      totalFailed += dispatchResult.failed;

      if (dispatchResult.sent > 0) {
        notifiedAppointments += 1;
        processedAppointmentIds.push(appt.id);
      } else {
        // Revert claim if zero notifications were delivered (e.g. transient push outage)
        await client
          .from('appointments')
          .update({ reminder_1h_sent_at: null })
          .eq('id', appt.id)
          .eq('reminder_1h_sent_at', claimIso);
      }
    }

    return NextResponse.json({
      ok: true,
      timezone: CLINIC_TIMEZONE,
      clinicDate: clock.todayDate,
      clinicTime: clock.currentTimeHHMM,
      dueCount: candidates.length,
      activeDevices: activeSubscriptions.length,
      notifiedAppointments,
      processedAppointmentIds,
      pushSentCount: totalPushSent,
      deactivatedDevices: totalDeactivated,
      failedDeliveries: totalFailed,
    });
  } catch (error) {
    console.error('Error running appointment 1h reminder cron:', error);
    return NextResponse.json(
      { error: 'حدث خطأ أثناء فحص وإرسال تذكيرات المواعيد.' },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return handleAppointmentRemindersCron(request);
}

export async function POST(request: NextRequest) {
  return handleAppointmentRemindersCron(request);
}
