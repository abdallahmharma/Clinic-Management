export const CLINIC_APPOINTMENT_TYPES = [
  'فيلر',
  'بوتكس',
  'بشرة',
  'نضارة',
  'ميزو',
  'بلازمة',
  'علاج بشرة',
  'ليزر',
  'اسنان',
  'استشارة',
] as const;

export type ClinicAppointmentType = (typeof CLINIC_APPOINTMENT_TYPES)[number];

export type MigrationMatchStatus = 'new' | 'existing' | 'general_note' | 'unmatched_patient';

export type SupportedUploadFileType = 'csv' | 'json' | 'txt' | 'sql';

export interface DetectedSourceInfo {
  sourceLabel: string;
  table: string;
  column: string;
  recordsScanned: number;
  recordsWithNotes: number;
}

export const MAX_NOTE_TEXT_LENGTH = 8000;
export const MAX_PREVIEW_NOTE_CHARS = 320;
export const MAX_PREVIEW_DESC_CHARS = 500;
export const MAX_VISITS_PER_NOTE = 100;
export const MAX_UPLOAD_ROWS_PER_FILE = 15000;
export const MAX_DRY_RUN_ROWS = 2000;
export const DEFAULT_UI_PAGE_SIZE = 50;

export interface UploadedFileDiagnostic {
  fileName: string;
  fileType: SupportedUploadFileType;
  totalRowsScanned: number;
  detectedHeaders: string[];
  matchedNoteColumns: string[];
  rowsWithNotesCount: number;
  rowsWithDatesCount: number;
  extractedDatesCount: number;
  unmatchedPatientRowsCount: number;
  truncatedRows?: boolean;
}

export interface ExtractedVisitCandidate {
  id: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  sourceTable: string;
  sourceColumn: string;
  sourceRecordId: string;
  originalNote: string;
  extractedDate: string | null;
  extractedTime: string;
  extractedType: string;
  extractedStatus: 'confirmed' | 'completed';
  extractedDescription: string;
  matchStatus: MigrationMatchStatus;
  matchReason: string;
  matchMethodLabel?: string;
  existingAppointmentId?: string;
}

export interface DryRunSummary {
  scannedPatientsCount: number;
  scannedAppointmentsCount: number;
  recordsWithNotesCount: number;
  totalRowsCount: number;
  returnedRowsCount: number;
  isPreviewTruncated: boolean;
  maxPreviewRows: number;
  dbTruncated?: boolean;
  newCount: number;
  existingCount: number;
  generalNoteCount: number;
  unmatchedPatientCount: number;
  uploadedFilesCount: number;
  detectedSources: DetectedSourceInfo[];
  uploadedFileDiagnostics: UploadedFileDiagnostic[];
  targetTable: string;
}

export interface DryRunResponse {
  summary: DryRunSummary;
  rows: ExtractedVisitCandidate[];
}

export interface CommitVisitItem {
  rowId: string;
  patientId: string;
  date: string;
  time: string;
  type: string;
  status: 'confirmed' | 'completed';
  notes: string;
}

export interface CommitResponse {
  insertedCount: number;
  skippedDuplicateCount: number;
  failedCount: number;
  insertedRowIds: string[];
  skippedRowIds: string[];
  errors: Array<{ rowId?: string; message: string }>;
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EXTENDED_ARABIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function normalizeDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (ch) => String(ARABIC_INDIC_DIGITS.indexOf(ch)))
    .replace(/[۰-۹]/g, (ch) => String(EXTENDED_ARABIC_DIGITS.indexOf(ch)));
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2099) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

interface RawDateMatch {
  start: number;
  end: number;
  isoDate: string;
  rawToken: string;
}

/**
 * Finds all valid calendar dates inside normalized note text.
 * Uses (?<!\d) and (?!\d) so back-to-back dates like "12/3/2024-15/4/2024"
 * or "(12/3/2024)" or "12-3-2024:" are all extracted accurately.
 * Supports:
 * - YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
 * - D/M/YYYY / DD/MM/YYYY / D-M-YYYY / D.M.YYYY (and spaces around / or -)
 * - D/M/YY / D-M-YY (00..40 -> 2000..2040, 90..99 -> 1990..1999)
 */
