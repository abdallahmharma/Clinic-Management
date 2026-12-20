
import { supabase, isSupabaseConfigured } from './supabaseClient';
import {
  buildPatientSearchOrFilter,
  compressImageToWebP,
  doesPatientMatchSearch,
  formatJordanLocalPhone,
  getStoragePathFromUrl,
  isDisplayableImageSrc,
  normalizeSearchDigits,
  sanitizeSearchTermForPostgrest,
} from './utils';
import type { Database } from './database.types';
import type { Patient, Appointment, AppointmentStatus } from './types';
import {
  APPOINTMENT_STATUS_OPTIONS,
  APPOINTMENT_STATUS_VALUES,
  getAppointmentStatusLabel,
  isActiveUpcomingStatus,
  normalizeAppointmentStatus,
} from './appointment-status';
import { getUserDisplayName } from './supabase/config';
import {
  clearBrowserSupabaseAuthCookies,
  isInvalidRefreshTokenError,
} from './supabase/auth-errors';

// --- In-Memory / LocalStorage Mock Store (used when Supabase is not configured) ---
const MOCK_PATIENTS_KEY = 'clinic_mock_patients_v1';
const MOCK_APPOINTMENTS_KEY = 'clinic_mock_appointments_v1';

function getTodayString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getInitialMockPatients(): Patient[] {
  const nowIso = new Date().toISOString();
  return [
    {
      id: 'mock-patient-1',
      name: 'سارة أحمد محمد',
      age: 29,
      phone: '0771234567',
      imageUrls: [],
      createdAt: nowIso,
    },
    {
      id: 'mock-patient-2',
      name: 'علي حسن كريم',
      age: 35,
      phone: '0789876543',
      imageUrls: [],
      createdAt: nowIso,
    },
    {
      id: 'mock-patient-3',
      name: 'نور الهدى خالد',
      age: 26,
      phone: '0795551234',
      imageUrls: [],
      createdAt: nowIso,
    },
  ];
}

function getInitialMockAppointments(): Appointment[] {
  const today = getTodayString();
  const nowIso = new Date().toISOString();
  return [
    {
      id: 'mock-appt-1',
      patientId: 'mock-patient-1',
      patientName: 'سارة أحمد محمد',
      patientPhone: '0771234567',
      date: today,
      time: '10:00',
      type: 'بشرة',
      status: 'confirmed',
      notes: 'جلسة تنظيف ونضارة البشرة',
      createdAt: nowIso,
    },
    {
      id: 'mock-appt-2',
      patientId: 'mock-patient-2',
      patientName: 'علي حسن كريم',
      patientPhone: '0789876543',
      date: today,
      time: '12:30',
      type: 'استشارة',
      status: 'confirmed',
      notes: 'متابعة دورية',
      createdAt: nowIso,
    },
  ];
}

let memoryPatients: Patient[] | null = null;
let memoryAppointments: Appointment[] | null = null;

function loadMockPatients(): Patient[] {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(MOCK_PATIENTS_KEY);
      if (raw) {
        memoryPatients = JSON.parse(raw);
        return memoryPatients!;
      }
    } catch {
      // ignore storage errors
    }
  }
  if (!memoryPatients) {
    memoryPatients = getInitialMockPatients();
    saveMockPatients(memoryPatients);
  }
  return memoryPatients;
}

function saveMockPatients(patients: Patient[]): void {
  memoryPatients = patients;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MOCK_PATIENTS_KEY, JSON.stringify(patients));
    } catch {
      // ignore storage quota errors
    }
  }
}

function loadMockAppointments(): Appointment[] {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(MOCK_APPOINTMENTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        memoryAppointments = Array.isArray(parsed)
          ? parsed.map((appt) => ({
              ...appt,
              status: normalizeAppointmentStatus(appt?.status),
            }))
          : [];
        return memoryAppointments;
      }
    } catch {
      // ignore storage errors
    }
  }
  if (!memoryAppointments) {
    memoryAppointments = getInitialMockAppointments();
    saveMockAppointments(memoryAppointments);
  }
  return memoryAppointments;
}

function saveMockAppointments(appointments: Appointment[]): void {
  memoryAppointments = appointments;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MOCK_APPOINTMENTS_KEY, JSON.stringify(appointments));
    } catch {
      // ignore storage quota errors
    }
  }
}

function parsePatientAgeFromRow(row: any): number | null {
  const rawAge = row?.age;
  if (rawAge !== null && rawAge !== undefined && rawAge !== '') {
    const numericAge = typeof rawAge === 'number' ? rawAge : Number(String(rawAge).trim());
    if (Number.isFinite(numericAge) && numericAge > 0) {
      return numericAge;
    }
  }

  const rawBirthDate = row?.birth_date ?? row?.date_of_birth ?? row?.dob;
  if (typeof rawBirthDate === 'string' && rawBirthDate.trim()) {
    const birthDate = new Date(rawBirthDate);
    if (!Number.isNaN(birthDate.getTime())) {
      const today = new Date();
      let computedAge = today.getFullYear() - birthDate.getFullYear();
      const monthDiff = today.getMonth() - birthDate.getMonth();
      if (
        monthDiff < 0 ||
        (monthDiff === 0 && today.getDate() < birthDate.getDate())
      ) {
        computedAge -= 1;
      }
      if (computedAge > 0 && computedAge <= 130) {
        return computedAge;
      }
    }
  }

  return null;
}

// Helper to map Supabase patient row to our Patient type
function mapPatientRowToPatient(row: any): Patient {
  return {
    id: row.id,
    name: row.name,
    age: parsePatientAgeFromRow(row),
    phone: row.phone,
    imageUrls: row.image_urls || [],
    createdAt: row.created_at,
  };
}

// Helper to map Supabase appointment row to our Appointment type
function mapAppointmentRowToAppointment(row: any): Appointment {
  const rawStaffName =
    row?.created_by_name ??
    row?.staff_name ??
    row?.doctor_name ??
    row?.created_by;
  const staffName =
    typeof rawStaffName === 'string' && rawStaffName.trim()
      ? rawStaffName.trim()
      : undefined;

  return {
    id: row.id,
    patientId: row.patient_id,
    patientName: row.patients?.name || 'اسم غير معروف',
    patientPhone: row.patients?.phone || undefined,
    date: row.date,
    time: row.time,
    type: row.type || 'غير محدد',
    staffName,
    status: normalizeAppointmentStatus(row?.status),
    notes: row.notes || undefined,
    createdAt: row.created_at,
  };
}


const SUPABASE_BATCH_SIZE = 1000;

const PATIENT_LIST_SELECT = 'id, name, age, phone, image_urls, created_at' as const;
const PATIENT_SUMMARY_SELECT = 'id, name, age, phone, created_at' as const;

const APPOINTMENT_SELECT_WITH_STAFF =
  'id, patient_id, date, time, type, status, notes, created_by_name, created_at, patients(name, phone)' as const;
const APPOINTMENT_SELECT_BASE =
  'id, patient_id, date, time, type, status, notes, created_at, patients(name, phone)' as const;

let supportsCreatedByNameColumn = true;

type AppointmentSelectLiteral = typeof APPOINTMENT_SELECT_WITH_STAFF;

function getActiveAppointmentSelectColumns(): AppointmentSelectLiteral {
  return (
    supportsCreatedByNameColumn ? APPOINTMENT_SELECT_WITH_STAFF : APPOINTMENT_SELECT_BASE
  ) as AppointmentSelectLiteral;
}

export type PatientSortBy = 'name' | 'created_at';
export type SortOrder = 'asc' | 'desc';

