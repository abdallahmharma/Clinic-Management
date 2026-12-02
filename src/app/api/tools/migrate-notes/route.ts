import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { Database } from '@/lib/database.types';
import { getSupabasePublicConfig } from '@/lib/supabase/config';
import { getAuthenticatedServerUser } from '@/lib/supabase/server';
import {
  CLINIC_APPOINTMENT_TYPES,
  MAX_DRY_RUN_ROWS,
  MAX_NOTE_TEXT_LENGTH,
  MAX_PREVIEW_DESC_CHARS,
  MAX_PREVIEW_NOTE_CHARS,
  computeNameSimilarityScore,
  getSupportedUploadFileType,
  getTodayIsoDate,
  inferClinicVisitType,
  isActualNoteColumnName,
  isUuidString,
  normalizeArabicNameForMatch,
  normalizeComparisonText,
  normalizePhoneKeysForMatch,
  parseHistoricalVisitsFromNote,
  parseUploadedDatabaseFile,
  truncatePreviewText,
  type CommitResponse,
  type DetectedSourceInfo,
  type DryRunResponse,
  type ExtractedVisitCandidate,
  type ParsedUploadedFileResult,
  type ParsedUploadedPatientDirectoryEntry,
  type UploadedFileDiagnostic,
} from '@/app/tools/migrate-notes/_lib/note-parser';

const BATCH_SIZE = 1000;
const MAX_DB_RECORDS = 50000;
const INSERT_CHUNK_SIZE = 100;
const MAX_UPLOAD_FILES = 20;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_UPLOAD_BYTES = 40 * 1024 * 1024;

const PATIENT_DB_PHONE_FIELDS = [
  'phone',
  'mobile',
  'mobile2',
  'mobile_2',
  'mobile1',
  'mobile_1',
  'mobile_normalized',
  'phone_normalized',
  'phone2',
  'phone_2',
  'whatsapp',
] as const;

const KNOWN_PATIENT_NON_NOTE_COLUMNS = new Set([
  'id',
  'name',
  'age',
  'nw_age',
  'phone',
  'phone2',
  'phone_2',
  'phone_normalized',
  'mobile',
  'mobile1',
  'mobile_1',
  'mobile2',
  'mobile_2',
  'mobile_normalized',
  'whatsapp',
  'image_urls',
  'image_url',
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
  'dr_id',
  'doctor_id',
  'registerer',
  'registerer_id',
  'registered_by',
  'clinic_id',
  'branch_id',
  'patient_type',
  'reg_date',
  'registration_date',
  'insurance',
  'insurance_id',
  'insurance_no',
  'insurance_number',
  'insurance_company',
  'insurance_name',
  'insurance_type',
  'insurance_status',
  'insurance_date',
  'birth_date',
  'date_of_birth',
  'dob',
  'email',
  'gender',
  'marital_status',
  'nationality',
  'occupation',
  'address',
  'time_date',
  'check_in_time',
  'end_time_date',
  'app_duration',
]);

const PREFERRED_NOTE_COLUMN_ORDER = [
  'notes',
  'medical_notes',
  'patient_notes',
  'clinical_notes',
  'note',
  'remarks',
  'comments',
  'description',
  'details',
];

const OPTIONAL_NOTE_TABLES = ['patient_notes', 'notes', 'medical_notes'] as const;

function isSameOriginRequest(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host');
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function isMissingRelationOrPermissionError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code || '';
  const msg = (error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '42501' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table')
  );
}

function decodeUploadedBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) return '';

  // UTF-16 LE BOM (FF FE)
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }

  // UTF-16 BE BOM (FE FF)
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    } catch {
      const payload = bytes.subarray(2);
      const swapped = new Uint8Array(payload.length);
      for (let i = 0; i + 1 < payload.length; i += 2) {
        swapped[i] = payload[i + 1];
        swapped[i + 1] = payload[i];
      }
      return new TextDecoder('utf-16le').decode(swapped);
    }
  }

  // UTF-8 BOM (EF BB BF)
  const utf8Slice =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;

  // Heuristic for BOM-less UTF-16LE (common in some Windows/Excel exports)
  const sampleLen = Math.min(utf8Slice.length, 200);
  if (sampleLen >= 8) {
    let oddNulls = 0;
    let pairs = 0;
    for (let i = 0; i + 1 < sampleLen; i += 2) {
      pairs += 1;
      if (utf8Slice[i + 1] === 0 && utf8Slice[i] !== 0) {
        oddNulls += 1;
      }
    }
    if (pairs > 0 && oddNulls / pairs >= 0.4) {
      return new TextDecoder('utf-16le').decode(utf8Slice);
    }
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(utf8Slice);
  } catch {
    try {
      return new TextDecoder('windows-1256').decode(utf8Slice);
    } catch {
      return new TextDecoder('utf-8').decode(utf8Slice);
    }
  }
}

interface PatientBasicRecord {
  id: string;
  name: string;
  phone: string;
  phones: string[];
  noteFields?: Record<string, string>;
}

interface ExistingAppointmentRef {
  id: string;
  patientId: string;
  date: string;
  type: string;
  notes: string;
}

