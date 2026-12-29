/**
 * ============================================================
 * FILE: src/server/leads/leadInterestValidation.ts
 * PURPOSE:
 *   Pure validation and sanitization contract for POST /api/leads/interest.
 *   Supports both legacy guest dossier/workspace enquiries and B2B partner
 *   qualification payloads (vertical, firmName, seatRange, and partner intents).
 *
 * RESPONSIBILITIES:
 *   - Define canonical LEAD_INTENTS, LEAD_VERTICALS, and LEAD_SEAT_RANGES allowlists
 *   - Sanitize free-text fields (email, source, erfNumber, suburb, note, firmName)
 *   - Normalize legacy payloads cleanly without breaking existing callers
 *
 * ARCHITECTURE ROLE:
 *   Shared pure validation helper imported by server.ts for POST /api/leads/interest
 *   and covered directly by unit tests.
 *
 * KEY ELEMENTS:
 *   - LEAD_INTENTS, LEAD_VERTICALS, LEAD_SEAT_RANGES
 *   - validateAndNormalizeLeadInterestPayload
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: untrusted req.body record from POST /api/leads/interest
 *   Output: normalized lead payload ready for persistence or structured validation error
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial extraction with B2B partner intents and qualification fields.
 * ============================================================
 */

export const LEAD_INTENTS = [
  'single_dossier',
  'team_workspace',
  'white_label_enterprise',
  'partner_program',
  'general',
] as const;

export type LeadIntent = (typeof LEAD_INTENTS)[number];

export const LEAD_VERTICALS = [
  'estate-agencies',
  'conveyancers',
  'town-planners',
  'developers',
  'valuers',
  'other',
] as const;

export type LeadVertical = (typeof LEAD_VERTICALS)[number];

export const LEAD_SEAT_RANGES = ['1-5', '6-15', '16-50', '50+'] as const;

export type LeadSeatRange = (typeof LEAD_SEAT_RANGES)[number];

export interface NormalizedLeadInterest {
  email: string;
  intent: LeadIntent;
  source: string;
  erfNumber: string | null;
  suburb: string | null;
  note: string | null;
  vertical: LeadVertical | null;
  firmName: string | null;
  seatRange: LeadSeatRange | null;
}

export type LeadInterestValidationResult =
  | { ok: true; lead: NormalizedLeadInterest }
  | { ok: false; status: number; error: string; code: 'INVALID_LEAD_EMAIL' };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function sanitizePlainText(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') return '';
  // Strip ASCII control characters (except spaces) and collapse whitespace
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    out += code < 32 || code === 127 ? ' ' : input[i];
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function sanitizeIdentifier(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') return '';
  return input
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, maxLength);
}

export function validateAndNormalizeLeadInterestPayload(
  rawBody: unknown
): LeadInterestValidationResult {
  const raw =
    rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : {};

  const email = sanitizePlainText(raw.email, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return {
      ok: false,
      status: 400,
      error: 'A valid email address is required so we can reply.',
      code: 'INVALID_LEAD_EMAIL',
    };
  }

  const intentRaw = sanitizeIdentifier(raw.intent, 48);
  const intent: LeadIntent = (LEAD_INTENTS as readonly string[]).includes(intentRaw)
    ? (intentRaw as LeadIntent)
    : 'general';

  const source = sanitizeIdentifier(raw.source, 64) || 'pricing';

  const verticalRaw = sanitizeIdentifier(raw.vertical, 48).toLowerCase();
  const vertical: LeadVertical | null = (LEAD_VERTICALS as readonly string[]).includes(verticalRaw)
    ? (verticalRaw as LeadVertical)
    : null;

  const seatRangeRaw = sanitizePlainText(raw.seatRange, 16);
  const seatRange: LeadSeatRange | null = (LEAD_SEAT_RANGES as readonly string[]).includes(
    seatRangeRaw
  )
    ? (seatRangeRaw as LeadSeatRange)
    : null;

  const erfNumber = sanitizePlainText(raw.erfNumber, 32) || null;
  const suburb = sanitizePlainText(raw.suburb, 120) || null;
  const note = sanitizePlainText(raw.note, 600) || null;
  const firmName = sanitizePlainText(raw.firmName, 120) || null;

  return {
    ok: true,
    lead: {
      email,
      intent,
      source,
      erfNumber,
      suburb,
      note,
      vertical,
      firmName,
      seatRange,
    },
  };
}