export interface PaginatedPatientsParams {
  page?: number;
  pageSize?: number;
  searchTerm?: string;
  sortBy?: PatientSortBy;
  sortOrder?: SortOrder;
  includeImages?: boolean;
}

export interface PaginatedPatientsResult {
  patients: Patient[];
  totalCount: number;
  page: number;
  pageSize: number;
}

function normalizePatientSort(
  sortBy?: PatientSortBy,
  sortOrder?: SortOrder
): {
  sortBy: PatientSortBy;
  sortOrder: SortOrder;
  ascending: boolean;
} {
  const safeSortBy: PatientSortBy = sortBy === 'name' ? 'name' : 'created_at';
  const safeSortOrder: SortOrder = sortOrder === 'asc' ? 'asc' : 'desc';
  return {
    sortBy: safeSortBy,
    sortOrder: safeSortOrder,
    ascending: safeSortOrder === 'asc',
  };
}

function filterAndSortMockPatients(
  searchTerm?: string,
  sortBy?: PatientSortBy,
  sortOrder?: SortOrder
): Patient[] {
  const trimmedSearch = (searchTerm || '').trim();
  const { sortBy: safeSortBy, ascending } = normalizePatientSort(sortBy, sortOrder);
  const directionMultiplier = ascending ? 1 : -1;

  const sorted = [...loadMockPatients()].sort((a, b) => {
    if (safeSortBy === 'name') {
      const nameDiff = a.name.localeCompare(b.name, 'ar');
      if (nameDiff !== 0) return nameDiff * directionMultiplier;
    } else {
      const timeDiff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (timeDiff !== 0) return timeDiff * directionMultiplier;
    }
    return a.id.localeCompare(b.id) * directionMultiplier;
  });

  if (!trimmedSearch) return sorted;
  return sorted.filter((p) => doesPatientMatchSearch(p, trimmedSearch));
}

// Patient Functions
export async function getPatientsPaginated(
  params: PaginatedPatientsParams = {}
): Promise<PaginatedPatientsResult> {
  const safePageSize = Math.min(Math.max(1, Math.floor(params.pageSize ?? 50)), 200);
  const requestedPage = Math.max(1, Math.floor(params.page ?? 1));
  const rawSearch = params.searchTerm || '';
  const { sortBy, ascending } = normalizePatientSort(params.sortBy, params.sortOrder);

  if (!isSupabaseConfigured || !supabase) {
    const allFiltered = filterAndSortMockPatients(rawSearch, params.sortBy, params.sortOrder);
    const totalCount = allFiltered.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));
    const safePage = Math.min(requestedPage, totalPages);
    const from = (safePage - 1) * safePageSize;
    return {
      patients: allFiltered.slice(from, from + safePageSize),
      totalCount,
      page: safePage,
      pageSize: safePageSize,
    };
  }

  const searchFilter = buildPatientSearchOrFilter(rawSearch);
  const selectColumns = (
    params.includeImages === false ? PATIENT_SUMMARY_SELECT : PATIENT_LIST_SELECT
  ) as typeof PATIENT_LIST_SELECT;
  const runPageQuery = async (targetPage: number) => {
    const from = (targetPage - 1) * safePageSize;
    const to = from + safePageSize - 1;

    let query = supabase!
      .from('patients')
      .select(selectColumns, { count: 'exact' })
      .order(sortBy, { ascending })
      .order('id', { ascending });

    if (searchFilter) {
      query = query.or(searchFilter);
    }

    return query.range(from, to);
  };

  let activePage = requestedPage;
  let { data, error, count } = await runPageQuery(activePage);

  if (error) {
    console.error('Error fetching paginated patients:', {
      message: error.message,
      details: error.details,
      hint: error.hint,
      code: error.code,
    });
    throw error;
  }

  const totalCount = count ?? (data ? data.length : 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));

  if (activePage > totalPages && totalCount > 0) {
    activePage = totalPages;
    const fallbackRes = await runPageQuery(activePage);
    if (fallbackRes.error) {
      console.error('Error fetching clamped patients page:', fallbackRes.error);
      throw fallbackRes.error;
    }
    data = fallbackRes.data;
  }

  return {
    patients: data ? data.map(mapPatientRowToPatient) : [],
    totalCount,
    page: activePage,
    pageSize: safePageSize,
  };
}

export async function getAllPatientsBatched(
  searchTerm?: string,
  onProgress?: (loadedCount: number, totalCount: number | null) => void,
  sortOptions?: { sortBy?: PatientSortBy; sortOrder?: SortOrder }
): Promise<Patient[]> {
  if (!isSupabaseConfigured || !supabase) {
    const allFiltered = filterAndSortMockPatients(
      searchTerm,
      sortOptions?.sortBy,
      sortOptions?.sortOrder
    );
    onProgress?.(allFiltered.length, allFiltered.length);
    return allFiltered;
  }

  const searchFilter = buildPatientSearchOrFilter(searchTerm || '');
  const { sortBy, ascending } = normalizePatientSort(
    sortOptions?.sortBy,
    sortOptions?.sortOrder
  );
  const collected: Patient[] = [];
  let knownTotalCount: number | null = null;
  let batchIndex = 0;

  while (true) {
    const from = batchIndex * SUPABASE_BATCH_SIZE;
    const to = from + SUPABASE_BATCH_SIZE - 1;

    let query = supabase
      .from('patients')
      .select(PATIENT_LIST_SELECT, batchIndex === 0 ? { count: 'exact' } : undefined)
      .order(sortBy, { ascending })
      .order('id', { ascending });

    if (searchFilter) {
      query = query.or(searchFilter);
    }

    const { data, error, count } = await query.range(from, to);

    if (error) {
      console.error('Error fetching patients batch:', {
        batchIndex,
        message: error.message,
        details: error.details,
        hint: error.hint,
        code: error.code,
      });
      throw error;
    }

    if (batchIndex === 0 && typeof count === 'number') {
      knownTotalCount = count;
    }

    const batchRows = data ? data.map(mapPatientRowToPatient) : [];
    collected.push(...batchRows);
    onProgress?.(collected.length, knownTotalCount);

    if (
      batchRows.length < SUPABASE_BATCH_SIZE ||
      (knownTotalCount !== null && collected.length >= knownTotalCount)
    ) {
      break;
    }

    batchIndex += 1;
  }

  return collected;
}

export async function getPatients(): Promise<Patient[]> {
  return getAllPatientsBatched();
}

export async function getPatientById(id: string): Promise<Patient | undefined> {
  if (!isSupabaseConfigured || !supabase) {
    return loadMockPatients().find(p => p.id === id);
  }

  const { data, error } = await supabase
    .from('patients')
    .select(PATIENT_LIST_SELECT)
    .eq('id', id)
    .single();

  if (error) {
    if (error.code === 'PGRST116') return undefined; // Not found
    console.error(`Error fetching patient by ID (${id}):`, { message: error.message, details: error.details, hint: error.hint, code: error.code });
    throw error;
  }
  return data ? mapPatientRowToPatient(data) : undefined;
}

export async function addPatient(patientData: Omit<Patient, 'id' | 'createdAt'>): Promise<Patient> {
  if (!isSupabaseConfigured || !supabase) {
    const patients = loadMockPatients();
    const newPatient: Patient = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `patient-${Date.now()}`,
      name: patientData.name,
      age: patientData.age,
      phone: patientData.phone,
      imageUrls: patientData.imageUrls || [],
      createdAt: new Date().toISOString(),
    };
    saveMockPatients([newPatient, ...patients]);
    return newPatient;
  }

  const patientToInsert = {
    name: patientData.name,
    age: patientData.age,
    phone: patientData.phone,
    image_urls: patientData.imageUrls ?? [],
  };
  const { data, error } = await supabase
    .from('patients')
    .insert(patientToInsert)
    .select()
    .single();

  if (error) {
    console.error('Error adding patient:', { message: error.message, details: error.details, hint: error.hint, code: error.code }, 'Input data:', patientToInsert);
    throw error;
  }
  return mapPatientRowToPatient(data);
}

