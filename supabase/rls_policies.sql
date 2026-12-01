-- =============================================================================
-- Clinic Management System — Row Level Security (RLS) & Auth Policies
-- =============================================================================
-- كيفية التطبيق بأمان في Supabase:
-- 1. أنشئ حساب المستخدم/الطبيب أولاً من لوحة Supabase:
--    Authentication -> Users -> Add user -> Create new user (Email + Password)
--    (تأكد من تفعيل "Auto Confirm User" أو تأكيد البريد قبل تسجيل الدخول).
-- 2. افتح Supabase Dashboard -> SQL Editor -> New query، والصق هذا الملف ثم نفّذه (Run).
-- 3. ملاحظة لميزة Webhook واتساب (/api/whatsapp/webhook):
--    يستقبل الـ Webhook طلبات خارجية من خوادم Meta بدون جلسة مستخدم، لذلك عند تفعيل RLS
--    يجب ضبط SUPABASE_SERVICE_ROLE_KEY في متغيرات البيئة على الخادم ليتمكن الـ Webhook
--    من حفظ الرسائل الواردة في whatsapp_messages بشكل آمن.
-- =============================================================================

BEGIN;

-- 1) تنظيف أي سياسات قديمة أو مفتوحة لـ anon / public على جداول العيادة الأساسية
DO $$
DECLARE
  target_table text;
  pol record;
BEGIN
  FOREACH target_table IN ARRAY ARRAY[
    'patients',
    'appointments',
    'whatsapp_connections',
    'whatsapp_messages'
  ]
  LOOP
    IF to_regclass(format('public.%I', target_table)) IS NOT NULL THEN
      FOR pol IN
        SELECT policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = target_table
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, target_table);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- 2) تفعيل RLS وحصر الصلاحيات على المستخدمين الموثّقين (authenticated) لجدول patients
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.patients FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.patients TO authenticated;

CREATE POLICY "authenticated_select_patients"
  ON public.patients
  FOR SELECT
  TO authenticated
  USING (auth.role() = 'authenticated');

CREATE POLICY "authenticated_insert_patients"
  ON public.patients
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated');

CREATE POLICY "authenticated_update_patients"
  ON public.patients
  FOR UPDATE
  TO authenticated
  USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');

CREATE POLICY "authenticated_delete_patients"
  ON public.patients
  FOR DELETE
  TO authenticated
  USING (auth.role() = 'authenticated');

-- 3) تفعيل RLS وحصر الصلاحيات على المستخدمين الموثّقين (authenticated) لجدول appointments
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.appointments FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.appointments TO authenticated;

CREATE POLICY "authenticated_select_appointments"
  ON public.appointments
  FOR SELECT
  TO authenticated
  USING (auth.role() = 'authenticated');

CREATE POLICY "authenticated_insert_appointments"
  ON public.appointments
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.role() = 'authenticated');

CREATE POLICY "authenticated_update_appointments"
  ON public.appointments
  FOR UPDATE
  TO authenticated
  USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');

CREATE POLICY "authenticated_delete_appointments"
  ON public.appointments
  FOR DELETE
  TO authenticated
  USING (auth.role() = 'authenticated');

-- 4) تفعيل RLS لجداول واتساب (إن كانت موجودة في قاعدة البيانات)
DO $$
BEGIN
  IF to_regclass('public.whatsapp_connections') IS NOT NULL THEN
    ALTER TABLE public.whatsapp_connections ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.whatsapp_connections FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.whatsapp_connections TO authenticated;

    CREATE POLICY "authenticated_all_whatsapp_connections"
      ON public.whatsapp_connections
      FOR ALL
      TO authenticated
      USING (auth.role() = 'authenticated')
      WITH CHECK (auth.role() = 'authenticated');
  END IF;

  IF to_regclass('public.whatsapp_messages') IS NOT NULL THEN
    ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public.whatsapp_messages FROM anon;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.whatsapp_messages TO authenticated;

    CREATE POLICY "authenticated_all_whatsapp_messages"
      ON public.whatsapp_messages
      FOR ALL
      TO authenticated
      USING (auth.role() = 'authenticated')
      WITH CHECK (auth.role() = 'authenticated');
  END IF;
END $$;

-- 5) سياسات التخزين السحابي لصور المرضى (Bucket: patient-images)
--    تسمح فقط للمستخدمين الموثّقين برفع الصور وعرضها عبر Signed URLs وحذفها.
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname LIKE 'clinic_patient_images_%'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects', pol.policyname);
  END LOOP;

  CREATE POLICY "clinic_patient_images_select_authenticated"
    ON storage.objects
    FOR SELECT
    TO authenticated
    USING (bucket_id = 'patient-images' AND auth.role() = 'authenticated');

  CREATE POLICY "clinic_patient_images_insert_authenticated"
    ON storage.objects
    FOR INSERT
    TO authenticated
    WITH CHECK (bucket_id = 'patient-images' AND auth.role() = 'authenticated');

  CREATE POLICY "clinic_patient_images_update_authenticated"
    ON storage.objects
    FOR UPDATE
    TO authenticated
    USING (bucket_id = 'patient-images' AND auth.role() = 'authenticated')
    WITH CHECK (bucket_id = 'patient-images' AND auth.role() = 'authenticated');

  CREATE POLICY "clinic_patient_images_delete_authenticated"
    ON storage.objects
    FOR DELETE
    TO authenticated
    USING (bucket_id = 'patient-images' AND auth.role() = 'authenticated');
END $$;

COMMIT;