export function truncatePreviewText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars - 1).trimEnd()}…`;
}

function findDateMatches(normalizedText: string): RawDateMatch[] {
  const boundedText =
    normalizedText.length > MAX_NOTE_TEXT_LENGTH
      ? normalizedText.slice(0, MAX_NOTE_TEXT_LENGTH)
      : normalizedText;

  const pattern =
    /(?<!\d)(?:(\d{4})\s{0,2}[\/\-.\\]\s{0,2}(\d{1,2})\s{0,2}[\/\-.\\]\s{0,2}(\d{1,2})|(\d{1,2})\s{0,2}[\/\-.\\]\s{0,2}(\d{1,2})\s{0,2}[\/\-.\\]\s{0,2}(\d{4}|\d{2}))(?!\d)/g;

  const matches: RawDateMatch[] = [];
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(boundedText)) !== null) {
    let year: number | null = null;
    let month: number | null = null;
    let day: number | null = null;

    if (match[1] && match[2] && match[3]) {
      year = Number(match[1]);
      month = Number(match[2]);
      day = Number(match[3]);
    } else if (match[4] && match[5] && match[6]) {
      day = Number(match[4]);
      month = Number(match[5]);
      const rawYearStr = match[6];
      const rawYear = Number(rawYearStr);
      if (rawYearStr.length === 4) {
        year = rawYear;
      } else if (rawYearStr.length === 2) {
        const afterChar = boundedText[match.index + match[0].length];
        if (afterChar === '/' || afterChar === '.') continue;
        if (rawYear >= 0 && rawYear <= 40) {
          year = 2000 + rawYear;
        } else if (rawYear >= 90 && rawYear <= 99) {
          year = 1900 + rawYear;
        }
      }
    }

    if (year !== null && month !== null && day !== null && isValidCalendarDate(year, month, day)) {
      matches.push({
        start: match.index,
        end: match.index + match[0].length,
        isoDate: formatIsoDate(year, month, day),
        rawToken: match[0],
      });
      if (matches.length >= MAX_VISITS_PER_NOTE) {
        break;
      }
    }
  }

  return matches;
}

const LEADING_TRIM_CHARS = new Set([
  ' ',
  '\t',
  '\n',
  '\r',
  '-',
  '–',
  '—',
  ':',
  '،',
  ',',
  '.',
  '•',
  '*',
  '|',
  '/',
  '\\',
  '(',
  ')',
  '[',
  ']',
]);

const TRAILING_TRIM_CHARS = new Set([
  ' ',
  '\t',
  '\n',
  '\r',
  '-',
  '–',
  '—',
  ':',
  '،',
  ',',
  '|',
  '/',
  '\\',
  '(',
  '[',
]);

function cleanVisitDescription(raw: string): string {
  const bounded = raw.length > 1000 ? raw.slice(0, 1000) : raw;
  let start = 0;
  let end = bounded.length;

  while (start < end && LEADING_TRIM_CHARS.has(bounded[start])) {
    start += 1;
  }
  while (end > start && TRAILING_TRIM_CHARS.has(bounded[end - 1])) {
    end -= 1;
  }

  return bounded.slice(start, end).replace(/\s+/g, ' ').trim();
}

function extractTimeFromSegment(segment: string): string {
  const sample = segment.length > 200 ? segment.slice(0, 200) : segment;
  const timeMatch = sample.match(
    /(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?:\s{0,2}(ص|صباحا|صباحاً|م|مساء|مساءً|am|pm))?/i
  );
  if (!timeMatch) return '09:00';

  let hour = Number(timeMatch[1]);
  const minute = timeMatch[2];
  const meridiem = (timeMatch[3] || '').toLowerCase();

  if ((meridiem === 'م' || meridiem.startsWith('مساء') || meridiem === 'pm') && hour < 12) {
    hour += 12;
  } else if ((meridiem === 'ص' || meridiem.startsWith('صباح') || meridiem === 'am') && hour === 12) {
    hour = 0;
  }

  return `${String(hour).padStart(2, '0')}:${minute}`;
}

export function inferClinicVisitType(description: string): ClinicAppointmentType {
  const lower = normalizeDigits(description.slice(0, 400)).toLowerCase();

  if (/(فيلر|filler|شفايف|شفاه|خدود|توريد|ذقن|تكساس|نحت)/.test(lower)) {
    return 'فيلر';
  }
  if (/(بوتكس|بوتوكس|botox|تجاعيد|جبين|حواجب|تعرق)/.test(lower)) {
    return 'بوتكس';
  }
  if (/(بلازمة|بلازما|prp)/.test(lower)) {
    return 'بلازمة';
  }
  if (/(ميزو|meso|ميزوثيرابي)/.test(lower)) {
    return 'ميزو';
  }
  if (/(نضارة|نضاره|بروفايلو|profhilo|سكين بوستر|skin booster|سالمون|اكزوزوم)/.test(lower)) {
    return 'نضارة';
  }
  if (/(علاج بشرة|علاج البشرة|حب شباب|تصبغات|كلف|ندب|ندبات|تقشير|ديرما بن|dermapen)/.test(lower)) {
    return 'علاج بشرة';
  }
  if (/(بشرة|بشره|تنظيف|هيدرافيشل|hydrafacial|فيشل|facial)/.test(lower)) {
    return 'بشرة';
  }
  if (/(ليزر|laser|رتوش|ازالة شعر|إزالة شعر|فل بدي|كربوني|فراكشنال)/.test(lower)) {
    return 'ليزر';
  }
  if (/(اسنان|أسنان|تبييض|ابتسامة|تقويم|حشوة|حشوه|عصب)/.test(lower)) {
    return 'اسنان';
  }

  return 'استشارة';
}

export function normalizeComparisonText(text: string): string {
  return normalizeDigits(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ParsedVisitEntry {
  date: string;
  time: string;
  type: ClinicAppointmentType;
  status: 'confirmed' | 'completed';
  description: string;
}

/**
 * Extracts chronological visit segments from a patient's raw note text.
 * If no calendar dates are found, returns an empty array so the caller can preserve it as a general note.
 */
export function parseHistoricalVisitsFromNote(
  rawNote: string,
  todayIso: string = getTodayIsoDate()
): ParsedVisitEntry[] {
  const trimmed = rawNote.trim();
  if (!trimmed) return [];

  const bounded = trimmed.length > MAX_NOTE_TEXT_LENGTH ? trimmed.slice(0, MAX_NOTE_TEXT_LENGTH) : trimmed;
  const normalized = normalizeDigits(bounded);
  const dateMatches = findDateMatches(normalized);

  if (dateMatches.length === 0) {
    return [];
  }

  const results: ParsedVisitEntry[] = [];

  for (let i = 0; i < dateMatches.length; i++) {
    const current = dateMatches[i];
    const nextStart = i + 1 < dateMatches.length ? dateMatches[i + 1].start : normalized.length;
    const prevEnd = i > 0 ? dateMatches[i - 1].end : 0;

    const rawSegmentAfter = normalized.slice(current.end, nextStart);
    let cleaned = cleanVisitDescription(rawSegmentAfter);

    if (!cleaned) {
      const beforeChunk = normalized.slice(prevEnd, current.start);
      const lastLineBefore = beforeChunk.split(/\r?\n/).pop() || '';
      const cleanedBefore = cleanVisitDescription(lastLineBefore);
      if (cleanedBefore) {
        cleaned = cleanedBefore;
      }
    }

    const description = cleaned || `مراجعة بتاريخ ${current.isoDate}`;
    const time = extractTimeFromSegment(rawSegmentAfter || description);
    const type = inferClinicVisitType(description);
    const status: 'confirmed' | 'completed' = current.isoDate < todayIso ? 'completed' : 'confirmed';

    results.push({
      date: current.isoDate,
      time,
      type,
      status,
      description,
    });
  }

  return results;
}

export function parseSingleDateHint(rawDate?: string | null): string | null {
  if (!rawDate) return null;
  const normalized = normalizeDigits(rawDate.trim());
  if (!normalized) return null;
  const matches = findDateMatches(normalized);
  return matches.length > 0 ? matches[0].isoDate : null;
}

// ---------------------------------------------------------------------------
// Patient Matching Helpers (for uploaded CSV / JSON / TXT / SQL files)
// ---------------------------------------------------------------------------

export function normalizeArabicNameForMatch(name: string): string {
  return normalizeDigits(name)
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeCanonicalPhone(phone: string): string {
  const digits = normalizeDigits(phone).replace(/\D/g, '');
  if (digits.length < 7) return '';

  let stripped = digits;
  if (stripped.startsWith('00')) stripped = stripped.slice(2);
  if (stripped.startsWith('962') && stripped.length >= 11) {
    stripped = stripped.slice(3);
  }
  const core = stripped.replace(/^0+/, '');
  if (core.length === 9 && core.startsWith('7')) {
    return `0${core}`;
  }
  if (stripped.startsWith('07') && stripped.length === 10) {
    return stripped;
  }
  return core || digits;
}

export function normalizePhoneKeysForMatch(phone: string): string[] {
  const digits = normalizeDigits(phone).replace(/\D/g, '');
  if (digits.length < 7) return [];

  const keys = new Set<string>();
  keys.add(digits);

  const canonical = normalizeCanonicalPhone(phone);
  if (canonical.length >= 7) {
    keys.add(canonical);
  }

  let stripped = digits;
  if (stripped.startsWith('00')) stripped = stripped.slice(2);
  if (stripped.startsWith('962') && stripped.length >= 11) {
    stripped = stripped.slice(3);
  }
  stripped = stripped.replace(/^0+/, '');
  if (stripped.length >= 7) {
    keys.add(stripped);
  }
  if (stripped.length === 9 && stripped.startsWith('7')) {
    keys.add(`0${stripped}`);
    keys.add(`962${stripped}`);
  }
  if (stripped.length >= 9) {
    keys.add(stripped.slice(-9));
  }
  if (digits.length >= 9) {
    keys.add(digits.slice(-9));
  }

  return Array.from(keys);
}

export function computeNameSimilarityScore(a: string, b: string): number {
  const normA = normalizeArabicNameForMatch(a);
  const normB = normalizeArabicNameForMatch(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = Array.from(new Set(normA.split(' ').filter(Boolean)));
  const tokensB = Array.from(new Set(normB.split(' ').filter(Boolean)));
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setB = new Set(tokensB);
  let overlap = 0;
  for (const t of tokensA) {
    if (setB.has(t)) overlap += 1;
  }
  if (overlap === 0) return 0;

  return (2 * overlap) / (tokensA.length + tokensB.length);
}

export function isUuidString(value?: string | null): boolean {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value.trim()
  );
}

// ---------------------------------------------------------------------------
// Uploaded Database Backup Parsers (.csv, .json, .txt, .sql)
// ---------------------------------------------------------------------------

export interface ParsedUploadedFileRecord {
  fileName: string;
  fileType: SupportedUploadFileType;
  recordIndex: number;
  externalPatientId?: string;
  patientNameHint?: string;
  patientPhoneHint?: string;
  patientPhones?: string[];
  noteText: string;
  explicitDateHint?: string;
  sourceColumn: string;
}

export interface ParsedUploadedPatientDirectoryEntry {
  externalId: string;
  name?: string;
  phone?: string;
  phones?: string[];
}

export interface ParsedUploadedFileResult {
  fileName: string;
  fileType: SupportedUploadFileType;
  totalRowsScanned: number;
  detectedHeaders: string[];
  matchedNoteColumns: string[];
  rowsWithNotesCount: number;
  rowsWithDatesCount: number;
  extractedDatesCount: number;
  truncatedRows?: boolean;
  records: ParsedUploadedFileRecord[];
  directoryEntries: ParsedUploadedPatientDirectoryEntry[];
}

function normalizeHeaderKey(key: string): string {
  return normalizeDigits(key)
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\s\-\.]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const PATIENT_REF_ID_KEYS = new Set([
  'patient_id',
  'patientid',
  'patient_uuid',
  'patient_code',
  'patient_no',
  'patient_num',
  'رقم_المريض',
  'معرف_المريض',
  'كود_المريض',
  'رقم_ملف_المريض',
]);

const RECORD_ID_KEYS = new Set([
  'id',
  'uuid',
  'file_no',
  'fileno',
  'file_number',
  'record_id',
  'client_id',
  'رقم_الملف',
  'معرف',
  'المعرف',
  'الرقم',
]);

const NAME_KEYS = new Set([
  'name',
  'patient_name',
  'patientname',
  'full_name',
  'fullname',
  'client_name',
  'customer_name',
  'arabic_name',
  'الاسم',
  'اسم_المريض',
  'المريض',
  'الاسم_الكامل',
  'اسم',
  'اسم_العميل',
  'اسم_المراجع',
]);

const PHONE_KEYS = new Set([
  'phone',
  'phone_number',
  'phonenumber',
  'phone_no',
  'phone1',
  'phone_1',
  'phone2',
  'phone_2',
  'phone_normalized',
  'mobile',
  'mobile_number',
  'mobile_no',
  'mobile1',
  'mobile_1',
  'mobile2',
  'mobile_2',
  'mobile_normalized',
  'tel',
  'telephone',
  'cell',
  'whatsapp',
  'patient_phone',
  'patientphone',
  'patient_mobile',
  'contact',
  'contact_number',
  'home_phone',
  'work_phone',
  'رقم_الهاتف',
  'الهاتف',
  'هاتف',
  'رقم_الجوال',
  'الجوال',
  'جوال',
  'الموبايل',
  'موبايل',
  'موبايل_2',
  'جوال_2',
  'رقم_الهاتف_2',
  'تلفون',
  'تليفون',
  'رقم_التلفون',
  'واتساب',
  'رقم_الموبايل',
  'هاتف_المريض',
  'الهاتف_الموحد',
]);

const DATE_KEYS = new Set([
  'date',
  'visit_date',
  'appointment_date',
  'session_date',
  'booking_date',
  'appt_date',
  'التاريخ',
  'تاريخ',
  'تاريخ_الموعد',
  'تاريخ_الزياره',
  'تاريخ_الجلسه',
  'تاريخ_المراجعه',
]);

const NOTE_KEYS = new Set([
  'notes',
  'note',
  'medical_notes',
  'medical_note',
  'medicalnotes',
  'patient_notes',
  'patient_note',
  'patientnotes',
  'clinical_notes',
  'clinical_note',
  'visit_notes',
  'visit_note',
  'session_notes',
  'session_note',
  'appointment_notes',
  'appointment_note',
  'treatment_notes',
  'extra_notes',
  'additional_notes',
  'medical_history',
  'patient_history',
  'description',
  'desc',
  'comments',
  'comment',
  'remarks',
  'remark',
  'details',
  'detail',
  'memo',
  'ملاحظات',
  'ملاحظه',
  'الملاحظات',
  'الملاحظه',
  'ملاحظات_المريض',
  'ملاحظات_طبيه',
  'ملاحظات_اضافيه',
  'التاريخ_المرضي',
  'التفاصيل',
  'تفاصيل',
  'وصف',
  'وصف_الجلسه',
  'تعليق',
  'تعليقات',
]);

const NON_NOTE_SKIP_KEYS = new Set([
  'age',
  'nw_age',
  'patient_age',
  'العمر',
  'gender',
  'sex',
  'الجنس',
  'marital_status',
  'marital',
  'social_status',
  'الحاله_الاجتماعيه',
  'email',
  'البريد',
  'البريد_الالكتروني',
  'image_url',
  'image_urls',
  'images',
  'avatar',
  'photo',
  'status',
  'الحاله',
  'time',
  'الوقت',
  'time_date',
  'check_in_time',
  'check_out_time',
  'end_time_date',
  'start_time_date',
  'start_time',
  'end_time',
  'app_duration',
  'duration',
  'المدة',
  'type',
  'النوع',
  'patient_type',
  'patient_category',
  'client_type',
  'visit_type',
  'appt_type',
  'appointment_type',
  'نوع_المريض',
  'فئه_المريض',
  'التصنيف',
  'الفئه',
  'reg_date',
  'registration_date',
  'register_date',
  'registered_at',
  'registered_date',
  'reg_at',
  'تاريخ_التسجيل',
  'تاريخ_الفتح',
  'تاريخ_القبول',
  'dr_id',
  'dr_name',
  'doctor_id',
  'physician_id',
  'provider_id',
  'staff_id',
  'user_id',
  'admin_id',
  'employee_id',
  'clinic_id',
  'branch_id',
  'company_id',
  'insurance_id',
  'ins_id',
  'registerer',
  'registerer_id',
  'registrar',
  'registered_by',
  'entered_by',
  'المسجل',
  'معرف_العياده',
  'العياده',
  'معرف_الطبيب',
  'اسم_الطبيب',
  'insurance',
  'insurance_no',
  'insurance_number',
  'insurance_company',
  'insurance_name',
  'insurance_type',
  'insurance_status',
  'insurance_date',
  'insurance_expiry',
  'insurance_end',
  'insurance_start',
  'insurance_card',
  'insurance_notes',
  'insurance_details',
  'insurance_desc',
  'ins_company',
  'ins_no',
  'ins_name',
  'ins_type',
  'ins_status',
  'policy_no',
  'policy_number',
  'coverage',
  'co_pay',
  'copay',
  'التامين',
  'شركه_التامين',
  'رقم_التامين',
  'بطاقه_التامين',
  'نوع_التامين',
  'تاريخ_التامين',
  'created_at',
  'updated_at',
  'deleted_at',
  'created_by',
  'created_by_name',
  'updated_by',
  'deleted_by',
  'doctor',
  'doctor_name',
  'staff_name',
  'تاريخ_الانشاء',
  'تاريخ_الاضافه',
  'birth_date',
  'date_of_birth',
  'dob',
  'birthdate',
  'تاريخ_الميلاد',
  'address',
  'العنوان',
  'city',
  'المدينه',
  'nationality',
  'الجنسيه',
  'occupation',
  'job',
  'المهنه',
  'blood_type',
  'فصيله_الدم',
  'branch',
  'room',
  'source',
]);

const NON_NOTE_SKIP_REGEX =
  /(^|_)(reg_?date|registration|registerer|registrar|registered_?(at|by|date)|patient_?type|dr_?id|doctor|physician|clinic_?id|branch_?id|insurance|ins_?(id|no|num|number|name|type|company|status|date|card)|policy|copay|co_?pay|coverage|tameen|nw_?age|time_?date|check_?in|check_?out|end_?time|start_?time|duration|marital|gender|dob|birth|created_?at|updated_?at|deleted_?at|created_?by|updated_?by|deleted_?by|status|email|avatar|photo|image|تامين|التامين|التسجيل|تصنيف)(_|$)/;

function classifyHeaderColumn(
  rawKey: string
): 'patient_ref' | 'record_id' | 'name' | 'phone' | 'date' | 'note' | 'skip' | 'unknown' {
  const key = normalizeHeaderKey(rawKey);
  if (!key) return 'unknown';

  if (PATIENT_REF_ID_KEYS.has(key)) return 'patient_ref';
  if (RECORD_ID_KEYS.has(key)) return 'record_id';
  if (NAME_KEYS.has(key)) return 'name';
  if (PHONE_KEYS.has(key)) return 'phone';
  if (DATE_KEYS.has(key)) return 'date';
  if (NON_NOTE_SKIP_KEYS.has(key) || NON_NOTE_SKIP_REGEX.test(key)) return 'skip';
  if (NOTE_KEYS.has(key)) return 'note';

  if (/^(?:.*_)?(notes?|remarks?|comments?|details?|descriptions?|memo|ملاحظات|ملاحظه|تفاصيل|وصف|تعليق|تعليقات)(?:_.*)?$/.test(key)) {
    return 'note';
  }
  if (/(phone|mobile|tel|whatsapp|هاتف|جوال|موبايل|تلفون|تليفون|واتساب)/.test(key)) {
    return 'phone';
  }
  if (/(patient_?name|full_?name|اسم_المريض|الاسم|اسم)/.test(key) && !/(user|doctor|staff|employee|created_by|registerer|insurance|clinic)/.test(key)) {
    return 'name';
  }
  if (/(visit_?date|appt_?date|appointment_?date|تاريخ_الموعد|تاريخ_الزيار|تاريخ_الجلس)/.test(key)) {
    return 'date';
  }

  return 'unknown';
}

export function isActualNoteColumnName(rawKey: string): boolean {
  return classifyHeaderColumn(rawKey) === 'note';
}

function asCleanString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function selectPreferredPhone(phones: string[]): string {
  for (const p of phones) {
    const canonical = normalizeCanonicalPhone(p);
    if (canonical.startsWith('07') && canonical.length === 10) return p;
  }
  return phones[0] || '';
}

function extractRecordsFromObjectRows(
  fileName: string,
  fileType: SupportedUploadFileType,
  rows: Array<Record<string, unknown>>,
  detectedHeaders: string[],
  tableHint?: string
): {
  records: ParsedUploadedFileRecord[];
  directoryEntries: ParsedUploadedPatientDirectoryEntry[];
  matchedNoteColumns: string[];
  rowsWithDatesCount: number;
  extractedDatesCount: number;
} {
  const records: ParsedUploadedFileRecord[] = [];
  const directoryEntries: ParsedUploadedPatientDirectoryEntry[] = [];
  const matchedNoteColumnsSet = new Set<string>();
  let rowsWithDatesCount = 0;
  let extractedDatesCount = 0;

  const lowerTableHint = (tableHint || '').toLowerCase();
  const isAppointmentLikeTable = /(appointment|visit|session|booking|مواعيد|زيارات|جلسات)/.test(
    lowerTableHint
  );

  rows.forEach((row, index) => {
    let idVal = '';
    let patientRefVal = '';
    let nameVal = '';
    let firstNameVal = '';
    let middleNameVal = '';
    let lastNameVal = '';
    const phoneVals: string[] = [];
    let dateHintVal = '';
    const noteParts: Array<{ column: string; text: string }> = [];

    for (const [rawKey, rawValue] of Object.entries(row)) {
      const val = asCleanString(rawValue);
      if (!val || val.toLowerCase() === 'null') continue;

      const normKey = normalizeHeaderKey(rawKey);
      if (normKey === 'first_name' || normKey === 'fname' || normKey === 'الاسم_الاول') {
        firstNameVal = val;
        continue;
      }
      if (normKey === 'middle_name' || normKey === 'second_name' || normKey === 'father_name' || normKey === 'اسم_الاب') {
        middleNameVal = val;
        continue;
      }
      if (normKey === 'last_name' || normKey === 'lname' || normKey === 'اسم_العائله') {
        lastNameVal = val;
        continue;
      }

      const role = classifyHeaderColumn(rawKey);
      if (role === 'patient_ref' && !patientRefVal) {
        patientRefVal = val;
      } else if (role === 'record_id' && !idVal) {
        idVal = val;
      } else if (role === 'name' && !nameVal) {
        nameVal = val;
      } else if (role === 'phone') {
        if (!phoneVals.includes(val)) {
          phoneVals.push(val);
        }
      } else if (role === 'date' && !dateHintVal) {
        dateHintVal = val;
      } else if (role === 'note') {
        noteParts.push({ column: rawKey.trim(), text: val });
        matchedNoteColumnsSet.add(rawKey.trim());
      }
    }

    if (!nameVal && (firstNameVal || middleNameVal || lastNameVal)) {
      nameVal = [firstNameVal, middleNameVal, lastNameVal].filter(Boolean).join(' ').trim();
    }

    // Handle nested arrays inside JSON objects (e.g. patient.visits / patient.notes / patient.appointments)
    for (const nestedKey of ['notes', 'visits', 'sessions', 'appointments']) {
      const nested = row[nestedKey];
      if (Array.isArray(nested)) {
        for (const item of nested) {
          if (typeof item === 'string' && item.trim()) {
            noteParts.push({ column: nestedKey, text: item.trim() });
            matchedNoteColumnsSet.add(nestedKey);
          } else if (item && typeof item === 'object') {
            const nestedObj = item as Record<string, unknown>;
            const nestedNote =
              asCleanString(nestedObj.notes) ||
              asCleanString(nestedObj.note) ||
              asCleanString(nestedObj.description) ||
              asCleanString(nestedObj.text) ||
              asCleanString(nestedObj.details);
            const nestedDate =
              asCleanString(nestedObj.date) ||
              asCleanString(nestedObj.visit_date) ||
              asCleanString(nestedObj.appointment_date);
            if (nestedNote || nestedDate) {
              const combined =
                nestedDate && nestedNote && !nestedNote.includes(nestedDate)
                  ? `${nestedDate} ${nestedNote}`
                  : nestedNote || nestedDate;
              if (combined) {
                noteParts.push({ column: nestedKey, text: combined });
                matchedNoteColumnsSet.add(nestedKey);
              }
            }
          }
        }
      }
    }

    const primaryPhoneVal = selectPreferredPhone(phoneVals);

    // Register cross-file directory lookup entries (e.g. from patients.csv so appointments.csv resolves patient_id/name/phone)
    if (nameVal || phoneVals.length > 0) {
      if (patientRefVal) {
        directoryEntries.push({
          externalId: patientRefVal,
          name: nameVal || undefined,
          phone: primaryPhoneVal || undefined,
          phones: phoneVals.length > 0 ? phoneVals : undefined,
        });
      }
      if (idVal && idVal !== patientRefVal && !isAppointmentLikeTable) {
        directoryEntries.push({
          externalId: idVal,
          name: nameVal || undefined,
          phone: primaryPhoneVal || undefined,
          phones: phoneVals.length > 0 ? phoneVals : undefined,
        });
      }
      if (!patientRefVal && (!idVal || isAppointmentLikeTable)) {
        directoryEntries.push({
          externalId: '',
          name: nameVal || undefined,
          phone: primaryPhoneVal || undefined,
          phones: phoneVals.length > 0 ? phoneVals : undefined,
        });
      }
    }

    const effectiveId = patientRefVal || (isAppointmentLikeTable ? '' : idVal);
    if (noteParts.length === 0) return;

    const rawMergedNotes = Array.from(new Set(noteParts.map((p) => p.text))).join('\n');
    const mergedNotes =
      rawMergedNotes.length > MAX_NOTE_TEXT_LENGTH
        ? rawMergedNotes.slice(0, MAX_NOTE_TEXT_LENGTH)
        : rawMergedNotes;
    const sourceColumn = Array.from(new Set(noteParts.map((p) => p.column))).join('+') || 'notes';
    const parsedDateHint = parseSingleDateHint(dateHintVal) || undefined;
    const inlineVisitsCount = parseHistoricalVisitsFromNote(mergedNotes).length;
    const datesInThisRow = inlineVisitsCount > 0 ? inlineVisitsCount : parsedDateHint ? 1 : 0;

    if (datesInThisRow > 0) {
      rowsWithDatesCount += 1;
      extractedDatesCount += datesInThisRow;
    }

    records.push({
      fileName,
      fileType,
      recordIndex: index,
      externalPatientId: effectiveId || undefined,
      patientNameHint: nameVal || undefined,
      patientPhoneHint: primaryPhoneVal || undefined,
      patientPhones: phoneVals.length > 0 ? phoneVals : undefined,
      noteText: mergedNotes,
      explicitDateHint: parsedDateHint,
      sourceColumn,
    });
  });

  return {
    records,
    directoryEntries,
    matchedNoteColumns: Array.from(matchedNoteColumnsSet),
    rowsWithDatesCount,
    extractedDatesCount,
  };
}

function countDelimiterOutsideQuotes(line: string, delimiter: ',' | ';' | '\t'): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      count += 1;
    }
  }
  return count;
}

function detectCsvDelimiter(sampleText: string): ',' | ';' | '\t' {
  const sampleLines = sampleText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 5);

  const candidates: Array<',' | ';' | '\t'> = [',', ';', '\t'];
  let best: ',' | ';' | '\t' = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    let score = 0;
    for (const line of sampleLines) {
      score += countDelimiterOutsideQuotes(line, delim);
    }
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

function skipLeadingBlankLines(text: string): string {
  let idx = 0;
  let lineStart = 0;
  while (idx < text.length) {
    const ch = text[idx];
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      idx += 1;
    } else if (ch === '\n') {
      idx += 1;
      lineStart = idx;
    } else {
      break;
    }
  }
  return text.slice(lineStart);
}

function parseCsvMatrixBounded(
  content: string,
  maxRowsIncludingHeader: number
): { rows: string[][]; truncatedRows: boolean } {
  let cleaned = content.replace(/^\uFEFF/, '');
  // Handle Excel "sep=," or "sep=;" directive on first line
  const sepDirectiveMatch = cleaned.match(/^sep=([,;\t])\r?\n/i);
  let forcedDelimiter: ',' | ';' | '\t' | null = null;
  if (sepDirectiveMatch) {
    forcedDelimiter = sepDirectiveMatch[1] as ',' | ';' | '\t';
    cleaned = cleaned.slice(sepDirectiveMatch[0].length);
  }
  cleaned = skipLeadingBlankLines(cleaned);
  if (!cleaned.trim()) return { rows: [], truncatedRows: false };

  const delimiter = forcedDelimiter || detectCsvDelimiter(cleaned.slice(0, 8192));

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let truncatedRows = false;
  const maxFieldLen = MAX_NOTE_TEXT_LENGTH + 500;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        if (currentField.length < maxFieldLen) currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else if (currentField.length < maxFieldLen) {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = '';
    } else if ((ch === '\r' && next === '\n') || ch === '\n' || ch === '\r') {
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim().length > 0)) {
        if (rows.length >= maxRowsIncludingHeader) {
          truncatedRows = true;
          currentRow = [];
          currentField = '';
          break;
        }
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
      if (ch === '\r' && next === '\n') i += 1;
    } else if (currentField.length < maxFieldLen) {
      currentField += ch;
    }
  }

  if (!truncatedRows && (currentField.length > 0 || currentRow.length > 0)) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim().length > 0)) {
      if (rows.length >= maxRowsIncludingHeader) {
        truncatedRows = true;
      } else {
        rows.push(currentRow);
      }
    }
  }

  return { rows, truncatedRows };
}

export function parseCsvNotesFile(fileName: string, content: string): ParsedUploadedFileResult {
  const { rows: matrix, truncatedRows } = parseCsvMatrixBounded(content, MAX_UPLOAD_ROWS_PER_FILE + 1);
  if (matrix.length === 0) {
    return {
      fileName,
      fileType: 'csv',
      totalRowsScanned: 0,
      detectedHeaders: [],
      matchedNoteColumns: [],
      rowsWithNotesCount: 0,
      rowsWithDatesCount: 0,
      extractedDatesCount: 0,
      truncatedRows: false,
      records: [],
      directoryEntries: [],
    };
  }

  const headers = matrix[0].map((h, idx) => h.replace(/^\uFEFF/, '').trim() || `col_${idx}`);
  if (matrix.length < 2) {
    return {
      fileName,
      fileType: 'csv',
      totalRowsScanned: 0,
      detectedHeaders: headers,
      matchedNoteColumns: [],
      rowsWithNotesCount: 0,
      rowsWithDatesCount: 0,
      extractedDatesCount: 0,
      truncatedRows: false,
      records: [],
      directoryEntries: [],
    };
  }

  const objects: Array<Record<string, unknown>> = [];
  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    const obj: Record<string, unknown> = {};
    const colCount = Math.max(headers.length, row.length);
    for (let c = 0; c < colCount; c++) {
      const header = headers[c] || `col_${c}`;
      obj[header] = row[c] ?? '';
    }
    objects.push(obj);
    // Release row reference promptly to keep peak memory low
    matrix[r] = [];
  }

  const {
    records,
    directoryEntries,
    matchedNoteColumns,
    rowsWithDatesCount,
    extractedDatesCount,
  } = extractRecordsFromObjectRows(fileName, 'csv', objects, headers, fileName);

  return {
    fileName,
    fileType: 'csv',
    totalRowsScanned: objects.length,
    detectedHeaders: headers,
    matchedNoteColumns,
    rowsWithNotesCount: records.length,
    rowsWithDatesCount,
    extractedDatesCount,
    truncatedRows,
    records,
    directoryEntries,
  };
}

export function parseJsonNotesFile(fileName: string, content: string): ParsedUploadedFileResult {
  const cleaned = content.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return {
      fileName,
      fileType: 'json',
      totalRowsScanned: 0,
      detectedHeaders: [],
      matchedNoteColumns: [],
      rowsWithNotesCount: 0,
      rowsWithDatesCount: 0,
      extractedDatesCount: 0,
      records: [],
      directoryEntries: [],
    };
  }

  const collectHeaders = (objs: Array<Record<string, unknown>>): string[] => {
    const set = new Set<string>();
    for (const o of objs.slice(0, 50)) {
      for (const k of Object.keys(o)) set.add(k);
    }
    return Array.from(set);
  };

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const truncatedRows = lines.length > MAX_UPLOAD_ROWS_PER_FILE;
    const boundedLines = lines.slice(0, MAX_UPLOAD_ROWS_PER_FILE);
    const ndRows: Array<Record<string, unknown>> = [];
    for (const line of boundedLines) {
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          ndRows.push(obj as Record<string, unknown>);
        }
      } catch {
        // skip invalid line
      }
    }
    const headers = collectHeaders(ndRows);
    const {
      records,
      directoryEntries,
      matchedNoteColumns,
      rowsWithDatesCount,
      extractedDatesCount,
    } = extractRecordsFromObjectRows(fileName, 'json', ndRows, headers, fileName);
    return {
      fileName,
      fileType: 'json',
      totalRowsScanned: ndRows.length,
      detectedHeaders: headers,
      matchedNoteColumns,
      rowsWithNotesCount: records.length,
      rowsWithDatesCount,
      extractedDatesCount,
      truncatedRows,
      records,
      directoryEntries,
    };
  }

  const allRecords: ParsedUploadedFileRecord[] = [];
  const allDirectory: ParsedUploadedPatientDirectoryEntry[] = [];
  const allHeadersSet = new Set<string>();
  const allMatchedNoteColsSet = new Set<string>();
  let totalRows = 0;
  let totalRowsWithDates = 0;
  let totalExtractedDates = 0;
  let truncatedRows = false;

  const processArray = (arr: unknown[], hint?: string) => {
    if (totalRows >= MAX_UPLOAD_ROWS_PER_FILE) {
      truncatedRows = true;
      return;
    }

    const objectRows = arr.filter(
      (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item)
    );
    if (objectRows.length === 0) return;

    const looksLikePhpMyAdmin = objectRows.some(
      (item) => item.type === 'table' && Array.isArray(item.data)
    );
    if (looksLikePhpMyAdmin) {
      for (const item of objectRows) {
        if (Array.isArray(item.data)) {
          processArray(item.data, typeof item.name === 'string' ? item.name : hint);
        }
      }
      return;
    }

    const remaining = MAX_UPLOAD_ROWS_PER_FILE - totalRows;
    if (objectRows.length > remaining) {
      truncatedRows = true;
    }
    const boundedRows = objectRows.slice(0, remaining);

    const headers = collectHeaders(boundedRows);
    headers.forEach((h) => allHeadersSet.add(h));
    totalRows += boundedRows.length;

    const {
      records,
      directoryEntries,
      matchedNoteColumns,
      rowsWithDatesCount,
      extractedDatesCount,
    } = extractRecordsFromObjectRows(fileName, 'json', boundedRows, headers, hint);

    allRecords.push(...records);
    allDirectory.push(...directoryEntries);
    matchedNoteColumns.forEach((c) => allMatchedNoteColsSet.add(c));
    totalRowsWithDates += rowsWithDatesCount;
    totalExtractedDates += extractedDatesCount;
  };

  if (Array.isArray(parsed)) {
    processArray(parsed, fileName);
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    let foundNestedArray = false;
    for (const [k, v] of Object.entries(obj)) {
      if (Array.isArray(v)) {
        foundNestedArray = true;
        processArray(v, k);
      }
    }
    if (!foundNestedArray) {
      processArray([obj], fileName);
    }
  }

  return {
    fileName,
    fileType: 'json',
    totalRowsScanned: totalRows,
    detectedHeaders: Array.from(allHeadersSet),
    matchedNoteColumns: Array.from(allMatchedNoteColsSet),
    rowsWithNotesCount: allRecords.length,
    rowsWithDatesCount: totalRowsWithDates,
    extractedDatesCount: totalExtractedDates,
    truncatedRows,
    records: allRecords,
    directoryEntries: allDirectory,
  };
}

function unescapeSqlString(raw: string): string {
  return raw
    .replace(/''/g, "'")
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\\/g, '\\');
}

function parseSqlValuesTuplesBounded(
  valuesText: string,
  maxTuples: number
): { tuples: string[][]; truncated: boolean; endIndex: number } {
  const tuples: string[][] = [];
  let i = 0;
  const len = valuesText.length;
  let truncated = false;

  while (i < len) {
    while (i < len && valuesText[i] !== '(') {
      if (valuesText[i] === ';') return { tuples, truncated, endIndex: i + 1 };
      i += 1;
    }
    if (i >= len || valuesText[i] !== '(') break;
    if (tuples.length >= maxTuples) {
      truncated = true;
      break;
    }
    i += 1;

    const row: string[] = [];
    let current = '';
    let inSingleQuote = false;
    let inDoubleQuote = false;
    let hasStartedToken = false;

    while (i < len) {
      const ch = valuesText[i];
      const next = valuesText[i + 1];

      if (inSingleQuote) {
        if (ch === '\\' && next !== undefined) {
          current += ch + next;
          i += 2;
          continue;
        }
        if (ch === "'" && next === "'") {
          current += "''";
          i += 2;
          continue;
        }
        if (ch === "'") {
          inSingleQuote = false;
          i += 1;
          continue;
        }
        if (current.length < MAX_NOTE_TEXT_LENGTH + 500) current += ch;
        i += 1;
        continue;
      }

      if (inDoubleQuote) {
        if (ch === '\\' && next !== undefined) {
          if (current.length < MAX_NOTE_TEXT_LENGTH + 500) current += next;
          i += 2;
          continue;
        }
        if (ch === '"') {
          inDoubleQuote = false;
          i += 1;
          continue;
        }
        if (current.length < MAX_NOTE_TEXT_LENGTH + 500) current += ch;
        i += 1;
        continue;
      }

      if (ch === "'" && !hasStartedToken) {
        inSingleQuote = true;
        hasStartedToken = true;
        i += 1;
        continue;
      }
      if ((ch === 'E' || ch === 'e') && next === "'" && !hasStartedToken) {
        inSingleQuote = true;
        hasStartedToken = true;
        i += 2;
        continue;
      }
      if (ch === '"' && !hasStartedToken) {
        inDoubleQuote = true;
        hasStartedToken = true;
        i += 1;
        continue;
      }

      if (ch === ',') {
        const trimmed = current.trim();
        row.push(trimmed.toUpperCase() === 'NULL' && !hasStartedToken ? '' : unescapeSqlString(trimmed));
        current = '';
        hasStartedToken = false;
        i += 1;
        continue;
      }

      if (ch === ')') {
        const trimmed = current.trim();
        row.push(trimmed.toUpperCase() === 'NULL' && !hasStartedToken ? '' : unescapeSqlString(trimmed));
        tuples.push(row);
        i += 1;
        break;
      }

      if (!/\s/.test(ch)) {
        hasStartedToken = true;
      }
      if (current.length < MAX_NOTE_TEXT_LENGTH + 500) current += ch;
      i += 1;
    }
  }

  return { tuples, truncated, endIndex: i };
}

function unescapePgCopyField(val: string): string {
  if (val === '\\N') return '';
  return val
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\\/g, '\\');
}

export function parseSqlNotesFile(fileName: string, content: string): ParsedUploadedFileResult {
  const cleaned = content.replace(/^\uFEFF/, '');
  const allRecords: ParsedUploadedFileRecord[] = [];
  const allDirectory: ParsedUploadedPatientDirectoryEntry[] = [];
  const allHeadersSet = new Set<string>();
  const allMatchedNoteColsSet = new Set<string>();
  let totalRows = 0;
  let totalRowsWithDates = 0;
  let totalExtractedDates = 0;
  let truncatedRows = false;

  const copyRegex =
    /COPY\s+(?:[`"']?[\w]+[`"']?\.)?[`"']?([\w]+)[`"']?\s*\(([^)]+)\)\s+FROM\s+stdin\s*;([\s\S]*?)\\\./gi;

  let copyMatch: RegExpExecArray | null;
  while ((copyMatch = copyRegex.exec(cleaned)) !== null) {
    if (totalRows >= MAX_UPLOAD_ROWS_PER_FILE) {
      truncatedRows = true;
      break;
    }

    const tableName = copyMatch[1];
    const cols = copyMatch[2].split(',').map((c) => c.replace(/[`"'\s]/g, ''));
    cols.forEach((c) => allHeadersSet.add(c));

    const bodyLines = copyMatch[3].split(/\r?\n/).filter((l) => l.length > 0);
    const remaining = MAX_UPLOAD_ROWS_PER_FILE - totalRows;
    if (bodyLines.length > remaining) truncatedRows = true;
    const boundedLines = bodyLines.slice(0, remaining);

    const objects: Array<Record<string, unknown>> = [];

    for (const line of boundedLines) {
      const cells = line.split('\t').map(unescapePgCopyField);
      const obj: Record<string, unknown> = {};
      for (let c = 0; c < cols.length; c++) {
        obj[cols[c]] = cells[c] ?? '';
      }
      objects.push(obj);
    }

    totalRows += objects.length;
    const {
      records,
      directoryEntries,
      matchedNoteColumns,
      rowsWithDatesCount,
      extractedDatesCount,
    } = extractRecordsFromObjectRows(fileName, 'sql', objects, cols, tableName);

    allRecords.push(...records);
    allDirectory.push(...directoryEntries);
    matchedNoteColumns.forEach((c) => allMatchedNoteColsSet.add(c));
    totalRowsWithDates += rowsWithDatesCount;
    totalExtractedDates += extractedDatesCount;
  }

  const insertHeaderRegex =
    /INSERT\s+(?:IGNORE\s+)?INTO\s+(?:[`"']?[\w]+[`"']?\.)?[`"']?([\w]+)[`"']?\s*(?:\(([^)]+)\))?\s*VALUES\s*/gi;

  let headerMatch: RegExpExecArray | null;
  while ((headerMatch = insertHeaderRegex.exec(cleaned)) !== null) {
    if (totalRows >= MAX_UPLOAD_ROWS_PER_FILE) {
      truncatedRows = true;
      break;
    }

    const tableName = headerMatch[1];
    const colListRaw = headerMatch[2];
    const valuesStart = headerMatch.index + headerMatch[0].length;
    const remaining = MAX_UPLOAD_ROWS_PER_FILE - totalRows;

    const { tuples, truncated, endIndex } = parseSqlValuesTuplesBounded(
      cleaned.slice(valuesStart),
      remaining
    );
    insertHeaderRegex.lastIndex = valuesStart + Math.max(1, endIndex);
    if (truncated) truncatedRows = true;
    if (tuples.length === 0) continue;

    const cols = colListRaw
      ? colListRaw.split(',').map((c) => c.replace(/[`"'\s]/g, ''))
      : null;

    if (cols) {
      cols.forEach((c) => allHeadersSet.add(c));
    }

    const objects: Array<Record<string, unknown>> = [];
    for (const tuple of tuples) {
      const obj: Record<string, unknown> = {};
      if (cols && cols.length > 0) {
        for (let c = 0; c < cols.length; c++) {
          obj[cols[c]] = tuple[c] ?? '';
        }
      } else {
        let foundPhone = '';
        let foundId = '';
        let foundName = '';
        const textChunks: string[] = [];

        tuple.forEach((cell, idx) => {
          const val = cell.trim();
          if (!val) return;
          if (!foundId && idx === 0 && (isUuidString(val) || /^\d+$/.test(val))) {
            foundId = val;
            return;
          }
          if (!foundPhone && /^(?:\+?962|00962|0)?7\d{8}$/.test(val.replace(/[\s\-()]/g, ''))) {
            foundPhone = val;
            return;
          }
          if (findDateMatches(normalizeDigits(val.slice(0, 400))).length > 0 || val.length > 35) {
            textChunks.push(val);
          } else if (!foundName && /^[\p{L}\s.'-]{2,80}$/u.test(val)) {
            foundName = val;
          } else if (val.length > 3) {
            textChunks.push(val);
          }
        });

        if (foundId) obj.id = foundId;
        if (foundName) obj.name = foundName;
        if (foundPhone) obj.phone = foundPhone;
        if (textChunks.length > 0) obj.notes = textChunks.join('\n');
      }
      objects.push(obj);
    }

    totalRows += objects.length;
    const effectiveHeaders = cols || ['id', 'name', 'phone', 'notes'];
    const {
      records,
      directoryEntries,
      matchedNoteColumns,
      rowsWithDatesCount,
      extractedDatesCount,
    } = extractRecordsFromObjectRows(fileName, 'sql', objects, effectiveHeaders, tableName);

    allRecords.push(...records);
    allDirectory.push(...directoryEntries);
    matchedNoteColumns.forEach((c) => allMatchedNoteColsSet.add(c));
    totalRowsWithDates += rowsWithDatesCount;
    totalExtractedDates += extractedDatesCount;
  }

  return {
    fileName,
    fileType: 'sql',
    totalRowsScanned: totalRows,
    detectedHeaders: Array.from(allHeadersSet),
    matchedNoteColumns: Array.from(allMatchedNoteColsSet),
    rowsWithNotesCount: allRecords.length,
    rowsWithDatesCount: totalRowsWithDates,
    extractedDatesCount: totalExtractedDates,
    truncatedRows,
    records: allRecords,
    directoryEntries: allDirectory,
  };
}

function extractPhoneFromLine(line: string): { phone: string; remainder: string } | null {
  const normalized = normalizeDigits(line);
  const phoneRegex = /(?:\+?962|00962|0)?7[\s-]?\d{4}[\s-]?\d{4}|(?:\+?962|00962|0)7\d{8}/;
  const m = normalized.match(phoneRegex);
  if (!m) return null;
  const phone = m[0].replace(/[\s-]/g, '');
  const remainder = normalized
    .replace(m[0], ' ')
    .replace(/[|،,\-–—()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { phone, remainder };
}

export function parseTxtNotesFile(fileName: string, content: string): ParsedUploadedFileResult {
  const cleaned = content.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return {
      fileName,
      fileType: 'txt',
      totalRowsScanned: 0,
      detectedHeaders: [],
      matchedNoteColumns: [],
      rowsWithNotesCount: 0,
      rowsWithDatesCount: 0,
      extractedDatesCount: 0,
      records: [],
      directoryEntries: [],
    };
  }

  const lines = cleaned.split(/\r?\n/);

  const pipeOrTabLines = lines.filter((l) => l.includes('|') || l.includes('\t'));
  if (pipeOrTabLines.length >= 2 && pipeOrTabLines.length >= lines.filter((l) => l.trim()).length * 0.6) {
    const records: ParsedUploadedFileRecord[] = [];
    let rowsWithDatesCount = 0;
    let extractedDatesCount = 0;
    let truncatedRows = false;

    for (let idx = 0; idx < lines.length; idx++) {
      if (records.length >= MAX_UPLOAD_ROWS_PER_FILE) {
        truncatedRows = true;
        break;
      }
      const line = lines[idx].trim();
      if (!line) continue;
      const sep = line.includes('\t') ? '\t' : '|';
      const parts = line.split(sep).map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) continue;

      let nameHint = '';
      let phoneHint = '';
      const noteParts: string[] = [];

      for (const part of parts) {
        const normPart = normalizeDigits(part).replace(/[\s-]/g, '');
        if (!phoneHint && /^(?:\+?962|00962|0)?7\d{8}$/.test(normPart)) {
          phoneHint = normPart;
        } else if (!nameHint && findDateMatches(normalizeDigits(part.slice(0, 100))).length === 0 && part.length <= 60) {
          nameHint = part;
        } else {
          noteParts.push(part);
        }
      }

      const rawNoteText = noteParts.join(' ').trim();
      if (!rawNoteText) continue;
      const noteText = rawNoteText.slice(0, MAX_NOTE_TEXT_LENGTH);

      const visitsCount = parseHistoricalVisitsFromNote(noteText).length;
      if (visitsCount > 0) {
        rowsWithDatesCount += 1;
        extractedDatesCount += visitsCount;
      }

      records.push({
        fileName,
        fileType: 'txt',
        recordIndex: idx,
        patientNameHint: nameHint || undefined,
        patientPhoneHint: phoneHint || undefined,
        noteText,
        sourceColumn: 'line',
      });
    }

    if (records.length > 0) {
      return {
        fileName,
        fileType: 'txt',
        totalRowsScanned: records.length,
        detectedHeaders: ['line'],
        matchedNoteColumns: ['line'],
        rowsWithNotesCount: records.length,
        rowsWithDatesCount,
        extractedDatesCount,
        truncatedRows,
        records,
        directoryEntries: [],
      };
    }
  }

  // Linear block splitting (avoids catastrophic regex backtracking on long blank sections)
  const blocks: string[][] = [];
  let currentBlock: string[] = [];
  let truncatedRows = false;

  for (const rawLine of lines) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine || /^[-=]{3,}$/.test(trimmedLine)) {
      if (currentBlock.length > 0) {
        if (blocks.length >= MAX_UPLOAD_ROWS_PER_FILE) {
          truncatedRows = true;
          currentBlock = [];
          break;
        }
        blocks.push(currentBlock);
        currentBlock = [];
      }
      continue;
    }
    currentBlock.push(trimmedLine);
  }
  if (currentBlock.length > 0) {
    if (blocks.length >= MAX_UPLOAD_ROWS_PER_FILE) {
      truncatedRows = true;
    } else {
      blocks.push(currentBlock);
    }
  }

  const records: ParsedUploadedFileRecord[] = [];
  let rowsWithDatesCount = 0;
  let extractedDatesCount = 0;

  blocks.forEach((blockLines, blockIdx) => {
    let nameHint = '';
    let phoneHint = '';
    const noteLines: string[] = [];
    let inNotesSection = false;

    for (let li = 0; li < blockLines.length; li++) {
      const line = blockLines[li];
      const kvMatch = line.match(/^([^:：]{2,30})\s*[:：]\s*(.*)$/);
      if (kvMatch) {
        const role = classifyHeaderColumn(kvMatch[1]);
        const val = kvMatch[2].trim();
        if (role === 'name' && val) {
          nameHint = val;
          continue;
        }
        if (role === 'phone' && val) {
          phoneHint = val;
          continue;
        }
        if (role === 'note') {
          inNotesSection = true;
          if (val) noteLines.push(val);
          continue;
        }
      }

      if (!inNotesSection && li === 0 && findDateMatches(normalizeDigits(line.slice(0, 120))).length === 0) {
        const phoneInfo = extractPhoneFromLine(line);
        if (phoneInfo) {
          phoneHint = phoneInfo.phone;
          if (phoneInfo.remainder) nameHint = phoneInfo.remainder;
          continue;
        }
        if (line.length <= 70) {
          nameHint = line;
          continue;
        }
      }

      if (!inNotesSection && !phoneHint && li <= 2 && findDateMatches(normalizeDigits(line.slice(0, 120))).length === 0) {
        const phoneInfo = extractPhoneFromLine(line);
        if (phoneInfo && !phoneInfo.remainder) {
          phoneHint = phoneInfo.phone;
          continue;
        }
      }

      noteLines.push(line);
    }

    const rawNoteText = noteLines.join('\n').trim();
    if (!rawNoteText) return;
    const noteText = rawNoteText.slice(0, MAX_NOTE_TEXT_LENGTH);

    if (!nameHint && !phoneHint && blocks.length === 1) {
      const baseName = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      if (baseName) {
        nameHint = baseName;
      }
    }

    const visitsCount = parseHistoricalVisitsFromNote(noteText).length;
    if (visitsCount > 0) {
      rowsWithDatesCount += 1;
      extractedDatesCount += visitsCount;
    }

    records.push({
      fileName,
      fileType: 'txt',
      recordIndex: blockIdx,
      patientNameHint: nameHint || undefined,
      patientPhoneHint: phoneHint || undefined,
      noteText,
      sourceColumn: 'text_block',
    });
  });

  return {
    fileName,
    fileType: 'txt',
    totalRowsScanned: blocks.length,
    detectedHeaders: ['text_block'],
    matchedNoteColumns: ['text_block'],
    rowsWithNotesCount: records.length,
    rowsWithDatesCount,
    extractedDatesCount,
    truncatedRows,
    records,
    directoryEntries: [],
  };
}

export function getSupportedUploadFileType(fileName: string): SupportedUploadFileType | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.txt')) return 'txt';
  if (lower.endsWith('.sql')) return 'sql';
  return null;
}

export function parseUploadedDatabaseFile(
  fileName: string,
  content: string
): ParsedUploadedFileResult {
  const fileType = getSupportedUploadFileType(fileName);
  if (!fileType) {
    throw new Error(`صيغة الملف "${fileName}" غير مدعومة. الصيغ المسموحة: CSV, JSON, TXT, SQL.`);
  }

  switch (fileType) {
    case 'csv':
      return parseCsvNotesFile(fileName, content);
    case 'json':
      return parseJsonNotesFile(fileName, content);
    case 'sql':
      return parseSqlNotesFile(fileName, content);
    case 'txt':
      return parseTxtNotesFile(fileName, content);
  }
}
