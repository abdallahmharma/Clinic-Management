"use client";

import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabaseClient';
import {
  clearBrowserSupabaseAuthCookies,
  isInvalidRefreshTokenError,
} from '@/lib/supabase/auth-errors';
import {
  fetchUserProfileById,
  isAdminRole,
  type UserProfile,
  type UserRole,
} from '@/lib/supabase/roles';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  role: UserRole | null;
  isAdmin: boolean;
  isAuthLoading: boolean;
  isRoleLoading: boolean;
  isSigningOut: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = React.useState<User | null>(null);
  const [profile, setProfile] = React.useState<UserProfile | null>(null);
  const [isAuthLoading, setIsAuthLoading] = React.useState<boolean>(isSupabaseConfigured);
  const [isRoleLoading, setIsRoleLoading] = React.useState<boolean>(isSupabaseConfigured);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const isClearingInvalidSessionRef = React.useRef(false);
  const pathnameRef = React.useRef(pathname);

  React.useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const clearInvalidSession = React.useCallback(async () => {
    if (isClearingInvalidSessionRef.current) return;
    isClearingInvalidSessionRef.current = true;

    try {
      clearBrowserSupabaseAuthCookies();
      if (supabase) {
        try {
          await supabase.auth.signOut({ scope: 'local' });
        } catch {
          // Local sign-out best effort; cookies were already expired above.
        }
      }
      setUser(null);
      setProfile(null);
      setIsRoleLoading(false);
      if (pathnameRef.current && pathnameRef.current !== '/login') {
        router.replace('/login');
      }
    } finally {
      isClearingInvalidSessionRef.current = false;
    }
  }, [router]);

  React.useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setUser(null);
      setProfile(null);
      setIsAuthLoading(false);
      setIsRoleLoading(false);
      return;
    }

    let isMounted = true;

    supabase.auth
      .getUser()
      .then(({ data, error }) => {
        if (!isMounted) return;
        if (error) {
          setUser(null);
          setProfile(null);
          if (isInvalidRefreshTokenError(error)) {
            void clearInvalidSession();
          }
          return;
        }
        setUser(data.user ?? null);
        if (!data.user) {
          setProfile(null);
        }
      })
      .catch((error) => {
        if (!isMounted) return;
        setUser(null);
        setProfile(null);
        if (isInvalidRefreshTokenError(error)) {
          void clearInvalidSession();
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsAuthLoading(false);
        }
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!isMounted) return;
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      if (!nextUser) {
        setProfile(null);
        setIsRoleLoading(false);
      }
      setIsAuthLoading(false);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [clearInvalidSession]);

  React.useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setProfile(null);
      setIsRoleLoading(false);
      return;
    }

    if (isAuthLoading) {
      return;
    }

    if (!user?.id) {
      setProfile(null);
      setIsRoleLoading(false);
      return;
    }

    let isCancelled = false;
    setIsRoleLoading(true);

    fetchUserProfileById(supabase, user.id)
      .then((loadedProfile) => {
        if (isCancelled) return;
        setProfile(loadedProfile);
      })
      .catch(() => {
        if (isCancelled) return;
        setProfile(null);
      })
      .finally(() => {
        if (!isCancelled) {
          setIsRoleLoading(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [user?.id, isAuthLoading]);

  const signOut = React.useCallback(async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      if (supabase) {
        try {
          const { error } = await supabase.auth.signOut();
          if (error) {
            await supabase.auth.signOut({ scope: 'local' });
            if (isInvalidRefreshTokenError(error)) {
              clearBrowserSupabaseAuthCookies();
            }
          }
        } catch {
          clearBrowserSupabaseAuthCookies();
          try {
            await supabase.auth.signOut({ scope: 'local' });
          } catch {
            // Best-effort cleanup.
          }
        }
      }
      setUser(null);
      setProfile(null);
      router.replace('/login');
      router.refresh();
    } catch (error) {
      console.error('Sign out error:', error);
    } finally {
      setIsSigningOut(false);
    }
  }, [isSigningOut, router]);

  const role = profile?.role ?? null;
  const isAdmin = isAdminRole(role);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      user,
      profile,
      role,
      isAdmin,
      isAuthLoading,
      isRoleLoading,
      isSigningOut,
      signOut,
    }),
    [user, profile, role, isAdmin, isAuthLoading, isRoleLoading, isSigningOut, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
