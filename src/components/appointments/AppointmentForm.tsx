
"use client";

import * as React from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import type { Appointment, Patient } from '@/lib/types';
import { addAppointment, getPatientsPaginated, updateAppointment } from '@/lib/api';
import { useAuth } from '@/components/layout/AuthProvider';
import { getUserDisplayName } from '@/lib/supabase/config';
import {
  APPOINTMENT_STATUS_OPTIONS,
  APPOINTMENT_STATUS_VALUES,
  normalizeAppointmentStatus,
} from '@/lib/appointment-status';
import { format, parse } from 'date-fns';
import { arSA } from 'date-fns/locale';
import { CalendarIcon, Loader2, Check, ChevronsUpDown, UserCheck } from 'lucide-react';
import { cn, doesPatientMatchSearch, formatJordanLocalPhone } from '@/lib/utils';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const appointmentSchema = z.object({
  patientId: z.string().min(1, { message: "يجب اختيار مريض" }),
  date: z.date({ required_error: "يجب اختيار تاريخ الموعد" }),
  time: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, { message: "يجب أن يكون الوقت صالحًا (HH:MM)" }),
  type: z.string().min(1, { message: "يجب اختيار نوع الموعد" }),
  status: z.enum(APPOINTMENT_STATUS_VALUES, { required_error: "يجب اختيار حالة الموعد" }),
  notes: z.string().optional(),
});

type AppointmentFormData = z.infer<typeof appointmentSchema>;

const appointmentTypes = [
  "فيلر",
  "بوتكس",
  "بشرة",
  "نضارة",
  "ميزو",
  "بلازمة",
  "علاج بشرة",
  "ليزر",
  "اسنان",
  "استشارة",
];

interface AppointmentFormProps {
  appointment?: Appointment | null;
  patients: Patient[];
  onSuccess: (appointment: Appointment) => void;
  setOpen: (open: boolean) => void;
  defaultPatientId?: string;
  defaultDate?: Date;
}

