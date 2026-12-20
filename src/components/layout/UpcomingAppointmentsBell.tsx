"use client";

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  Check,
  Clock,
  Info,
  Loader2,
  MessageCircle,
  RotateCcw,
  Send,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AppointmentStatusBadge } from '@/components/appointments/AppointmentStatusBadge';
import { buildWhatsAppUrl } from '@/lib/utils';
import { isSupabaseConfigured } from '@/lib/supabaseClient';
import { useAuth } from './AuthProvider';
import {
  formatMinutesRemainingArabic,
  useUpcomingAppointments,
} from './UpcomingAppointmentsContext';
import { buildUpcomingHourReminderMessage } from './UpcomingAppointmentsBanner';
import { useToast } from '@/hooks/use-toast';

export function UpcomingAppointmentsBell() {
  const pathname = usePathname();
  const { user, isSigningOut } = useAuth();
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const {
    upcomingWithinHour,
    pendingNotifications,
    notificationStatus,
    isRequestingNotificationPermission,
    isSubscribingPush,
    isSendingTestPush,
    isDevicePushSubscribed,
    isPushServerConfigured,
    isPushDbReady,
    enableMobilePushNotifications,
    sendTestPushNotification,
    dismissAppointment,
    restoreAppointment,
  } = useUpcomingAppointments();

  if (pathname === '/login' || isSigningOut || (isSupabaseConfigured && !user)) {
    return null;
  }

  const isEnablingPush = isRequestingNotificationPermission || isSubscribingPush;
  const needsPushSync =
    notificationStatus === 'default' ||
    (notificationStatus === 'granted' &&
      !isDevicePushSubscribed &&
      isPushServerConfigured &&
      isPushDbReady);

  const handleEnablePush = async () => {
    const res = await enableMobilePushNotifications();
    toast({
      title: res.ok ? 'تم التفعيل' : 'تعذر إكمال التفعيل',
      description: res.message,
      variant: res.ok ? 'default' : 'destructive',
    });
  };

  const handleTestPush = async () => {
    const res = await sendTestPushNotification();
    toast({
      title: res.ok ? 'تم إرسال الإشعار التجريبي' : 'فشل الإرسال التجريبي',
      description: res.message,
      variant: res.ok ? 'default' : 'destructive',
    });
  };

  const pendingCount = pendingNotifications.length;
  const totalHourCount = upcomingWithinHour.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative h-9 w-9 text-muted-foreground hover:text-primary"
          aria-label={
            totalHourCount > 0
              ? `المواعيد القادمة خلال ساعة (${totalHourCount})`
              : 'المواعيد القادمة خلال ساعة'
          }
          title="المواعيد القادمة خلال ساعة"
        >
          <Bell className="h-5 w-5" />
          {pendingCount > 0 ? (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white tabular-nums shadow-xs">
              {pendingCount}
            </span>
          ) : totalHourCount > 0 ? (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-muted-foreground/75 px-1 text-[10px] font-bold text-background tabular-nums">
              {totalHourCount}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        collisionPadding={12}
        className="w-[calc(100vw-2rem)] sm:w-96 p-0"
        dir="rtl"
      >
        <div className="flex items-center justify-between border-b px-3.5 py-2.5 bg-muted/30">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-primary" />
            <span className="text-sm font-bold">المواعيد القادمة خلال ساعة</span>
          </div>
          <Badge variant="secondary" className="text-xs tabular-nums">
            {totalHourCount}
          </Badge>
        </div>

        {/* Device / Browser Notification Permission Control */}
        <div className="border-b px-3.5 py-2.5 bg-muted/15 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground inline-flex items-center gap-1.5">
              {notificationStatus === 'granted' ? (
                <BellRing className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              ) : notificationStatus === 'denied' ? (
                <BellOff className="h-3.5 w-3.5 text-destructive shrink-0" />
              ) : (
                <Bell className="h-3.5 w-3.5 text-primary shrink-0" />
              )}
              <span>إشعارات الجهاز:</span>
            </span>

            {notificationStatus === 'granted' ? (
              <Badge
                variant="outline"
                className="border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 text-[11px]"
              >
                مفعّل
              </Badge>
            ) : notificationStatus === 'denied' ? (
              <Badge
                variant="outline"
                className="border-destructive/40 bg-destructive/10 text-destructive text-[11px]"
              >
                محظور
              </Badge>
            ) : notificationStatus === 'ios_requires_home_screen' ||
              notificationStatus === 'unsupported' ? (
              <Badge variant="secondary" className="text-[11px]">
                غير مدعوم
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[11px]">
                غير مفعّل
              </Badge>
            )}
          </div>

          {needsPushSync && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handleEnablePush()}
              disabled={isEnablingPush}
              className="h-8 w-full text-xs justify-center border-primary/30 text-primary hover:bg-primary/5"
            >
              {isEnablingPush ? (
                <Loader2 className="ms-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <BellRing className="ms-1.5 h-3.5 w-3.5" />
              )}
              <span>
                {isEnablingPush
                  ? 'جاري طلب الإذن...'
                  : notificationStatus === 'granted'
                    ? 'ربط الجهاز بإشعارات الخلفية'
                    : 'تفعيل إشعارات الجهاز'}
              </span>
            </Button>
          )}

          {notificationStatus === 'granted' && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void handleTestPush()}
              disabled={isSendingTestPush || isEnablingPush}
              className="h-8 w-full text-xs justify-center"
            >
              {isSendingTestPush ? (
                <Loader2 className="ms-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="ms-1.5 h-3.5 w-3.5" />
              )}
              <span>
                {isSendingTestPush ? 'جاري الإرسال...' : 'إرسال إشعار تجريبي الآن'}
              </span>
            </Button>
          )}

          {notificationStatus === 'denied' && (
            <p className="text-[11px] text-muted-foreground leading-relaxed flex items-start gap-1.5">
              <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-destructive" />
              <span>
                تم حظر الإشعارات في هذا المتصفح. لتفعيلها افتح إعدادات الموقع (بجانب
                شريط العنوان) واسمح بالإشعارات.
              </span>
            </p>
          )}

          {notificationStatus === 'ios_requires_home_screen' && (
            <p className="text-[11px] text-muted-foreground leading-relaxed flex items-start gap-1.5">
              <Info className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-600" />
              <span>
                على أجهزة iPhone وiPad، أضف الموقع إلى الشاشة الرئيسية (Add to Home
                Screen) وافتحه من الأيقونة لتفعيل إشعارات الجهاز.
              </span>
            </p>
          )}

          {notificationStatus === 'unsupported' && (
            <p className="text-[11px] text-muted-foreground leading-relaxed flex items-start gap-1.5">
              <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>
                إشعارات الجهاز غير مدعومة على هذا المتصفح أو الجهاز حالياً، وسيستمر
                عرض التنبيهات داخل النظام.
              </span>
            </p>
          )}
        </div>

        <div className="max-h-72 overflow-y-auto p-3 space-y-2.5">
          {upcomingWithinHour.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground space-y-1.5">
              <Clock className="h-8 w-8 mx-auto opacity-40" />
              <p className="font-medium text-foreground">
                لا توجد مواعيد نشطة خلال الساعة القادمة
              </p>
              <p>
                سيظهر إشعار تلقائياً عند اقتراب أي موعد مؤكد أو قيد الانتظار خلال 60
                دقيقة.
              </p>
            </div>
          ) : (
            upcomingWithinHour.map(
              ({ appointment, timeShort, minutesRemaining, isDismissed }) => {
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
                    className="rounded-lg border bg-card p-2.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <Link
                          href={`/patients/${appointment.patientId}`}
                          onClick={() => setOpen(false)}
                          className="block font-semibold text-sm text-primary hover:underline truncate"
                        >
                          {appointment.patientName}
                        </Link>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span
                            dir="ltr"
                            className="font-semibold text-foreground tabular-nums"
                          >
                            {timeShort}
                          </span>
                          <span>·</span>
                          <span>{formatMinutesRemainingArabic(minutesRemaining)}</span>
                        </div>
                      </div>
                      <AppointmentStatusBadge status={appointment.status} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t">
                      {whatsAppUrl ? (
                        <Button
                          size="sm"
                          asChild
                          className="h-7 px-2.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          <a
                            href={whatsAppUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => dismissAppointment(appointment.id)}
                          >
                            <MessageCircle className="ms-1 h-3.5 w-3.5" />
                            تذكير واتساب
                          </a>
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled
                          className="h-7 px-2.5 text-xs"
                        >
                          لا يوجد رقم
                        </Button>
                      )}

                      {isDismissed ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => restoreAppointment(appointment.id)}
                          className="h-7 px-2 text-[11px] text-muted-foreground hover:text-primary"
                          title="إعادة إظهار التنبيه في الشريط العلوي"
                        >
                          <RotateCcw className="ms-1 h-3 w-3" />
                          إعادة العرض
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => dismissAppointment(appointment.id)}
                          className="h-7 px-2 text-[11px]"
                        >
                          <Check className="ms-1 h-3 w-3" />
                          تم / إغلاق
                        </Button>
                      )}
                    </div>
                  </div>
                );
              }
            )
          )}
        </div>

        <div className="border-t px-3 py-2 bg-muted/20 flex justify-end">
          <Button
            variant="link"
            size="sm"
            asChild
            className="h-auto p-0 text-xs"
            onClick={() => setOpen(false)}
          >
            <Link href="/appointments">عرض جدول المواعيد الكامل</Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
