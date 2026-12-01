
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Extracts the storage path inside a Supabase bucket from either:
 * - a full Supabase Storage URL (public, signed, or authenticated)
 * - or a direct relative storage path like "public/image.webp"
 */
export function getStoragePathFromUrl(urlOrPath: string, bucketName = 'patient-images'): string | null {
  if (!urlOrPath) return null;
  const trimmed = urlOrPath.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return null;
  }

  // Handle direct relative storage path (e.g. "public/patient-123.webp" or "/patient-images/public/...")
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    const withoutLeadingSlashes = trimmed.replace(/^\/+/, '');
    if (withoutLeadingSlashes.startsWith(`${bucketName}/`)) {
      return withoutLeadingSlashes.slice(bucketName.length + 1) || null;
    }
    return withoutLeadingSlashes;
  }

  try {
    const url = new URL(trimmed);
    const pathParts = url.pathname.split('/');
    const bucketIndex = pathParts.indexOf(bucketName);

    if (bucketIndex !== -1 && bucketIndex + 1 < pathParts.length) {
      return decodeURIComponent(pathParts.slice(bucketIndex + 1).join('/'));
    }

    return null;
  } catch (error) {
    console.error("Error parsing URL to get storage path:", urlOrPath, error);
    return null;
  }
}

export function isDisplayableImageSrc(src?: string | null): boolean {
  if (!src) return false;
  return (
    src.startsWith('https://') ||
    src.startsWith('http://') ||
    src.startsWith('data:') ||
    src.startsWith('blob:') ||
    src.startsWith('/')
  );
}

/**
 * Compresses and resizes an image File in the browser to WebP format.
 * Falls back to the original file if running outside a browser or on error.
 */
export async function compressImageToWebP(
  file: File,
  maxWidth = 1200,
  quality = 0.8
): Promise<File> {
  if (typeof window === 'undefined' || !file.type.startsWith('image/')) {
    return file;
  }

  try {
    const imageBitmap = await createImageBitmap(file);
    const originalWidth = imageBitmap.width;
    const scale = originalWidth > maxWidth ? maxWidth / originalWidth : 1;
    const targetWidth = Math.max(1, Math.round(originalWidth * scale));
    const targetHeight = Math.max(1, Math.round(imageBitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      imageBitmap.close();
      return file;
    }

    ctx.drawImage(imageBitmap, 0, 0, targetWidth, targetHeight);
    imageBitmap.close();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', quality)
    );

    if (!blob || blob.size === 0 || blob.type !== 'image/webp') {
      return file;
    }

    if (file.type === 'image/webp' && originalWidth <= maxWidth && blob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^/.]+$/, '');
    return new File([blob], `${baseName}.webp`, { type: 'image/webp' });
  } catch (error) {
    console.warn('Image compression failed, uploading original file:', error);
    return file;
  }
}

/**
 * Formats a Jordanian phone number into international WhatsApp format without "+" or spaces:
 * - "07XXXXXXXX" or "7XXXXXXXX" -> "9627XXXXXXXX"
 * - "+962..." / "00962..." / "962..." -> "962..."
 * Returns null if the number is missing or invalid.
 */
export function formatJordanPhoneForWhatsApp(phone?: string | null): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, '');
  if (!digits) return null;

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  if (digits.startsWith('9620') && digits.length >= 12) {
    digits = `962${digits.slice(4)}`;
  }

  if (digits.startsWith('962')) {
    return digits.length >= 11 && digits.length <= 13 ? digits : null;
  }

  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 10) {
    return `962${digits.slice(1)}`;
  }

  if (digits.startsWith('7') && digits.length === 9) {
    return `962${digits}`;
  }

  return null;
}

/**
 * Formats a Jordanian phone number into local 10-digit display format (07XXXXXXXX):
 * - "+962791131425", "00962791131425", "962791131425", "9620791131425" -> "0791131425"
 * - "0791131425" (with or without spaces/dashes) -> "0791131425"
 * - Bare 9-digit Jordanian mobile "791131425" -> "0791131425"
 * - Non-Jordanian international numbers (e.g. "+971501234567") -> kept as-is
 */
export function formatJordanLocalPhone(phone?: string | null): string {
  if (!phone) return '';
  const trimmed = phone.trim();
  if (!trimmed) return '';

  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return trimmed;

  if (digits.startsWith('00962')) {
    const rest = digits.slice(5);
    if (/^7\d{8}$/.test(rest)) return `0${rest}`;
    if (/^07\d{8}$/.test(rest)) return rest;
    return trimmed;
  }

  if (digits.startsWith('962')) {
    const rest = digits.slice(3);
    if (/^7\d{8}$/.test(rest)) return `0${rest}`;
    if (/^07\d{8}$/.test(rest)) return rest;
    return trimmed;
  }

  if (/^07\d{8}$/.test(digits)) {
    return digits;
  }

  if (!trimmed.startsWith('+') && !digits.startsWith('00') && /^7\d{8}$/.test(digits)) {
    return `0${digits}`;
  }

  return trimmed;
}