export function AppointmentForm({ appointment, patients, onSuccess, setOpen, defaultPatientId, defaultDate }: AppointmentFormProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const currentStaffName = React.useMemo(() => getUserDisplayName(user) || '', [user]);
  const displayedStaffName = appointment
    ? appointment.staffName?.trim() || 'غير محدد'
    : currentStaffName || 'سيتم تسجيله تلقائياً';
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const initialDate = React.useMemo(
    () => (appointment ? parse(appointment.date, 'yyyy-MM-dd', new Date()) : defaultDate || new Date()),
    [appointment, defaultDate]
  );
  const [selectedDate, setSelectedDate] = React.useState<Date | undefined>(initialDate);
  const [calendarOpen, setCalendarOpen] = React.useState(false);
  const [patientComboboxOpen, setPatientComboboxOpen] = React.useState(false);
  const [patientSearchQuery, setPatientSearchQuery] = React.useState('');
  const [remoteSearchedPatients, setRemoteSearchedPatients] = React.useState<Patient[]>([]);
  const [isSearchingPatients, setIsSearchingPatients] = React.useState(false);

  const { register, handleSubmit, control, setValue, watch, formState: { errors } } = useForm<AppointmentFormData>({
    resolver: zodResolver(appointmentSchema),
    defaultValues: {
      patientId: appointment?.patientId || defaultPatientId || '',
      date: initialDate,
      time: appointment?.time || '09:00',
      type: appointment?.type || '',
      status: appointment ? normalizeAppointmentStatus(appointment.status) : 'confirmed',
      notes: appointment?.notes || '',
    },
  });

  React.useEffect(() => {
    if (selectedDate) {
      setValue("date", selectedDate, { shouldValidate: true });
    }
  }, [selectedDate, setValue]);
  
  const handleDateSelect = React.useCallback((date: Date | undefined) => {
    setSelectedDate(date);
    if (date) setValue("date", date, { shouldValidate: true });
    setCalendarOpen(false);
  }, [setValue]);

  const onSubmit = async (data: AppointmentFormData) => {
    setIsSubmitting(true);
    const appointmentInputData = {
      patientId: data.patientId,
      date: format(data.date, 'yyyy-MM-dd'),
      time: data.time,
      type: data.type,
      status: data.status,
      notes: data.notes || undefined,
    };

    try {
      let result: Appointment;
      if (appointment && appointment.id) {
        const updatedAppointment = await updateAppointment(appointment.id, appointmentInputData);
        if (!updatedAppointment) throw new Error("Failed to update appointment");
        result = updatedAppointment;
        toast({ title: "نجاح", description: "تم تعديل الموعد بنجاح." });
      } else {
        result = await addAppointment({
          ...appointmentInputData,
          staffName: currentStaffName || undefined,
        });
        toast({ title: "نجاح", description: "تمت إضافة الموعد بنجاح." });
      }
      onSuccess(result);
      setOpen(false);
    } catch (error) {
      console.error("Error submitting appointment form:", error);
      toast({ title: "خطأ", description: "حدث خطأ أثناء حفظ الموعد.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };
  
  // Server-side search fallback so even partial patient lists or newly added records search all patients in DB
  React.useEffect(() => {
    if (!patientComboboxOpen) {
      return;
    }

    const trimmed = patientSearchQuery.trim();
    if (trimmed.length < 1) {
      setRemoteSearchedPatients([]);
      setIsSearchingPatients(false);
      return;
    }

    let cancelled = false;
    setIsSearchingPatients(true);
    const timer = setTimeout(async () => {
      try {
        const res = await getPatientsPaginated({
          page: 1,
          pageSize: 60,
          searchTerm: trimmed,
          sortBy: 'name',
          sortOrder: 'asc',
          includeImages: false,
        });
        if (!cancelled) {
          setRemoteSearchedPatients(res.patients);
        }
      } catch (err) {
        if (!cancelled) {
          console.warn('Patient combobox server search error:', err);
        }
      } finally {
        if (!cancelled) {
          setIsSearchingPatients(false);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [patientComboboxOpen, patientSearchQuery]);

  const patientSelectItems = React.useMemo(() => {
    const mergedMap = new Map<
      string,
      { value: string; label: string; phone: string; localPhone: string }
    >();

    const addPatientToMap = (p: Patient) => {
      if (!mergedMap.has(p.id)) {
        mergedMap.set(p.id, {
          value: p.id,
          label: p.name,
          phone: p.phone || '',
          localPhone: formatJordanLocalPhone(p.phone),
        });
      }
    };

    for (const p of patients) addPatientToMap(p);
    for (const p of remoteSearchedPatients) addPatientToMap(p);

    if (appointment?.patientId && !mergedMap.has(appointment.patientId)) {
      mergedMap.set(appointment.patientId, {
        value: appointment.patientId,
        label: appointment.patientName || 'مريض محدد',
        phone: appointment.patientPhone || '',
        localPhone: formatJordanLocalPhone(appointment.patientPhone),
      });
    }

    return Array.from(mergedMap.values());
  }, [patients, remoteSearchedPatients, appointment]);

  const patientMap = React.useMemo(() => {
    const map = new Map<string, { value: string; label: string; phone: string; localPhone: string }>();
    for (const item of patientSelectItems) {
      map.set(item.value.toLowerCase(), item);
    }
    return map;
  }, [patientSelectItems]);

  const filteredPatientItems = React.useMemo(() => {
    const trimmed = patientSearchQuery.trim();
    if (!trimmed) {
      return patientSelectItems;
    }
    return patientSelectItems.filter((item) =>
      doesPatientMatchSearch({ name: item.label, phone: item.phone }, trimmed)
    );
  }, [patientSelectItems, patientSearchQuery]);

  const MAX_VISIBLE_PATIENT_ITEMS = 80;
  const selectedPatientIdLower = (watch('patientId') || '').toLowerCase();
  const visiblePatientItems = React.useMemo(() => {
    const sliced = filteredPatientItems.slice(0, MAX_VISIBLE_PATIENT_ITEMS);
    if (
      !patientSearchQuery.trim() &&
      selectedPatientIdLower &&
      !sliced.some((item) => item.value.toLowerCase() === selectedPatientIdLower)
    ) {
      const selected = patientMap.get(selectedPatientIdLower);
      if (selected) {
        return [selected, ...sliced.slice(0, MAX_VISIBLE_PATIENT_ITEMS - 1)];
      }
    }
    return sliced;
  }, [filteredPatientItems, patientSearchQuery, selectedPatientIdLower, patientMap]);

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-6 p-1">
      <DialogHeader>
        <DialogTitle>{appointment ? 'تعديل الموعد' : 'إضافة موعد جديد'}</DialogTitle>
        <DialogDescription>
          {appointment ? 'قم بتحديث معلومات الموعد أدناه.' : 'أدخل معلومات الموعد الجديد أدناه.'}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4 px-6 py-2 max-h-[70vh] overflow-y-auto">
        <div>
          <Label htmlFor="patientId">المريض</Label>
          <Controller
            name="patientId"
            control={control}
            render={({ field }) => {
              const selectedPatient = field.value
                ? patientMap.get(field.value.toLowerCase())
                : undefined;

              return (
                <Popover
                  open={patientComboboxOpen}
                  onOpenChange={(open) => {
                    setPatientComboboxOpen(open);
                    if (!open) {
                      setPatientSearchQuery('');
                    }
                  }}
                >
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      role="combobox"
                      aria-expanded={patientComboboxOpen}
                      className="w-full justify-between mt-1"
                      disabled={patients.length === 0 || isSubmitting}
                    >
                      <span className="truncate">
                        {selectedPatient
                          ? `${selectedPatient.label}${selectedPatient.localPhone ? ` (${selectedPatient.localPhone})` : ''}`
                          : "اختر مريضًا..."}
                      </span>
                      <ChevronsUpDown className="ms-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start" dir="rtl">
                    <Command shouldFilter={false}>
                      <CommandInput
                        placeholder="ابحث عن مريض بالاسم أو رقم الهاتف..."
                        value={patientSearchQuery}
                        onValueChange={setPatientSearchQuery}
                      />
                      <CommandList className="max-h-64 overflow-y-auto">
                        {isSearchingPatients && filteredPatientItems.length === 0 ? (
                          <div className="py-6 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>جاري البحث في قاعدة البيانات...</span>
                          </div>
                        ) : filteredPatientItems.length === 0 ? (
                          <CommandEmpty>لم يتم العثور على مريض.</CommandEmpty>
                        ) : (
                          <CommandGroup>
                            {visiblePatientItems.map((p) => (
                              <CommandItem
                                key={p.value}
                                value={p.value}
                                onSelect={() => {
                                  setValue(
                                    "patientId",
                                    p.value === field.value ? "" : p.value,
                                    { shouldValidate: true }
                                  );
                                  setPatientComboboxOpen(false);
                                  setPatientSearchQuery('');
                                }}
                              >
                                <Check
                                  className={cn(
                                    "ms-2 h-4 w-4 shrink-0",
                                    field.value === p.value ? "opacity-100" : "opacity-0"
                                  )}
                                />
                                <span className="truncate">{p.label}</span>
                                {p.localPhone ? (
                                  <span dir="ltr" className="text-xs text-muted-foreground ms-2 inline-block shrink-0 font-mono">
                                    ({p.localPhone})
                                  </span>
                                ) : null}
                              </CommandItem>
                            ))}
                            {filteredPatientItems.length > MAX_VISIBLE_PATIENT_ITEMS && (
                              <div className="px-3 py-2 text-[11px] text-center text-muted-foreground border-t">
                                عرض أول {MAX_VISIBLE_PATIENT_ITEMS} نتيجة من أصل {filteredPatientItems.length} — اكتب الاسم أو الهاتف لتضييق البحث
                              </div>
                            )}
                          </CommandGroup>
                        )}
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              );
            }}
          />
          {errors.patientId && <p className="text-sm text-destructive mt-1">{errors.patientId.message}</p>}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label htmlFor="type">نوع الموعد</Label>
            <Controller
              name="type"
              control={control}
              render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value} disabled={isSubmitting}>
                  <SelectTrigger className="w-full mt-1">
                    <SelectValue placeholder="اختر نوع الموعد..." />
                  </SelectTrigger>
                  <SelectContent>
                    {appointmentTypes.map(type => (
                      <SelectItem key={type} value={type}>{type}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {errors.type && <p className="text-sm text-destructive mt-1">{errors.type.message}</p>}
          </div>

          <div>
            <Label htmlFor="status">حالة الموعد</Label>
            <Controller
              name="status"
              control={control}
              render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value} disabled={isSubmitting}>
                  <SelectTrigger id="status" className="w-full mt-1">
                    <SelectValue placeholder="اختر حالة الموعد..." />
                  </SelectTrigger>
                  <SelectContent>
                    {APPOINTMENT_STATUS_OPTIONS.map(option => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {errors.status && <p className="text-sm text-destructive mt-1">{errors.status.message}</p>}
          </div>
        </div>

        <div>
          <Label htmlFor="date">التاريخ</Label>
          <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant={"outline"}
                disabled={isSubmitting}
                className={cn("w-full justify-start text-left font-normal mt-1", !selectedDate && "text-muted-foreground")}
              >
                <CalendarIcon className="ms-2 h-4 w-4" />
                {selectedDate ? format(selectedDate, "PPP", { locale: arSA }) : <span>اختر تاريخًا</span>}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="start">
              <Calendar
                mode="single"
                selected={selectedDate}
                onSelect={handleDateSelect}
                initialFocus
                locale={arSA}
                dir="rtl"
              />
            </PopoverContent>
          </Popover>
          {errors.date && <p className="text-sm text-destructive mt-1">{errors.date.message}</p>}
        </div>
        
        <div>
          <Label htmlFor="time">الوقت</Label>
          <Input id="time" type="time" {...register("time")} className="mt-1" dir="ltr" disabled={isSubmitting}/>
          {errors.time && <p className="text-sm text-destructive mt-1">{errors.time.message}</p>}
        </div>

        <div>
          <Label htmlFor="staffName">الموظف</Label>
          <div className="relative mt-1">
            <UserCheck className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              id="staffName"
              value={displayedStaffName}
              readOnly
              disabled
              className="pe-9 bg-muted/50 text-foreground opacity-90 cursor-default"
            />
          </div>
        </div>

        <div>
          <Label htmlFor="notes">ملاحظات (اختياري)</Label>
          <Textarea id="notes" {...register("notes")} className="mt-1" disabled={isSubmitting}/>
          {errors.notes && <p className="text-sm text-destructive mt-1">{errors.notes.message}</p>}
        </div>
      </div>

      <DialogFooter className="pt-4 px-6 pb-6 border-t">
        <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={isSubmitting}>
          إلغاء
        </Button>
        <Button type="submit" disabled={isSubmitting || patients.length === 0}>
          {isSubmitting ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : null}
          {isSubmitting ? 'جاري الحفظ...' : (appointment ? 'حفظ التعديلات' : 'إضافة موعد')}
        </Button>
      </DialogFooter>
      {patients.length === 0 && !isSubmitting && <p className="text-sm text-destructive text-center pt-2 px-6">يجب إضافة مرضى أولاً لتتمكن من إضافة موعد.</p>}
    </form>
  );
}

    