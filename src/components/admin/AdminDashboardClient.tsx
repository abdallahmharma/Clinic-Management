"use client";

import * as React from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bell,
  FileSpreadsheet,
  Loader2,
  MessageSquare,
  Printer,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import {
  getPatientsPaginated,
  type PatientSortBy,
  type SortOrder,
} from '@/lib/api';
import type { Patient } from '@/lib/types';
import {
  PatientsPrintExportDialog,
  type PatientExportScope,
} from '@/components/patients/PatientsPrintExportDialog';
import {
  DEFAULT_PATIENT_EXPORT_COLUMNS,
  PatientsPrintView,
  type PatientExportColumnKey,
} from '@/components/patients/PatientsPrintView';

const PREVIEW_PAGE_SIZE = 50;

interface AdminDashboardClientProps {
  adminDisplayName: string;
}

export function AdminDashboardClient({ adminDisplayName }: AdminDashboardClientProps) {
  const { toast } = useToast();

  const [patients, setPatients] = React.useState<Patient[]>([]);
  const [totalCount, setTotalCount] = React.useState(0);
  const [isLoadingPatients, setIsLoadingPatients] = React.useState(true);
  const [searchTerm, setSearchTerm] = React.useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = React.useState('');
  const [sortBy, setSortBy] = React.useState<PatientSortBy>('created_at');
  const [sortOrder, setSortOrder] = React.useState<SortOrder>('desc');

  const [isPrintDialogOpen, setIsPrintDialogOpen] = React.useState(false);
  const [selectedExportColumns, setSelectedExportColumns] = React.useState<
    PatientExportColumnKey[]
  >(DEFAULT_PATIENT_EXPORT_COLUMNS);
  const [exportScope, setExportScope] = React.useState<PatientExportScope>('all');
  const [printPayload, setPrintPayload] = React.useState<{
    patients: Patient[];
    scopeLabel?: string;
  } | null>(null);

  const latestRequestIdRef = React.useRef(0);

  React.useEffect(() => {
    const trimmed = searchTerm.trim();
    const timer = setTimeout(() => {
      setDebouncedSearchTerm(trimmed);
    }, 280);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const fetchPatientsSummary = React.useCallback(
    async (
      targetSearch = debouncedSearchTerm,
      targetSortBy = sortBy,
      targetSortOrder = sortOrder
    ) => {
      const requestId = ++latestRequestIdRef.current;
      setIsLoadingPatients(true);
      try {
        const result = await getPatientsPaginated({
          page: 1,
          pageSize: PREVIEW_PAGE_SIZE,
          searchTerm: targetSearch,
          sortBy: targetSortBy,
          sortOrder: targetSortOrder,
          includeImages: false,
        });
        if (requestId !== latestRequestIdRef.current) return;
        setPatients(result.patients);
        setTotalCount(result.totalCount);
      } catch (error) {
        if (requestId !== latestRequestIdRef.current) return;
        console.error('Admin load patients summary error:', error);
        toast({
          title: 'خطأ',
          description: 'تعذر تحميل ملخص جدول المرضى حالياً.',
          variant: 'destructive',
        });
      } finally {
        if (requestId === latestRequestIdRef.current) {
          setIsLoadingPatients(false);
        }
      }
    },
    [debouncedSearchTerm, sortBy, sortOrder, toast]
  );

  React.useEffect(() => {
    fetchPatientsSummary(debouncedSearchTerm, sortBy, sortOrder);
  }, [fetchPatientsSummary, debouncedSearchTerm, sortBy, sortOrder]);

  React.useEffect(() => {
    const handleAfterPrint = () => {
      setPrintPayload(null);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, []);

  const handleSortPresetChange = React.useCallback((value: string) => {
    switch (value) {
      case 'name_asc':
        setSortBy('name');
        setSortOrder('asc');
        break;
      case 'name_desc':
        setSortBy('name');
        setSortOrder('desc');
        break;
      case 'created_asc':
        setSortBy('created_at');
        setSortOrder('asc');
        break;
      default:
        setSortBy('created_at');
        setSortOrder('desc');
        break;
    }
  }, []);

  const sortPresetValue =
    sortBy === 'name'
      ? sortOrder === 'asc'
        ? 'name_asc'
        : 'name_desc'
      : sortOrder === 'asc'
        ? 'created_asc'
        : 'created_desc';

  const handlePrintReady = React.useCallback((patientsToPrint: Patient[], scopeLabel?: string) => {
    setPrintPayload({ patients: patientsToPrint, scopeLabel });
  }, []);

  const totalPages = Math.max(1, Math.ceil(totalCount / PREVIEW_PAGE_SIZE));
  const effectivePrintPatients = printPayload ? printPayload.patients : patients;
  const effectivePrintScopeLabel = printPayload
    ? printPayload.scopeLabel
    : totalPages > 1
      ? `الصفحة 1 من ${totalPages}`
      : undefined;

  return (
    <>
      <div className="space-y-6 print:hidden no-print" dir="rtl">
        {/* Page Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b pb-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-bold text-primary flex items-center gap-2.5">
                <ShieldCheck className="h-7 w-7 sm:h-8 sm:w-8 shrink-0" />
                <span>لوحة الإدارة</span>
              </h1>
              <Badge variant="secondary" className="text-xs font-medium">
                صلاحية مدير (Admin)
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              مرحباً <span className="font-medium text-foreground">{adminDisplayName}</span> — هنا تتجمع الأدوات الإدارية والإعدادات الحساسة المخصصة للأدمن فقط.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 w-full md:w-auto">
            <Button variant="outline" size="sm" asChild className="h-9">
              <Link href="/patients">
                <Users className="ms-1.5 h-4 w-4" />
                المرضى
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild className="h-9">
              <Link href="/appointments">
                المواعيد
                <ArrowLeft className="me-1.5 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>

        {/* Admin Tool Cards Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Card 1: Patients Print & Export */}
          <Card className="shadow-sm border-border/80 flex flex-col">
            <CardHeader className="space-y-2 pb-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary border border-primary/20 shrink-0">
                  <Printer className="h-5 w-5" />
                </div>
                <Badge variant="outline" className="tabular-nums text-xs">
                  {isLoadingPatients ? (
                    <span className="inline-flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      جاري التحميل...
                    </span>
                  ) : (
                    `${totalCount} سجل`
                  )}
                </Badge>
              </div>
              <CardTitle className="text-xl">تصدير وطباعة جدول المرضى</CardTitle>
              <CardDescription>
                اطبع جدول المرضى مباشرة بتنسيق RTL أو صدّره بصيغ CSV و Excel و PDF مع إمكانية اختيار الأعمدة والتصفية والترتيب.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-3 flex-1">
              <div className="relative">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                <Input
                  type="search"
                  placeholder="تصفية اختيارية بالاسم أو الهاتف قبل التصدير..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="h-9 pe-9 ps-8 text-sm"
                  aria-label="تصفية المرضى قبل الطباعة أو التصدير"
                />
                {searchTerm && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setSearchTerm('')}
                    className="absolute left-1 top-1/2 -translate-y-1/2 h-7 w-7 text-muted-foreground"
                    aria-label="مسح التصفية"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <Select value={sortPresetValue} onValueChange={handleSortPresetChange}>
                  <SelectTrigger className="h-9 text-sm flex-1" aria-label="ترتيب جدول المرضى">
                    <SelectValue placeholder="ترتيب النتائج" />
                  </SelectTrigger>
                  <SelectContent dir="rtl">
                    <SelectItem value="created_desc">الأحدث تسجيلاً أولاً</SelectItem>
                    <SelectItem value="created_asc">الأقدم تسجيلاً أولاً</SelectItem>
                    <SelectItem value="name_asc">الاسم (أ - ي)</SelectItem>
                    <SelectItem value="name_desc">الاسم (ي - أ)</SelectItem>
                  </SelectContent>
                </Select>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => fetchPatientsSummary(debouncedSearchTerm, sortBy, sortOrder)}
                  disabled={isLoadingPatients}
                  className="h-9 shrink-0"
                >
                  {isLoadingPatients ? (
                    <Loader2 className="ms-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="ms-1.5 h-4 w-4" />
                  )}
                  تحديث العدد
                </Button>
              </div>
            </CardContent>

            <CardFooter className="pt-2 border-t bg-muted/20 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <FileSpreadsheet className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>طباعة · CSV · Excel · PDF</span>
              </div>
              <Button
                type="button"
                onClick={() => setIsPrintDialogOpen(true)}
                disabled={isLoadingPatients || totalCount === 0}
                className="h-9 gap-1.5 font-medium"
              >
                <Printer className="h-4 w-4" />
                فتح خيارات الطباعة والتصدير
              </Button>
            </CardFooter>
          </Card>

          {/* Card 2: WhatsApp Cloud API */}
          <Card className="shadow-sm border-border/80 flex flex-col">
            <CardHeader className="space-y-2 pb-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700 border border-emerald-500/20 shrink-0">
                  <MessageSquare className="h-5 w-5" />
                </div>
                <Badge variant="outline" className="text-xs border-emerald-600/30 text-emerald-700">
                  Cloud API
                </Badge>
              </div>
              <CardTitle className="text-xl">ربط واتساب (WhatsApp Cloud API)</CardTitle>
              <CardDescription>
                إدارة إعدادات الربط الرسمي مع Meta، متابعة جاهزية Webhook، عرض الرسائل الواردة، واختبار الإرسال من الخادم بأمان.
              </CardDescription>
            </CardHeader>

            <CardContent className="flex-1">
              <p className="text-sm text-muted-foreground leading-relaxed rounded-lg border bg-muted/20 p-3.5">
                هذه الصفحة ومسارات الخادم المرتبطة بها محمية وتعمل فقط لحسابات الأدمن. يظل زر مراسلة المريض عبر واتساب الشخصي متاحاً للموظفين بشكل طبيعي في صفحات المرضى والمواعيد.
              </p>
            </CardContent>

            <CardFooter className="pt-2 border-t bg-muted/20 flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground font-mono" dir="ltr">
                /whatsapp
              </span>
              <Button asChild className="h-9 gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white">
                <Link href="/whatsapp">
                  <MessageSquare className="h-4 w-4" />
                  فتح إعدادات واتساب
                </Link>
              </Button>
            </CardFooter>
          </Card>

          {/* Card 3: Extensible Placeholder for Future Admin Settings */}
          <Card className="shadow-sm border-dashed border-2 border-border/80 bg-muted/10 lg:col-span-2">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-muted-foreground border shrink-0">
                  <Settings2 className="h-5 w-5" />
                </div>
                <div className="space-y-0.5">
                  <CardTitle className="text-lg text-foreground">
                    إعدادات إدارية مستقبلية
                  </CardTitle>
                  <CardDescription>
                    مساحة منظمة وقابلة للتوسع لإضافة أدوات الإدارة القادمة دون تعديل واجهات الموظفين.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>

            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="rounded-lg border bg-background/70 p-3.5 space-y-1">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <Users className="h-4 w-4 text-muted-foreground" />
                    <span>إدارة المستخدمين والصلاحيات</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    مهيأ للتحكم بحسابات الموظفين وأدوارهم لاحقاً.
                  </p>
                </div>

                <div className="rounded-lg border bg-background/70 p-3.5 space-y-1">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <Bell className="h-4 w-4 text-muted-foreground" />
                    <span>إعدادات التنبيهات والإشعارات</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    مهيأ لضبط قوالب التذكير ومواعيد الإرسال التلقائي.
                  </p>
                </div>

                <div className="rounded-lg border bg-background/70 p-3.5 space-y-1">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <ShieldCheck className="h-4 w-4 text-muted-foreground" />
                    <span>أدوات النسخ الاحتياطي والتدقيق</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    مهيأ لإضافة تقارير النظام وسجل العمليات الإدارية.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Patients Print & Export Options Dialog */}
        <PatientsPrintExportDialog
          open={isPrintDialogOpen}
          onOpenChange={setIsPrintDialogOpen}
          totalFilteredCount={totalCount}
          currentPagePatients={patients}
          currentPage={1}
          totalPages={totalPages}
          exportScope={exportScope}
          onExportScopeChange={setExportScope}
          selectedColumns={selectedExportColumns}
          onSelectedColumnsChange={setSelectedExportColumns}
          onPrintReady={handlePrintReady}
          searchTerm={debouncedSearchTerm}
          sortBy={sortBy}
          sortOrder={sortOrder}
        />
      </div>

      {/* Print-Only RTL Table */}
      <PatientsPrintView
        patients={effectivePrintPatients}
        selectedColumns={selectedExportColumns}
        searchTerm={debouncedSearchTerm}
        scopeLabel={effectivePrintScopeLabel}
      />
    </>
  );
}