export async function updatePatient(id: string, patientData: Partial<Omit<Patient, 'id' | 'createdAt'>>): Promise<Patient | null> {
  if (!isSupabaseConfigured || !supabase) {
    const patients = loadMockPatients();
    const idx = patients.findIndex(p => p.id === id);
    if (idx === -1) return null;
    const updated: Patient = {
      ...patients[idx],
      ...patientData,
      imageUrls: patientData.imageUrls !== undefined ? (patientData.imageUrls || []) : patients[idx].imageUrls,
    };
    const nextPatients = [...patients];
    nextPatients[idx] = updated;
    saveMockPatients(nextPatients);

    if (patientData.name !== undefined || patientData.phone !== undefined) {
      const appointments = loadMockAppointments();
      saveMockAppointments(
        appointments.map(a =>
          a.patientId === id
            ? {
                ...a,
                patientName: patientData.name ?? a.patientName,
                patientPhone: patientData.phone ?? a.patientPhone,
              }
            : a
        )
      );
    }
    return updated;
  }

   const patientToUpdate: Database['public']['Tables']['patients']['Update'] = {};
   if (patientData.name !== undefined) patientToUpdate.name = patientData.name;
   if (patientData.age !== undefined) patientToUpdate.age = patientData.age;
   if (patientData.phone !== undefined) patientToUpdate.phone = patientData.phone;
   if (patientData.imageUrls !== undefined) patientToUpdate.image_urls = patientData.imageUrls ?? [];

  const { data, error } = await supabase
    .from('patients')
    .update(patientToUpdate)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    console.error(`Error updating patient (${id}):`, { message: error.message, details: error.details, hint: error.hint, code: error.code }, 'Update data:', patientToUpdate);
    throw error;
  }
  return data ? mapPatientRowToPatient(data) : null;
}

export interface DeletePatientResult {
  storageDeletedAll: boolean;
  failedStorageCount: number;
}

export async function deletePatient(id: string, imageUrls?: string[]): Promise<DeletePatientResult> {
  if (!isSupabaseConfigured || !supabase) {
    saveMockAppointments(loadMockAppointments().filter(a => a.patientId !== id));
    saveMockPatients(loadMockPatients().filter(p => p.id !== id));
    return { storageDeletedAll: true, failedStorageCount: 0 };
  }

  // 1. Collect image paths/URLs (from argument or DB) and delete them from Storage first
  let targetImageUrls = imageUrls;
  if (targetImageUrls === undefined) {
    try {
      const { data: patientRow, error: fetchImagesError } = await supabase
        .from('patients')
        .select('image_urls')
        .eq('id', id)
        .maybeSingle();

      if (fetchImagesError) {
        console.warn(`Warning fetching image_urls before deleting patient (${id}):`, fetchImagesError);
      } else if (patientRow?.image_urls) {
        targetImageUrls = patientRow.image_urls;
      }
    } catch (fetchErr) {
      console.warn(`Unexpected error fetching image_urls for patient (${id}):`, fetchErr);
    }
  }

  const uniqueImageUrls = Array.from(new Set((targetImageUrls || []).filter(Boolean)));
  let failedStorageCount = 0;

  if (uniqueImageUrls.length > 0) {
    try {
      const storageResults = await Promise.allSettled(
        uniqueImageUrls.map((urlOrPath) => deletePatientImageFromStorage(urlOrPath))
      );

      for (const result of storageResults) {
        if (result.status === 'rejected' || result.value === false) {
          failedStorageCount += 1;
        }
      }

      if (failedStorageCount > 0) {
        console.warn(
          `Partial storage cleanup warning for patient (${id}): ${failedStorageCount}/${uniqueImageUrls.length} file(s) failed to delete.`
        );
      }
    } catch (storageCleanupErr) {
      failedStorageCount = uniqueImageUrls.length;
      console.warn(`Unexpected storage cleanup error for patient (${id}):`, storageCleanupErr);
    }
  }

  // 2. Delete related appointments
  const { error: appointmentError } = await supabase
    .from('appointments')
    .delete()
    .eq('patient_id', id);

  if (appointmentError) {
    console.error(`Error deleting related appointments for patient ID ${id}:`, { message: appointmentError.message, details: appointmentError.details, hint: appointmentError.hint, code: appointmentError.code });
    throw appointmentError;
  }

  // 3. Delete the patient record
  const { error: patientError } = await supabase
    .from('patients')
    .delete()
    .eq('id', id);

  if (patientError) {
    console.error(`Error deleting patient (${id}):`, { message: patientError.message, details: patientError.details, hint: patientError.hint, code: patientError.code });
    throw patientError;
  }

  return {
    storageDeletedAll: failedStorageCount === 0,
    failedStorageCount,
  };
}

export interface DashboardStatsResult {
  totalPatients: number;
  monthlyAppointmentsCount: number;
  upcomingTodayCount: number;
  totalTodayCount: number;
  todayAppointments: Appointment[];
}