async function fetchAllPatients(
  supabase: NonNullable<Awaited<ReturnType<typeof getAuthenticatedServerUser>>['supabase']>,
  includeNotes: boolean
): Promise<{
  patients: PatientBasicRecord[];
  noteColumns: string[];
  truncated: boolean;
}> {
  const collected: PatientBasicRecord[] = [];
  const discoveredNoteCols = new Set<string>();
  let batchIndex = 0;
  let truncated = false;

  while (collected.length < MAX_DB_RECORDS) {
    const from = batchIndex * BATCH_SIZE;
    const to = from + BATCH_SIZE - 1;

    const query = supabase
      .from('patients')
      .select('*')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);

    const { data, error } = await query;

    if (error) {
      throw new Error(`تعذر قراءة جدول المرضى: ${error.message}`);
    }

    const rows = (data || []) as unknown as Array<Record<string, unknown>>;
    for (const row of rows) {
      if (collected.length >= MAX_DB_RECORDS) {
        truncated = true;
        break;
      }
      const id = typeof row.id === 'string' ? row.id : '';
      if (!id) continue;

      const phones: string[] = [];
      for (const phoneField of PATIENT_DB_PHONE_FIELDS) {
        const val = row[phoneField];
        if (typeof val === 'string' && val.trim()) {
          const clean = val.trim();
          if (!phones.includes(clean)) {
            phones.push(clean);
          }
        }
      }

      let noteFields: Record<string, string> | undefined;
      if (includeNotes) {
        for (const [key, value] of Object.entries(row)) {
          if (KNOWN_PATIENT_NON_NOTE_COLUMNS.has(key) || !isActualNoteColumnName(key)) continue;
          if (typeof value === 'string') {
            const trimmed = value.trim();
            if (trimmed.length > 0) {
              discoveredNoteCols.add(key);
              if (!noteFields) noteFields = {};
              noteFields[key] =
                trimmed.length > MAX_NOTE_TEXT_LENGTH
                  ? trimmed.slice(0, MAX_NOTE_TEXT_LENGTH)
                  : trimmed;
            } else if (PREFERRED_NOTE_COLUMN_ORDER.includes(key)) {
              discoveredNoteCols.add(key);
            }
          } else if (PREFERRED_NOTE_COLUMN_ORDER.includes(key) && value !== undefined) {
            discoveredNoteCols.add(key);
          }
        }
      }

      collected.push({
        id,
        name: typeof row.name === 'string' && row.name.trim() ? row.name.trim() : 'مريض بدون اسم',
        phone: phones[0] || '',
        phones,
        noteFields,
      });
    }

    if (rows.length < BATCH_SIZE || truncated) break;
    batchIndex += 1;
  }

  const noteColumns = Array.from(discoveredNoteCols).sort((a, b) => {
    const idxA = PREFERRED_NOTE_COLUMN_ORDER.indexOf(a);
    const idxB = PREFERRED_NOTE_COLUMN_ORDER.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });

  return { patients: collected, noteColumns, truncated };
}

async function fetchAllAppointments(
  supabase: NonNullable<Awaited<ReturnType<typeof getAuthenticatedServerUser>>['supabase']>,
  includeNotes: boolean
): Promise<{ appointments: ExistingAppointmentRef[]; truncated: boolean }> {
  const collected: ExistingAppointmentRef[] = [];
  let batchIndex = 0;
  let truncated = false;

  while (collected.length < MAX_DB_RECORDS) {
    const from = batchIndex * BATCH_SIZE;
    const to = from + BATCH_SIZE - 1;

    const { data, error } = await supabase
      .from('appointments')
      .select(includeNotes ? 'id, patient_id, date, type, notes' : 'id, patient_id, date, type')
      .order('date', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);

    if (error) {
      throw new Error(`تعذر قراءة جدول المواعيد: ${error.message}`);
    }

    const rows = (data || []) as unknown as Array<Record<string, unknown>>;
    for (const row of rows) {
      if (collected.length >= MAX_DB_RECORDS) {
        truncated = true;
        break;
      }
      const rawNotes = includeNotes && typeof row.notes === 'string' ? row.notes.trim() : '';
      collected.push({
        id: String(row.id || ''),
        patientId: String(row.patient_id || ''),
        date: String(row.date || ''),
        type: String(row.type || ''),
        notes:
          rawNotes.length > MAX_NOTE_TEXT_LENGTH
            ? rawNotes.slice(0, MAX_NOTE_TEXT_LENGTH)
            : rawNotes,
      });
    }

    if (rows.length < BATCH_SIZE || truncated) break;
    batchIndex += 1;
  }

  return { appointments: collected, truncated };
}

async function fetchOptionalNoteTableRows(
  supabase: NonNullable<Awaited<ReturnType<typeof getAuthenticatedServerUser>>['supabase']>,
  tableName: string
): Promise<Array<Record<string, unknown>> | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dynamicClient = supabase as any;

  const { error: probeError } = await dynamicClient.from(tableName).select('*').limit(1);
  if (probeError) {
    if (isMissingRelationOrPermissionError(probeError)) {
      return null;
    }
    return null;
  }

  const collected: Array<Record<string, unknown>> = [];
  let batchIndex = 0;

  while (collected.length < MAX_DB_RECORDS) {
    const from = batchIndex * BATCH_SIZE;
    const to = from + BATCH_SIZE - 1;

    const { data, error } = await dynamicClient.from(tableName).select('*').range(from, to);
    if (error || !Array.isArray(data)) {
      break;
    }
    const remaining = MAX_DB_RECORDS - collected.length;
    collected.push(...(data as Array<Record<string, unknown>>).slice(0, remaining));
    if (data.length < BATCH_SIZE || collected.length >= MAX_DB_RECORDS) break;
    batchIndex += 1;
  }

  return collected;
}

function extractTextFieldFromOptionalRow(row: Record<string, unknown>): { column: string; text: string } | null {
  const candidates = ['notes', 'note', 'content', 'text', 'body', 'description', 'medical_notes'];
  for (const col of candidates) {
    const val = row[col];
    if (typeof val === 'string' && val.trim().length > 0) {
      return { column: col, text: val.trim() };
    }
  }
  return null;
}

interface ExternalDirectoryIndex {
  byExternalId: Map<string, ParsedUploadedPatientDirectoryEntry>;
  byPhoneKey: Map<string, ParsedUploadedPatientDirectoryEntry[]>;
  byNameKey: Map<string, ParsedUploadedPatientDirectoryEntry[]>;
}

function buildExternalDirectoryIndex(
  uploadedFiles: ParsedUploadedFileResult[]
): ExternalDirectoryIndex {
  const byExternalId = new Map<string, ParsedUploadedPatientDirectoryEntry>();
  const byPhoneKey = new Map<string, ParsedUploadedPatientDirectoryEntry[]>();
  const byNameKey = new Map<string, ParsedUploadedPatientDirectoryEntry[]>();

  for (const fileResult of uploadedFiles) {
    for (const rawEntry of fileResult.directoryEntries) {
      const phones = Array.from(
        new Set([...(rawEntry.phones || []), ...(rawEntry.phone ? [rawEntry.phone] : [])].filter(Boolean))
      );
      const extId = rawEntry.externalId.trim();

      let mergedEntry: ParsedUploadedPatientDirectoryEntry = {
        externalId: extId,
        name: rawEntry.name?.trim() || undefined,
        phone: rawEntry.phone?.trim() || phones[0] || undefined,
        phones,
      };

      if (extId) {
        const existing = byExternalId.get(extId);
        if (existing) {
          const mergedPhones = Array.from(new Set([...(existing.phones || []), ...phones]));
          mergedEntry = {
            externalId: extId,
            name: existing.name || mergedEntry.name,
            phone: existing.phone || mergedEntry.phone || mergedPhones[0],
            phones: mergedPhones,
          };
        }
        byExternalId.set(extId, mergedEntry);
      }

      for (const p of mergedEntry.phones || []) {
        for (const pk of normalizePhoneKeysForMatch(p)) {
          const list = byPhoneKey.get(pk) || [];
          if (!list.includes(mergedEntry)) list.push(mergedEntry);
          byPhoneKey.set(pk, list);
        }
      }

      if (mergedEntry.name) {
        const nk = normalizeArabicNameForMatch(mergedEntry.name);
        if (nk) {
          const list = byNameKey.get(nk) || [];
          list.push(mergedEntry);
          byNameKey.set(nk, list);
        }
      }
    }
  }

  return { byExternalId, byPhoneKey, byNameKey };
}

