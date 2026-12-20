"use client";

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  BellOff,
  BellRing,
  Check,
  Clock,
  Loader2,
  MessageCircle,
  Stethoscope,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { AppointmentStatusBadge } from '@/components/appointments/AppointmentStatusBadge';
import { buildWhatsAppUrl } from '@/lib/utils';
import { isSupabaseConfigured } from '@/lib/supabaseClient';
import { useAuth } from './AuthProvider';
import {
  formatMinutesRemainingArabic,
  useUpcomingAppointments,
} from './UpcomingAppointmentsContext';

export function buildUpcomingHourReminderMessage(params: {
  patientName: string;
  timeShort: string;
  sessionType?: string;
}): string {
  const recipient = params.patientName.trim() || 'مريضنا الكريم';
  const typeNote = params.sessionType ? ` (${params.sessionType})` : '';
  return `مرحباً ${recipient}، نود تذكيرك بقرب موعدك اليوم في العيادة الساعة ${params.timeShort}${typeNote}. ننتظرك بالسلامة، ونتمنى لك دوام الصحة والعافية.`;
}

export function UpcomingAppointmentsBanner() {
  const pathname = usePathname();
  const { user, isSigningOut } = useAuth();
  const {
    pendingNotifications,
    notificationStatus,
    isRequestingNotificationPermission,
    isSubscribingPush,
    isDevicePushSubscribed,
    isPushServerConfigured,
    isPushDbReady,
    enableMobilePushNotifications,
    dismissAppointment,
    dismissAllPending,
  } = useUpcomingAppointments();

  if (pathname === '/login' || isSigningOut || (isSupabaseConfigured && !user)) {
    return null;
  }

  if (pendingNotifications.length === 0) {
    return null;
  }

  const isEnablingPush = isRequestingNotificationPermission || isSubscribingPush;
  const needsPushSync =
    notificationStatus === 'default' ||
    (notificationStatus === 'granted' &&
      !isDevicePushSubscribed &&
      isPushServerConfigured &&
      isPushDbReady);

  return (
    <section
      aria-label="إشعار المواعيد القادمة خلال ساعة"
      className="print:hidden container mx-auto px-4 pt-5 -mb-3 sm:px-6 lg:px-8"
    >
      <div className="rounded-xl border border-amber-300/80 bg-amber-50/90 dark:border-amber-500/35 dark:bg-amber-950/30 shadow-sm p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-amber-950 dark:text-amber-200 min-w-0">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-amber-200/80 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 shrink-0">
              <BellRing className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold">
                  مواعيد قادمة خلال ساعة
                </h2>
                <Badge
                  variant="secondary"
                  className="bg-amber-200/80 text-amber-950 dark:bg-amber-800/60 dark:text-amber-100 tabular-nums text-xs px-2 py-0"
                >
                  {pendingNotifications.length}
                </Badge>

                {notificationStatus === 'granted' ? (
                  <Badge
                    variant="outline"
                    className="border-emerald-500/40 bg-emerald-100/80 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 text-[11px] gap-1"
                  >
                    <BellRing className="h-3 w-3" />
                    إشعارات الجهاز مفعّلة
                  </Badge>
                ) : notificationStatus === 'denied' ? (
                  <Badge
                    variant="outline"
                    className="border-destructive/40 bg-destructive/10 text-destructive text-[11px] gap-1"
                  >
                    <BellOff className="h-3 w-3" />
                    إشعارات الجهاز محظورة
                  </Badge>
                ) : notificationStatus === 'ios_requires_home_screen' ||
                  notificationStatus === 'unsupported' ? (
                  <Badge
                    variant="outline"
                    className="border-amber-400/60 text-amber-900 dark:text-amber-200 text-[11px]"
                  >
                    إشعارات الجهاز غير مدعومة هنا
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-amber-900/80 dark:text-amber-200/80 mt-0.5">
                {notificationStatus === 'ios_requires_home_screen'
                  ? 'أضف التطبيق للشاشة الرئيسية على iOS لتفعيل إشعارات الجهاز، أو أرسل تذكير واتساب مباشرة.'
                  : 'يمكنك إرسال تذكير واتساب سريع للمريض أو إغلاق التنبيه لليوم.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {needsPushSync && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void enableMobilePushNotifications()}
                disabled={isEnablingPush}
                className="h-8 text-xs border-amber-400 bg-background/90 text-amber-950 hover:bg-amber-100 dark:border-amber-600 dark:text-amber-100 dark:hover:bg-amber-900/60"
              >
                {isEnablingPush ? (
                  <Loader2 className="ms-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <BellRing className="ms-1.5 h-3.5 w-3.5" />
                )}
                <span>
                  {isEnablingPush
                    ? 'جاري التفعيل...'
                    : notificationStatus === 'granted'
                      ? 'ربط إشعارات الهاتف'
                      : 'تفعيل إشعارات الجهاز'}
                </span>
              </Button>
            )}

            {pendingNotifications.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={dismissAllPending}
                className="h-8 text-xs text-amber-900 hover:bg-amber-200/60 dark:text-amber-200 dark:hover:bg-amber-900/50"
              >
                <X className="ms-1 h-3.5 w-3.5" />
                إغلاق الكل لليوم
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {pendingNotifications.map(({ appointment, timeShort, minutesRemaining }) => {
            const whatsAppUrl = buildWhatsAppUrl({
              phone: appointment.patientPhone,
              patientName: appointment.patientName,
              appointmentTime: timeShort,
              customMessage: buildUpcomingHourReminderMessage({
                patientName: appointment.patientName,
                timeShort,
                sessionType: appointment.type,
              }),
            });

            return (
              <div
                key={appointment.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-amber-200/90 dark:border-amber-700/40 bg-background/95 p-3 shadow-xs"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/patients/${appointment.patientId}`}
                      className="font-bold text-sm sm:text-base text-primary hover:underline truncate"
                    >
                      {appointment.patientName}
                    </Link>
                    <AppointmentStatusBadge status={appointment.status} />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                      <Clock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span dir="ltr" className="tabular-nums">
                        {timeShort}
                      </span>
                    </span>
                    <Badge
                      variant="outline"
                      className="border-amber-300 bg-amber-100/70 text-amber-900 dark:border-amber-600/40 dark:bg-amber-950/60 dark:text-amber-200 text-[11px] font-medium"
                    >
                      {formatMinutesRemainingArabic(minutesRemaining)}
                    </Badge>
                    {appointment.type && (
                      <span className="inline-flex items-center gap-1">
                        <Stethoscope className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span>{appointment.type}</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {whatsAppUrl ? (
                    <Button
                      size="sm"
                      asChild
                      className="h-8 px-3 text-xs flex-1 sm:flex-initial bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <a
                        href={whatsAppUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => dismissAppointment(appointment.id)}
                        aria-label={`إرسال تذكير واتساب للمريض ${appointment.patientName}`}
                      >
                        <MessageCircle className="ms-1.5 h-3.5 w-3.5 shrink-0" />
                        تذكير واتساب
                      </a>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled
                      className="h-8 px-3 text-xs flex-1 sm:flex-initial"
                      title="رقم الهاتف غير متوفر أو غير صالح لإرسال رسالة واتساب"
                    >
                      <MessageCircle className="ms-1.5 h-3.5 w-3.5 shrink-0" />
                      لا يوجد رقم
                    </Button>
                  )}

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => dismissAppointment(appointment.id)}
                    className="h-8 px-2.5 text-xs"
                    aria-label={`تم أو إغلاق التنبيه للموعد ${appointment.patientName}`}
                  >
                    <Check className="ms-1 h-3.5 w-3.5 shrink-0" />
                    تم / إغلاق
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
