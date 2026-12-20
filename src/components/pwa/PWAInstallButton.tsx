"use client";

import * as React from 'react';
import { Download, Share, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    React.useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = React.useState(false);
  const [isIOS, setIsIOS] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;

    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    setIsInstalled(Boolean(standalone));

    const ua = window.navigator.userAgent.toLowerCase();
    const platform = window.navigator.platform || '';
    const maxTouch = window.navigator.maxTouchPoints || 0;
    setIsIOS(/iphone|ipad|ipod/.test(ua) || (platform === 'MacIntel' && maxTouch > 1));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = React.useCallback(async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }, [deferredPrompt]);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function PWAInstallButton({
  className,
}: {
  className?: string;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = React.useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => void install()}
        className={className}
      >
        <Download className="ms-1.5 h-4 w-4 shrink-0" />
        <span>تثبيت التطبيق على الهاتف</span>
      </Button>
    );
  }

  if (isIOS) {
    return (
      <>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setShowIOSGuide(true)}
          className={className}
        >
          <Smartphone className="ms-1.5 h-4 w-4 shrink-0" />
          <span>تثبيت على iPhone / iPad</span>
        </Button>

        <Dialog open={showIOSGuide} onOpenChange={setShowIOSGuide}>
          <DialogContent className="sm:max-w-md" dir="rtl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Share className="h-5 w-5 text-primary" />
                تثبيت التطبيق لتفعيل إشعارات iPhone
              </DialogTitle>
              <DialogDescription>
                تتطلب أجهزة Apple إضافة تطبيق الويب إلى الشاشة الرئيسية أولاً لتعمل إشعارات Push:
              </DialogDescription>
            </DialogHeader>
            <ol className="space-y-2.5 text-sm text-foreground list-decimal list-inside pt-1">
              <li>
                افتح هذه الصفحة عبر متصفح <strong>Safari</strong>.
              </li>
              <li>
                اضغط على زر <strong>المشاركة (Share)</strong> في شريط المتصفح السفلي.
              </li>
              <li>
                اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong> ثم اضغط <strong>إضافة</strong>.
              </li>
              <li>
                افتح التطبيق من أيقونته على الشاشة الرئيسية ثم اضغط <strong>تفعيل إشعارات الهاتف</strong>.
              </li>
            </ol>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  return null;
}