function resolveDirectoryEntryForRecord(
  params: {
    externalPatientId?: string;
    nameHint?: string;
    phonesHint?: string[];
  },
  dirIndex: ExternalDirectoryIndex
): ParsedUploadedPatientDirectoryEntry | undefined {
  const extId = params.externalPatientId?.trim();
  if (extId) {
    const byId = dirIndex.byExternalId.get(extId);
    if (byId) return byId;
  }

  for (const ph of params.phonesHint || []) {
    for (const pk of normalizePhoneKeysForMatch(ph)) {
      const candidates = dirIndex.byPhoneKey.get(pk) || [];
      if (candidates.length === 1) return candidates[0];
      if (candidates.length > 1 && params.nameHint) {
        const best = candidates.find(
          (c) => c.name && computeNameSimilarityScore(c.name, params.nameHint!) >= 0.8
        );
        if (best) return best;
      }
    }
  }

  if (params.nameHint) {
    const nk = normalizeArabicNameForMatch(params.nameHint);
    if (nk) {
      const byName = dirIndex.byNameKey.get(nk) || [];
      if (byName.length === 1) return byName[0];
    }
  }

  return undefined;
}

function buildPatientMatchingIndexes(patients: PatientBasicRecord[]) {
  const byId = new Map<string, PatientBasicRecord>();
  const byPhoneKey = new Map<string, PatientBasicRecord[]>();
  const byNameKey = new Map<string, PatientBasicRecord[]>();

  for (const patient of patients) {
    byId.set(patient.id.toLowerCase(), patient);

    for (const p of patient.phones) {
      for (const phoneKey of normalizePhoneKeysForMatch(p)) {
        const list = byPhoneKey.get(phoneKey) || [];
        if (!list.some((item) => item.id === patient.id)) {
          list.push(patient);
        }
        byPhoneKey.set(phoneKey, list);
      }
    }

    const nameKey = normalizeArabicNameForMatch(patient.name);
    if (nameKey) {
      const list = byNameKey.get(nameKey) || [];
      list.push(patient);
      byNameKey.set(nameKey, list);
    }
  }

  const resolveMatch = (params: {
    externalPatientId?: string;
    nameHint?: string;
    phoneHint?: string;
    phonesHint?: string[];
    dirIndex: ExternalDirectoryIndex;
  }): {
    patient: PatientBasicRecord | null;
    matchedVia: string;
    matchMethodLabel: string;
    resolvedPhoneDisplay: string;
    resolvedNameDisplay: string;
    unmatchedReason?: string;
  } => {
    const extId = params.externalPatientId?.trim();
    const recordPhones = Array.from(
      new Set([...(params.phonesHint || []), ...(params.phoneHint ? [params.phoneHint] : [])].filter(Boolean))
    );

    const dirEntry = resolveDirectoryEntryForRecord(
      {
        externalPatientId: extId,
        nameHint: params.nameHint,
        phonesHint: recordPhones,
      },
      params.dirIndex
    );

    const effectivePhones = Array.from(
      new Set([
        ...recordPhones,
        ...(dirEntry?.phones || []),
        ...(dirEntry?.phone ? [dirEntry.phone] : []),
      ].filter(Boolean))
    );
    const effectivePhone = effectivePhones[0] || '';
    const effectiveName = params.nameHint?.trim() || dirEntry?.name?.trim() || '';
    const normEffectiveName = effectiveName ? normalizeArabicNameForMatch(effectiveName) : '';

    let ambiguousPhoneCandidates: PatientBasicRecord[] = [];
    let ambiguousNameCount = 0;

    // Step A: Unified phone match FIRST across all phone fields (mobile, mobile2, phone, mobile_normalized)
    if (effectivePhones.length > 0) {
      const phoneCandidates: PatientBasicRecord[] = [];
      const seenIds = new Set<string>();
      for (const ph of effectivePhones) {
        for (const pk of normalizePhoneKeysForMatch(ph)) {
          for (const candidate of byPhoneKey.get(pk) || []) {
            if (!seenIds.has(candidate.id)) {
              seenIds.add(candidate.id);
              phoneCandidates.push(candidate);
            }
          }
        }
      }

      if (phoneCandidates.length === 1) {
        return {
          patient: phoneCandidates[0],
          matchedVia: 'رقم الهاتف الموحد',
          matchMethodLabel: 'مطابق بالهاتف',
          resolvedPhoneDisplay: phoneCandidates[0].phone || effectivePhone,
          resolvedNameDisplay: phoneCandidates[0].name,
        };
      }

      if (phoneCandidates.length > 1) {
        ambiguousPhoneCandidates = phoneCandidates;
        if (normEffectiveName) {
          const scored = phoneCandidates
            .map((candidate) => ({
              candidate,
              score: computeNameSimilarityScore(effectiveName, candidate.name),
            }))
            .sort((a, b) => b.score - a.score);

          const top = scored[0];
          const second = scored[1];
          if (top && top.score >= 0.5 && (!second || top.score > second.score)) {
            return {
              patient: top.candidate,
              matchedVia: 'رقم الهاتف وتشابه الاسم',
              matchMethodLabel: 'مطابق بالهاتف والاسم',
              resolvedPhoneDisplay: top.candidate.phone || effectivePhone,
              resolvedNameDisplay: top.candidate.name,
            };
          }
        }
      }
    }

    // If phone matched multiple DB patients and name could not disambiguate, warn for manual review
    if (ambiguousPhoneCandidates.length > 1) {
      const candidateNames = ambiguousPhoneCandidates
        .slice(0, 3)
        .map((c) => c.name)
        .join(' / ');
      return {
        patient: null,
        matchedVia: '',
        matchMethodLabel: 'مريض غير مطابق',
        resolvedPhoneDisplay: effectivePhone,
        resolvedNameDisplay: effectiveName,
        unmatchedReason: `تنبيه للمراجعة: يوجد ${ambiguousPhoneCandidates.length} مرضى في قاعدة البيانات بنفس رقم الهاتف (${effectivePhone}): ${candidateNames}`,
      };
    }

    // Step B: Fallback to direct UUID or unified Arabic name when phone was unavailable or didn't match
    if (extId && isUuidString(extId)) {
      const direct = byId.get(extId.toLowerCase());
      if (direct) {
        return {
          patient: direct,
          matchedVia: 'المعرف المباشر UUID',
          matchMethodLabel: 'مطابق بالمعرف',
          resolvedPhoneDisplay: direct.phone || effectivePhone,
          resolvedNameDisplay: direct.name,
        };
      }
    }

    if (normEffectiveName) {
      const nameCandidates = byNameKey.get(normEffectiveName) || [];
      if (nameCandidates.length === 1) {
        return {
          patient: nameCandidates[0],
          matchedVia: 'الاسم الموحّد',
          matchMethodLabel: 'مطابق بالاسم',
          resolvedPhoneDisplay: nameCandidates[0].phone || effectivePhone,
          resolvedNameDisplay: nameCandidates[0].name,
        };
      }
      if (nameCandidates.length > 1) {
        ambiguousNameCount = nameCandidates.length;
        if (effectivePhones.length > 0) {
          const targetPhoneKeys = new Set(effectivePhones.flatMap(normalizePhoneKeysForMatch));
          const narrowed = nameCandidates.find((p) =>
            p.phones.some((ph) =>
              normalizePhoneKeysForMatch(ph).some((k) => targetPhoneKeys.has(k))
            )
          );
          if (narrowed) {
            return {
              patient: narrowed,
              matchedVia: 'الاسم والهاتف',
              matchMethodLabel: 'مطابق بالهاتف والاسم',
              resolvedPhoneDisplay: narrowed.phone || effectivePhone,
              resolvedNameDisplay: narrowed.name,
            };
          }
        }
      }
    }

    if (ambiguousNameCount > 1) {
      return {
        patient: null,
        matchedVia: '',
        matchMethodLabel: 'مريض غير مطابق',
        resolvedPhoneDisplay: effectivePhone,
        resolvedNameDisplay: effectiveName,
        unmatchedReason: `يوجد ${ambiguousNameCount} مرضى بنفس الاسم (${effectiveName}) ولا يتوفر رقم هاتف مطابق للتمييز`,
      };
    }

    if (!effectiveName && effectivePhones.length === 0 && !extId) {
      return {
        patient: null,
        matchedVia: '',
        matchMethodLabel: 'مريض غير مطابق',
        resolvedPhoneDisplay: '',
        resolvedNameDisplay: '',
        unmatchedReason: 'الصف في الملف لا يحتوي على اسم أو هاتف أو معرف مريض للمطابقة',
      };
    }

    return {
      patient: null,
      matchedVia: '',
      matchMethodLabel: 'مريض غير مطابق',
      resolvedPhoneDisplay: effectivePhone,
      resolvedNameDisplay: effectiveName,
      unmatchedReason:
        'تعذر مطابقة المريض مع قاعدة البيانات (تحقق من رقم الهاتف أو الاسم أو المعرف)',
    };
  };

  return { byId, resolveMatch };
}

