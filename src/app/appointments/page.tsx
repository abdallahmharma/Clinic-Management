"use client";

import * as React from 'react';
import Link from 'next/link';
import { addDays, format, parse } from 'date-fns';
import { arSA } from 'date-fns/locale';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CalendarClock,
  CalendarDays,
  CalendarHeart,
  Clock,
  Loader2,
  MessageSquare,
  PlusCircle,
  RefreshCw,
  Search,
  SearchX,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AppointmentCard } from '@/components/appointments/AppointmentCard';
import { AppointmentForm } from '@/components/appointments/AppointmentForm';
import { WhatsAppConnectDialog } from '@/components/whatsapp/WhatsAppConnectDialog';
import type { Appointment, AppointmentStatus, Patient } from '@/lib/types';
import {
  APPOINTMENT_STATUS_OPTIONS,
  getAppointmentStatusLabel,
  isActiveUpcomingStatus,
  normalizeAppointmentStatus,
} from '@/lib/appointment-status';
import {
  getAppointments,
  getPatients,
  deleteAppointment as apiDeleteAppointment,
  updateAppointment as apiUpdateAppointment,
} from '@/lib/api';
import { doesPatientMatchSearch, formatJordanLocalPhone } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';

type FilterMode = 'today' | 'upcoming' | 'all' | 'date';
type StatusFilter = 'all' | AppointmentStatus;

interface EnrichedAppointment {
  appointment: Appointment;
  rawPhone: string;
  phone: string;
  formattedDate: string;
  isToday: boolean;
  isTimeUpcoming: boolean;
  isUpcoming: boolean;
  timestamp: number;
  searchableText: string;
}

interface AppointmentDayGroup {
  date: string;
  heading: string;
  items: EnrichedAppointment[];
}