/**
 * Builds a clean `tel:` href from a patient phone number using local Jordanian formatting when applicable.
 * Returns null if the number has fewer than 3 digits.
 */
export function buildPhoneTelHref(phone?: string | null): string | null {
  const formatted = formatJordanLocalPhone(phone);
  if (!formatted) return null;

  const cleaned = formatted.replace(/[^\d+]/g, '');
  const digitsOnly = cleaned.replace(/\D/g, '');
  if (digitsOnly.length < 3) return null;

  return `tel:${cleaned}`;
}

export interface BuildWhatsAppUrlParams {
  phone?: string | null;
  patientName?: string;
  appointmentDate?: string;
  appointmentTime?: string;
  sessionType?: string;
  customMessage?: string;
}

/**
 * Builds a direct https://wa.me/<phone>?text=<encodedMessage> link with a clean Arabic reminder or contact message.
 * Returns null if the phone number cannot be formatted to a valid Jordanian number.
 */
export function buildWhatsAppUrl({
  phone,
  patientName,
  appointmentDate,
  appointmentTime,
  sessionType,
  customMessage,
}: BuildWhatsAppUrlParams): string | null {
  const formattedPhone = formatJordanPhoneForWhatsApp(phone);
  if (!formattedPhone) return null;

  const recipient = patientName?.trim() || 'مريضنا الكريم';
  let message = customMessage?.trim();

  if (!message) {
    if (appointmentDate || appointmentTime || sessionType) {
      const lines = [`مرحباً ${recipient}، نود تذكيرك بموعدك في العيادة:`];
      if (appointmentDate) lines.push(`التاريخ: ${appointmentDate}`);
      if (appointmentTime) lines.push(`الوقت: ${appointmentTime}`);
      if (sessionType) lines.push(`نوع الجلسة: ${sessionType}`);
      lines.push('نرجو التواصل معنا في حال الرغبة بتعديل الموعد. نتمنى لك دوام الصحة والعافية.');
      message = lines.join('\n');
    } else {
      message = `مرحباً ${recipient}، نتواصل معك من العيادة بخصوص متابعتك الطبية.`;
    }
  }

  return `https://wa.me/${formattedPhone}?text=${encodeURIComponent(message)}`;
}

/**
 * Validates that a patient age is a finite positive number (> 0).
 * Returns null when missing, null, undefined, 0, or non-numeric.
 */
export function getValidPatientAge(age: unknown): number | null {
  if (age === null || age === undefined || age === '') {
    return null;
  }
  const numericAge = typeof age === 'number' ? age : Number(String(age).trim());
  if (!Number.isFinite(numericAge) || numericAge <= 0) {
    return null;
  }
  return numericAge;
}

/**
 * Formats patient age in Arabic:
 * - Valid age > 0: "<age> سنوات" for 3..10, "<age> سنة" otherwise (or raw number if includeUnit = false)
 * - Missing / null / undefined / 0: "" (empty string)
 */
export function formatPatientAge(age: unknown, includeUnit = true): string {
  const validAge = getValidPatientAge(age);
  if (validAge === null) {
    return '';
  }
  if (!includeUnit) {
    return String(validAge);
  }
  const unit = validAge >= 3 && validAge <= 10 ? 'سنوات' : 'سنة';
  return `${validAge} ${unit}`;
}

const ARABIC_INDIC_DIGITS_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

/**
 * Converts Arabic-Indic and Persian digits into standard ASCII digits (0-9).
 */
export function normalizeSearchDigits(value: string): string {
  if (!value) return '';
  return value.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_DIGITS_MAP[ch] ?? ch);
}

/**
 * Sanitizes a user search term before interpolating it into a PostgREST `.or(...)` filter string
 * so commas, parentheses, wildcards, quotes, or backslashes cannot break query syntax.
 */
