import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import type { Database } from './lib/database.types';
import { getSupabasePublicConfig } from './lib/supabase/config';

const PUBLIC_UNAUTHENTICATED_ROUTES = ['/login'];
const PUBLIC_API_PREFIXES = ['/api/whatsapp/webhook'];

function isPublicRoute(pathname: string): boolean {
  return PUBLIC_UNAUTHENTICATED_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

function isPublicApiRoute(pathname: string): boolean {
  return PUBLIC_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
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

  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient<Database>(config.url, config.anonKey, {
    cookieOptions: {
      path: '/',
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
    },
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
          supabaseResponse.cookies.set(name, value, {
            ...options,
            path: options?.path ?? '/',
            sameSite: isHttps ? 'none' : 'lax',
            secure: isHttps,
          });
        });
      },
    },
  });

  // Always validate user session via getUser() rather than getSession()
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { error: 'غير مصرح. يرجى تسجيل الدخول أولاً.' },
        { status: 401 }
      );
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
      supabaseResponse.cookies.getAll().forEach((cookie) => {
        redirectResponse.cookies.set(cookie);
      });
      return redirectResponse;
    }

    return supabaseResponse;
  }

  // Authenticated user visiting /login -> redirect into the clinic app
  if (isPublicRoute(pathname)) {
    const safeNext = getSafeRedirectTarget(request.nextUrl.searchParams.get('next'));
    const destinationUrl = new URL(safeNext, request.url);
    const redirectResponse = NextResponse.redirect(destinationUrl);
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      redirectResponse.cookies.set(cookie);
    });
    return redirectResponse;
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map)$).*)',
  ],
};
