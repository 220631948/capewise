/**
 * ============================================================
 * FILE: src/lib/supportTickets.ts
 * PURPOSE:
 *   Shared schema, validation, sanitization, and URL query-parameter helpers
 *   for CapeWise support ticket intake. Used by both the Express backend
 *   (POST /api/support/tickets) and frontend surfaces (SupportPage,
 *   RightDetailDrawer, ProfilePage).
 *
 * RESPONSIBILITIES:
 *   - Define canonical support ticket categories and user-facing labels
 *   - Sanitize control characters and enforce field length caps
 *   - Validate email address, category, and message body consistently
 *   - Build and parse /support URL query parameters for workspace prefill
 *
 * ARCHITECTURE ROLE:
 *   Pure shared utility module with zero framework or runtime side effects;
 *   safe to import from server.ts, React pages, and node:test suites.
 *
 * KEY ELEMENTS:
 *   - SUPPORT_TICKET_CATEGORIES, SUPPORT_CATEGORY_OPTIONS
 *   - sanitizeSupportText, isValidSupportEmail, validateSupportTicketPayload
 *   - buildSupportUrl, parseSupportSearchParams
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / standard URLSearchParams)
 *
 * DATA FLOW:
 *   Input: raw request payloads or URL query strings
 *   Output: validated/sanitized ticket records or prefill parameters
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to back persistent support ticket intake and
 *     prefilled parcel-issue links from RightDetailDrawer.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of Express, Firebase, or React imports so it can
 *     be shared across client, server, and unit tests.
 *   - Never invent SLA guarantees, response times, or phone numbers in labels.
 * ============================================================
 */

export const SUPPORT_TICKET_CATEGORIES = [
  'general_question',
  'parcel_data_issue',
  'account_deletion',
  'popia_paia_request',
] as const;

export type SupportTicketCategory = (typeof SUPPORT_TICKET_CATEGORIES)[number];

export interface SupportCategoryOption {
  value: SupportTicketCategory;
  label: string;
  hint: string;
}

export const SUPPORT_CATEGORY_OPTIONS: readonly SupportCategoryOption[] = [
  {
    value: 'general_question',
    label: 'General question',
    hint: 'Product questions, workspace access, billing enquiries, or feature requests.',
  },
  {
    value: 'parcel_data_issue',
    label: 'Parcel data issue',
    hint: 'Report an incorrect valuation, zoning code, erf number, or parcel boundary.',
  },
  {
    value: 'account_deletion',
    label: 'Account deletion',
    hint: 'Request removal of your Firebase Auth profile, saved maps, bookmarks, and uploads.',
  },
  {
    value: 'popia_paia_request',
    label: 'POPIA or PAIA request',
    hint: 'Submit a South African data access, correction, or statutory information enquiry.',
  },
] as const;

export const SUPPORT_TICKET_STATUSES = [
  'open',
  'in_progress',
  'resolved',
  'closed',
] as const;

export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];

export interface SupportTicketSummary {
  id: string;
  referenceId: string;
  category: SupportTicketCategory;
  status: string;
  erfNumber: string | null;
  suburb: string | null;
  source: string;
  receiptSent: boolean;
  createdAt: string | null;
}

export function getSupportCategoryLabel(category: string): string {
  return (
    SUPPORT_CATEGORY_OPTIONS.find((opt) => opt.value === category)?.label ??
    'Support request'
  );
}

export function getSupportStatusLabel(status: string): string {
  switch (status.trim().toLowerCase()) {
    case 'open':
      return 'Open';
    case 'in_progress':
      return 'In progress';
    case 'resolved':
      return 'Resolved';
    case 'closed':
      return 'Closed';
    default:
      return 'Open';
  }
}

export const SUPPORT_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function sanitizeSupportText(value: unknown, maxLength: number): string {
  const raw = String(value ?? '');
  let cleaned = '';
  for (let i = 0; i < raw.length && cleaned.length < maxLength; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += raw[i];
    }
  }
  return cleaned;
}

export function isValidSupportEmail(email: string): boolean {
  return SUPPORT_EMAIL_REGEX.test(email.trim());
}

export function isSupportTicketCategory(value: string): value is SupportTicketCategory {
  return (SUPPORT_TICKET_CATEGORIES as readonly string[]).includes(value);
}

export interface SanitizedSupportTicketInput {
  email: string;
  category: SupportTicketCategory;
  message: string;
  erfNumber: string | null;
  suburb: string | null;
  source: string;
}

export type SupportTicketValidationResult =
  | { ok: true; data: SanitizedSupportTicketInput }
  | {
      ok: false;
      field: 'email' | 'category' | 'message';
      code: 'INVALID_SUPPORT_EMAIL' | 'INVALID_SUPPORT_CATEGORY' | 'INVALID_SUPPORT_MESSAGE';
      error: string;
    };

export function validateSupportTicketPayload(
  raw: Record<string, unknown> | null | undefined,
): SupportTicketValidationResult {
  const input = raw && typeof raw === 'object' ? raw : {};

  const email = sanitizeSupportText(input.email, 254).trim().toLowerCase();
  if (!isValidSupportEmail(email)) {
    return {
      ok: false,
      field: 'email',
      code: 'INVALID_SUPPORT_EMAIL',
      error: 'A valid email address is required so we can reply.',
    };
  }

  const categoryRaw = sanitizeSupportText(input.category, 40).trim().toLowerCase();
  if (!isSupportTicketCategory(categoryRaw)) {
    return {
      ok: false,
      field: 'category',
      code: 'INVALID_SUPPORT_CATEGORY',
      error: 'Please select a valid enquiry category.',
    };
  }

  const message = sanitizeSupportText(input.message, 2000).trim();
  if (message.length === 0) {
    return {
      ok: false,
      field: 'message',
      code: 'INVALID_SUPPORT_MESSAGE',
      error: 'Please enter a message describing your request.',
    };
  }

  const erfNumber = sanitizeSupportText(input.erfNumber ?? input.erf, 32).trim() || null;
  const suburb = sanitizeSupportText(input.suburb, 120).trim() || null;
  const source = sanitizeSupportText(input.source, 64).trim() || 'support_page';

  return {
    ok: true,
    data: {
      email,
      category: categoryRaw,
      message,
      erfNumber,
      suburb,
      source,
    },
  };
}

export function buildSupportUrl(params?: {
  category?: SupportTicketCategory;
  erf?: string | null;
  suburb?: string | null;
}): string {
  if (!params) return '/support';

  const search = new URLSearchParams();
  if (params.category && isSupportTicketCategory(params.category)) {
    search.set('category', params.category);
  }
  const erf = sanitizeSupportText(params.erf, 32).trim();
  if (erf) {
    search.set('erf', erf);
  }
  const suburb = sanitizeSupportText(params.suburb, 120).trim();
  if (suburb) {
    search.set('suburb', suburb);
  }

  const query = search.toString();
  return query ? `/support?${query}` : '/support';
}

export function parseSupportSearchParams(search: string | URLSearchParams): {
  category: SupportTicketCategory;
  erfNumber: string;
  suburb: string;
} {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const rawCategory = sanitizeSupportText(params.get('category'), 40).trim().toLowerCase();
  const category: SupportTicketCategory = isSupportTicketCategory(rawCategory)
    ? rawCategory
    : 'general_question';
  const erfNumber = sanitizeSupportText(params.get('erf') ?? params.get('erfNumber'), 32).trim();
  const suburb = sanitizeSupportText(params.get('suburb'), 120).trim();

  return {
    category,
    erfNumber,
    suburb,
  };
}
