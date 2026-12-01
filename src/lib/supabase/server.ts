import { cookies, headers } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import type { User } from '@supabase/supabase-js';
import type { Database } from '../database.types';
import { getSupabasePublicConfig } from './config';

export async function createServerSupabaseClient() {
  const config = getSupabasePublicConfig();
  if (!config) {
    return null;
  }

  const cookieStore = await cookies();
  const headerList = await headers();
  const forwardedProto = headerList.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const isHttps = forwardedProto === 'https';

  return createServerClient<Database>(config.url, config.anonKey, {
    cookieOptions: {
      path: '/',
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, {
              ...options,
              path: options?.path ?? '/',
              sameSite: isHttps ? 'none' : 'lax',
              secure: isHttps,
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
    if (error) {
      return { supabase, user: null };
    }
    return { supabase, user };
  } catch {
    return { supabase, user: null };
  }
}