async function runDryRunAnalysis(params: {
  supabase: NonNullable<Awaited<ReturnType<typeof getAuthenticatedServerUser>>['supabase']>;
  includeDb: boolean;
  uploadedFiles: ParsedUploadedFileResult[];
}): Promise<DryRunResponse> {
  const { supabase, includeDb, uploadedFiles } = params;

  const [patientsResult, appointmentsResult] = await Promise.all([
    fetchAllPatients(supabase, includeDb),
    fetchAllAppointments(supabase, includeDb),
  ]);

  const { patients, noteColumns: patientNoteCols, truncated: patientsTruncated } = patientsResult;
  const { appointments, truncated: appointmentsTruncated } = appointmentsResult;
  const dbTruncated = patientsTruncated || appointmentsTruncated;

  const { byId: patientMap, resolveMatch } = buildPatientMatchingIndexes(patients);

  const existingByPatientDate = new Map<string, Array<{ id: string; type: string }>>();
  for (const appt of appointments) {
    const key = `${appt.patientId}|${appt.date}`;
    const list = existingByPatientDate.get(key) || [];
    list.push({ id: appt.id, type: appt.type });
    existingByPatientDate.set(key, list);
  }

  const todayIso = getTodayIsoDate();
  const detectedSources: DetectedSourceInfo[] = [];
  const uploadedFileDiagnostics: UploadedFileDiagnostic[] = [];
  const extractedRows: ExtractedVisitCandidate[] = [];
  const seenNewKeys = new Set<string>();
  let recordsWithNotesCount = 0;

  const registerCandidate = (candidateParams: {
    rowId: string;
    patientId: string;
    patientName: string;
    patientPhone: string;
    sourceTable: string;
    sourceColumn: string;
    sourceRecordId: string;
    originalNote: string;
    date: string;
    time: string;
    type: string;
    status: 'confirmed' | 'completed';
    description: string;
    matchNotePrefix?: string;
    matchMethodLabel?: string;
  }) => {
    const patientDateKey = `${candidateParams.patientId}|${candidateParams.date}`;
    const existingMatches = existingByPatientDate.get(patientDateKey);
    const dedupKey = `${candidateParams.patientId}|${candidateParams.date}|${normalizeComparisonText(candidateParams.description)}`;
    const prefix = candidateParams.matchNotePrefix ? `${candidateParams.matchNotePrefix} · ` : '';
    const originalNotePreview = truncatePreviewText(
      candidateParams.originalNote,
      MAX_PREVIEW_NOTE_CHARS
    );
    const descriptionPreview = truncatePreviewText(
      candidateParams.description,
      MAX_PREVIEW_DESC_CHARS
    );

    if (existingMatches && existingMatches.length > 0) {
      const firstExisting = existingMatches[0];
      extractedRows.push({
        id: candidateParams.rowId,
        patientId: candidateParams.patientId,
        patientName: candidateParams.patientName,
        patientPhone: candidateParams.patientPhone,
        sourceTable: candidateParams.sourceTable,
        sourceColumn: candidateParams.sourceColumn,
        sourceRecordId: candidateParams.sourceRecordId,
        originalNote: originalNotePreview,
        extractedDate: candidateParams.date,
        extractedTime: candidateParams.time,
        extractedType: candidateParams.type,
        extractedStatus: candidateParams.status,
        extractedDescription: descriptionPreview,
        matchStatus: 'existing',
        matchReason: `${prefix}يوجد موعد مسجل لهذا المريض بتاريخ ${candidateParams.date} (${firstExisting.type})`,
        matchMethodLabel: candidateParams.matchMethodLabel,
        existingAppointmentId: firstExisting.id,
      });
      return;
    }

    if (seenNewKeys.has(dedupKey)) {
      extractedRows.push({
        id: candidateParams.rowId,
        patientId: candidateParams.patientId,
        patientName: candidateParams.patientName,
        patientPhone: candidateParams.patientPhone,
        sourceTable: candidateParams.sourceTable,
        sourceColumn: candidateParams.sourceColumn,
        sourceRecordId: candidateParams.sourceRecordId,
        originalNote: originalNotePreview,
        extractedDate: candidateParams.date,
        extractedTime: candidateParams.time,
        extractedType: candidateParams.type,
        extractedStatus: candidateParams.status,
        extractedDescription: descriptionPreview,
        matchStatus: 'existing',
        matchReason: `${prefix}مكرر ضمن نفس الملاحظات المفحوصة لهذا التاريخ والوصف`,
        matchMethodLabel: candidateParams.matchMethodLabel,
      });
      return;
    }

    seenNewKeys.add(dedupKey);
    extractedRows.push({
      id: candidateParams.rowId,
      patientId: candidateParams.patientId,
      patientName: candidateParams.patientName,
      patientPhone: candidateParams.patientPhone,
      sourceTable: candidateParams.sourceTable,
      sourceColumn: candidateParams.sourceColumn,
      sourceRecordId: candidateParams.sourceRecordId,
      originalNote: originalNotePreview,
      extractedDate: candidateParams.date,
      extractedTime: candidateParams.time,
      extractedType: candidateParams.type,
      extractedStatus: candidateParams.status,
      extractedDescription: descriptionPreview,
      matchStatus: 'new',
      matchReason: `${prefix}موعد جديد جاهز للتحويل والحفظ`,
      matchMethodLabel: candidateParams.matchMethodLabel,
    });
  };

  if (includeDb) {
    // 1) Scan any note columns discovered directly on public.patients
    for (const colName of patientNoteCols) {
      let colWithNotes = 0;

      for (const patient of patients) {
        const rawNote = patient.noteFields?.[colName];
        if (!rawNote) continue;
        colWithNotes += 1;
        recordsWithNotesCount += 1;

        const parsedVisits = parseHistoricalVisitsFromNote(rawNote, todayIso);
        if (parsedVisits.length === 0) {
          extractedRows.push({
            id: `general:patients:${patient.id}:${colName}`,
            patientId: patient.id,
            patientName: patient.name,
            patientPhone: patient.phone,
            sourceTable: 'patients',
            sourceColumn: colName,
            sourceRecordId: patient.id,
            originalNote: truncatePreviewText(rawNote, MAX_PREVIEW_NOTE_CHARS),
            extractedDate: null,
            extractedTime: '09:00',
            extractedType: 'استشارة',
            extractedStatus: 'completed',
            extractedDescription: truncatePreviewText(rawNote, MAX_PREVIEW_DESC_CHARS),
            matchStatus: 'general_note',
            matchReason: 'نص عام بدون تاريخ — سيُحفظ كما هو دون تعديل أو حذف',
          });
          continue;
        }

        parsedVisits.forEach((visit, visitIdx) => {
          registerCandidate({
            rowId: `patients:${patient.id}:${colName}:${visitIdx}`,
            patientId: patient.id,
            patientName: patient.name,
            patientPhone: patient.phone,
            sourceTable: 'patients',
            sourceColumn: colName,
            sourceRecordId: patient.id,
            originalNote: rawNote,
            date: visit.date,
            time: visit.time,
            type: visit.type,
            status: visit.status,
            description: visit.description,
          });
        });
      }

      // Release per-patient note strings after scanning to reduce peak heap
      for (const patient of patients) {
        if (patient.noteFields) {
          delete patient.noteFields[colName];
        }
      }

      detectedSources.push({
        sourceLabel: `جدول المرضى (patients.${colName})`,
        table: 'patients',
        column: colName,
        recordsScanned: patients.length,
        recordsWithNotes: colWithNotes,
      });
    }

    // 2) Scan optional dedicated patient notes tables if present in Supabase
    for (const optionalTable of OPTIONAL_NOTE_TABLES) {
      const optionalRows = await fetchOptionalNoteTableRows(supabase, optionalTable);
      if (!optionalRows) continue;

      let tableWithNotes = 0;
      for (let rowIndex = 0; rowIndex < optionalRows.length; rowIndex++) {
        const row = optionalRows[rowIndex];
        const patientId = typeof row.patient_id === 'string' ? row.patient_id : '';
        const textField = extractTextFieldFromOptionalRow(row);
        if (!patientId || !textField) continue;

        const patient = patientMap.get(patientId.toLowerCase());
        if (!patient) continue;

        tableWithNotes += 1;
        recordsWithNotesCount += 1;
        const recordId = typeof row.id === 'string' ? row.id : String(rowIndex);
        const parsedVisits = parseHistoricalVisitsFromNote(textField.text, todayIso);

        if (parsedVisits.length === 0) {
          extractedRows.push({
            id: `general:${optionalTable}:${recordId}`,
            patientId: patient.id,
            patientName: patient.name,
            patientPhone: patient.phone,
            sourceTable: optionalTable,
            sourceColumn: textField.column,
            sourceRecordId: recordId,
            originalNote: truncatePreviewText(textField.text, MAX_PREVIEW_NOTE_CHARS),
            extractedDate: null,
            extractedTime: '09:00',
            extractedType: 'استشارة',
            extractedStatus: 'completed',
            extractedDescription: truncatePreviewText(textField.text, MAX_PREVIEW_DESC_CHARS),
            matchStatus: 'general_note',
            matchReason: 'نص عام بدون تاريخ — سيُحفظ كما هو دون تعديل أو حذف',
          });
          continue;
        }

        parsedVisits.forEach((visit, visitIdx) => {
          registerCandidate({
            rowId: `${optionalTable}:${recordId}:${visitIdx}`,
            patientId: patient.id,
            patientName: patient.name,
            patientPhone: patient.phone,
            sourceTable: optionalTable,
            sourceColumn: textField.column,
            sourceRecordId: recordId,
            originalNote: textField.text,
            date: visit.date,
            time: visit.time,
            type: visit.type,
            status: visit.status,
            description: visit.description,
          });
        });
      }

      detectedSources.push({
        sourceLabel: `جدول الملاحظات (${optionalTable})`,
        table: optionalTable,
        column: 'notes',
        recordsScanned: optionalRows.length,
        recordsWithNotes: tableWithNotes,
      });
    }

    // 3) Scan public.appointments.notes for embedded dated visits (D/M/YYYY ...)
    let appointmentsWithNotes = 0;
    for (const appt of appointments) {
      const rawNote = appt.notes.trim();
      if (!rawNote) continue;
      appointmentsWithNotes += 1;

      const parsedVisits = parseHistoricalVisitsFromNote(rawNote, todayIso);
      if (parsedVisits.length === 0) continue;

      recordsWithNotesCount += 1;
      const patient = patientMap.get(appt.patientId.toLowerCase());
      const patientName = patient?.name || 'مريض غير معروف';
      const patientPhone = patient?.phone || '';

      parsedVisits.forEach((visit, visitIdx) => {
        registerCandidate({
          rowId: `appointments:${appt.id}:${visitIdx}`,
          patientId: appt.patientId,
          patientName,
          patientPhone,
          sourceTable: 'appointments',
          sourceColumn: 'notes',
          sourceRecordId: appt.id,
          originalNote: rawNote,
          date: visit.date,
          time: visit.time,
          type: visit.type,
          status: visit.status,
          description: visit.description,
        });
      });
    }

    detectedSources.push({
      sourceLabel: 'جدول المواعيد (appointments.notes)',
      table: 'appointments',
      column: 'notes',
      recordsScanned: appointments.length,
      recordsWithNotes: appointmentsWithNotes,
    });
  }

  // 4) Scan uploaded previous DB backup files (.csv, .json, .txt, .sql)
  if (uploadedFiles.length > 0) {
    const dirIndex = buildExternalDirectoryIndex(uploadedFiles);

    uploadedFiles.forEach((fileResult, fileIdx) => {
      let unmatchedForThisFile = 0;

      for (const record of fileResult.records) {
        recordsWithNotesCount += 1;
        const {
          patient,
          matchedVia,
          matchMethodLabel,
          resolvedPhoneDisplay,
          resolvedNameDisplay,
          unmatchedReason,
        } = resolveMatch({
          externalPatientId: record.externalPatientId,
          nameHint: record.patientNameHint,
          phoneHint: record.patientPhoneHint,
          phonesHint: record.patientPhones,
          dirIndex,
        });

        let parsedVisits = parseHistoricalVisitsFromNote(record.noteText, todayIso);
        if (parsedVisits.length === 0 && record.explicitDateHint) {
          parsedVisits = [
            {
              date: record.explicitDateHint,
              time: '09:00',
              type: inferClinicVisitType(record.noteText),
              status: record.explicitDateHint < todayIso ? 'completed' : 'confirmed',
              description: record.noteText.trim(),
            },
          ];
        }

        const fallbackDisplayName =
          resolvedNameDisplay ||
          record.patientNameHint ||
          (record.externalPatientId ? `ملف #${record.externalPatientId}` : 'غير محدد في الملف');
        const fallbackDisplayPhone = resolvedPhoneDisplay || record.patientPhoneHint || '';

        if (!patient) {
          unmatchedForThisFile += 1;
          if (parsedVisits.length === 0) {
            extractedRows.push({
              id: `unmatched-general:file:${fileIdx}:${record.recordIndex}`,
              patientId: '',
              patientName: fallbackDisplayName,
              patientPhone: fallbackDisplayPhone,
              sourceTable: fileResult.fileName,
              sourceColumn: record.sourceColumn,
              sourceRecordId: String(record.recordIndex),
              originalNote: truncatePreviewText(record.noteText, MAX_PREVIEW_NOTE_CHARS),
              extractedDate: null,
              extractedTime: '09:00',
              extractedType: 'استشارة',
              extractedStatus: 'completed',
              extractedDescription: truncatePreviewText(record.noteText, MAX_PREVIEW_DESC_CHARS),
              matchStatus: 'unmatched_patient',
              matchMethodLabel,
              matchReason: unmatchedReason || 'نص عام من الملف — تعذر مطابقة المريض في قاعدة البيانات',
            });
          } else {
            parsedVisits.forEach((visit, visitIdx) => {
              extractedRows.push({
                id: `unmatched:file:${fileIdx}:${record.recordIndex}:${visitIdx}`,
                patientId: '',
                patientName: fallbackDisplayName,
                patientPhone: fallbackDisplayPhone,
                sourceTable: fileResult.fileName,
                sourceColumn: record.sourceColumn,
                sourceRecordId: String(record.recordIndex),
                originalNote: truncatePreviewText(record.noteText, MAX_PREVIEW_NOTE_CHARS),
                extractedDate: visit.date,
                extractedTime: visit.time,
                extractedType: visit.type,
                extractedStatus: visit.status,
                extractedDescription: truncatePreviewText(visit.description, MAX_PREVIEW_DESC_CHARS),
                matchStatus: 'unmatched_patient',
                matchMethodLabel,
                matchReason:
                  unmatchedReason ||
                  'تعذر مطابقة المريض مع قاعدة البيانات (تحقق من رقم الهاتف أو الاسم أو المعرف)',
              });
            });
          }
          continue;
        }

        if (parsedVisits.length === 0) {
          extractedRows.push({
            id: `general:file:${fileIdx}:${record.recordIndex}:${patient.id}`,
            patientId: patient.id,
            patientName: patient.name,
            patientPhone: patient.phone || fallbackDisplayPhone,
            sourceTable: fileResult.fileName,
            sourceColumn: record.sourceColumn,
            sourceRecordId: String(record.recordIndex),
            originalNote: truncatePreviewText(record.noteText, MAX_PREVIEW_NOTE_CHARS),
            extractedDate: null,
            extractedTime: '09:00',
            extractedType: 'استشارة',
            extractedStatus: 'completed',
            extractedDescription: truncatePreviewText(record.noteText, MAX_PREVIEW_DESC_CHARS),
            matchStatus: 'general_note',
            matchMethodLabel,
            matchReason: `طابق المريض عبر ${matchedVia} · نص عام بدون تاريخ (محفوظ دون حذف)`,
          });
          continue;
        }

        parsedVisits.forEach((visit, visitIdx) => {
          registerCandidate({
            rowId: `file:${fileIdx}:${record.recordIndex}:${patient.id}:${visitIdx}`,
            patientId: patient.id,
            patientName: patient.name,
            patientPhone: patient.phone || fallbackDisplayPhone,
            sourceTable: fileResult.fileName,
            sourceColumn: record.sourceColumn,
            sourceRecordId: String(record.recordIndex),
            originalNote: record.noteText,
            date: visit.date,
            time: visit.time,
            type: visit.type,
            status: visit.status,
            description: visit.description,
            matchNotePrefix: `طابق عبر ${matchedVia}`,
            matchMethodLabel,
          });
        });
      }

      detectedSources.push({
        sourceLabel: `ملف مرفوع: ${fileResult.fileName}`,
        table: fileResult.fileName,
        column: fileResult.fileType.toUpperCase(),
        recordsScanned: fileResult.totalRowsScanned,
        recordsWithNotes: fileResult.records.length,
      });

      uploadedFileDiagnostics.push({
        fileName: fileResult.fileName,
        fileType: fileResult.fileType,
        totalRowsScanned: fileResult.totalRowsScanned,
        detectedHeaders: fileResult.detectedHeaders,
        matchedNoteColumns: fileResult.matchedNoteColumns,
        rowsWithNotesCount: fileResult.rowsWithNotesCount,
        rowsWithDatesCount: fileResult.rowsWithDatesCount,
        extractedDatesCount: fileResult.extractedDatesCount,
        unmatchedPatientRowsCount: unmatchedForThisFile,
        truncatedRows: fileResult.truncatedRows,
      });
    });
  }

  const statusOrder: Record<ExtractedVisitCandidate['matchStatus'], number> = {
    new: 0,
    existing: 1,
    general_note: 2,
    unmatched_patient: 3,
  };

  extractedRows.sort((a, b) => {
    const orderDiff = statusOrder[a.matchStatus] - statusOrder[b.matchStatus];
    if (orderDiff !== 0) return orderDiff;
    const dateA = a.extractedDate || '';
    const dateB = b.extractedDate || '';
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.patientName.localeCompare(b.patientName, 'ar');
  });

  let newCount = 0;
  let existingCount = 0;
  let generalNoteCount = 0;
  let unmatchedPatientCount = 0;
  for (const r of extractedRows) {
    if (r.matchStatus === 'new') newCount += 1;
    else if (r.matchStatus === 'existing') existingCount += 1;
    else if (r.matchStatus === 'general_note') generalNoteCount += 1;
    else if (r.matchStatus === 'unmatched_patient') unmatchedPatientCount += 1;
  }

  const isPreviewTruncated = extractedRows.length > MAX_DRY_RUN_ROWS;
  const returnedRows = isPreviewTruncated
    ? extractedRows.slice(0, MAX_DRY_RUN_ROWS)
    : extractedRows;

  return {
    summary: {
      scannedPatientsCount: patients.length,
      scannedAppointmentsCount: appointments.length,
      recordsWithNotesCount,
      totalRowsCount: extractedRows.length,
      returnedRowsCount: returnedRows.length,
      isPreviewTruncated,
      maxPreviewRows: MAX_DRY_RUN_ROWS,
      dbTruncated,
      newCount,
      existingCount,
      generalNoteCount,
      unmatchedPatientCount,
      uploadedFilesCount: uploadedFiles.length,
      detectedSources,
      uploadedFileDiagnostics,
      targetTable: 'public.appointments',
    },
    rows: returnedRows,
  };
}