export async function getDashboardStats(referenceDate = new Date()): Promise<DashboardStatsResult> {
  const year = referenceDate.getFullYear();
  const monthIndex = referenceDate.getMonth();
  const month = String(monthIndex + 1).padStart(2, '0');
  const day = String(referenceDate.getDate()).padStart(2, '0');
  const todayString = `${year}-${month}-${day}`;
  const currentTimeString = `${String(referenceDate.getHours()).padStart(2, '0')}:${String(referenceDate.getMinutes()).padStart(2, '0')}`;

  const monthStart = `${year}-${month}-01`;
  const nextMonthDate = new Date(year, monthIndex + 1, 1);
  const nextMonthStart = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, '0')}-01`;
  const currentMonthPrefix = `${year}-${month}`;

  if (!isSupabaseConfigured || !supabase) {
    const patients = loadMockPatients();
    const allAppointments = loadMockAppointments();
    const monthlyAppointments = allAppointments.filter((appt) =>
      appt.date.startsWith(currentMonthPrefix)
    );
    const todayAppointments = monthlyAppointments
      .filter((appt) => appt.date === todayString)
      .sort((a, b) => a.time.localeCompare(b.time));
    const upcomingTodayCount = todayAppointments.filter(
      (appt) => appt.time.slice(0, 5) >= currentTimeString && isActiveUpcomingStatus(appt.status)
    ).length;

    return {
      totalPatients: patients.length,
      monthlyAppointmentsCount: monthlyAppointments.length,
      upcomingTodayCount,
      totalTodayCount: todayAppointments.length,
      todayAppointments,
    };
  }

  let monthlyAppointmentsRes = await supabase
    .from('appointments')
    .select(getActiveAppointmentSelectColumns())
    .gte('date', monthStart)
    .lt('date', nextMonthStart)
    .order('time', { ascending: true });

  if (
    monthlyAppointmentsRes.error &&
    supportsCreatedByNameColumn &&
    isMissingCreatedByNameColumnError(monthlyAppointmentsRes.error)
  ) {
    supportsCreatedByNameColumn = false;
    monthlyAppointmentsRes = await supabase
      .from('appointments')
      .select(APPOINTMENT_SELECT_BASE as AppointmentSelectLiteral)
      .gte('date', monthStart)
      .lt('date', nextMonthStart)
      .order('time', { ascending: true });
  }

  const [patientsCountRes] = await Promise.all([
    supabase.from('patients').select('id', { count: 'exact', head: true }),
  ]);

  if (patientsCountRes.error) {
    console.error('Error counting patients:', patientsCountRes.error);
    throw patientsCountRes.error;
  }
  if (monthlyAppointmentsRes.error) {
    console.error('Error fetching monthly appointments:', monthlyAppointmentsRes.error);
    throw monthlyAppointmentsRes.error;
  }

  const monthlyAppointments = (monthlyAppointmentsRes.data || []).map(mapAppointmentRowToAppointment);
  const todayAppointments = monthlyAppointments.filter((appt) => appt.date === todayString);
  const upcomingTodayCount = todayAppointments.filter(
    (appt) => appt.time.slice(0, 5) >= currentTimeString && isActiveUpcomingStatus(appt.status)
  ).length;

  return {
    totalPatients: patientsCountRes.count ?? 0,
    monthlyAppointmentsCount: monthlyAppointments.length,
    upcomingTodayCount,
    totalTodayCount: todayAppointments.length,
    todayAppointments,
  };
}

// Appointment Functions
export type AppointmentFilterMode = 'today' | 'upcoming' | 'all' | 'date';
export type AppointmentStatusFilter = 'all' | AppointmentStatus;

export interface PaginatedAppointmentsParams {
  page?: number;
  pageSize?: number;
  filterMode?: AppointmentFilterMode;
  statusFilter?: AppointmentStatusFilter;
  selectedDate?: string;
  todayString?: string;
  currentTimeString?: string;
  searchTerm?: string;
  includeStatusCounts?: boolean;
}

export interface PaginatedAppointmentsResult {
  appointments: Appointment[];
  totalCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  statusCounts?: Record<AppointmentStatus, number>;
  modeTotalCount?: number;
}

export interface AppointmentsQuickCounts {
  today: number;
  upcoming: number;
  all: number;
}

function getCurrentTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function normalizeArabicTextForStatusSearch(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function findMatchingAppointmentStatuses(rawSearch: string): AppointmentStatus[] {
  const normQuery = normalizeArabicTextForStatusSearch(rawSearch);
  if (!normQuery || normQuery.length < 2) return [];

  const matched: AppointmentStatus[] = [];
  for (const option of APPOINTMENT_STATUS_OPTIONS) {
    const normLabel = normalizeArabicTextForStatusSearch(option.label);
    if (normLabel.includes(normQuery) || option.value.includes(normQuery)) {
      matched.push(option.value);
    }
  }
  return matched;
}

function createEmptyStatusCounts(): Record<AppointmentStatus, number> {
  return {
    confirmed: 0,
    pending: 0,
    completed: 0,
    cancelled: 0,
    no_show: 0,
  };
}

function computeStatusCountsFromList(list: Appointment[]): Record<AppointmentStatus, number> {
  const counts = createEmptyStatusCounts();
  for (const appt of list) {
    counts[appt.status] += 1;
  }
  return counts;
}

function doesAppointmentMatchSearchClient(appt: Appointment, rawSearch: string): boolean {
  const trimmed = rawSearch.trim();
  if (!trimmed) return true;
  if (doesPatientMatchSearch({ name: appt.patientName, phone: appt.patientPhone }, trimmed)) {
    return true;
  }
  const normalizedQuery = normalizeSearchDigits(trimmed).toLowerCase();
  const formattedLocalPhone = appt.patientPhone ? formatJordanLocalPhone(appt.patientPhone) : '';
  const haystack = [
    appt.type,
    appt.staffName || '',
    getAppointmentStatusLabel(appt.status),
    appt.status,
    appt.time,
    appt.notes || '',
    formattedLocalPhone,
  ]
    .join(' ')
    .toLowerCase();

  return haystack.includes(normalizedQuery);
}

function compareAppointmentsForMode(
  a: Appointment,
  b: Appointment,
  filterMode: AppointmentFilterMode
): number {
  const dateDiff =
    filterMode === 'all' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date);
  if (dateDiff !== 0) return dateDiff;

  const timeDiff = a.time.localeCompare(b.time);
  if (timeDiff !== 0) return timeDiff;

  return filterMode === 'all' ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id);
}

export async function getAppointmentsSummaryCounts(
  todayString = getTodayString(),
  currentTimeString = getCurrentTimeHHMM()
): Promise<AppointmentsQuickCounts> {
  if (!isSupabaseConfigured || !supabase) {
    const allAppointments = loadMockAppointments();
    let today = 0;
    let upcoming = 0;
    for (const appt of allAppointments) {
      if (appt.date === todayString) today += 1;
      const isTimeUpcoming =
        appt.date > todayString ||
        (appt.date === todayString && appt.time.slice(0, 5) >= currentTimeString);
      if (isTimeUpcoming && isActiveUpcomingStatus(appt.status)) {
        upcoming += 1;
      }
    }
    return { today, upcoming, all: allAppointments.length };
  }

  const upcomingTimeOr = `date.gt.${todayString},and(date.eq.${todayString},time.gte.${currentTimeString})`;

  const [todayRes, upcomingRes, allRes] = await Promise.all([
    supabase
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .eq('date', todayString),
    supabase
      .from('appointments')
      .select('id', { count: 'exact', head: true })
      .in('status', ['confirmed', 'pending'])
      .or(upcomingTimeOr),
    supabase.from('appointments').select('id', { count: 'exact', head: true }),
  ]);

  if (todayRes.error) {
    console.error('Error counting today appointments:', todayRes.error);
    throw todayRes.error;
  }
  if (upcomingRes.error) {
    console.error('Error counting upcoming appointments:', upcomingRes.error);
    throw upcomingRes.error;
  }
  if (allRes.error) {
    console.error('Error counting all appointments:', allRes.error);
    throw allRes.error;
  }

  return {
    today: todayRes.count ?? 0,
    upcoming: upcomingRes.count ?? 0,
    all: allRes.count ?? 0,
  };
}

const PATIENT_ID_IN_CHUNK_SIZE = 120;
const MAX_MATCHED_PATIENTS_FOR_APPT_SEARCH = 600;

async function findMatchingPatientIdsForSearch(rawSearch: string): Promise<string[]> {
  if (!supabase) return [];
  const patientFilter = buildPatientSearchOrFilter(rawSearch);
  if (!patientFilter) return [];

  const { data, error } = await supabase
    .from('patients')
    .select('id')
    .or(patientFilter)
    .limit(MAX_MATCHED_PATIENTS_FOR_APPT_SEARCH);

  if (error) {
    console.warn('Patient lookup during appointment search failed:', error);
    return [];
  }

  return (data || [])
    .map((row) => (typeof row.id === 'string' ? row.id : ''))
    .filter(Boolean);
}

function buildAppointmentFieldSearchClauses(params: {
  rawSearch: string;
  includeStaffColumn: boolean;
  matchedStatuses: AppointmentStatus[];
  patientIdsSubset?: string[];
}): string[] {
  const { rawSearch, includeStaffColumn, matchedStatuses, patientIdsSubset } = params;
  const cleanSearch = sanitizeSearchTermForPostgrest(rawSearch);
  const normalizedDigits = normalizeSearchDigits(rawSearch).trim();
  const clauses: string[] = [];

  if (cleanSearch) {
    clauses.push(`type.ilike.%${cleanSearch}%`);
    clauses.push(`notes.ilike.%${cleanSearch}%`);
    if (includeStaffColumn) {
      clauses.push(`created_by_name.ilike.%${cleanSearch}%`);
    }
  }

  if (/^\d{1,2}(:\d{0,2})?$/.test(normalizedDigits)) {
    clauses.push(`time.ilike.%${normalizedDigits}%`);
  }

  if (matchedStatuses.length > 0) {
    clauses.push(`status.in.(${matchedStatuses.join(',')})`);
  }

  if (patientIdsSubset && patientIdsSubset.length > 0) {
    clauses.push(`patient_id.in.(${patientIdsSubset.join(',')})`);
  }

  return clauses;
}

function applyAppointmentScopeFilters(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query: any,
  params: {
    filterMode: AppointmentFilterMode;
    statusFilter: AppointmentStatusFilter;
    selectedDate: string;
    todayString: string;
    currentTimeString: string;
  }
) {
  const { filterMode, statusFilter, selectedDate, todayString, currentTimeString } = params;

  if (filterMode === 'today') {
    query = query.eq('date', todayString);
  } else if (filterMode === 'date') {
    query = query.eq('date', selectedDate);
  } else if (filterMode === 'upcoming') {
    query = query.or(
      `date.gt.${todayString},and(date.eq.${todayString},time.gte.${currentTimeString})`
    );
    if (statusFilter === 'all') {
      query = query.in('status', ['confirmed', 'pending']);
    }
  }

  if (statusFilter !== 'all') {
    query = query.eq('status', statusFilter);
  }

  return query;
}

export async function getAppointmentsPaginated(
  params: PaginatedAppointmentsParams = {}
): Promise<PaginatedAppointmentsResult> {
  const safePageSize = Math.min(Math.max(1, Math.floor(params.pageSize ?? 50)), 200);
  const requestedPage = Math.max(1, Math.floor(params.page ?? 1));
  const filterMode: AppointmentFilterMode = params.filterMode ?? 'today';
  const statusFilter: AppointmentStatusFilter = params.statusFilter ?? 'all';
  const todayString = params.todayString || getTodayString();
  const currentTimeString = params.currentTimeString || getCurrentTimeHHMM();
  const selectedDate = params.selectedDate || todayString;
  const rawSearch = (params.searchTerm || '').trim();
  const includeStatusCounts = Boolean(params.includeStatusCounts && requestedPage === 1);

  // Fast empty-set short-circuit: upcoming mode only contains active confirmed/pending statuses
  if (filterMode === 'upcoming' && statusFilter !== 'all' && !isActiveUpcomingStatus(statusFilter)) {
    const emptyCounts = createEmptyStatusCounts();
    return {
      appointments: [],
      totalCount: 0,
      page: 1,
      pageSize: safePageSize,
      hasMore: false,
      ...(includeStatusCounts ? { statusCounts: emptyCounts, modeTotalCount: 0 } : {}),
    };
  }

  if (!isSupabaseConfigured || !supabase) {
    const modeScoped = loadMockAppointments().filter((appt) => {
      if (filterMode === 'today' && appt.date !== todayString) return false;
      if (filterMode === 'date' && appt.date !== selectedDate) return false;
      if (filterMode === 'upcoming') {
        const isTimeUpcoming =
          appt.date > todayString ||
          (appt.date === todayString && appt.time.slice(0, 5) >= currentTimeString);
        if (!isTimeUpcoming || !isActiveUpcomingStatus(appt.status)) return false;
      }
      if (rawSearch && !doesAppointmentMatchSearchClient(appt, rawSearch)) return false;
      return true;
    });

    const filtered =
      statusFilter === 'all'
        ? modeScoped
        : modeScoped.filter((appt) => appt.status === statusFilter);

    const sorted = [...filtered].sort((a, b) => compareAppointmentsForMode(a, b, filterMode));
    const totalCount = sorted.length;
    const from = (requestedPage - 1) * safePageSize;
    const paged = sorted.slice(from, from + safePageSize);

    return {
      appointments: paged,
      totalCount,
      page: requestedPage,
      pageSize: safePageSize,
      hasMore: from + paged.length < totalCount,
      ...(includeStatusCounts
        ? {
            statusCounts: computeStatusCountsFromList(modeScoped),
            modeTotalCount: modeScoped.length,
          }
        : {}),
    };
  }

  const matchingPatientIds = rawSearch
    ? await findMatchingPatientIdsForSearch(rawSearch)
    : [];
  const matchedStatuses = rawSearch ? findMatchingAppointmentStatuses(rawSearch) : [];

  const applyOrder = (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    q: any
  ) => {
    if (filterMode === 'all') {
      return q
        .order('date', { ascending: false })
        .order('time', { ascending: true })
        .order('id', { ascending: false });
    }
    return q
      .order('date', { ascending: true })
      .order('time', { ascending: true })
      .order('id', { ascending: true });
  };

  const fetchStatusCountsForScope = async (
    searchOrClause: string | null
  ): Promise<{ statusCounts: Record<AppointmentStatus, number>; modeTotalCount: number }> => {
    const statusesToCount: AppointmentStatus[] =
      filterMode === 'upcoming'
        ? ['confirmed', 'pending']
        : [...APPOINTMENT_STATUS_VALUES];

    const results = await Promise.all(
      statusesToCount.map(async (st) => {
        let q = supabase!
          .from('appointments')
          .select('id', { count: 'exact', head: true });
        q = applyAppointmentScopeFilters(q, {
          filterMode,
          statusFilter: st,
          selectedDate,
          todayString,
          currentTimeString,
        });
        if (searchOrClause) {
          q = q.or(searchOrClause);
        }
        const res = await q;
        return { status: st, count: res.count ?? 0, error: res.error };
      })
    );

    const counts = createEmptyStatusCounts();
    let modeTotal = 0;
    for (const item of results) {
      if (!item.error) {
        counts[item.status] = item.count;
        modeTotal += item.count;
      }
    }
    return { statusCounts: counts, modeTotalCount: modeTotal };
  };

  // Standard fast path: no search OR matchingPatientIds fits cleanly in a single PostgREST `.or()` clause
  if (!rawSearch || matchingPatientIds.length <= PATIENT_ID_IN_CHUNK_SIZE) {
    const buildSingleSearchClause = (includeStaff: boolean): string | null => {
      if (!rawSearch) return null;
      const clauses = buildAppointmentFieldSearchClauses({
        rawSearch,
        includeStaffColumn: includeStaff,
        matchedStatuses,
        patientIdsSubset: matchingPatientIds,
      });
      return clauses.length > 0 ? clauses.join(',') : null;
    };

    if (rawSearch && buildSingleSearchClause(supportsCreatedByNameColumn) === null) {
      return {
        appointments: [],
        totalCount: 0,
        page: 1,
        pageSize: safePageSize,
        hasMore: false,
        ...(includeStatusCounts ? { statusCounts: createEmptyStatusCounts(), modeTotalCount: 0 } : {}),
      };
    }

    const runSinglePageQuery = async (includeStaff: boolean) => {
      const from = (requestedPage - 1) * safePageSize;
      const to = from + safePageSize - 1;
      const selectCols = (
        includeStaff ? APPOINTMENT_SELECT_WITH_STAFF : APPOINTMENT_SELECT_BASE
      ) as AppointmentSelectLiteral;
      const searchOrClause = buildSingleSearchClause(includeStaff);

      let query = supabase!.from('appointments').select(selectCols, { count: 'exact' });
      query = applyAppointmentScopeFilters(query, {
        filterMode,
        statusFilter,
        selectedDate,
        todayString,
        currentTimeString,
      });
      if (searchOrClause) {
        query = query.or(searchOrClause);
      }
      query = applyOrder(query);
      return { res: await query.range(from, to), searchOrClause };
    };

    let activeIncludeStaff = supportsCreatedByNameColumn;
    let attempt = await runSinglePageQuery(activeIncludeStaff);

    if (
      attempt.res.error &&
      activeIncludeStaff &&
      isMissingCreatedByNameColumnError(attempt.res.error)
    ) {
      supportsCreatedByNameColumn = false;
      activeIncludeStaff = false;
      attempt = await runSinglePageQuery(false);
    }

    if (attempt.res.error) {
      console.error('Error fetching paginated appointments:', {
        message: attempt.res.error.message,
        details: attempt.res.error.details,
        hint: attempt.res.error.hint,
        code: attempt.res.error.code,
      });
      throw attempt.res.error;
    }

    const mapped = (attempt.res.data || []).map(mapAppointmentRowToAppointment);
    const totalCount = attempt.res.count ?? mapped.length;
    const from = (requestedPage - 1) * safePageSize;
    const hasMore = from + mapped.length < totalCount;

    let statusCounts: Record<AppointmentStatus, number> | undefined;
    let modeTotalCount: number | undefined;

    if (includeStatusCounts) {
      if (statusFilter === 'all' && !hasMore) {
        statusCounts = computeStatusCountsFromList(mapped);
        modeTotalCount = totalCount;
      } else {
        const countsRes = await fetchStatusCountsForScope(attempt.searchOrClause);
        statusCounts = countsRes.statusCounts;
        modeTotalCount = countsRes.modeTotalCount;
      }
    }

    return {
      appointments: mapped,
      totalCount,
      page: requestedPage,
      pageSize: safePageSize,
      hasMore,
      ...(statusCounts ? { statusCounts, modeTotalCount } : {}),
    };
  }

  // Broad-search fallback (e.g. searching a very common first name matching >120 patients):
  // Split patient_id.in.(...) into safe chunks + appointment-field query, merge & paginate cleanly.
  const executeBroadSearch = async (includeStaff: boolean): Promise<Appointment[]> => {
    const selectCols = (
      includeStaff ? APPOINTMENT_SELECT_WITH_STAFF : APPOINTMENT_SELECT_BASE
    ) as AppointmentSelectLiteral;
    const fieldClauses = buildAppointmentFieldSearchClauses({
      rawSearch,
      includeStaffColumn: includeStaff,
      matchedStatuses,
    });

    const queries: Array<PromiseLike<{ data: unknown[] | null; error: { code?: string; message?: string } | null }>> = [];

    if (fieldClauses.length > 0) {
      let fieldQ = supabase!.from('appointments').select(selectCols);
      fieldQ = applyAppointmentScopeFilters(fieldQ, {
        filterMode,
        statusFilter: 'all',
        selectedDate,
        todayString,
        currentTimeString,
      });
      fieldQ = fieldQ.or(fieldClauses.join(','));
      queries.push(applyOrder(fieldQ).limit(500));
    }

    for (let i = 0; i < matchingPatientIds.length; i += PATIENT_ID_IN_CHUNK_SIZE) {
      const chunk = matchingPatientIds.slice(i, i + PATIENT_ID_IN_CHUNK_SIZE);
      let chunkQ = supabase!.from('appointments').select(selectCols);
      chunkQ = applyAppointmentScopeFilters(chunkQ, {
        filterMode,
        statusFilter: 'all',
        selectedDate,
        todayString,
        currentTimeString,
      });
      chunkQ = chunkQ.in('patient_id', chunk);
      queries.push(applyOrder(chunkQ).limit(500));
    }

    const responses = await Promise.all(queries);
    const mergedMap = new Map<string, Appointment>();
    for (const r of responses) {
      if (r.error) throw r.error;
      for (const row of r.data || []) {
        const appt = mapAppointmentRowToAppointment(row);
        if (!mergedMap.has(appt.id)) {
          mergedMap.set(appt.id, appt);
        }
      }
    }

    return Array.from(mergedMap.values()).sort((a, b) =>
      compareAppointmentsForMode(a, b, filterMode)
    );
  };

  let allModeMatched: Appointment[];
  try {
    allModeMatched = await executeBroadSearch(supportsCreatedByNameColumn);
  } catch (err) {
    const typedErr = err as { code?: string; message?: string };
    if (supportsCreatedByNameColumn && isMissingCreatedByNameColumnError(typedErr)) {
      supportsCreatedByNameColumn = false;
      allModeMatched = await executeBroadSearch(false);
    } else {
      throw err;
    }
  }

  const filtered =
    statusFilter === 'all'
      ? allModeMatched
      : allModeMatched.filter((a) => a.status === statusFilter);
  const totalCount = filtered.length;
  const from = (requestedPage - 1) * safePageSize;
  const paged = filtered.slice(from, from + safePageSize);

  return {
    appointments: paged,
    totalCount,
    page: requestedPage,
    pageSize: safePageSize,
    hasMore: from + paged.length < totalCount,
    ...(includeStatusCounts
      ? {
          statusCounts: computeStatusCountsFromList(allModeMatched),
          modeTotalCount: allModeMatched.length,
        }
      : {}),
  };
}

export async function getAppointments(): Promise<Appointment[]> {
  if (!isSupabaseConfigured || !supabase) {
    return [...loadMockAppointments()].sort(
      (a, b) => new Date(`${b.date}T${b.time}`).getTime() - new Date(`${a.date}T${a.time}`).getTime()
    );
  }

  const collected: Appointment[] = [];
  let knownTotalCount: number | null = null;
  let batchIndex = 0;

  while (true) {
    const from = batchIndex * SUPABASE_BATCH_SIZE;
    const to = from + SUPABASE_BATCH_SIZE - 1;

    let res = await supabase
      .from('appointments')
      .select(getActiveAppointmentSelectColumns(), batchIndex === 0 ? { count: 'exact' } : undefined)
      .order('date', { ascending: false })
      .order('time', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);

    if (res.error && supportsCreatedByNameColumn && isMissingCreatedByNameColumnError(res.error)) {
      supportsCreatedByNameColumn = false;
      res = await supabase
        .from('appointments')
        .select(APPOINTMENT_SELECT_BASE as AppointmentSelectLiteral, batchIndex === 0 ? { count: 'exact' } : undefined)
        .order('date', { ascending: false })
        .order('time', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to);
    }

    const { data, error, count } = res;

    if (error) {
      console.error('Error fetching appointments:', {
        batchIndex,
        message: error.message,
        details: error.details,
        hint: error.hint,
        code: error.code,
      });
      throw error;
    }

    if (batchIndex === 0 && typeof count === 'number') {
      knownTotalCount = count;
    }

    const batchRows = data ? data.map(mapAppointmentRowToAppointment) : [];
    collected.push(...batchRows);

    if (
      batchRows.length < SUPABASE_BATCH_SIZE ||
      (knownTotalCount !== null && collected.length >= knownTotalCount)
    ) {
      break;
    }

    batchIndex += 1;
  }

  return collected;
}

export async function getAppointmentsByDate(date: string): Promise<Appointment[]> {
  if (!isSupabaseConfigured || !supabase) {
    return loadMockAppointments()
      .filter(a => a.date === date)
      .sort((a, b) => a.time.localeCompare(b.time));
  }

  let { data, error } = await supabase
    .from('appointments')
    .select(getActiveAppointmentSelectColumns())
    .eq('date', date)
    .order('time', { ascending: true });

  if (error && supportsCreatedByNameColumn && isMissingCreatedByNameColumnError(error)) {
    supportsCreatedByNameColumn = false;
    const retry = await supabase
      .from('appointments')
      .select(APPOINTMENT_SELECT_BASE as AppointmentSelectLiteral)
      .eq('date', date)
      .order('time', { ascending: true });
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    console.error(`Error fetching appointments by date (${date}):`, { message: error.message, details: error.details, hint: error.hint, code: error.code });
    throw error;
  }
  return data ? data.map(mapAppointmentRowToAppointment) : [];
}

export async function getAppointmentsByPatientId(patientId: string): Promise<Appointment[]> {
  if (!isSupabaseConfigured || !supabase) {
    return loadMockAppointments()
      .filter(a => a.patientId === patientId)
      .sort((a, b) => new Date(`${b.date}T${b.time}`).getTime() - new Date(`${a.date}T${a.time}`).getTime());
  }

  let { data, error } = await supabase
    .from('appointments')
    .select(getActiveAppointmentSelectColumns())
    .eq('patient_id', patientId)
    .order('date', { ascending: false })
    .order('time', { ascending: false });

  if (error && supportsCreatedByNameColumn && isMissingCreatedByNameColumnError(error)) {
    supportsCreatedByNameColumn = false;
    const retry = await supabase
      .from('appointments')
      .select(APPOINTMENT_SELECT_BASE as AppointmentSelectLiteral)
      .eq('patient_id', patientId)
      .order('date', { ascending: false })
      .order('time', { ascending: false });
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    console.error(`Error fetching appointments for patient (${patientId}):`, { message: error.message, details: error.details, hint: error.hint, code: error.code });
    throw error;
  }
  return data ? data.map(mapAppointmentRowToAppointment) : [];
}

function notifyAppointmentsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('clinic:appointments-updated'));
  }
}

function isMissingCreatedByNameColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code || '';
  const msg = (error.message || '').toLowerCase();
  return (
    (code === 'PGRST204' || code === '42703' || msg.includes('schema cache') || msg.includes('does not exist')) &&
    msg.includes('created_by_name')
  );
}

async function resolveStaffNameForNewAppointment(explicitStaffName?: string): Promise<string | undefined> {
  const trimmed = explicitStaffName?.trim();
  if (trimmed) return trimmed;
  if (!isSupabaseConfigured || !supabase) return undefined;

  try {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error) {
      if (isInvalidRefreshTokenError(error)) {
        clearBrowserSupabaseAuthCookies();
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      }
      return undefined;
    }
    return getUserDisplayName(user) || undefined;
  } catch (error) {
    if (isInvalidRefreshTokenError(error)) {
      clearBrowserSupabaseAuthCookies();
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    }
    return undefined;
  }
}

export async function addAppointment(
  appointmentData: Omit<Appointment, 'id' | 'createdAt' | 'patientName' | 'patientPhone' | 'status'> & {
    status?: AppointmentStatus;
  }
): Promise<Appointment> {
  const normalizedStatus = normalizeAppointmentStatus(appointmentData.status);
  const staffName = await resolveStaffNameForNewAppointment(appointmentData.staffName);

  if (!isSupabaseConfigured || !supabase) {
    const patients = loadMockPatients();
    const patient = patients.find(p => p.id === appointmentData.patientId);
    const newAppointment: Appointment = {
      id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `appt-${Date.now()}`,
      patientId: appointmentData.patientId,
      patientName: patient?.name || 'اسم غير معروف',
      patientPhone: patient?.phone || undefined,
      date: appointmentData.date,
      time: appointmentData.time,
      type: appointmentData.type || 'غير محدد',
      staffName,
      status: normalizedStatus,
      notes: appointmentData.notes || undefined,
      createdAt: new Date().toISOString(),
    };
    saveMockAppointments([newAppointment, ...loadMockAppointments()]);
    notifyAppointmentsUpdated();
    return newAppointment;
  }

  const appointmentToInsert: Database['public']['Tables']['appointments']['Insert'] = {
    patient_id: appointmentData.patientId,
    date: appointmentData.date,
    time: appointmentData.time,
    type: appointmentData.type,
    status: normalizedStatus,
    notes: appointmentData.notes,
    ...(staffName ? { created_by_name: staffName } : {}),
  };

  let { data, error } = await supabase
    .from('appointments')
    .insert(appointmentToInsert)
    .select(getActiveAppointmentSelectColumns())
    .single();

  if (error && 'created_by_name' in appointmentToInsert && isMissingCreatedByNameColumnError(error)) {
    supportsCreatedByNameColumn = false;
    console.warn('[Clinic] Column created_by_name is not added in Supabase yet; retrying appointment insert without created_by_name.');
    const { created_by_name: _ignored, ...fallbackInsert } = appointmentToInsert;
    const retryRes = await supabase
      .from('appointments')
      .insert(fallbackInsert)
      .select(APPOINTMENT_SELECT_BASE as AppointmentSelectLiteral)
      .single();
    data = retryRes.data;
    error = retryRes.error;
  }

  if (error) {
    console.error('Error adding appointment:', { message: error.message, details: error.details, hint: error.hint, code: error.code }, 'Input data:', appointmentToInsert);
    throw error;
  }
  const created = mapAppointmentRowToAppointment(data);
  notifyAppointmentsUpdated();
  return created;
}

export async function updateAppointment(
  id: string,
  appointmentData: Partial<Omit<Appointment, 'id' | 'createdAt' | 'patientName' | 'patientPhone'>>
): Promise<Appointment | null> {
  if (!isSupabaseConfigured || !supabase) {
    const appointments = loadMockAppointments();
    const idx = appointments.findIndex(a => a.id === id);
    if (idx === -1) return null;
    const patients = loadMockPatients();
    const targetPatientId = appointmentData.patientId ?? appointments[idx].patientId;
    const patient = patients.find(p => p.id === targetPatientId);
    const updated: Appointment = {
      ...appointments[idx],
      ...appointmentData,
      status:
        appointmentData.status !== undefined
          ? normalizeAppointmentStatus(appointmentData.status)
          : normalizeAppointmentStatus(appointments[idx].status),
      patientName: patient?.name || appointments[idx].patientName,
      patientPhone: patient?.phone || appointments[idx].patientPhone,
    };
    const next = [...appointments];
    next[idx] = updated;
    saveMockAppointments(next);
    notifyAppointmentsUpdated();
    return updated;
  }

  const appointmentToUpdate: Database['public']['Tables']['appointments']['Update'] = {};
  if (appointmentData.patientId !== undefined) appointmentToUpdate.patient_id = appointmentData.patientId;
  if (appointmentData.date !== undefined) appointmentToUpdate.date = appointmentData.date;
  if (appointmentData.time !== undefined) appointmentToUpdate.time = appointmentData.time;
  if (appointmentData.type !== undefined) appointmentToUpdate.type = appointmentData.type;
  if (appointmentData.status !== undefined) {
    appointmentToUpdate.status = normalizeAppointmentStatus(appointmentData.status);
  }
  if (appointmentData.notes !== undefined) appointmentToUpdate.notes = appointmentData.notes;
  if (appointmentData.staffName !== undefined) {
    appointmentToUpdate.created_by_name = appointmentData.staffName.trim() || null;
  }

  let { data, error } = await supabase
    .from('appointments')
    .update(appointmentToUpdate)
    .eq('id', id)
    .select(getActiveAppointmentSelectColumns())
    .single();

  if (error && 'created_by_name' in appointmentToUpdate && isMissingCreatedByNameColumnError(error)) {
    supportsCreatedByNameColumn = false;
    console.warn('[Clinic] Column created_by_name is not added in Supabase yet; retrying appointment update without created_by_name.');
    const { created_by_name: _ignored, ...fallbackUpdate } = appointmentToUpdate;
    const retryRes = await supabase
      .from('appointments')
      .update(fallbackUpdate)
      .eq('id', id)
      .select(APPOINTMENT_SELECT_BASE as AppointmentSelectLiteral)
      .single();
    data = retryRes.data;
    error = retryRes.error;
  }

  if (error) {
    console.error(`Error updating appointment (${id}):`, { message: error.message, details: error.details, hint: error.hint, code: error.code }, 'Update data:', appointmentToUpdate);
    throw error;
  }
  const updated = data ? mapAppointmentRowToAppointment(data) : null;
  if (updated) {
    notifyAppointmentsUpdated();
  }
  return updated;
}

export async function deleteAppointment(id: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase) {
    saveMockAppointments(loadMockAppointments().filter(a => a.id !== id));
    notifyAppointmentsUpdated();
    return;
  }

  const { error } = await supabase
    .from('appointments')
    .delete()
    .eq('id', id);

  if (error) {
    console.error(`Error deleting appointment (${id}):`, { message: error.message, details: error.details, hint: error.hint, code: error.code });
    throw error; // Throw error to indicate failure
  }
  notifyAppointmentsUpdated();
}

const PATIENT_IMAGES_BUCKET = 'patient-images';

// Supabase storage for image upload (Private Bucket — stores stable relative path like "public/...")
export async function uploadPatientImage(file: File, identifier?: string): Promise<string> {
  const processedFile = await compressImageToWebP(file, 1200, 0.8);

  if (!isSupabaseConfigured || !supabase) {
    if (typeof FileReader !== 'undefined') {
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.readAsDataURL(processedFile);
      });
    }
    return `https://placehold.co/400x400?text=${encodeURIComponent(processedFile.name)}`;
  }

  const fileExt =
    processedFile.type === 'image/webp'
      ? 'webp'
      : processedFile.name.split('.').pop() || 'webp';
  const uniqueFilePrefix = identifier || crypto.randomUUID();
  const uniqueSuffix = Math.random().toString(36).slice(2, 7);
  const fileName = `${uniqueFilePrefix}-${Date.now()}-${uniqueSuffix}.${fileExt}`;
  const filePath = `public/${fileName}`;

  const { data, error: uploadError } = await supabase.storage
    .from(PATIENT_IMAGES_BUCKET)
    .upload(filePath, processedFile, {
      contentType: processedFile.type || 'image/webp',
    });

  if (uploadError) {
    console.error(
      'Error uploading image to Supabase Storage:',
      { message: uploadError.message, name: (uploadError as any).name, status: (uploadError as any).status },
      'File path:',
      filePath
    );
    throw uploadError;
  }

  // Store the canonical storage path (e.g. "public/...") in DB instead of a public or expiring URL
  return data.path || filePath;
}

