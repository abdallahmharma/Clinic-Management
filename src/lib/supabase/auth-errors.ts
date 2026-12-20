export interface SupabaseCookieOptionShape {
  path: string;
  sameSite: 'none' | 'lax';
  secure: boolean;
}

export function getSupabaseAuthCookieOptions(
  isHttps: boolean
): SupabaseCookieOptionShape {
  return {
    path: '/',
    sameSite: isHttps ? 'none' : 'lax',
    secure: isHttps,
  };
}

export function getExpiredSupabaseAuthCookieOptions(isHttps: boolean) {
  return {
    ...getSupabaseAuthCookieOptions(isHttps),
    maxAge: 0,
    expires: new Date(0),
  };
}

export function isSupabaseAuthCookieName(name: string): boolean {
  return name.startsWith('sb-') && /-auth-token(?:\.\d+)?$/.test(name);
}

export function isInvalidRefreshTokenError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    if (typeof error === 'string') {
      const lower = error.toLowerCase();
      return (
        lower.includes('invalid refresh token') ||
        lower.includes('refresh token not found') ||
        lower.includes('refresh_token_not_found')
      );
    }
    return false;
  }

  const record = error as {
    code?: unknown;
    error_code?: unknown;
    message?: unknown;
    msg?: unknown;
    name?: unknown;
  };

  const code =
    typeof record.code === 'string'
      ? record.code.toLowerCase()
      : typeof record.error_code === 'string'
        ? record.error_code.toLowerCase()
        : '';

  if (
    code === 'refresh_token_not_found' ||
    code === 'invalid_refresh_token'
  ) {
    return true;
  }

  const message =
    typeof record.message === 'string'
      ? record.message.toLowerCase()
      : typeof record.msg === 'string'
        ? record.msg.toLowerCase()
        : '';

  return (
    message.includes('invalid refresh token') ||
    message.includes('refresh token not found') ||
    message.includes('refresh_token_not_found')
  );
}

export function clearBrowserSupabaseAuthCookies(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }

  const isHttps = window.location?.protocol === 'https:';
  const cookiePairs = document.cookie ? document.cookie.split(';') : [];
  const names = new Set<string>();

  for (const pair of cookiePairs) {
    const eqIndex = pair.indexOf('=');
    const rawName = (eqIndex >= 0 ? pair.slice(0, eqIndex) : pair).trim();
    if (rawName && isSupabaseAuthCookieName(rawName)) {
      names.add(rawName);
    }
  }

  for (const name of names) {
    const base = `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    if (isHttps) {
      document.cookie = `${base}; SameSite=None; Secure`;
    }
    document.cookie = `${base}; SameSite=Lax`;
  }
}