export async function GET() {
  const config = getSupabasePublicConfig();
  if (!config) {
    return NextResponse.json(
      { error: 'إعدادات قاعدة البيانات Supabase غير مهيأة.' },
      { status: 503 }
    );
  }

  const { supabase, user } = await getAuthenticatedServerUser();
  if (!user || !supabase) {
    return NextResponse.json(
      { error: 'غير مصرح. يرجى تسجيل الدخول أولاً.' },
      { status: 401 }
    );
  }

  try {
    const payload = await runDryRunAnalysis({
      supabase,
      includeDb: true,
      uploadedFiles: [],
    });
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    console.error('[migrate-notes] Dry-run GET failed:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'تعذر فحص الملاحظات من قاعدة البيانات.',
      },
      { status: 500 }
    );
  }
}

const commitItemSchema = z.object({
  rowId: z.string().trim().min(1).max(300),
  patientId: z.string().uuid('معرف المريض غير صالح'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'صيغة التاريخ يجب أن تكون YYYY-MM-DD'),
  time: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/, 'صيغة الوقت غير صالحة'),
  type: z.string().trim().min(1, 'نوع الجلسة مطلوب').max(100),
  status: z.enum(['confirmed', 'completed']),
  notes: z.string().trim().min(1, 'وصف الجلسة مطلوب').max(2000),
});