interface CachedSignedUrl {
  signedUrl: string;
  expiresAt: number;
}

const SIGNED_URL_EXPIRY_BUFFER_MS = 60_000;
const signedUrlCache = new Map<string, CachedSignedUrl>();

function getValidCachedSignedUrl(storagePath: string): string | null {
  const cached = signedUrlCache.get(storagePath);
  if (!cached) return null;
  if (Date.now() >= cached.expiresAt - SIGNED_URL_EXPIRY_BUFFER_MS) {
    signedUrlCache.delete(storagePath);
    return null;
  }
  return cached.signedUrl;
}

export function getCachedPatientImageUrls(
  urlsOrPaths: string[] | null | undefined
): { cachedMap: Record<string, string>; hasMissing: boolean } {
  const cachedMap: Record<string, string> = {};
  if (!urlsOrPaths || urlsOrPaths.length === 0) {
    return { cachedMap, hasMissing: false };
  }

  let hasMissing = false;
  const uniqueItems = Array.from(new Set(urlsOrPaths.filter(Boolean)));

  for (const item of uniqueItems) {
    if (item.startsWith('data:') || item.startsWith('blob:')) {
      cachedMap[item] = item;
      continue;
    }

    const storagePath = getStoragePathFromUrl(item, PATIENT_IMAGES_BUCKET);
    if (!storagePath || !isSupabaseConfigured || !supabase) {
      if (isDisplayableImageSrc(item)) {
        cachedMap[item] = item;
      }
      continue;
    }

    const cachedSignedUrl = getValidCachedSignedUrl(storagePath);
    if (cachedSignedUrl) {
      cachedMap[item] = cachedSignedUrl;
    } else {
      hasMissing = true;
    }
  }

  return { cachedMap, hasMissing };
}

