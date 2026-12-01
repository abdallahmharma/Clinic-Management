export function sanitizeSupabaseEnvValue(value?: string): string | undefined {
  if (!value) return undefined;
  const cleaned = value.trim().replace(/^[\["']+/, '').replace(/[\]"']+$/, '').trim();
  return cleaned || undefined;
}

export function isValidSupabaseHttpUrl(value?: string): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export interface SupabasePublicConfig {
  url: string;
  anonKey: string;
}

export function getSupabasePublicConfig(): SupabasePublicConfig | null {
  const url = sanitizeSupabaseEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const anonKey = sanitizeSupabaseEnvValue(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

  if (
    !url ||
    !anonKey ||
    !isValidSupabaseHttpUrl(url) ||
    url.includes('your_supabase_url') ||
    anonKey.includes('your_supabase_anon_key')
  ) {
    return null;
  }

  return { url, anonKey };
}

const DEFAULT_AUTH_DOMAIN = 'clinic.com';

export function getAuthDomain(): string {
  const configured = sanitizeSupabaseEnvValue(process.env.NEXT_PUBLIC_AUTH_DOMAIN);
  if (!configured) return DEFAULT_AUTH_DOMAIN;
  const cleaned = configured.replace(/^@+/, '').toLowerCase();
  return cleaned || DEFAULT_AUTH_DOMAIN;
}

export function resolveAuthEmailFromIdentifier(identifier: string): string {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) return '';
  if (normalized.includes('@')) {
    return normalized;
  }
  return `${normalized}@${getAuthDomain()}`;
}

export function getUserDisplayName(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
} | null): string | null {
  if (!user) return null;

  const fullName = user.user_metadata?.full_name;
  if (typeof fullName === 'string' && fullName.trim().length > 0) {
    return fullName.trim();
  }

  const email = typeof user.email === 'string' ? user.email.trim() : '';
  if (!email) return null;

  const atIndex = email.indexOf('@');
  if (atIndex > 0) {
    return email.slice(0, atIndex);
  }

  return email;
}