const commitBodySchema = z.object({
  items: z.array(commitItemSchema).min(1, 'اختر موعداً واحداً على الأقل للحفظ').max(5000),
});

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Forbidden origin.' }, { status: 403 });
  }

  const config = getSupabasePublicConfig();
  if (!config) {
    return NextResponse.json(
      { error: 'إعدادات قاعدة البيانات Supabase غير مهيأة.' },
      { status: 503 }
    );
  }

  const { supabase, user } = await getAuthenticatedServerUser();
  if (!user || !supabase) {
    return NextResponse.json(
      { error: 'غير مصرح. يرجى تسجيل الدخول أولاً.' },
      { status: 401 }
    );
  }

  const contentType = (request.headers.get('content-type') || '').toLowerCase();

  // Branch A: Multipart FormData => Dry-run scan with uploaded previous database files (.csv, .json, .txt, .sql)
  if (contentType.includes('multipart/form-data')) {
    try {
      const formData = await request.formData();
      const rawFiles = formData.getAll('files').filter((f): f is File => {
        return (
          typeof f === 'object' &&
          f !== null &&
          typeof (f as File).arrayBuffer === 'function' &&
          typeof (f as File).name === 'string' &&
          typeof (f as File).size === 'number' &&
          (f as File).size >= 0
        );
      });
      const includeDb = formData.get('includeDb') !== 'false';

      if (rawFiles.length === 0 && !includeDb) {
        return NextResponse.json(
          { error: 'يرجى رفع ملف واحد على الأقل أو تفعيل فحص قاعدة البيانات.' },
          { status: 400 }
        );
      }

      if (rawFiles.length > MAX_UPLOAD_FILES) {
        return NextResponse.json(
          { error: `الحد الأقصى للملفات في الدفعة الواحدة هو ${MAX_UPLOAD_FILES} ملفاً.` },
          { status: 400 }
        );
      }

      let totalBytes = 0;
      const parsedUploads: ParsedUploadedFileResult[] = [];

      for (const file of rawFiles) {
        const safeName = file.name.split(/[\\/]/).pop() || 'upload';
        if (!getSupportedUploadFileType(safeName)) {
          return NextResponse.json(
            {
              error: `صيغة الملف "${safeName}" غير مدعومة. الصيغ المسموحة هي: .csv و .json و .txt و .sql`,
            },
            { status: 400 }
          );
        }

        if (file.size > MAX_FILE_BYTES) {
          return NextResponse.json(
            { error: `حجم الملف "${safeName}" يتجاوز الحد الأقصى (25 ميجابايت).` },
            { status: 400 }
          );
        }

        totalBytes += file.size;
        if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
          return NextResponse.json(
            { error: 'الحجم الإجمالي للملفات المرفوعة يتجاوز 40 ميجابايت.' },
            { status: 400 }
          );
        }

        const arrayBuffer = await file.arrayBuffer();
        const textContent = decodeUploadedBuffer(arrayBuffer);
        parsedUploads.push(parseUploadedDatabaseFile(safeName, textContent));
      }

      const payload = await runDryRunAnalysis({
        supabase,
        includeDb,
        uploadedFiles: parsedUploads,
      });

      return NextResponse.json(payload, { status: 200 });
    } catch (error) {
      console.error('[migrate-notes] Multipart dry-run failed:', error);
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'تعذر قراءة أو تحليل الملفات المرفوعة.',
        },
        { status: 500 }
      );
    }
  }

  // Branch B: JSON => Commit selected new appointments to public.appointments
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'صيغة JSON غير صالحة.' }, { status: 400 });
  }

  const parsed = commitBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'بيانات التحويل غير صالحة.' },
      { status: 400 }
    );
  }

  const requestedItems = parsed.data.items;

  try {
    const uniquePatientIds = Array.from(new Set(requestedItems.map((item) => item.patientId)));
    const validPatientIds = new Set<string>();
    const existingPatientDateSet = new Set<string>();

    for (let i = 0; i < uniquePatientIds.length; i += INSERT_CHUNK_SIZE) {
      const idChunk = uniquePatientIds.slice(i, i + INSERT_CHUNK_SIZE);

      const [patientsRes, existingApptsRes] = await Promise.all([
        supabase.from('patients').select('id').in('id', idChunk),
        supabase.from('appointments').select('patient_id, date').in('patient_id', idChunk),
      ]);

      if (patientsRes.error) {
        throw new Error(`تعذر التحقق من المرضى: ${patientsRes.error.message}`);
      }
      if (existingApptsRes.error) {
        throw new Error(`تعذر فحص المواعيد الموجودة: ${existingApptsRes.error.message}`);
      }

      for (const p of patientsRes.data || []) {
        validPatientIds.add(p.id);
      }
      for (const a of existingApptsRes.data || []) {
        existingPatientDateSet.add(`${a.patient_id}|${a.date}`);
      }
    }

    const allowedTypes = new Set<string>(CLINIC_APPOINTMENT_TYPES);
    const itemsToInsert: Array<{
      rowId: string;
      record: Database['public']['Tables']['appointments']['Insert'];
    }> = [];
    const skippedRowIds: string[] = [];
    const errors: Array<{ rowId?: string; message: string }> = [];
    const batchDedupSet = new Set<string>();

    for (const item of requestedItems) {
      if (!validPatientIds.has(item.patientId)) {
        errors.push({ rowId: item.rowId, message: 'المريض غير موجود في قاعدة البيانات.' });
        continue;
      }

      const patientDateKey = `${item.patientId}|${item.date}`;
      const batchKey = `${patientDateKey}|${normalizeComparisonText(item.notes)}`;

      if (existingPatientDateSet.has(patientDateKey) || batchDedupSet.has(batchKey)) {
        skippedRowIds.push(item.rowId);
        continue;
      }

      batchDedupSet.add(batchKey);
      existingPatientDateSet.add(patientDateKey);

      const safeType = allowedTypes.has(item.type) ? item.type : 'استشارة';
      itemsToInsert.push({
        rowId: item.rowId,
        record: {
          patient_id: item.patientId,
          date: item.date,
          time: item.time,
          type: safeType,
          status: item.status,
          notes: item.notes,
        },
      });
    }

    const insertedRowIds: string[] = [];

    for (let i = 0; i < itemsToInsert.length; i += INSERT_CHUNK_SIZE) {
      const chunk = itemsToInsert.slice(i, i + INSERT_CHUNK_SIZE);
      const { error: insertError } = await supabase
        .from('appointments')
        .insert(chunk.map((entry) => entry.record));

      if (!insertError) {
        for (const entry of chunk) {
          insertedRowIds.push(entry.rowId);
        }
        continue;
      }

      for (const entry of chunk) {
        const { error: singleError } = await supabase
          .from('appointments')
          .insert(entry.record);

        if (singleError) {
          errors.push({
            rowId: entry.rowId,
            message: singleError.message || 'فشل حفظ الموعد',
          });
        } else {
          insertedRowIds.push(entry.rowId);
        }
      }
    }

    const response: CommitResponse = {
      insertedCount: insertedRowIds.length,
      skippedDuplicateCount: skippedRowIds.length,
      failedCount: errors.length,
      insertedRowIds,
      skippedRowIds,
      errors,
    };

    return NextResponse.json(response, { status: 200 });
  } catch (error) {
    console.error('[migrate-notes] Commit failed:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'تعذر حفظ المواعيد المستخرجة.',
      },
      { status: 500 }
    );
  }
}
