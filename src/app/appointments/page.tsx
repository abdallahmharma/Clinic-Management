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
  ChevronDown,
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
  getAppointmentsPaginated,
  getAppointmentsSummaryCounts,
  getPatientsPaginated,
  deleteAppointment as apiDeleteAppointment,
  updateAppointment as apiUpdateAppointment,
  type AppointmentFilterMode,
  type AppointmentStatusFilter,
  type AppointmentsQuickCounts,
} from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

const APPOINTMENTS_PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 280;

interface EnrichedAppointment {
  appointment: Appointment;
  rawPhone: string;
  formattedDate: string;
  isToday: boolean;
  isTimeUpcoming: boolean;
  isUpcoming: boolean;
}

interface AppointmentDayGroup {
  date: string;
  heading: string;
  items: EnrichedAppointment[];
}

const EMPTY_STATUS_COUNTS: Record<AppointmentStatus, number> = {
  confirmed: 0,
  pending: 0,
  completed: 0,
  cancelled: 0,
  no_show: 0,
};

function getDateClockSnapshot() {
  const now = new Date();
  return {
    todayString: format(now, 'yyyy-MM-dd'),
    tomorrowString: format(addDays(now, 1), 'yyyy-MM-dd'),
    yesterdayString: format(addDays(now, -1), 'yyyy-MM-dd'),
    currentTimeString: format(now, 'HH:mm'),
    todayHeaderLabel: format(now, 'EEEE، d MMMM yyyy', { locale: arSA }),
  };
}

