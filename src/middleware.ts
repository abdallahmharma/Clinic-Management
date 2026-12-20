import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { Database } from './lib/database.types';
import { getSupabasePublicConfig } from './lib/supabase/config';
import {
  getExpiredSupabaseAuthCookieOptions,
  getSupabaseAuthCookieOptions,
  isInvalidRefreshTokenError,
  isSupabaseAuthCookieName,
} from './lib/supabase/auth-errors';
import { isUserAdminById } from './lib/supabase/roles';

const PUBLIC_UNAUTHENTICATED_ROUTES = ['/login'];
const PUBLIC_API_PREFIXES = ['/api/whatsapp/webhook', '/api/cron/appointment-reminders'];
const ADMIN_PAGE_PREFIXES = ['/admin', '/whatsapp'];
const ADMIN_API_PREFIXES = ['/api/whatsapp/status', '/api/whatsapp/send'];

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function isPublicRoute(pathname: string): boolean {
  return matchesPrefix(pathname, PUBLIC_UNAUTHENTICATED_ROUTES);
}

function isPublicApiRoute(pathname: string): boolean {
  return matchesPrefix(pathname, PUBLIC_API_PREFIXES);
}

function isAdminPageRoute(pathname: string): boolean {
  return matchesPrefix(pathname, ADMIN_PAGE_PREFIXES);
}

function isAdminApiRoute(pathname: string): boolean {
  return matchesPrefix(pathname, ADMIN_API_PREFIXES);
}

function getSafeRedirectTarget(rawNext: string | null): string {
  if (!rawNext) return '/';
  const trimmed = rawNext.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  if (trimmed === '/login' || trimmed.startsWith('/login?')) {
    return '/';
  }
  return trimmed;
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Allow Meta WhatsApp Cloud API webhook verification & event delivery without clinic login
  if (isPublicApiRoute(pathname)) {
    return NextResponse.next();
  }

  const config = getSupabasePublicConfig();
  if (!config) {
    return NextResponse.next();
  }

  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const isHttps =
    request.nextUrl.protocol === 'https:' || forwardedProto === 'https';
  const authCookieOptions = getSupabaseAuthCookieOptions(isHttps);

  const pendingCookies: Array<{
    name: string;
    value: string;
    options?: CookieOptions;
  }> = [];

  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient<Database>(config.url, config.anonKey, {
    cookieOptions: authCookieOptions,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        supabaseResponse = NextResponse.next({
          request,
        });
        cookiesToSet.forEach(({ name, value, options }) => {
          const mergedOptions: CookieOptions = {
            ...options,
            path: options?.path ?? authCookieOptions.path,
            sameSite: authCookieOptions.sameSite,
            secure: authCookieOptions.secure,
          };
          pendingCookies.push({ name, value, options: mergedOptions });
          supabaseResponse.cookies.set(name, value, mergedOptions);
        });
      },
    },
  });

  // Always validate user session via getUser() rather than getSession()
  let user = null;
  let shouldClearAuthCookies = false;

  try {
    const {
      data: { user: fetchedUser },
      error,
    } = await supabase.auth.getUser();

    if (error) {
      if (isInvalidRefreshTokenError(error)) {
        shouldClearAuthCookies = true;
      }
      user = null;
    } else {
      user = fetchedUser;
    }
  } catch (error) {
    if (isInvalidRefreshTokenError(error)) {
      shouldClearAuthCookies = true;
    }
    user = null;
  }

  const staleAuthCookieNames = shouldClearAuthCookies
    ? Array.from(
        new Set(
          [
            ...request.cookies.getAll().map((c) => c.name),
            ...pendingCookies.map((c) => c.name),
          ].filter(isSupabaseAuthCookieName)
        )
      )
    : [];

  const applyCookiesToResponse = (response: NextResponse) => {
    for (const { name, value, options } of pendingCookies) {
      if (shouldClearAuthCookies && isSupabaseAuthCookieName(name)) {
        continue;
      }
      response.cookies.set(name, value, options);
    }

    if (staleAuthCookieNames.length > 0) {
      const expiredOptions = getExpiredSupabaseAuthCookieOptions(isHttps);
      for (const name of staleAuthCookieNames) {
        response.cookies.set(name, '', expiredOptions);
      }
    }
  };

  if (staleAuthCookieNames.length > 0) {
    for (const name of staleAuthCookieNames) {
      request.cookies.delete(name);
    }
    applyCookiesToResponse(supabaseResponse);
  }

  if (!user) {
    if (pathname.startsWith('/api/')) {
      const unauthorizedResponse = NextResponse.json(
        { error: 'غير مصرح. يرجى تسجيل الدخول أولاً.' },
        { status: 401 }
      );
      applyCookiesToResponse(unauthorizedResponse);
      return unauthorizedResponse;
    }

    if (!isPublicRoute(pathname)) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = '/login';
      const target = `${pathname}${search}`;
      if (target && target !== '/') {
        loginUrl.searchParams.set('next', target);
      } else {
        loginUrl.search = '';
      }
      const redirectResponse = NextResponse.redirect(loginUrl);
      applyCookiesToResponse(redirectResponse);
      return redirectResponse;
    }

    return supabaseResponse;
  }

  // Enforce admin-only access on protected admin pages & APIs using public.profiles.role
  if (isAdminPageRoute(pathname) || isAdminApiRoute(pathname)) {
    const isAdmin = await isUserAdminById(supabase, user.id);
    if (!isAdmin) {
      if (isAdminApiRoute(pathname)) {
        const forbiddenResponse = NextResponse.json(
          { error: 'ممنوع. هذه الصلاحية متاحة للأدمن فقط.' },
          { status: 403 }
        );
        applyCookiesToResponse(forbiddenResponse);
        return forbiddenResponse;
      }

      const fallbackUrl = request.nextUrl.clone();
      fallbackUrl.pathname = '/appointments';
      fallbackUrl.search = '';
      const redirectResponse = NextResponse.redirect(fallbackUrl);
      applyCookiesToResponse(redirectResponse);
      return redirectResponse;
    }
  }

  // Authenticated user visiting /login -> redirect into the clinic app
  if (isPublicRoute(pathname)) {
    const safeNext = getSafeRedirectTarget(request.nextUrl.searchParams.get('next'));
    const destinationUrl = new URL(safeNext, request.url);
    const redirectResponse = NextResponse.redirect(destinationUrl);
    applyCookiesToResponse(redirectResponse);
    return redirectResponse;
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest\\.webmanifest|manifest\\.json|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|webmanifest|json)$).*)',
  ],
};
