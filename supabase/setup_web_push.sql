-- =============================================================================
-- Clinic Management System — Web Push Notifications & 1-Hour Reminder Setup
-- =============================================================================
-- ملف آمن للتنفيذ أكثر من مرة (Idempotent).
-- يُنفّذ من داخل: Supabase Dashboard -> SQL Editor -> New query -> Run
--
-- ملاحظة مهمّة للتشغيل الآلي (Cron):
-- مسار /api/cron/appointment-reminders يعمل على الخادم بدون جلسة مستخدم، لذلك
-- يجب ضبط SUPABASE_SERVICE_ROLE_KEY و VAPID_PRIVATE_KEY و CRON_SECRET
-- في متغيرات البيئة على الخادم ليتمكن من قراءة اشتراكات الأجهزة وتحديث reminder_1h_sent_at.
-- =============================================================================

BEGIN;

-- 1) إضافة عمود تتبع إرسال تذكير قبل الموعد بساعة في جدول المواعيد (منع التكرار)
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS reminder_1h_sent_at TIMESTAMPTZ;

-- فهرس جزئي لتسريع استعلام المواعيد القادمة التي لم يُرسل لها تذكير بعد
CREATE INDEX IF NOT EXISTS idx_appointments_reminder_1h_pending
  ON public.appointments (date, time)
  WHERE reminder_1h_sent_at IS NULL AND status IN ('confirmed', 'pending');

-- 2) إنشاء جدول اشتراكات Web Push للأجهزة والهواتف
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NULL,
  device_label TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_error TEXT NULL,
  last_success_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_active
  ON public.push_subscriptions (is_active, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
  ON public.push_subscriptions (user_id);

-- 3) تفعيل RLS وحصر الوصول على المستخدمين الموثّقين (authenticated)
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.push_subscriptions FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.push_subscriptions TO authenticated;

DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'push_subscriptions'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.push_subscriptions', pol.policyname);
  END LOOP;
END $$;

CREATE POLICY "authenticated_select_own_push_subscriptions"
  ON public.push_subscriptions
  FOR SELECT
  TO authenticated
  USING (auth.role() = 'authenticated' AND (user_id = auth.uid() OR user_id IS NULL));

CREATE POLICY "authenticated_insert_own_push_subscriptions"
  ON public.push_subscriptions
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated' AND user_id = auth.uid());

CREATE POLICY "authenticated_update_own_push_subscriptions"
  ON public.push_subscriptions
  FOR UPDATE
  TO authenticated
  USING (auth.role() = 'authenticated' AND (user_id = auth.uid() OR user_id IS NULL))
  WITH CHECK (auth.role() = 'authenticated' AND user_id = auth.uid());

CREATE POLICY "authenticated_delete_own_push_subscriptions"
  ON public.push_subscriptions
  FOR DELETE
  TO authenticated
  USING (auth.role() = 'authenticated' AND (user_id = auth.uid() OR user_id IS NULL));

COMMIT;