export default function AppointmentsPage() {
  const [dateClock, setDateClock] = React.useState(getDateClockSnapshot);

  const [appointments, setAppointments] = React.useState<Appointment[]>([]);
  const [patients, setPatients] = React.useState<Patient[]>([]);
  const [totalPatientsCount, setTotalPatientsCount] = React.useState(0);

  const [quickCounts, setQuickCounts] = React.useState<AppointmentsQuickCounts>({
    today: 0,
    upcoming: 0,
    all: 0,
  });
  const [statusCounts, setStatusCounts] = React.useState<Record<AppointmentStatus, number>>(
    EMPTY_STATUS_COUNTS
  );
  const [modeTotalCount, setModeTotalCount] = React.useState(0);
  const [totalMatchedCount, setTotalMatchedCount] = React.useState(0);
  const [currentPage, setCurrentPage] = React.useState(1);
  const [hasMore, setHasMore] = React.useState(false);

  const [isInitialLoading, setIsInitialLoading] = React.useState(true);
  const [isFetchingList, setIsFetchingList] = React.useState(false);
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [fetchError, setFetchError] = React.useState<string | null>(null);
  const [refreshTick, setRefreshTick] = React.useState(0);

  const [filterMode, setFilterMode] = React.useState<AppointmentFilterMode>('today');
  const [statusFilter, setStatusFilter] = React.useState<AppointmentStatusFilter>('all');
  const [selectedDate, setSelectedDate] = React.useState<Date>(() => new Date());
  const [datePickerOpen, setDatePickerOpen] = React.useState(false);

  const [searchTerm, setSearchTerm] = React.useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = React.useState('');

  const [isFormOpen, setIsFormOpen] = React.useState(false);
  const [isWhatsAppConnectOpen, setIsWhatsAppConnectOpen] = React.useState(false);
  const [editingAppointment, setEditingAppointment] = React.useState<Appointment | null>(null);
  const [appointmentToDelete, setAppointmentToDelete] = React.useState<Appointment | null>(null);
  const [isDeleteAlertOpen, setIsDeleteAlertOpen] = React.useState(false);
  const [isDeletingAppointment, setIsDeletingAppointment] = React.useState(false);
  const [updatingStatusIds, setUpdatingStatusIds] = React.useState<Record<string, boolean>>({});

  const { toast } = useToast();
  const hasLoadedRef = React.useRef(false);
  const latestRequestIdRef = React.useRef(0);
  const debouncedSearchRef = React.useRef('');
  const updatingStatusIdsRef = React.useRef<Record<string, boolean>>({});
  const statusFilterRef = React.useRef<AppointmentStatusFilter>(statusFilter);
  statusFilterRef.current = statusFilter;

  const selectedDateString = React.useMemo(
    () => format(selectedDate, 'yyyy-MM-dd'),
    [selectedDate]
  );
  const selectedDateLabel = React.useMemo(
    () => format(selectedDate, 'd MMMM yyyy', { locale: arSA }),
    [selectedDate]
  );

  // Debounce search query (280ms) before hitting Supabase
  React.useEffect(() => {
    const trimmed = searchTerm.trim();
    if (trimmed === debouncedSearchRef.current) {
      return;
    }

    if (!trimmed) {
      debouncedSearchRef.current = '';
      setDebouncedSearchTerm('');
      return;
    }

    const timer = setTimeout(() => {
      debouncedSearchRef.current = trimmed;
      setDebouncedSearchTerm(trimmed);
    }, SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [searchTerm]);

  const refreshAuxiliaryData = React.useCallback(
    async (clock = dateClock) => {
      try {
        const [countsRes, patientsRes] = await Promise.all([
          getAppointmentsSummaryCounts(clock.todayString, clock.currentTimeString),
          getPatientsPaginated({
            page: 1,
            pageSize: 60,
            sortBy: 'name',
            sortOrder: 'asc',
            includeImages: false,
          }),
        ]);
        setQuickCounts(countsRes);
        setPatients(patientsRes.patients);
        setTotalPatientsCount(patientsRes.totalCount);
      } catch (error) {
        console.warn('Could not refresh appointments quick counts/patients:', error);
      }
    },
    [dateClock]
  );

  const refreshQuickCountsOnly = React.useCallback(
    async (clock = dateClock) => {
      try {
        const countsRes = await getAppointmentsSummaryCounts(
          clock.todayString,
          clock.currentTimeString
        );
        setQuickCounts(countsRes);
      } catch (error) {
        console.warn('Could not refresh quick counts:', error);
      }
    },
    [dateClock]
  );

  const loadAppointmentsPage = React.useCallback(
    async (options: {
      page: number;
      append: boolean;
      mode: AppointmentFilterMode;
      status: AppointmentStatusFilter;
      dateStr: string;
      search: string;
      clock: ReturnType<typeof getDateClockSnapshot>;
      includeStatusCounts: boolean;
    }) => {
      const requestId = ++latestRequestIdRef.current;
      setFetchError(null);

      if (options.append) {
        setIsLoadingMore(true);
      } else if (!hasLoadedRef.current) {
        setIsInitialLoading(true);
      } else {
        setIsFetchingList(true);
      }

      try {
        const res = await getAppointmentsPaginated({
          page: options.page,
          pageSize: APPOINTMENTS_PAGE_SIZE,
          filterMode: options.mode,
          statusFilter: options.status,
          selectedDate: options.dateStr,
          todayString: options.clock.todayString,
          currentTimeString: options.clock.currentTimeString,
          searchTerm: options.search,
          includeStatusCounts: options.includeStatusCounts,
        });

        if (requestId !== latestRequestIdRef.current) return;

        setAppointments((prev) => {
          if (!options.append) return res.appointments;
          const existingIds = new Set(prev.map((a) => a.id));
          const merged = [...prev];
          for (const item of res.appointments) {
            if (!existingIds.has(item.id)) {
              merged.push(item);
            }
          }
          return merged;
        });

        setTotalMatchedCount(res.totalCount);
        setCurrentPage(res.page);
        setHasMore(res.hasMore);

        if (res.statusCounts) {
          setStatusCounts(res.statusCounts);
        }
        if (typeof res.modeTotalCount === 'number') {
          setModeTotalCount(res.modeTotalCount);
        } else if (options.status === 'all') {
          setModeTotalCount(res.totalCount);
        }

        hasLoadedRef.current = true;
      } catch (error) {
        if (requestId !== latestRequestIdRef.current) return;
        console.error('Fetch appointments data error:', error);
        setFetchError('تعذر تحميل بيانات المواعيد. يرجى التحقق من الاتصال والمحاولة مرة أخرى.');
        toast({
          title: 'خطأ',
          description: 'فشل في تحميل بيانات المواعيد.',
          variant: 'destructive',
        });
      } finally {
        if (requestId === latestRequestIdRef.current) {
          setIsInitialLoading(false);
          setIsFetchingList(false);
          setIsLoadingMore(false);
          setIsRefreshing(false);
        }
      }
    },
    [toast]
  );

  // Load initial patient summaries + quick counts on mount
  React.useEffect(() => {
    refreshAuxiliaryData(dateClock);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-fetch page 1 from Supabase whenever filter mode, date, debounced search, or manual refresh changes
  React.useEffect(() => {
    loadAppointmentsPage({
      page: 1,
      append: false,
      mode: filterMode,
      status: statusFilterRef.current,
      dateStr: selectedDateString,
      search: debouncedSearchTerm,
      clock: {
        todayString: dateClock.todayString,
        tomorrowString: dateClock.tomorrowString,
        yesterdayString: dateClock.yesterdayString,
        currentTimeString: dateClock.currentTimeString,
        todayHeaderLabel: dateClock.todayHeaderLabel,
      },
      includeStatusCounts: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    filterMode,
    selectedDateString,
    debouncedSearchTerm,
    dateClock.todayString,
    dateClock.currentTimeString,
    refreshTick,
  ]);

  const handleStatusFilterChange = React.useCallback(
    (nextStatus: AppointmentStatusFilter) => {
      if (nextStatus === statusFilter) return;
      setStatusFilter(nextStatus);
      loadAppointmentsPage({
        page: 1,
        append: false,
        mode: filterMode,
        status: nextStatus,
        dateStr: selectedDateString,
        search: debouncedSearchTerm,
        clock: dateClock,
        includeStatusCounts: false,
      });
    },
    [
      statusFilter,
      filterMode,
      selectedDateString,
      debouncedSearchTerm,
      dateClock,
      loadAppointmentsPage,
    ]
  );

  const handleLoadMore = React.useCallback(() => {
    if (isLoadingMore || isFetchingList || !hasMore) return;
    loadAppointmentsPage({
      page: currentPage + 1,
      append: true,
      mode: filterMode,
      status: statusFilter,
      dateStr: selectedDateString,
      search: debouncedSearchTerm,
      clock: dateClock,
      includeStatusCounts: false,
    });
  }, [
    isLoadingMore,
    isFetchingList,
    hasMore,
    currentPage,
    filterMode,
    statusFilter,
    selectedDateString,
    debouncedSearchTerm,
    dateClock,
    loadAppointmentsPage,
  ]);

  const handleRefreshAll = React.useCallback(() => {
    const freshClock = getDateClockSnapshot();
    setDateClock(freshClock);
    setIsRefreshing(true);
    refreshAuxiliaryData(freshClock);
    setRefreshTick((prev) => prev + 1);
  }, [refreshAuxiliaryData]);

  const handleAddAppointment = React.useCallback(() => {
    if (totalPatientsCount === 0 && patients.length === 0) {
      toast({
        title: 'تنبيه',
        description: 'يجب إضافة مرضى أولاً قبل إضافة موعد.',
        variant: 'default',
      });
      return;
    }
    setEditingAppointment(null);
    setIsFormOpen(true);
  }, [totalPatientsCount, patients.length, toast]);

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
    const deletedTarget = appointmentToDelete;
    setIsDeletingAppointment(true);
    try {
      await apiDeleteAppointment(deletedTarget.id);
      setAppointments((prev) => prev.filter((a) => a.id !== deletedTarget.id));
      setTotalMatchedCount((prev) => Math.max(0, prev - 1));
      setModeTotalCount((prev) => Math.max(0, prev - 1));
      setStatusCounts((prev) => ({
        ...prev,
        [deletedTarget.status]: Math.max(0, (prev[deletedTarget.status] || 0) - 1),
      }));
      refreshQuickCountsOnly();
      toast({ title: 'نجاح', description: 'تم حذف الموعد بنجاح.' });
      setIsDeleteAlertOpen(false);
      setAppointmentToDelete(null);
    } catch (error) {
      console.error('Delete appointment error:', error);
      toast({ title: 'خطأ', description: 'فشل في حذف الموعد.', variant: 'destructive' });
    } finally {
      setIsDeletingAppointment(false);
    }
  }, [appointmentToDelete, isDeletingAppointment, refreshQuickCountsOnly, toast]);

  const handleFormSuccess = React.useCallback(
    (_savedAppointment: Appointment) => {
      setIsFormOpen(false);
      setEditingAppointment(null);
      refreshQuickCountsOnly();
      loadAppointmentsPage({
        page: 1,
        append: false,
        mode: filterMode,
        status: statusFilter,
        dateStr: selectedDateString,
        search: debouncedSearchTerm,
        clock: dateClock,
        includeStatusCounts: true,
      });
    },
    [
      refreshQuickCountsOnly,
      loadAppointmentsPage,
      filterMode,
      statusFilter,
      selectedDateString,
      debouncedSearchTerm,
      dateClock,
    ]
  );

  const handleSelectSpecificDate = React.useCallback((date: Date | undefined) => {
    if (!date) return;
    setSelectedDate(date);
    setFilterMode('date');
    setDatePickerOpen(false);
  }, []);

  const handleQuickStatusChange = React.useCallback(
    async (appointment: Appointment, nextStatusValue: string) => {
      const nextStatus = normalizeAppointmentStatus(nextStatusValue);
      if (nextStatus === appointment.status || updatingStatusIdsRef.current[appointment.id]) {
        return;
      }

      updatingStatusIdsRef.current[appointment.id] = true;
      setUpdatingStatusIds((prev) => ({ ...prev, [appointment.id]: true }));
      try {
        const updated = await apiUpdateAppointment(appointment.id, { status: nextStatus });
        if (!updated) throw new Error('Failed to update appointment status');

        const shouldStayVisible =
          (statusFilterRef.current === 'all' || updated.status === statusFilterRef.current) &&
          (filterMode !== 'upcoming' || isActiveUpcomingStatus(updated.status));

        setAppointments((prev) => {
          if (!shouldStayVisible) {
            return prev.filter((item) => item.id !== appointment.id);
          }
          return prev.map((item) => (item.id === appointment.id ? updated : item));
        });

        if (!shouldStayVisible) {
          setTotalMatchedCount((prev) => Math.max(0, prev - 1));
        }
        if (filterMode === 'upcoming' && !isActiveUpcomingStatus(updated.status)) {
          setModeTotalCount((prev) => Math.max(0, prev - 1));
        }

        setStatusCounts((prev) => ({
          ...prev,
          [appointment.status]: Math.max(0, (prev[appointment.status] || 0) - 1),
          [updated.status]: (prev[updated.status] || 0) + 1,
        }));

        refreshQuickCountsOnly();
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
        delete updatingStatusIdsRef.current[appointment.id];
        setUpdatingStatusIds((prev) => {
          const next = { ...prev };
          delete next[appointment.id];
          return next;
        });
      }
    },
    [filterMode, refreshQuickCountsOnly, toast]
  );

  const enrichedAppointments = React.useMemo<EnrichedAppointment[]>(() => {
    const formattedDateCache = new Map<string, string>();
    const items: EnrichedAppointment[] = [];

    for (const appointment of appointments) {
      let formattedDate = formattedDateCache.get(appointment.date);
      if (!formattedDate) {
        try {
          const parsedDate = parse(appointment.date, 'yyyy-MM-dd', new Date());
          if (Number.isNaN(parsedDate.getTime())) continue;
          formattedDate = format(parsedDate, 'EEEE، d MMMM yyyy', { locale: arSA });
          formattedDateCache.set(appointment.date, formattedDate);
        } catch {
          continue;
        }
      }

      const timeShort = appointment.time.slice(0, 5);
      const isToday = appointment.date === dateClock.todayString;
      const isTimeUpcoming =
        appointment.date > dateClock.todayString ||
        (isToday && timeShort >= dateClock.currentTimeString);
      const isUpcoming = isTimeUpcoming && isActiveUpcomingStatus(appointment.status);

      items.push({
        appointment,
        rawPhone: appointment.patientPhone || '',
        formattedDate,
        isToday,
        isTimeUpcoming,
        isUpcoming,
      });
    }

    return items;
  }, [appointments, dateClock.todayString, dateClock.currentTimeString]);

  const isMultiDayMode = filterMode === 'upcoming' || filterMode === 'all';

  const groupedByDay = React.useMemo<AppointmentDayGroup[]>(() => {
    if (!isMultiDayMode) return [];

    const groupsMap = new Map<string, AppointmentDayGroup>();
    for (const item of enrichedAppointments) {
      const dateKey = item.appointment.date;
      let existing = groupsMap.get(dateKey);
      if (!existing) {
        let heading = item.formattedDate;
        if (dateKey === dateClock.todayString) {
          heading = `اليوم — ${item.formattedDate}`;
        } else if (dateKey === dateClock.tomorrowString) {
          heading = `غداً — ${item.formattedDate}`;
        } else if (dateKey === dateClock.yesterdayString) {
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

    return Array.from(groupsMap.values());
  }, [
    isMultiDayMode,
    enrichedAppointments,
    dateClock.todayString,
    dateClock.tomorrowString,
    dateClock.yesterdayString,
  ]);

  const deleteConfirmDateLabel = React.useMemo(() => {
    if (!appointmentToDelete) return 'غير محدد';
    try {
      const parsed = parse(appointmentToDelete.date, 'yyyy-MM-dd', new Date());
      if (Number.isNaN(parsed.getTime())) return 'غير محدد';
      return format(parsed, 'd MMMM yyyy', { locale: arSA });
    } catch {
      return 'غير محدد';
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
  const showSkeletonList = isInitialLoading || (isFetchingList && !isRefreshing);
  const isSearchPendingOrBusy =
    searchTerm.trim() !== debouncedSearchTerm || (isFetchingList && Boolean(debouncedSearchTerm));
  const remainingCount = Math.max(0, totalMatchedCount - appointments.length);
  const canAddAppointment = totalPatientsCount > 0 || patients.length > 0;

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
            اليوم: <span className="font-medium text-foreground">{dateClock.todayHeaderLabel}</span>
            {' · '}
            مواعيد اليوم:{' '}
            <span className="font-semibold text-primary tabular-nums">{quickCounts.today}</span>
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
              onClick={handleRefreshAll}
              variant="outline"
              disabled={isInitialLoading || isRefreshing || isFetchingList}
              className="h-10 w-full md:w-auto justify-center"
            >
              {isInitialLoading || isRefreshing || isFetchingList ? (
                <Loader2 className="ms-2 h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <RefreshCw className="ms-2 h-4 w-4 shrink-0" />
              )}
              <span>{isRefreshing || isFetchingList ? 'جاري التحديث...' : 'تحديث'}</span>
            </Button>
          </div>
          <Button
            onClick={handleAddAppointment}
            size="lg"
            className="h-11 md:h-10 w-full md:w-auto justify-center font-semibold shadow-sm"
            disabled={isInitialLoading || !canAddAppointment}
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
              <Badge
                variant={filterMode === 'today' ? 'secondary' : 'outline'}
                className="px-1.5 py-0 text-xs tabular-nums"
              >
                {quickCounts.today}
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
              <Badge
                variant={filterMode === 'upcoming' ? 'secondary' : 'outline'}
                className="px-1.5 py-0 text-xs tabular-nums"
              >
                {quickCounts.upcoming}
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
              <Badge
                variant={filterMode === 'all' ? 'secondary' : 'outline'}
                className="px-1.5 py-0 text-xs tabular-nums"
              >
                {quickCounts.all}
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
                onClick={() => handleStatusFilterChange('all')}
                className="h-8 px-2.5 text-xs gap-1.5 shrink-0 whitespace-nowrap"
              >
                <span>كل الحالات</span>
                <Badge variant="outline" className="px-1.5 py-0 text-[11px] tabular-nums">
                  {modeTotalCount}
                </Badge>
              </Button>
              {APPOINTMENT_STATUS_OPTIONS.map((option) => (
                <Button
                  key={option.value}
                  type="button"
                  size="sm"
                  variant={statusFilter === option.value ? 'secondary' : 'outline'}
                  onClick={() => handleStatusFilterChange(option.value)}
                  className="h-8 px-2.5 text-xs gap-1.5 shrink-0 whitespace-nowrap"
                >
                  <span>{option.label}</span>
                  <Badge variant="outline" className="px-1.5 py-0 text-[11px] tabular-nums">
                    {statusCounts[option.value]}
                  </Badge>
                </Button>
              ))}
            </div>
          </div>

          <div className="relative">
            {isSearchPendingOrBusy ? (
              <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-primary animate-spin pointer-events-none" />
            ) : (
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground pointer-events-none" />
            )}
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
            onClick={handleRefreshAll}
            disabled={isInitialLoading || isRefreshing || isFetchingList}
            className="h-9 self-start sm:self-auto shrink-0"
          >
            {isRefreshing || isFetchingList ? (
              <Loader2 className="ms-1.5 h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="ms-1.5 h-4 w-4" />
            )}
            <span>إعادة المحاولة</span>
          </Button>
        </div>
      ) : null}

      {/* Appointments List */}
      {showSkeletonList ? (
        <div className="space-y-3" aria-busy="true" aria-label="جاري تحميل المواعيد">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i} className="shadow-sm">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-7 w-16 rounded-lg" />
                    <Skeleton className="h-6 w-20 rounded-full" />
                    <Skeleton className="h-6 w-16 rounded-full" />
                  </div>
                  <Skeleton className="h-8 w-8 rounded-full" />
                </div>
                <div className="space-y-2">
                  <Skeleton className="h-5 w-48 max-w-full" />
                  <Skeleton className="h-4 w-36" />
                </div>
                <div className="flex items-center gap-2 pt-2 border-t">
                  <Skeleton className="h-9 flex-1 sm:w-32 sm:flex-initial" />
                  <Skeleton className="h-9 flex-1 sm:w-28 sm:flex-initial" />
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
              onClick={handleRefreshAll}
              disabled={isInitialLoading || isRefreshing || isFetchingList}
              className="h-10"
            >
              {isInitialLoading || isRefreshing || isFetchingList ? (
                <Loader2 className="ms-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="ms-2 h-4 w-4" />
              )}
              <span>إعادة المحاولة</span>
            </Button>
          </div>
        </div>
      ) : enrichedAppointments.length > 0 ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs sm:text-sm text-muted-foreground">
            <span>
              عرض <strong className="text-foreground tabular-nums">{enrichedAppointments.length}</strong>{' '}
              من أصل <strong className="text-foreground tabular-nums">{totalMatchedCount}</strong> موعد
            </span>
            {hasMore ? (
              <span className="text-xs">
                يتم التحميل على دفعات ({APPOINTMENTS_PAGE_SIZE} موعداً لكل دفعة) لسرعة الاستجابة
              </span>
            ) : null}
          </div>

          {isMultiDayMode ? (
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
              {enrichedAppointments.map(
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
          )}

          {hasMore && (
            <div className="pt-2 flex flex-col items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={handleLoadMore}
                disabled={isLoadingMore || isFetchingList}
                className="h-11 sm:h-10 w-full sm:w-auto min-w-[240px] gap-2 font-medium"
              >
                {isLoadingMore ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>جاري تحميل المزيد...</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-4 w-4" />
                    <span>
                      عرض المزيد ({remainingCount.toLocaleString('en-US')} متبقي)
                    </span>
                  </>
                )}
              </Button>
            </div>
          )}
        </div>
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
              : canAddAppointment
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
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleStatusFilterChange('all')}
                className="h-9"
              >
                عرض جميع الحالات ({modeTotalCount})
              </Button>
            )}
            {hasActiveSearchOrStatusFilter && filterMode !== 'all' && (
              <Button variant="outline" size="sm" onClick={() => setFilterMode('all')} className="h-9">
                البحث في كل المواعيد ({quickCounts.all})
              </Button>
            )}
            {filterMode === 'today' && quickCounts.upcoming > 0 && !hasActiveSearchOrStatusFilter && (
              <Button variant="outline" size="sm" onClick={() => setFilterMode('upcoming')} className="h-9">
                عرض المواعيد القادمة ({quickCounts.upcoming})
              </Button>
            )}
            {canAddAppointment ? (
              <Button size="sm" onClick={handleAddAppointment} className="h-9">
                <PlusCircle className="ms-1.5 h-4 w-4" />
                إضافة موعد جديد
              </Button>
            ) : (
              <Button size="sm" asChild className="h-9">
                <Link href="/patients">الانتقال لصفحة المرضى</Link>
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
