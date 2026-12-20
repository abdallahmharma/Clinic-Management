import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import type { User } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { getSupabasePublicConfig } from './config';
import {
  getSupabaseAuthCookieOptions,
  isInvalidRefreshTokenError,
} from './auth-errors';
import {
  fetchUserProfileById,
  isAdminRole,
  type UserProfile,
  type UserRole,
} from './roles';

export async function createServerSupabaseClient() {
  const config = getSupabasePublicConfig();
  if (!config) {
    return null;
  }

  const cookieStore = await cookies();
  const headerList = await headers();
  const forwardedProto = headerList.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const isHttps = forwardedProto === 'https';
  const authCookieOptions = getSupabaseAuthCookieOptions(isHttps);

  return createServerClient<Database>(config.url, config.anonKey, {
    cookieOptions: authCookieOptions,
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, {
              ...options,
              path: options?.path ?? authCookieOptions.path,
              sameSite: authCookieOptions.sameSite,
              secure: authCookieOptions.secure,
            });
          });
        } catch {
          // Called from a Server Component where mutating cookies is not allowed;
          // Middleware refreshes and writes session cookies on the response.
        }
      },
    },
  });
}

export async function getAuthenticatedServerUser(): Promise<{
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
  user: User | null;
}> {
  const supabase = await createServerSupabaseClient();
  if (!supabase) {
    return { supabase: null, user: null };
  }

  try {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) {
      return { supabase, user: null };
    }
    return { supabase, user };
  } catch (error) {
    if (!isInvalidRefreshTokenError(error)) {
      console.warn('[Clinic] Server auth lookup failed');
    }
    return { supabase, user: null };
  }
}

export interface ServerUserProfileResult {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
  user: User | null;
  profile: UserProfile | null;
  role: UserRole | null;
  isAdmin: boolean;
}

export async function getCurrentUserProfile(): Promise<ServerUserProfileResult> {
  const { supabase, user } = await getAuthenticatedServerUser();
  if (!supabase || !user) {
    return { supabase, user: null, profile: null, role: null, isAdmin: false };
  }

  const profile = await fetchUserProfileById(supabase, user.id);
  const role = profile?.role ?? null;
  const isAdmin = isAdminRole(role);

  return { supabase, user, profile, role, isAdmin };
}

export async function requireAdminPage(redirectPath = '/appointments'): Promise<{
  supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>;
  user: User;
  profile: UserProfile;
}> {
  const result = await getCurrentUserProfile();
  if (!result.supabase || !result.user) {
    redirect('/login');
  }
  if (!result.isAdmin || !result.profile) {
    redirect(redirectPath);
  }
  return {
    supabase: result.supabase,
    user: result.user,
    profile: result.profile,
  };
}

export async function requireAdminApi(): Promise<
  | {
      ok: true;
      supabase: NonNullable<Awaited<ReturnType<typeof createServerSupabaseClient>>>;
      user: User;
      profile: UserProfile;
    }
  | {
      ok: false;
      response: NextResponse;
    }
> {
  const result = await getCurrentUserProfile();
  if (!result.supabase || !result.user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'غير مصرح. يرجى تسجيل الدخول أولاً.' },
        { status: 401 }
      ),
    };
  }
  if (!result.isAdmin || !result.profile) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'ممنوع. هذه الصلاحية متاحة للأدمن فقط.' },
        { status: 403 }
      ),
    };
  }
  return {
    ok: true,
    supabase: result.supabase,
    user: result.user,
    profile: result.profile,
  };
}
