-- إضافة عمود اسم الموظف الذي أنشأ الموعد إلى جدول المواعيد
-- آمن للتنفيذ أكثر من مرة ولن يؤثر على البيانات القديمة أو المواعيد المرحلة

ALTER TABLE public.appointments
ADD COLUMN IF NOT EXISTS created_by_name TEXT;
