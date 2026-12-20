import { AdminDashboardClient } from '@/components/admin/AdminDashboardClient';
import { getUserDisplayName } from '@/lib/supabase/config';
import { requireAdminPage } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const { user, profile } = await requireAdminPage('/appointments');
  const adminDisplayName =
    profile.fullName || getUserDisplayName(user) || 'المدير';

  return <AdminDashboardClient adminDisplayName={adminDisplayName} />;
}
