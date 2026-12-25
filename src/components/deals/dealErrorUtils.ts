/**
 * ============================================================
 * FILE: src/components/deals/dealErrorUtils.ts
 * PURPOSE:
 *   Plain-language error message formatter for deal creation and
 *   pipeline stage mutations. Prevents raw stack traces, internal
 *   Firestore error codes, or database prefixes from reaching UI alerts
 *   and toasts.
 *
 * RESPONSIBILITIES:
 *   - Normalize unknown caught errors into plain-language strings
 *   - Strip stack frames and Firebase/Firestore internal prefixes
 *   - Map common Firestore error codes to actionable user guidance
 *
 * ARCHITECTURE ROLE:
 *   Shared helper consumed by AddDealDialog, DealsPage, and MapPage's
 *   intersect deal handler.
 *
 * KEY ELEMENTS:
 *   - formatDealErrorMessage(err, fallback)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript utility)
 *
 * DATA FLOW:
 *   Input: unknown error + plain-language fallback string
 *   Output: safe, user-facing plain-language error string
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created to ensure consistent plain-language error copy
 *     across AddDealDialog, DealsPage, and MapPage deal mutations.
 *
 * AI AGENT NOTES:
 *   - Never return raw stack traces or internal Firestore/Firebase codes.
 * ============================================================
 */

const FIRESTORE_CODE_MESSAGES: Array<{ pattern: RegExp; message: string }> = [
  {
    pattern: /\bpermission[-_ ]denied\b|missing or insufficient permissions/i,
    message: 'You do not have permission to save this deal. Check your workspace access and try again.',
  },
  {
    pattern: /\bunauthenticated\b|auth\/(user-token-expired|invalid-user-token|requires-recent-login)/i,
    message: 'Your session has expired. Please sign in again and retry.',
  },
  {
    pattern: /\b(unavailable|network-request-failed|failed to fetch)\b/i,
    message: 'The service is temporarily unavailable. Check your connection and try again.',
  },
  {
    pattern: /\bdeadline[-_ ]exceeded\b/i,
    message: 'The request timed out before saving. Please try again.',
  },
  {
    pattern: /\bresource[-_ ]exhausted\b/i,
    message: 'The service is currently busy. Please wait a moment and try again.',
  },
];

/**
 * Converts an unknown mutation error into a concise, plain-language message
 * suitable for inline alerts and destructive toasts.
 */
export function formatDealErrorMessage(err: unknown, fallback: string): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : '';

  if (!raw || !raw.trim()) {
    return fallback;
  }

  // Drop any stack trace lines if accidentally embedded in the message
  const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? '';
  if (!firstLine || /^\s*at\s+\S+/.test(firstLine)) {
    return fallback;
  }

  for (const { pattern, message } of FIRESTORE_CODE_MESSAGES) {
    if (pattern.test(firstLine)) {
      return message;
    }
  }

  // Strip internal Firebase/Firestore error prefixes and trailing "(code)" tags
  const cleaned = firstLine
    .replace(/^FirebaseError:\s*/i, '')
    .replace(/^FirestoreError:\s*/i, '')
    .replace(/\s*\([a-z0-9_-]+\/[a-z0-9_-]+\)\.?$/i, '')
    .replace(/\s*\((permission-denied|unavailable|deadline-exceeded|unauthenticated|internal|unknown|aborted|cancelled)\)\.?$/i, '')
    .trim();

  if (!cleaned) {
    return fallback;
  }

  return cleaned;
}
