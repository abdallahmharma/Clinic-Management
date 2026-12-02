"use client";

import * as React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarCheck2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Filter,
  Loader2,
  Phone,
  Save,
  ScanSearch,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  CLINIC_APPOINTMENT_TYPES,
  DEFAULT_UI_PAGE_SIZE,
  MAX_UPLOAD_ROWS_PER_FILE,
  getSupportedUploadFileType,
  type CommitResponse,
  type DryRunResponse,
  type DryRunSummary,
  type ExtractedVisitCandidate,
  type MigrationMatchStatus,
} from './_lib/note-parser';

const MAX_CLIENT_FILE_BYTES = 25 * 1024 * 1024;
const MAX_CLIENT_TOTAL_BYTES = 40 * 1024 * 1024;
const COMMIT_BATCH_SIZE = 200;

type FilterTab = 'all' | MigrationMatchStatus;

const MATCH_STATUS_BADGE: Record<
  MigrationMatchStatus,
  { label: string; className: string }
> = {
  new: {
    label: 'جديد',
    className:
      'border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:border-emerald-400/35 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
  existing: {
    label: 'موجود مسبقاً',
    className:
      'border-amber-500/40 bg-amber-50 text-amber-800 dark:border-amber-400/35 dark:bg-amber-950/40 dark:text-amber-300',
  },
  general_note: {
    label: 'نص عام بدون تاريخ',
    className:
      'border-sky-500/40 bg-sky-50 text-sky-700 dark:border-sky-400/35 dark:bg-sky-950/40 dark:text-sky-300',
  },
  unmatched_patient: {
    label: 'مريض غير مطابق',
    className:
      'border-destructive/40 bg-destructive/10 text-destructive dark:border-destructive/40 dark:bg-destructive/20 dark:text-red-300',
  },
};

function getMatchMethodBadgeClass(label?: string): string {
  if (label === 'مطابق بالهاتف' || label === 'مطابق بالهاتف والاسم') {
    return 'border-teal-500/40 bg-teal-50 text-teal-800 dark:border-teal-400/35 dark:bg-teal-950/40 dark:text-teal-300';
  }
  if (label === 'مطابق بالاسم' || label === 'مطابق بالمعرف') {
    return 'border-sky-500/40 bg-sky-50 text-sky-700 dark:border-sky-400/35 dark:bg-sky-950/40 dark:text-sky-300';
  }
  if (label === 'مريض غير مطابق') {
    return 'border-destructive/40 bg-destructive/10 text-destructive dark:border-destructive/40 dark:bg-destructive/20 dark:text-red-300';
  }
  return 'border-border bg-muted/40 text-muted-foreground';
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileKey(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

export default function MigrateNotesToolPage() {
  const [uploadedFiles, setUploadedFiles] = React.useState<File[]>([]);
  const [includeDbInScan, setIncludeDbInScan] = React.useState(true);
  const [isDraggingFiles, setIsDraggingFiles] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [dryRunSummary, setDryRunSummary] = React.useState<DryRunSummary | null>(null);
  const [rows, setRows] = React.useState<ExtractedVisitCandidate[]>([]);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [typeOverrides, setTypeOverrides] = React.useState<Record<string, string>>({});

  const [isScanning, setIsScanning] = React.useState(false);
  const [isCommitting, setIsCommitting] = React.useState(false);
  const [commitProgress, setCommitProgress] = React.useState<{ done: number; total: number } | null>(
    null
  );
  const [isConfirmOpen, setIsConfirmOpen] = React.useState(false);

  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [commitResult, setCommitResult] = React.useState<CommitResponse | null>(null);

  const [activeFilter, setActiveFilter] = React.useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [currentPage, setCurrentPage] = React.useState(1);

  const addFiles = React.useCallback((incomingList: FileList | File[]) => {
    const incoming = Array.from(incomingList);
    if (incoming.length === 0) return;

    const unsupported: string[] = [];
    const oversized: string[] = [];
    const accepted: File[] = [];

    for (const file of incoming) {
      if (!getSupportedUploadFileType(file.name)) {
        unsupported.push(file.name);
      } else if (file.size > MAX_CLIENT_FILE_BYTES) {
        oversized.push(file.name);
      } else {
        accepted.push(file);
      }
    }

    if (unsupported.length > 0) {
      setErrorMessage(
        `صيغة غير مدعومة للملفات: ${unsupported.join('، ')}. الصيغ المدعومة هي: .csv, .json, .txt, .sql`
      );
    } else if (oversized.length > 0) {
      setErrorMessage(
        `حجم الملف يتجاوز الحد الأقصى المسموح (25 ميجابايت): ${oversized.join('، ')}`
      );
    } else {
      setErrorMessage(null);
    }

    if (accepted.length > 0) {
      setUploadedFiles((prev) => {
        const existingKeys = new Set(prev.map(getFileKey));
        let runningBytes = prev.reduce((acc, f) => acc + f.size, 0);
        const merged = [...prev];
        for (const f of accepted) {
          if (!existingKeys.has(getFileKey(f))) {
            if (runningBytes + f.size > MAX_CLIENT_TOTAL_BYTES) {
              setErrorMessage('الحجم الإجمالي للملفات المرفوعة يتجاوز الحد الأقصى (40 ميجابايت).');
              break;
            }
            merged.push(f);
            existingKeys.add(getFileKey(f));
            runningBytes += f.size;
          }
        }
        return merged.slice(0, 20);
      });
    }
  }, []);

  const handleRemoveFile = React.useCallback((fileToRemove: File) => {
    const keyToRemove = getFileKey(fileToRemove);
    setUploadedFiles((prev) => prev.filter((f) => getFileKey(f) !== keyToRemove));
  }, []);

  const handleClearFiles = React.useCallback(() => {
    setUploadedFiles([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, []);

  const handleDryRun = React.useCallback(async () => {
    if (uploadedFiles.length === 0 && !includeDbInScan) {
      setErrorMessage('يرجى رفع ملف واحد على الأقل أو تفعيل خيار فحص قاعدة البيانات الحالية.');
      return;
    }

    setIsScanning(true);
    setErrorMessage(null);
    setCommitResult(null);
    // Release large arrays before fetching a fresh batch
    setRows([]);
    setSelectedIds(new Set());
    setTypeOverrides({});
    setCurrentPage(1);

    try {
      let response: Response;
      if (uploadedFiles.length > 0 || !includeDbInScan) {
        const formData = new FormData();
        formData.set('includeDb', includeDbInScan ? 'true' : 'false');
        for (const file of uploadedFiles) {
          formData.append('files', file);
        }
        response = await fetch('/api/tools/migrate-notes', {
          method: 'POST',
          body: formData,
        });
      } else {
        response = await fetch('/api/tools/migrate-notes', {
          method: 'GET',
          cache: 'no-store',
        });
      }

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error || 'تعذر تنفيذ فحص الملاحظات.');
      }

      const typedPayload = payload as DryRunResponse;
      const incomingRows = typedPayload.rows || [];
      setDryRunSummary(typedPayload.summary);
      setRows(incomingRows);
      setActiveFilter('all');
      setCurrentPage(1);

      const initialSelected = new Set<string>();
      for (const row of incomingRows) {
        if (row.matchStatus === 'new') {
          initialSelected.add(row.id);
        }
      }
      setSelectedIds(initialSelected);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'حدث خطأ غير متوقع أثناء الفحص.'
      );
    } finally {
      setIsScanning(false);
    }
  }, [uploadedFiles, includeDbInScan]);

  const counts = React.useMemo(() => {
    let newCount = 0;
    let existingCount = 0;
    let generalNoteCount = 0;
    let unmatchedCount = 0;
    for (const row of rows) {
      if (row.matchStatus === 'new') newCount += 1;
      else if (row.matchStatus === 'existing') existingCount += 1;
      else if (row.matchStatus === 'general_note') generalNoteCount += 1;
      else if (row.matchStatus === 'unmatched_patient') unmatchedCount += 1;
    }
    return {
      total: rows.length,
      newCount,
      existingCount,
      generalNoteCount,
      unmatchedCount,
    };
  }, [rows]);

  const filteredRows = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (activeFilter !== 'all' && row.matchStatus !== activeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.patientName.toLowerCase().includes(q) ||
        row.patientPhone.toLowerCase().includes(q) ||
        row.originalNote.toLowerCase().includes(q) ||
        row.extractedDescription.toLowerCase().includes(q) ||
        (row.extractedDate || '').includes(q) ||
        row.extractedType.toLowerCase().includes(q) ||
        (row.matchMethodLabel || '').toLowerCase().includes(q) ||
        row.sourceTable.toLowerCase().includes(q)
      );
    });
  }, [rows, activeFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / DEFAULT_UI_PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const paginatedRows = React.useMemo(() => {
    const startIdx = (safeCurrentPage - 1) * DEFAULT_UI_PAGE_SIZE;
    return filteredRows.slice(startIdx, startIdx + DEFAULT_UI_PAGE_SIZE);
  }, [filteredRows, safeCurrentPage]);

  const visibleSelectableNewIds = React.useMemo(
    () => filteredRows.filter((r) => r.matchStatus === 'new').map((r) => r.id),
    [filteredRows]
  );

  const selectedCount = selectedIds.size;

  const toggleRowSelection = React.useCallback((rowId: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(rowId);
      else next.delete(rowId);
      return next;
    });
  }, []);

  const handleSelectAllVisibleNew = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of visibleSelectableNewIds) {
        next.add(id);
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleExecuteCommit = async () => {
    const itemsToCommit = rows
      .filter(
        (row) =>
          row.matchStatus === 'new' &&
          selectedIds.has(row.id) &&
          row.extractedDate &&
          row.patientId
      )
      .map((row) => ({
        rowId: row.id,
        patientId: row.patientId,
        date: row.extractedDate!,
        time: row.extractedTime || '09:00',
        type: typeOverrides[row.id] || row.extractedType || 'استشارة',
        status: row.extractedStatus,
        notes: row.extractedDescription,
      }));

    if (itemsToCommit.length === 0) {
      setIsConfirmOpen(false);
      return;
    }

    setIsConfirmOpen(false);
    setIsCommitting(true);
    setCommitProgress({ done: 0, total: itemsToCommit.length });
    setErrorMessage(null);

    const aggregateResult: CommitResponse = {
      insertedCount: 0,
      skippedDuplicateCount: 0,
      failedCount: 0,
      insertedRowIds: [],
      skippedRowIds: [],
      errors: [],
    };

    try {
      for (let i = 0; i < itemsToCommit.length; i += COMMIT_BATCH_SIZE) {
        const batch = itemsToCommit.slice(i, i + COMMIT_BATCH_SIZE);
        const response = await fetch('/api/tools/migrate-notes', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ items: batch }),
        });

        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(payload?.error || 'تعذر تنفيذ التحويل وحفظ المواعيد.');
        }

        const chunkResult = payload as CommitResponse;
        aggregateResult.insertedCount += chunkResult.insertedCount || 0;
        aggregateResult.skippedDuplicateCount += chunkResult.skippedDuplicateCount || 0;
        aggregateResult.failedCount += chunkResult.failedCount || 0;
        aggregateResult.insertedRowIds.push(...(chunkResult.insertedRowIds || []));
        aggregateResult.skippedRowIds.push(...(chunkResult.skippedRowIds || []));
        if (chunkResult.errors?.length) {
          aggregateResult.errors.push(...chunkResult.errors.slice(0, 20));
        }

        setCommitProgress({
          done: Math.min(i + batch.length, itemsToCommit.length),
          total: itemsToCommit.length,
        });
      }

      setCommitResult(aggregateResult);

      const insertedSet = new Set(aggregateResult.insertedRowIds);
      const skippedSet = new Set(aggregateResult.skippedRowIds);

      setRows((prevRows) =>
        prevRows.map((row) => {
          if (insertedSet.has(row.id)) {
            return {
              ...row,
              matchStatus: 'existing',
              matchReason: 'تم حفظه كموعد جديد في جدول المواعيد',
            };
          }
          if (skippedSet.has(row.id)) {
            return {
              ...row,
              matchStatus: 'existing',
              matchReason: 'تم تخطيه لوجود موعد مسجل لنفس المريض في نفس التاريخ',
            };
          }
          return row;
        })
      );

      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of insertedSet) next.delete(id);
        for (const id of skippedSet) next.delete(id);
        return next;
      });
    } catch (error) {
      if (aggregateResult.insertedRowIds.length > 0 || aggregateResult.skippedRowIds.length > 0) {
        setCommitResult(aggregateResult);
      }
      setErrorMessage(
        error instanceof Error ? error.message : 'حدث خطأ غير متوقع أثناء الحفظ.'
      );
    } finally {
      setIsCommitting(false);
      setCommitProgress(null);
    }
  };

  return (
    <div dir="rtl" className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-bold text-primary">
              تحويل الملاحظات التاريخية إلى مواعيد
            </h1>
            <Badge variant="secondary" className="text-xs">
              أداة مؤقتة معزولة
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground max-w-3xl">
            ارفع ملفات قاعدة البيانات السابقة (CSV، JSON، TXT، أو SQL) وافحصها مع ملاحظات قاعدة
            البيانات الحالية لمطابقة المرضى واستخراج التواريخ قبل الحفظ في جدول المواعيد دون تعديل
            أو حذف الملاحظات العامة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            disabled={isScanning || isCommitting}
            className="gap-2"
          >
            <Upload className="h-4 w-4" />
            <span>رفع ملفات سابقة</span>
          </Button>

          <Button
            type="button"
            variant="secondary"
            onClick={handleDryRun}
            disabled={isScanning || isCommitting}
            className="gap-2"
          >
            {isScanning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ScanSearch className="h-4 w-4" />
            )}
            <span>
              {isScanning ? 'جاري الفحص...' : 'فحص ومعاينة الملاحظات (Dry-Run)'}
            </span>
          </Button>

          <Button
            type="button"
            onClick={() => setIsConfirmOpen(true)}
            disabled={isScanning || isCommitting || selectedCount === 0}
            className="gap-2"
          >
            {isCommitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            <span>
              {isCommitting
                ? commitProgress
                  ? `جاري الحفظ (${commitProgress.done}/${commitProgress.total})...`
                  : 'جاري الحفظ...'
                : `تنفيذ التحويل وحفظ المواعيد (${selectedCount})`}
            </span>
          </Button>
        </div>
      </div>

      {/* Upload Dropzone Card */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Upload className="h-4 w-4 text-primary" />
            رفع ملفات قاعدة البيانات السابقة (اختياري)
          </CardTitle>
          <CardDescription>
            يدعم الصيغ: <span className="font-mono" dir="ltr">.csv, .json, .txt, .sql</span> — يتم
            تحليل النصوص والتواريخ من أعمدة الملاحظات ومطابقتها مع مرضى قاعدة البيانات بالهاتف
            أولاً ثم بالاسم أو المعرف قبل أي حفظ.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".csv,.json,.txt,.sql"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />

          <div
            role="button"
            tabIndex={0}
            onClick={() => !isScanning && !isCommitting && fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (!isScanning && !isCommitting) fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFiles(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setIsDraggingFiles(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFiles(false);
              if (!isScanning && !isCommitting && e.dataTransfer.files) {
                addFiles(e.dataTransfer.files);
              }
            }}
            className={`rounded-lg border-2 border-dashed p-5 text-center transition-colors cursor-pointer ${
              isDraggingFiles
                ? 'border-primary bg-primary/10'
                : 'border-border hover:border-primary/50 hover:bg-muted/30'
            }`}
          >
            <div className="flex flex-col items-center gap-2">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-foreground">
                اسحب الملفات إلى هنا أو اضغط للاختيار من جهازك
              </p>
              <p className="text-xs text-muted-foreground">
                يمكن رفع عدة ملفات معاً (مثل ملف المرضى + ملف المواعيد أو الملاحظات بصيغة CSV أو
                JSON أو TXT أو SQL)
              </p>
            </div>
          </div>

          {uploadedFiles.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">
                  الملفات المرفوعة الجاهزة للفحص ({uploadedFiles.length}):
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleClearFiles}
                  disabled={isScanning || isCommitting}
                  className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                >
                  <Trash2 className="ms-1 h-3.5 w-3.5" />
                  مسح جميع الملفات
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {uploadedFiles.map((file) => {
                  const ext = (getSupportedUploadFileType(file.name) || 'txt').toUpperCase();
                  return (
                    <div
                      key={getFileKey(file)}
                      className="inline-flex items-center gap-2 rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs"
                    >
                      {ext === 'SQL' || ext === 'JSON' ? (
                        <FileCode2 className="h-3.5 w-3.5 text-primary shrink-0" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 text-primary shrink-0" />
                      )}
                      <span className="font-medium max-w-[200px] truncate" dir="auto">
                        {file.name}
                      </span>
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                        {ext}
                      </Badge>
                      <span className="text-muted-foreground font-mono" dir="ltr">
                        {formatFileSize(file.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(file)}
                        disabled={isScanning || isCommitting}
                        className="text-muted-foreground hover:text-destructive transition-colors p-0.5"
                        aria-label={`إزالة الملف ${file.name}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <Checkbox
              id="include-db-scan"
              checked={includeDbInScan}
              onCheckedChange={(checked) => setIncludeDbInScan(checked === true)}
              disabled={isScanning || isCommitting}
            />
            <label
              htmlFor="include-db-scan"
              className="text-xs sm:text-sm text-foreground cursor-pointer select-none"
            >
              فحص ملاحظات قاعدة البيانات الحالية أيضاً مع الملفات المرفوعة عند الضغط على Dry-Run
            </label>
          </div>
        </CardContent>
      </Card>

      {/* Isolation & Safety Note */}
      <Card className="border-primary/25 bg-primary/5">
        <CardContent className="p-4 flex items-start gap-3 text-sm">
          <ShieldAlert className="h-5 w-5 text-primary shrink-0 mt-0.5" />
          <div className="space-y-1 text-foreground/90">
            <p className="font-medium">
              معاينة آمنة قبل أي تعديل في قاعدة البيانات
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              زر الفحص (Dry-Run) يحلل الملفات المرفوعة وقاعدة البيانات للقراءة فقط دون تعديل أي
              سجل. عند الضغط على التنفيذ، يتم إدراج المواعيد الجديدة المحددة فقط في{' '}
              <span className="font-mono text-foreground" dir="ltr">
                public.appointments
              </span>{' '}
              مع منع التكرار والإبقاء على جميع النصوص العامة غير المؤرخة دون حذف.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Error Alert */}
      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Commit Result Banner */}
      {commitResult && (
        <Card className="border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/20">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-5 w-5" />
              ملخص تنفيذ التحويل
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-md border bg-background p-3">
                <div className="text-xs text-muted-foreground">تم حفظها بنجاح</div>
                <div className="text-2xl font-bold text-emerald-600">
                  {commitResult.insertedCount}
                </div>
              </div>
              <div className="rounded-md border bg-background p-3">
                <div className="text-xs text-muted-foreground">تم تخطيها (مكررة/موجودة)</div>
                <div className="text-2xl font-bold text-amber-600">
                  {commitResult.skippedDuplicateCount}
                </div>
              </div>
              <div className="rounded-md border bg-background p-3">
                <div className="text-xs text-muted-foreground">فشل حفظها</div>
                <div className="text-2xl font-bold text-destructive">
                  {commitResult.failedCount}
                </div>
              </div>
            </div>

            {commitResult.errors.length > 0 && (
              <div className="rounded-md border border-destructive/30 bg-background p-3 space-y-1">
                <p className="font-medium text-destructive text-xs">تفاصيل الأخطاء:</p>
                <ul className="list-disc list-inside text-xs text-destructive/90 space-y-0.5">
                  {commitResult.errors.slice(0, 10).map((err, index) => (
                    <li key={`${err.rowId || 'err'}-${index}`}>{err.message}</li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Dry-run Results */}
      {dryRunSummary ? (
        <>
          {/* Safe Limit Warnings */}
          {(dryRunSummary.isPreviewTruncated ||
            dryRunSummary.dbTruncated ||
            dryRunSummary.uploadedFileDiagnostics.some((d) => d.truncatedRows)) && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-amber-500/50 bg-amber-50/80 dark:bg-amber-950/30 p-4 text-xs sm:text-sm text-amber-900 dark:text-amber-200"
            >
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                <p className="font-semibold">تنبيه حد المعالجة الآمن لتجنّب امتلاء الذاكرة:</p>
                {dryRunSummary.isPreviewTruncated && (
                  <p>
                    تم العثور على{' '}
                    <strong>{dryRunSummary.totalRowsCount.toLocaleString('en-US')}</strong> نتيجة،
                    وعُرض أول{' '}
                    <strong>{dryRunSummary.returnedRowsCount.toLocaleString('en-US')}</strong> سجل
                    فقط في هذه الدفعة (بأولوية المواعيد الجديدة) لحماية المتصفح. بعد حفظ هذه
                    الدفعة، يمكنك الضغط على الفحص مجدداً لاستكمال الدفعة التالية.
                  </p>
                )}
                {dryRunSummary.uploadedFileDiagnostics.some((d) => d.truncatedRows) && (
                  <p>
                    أحد الملفات المرفوعة تجاوز الحد الأقصى للملف الواحد (
                    {MAX_UPLOAD_ROWS_PER_FILE.toLocaleString('en-US')} صفاً) وتمت قراءة الصفوف
                    الأولى فقط لضمان استقرار الخادم.
                  </p>
                )}
                {dryRunSummary.dbTruncated && (
                  <p>
                    تجاوزت سجلات قاعدة البيانات الحد الأقصى للفحص في دفعة واحدة وتم جلب أول دفعة
                    بأمان.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Summary Stats */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">
                  {dryRunSummary.isPreviewTruncated ? 'المعروض (من الإجمالي)' : 'إجمالي النتائج'}
                </div>
                <div className="mt-1 text-2xl font-bold text-primary">
                  {counts.total}
                  {dryRunSummary.isPreviewTruncated && (
                    <span className="text-xs font-normal text-muted-foreground ms-1.5">
                      / {dryRunSummary.totalRowsCount}
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>
            <Card className="border-emerald-500/30">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">جديد (قابل للتحويل)</div>
                <div className="mt-1 text-2xl font-bold text-emerald-600">
                  {counts.newCount}
                </div>
              </CardContent>
            </Card>
            <Card className="border-amber-500/30">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">موجود مسبقاً</div>
                <div className="mt-1 text-2xl font-bold text-amber-600">
                  {counts.existingCount}
                </div>
              </CardContent>
            </Card>
            <Card className="border-sky-500/30">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">نص عام بدون تاريخ</div>
                <div className="mt-1 text-2xl font-bold text-sky-600">
                  {counts.generalNoteCount}
                </div>
              </CardContent>
            </Card>
            <Card className="border-destructive/30 col-span-2 lg:col-span-1">
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">مريض غير مطابق</div>
                <div className="mt-1 text-2xl font-bold text-destructive">
                  {counts.unmatchedCount}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Detected DB & Uploaded File Sources */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Database className="h-4 w-4 text-primary" />
                المصادر المفحوصة ({dryRunSummary.uploadedFilesCount} ملف مرفوع)
              </CardTitle>
              <CardDescription>
                تمت المطابقة مع {dryRunSummary.scannedPatientsCount} مريض و{' '}
                {dryRunSummary.scannedAppointmentsCount} موعد حالي — وجهة الحفظ:{' '}
                <span className="font-mono text-foreground" dir="ltr">
                  {dryRunSummary.targetTable}
                </span>
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {dryRunSummary.detectedSources.map((src, idx) => (
                <Badge
                  key={`${src.table}.${src.column}.${idx}`}
                  variant="outline"
                  className="py-1.5 px-3 text-xs gap-1.5"
                >
                  <span>{src.sourceLabel}:</span>
                  <span className="font-semibold text-primary">
                    {src.recordsWithNotes} سجل بملاحظات
                  </span>
                  <span className="text-muted-foreground">
                    (من أصل {src.recordsScanned})
                  </span>
                </Badge>
              ))}
            </CardContent>
          </Card>

          {/* Per-File Diagnostics for Uploaded Files */}
          {dryRunSummary.uploadedFileDiagnostics &&
            dryRunSummary.uploadedFileDiagnostics.length > 0 && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-primary" />
                    تشخيص الملفات المرفوعة ({dryRunSummary.uploadedFileDiagnostics.length})
                  </CardTitle>
                  <CardDescription>
                    تفاصيل القراءة لكل ملف: عدد الصفوف المقروءة، أعمدة الهيدر المكتشفة، الصفوف التي
                    تحتوي على ملاحظات وتواريخ، والسجلات التي لم تطابق مريضاً (تظهر في الجدول ولا
                    تُحذف).
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {dryRunSummary.uploadedFileDiagnostics.map((diag, idx) => {
                    const matchedColsSet = new Set(diag.matchedNoteColumns);
                    return (
                      <div
                        key={`${diag.fileName}-${idx}`}
                        className="rounded-lg border bg-muted/20 p-3.5 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <FileText className="h-4 w-4 text-primary shrink-0" />
                            <span className="font-semibold text-sm text-foreground" dir="auto">
                              {diag.fileName}
                            </span>
                            <Badge variant="outline" className="text-[11px] font-mono">
                              {diag.fileType.toUpperCase()}
                            </Badge>
                            {diag.truncatedRows && (
                              <Badge
                                variant="outline"
                                className="text-[11px] border-amber-500/50 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                              >
                                اقتطع عند {MAX_UPLOAD_ROWS_PER_FILE.toLocaleString('en-US')} صف
                              </Badge>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Badge variant="secondary">
                              الصفوف المقروءة: {diag.totalRowsScanned}
                            </Badge>
                            <Badge variant="secondary">
                              صفوف بملاحظات: {diag.rowsWithNotesCount}
                            </Badge>
                            <Badge variant="secondary">
                              صفوف بتواريخ: {diag.rowsWithDatesCount} ({diag.extractedDatesCount}{' '}
                              تاريخ)
                            </Badge>
                            {diag.unmatchedPatientRowsCount > 0 && (
                              <Badge
                                variant="outline"
                                className="border-destructive/40 bg-destructive/10 text-destructive"
                              >
                                غير مطابقة لمريض: {diag.unmatchedPatientRowsCount}
                              </Badge>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="text-xs text-muted-foreground">
                            أعمدة الهيدر المكتشفة ({diag.detectedHeaders.length}):
                            {diag.matchedNoteColumns.length > 0 && (
                              <span className="text-emerald-700 dark:text-emerald-400 ms-2 font-medium">
                                (الأخضر = أعمدة ملاحظات تم قراءتها)
                              </span>
                            )}
                          </div>
                          {diag.detectedHeaders.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {diag.detectedHeaders.map((header, hIdx) => {
                                const isNoteCol = matchedColsSet.has(header);
                                return (
                                  <Badge
                                    key={`${header}-${hIdx}`}
                                    variant="outline"
                                    dir="auto"
                                    className={
                                      isNoteCol
                                        ? 'font-mono text-[11px] border-emerald-500/50 bg-emerald-50 text-emerald-800 dark:border-emerald-400/40 dark:bg-emerald-950/40 dark:text-emerald-300'
                                        : 'font-mono text-[11px] bg-background'
                                    }
                                  >
                                    {header}
                                  </Badge>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-xs text-amber-700 dark:text-amber-300">
                              لم يتم اكتشاف أعمدة هيدر داخل هذا الملف.
                            </p>
                          )}
                        </div>

                        {diag.totalRowsScanned > 0 && diag.rowsWithNotesCount === 0 && (
                          <div className="rounded-md border border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                            {diag.matchedNoteColumns.length === 0
                              ? `تمت قراءة ${diag.totalRowsScanned} صفاً كبيانات مرجعية للمرضى/الربط دون استخراج أي ملاحظات أو تواريخ (لا يحتوي هذا الملف على عمود ملاحظات نصي فعلي).`
                              : `تمت قراءة ${diag.totalRowsScanned} صفاً من هذا الملف ولكن لم يُعثر على نصوص ملاحظات غير فارغة في أعمدة الملاحظات المكتشفة.`}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            )}

          {/* Filter, Search & Bulk Selection Toolbar */}
          <Card>
            <CardHeader className="pb-4 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Filter className="h-4 w-4 text-muted-foreground ms-1" />
                  {(
                    [
                      { key: 'all', label: `الكل (${counts.total})` },
                      { key: 'new', label: `جديد (${counts.newCount})` },
                      { key: 'existing', label: `موجود مسبقاً (${counts.existingCount})` },
                      {
                        key: 'general_note',
                        label: `نص عام بدون تاريخ (${counts.generalNoteCount})`,
                      },
                      {
                        key: 'unmatched_patient',
                        label: `مريض غير مطابق (${counts.unmatchedCount})`,
                      },
                    ] as Array<{ key: FilterTab; label: string }>
                  ).map((tab) => (
                    <Button
                      key={tab.key}
                      type="button"
                      size="sm"
                      variant={activeFilter === tab.key ? 'default' : 'outline'}
                      onClick={() => {
                        setActiveFilter(tab.key);
                        setCurrentPage(1);
                      }}
                    >
                      {tab.label}
                    </Button>
                  ))}
                </div>

                <div className="relative w-full md:w-72">
                  <Search className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="ابحث بالمريض، الملف، التاريخ، أو الوصف..."
                    className="pe-9"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-xs">
                <div className="text-muted-foreground">
                  المحدد حالياً للحفظ:{' '}
                  <strong className="text-foreground">{selectedCount}</strong> موعد جديد
                  {filteredRows.length > 0 && (
                    <span className="ms-2">
                      · عرض{' '}
                      {(safeCurrentPage - 1) * DEFAULT_UI_PAGE_SIZE + 1}–
                      {Math.min(safeCurrentPage * DEFAULT_UI_PAGE_SIZE, filteredRows.length)} من{' '}
                      {filteredRows.length}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleSelectAllVisibleNew}
                    disabled={visibleSelectableNewIds.length === 0 || isCommitting}
                  >
                    تحديد كل الجديد الظاهر ({visibleSelectableNewIds.length})
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={handleClearSelection}
                    disabled={selectedCount === 0 || isCommitting}
                  >
                    إلغاء تحديد الكل
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {filteredRows.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-2 text-muted-foreground">
                  <FileText className="h-10 w-10 mx-auto opacity-50" />
                  <p className="text-sm font-medium text-foreground">
                    لا توجد نتائج مطابقة للعرض الحالي
                  </p>
                  <p className="text-xs">
                    {rows.length === 0
                      ? 'لم يتم العثور على ملاحظات تحتوي على تواريخ أو ملاحظات قابلة للاستخراج في المصادر المفحوصة.'
                      : 'جرّب تغيير الفلتر أو عبارة البحث.'}
                  </p>
                </div>
              ) : (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-12 text-center">تحديد</TableHead>
                        <TableHead className="min-w-[170px]">اسم المريض والمصدر</TableHead>
                        <TableHead className="min-w-[220px]">النص الأصلي للملاحظة</TableHead>
                        <TableHead className="min-w-[120px]">التاريخ المستخرج</TableHead>
                        <TableHead className="min-w-[240px]">وصف الجلسة والنوع</TableHead>
                        <TableHead className="min-w-[180px]">حالة المطابقة</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedRows.map((row) => {
                        const isNew = row.matchStatus === 'new';
                        const isChecked = isNew && selectedIds.has(row.id);
                        const statusMeta = MATCH_STATUS_BADGE[row.matchStatus];
                        const activeType = typeOverrides[row.id] || row.extractedType;

                        return (
                          <TableRow
                            key={row.id}
                            data-state={isChecked ? 'selected' : undefined}
                          >
                            <TableCell className="text-center">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={!isNew || isCommitting}
                                onChange={(e) => toggleRowSelection(row.id, e.target.checked)}
                                aria-label={`تحديد زيارة ${row.patientName}`}
                                className="h-4 w-4 rounded border border-primary accent-primary cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                              />
                            </TableCell>

                            <TableCell className="align-top">
                              <div className="font-semibold text-foreground">
                                {row.patientName}
                              </div>
                              <div className="mt-1 flex items-center gap-1.5 text-xs">
                                <Phone className="h-3 w-3 text-muted-foreground shrink-0" />
                                {row.patientPhone ? (
                                  <span
                                    className="font-mono font-medium text-foreground/90"
                                    dir="ltr"
                                  >
                                    {row.patientPhone}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">بدون هاتف</span>
                                )}
                              </div>
                              <div
                                className="text-[11px] text-muted-foreground mt-1 font-mono break-all"
                                dir="ltr"
                              >
                                {row.sourceTable}.{row.sourceColumn}
                              </div>
                            </TableCell>

                            <TableCell className="align-top">
                              <div className="max-h-24 overflow-y-auto rounded-md bg-muted/40 p-2 text-xs whitespace-pre-wrap leading-relaxed text-foreground/90">
                                {row.originalNote}
                              </div>
                            </TableCell>

                            <TableCell className="align-top">
                              {row.extractedDate ? (
                                <div className="space-y-1">
                                  <div
                                    className="font-mono text-sm font-semibold text-foreground"
                                    dir="ltr"
                                  >
                                    {row.extractedDate}
                                  </div>
                                  <div
                                    className="font-mono text-xs text-muted-foreground"
                                    dir="ltr"
                                  >
                                    {row.extractedTime}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </TableCell>

                            <TableCell className="align-top space-y-2">
                              {isNew ? (
                                <select
                                  value={activeType}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setTypeOverrides((prev) => ({ ...prev, [row.id]: val }));
                                  }}
                                  disabled={isCommitting}
                                  aria-label={`نوع جلسة ${row.patientName}`}
                                  className="h-8 w-36 rounded-md border border-input bg-background px-2 text-xs text-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
                                >
                                  {CLINIC_APPOINTMENT_TYPES.map((t) => (
                                    <option key={t} value={t}>
                                      {t}
                                    </option>
                                  ))}
                                </select>
                              ) : row.extractedDate ? (
                                <Badge variant="outline" className="text-xs">
                                  {row.extractedType}
                                </Badge>
                              ) : null}

                              <p className="text-xs leading-relaxed text-foreground">
                                {row.extractedDescription}
                              </p>
                            </TableCell>

                            <TableCell className="align-top space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant="outline" className={statusMeta.className}>
                                  {statusMeta.label}
                                </Badge>
                                {row.matchMethodLabel &&
                                  row.matchMethodLabel !== statusMeta.label && (
                                    <Badge
                                      variant="outline"
                                      className={`text-[11px] ${getMatchMethodBadgeClass(row.matchMethodLabel)}`}
                                    >
                                      {row.matchMethodLabel}
                                    </Badge>
                                  )}
                              </div>
                              <p className="text-[11px] text-muted-foreground leading-snug">
                                {row.matchReason}
                              </p>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>

                  {/* Pagination Footer */}
                  {totalPages > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-xs">
                      <div className="text-muted-foreground">
                        صفحة <strong className="text-foreground">{safeCurrentPage}</strong> من{' '}
                        <strong className="text-foreground">{totalPages}</strong> (
                        {DEFAULT_UI_PAGE_SIZE} صف لكل صفحة)
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={safeCurrentPage <= 1}
                          onClick={() => setCurrentPage(1)}
                        >
                          الأولى
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={safeCurrentPage <= 1}
                          onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                          className="gap-1"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                          <span>السابقة</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={safeCurrentPage >= totalPages}
                          onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                          className="gap-1"
                        >
                          <span>التالية</span>
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={safeCurrentPage >= totalPages}
                          onClick={() => setCurrentPage(totalPages)}
                        >
                          الأخيرة
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </>
      ) : (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center space-y-3">
            <Sparkles className="h-10 w-10 text-primary/70 mx-auto" />
            <h2 className="text-lg font-semibold text-foreground">
              جاهز لفحص الملفات المرفوعة وقاعدة البيانات
            </h2>
            <p className="text-sm text-muted-foreground max-w-lg mx-auto">
              ارفع ملفات قاعدة البيانات السابقة أعلاه (إن وُجدت)، ثم اضغط على{' '}
              <strong className="text-foreground">
                &quot;فحص ومعاينة الملاحظات (Dry-Run)&quot;
              </strong>{' '}
              لمطابقة المرضى واستخراج التواريخ وعرض جدول المعاينة قبل الحفظ.
            </p>
            <Button
              type="button"
              onClick={handleDryRun}
              disabled={isScanning}
              className="gap-2 mt-2"
            >
              {isScanning ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CalendarCheck2 className="h-4 w-4" />
              )}
              <span>بدء الفحص والمعاينة الآن</span>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Confirmation Dialog before committing */}
      <AlertDialog open={isConfirmOpen} onOpenChange={setIsConfirmOpen}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle>تأكيد تنفيذ التحويل وحفظ المواعيد</AlertDialogTitle>
            <AlertDialogDescription>
              سيتم إضافة <strong>{selectedCount}</strong> موعداً جديداً فقط إلى جدول المواعيد{' '}
              <span className="font-mono" dir="ltr">
                public.appointments
              </span>{' '}
              مع التحقق من عدم التكرار، ولن يتم حذف أو تعديل أي ملاحظات عامة بدون تاريخ. هل تريد
              المتابعة؟
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isCommitting}>إلغاء</AlertDialogCancel>
            <AlertDialogAction onClick={handleExecuteCommit} disabled={isCommitting}>
              نعم، تنفيذ التحويل
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
