import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../database.types';

export type UserRole = 'admin' | 'reception' | (string & {});

export interface UserProfile {
  id: string;
  fullName: string | null;
  role: UserRole;
}

export function normalizeUserRole(rawRole: unknown): UserRole {
  if (typeof rawRole !== 'string') return 'reception';
  const normalized = rawRole.trim().toLowerCase();
  if (!normalized) return 'reception';
  return normalized as UserRole;
}

export function isAdminRole(role: unknown): boolean {
  return typeof role === 'string' && role.trim().toLowerCase() === 'admin';
}

export function mapProfileRow(
  row: { id: string; full_name: string | null; role: string } | null | undefined
): UserProfile | null {
  if (!row || !row.id) return null;
  return {
    id: row.id,
    fullName: typeof row.full_name === 'string' ? row.full_name.trim() || null : null,
    role: normalizeUserRole(row.role),
  };
}

export async function fetchUserProfileById(
  client: SupabaseClient<Database>,
  userId: string
): Promise<UserProfile | null> {
  if (!userId) return null;

  try {
    const { data, error } = await client
      .from('profiles')
      .select('id, full_name, role')
      .eq('id', userId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    return mapProfileRow(data);
  } catch {
    return null;
  }
}

export async function isUserAdminById(
  client: SupabaseClient<Database>,
  userId: string
): Promise<boolean> {
  const profile = await fetchUserProfileById(client, userId);
  return isAdminRole(profile?.role);
}
