"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Home,
  Users,
  CalendarDays,
  Stethoscope,
  MessageSquare,
  ShieldCheck,
  LogOut,
  Loader2,
  User,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { UpcomingAppointmentsBell } from './UpcomingAppointmentsBell';
import { useAuth } from './AuthProvider';
import { isSupabaseConfigured } from '@/lib/supabaseClient';
import { getUserDisplayName } from '@/lib/supabase/config';

const baseNavItems = [
  { href: '/', label: 'لوحة التحكم', icon: Home },
  { href: '/patients', label: 'المرضى', icon: Users },
  { href: '/appointments', label: 'المواعيد', icon: CalendarDays },
];

const adminNavItems = [
  { href: '/whatsapp', label: 'ربط واتساب', icon: MessageSquare },
  { href: '/admin', label: 'لوحة الإدارة', icon: ShieldCheck },
];

export function Navbar() {
  const pathname = usePathname();
  const { user, profile, isAdmin, isRoleLoading, isSigningOut, signOut } = useAuth();
  const isLoginRoute = pathname === '/login';
  const showAuthenticatedNav = !isLoginRoute && (!isSupabaseConfigured || Boolean(user));
  const showAdminLinks = isSupabaseConfigured && Boolean(user) && !isRoleLoading && isAdmin;
  const navItems = showAdminLinks ? [...baseNavItems, ...adminNavItems] : baseNavItems;
  const displayUserName = profile?.fullName || getUserDisplayName(user);

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border/40 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 shadow-sm print:hidden">
      <div className="container flex h-16 max-w-screen-2xl items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
        <Link
          href={showAuthenticatedNav ? '/' : '/login'}
          className="flex items-center gap-2 text-primary hover:text-primary/80 transition-colors min-w-0"
        >
          <Stethoscope className="h-7 w-7 shrink-0" />
          <h1 className="text-lg sm:text-xl font-bold truncate">Clinic Management</h1>
        </Link>

        {showAuthenticatedNav ? (
          <nav className="flex items-center gap-1 sm:gap-2">
            {navItems.map((item) => (
              <Button
                key={item.href}
                variant="ghost"
                asChild
                className={cn(
                  'text-sm font-medium transition-colors hover:text-primary',
                  pathname === item.href || (item.href !== '/' && pathname.startsWith(`${item.href}/`))
                    ? 'text-primary bg-primary/10'
                    : 'text-muted-foreground'
                )}
              >
                <Link href={item.href} className="flex items-center gap-2 p-2">
                  <item.icon className="h-5 w-5" />
                  <span className="hidden sm:inline">{item.label}</span>
                </Link>
              </Button>
            ))}

            <UpcomingAppointmentsBell />

            {isSupabaseConfigured && user && (
              <div className="flex items-center gap-1.5 sm:gap-2">
                {displayUserName && (
                  <span
                    className="hidden sm:inline-flex items-center gap-1.5 rounded-full border bg-muted/50 px-2.5 py-1 text-xs font-medium text-foreground max-w-[140px] truncate"
                    title={user.email || displayUserName}
                  >
                    <User className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span className="truncate">{displayUserName}</span>
                  </span>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={signOut}
                  disabled={isSigningOut}
                  className="h-9 px-2.5 sm:px-3 text-xs sm:text-sm gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  title={displayUserName ? `تسجيل الخروج (${displayUserName})` : 'تسجيل الخروج'}
                  aria-label="تسجيل الخروج"
                >
                  {isSigningOut ? (
                    <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  ) : (
                    <LogOut className="h-4 w-4 shrink-0" />
                  )}
                  <span className="hidden md:inline">
                    {isSigningOut ? 'جاري الخروج...' : 'تسجيل الخروج'}
                  </span>
                </Button>
              </div>
            )}
          </nav>
        ) : null}
      </div>
    </header>
  );
}
