/**
 * ============================================================
 * FILE: src/server/leads/pilotInterestLead.ts
 * PURPOSE:
 *   Canonical validation, intent normalization, and optional vertical
 *   sanitization for guest-reachable POST /api/leads/interest submissions.
 *
 * RESPONSIBILITIES:
 *   - Export LEAD_INTENTS shared by server.ts and unit tests
 *   - Validate email syntax and normalize intent/source/vertical/erf/suburb/note
 *   - Preserve backward compatibility when legacy callers omit optional fields
 *
 * ARCHITECTURE ROLE:
 *   Pure domain/validation helper imported by server.ts for the public
 *   POST /api/leads/interest endpoint. Zero runtime I/O or SDK dependencies.
 *
 * KEY ELEMENTS:
 *   - LEAD_INTENTS: allowed lead intent identifiers
 *   - normalizePilotInterestLead(): pure validator + sanitizer
 *
 * DEPENDENCIES:
 *   - none (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: raw JSON body from POST /api/leads/interest + text sanitizer callback
 *   Output: discriminated union { ok: true, lead } | { ok: false, error, code }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added white_label_enterprise and partner_program intents plus
 *     optional sanitized vertical field while keeping legacy requests compatible.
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

export interface NormalizedPilotInterestLead {
  email: string;
  intent: LeadIntent;
  source: string;
  vertical: string | null;
  erfNumber: string | null;
  suburb: string | null;
  note: string | null;
}

export type PilotInterestValidationResult =
  | { ok: true; lead: NormalizedPilotInterestLead }
  | { ok: false; error: string; code: 'INVALID_LEAD_EMAIL' };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function defaultSanitizeText(input: unknown, maxLength: number): string {
  const raw = String(input ?? '').slice(0, maxLength);
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    out += code < 32 || code === 127 ? ' ' : raw[i];
  }
  return out;
}

export function sanitizeLeadVertical(rawVertical: unknown): string | null {
  const cleaned = String(rawVertical ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 64);
  return cleaned || null;
}

export function normalizePilotInterestLead(
  rawBody: unknown,
  sanitizeText: (input: unknown, maxLength: number) => string = defaultSanitizeText
): PilotInterestValidationResult {
  const raw =
    rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};

  const email = sanitizeText(raw.email ?? '', 254).trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    return {
      ok: false,
      error: 'A valid email address is required so we can reply.',
      code: 'INVALID_LEAD_EMAIL',
    };
  }

  const intentRaw = sanitizeText(raw.intent ?? '', 32).trim();
  const intent: LeadIntent = (LEAD_INTENTS as readonly string[]).includes(intentRaw)
    ? (intentRaw as LeadIntent)
    : 'general';

  const source =
    sanitizeText(raw.source ?? '', 64)
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '') || 'pricing';

  const vertical = sanitizeLeadVertical(sanitizeText(raw.vertical ?? '', 64));

  return {
    ok: true,
    lead: {
      email,
      intent,
      source,
      vertical,
      erfNumber: sanitizeText(raw.erfNumber ?? '', 32).trim() || null,
      suburb: sanitizeText(raw.suburb ?? '', 120).trim() || null,
      note: sanitizeText(raw.note ?? '', 600).trim() || null,
    },
  };
}
