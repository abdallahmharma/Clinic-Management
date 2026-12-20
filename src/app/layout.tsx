
import type { Metadata, Viewport } from 'next';
import { Tajawal } from 'next/font/google'; // Using Tajawal for better Arabic support
import './globals.css';
import { Navbar } from '@/components/layout/Navbar';
import { AuthProvider } from '@/components/layout/AuthProvider';
import { UpcomingAppointmentsProvider } from '@/components/layout/UpcomingAppointmentsContext';
import { UpcomingAppointmentsBanner } from '@/components/layout/UpcomingAppointmentsBanner';
import { Toaster } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';

const tajawal = Tajawal({
  weight: ['400', '500', '700'],
  subsets: ['arabic', 'latin'],
  variable: '--font-tajawal',
});

export const viewport: Viewport = {
  themeColor: '#4a6cf7',
  width: 'device-width',
  initialScale: 1,
};

export const metadata: Metadata = {
  title: 'Clinic Management - إدارة العيادات',
  description: 'نظام إدارة المرضى والمواعيد للعيادات الطبية - Clinic Management System',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'العيادة',
  },
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl">
      <body className={cn(tajawal.variable, 'font-sans antialiased min-h-screen flex flex-col')}>
        <AuthProvider>
          <UpcomingAppointmentsProvider>
            <Navbar />
            <UpcomingAppointmentsBanner />
            <main className="flex-grow container mx-auto px-4 py-8 sm:px-6 lg:px-8 print:p-0 print:max-w-none">
              {children}
            </main>
            <Toaster />
            <footer className="py-6 text-center text-sm text-muted-foreground border-t print:hidden">
              © {new Date().getFullYear()} ABOD OMAR
            </footer>
          </UpcomingAppointmentsProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