export function sanitizeSearchTermForPostgrest(searchTerm: string): string {
  return searchTerm
    .trim()
    .replace(/[,()%*\\"';{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts normalized phone digit variants from a search query so searching by
 * local format (079...), international format (+96279... / 0096279... / 96279...),
 * bare core digits (79...), or formatted digits with spaces/dashes/Arabic numerals
 * matches records regardless of whether the DB stores +9627XXXXXXXX or 07XXXXXXXX.
 */
export function extractPhoneSearchVariants(rawSearch: string): string[] {
  const normalized = normalizeSearchDigits(rawSearch).trim();
  const digits = normalized.replace(/\D/g, '');
  if (digits.length < 2) {
    return [];
  }

  const variants = new Set<string>([digits]);

  const addJordanCoreVariants = (core: string, includeBareCoreAlways: boolean) => {
    if (!core) return;
    if (core.length >= 2) {
      variants.add(`0${core}`);
      variants.add(`962${core}`);
      if (includeBareCoreAlways || core.length >= 6) {
        variants.add(core);
      }
    } else if (core === '7') {
      variants.add('07');
      variants.add('9627');
    }
  };

  if (digits.startsWith('00962')) {
    let rest = digits.slice(5);
    if (rest.startsWith('0')) rest = rest.slice(1);
    addJordanCoreVariants(rest, false);
  } else if (digits.startsWith('962')) {
    let rest = digits.slice(3);
    if (rest.startsWith('0')) rest = rest.slice(1);
    addJordanCoreVariants(rest, false);
  } else if (digits.startsWith('0')) {
    const withoutZero = digits.replace(/^0+/, '');
    addJordanCoreVariants(withoutZero, false);
  } else if (digits.startsWith('7')) {
    addJordanCoreVariants(digits, true);
  }

  // Always include the core 9-digit Jordanian mobile number if the input ends with 7XXXXXXXX
  if (digits.length >= 9) {
    const last9 = digits.slice(-9);
    if (/^7\d{8}$/.test(last9)) {
      variants.add(last9);
      variants.add(`0${last9}`);
      variants.add(`962${last9}`);
    }
  }

  return Array.from(variants);
}

/**
 * Builds a safe PostgREST `.or(...)` filter clause matching patient `name` or `phone`
 * across raw input and normalized phone variants. Returns null when query is empty after sanitization.
 */
export function buildPatientSearchOrFilter(rawSearch: string): string | null {
  const cleanSearch = sanitizeSearchTermForPostgrest(rawSearch);
  const phoneVariants = extractPhoneSearchVariants(rawSearch);

  if (!cleanSearch && phoneVariants.length === 0) {
    return null;
  }

  const clauses: string[] = [];
  if (cleanSearch) {
    clauses.push(`name.ilike.%${cleanSearch}%`);
  }

  const seenPhoneTerms = new Set<string>();
  const addPhoneTerm = (term: string) => {
    const sanitized = sanitizeSearchTermForPostgrest(term);
    if (!sanitized || seenPhoneTerms.has(sanitized)) return;
    seenPhoneTerms.add(sanitized);
    clauses.push(`phone.ilike.%${sanitized}%`);
  };

  if (cleanSearch) {
    addPhoneTerm(cleanSearch);
  }
  for (const variant of phoneVariants) {
    addPhoneTerm(variant);
  }

  return clauses.length > 0 ? clauses.join(',') : null;
}

/**
 * Matches a patient/appointment record against a search query by name or phone
 * across all Jordanian and international phone formats.
 */
export function doesPatientMatchSearch(
  patient: { name?: string | null; phone?: string | null },
  rawSearch: string
): boolean {
  const trimmed = rawSearch.trim();
  if (!trimmed) return true;

  const normalizedQuery = normalizeSearchDigits(trimmed).toLowerCase();
  const name = (patient.name || '').toLowerCase();
  const rawPhone = (patient.phone || '').trim();
  const normalizedPhone = normalizeSearchDigits(rawPhone).toLowerCase();
  const localPhone = formatJordanLocalPhone(rawPhone).toLowerCase();

  if (
    name.includes(normalizedQuery) ||
    normalizedPhone.includes(normalizedQuery) ||
    localPhone.includes(normalizedQuery)
  ) {
    return true;
  }

  const phoneDigits = normalizedPhone.replace(/\D/g, '');
  if (!phoneDigits) return false;

  const storedVariants = new Set<string>([phoneDigits]);
  const localDigits = formatJordanLocalPhone(rawPhone).replace(/\D/g, '');
  if (localDigits) storedVariants.add(localDigits);
  const intlDigits = formatJordanPhoneForWhatsApp(rawPhone);
  if (intlDigits) storedVariants.add(intlDigits);

  const searchVariants = extractPhoneSearchVariants(trimmed);
  for (const searchVariant of searchVariants) {
    for (const storedVariant of storedVariants) {
      if (storedVariant.includes(searchVariant)) {
        return true;
      }
    }
  }

  return false;
}
