-- =============================================================================
-- Clinic Management System — Appointments & Patients Performance Indexes
-- =============================================================================
-- ملف آمن للتنفيذ أكثر من مرة (Idempotent) باستخدام IF NOT EXISTS.
-- يُنفّذ من داخل: Supabase Dashboard -> SQL Editor -> New query -> Run
-- الهدف: تسريع تحميل صفحة المواعيد (/appointments)، الترتيب، الفلترة بالتاريخ والحالة،
--       والبحث بالاسم، رقم الهاتف، نوع الجلسة، الملاحظات، واسم الموظف (created_by_name).
-- =============================================================================

-- 1) تفعيل امتداد pg_trgm لتسريع استعلامات البحث الجزئي (ILIKE '%...%')
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2) فهارس جدول المواعيد (public.appointments)
-- تسريع الفلترة والترتيب حسب التاريخ والوقت (عرض جميع المواعيد والتاريخ المحدد)
CREATE INDEX IF NOT EXISTS idx_appointments_date_time_id
  ON public.appointments (date DESC, time ASC, id DESC);

-- تسريع جلب المواعيد القادمة بالترتيب الزمني التصاعدي
CREATE INDEX IF NOT EXISTS idx_appointments_date_asc_time_id
  ON public.appointments (date ASC, time ASC, id ASC);

-- تسريع الفلترة والعدّ حسب الحالة والتاريخ (مؤكد / قيد الانتظار / مكتمل / ملغي / لم يحضر)
CREATE INDEX IF NOT EXISTS idx_appointments_status_date_time
  ON public.appointments (status, date, time);

-- تسريع جلب مواعيد مريض محدد والربط مع جدول المرضى
CREATE INDEX IF NOT EXISTS idx_appointments_patient_id_date_time
  ON public.appointments (patient_id, date DESC, time DESC);

-- تسريع البحث الجزئي (ILIKE) في نوع الجلسة والملاحظات
CREATE INDEX IF NOT EXISTS idx_appointments_type_trgm
  ON public.appointments USING gin (type gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_appointments_notes_trgm
  ON public.appointments USING gin (notes gin_trgm_ops);

-- فهرسة عمود اسم الموظف (created_by_name) بأمان في حال كان مضافاً مسبقاً في الجدول
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'appointments'
      AND column_name = 'created_by_name'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_appointments_created_by_name
      ON public.appointments (created_by_name);

    CREATE INDEX IF NOT EXISTS idx_appointments_created_by_name_trgm
      ON public.appointments USING gin (created_by_name gin_trgm_ops);
  END IF;
END $$;

-- 3) فهارس مساعدة لجدول المرضى (public.patients) لتسريع البحث بالاسم والهاتف داخل المواعيد
CREATE INDEX IF NOT EXISTS idx_patients_name_trgm
  ON public.patients USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_patients_phone_trgm
  ON public.patients USING gin (phone gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_patients_created_at_id
  ON public.patients (created_at DESC, id DESC);

-- 4) تحديث إحصائيات مُخطط الاستعلامات (Query Planner) فوراً
ANALYZE public.appointments;
ANALYZE public.patients;
