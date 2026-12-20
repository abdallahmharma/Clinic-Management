"use client";

import * as React from 'react';
import {
  BellOff,
  BellRing,
  CheckCircle2,
  Loader2,
  Send,
  Smartphone,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { useUpcomingAppointments } from '@/components/layout/UpcomingAppointmentsContext';
import { PWAInstallButton } from '@/components/pwa/PWAInstallButton';
import { useToast } from '@/hooks/use-toast';

export function MobilePushPanel() {
  const { toast } = useToast();
  const {
    notificationStatus,
    isRequestingNotificationPermission,
    isSubscribingPush,
    isSendingTestPush,
    isDevicePushSubscribed,
    isPushServerConfigured,
    isPushDbReady,
    activeDevicesCount,
    pushStatusMessage,
    enableMobilePushNotifications,
    sendTestPushNotification,
  } = useUpcomingAppointments();

  const isBusyEnabling = isRequestingNotificationPermission || isSubscribingPush;

  const handleEnablePush = async () => {
    const result = await enableMobilePushNotifications();
    toast({
      title: result.ok ? 'تم التفعيل' : 'تعذر إكمال التفعيل',
      description: result.message,
      variant: result.ok ? 'default' : 'destructive',
    });
  };

  const handleSendTestPush = async () => {
    const result = await sendTestPushNotification();
    toast({
      title: result.ok ? 'تم إرسال الإشعار التجريبي' : 'فشل الإرسال التجريبي',
      description: result.message,
      variant: result.ok ? 'default' : 'destructive',
    });
  };

  const renderPermissionBadge = () => {
    if (notificationStatus === 'granted') {
      return (
        <Badge
          variant="outline"
          className="border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 text-xs gap-1"
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          مفعّل
        </Badge>
      );
    }

    if (notificationStatus === 'denied') {
      return (
        <Badge
          variant="outline"
          className="border-destructive/40 bg-destructive/10 text-destructive text-xs gap-1"
        >
          <BellOff className="h-3.5 w-3.5" />
          مرفوض
        </Badge>
      );
    }

    if (
      notificationStatus === 'ios_requires_home_screen' ||
      notificationStatus === 'unsupported'
    ) {
      return (
        <Badge variant="secondary" className="text-xs">
          غير مدعوم
        </Badge>
      );
    }

    return (
      <Badge variant="outline" className="text-xs">
        غير مفعّل
      </Badge>
    );
  };

  const showActivateButton =
    notificationStatus === 'default' ||
    (notificationStatus === 'granted' && !isDevicePushSubscribed && isPushServerConfigured && isPushDbReady);

  return (
    <Card className="border-primary/20 bg-primary/[0.02] shadow-sm">
      <CardContent className="p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="mt-0.5 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary shrink-0">
            <Smartphone className="h-5 w-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-semibold text-foreground">
                إشعارات الهاتف قبل الموعد بساعة
              </h2>
              {renderPermissionBadge()}
              {isDevicePushSubscribed && (
                <Badge
                  variant="secondary"
                  className="text-[11px] bg-primary/10 text-primary"
                >
                  الجهاز متصل بالخلفية
                </Badge>
              )}
              {activeDevicesCount > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  ({activeDevicesCount} {activeDevicesCount === 1 ? 'جهاز مسجل' : 'أجهزة مسجلة'})
                </span>
              )}
            </div>

            <p className="text-xs text-muted-foreground leading-relaxed">
              {notificationStatus === 'ios_requires_home_screen'
                ? 'لتلقي إشعارات الخلفية على iPhone وiPad، أضف النظام للشاشة الرئيسية من Safari أولاً ثم افتحه وفعّل الإشعارات.'
                : notificationStatus === 'denied'
                  ? 'تم حظر إذن الإشعارات في هذا المتصفح. افتح إعدادات الموقع في شريط العنوان واسمح بالإشعارات ثم حدّث الصفحة.'
                  : notificationStatus === 'unsupported'
                    ? 'هذا المتصفح لا يدعم Web Push في الوضع الحالي. استخدم Chrome أو Safari (PWA) على HTTPS لتلقي الإشعارات.'
                    : pushStatusMessage ||
                      'فعّل إشعارات الهاتف لاستقبال تنبيه تلقائي قبل كل موعد بساعة حتى عند إغلاق المتصفح.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <PWAInstallButton className="h-9 text-xs" />

          {showActivateButton && (
            <Button
              type="button"
              size="sm"
              onClick={() => void handleEnablePush()}
              disabled={isBusyEnabling}
              className="h-9 text-xs gap-1.5"
            >
              {isBusyEnabling ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              ) : (
                <BellRing className="h-4 w-4 shrink-0" />
              )}
              <span>
                {isBusyEnabling
                  ? 'جاري التفعيل...'
                  : notificationStatus === 'granted'
                    ? 'ربط هذا الجهاز بالإشعارات'
                    : 'تفعيل إشعارات الهاتف'}
              </span>
            </Button>
          )}

          <Button
            type="button"
            size="sm"
            variant={notificationStatus === 'granted' ? 'default' : 'outline'}
            onClick={() => void handleSendTestPush()}
            disabled={
              isSendingTestPush ||
              isBusyEnabling ||
              notificationStatus === 'denied' ||
              notificationStatus === 'unsupported' ||
              notificationStatus === 'ios_requires_home_screen'
            }
            className="h-9 text-xs gap-1.5"
          >
            {isSendingTestPush ? (
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
            ) : (
              <Send className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>
              {isSendingTestPush ? 'جاري الإرسال...' : 'إرسال إشعار تجريبي الآن'}
            </span>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
