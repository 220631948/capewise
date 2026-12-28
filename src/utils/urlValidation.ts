/**
 * ============================================================
 * FILE: src/utils/urlValidation.ts
 * PURPOSE:
 *   Shared parsed-URL validation and sanitization helpers used by
 *   storage providers, Maps XHR diagnostics, and annotation image
 *   rendering/editing to replace fragile substring host checks and
 *   block untrusted image URLs.
 *
 * RESPONSIBILITIES:
 *   - Validate Azure Blob Storage hostnames (*.blob.core.windows.net)
 *   - Validate Google APIs hostnames (googleapis.com / *.googleapis.com)
 *   - Sanitize annotation image URLs to trusted HTTPS storage hosts only
 *
 * ARCHITECTURE ROLE:
 *   Pure browser- and Node-safe utility module consumed by
 *   azureStorageProvider.ts, mapsDiagnostics.ts, AnnotationEditor.tsx,
 *   and AnnotationCard.tsx.
 *
 * KEY ELEMENTS:
 *   - isAzureBlobStorageUrl(input): boolean
 *   - isGoogleApisUrl(input, base?): boolean
 *   - sanitizeAnnotationImageUrl(raw): string | null
 *
 * DEPENDENCIES:
 *   - Standard WHATWG URL parser (globalThis.URL)
 *
 * DATA FLOW:
 *   Input:  Raw URL string (and optional base origin for relative XHR URLs)
 *   Output: Strict boolean host classification or canonical HTTPS URL / null
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to close CodeQL alerts #107, #117, #118, and #670
 *     by enforcing parsed URL hostname and protocol checks.
 *
 * AI AGENT NOTES:
 *   - Never fall back to substring matching (.includes()) on raw URL strings.
 *   - Always fail closed (false / null) on malformed URLs or unexpected schemes.
 * ============================================================
 */

const AZURE_BLOB_SUFFIX = '.blob.core.windows.net';
const GOOGLE_APIS_HOST = 'googleapis.com';
const GOOGLE_APIS_SUFFIX = '.googleapis.com';
const TRUSTED_GOOGLE_STORAGE_HOSTS = new Set<string>([
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
]);

function isAzureBlobHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized.endsWith(AZURE_BLOB_SUFFIX) &&
    normalized.length > AZURE_BLOB_SUFFIX.length &&
    !normalized.startsWith('.') &&
    !normalized.includes('..')
  );
}

/**
 * Returns true iff `input` parses as an absolute HTTP(S) URL whose
 * hostname is a subdomain of `.blob.core.windows.net`.
 */
export function isAzureBlobStorageUrl(input: string): boolean {
  if (typeof input !== 'string') return false;
  const trimmed = input.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    return isAzureBlobHostname(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Returns true iff `input` (optionally resolved against `base`) parses as an
 * HTTP(S) URL whose hostname is `googleapis.com` or a subdomain of
 * `.googleapis.com`.
 */
export function isGoogleApisUrl(input: string, base?: string): boolean {
  if (typeof input !== 'string') return false;
  const trimmed = input.trim();
  if (!trimmed) return false;
  try {
    const parsed = base ? new URL(trimmed, base) : new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return (
      host === GOOGLE_APIS_HOST ||
      (host.endsWith(GOOGLE_APIS_SUFFIX) &&
        host.length > GOOGLE_APIS_SUFFIX.length &&
        !host.startsWith('.') &&
        !host.includes('..'))
    );
  } catch {
    return false;
  }
}

/**
 * Validates and canonicalizes an annotation image URL.
 * Requires `https:`, rejects relative or same-origin URLs and embedded
 * credentials, and allows only trusted storage hosts
 * (`firebasestorage.googleapis.com`, `storage.googleapis.com`, and
 * `*.blob.core.windows.net`). Returns `null` for any disallowed or malformed URL.
 */
export function sanitizeAnnotationImageUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (!TRUSTED_GOOGLE_STORAGE_HOSTS.has(host) && !isAzureBlobHostname(host)) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}