export default function AppointmentsPage() {
  const [appointments, setAppointments] = React.useState<Appointment[]>([]);
  const [patients, setPatients] = React.useState<Patient[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [fetchError, setFetchError] = React.useState<string | null>(null);

  const [filterMode, setFilterMode] = React.useState<FilterMode>('today');
  const [statusFilter, setStatusFilter] = React.useState<StatusFilter>('all');
  const [selectedDate, setSelectedDate] = React.useState<Date>(() => new Date());
  const [datePickerOpen, setDatePickerOpen] = React.useState(false);
  const [searchTerm, setSearchTerm] = React.useState('');

  const [isFormOpen, setIsFormOpen] = React.useState(false);
  const [isWhatsAppConnectOpen, setIsWhatsAppConnectOpen] = React.useState(false);
  const [editingAppointment, setEditingAppointment] = React.useState<Appointment | null>(null);
  const [appointmentToDelete, setAppointmentToDelete] = React.useState<Appointment | null>(null);
  const [isDeleteAlertOpen, setIsDeleteAlertOpen] = React.useState(false);
  const [isDeletingAppointment, setIsDeletingAppointment] = React.useState(false);
  const [updatingStatusIds, setUpdatingStatusIds] = React.useState<Record<string, boolean>>({});

  const { toast } = useToast();
  const hasLoadedRef = React.useRef(false);

  const fetchData = React.useCallback(async () => {
    setFetchError(null);
    if (hasLoadedRef.current) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }

    try {
      const [appointmentsData, patientsData] = await Promise.all([
        getAppointments(),
        getPatients(),
      ]);
      setAppointments(appointmentsData);
      setPatients(patientsData);
      hasLoadedRef.current = true;
    } catch (error) {
      console.error("Fetch appointments data error:", error);
      setFetchError("تعذر تحميل بيانات المواعيد. يرجى التحقق من الاتصال والمحاولة مرة أخرى.");
      toast({ title: "خطأ", description: "فشل في تحميل بيانات المواعيد.", variant: "destructive" });
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [toast]);

  React.useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleAddAppointment = React.useCallback(() => {
    if (patients.length === 0) {
      toast({ title: "تنبيه", description: "يجب إضافة مرضى أولاً قبل إضافة موعد.", variant: "default" });
      return;
    }
    setEditingAppointment(null);
    setIsFormOpen(true);
  }, [patients.length, toast]);

  const handleEditAppointment = React.useCallback((appointment: Appointment) => {
    setEditingAppointment(appointment);
    setIsFormOpen(true);
  }, []);

  const confirmDeleteAppointment = React.useCallback((appointment: Appointment) => {
    setAppointmentToDelete(appointment);
    setIsDeleteAlertOpen(true);
  }, []);

  const handleDeleteAppointment = React.useCallback(async () => {
    if (!appointmentToDelete || isDeletingAppointment) return;
    setIsDeletingAppointment(true);
    try {
      await apiDeleteAppointment(appointmentToDelete.id);
      setAppointments(prev => prev.filter(a => a.id !== appointmentToDelete.id));
      toast({ title: "نجاح", description: "تم حذف الموعد بنجاح." });
      setIsDeleteAlertOpen(false);
      setAppointmentToDelete(null);
    } catch (error) {
      console.error("Delete appointment error:", error);
      toast({ title: "خطأ", description: "فشل في حذف الموعد.", variant: "destructive" });
    } finally {
      setIsDeletingAppointment(false);
    }
  }, [appointmentToDelete, isDeletingAppointment, toast]);

  const handleFormSuccess = React.useCallback((savedAppointment: Appointment) => {
    setAppointments(prev => {
      const exists = prev.some(a => a.id === savedAppointment.id);
      const next = exists
        ? prev.map(a => (a.id === savedAppointment.id ? savedAppointment : a))
        : [savedAppointment, ...prev];
      return next.sort(
        (a, b) => new Date(`${b.date}T${b.time}`).getTime() - new Date(`${a.date}T${a.time}`).getTime()
      );
    });
    setIsFormOpen(false);
    setEditingAppointment(null);
  }, []);

  const handleSelectSpecificDate = React.useCallback((date: Date | undefined) => {
    if (!date) return;
    setSelectedDate(date);
    setFilterMode('date');
    setDatePickerOpen(false);
  }, []);

  const handleQuickStatusChange = React.useCallback(
    async (appointment: Appointment, nextStatusValue: string) => {
      const nextStatus = normalizeAppointmentStatus(nextStatusValue);
      if (nextStatus === appointment.status || updatingStatusIds[appointment.id]) {
        return;
      }

      setUpdatingStatusIds((prev) => ({ ...prev, [appointment.id]: true }));
      try {
        const updated = await apiUpdateAppointment(appointment.id, { status: nextStatus });
        if (!updated) throw new Error('Failed to update appointment status');

        setAppointments((prev) =>
          prev.map((item) => (item.id === appointment.id ? updated : item))
        );
        toast({
          title: 'تم تحديث الحالة',
          description: `تم تغيير حالة موعد ${appointment.patientName} إلى "${getAppointmentStatusLabel(nextStatus)}".`,
        });
      } catch (error) {
        console.error('Quick status update error:', error);
        toast({
          title: 'خطأ',
          description: 'تعذر تحديث حالة الموعد. تأكد من تطبيق تحديث عمود status في قاعدة البيانات.',
          variant: 'destructive',
        });
      } finally {
        setUpdatingStatusIds((prev) => ({ ...prev, [appointment.id]: false }));
      }
    },
    [updatingStatusIds, toast]
  );

  const patientPhoneMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const p of patients) {
      if (p.phone) map.set(p.id, p.phone);
    }
    return map;
  }, [patients]);

  const now = new Date();
  const todayString = format(now, 'yyyy-MM-dd');
  const tomorrowString = format(addDays(now, 1), 'yyyy-MM-dd');
  const yesterdayString = format(addDays(now, -1), 'yyyy-MM-dd');
  const currentTimeString = format(now, 'HH:mm');
  const todayHeaderLabel = React.useMemo(
    () => format(new Date(), 'EEEE، d MMMM yyyy', { locale: arSA }),
    []
  );

  const selectedDateString = React.useMemo(
    () => format(selectedDate, 'yyyy-MM-dd'),
    [selectedDate]
  );
  const selectedDateLabel = React.useMemo(
    () => format(selectedDate, 'd MMMM yyyy', { locale: arSA }),
    [selectedDate]
  );

  const enrichedAppointments = React.useMemo<EnrichedAppointment[]>(() => {
    return appointments
      .map((appointment) => {
        let parsedDate: Date;
        try {
          parsedDate = parse(appointment.date, 'yyyy-MM-dd', new Date());
          if (isNaN(parsedDate.getTime())) return null;
        } catch {
          return null;
        }

        const timeShort = appointment.time.slice(0, 5);
        const isToday = appointment.date === todayString;
        const isTimeUpcoming =
          appointment.date > todayString ||
          (isToday && timeShort >= currentTimeString);
        const isUpcoming = isTimeUpcoming && isActiveUpcomingStatus(appointment.status);

        const rawPhone = appointment.patientPhone || patientPhoneMap.get(appointment.patientId) || '';
        const phone = rawPhone ? formatJordanLocalPhone(rawPhone) : 'غير متوفر';
        const formattedDate = format(parsedDate, 'EEEE، d MMMM yyyy', { locale: arSA });
        const timestamp = new Date(`${appointment.date}T${timeShort || '00:00'}:00`).getTime();

        const searchableText = [
          appointment.patientName,
          appointment.type,
          appointment.staffName || '',
          getAppointmentStatusLabel(appointment.status),
          phone,
          rawPhone,
          appointment.time,
          appointment.notes || '',
        ]
          .join(' ')
          .toLowerCase();

        return {
          appointment,
          rawPhone,
          phone,
          formattedDate,
          isToday,
          isTimeUpcoming,
          isUpcoming,
          timestamp: Number.isNaN(timestamp) ? 0 : timestamp,
          searchableText,
        };
      })
      .filter((item): item is EnrichedAppointment => item !== null);
  }, [appointments, patientPhoneMap, todayString, currentTimeString]);

  const counts = React.useMemo(() => {
    let today = 0;
    let upcoming = 0;
    for (const item of enrichedAppointments) {
      if (item.isToday) today += 1;
      if (item.isUpcoming) upcoming += 1;
    }
    return {
      today,
      upcoming,
      all: enrichedAppointments.length,
    };
  }, [enrichedAppointments]);

  const modeScopedAppointments = React.useMemo(() => {
    const trimmedSearch = searchTerm.trim();
    const normalizedSearch = trimmedSearch.toLowerCase();

    return enrichedAppointments.filter((item) => {
      if (filterMode === 'today' && !item.isToday) return false;
      if (filterMode === 'upcoming' && !item.isUpcoming) return false;
      if (filterMode === 'date' && item.appointment.date !== selectedDateString) return false;

      if (trimmedSearch) {
        const rawPhone =
          item.appointment.patientPhone || patientPhoneMap.get(item.appointment.patientId) || '';
        const matchesText = item.searchableText.includes(normalizedSearch);
        const matchesPatientPhoneOrName = doesPatientMatchSearch(
          { name: item.appointment.patientName, phone: rawPhone },
          trimmedSearch
        );
        if (!matchesText && !matchesPatientPhoneOrName) {
          return false;
        }
      }
      return true;
    });
  }, [enrichedAppointments, filterMode, selectedDateString, searchTerm, patientPhoneMap]);

  const statusCounts = React.useMemo(() => {
    const map: Record<AppointmentStatus, number> = {
      confirmed: 0,
      pending: 0,
      completed: 0,
      cancelled: 0,
      no_show: 0,
    };
    for (const item of modeScopedAppointments) {
      map[item.appointment.status] += 1;
    }
    return map;
  }, [modeScopedAppointments]);

  const visibleAppointments = React.useMemo(() => {
    const filtered =
      statusFilter === 'all'
        ? modeScopedAppointments
        : modeScopedAppointments.filter((item) => item.appointment.status === statusFilter);

    // Sort chronologically ascending for today/specific date/upcoming so doctor sees earliest first
    if (filterMode === 'today' || filterMode === 'date' || filterMode === 'upcoming') {
      return [...filtered].sort((a, b) => a.timestamp - b.timestamp);
    }

    // For 'all', newest day first
    return [...filtered].sort((a, b) => b.timestamp - a.timestamp);
  }, [modeScopedAppointments, statusFilter, filterMode]);

  const isMultiDayMode = filterMode === 'upcoming' || filterMode === 'all';

  const groupedByDay = React.useMemo<AppointmentDayGroup[]>(() => {
    if (!isMultiDayMode) return [];

    const groupsMap = new Map<string, AppointmentDayGroup>();
    for (const item of visibleAppointments) {
      const dateKey = item.appointment.date;
      let existing = groupsMap.get(dateKey);
      if (!existing) {
        let heading = item.formattedDate;
        if (dateKey === todayString) {
          heading = `اليوم — ${item.formattedDate}`;
        } else if (dateKey === tomorrowString) {
          heading = `غداً — ${item.formattedDate}`;
        } else if (dateKey === yesterdayString) {
          heading = `أمس — ${item.formattedDate}`;
        }

        existing = {
          date: dateKey,
          heading,
          items: [],
        };
        groupsMap.set(dateKey, existing);
      }
      existing.items.push(item);
    }

    const groups = Array.from(groupsMap.values());
    groups.sort((a, b) =>
      filterMode === 'upcoming' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)
    );

    // Within each day heading, order appointments chronologically from earliest to latest
    for (const group of groups) {
      group.items.sort((a, b) => a.timestamp - b.timestamp);
    }

    return groups;
  }, [isMultiDayMode, visibleAppointments, filterMode, todayString, tomorrowString, yesterdayString]);

  const deleteConfirmDateLabel = React.useMemo(() => {
    if (!appointmentToDelete) return "غير محدد";
    try {
      const parsed = parse(appointmentToDelete.date, 'yyyy-MM-dd', new Date());
      if (isNaN(parsed.getTime())) return "غير محدد";
      return format(parsed, "d MMMM yyyy", { locale: arSA });
    } catch {
      return "غير محدد";
    }
  }, [appointmentToDelete]);

  const activeHeading = React.useMemo(() => {
    switch (filterMode) {
      case 'today':
        return 'جدول مواعيد اليوم';
      case 'upcoming':
        return 'المواعيد القادمة';
      case 'date':
        return `مواعيد ${selectedDateLabel}`;
      default:
        return 'جميع المواعيد';
    }
  }, [filterMode, selectedDateLabel]);

  const hasActiveSearchOrStatusFilter = Boolean(searchTerm.trim()) || statusFilter !== 'all';

  return (
    <div className="space-y-5 sm:space-y-6 min-w-0 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-primary flex items-center gap-2.5">
            <CalendarClock className="h-7 w-7 sm:h-8 sm:w-8 shrink-0" />
            <span>{activeHeading}</span>
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            اليوم: <span className="font-medium text-foreground">{todayHeaderLabel}</span>
            {' · '}
            مواعيد اليوم: <span className="font-semibold text-primary">{counts.today}</span>
          </p>
        </div>

        <div className="flex flex-col-reverse md:flex-row md:items-center gap-2.5 w-full md:w-auto">
          <div className="grid grid-cols-2 gap-2.5 w-full md:flex md:w-auto md:items-center">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsWhatsAppConnectOpen(true)}
              className="h-10 w-full md:w-auto justify-center border-emerald-200 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
            >
              <MessageSquare className="ms-2 h-4 w-4 shrink-0" />
              <span>ربط واتساب</span>
            </Button>
            <Button
              onClick={fetchData}
              variant="outline"
              disabled={isLoading || isRefreshing}
              className="h-10 w-full md:w-auto justify-center"
            >
              {isLoading || isRefreshing ? (
                <Loader2 className="ms-2 h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <RefreshCw className="ms-2 h-4 w-4 shrink-0" />
              )}
              <span>{isRefreshing ? 'جاري التحديث...' : 'تحديث'}</span>
            </Button>
          </div>
          <Button
            onClick={handleAddAppointment}
            size="lg"
            className="h-11 md:h-10 w-full md:w-auto justify-center font-semibold shadow-sm"
            disabled={isLoading || patients.length === 0}
          >
            <PlusCircle className="ms-2 h-5 w-5 shrink-0" />
            <span>إضافة موعد جديد</span>
          </Button>
        </div>
      </div>

      {/* Quick Filters + Search Bar */}
      <Card className="shadow-sm">
        <CardContent className="p-3.5 sm:p-4 space-y-3.5 sm:space-y-4">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={filterMode === 'today' ? 'default' : 'outline'}
              onClick={() => setFilterMode('today')}
              className="h-10 sm:h-9 w-full sm:w-auto justify-between sm:justify-center gap-1.5 px-3"
            >
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-4 w-4 shrink-0" />
                <span>اليوم</span>
              </span>
              <Badge variant={filterMode === 'today' ? 'secondary' : 'outline'} className="px-1.5 py-0 text-xs">
                {counts.today}
              </Badge>
            </Button>

            <Button
              type="button"
              size="sm"
              variant={filterMode === 'upcoming' ? 'default' : 'outline'}
              onClick={() => setFilterMode('upcoming')}
              className="h-10 sm:h-9 w-full sm:w-auto justify-between sm:justify-center gap-1.5 px-3"
            >
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-4 w-4 shrink-0" />
                <span>القادمة</span>
              </span>
              <Badge variant={filterMode === 'upcoming' ? 'secondary' : 'outline'} className="px-1.5 py-0 text-xs">
                {counts.upcoming}
              </Badge>
            </Button>

            <Button
              type="button"
              size="sm"
              variant={filterMode === 'all' ? 'default' : 'outline'}
              onClick={() => setFilterMode('all')}
              className="h-10 sm:h-9 w-full sm:w-auto justify-between sm:justify-center gap-1.5 px-3"
            >
              <span>الكل</span>
              <Badge variant={filterMode === 'all' ? 'secondary' : 'outline'} className="px-1.5 py-0 text-xs">
                {counts.all}
              </Badge>
            </Button>

            <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant={filterMode === 'date' ? 'default' : 'outline'}
                  className="h-10 sm:h-9 w-full sm:w-auto justify-center gap-1.5 px-3"
                >
                  <CalendarIcon className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    {filterMode === 'date' ? selectedDateLabel : 'اختيار تاريخ محدد'}
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={selectedDate}
                  onSelect={handleSelectSpecificDate}
                  initialFocus
                  locale={arSA}
                  dir="rtl"
                />
              </PopoverContent>
            </Popover>
          </div>

          <div className="pt-3 border-t flex flex-col sm:flex-row sm:items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground shrink-0">
              تصفية حسب الحالة:
            </span>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <Button
                type="button"
                size="sm"
                variant={statusFilter === 'all' ? 'secondary' : 'outline'}
                onClick={() => setStatusFilter('all')}
                className="h-8 px-2.5 text-xs gap-1.5 shrink-0 whitespace-nowrap"
              >
                <span>كل الحالات</span>
                <Badge variant="outline" className="px-1.5 py-0 text-[11px]">
                  {modeScopedAppointments.length}
                </Badge>
              </Button>
              {APPOINTMENT_STATUS_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  size="sm"
                  variant={statusFilter === option.value ? 'secondary' : 'outline'}
                  onClick={() => setStatusFilter(option.value)}
                  className="h-8 px-2.5 text-xs gap-1.5 shrink-0 whitespace-nowrap"
                >
                  <span>{option.label}</span>
                  <Badge variant="outline" className="px-1.5 py-0 text-[11px]">
                    {statusCounts[option.value]}
                  </Badge>
                </Button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground" />
            <Input
              type="search"
              placeholder="ابحث باسم المريض، الموظف، نوع الجلسة، الحالة، رقم الهاتف أو الملاحظات..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full ps-10 pe-10 h-10 text-sm sm:text-base"
            />
            {searchTerm && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setSearchTerm('')}
                className="absolute left-1.5 top-1/2 -translate-y-1/2 h-7 w-7 text-muted-foreground"
                aria-label="مسح البحث"
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Fetch Error Banner (when cached/previous data exists) */}
      {fetchError && hasLoadedRef.current ? (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm"
        >
          <div className="flex items-center gap-2 text-destructive font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{fetchError}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={fetchData}
            disabled={isLoading || isRefreshing}
            className="h-9 self-start sm:self-auto shrink-0"
          >
            {isRefreshing ? (
              <Loader2 className="ms-1.5 h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="ms-1.5 h-4 w-4" />
            )}
            <span>إعادة المحاولة</span>
          </Button>
        </div>
      ) : null}

      {/* Appointments List */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i} className="shadow-sm">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-7 w-16 rounded-lg" />
                    <Skeleton className="h-6 w-20 rounded-full" />
                    <Skeleton className="h-6 w-16 rounded-full" />
                  </div>
                  <Skeleton className="h-6 w-16 rounded-full" />
                </div>
                <div className="space-y-2">
                  <Skeleton className="h-5 w-48 max-w-full" />
                  <Skeleton className="h-4 w-36" />
                </div>
                <div className="flex items-center gap-2 pt-2 border-t">
                  <Skeleton className="h-9 flex-1 sm:w-32 sm:flex-initial" />
                  <Skeleton className="h-9 flex-1 sm:w-28 sm:flex-initial" />
                  <Skeleton className="h-9 w-16" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : fetchError && !hasLoadedRef.current ? (
        <div
          role="alert"
          className="text-center py-12 px-4 border border-destructive/30 rounded-lg shadow-sm bg-card space-y-3"
        >
          <AlertTriangle className="mx-auto h-12 w-12 text-destructive" />
          <h3 className="text-lg sm:text-xl font-semibold text-foreground">
            تعذر تحميل المواعيد
          </h3>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            {fetchError}
          </p>
          <div className="pt-1">
            <Button
              type="button"
              onClick={fetchData}
              disabled={isLoading || isRefreshing}
              className="h-10"
            >
              {isLoading || isRefreshing ? (
                <Loader2 className="ms-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="ms-2 h-4 w-4" />
              )}
              <span>إعادة المحاولة</span>
            </Button>
          </div>
        </div>
      ) : visibleAppointments.length > 0 ? (
        isMultiDayMode ? (
          <div className="space-y-6">
            {groupedByDay.map((group) => (
              <section key={group.date} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <CalendarDays className="h-4 w-4 text-primary shrink-0" />
                    <h2 className="text-sm sm:text-base font-bold text-foreground truncate">
                      {group.heading}
                    </h2>
                  </div>
                  <Badge variant="secondary" className="text-xs px-2 py-0.5 shrink-0 tabular-nums">
                    {group.items.length}{' '}
                    {group.items.length >= 3 && group.items.length <= 10 ? 'مواعيد' : 'موعد'}
                  </Badge>
                </div>

                <div className="space-y-3">
                  {group.items.map(
                    ({
                      appointment,
                      rawPhone,
                      formattedDate,
                      isToday,
                      isTimeUpcoming,
                      isUpcoming,
                    }) => (
                      <AppointmentCard
                        key={appointment.id}
                        appointment={appointment}
                        rawPhone={rawPhone}
                        formattedDate={formattedDate}
                        isToday={isToday}
                        isTimeUpcoming={isTimeUpcoming}
                        isUpcoming={isUpcoming}
                        showDate={false}
                        isUpdatingStatus={Boolean(updatingStatusIds[appointment.id])}
                        isDeleting={
                          isDeletingAppointment && appointmentToDelete?.id === appointment.id
                        }
                        onStatusChange={handleQuickStatusChange}
                        onEdit={handleEditAppointment}
                        onRequestDelete={confirmDeleteAppointment}
                      />
                    )
                  )}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {visibleAppointments.map(
              ({
                appointment,
                rawPhone,
                formattedDate,
                isToday,
                isTimeUpcoming,
                isUpcoming,
              }) => (
                <AppointmentCard
                  key={appointment.id}
                  appointment={appointment}
                  rawPhone={rawPhone}
                  formattedDate={formattedDate}
                  isToday={isToday}
                  isTimeUpcoming={isTimeUpcoming}
                  isUpcoming={isUpcoming}
                  showDate={false}
                  isUpdatingStatus={Boolean(updatingStatusIds[appointment.id])}
                  isDeleting={
                    isDeletingAppointment && appointmentToDelete?.id === appointment.id
                  }
                  onStatusChange={handleQuickStatusChange}
                  onEdit={handleEditAppointment}
                  onRequestDelete={confirmDeleteAppointment}
                />
              )
            )}
          </div>
        )
      ) : (
        <div className="text-center py-12 px-4 border rounded-lg shadow-sm bg-card">
          {hasActiveSearchOrStatusFilter ? (
            <SearchX className="mx-auto h-12 w-12 text-muted-foreground" />
          ) : (
            <CalendarHeart className="mx-auto h-12 w-12 text-muted-foreground" />
          )}
          <h3 className="mt-3 text-lg sm:text-xl font-semibold">
            {searchTerm.trim()
              ? 'لا توجد نتائج مطابقة للبحث'
              : statusFilter !== 'all'
                ? 'لا توجد مواعيد مطابقة للحالة المختارة'
                : filterMode === 'today'
                  ? 'لا توجد مواعيد مجدولة لهذا اليوم'
                  : filterMode === 'upcoming'
                    ? 'لا توجد مواعيد قادمة'
                    : filterMode === 'date'
                      ? `لا توجد مواعيد بتاريخ ${selectedDateLabel}`
                      : 'لا توجد مواعيد مسجلة'}
          </h3>
          <p className="mt-1.5 text-sm text-muted-foreground max-w-md mx-auto">
            {hasActiveSearchOrStatusFilter
              ? 'جرّب مسح كلمات البحث أو تغيير حالة الفلتر أو البحث في جميع المواعيد.'
              : patients.length > 0
                ? 'يمكنك إضافة موعد جديد مباشرة أو التبديل إلى المواعيد القادمة أو الكل.'
                : 'يرجى إضافة مرضى أولاً لتتمكن من حجز المواعيد.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {searchTerm.trim() && (
              <Button variant="outline" size="sm" onClick={() => setSearchTerm('')} className="h-9">
                <X className="ms-1.5 h-4 w-4" />
                مسح البحث
              </Button>
            )}
            {statusFilter !== 'all' && (
              <Button variant="outline" size="sm" onClick={() => setStatusFilter('all')} className="h-9">
                عرض جميع الحالات ({modeScopedAppointments.length})
              </Button>
            )}
            {hasActiveSearchOrStatusFilter && filterMode !== 'all' && (
              <Button variant="outline" size="sm" onClick={() => setFilterMode('all')} className="h-9">
                البحث في كل المواعيد ({counts.all})
              </Button>
            )}
            {filterMode === 'today' && counts.upcoming > 0 && !hasActiveSearchOrStatusFilter && (
              <Button variant="outline" size="sm" onClick={() => setFilterMode('upcoming')} className="h-9">
                عرض المواعيد القادمة ({counts.upcoming})
              </Button>
            )}
            {patients.length > 0 && (
              <Button size="sm" onClick={handleAddAppointment} className="h-9">
                <PlusCircle className="ms-1.5 h-4 w-4" />
                إضافة موعد جديد
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Appointment Dialog */}
      <Dialog open={isFormOpen} onOpenChange={setIsFormOpen}>
        <DialogContent className="sm:max-w-[500px] p-0" dir="rtl">
          {isFormOpen && (
            <AppointmentForm
              appointment={editingAppointment}
              patients={patients}
              defaultDate={filterMode === 'date' ? selectedDate : undefined}
              onSuccess={handleFormSuccess}
              setOpen={setIsFormOpen}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog
        open={isDeleteAlertOpen}
        onOpenChange={(open) => {
          if (!isDeletingAppointment) {
            setIsDeleteAlertOpen(open);
            if (!open) setAppointmentToDelete(null);
          }
        }}
      >
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>هل أنت متأكد تمامًا؟</AlertDialogTitle>
            <AlertDialogDescription>
              هذا الإجراء لا يمكن التراجع عنه. سيؤدي هذا إلى حذف بيانات الموعد لـ{" "}
              <strong>{appointmentToDelete?.patientName}</strong> في تاريخ{" "}
              <strong>{deleteConfirmDateLabel}</strong>{" "}
              الساعة <strong>{appointmentToDelete?.time}</strong> بشكل دائم.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={isDeletingAppointment}
              onClick={() => {
                setAppointmentToDelete(null);
                setIsDeleteAlertOpen(false);
              }}
            >
              إلغاء
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeletingAppointment}
              onClick={(e) => {
                e.preventDefault();
                handleDeleteAppointment();
              }}
              className="bg-destructive hover:bg-destructive/90"
            >
              {isDeletingAppointment ? <Loader2 className="ms-2 h-4 w-4 animate-spin" /> : null}
              {isDeletingAppointment ? 'جاري الحذف...' : 'نعم، قم بالحذف'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <WhatsAppConnectDialog
        open={isWhatsAppConnectOpen}
        onOpenChange={setIsWhatsAppConnectOpen}
      />
    </div>
  );
}
