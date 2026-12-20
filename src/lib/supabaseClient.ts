import { createBrowserClient } from '@supabase/ssr';
import type { Database } from './database.types';
import { getSupabasePublicConfig } from './supabase/config';
import { getSupabaseAuthCookieOptions } from './supabase/auth-errors';

const config = getSupabasePublicConfig();

function createTypedSupabaseClient() {
  const isHttps =
    typeof window !== 'undefined' && window.location?.protocol === 'https:';

  return createBrowserClient<Database>(config!.url, config!.anonKey, {
    cookieOptions: getSupabaseAuthCookieOptions(isHttps),
  });
}

export type TypedSupabaseClient = ReturnType<typeof createTypedSupabaseClient>;

let clientInstance: TypedSupabaseClient | null = null;
if (config) {
  try {
    clientInstance = createTypedSupabaseClient();
  } catch (error) {
    console.warn('[Clinic] Failed to initialize Supabase browser client:', error);
    clientInstance = null;
  }
} else {
  console.warn('[Clinic] Supabase env vars missing or invalid — using in-memory mock data store');
}

export const supabase: TypedSupabaseClient | null = clientInstance;
export const isSupabaseConfigured = Boolean(clientInstance);

export interface PatientRow {
  id: string;
  name: string;
  age: number;
  phone: string;
  image_urls: string[] | null;
  created_at: string;
}

export interface AppointmentRow {
  id: string;
  patient_id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  type: string;
  notes?: string | null;
  created_at: string;
}