/**
 * Resolves an array of stored patient image references (either "public/..." paths
 * or legacy full Supabase URLs) into temporary Signed URLs for display/preview,
 * reusing cached Signed URLs until close to expiration.
 * Never mutates the underlying database values.
 */
export async function resolvePatientImageUrls(
  urlsOrPaths: string[] | null | undefined,
  expiresInSeconds = 3600
): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};
  if (!urlsOrPaths || urlsOrPaths.length === 0) return resolved;

  const uniqueItems = Array.from(new Set(urlsOrPaths.filter(Boolean)));
  const pathToOriginalItems = new Map<string, string[]>();

  for (const item of uniqueItems) {
    if (item.startsWith('data:') || item.startsWith('blob:')) {
      resolved[item] = item;
      continue;
    }

    const storagePath = getStoragePathFromUrl(item, PATIENT_IMAGES_BUCKET);
    if (!storagePath) {
      if (isDisplayableImageSrc(item)) {
        resolved[item] = item;
      }
      continue;
    }

    if (!isSupabaseConfigured || !supabase) {
      if (isDisplayableImageSrc(item)) {
        resolved[item] = item;
      }
      continue;
    }

    const cachedSignedUrl = getValidCachedSignedUrl(storagePath);
    if (cachedSignedUrl) {
      resolved[item] = cachedSignedUrl;
      continue;
    }

    const existing = pathToOriginalItems.get(storagePath) || [];
    existing.push(item);
    pathToOriginalItems.set(storagePath, existing);
  }

  const pathsToSign = Array.from(pathToOriginalItems.keys());
  if (pathsToSign.length === 0 || !supabase) {
    return resolved;
  }

  const { data, error } = await supabase.storage
    .from(PATIENT_IMAGES_BUCKET)
    .createSignedUrls(pathsToSign, expiresInSeconds);

  if (error) {
    console.error('Error creating signed URLs for patient images:', error);
    return resolved;
  }

  const expiresAt = Date.now() + expiresInSeconds * 1000;
  if (data) {
    for (const entry of data) {
      if (entry.path && entry.signedUrl && !entry.error) {
        signedUrlCache.set(entry.path, {
          signedUrl: entry.signedUrl,
          expiresAt,
        });
        const originals = pathToOriginalItems.get(entry.path) || [];
        for (const orig of originals) {
          resolved[orig] = entry.signedUrl;
        }
      } else if (entry.error) {
        console.warn('Failed to sign patient image path:', entry.path, entry.error);
      }
    }
  }

  return resolved;
}

/**
 * Deletes an image object from the private Supabase Storage bucket using either
 * its stored relative path ("public/...") or a legacy full URL.
 */
export async function deletePatientImageFromStorage(urlOrPath: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return true;

  const storagePath = getStoragePathFromUrl(urlOrPath, PATIENT_IMAGES_BUCKET);
  if (!storagePath) return true;

  signedUrlCache.delete(storagePath);

  const { error } = await supabase.storage
    .from(PATIENT_IMAGES_BUCKET)
    .remove([storagePath]);

  if (error) {
    console.error('Error deleting image from Supabase Storage:', error, storagePath);
    return false;
  }

  return true;
}
