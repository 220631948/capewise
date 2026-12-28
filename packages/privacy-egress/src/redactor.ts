/**
 * ============================================================
 * FILE: packages/privacy-egress/src/redactor.ts
 * PURPOSE:
 *   Pure-TypeScript free-text POPIA PII redactor and control-character
 *   sanitizer for outbound LLM prompts, tool text outputs, and property
 *   strings. Strips emails, South African 13-digit ID numbers, and phone
 *   numbers without corrupting valid spatial coordinates or erf numbers.
 *
 * RESPONSIBILITIES:
 *   - Redact email addresses -> [REDACTED_EMAIL]
 *   - Redact 13-digit South African ID numbers (compact or spaced/hyphenated)
 *     -> [REDACTED_SA_ID]
 *   - Redact South African and international telephone numbers -> [REDACTED_PHONE]
 *   - Strip ASCII control characters safely
 *
 * ARCHITECTURE ROLE:
 *   Foundational text-sanitization primitive used by llmGateway.ts,
 *   projectors.ts, mcpSerializer.ts, and functions/src/gisAgent.ts.
 *
 * KEY ELEMENTS:
 *   - stripControlChars(value)
 *   - redactFreeTextPii(text)
 *   - RedactionResult
 *
 * DEPENDENCIES:
 *   - none (pure TypeScript)
 *
 * DATA FLOW:
 *   Input:  Raw free-text string (user query, address, notes, tool output)
 *   Output: { text: sanitizedString, redactions: string[] }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial POPIA free-text PII redactor with SA ID, email,
 *     and phone patterns calibrated to avoid false positives on coordinates.
 *
 * AI AGENT NOTES:
 *   - Order matters: redact emails and 13-digit SA IDs before phone numbers
 *     so 13-digit IDs are tagged as SA IDs rather than partial phone matches.
 *   - Never redact valid WGS84 coordinates (e.g. -33.9249, 18.4241) or
 *     ZAR valuation numbers (e.g. 1450000).
 * ============================================================
 */

export interface RedactionResult {
  text: string;
  redactions: string[];
}

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

// South African 13-digit ID number: YYMMDD SSSS C A Z
// Matches compact 13 digits (e.g. 9001015009087) or grouped (900101 5009 087 / 900101-5009-087)
const SA_ID_PATTERN =
  /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[\s-]?\d{4}[\s-]?\d{3}|\d{7})(?!\d)/g;

// South African phone numbers (+27 / 0027 / leading 0 followed by 9 digits) and
// general international phone numbers (+<cc> <groups>, 10-15 digits total).
// Guarded with lookbehind/lookahead so decimal coordinates (-33.9249) and erf numbers are untouched.
const SA_PHONE_PATTERN =
  /(?<![\d.+-])(?:\+27|0027|0)(?:[\s-]?\(?\d{2}\)?[\s-]?\d{3}[\s-]?\d{4})(?!\d)/g;

const INTL_PHONE_PATTERN =
  /(?<![\d.+-])\+(?!27\b)[1-9]\d{0,2}[\s-]?\(?\d{1,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}(?!\d)/g;

/**
 * Strips non-printable ASCII control characters while preserving tabs,
 * line feeds, and carriage returns.
 */
export function stripControlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      continue;
    }
    out += value[i];
  }
  return out;
}

/**
 * Redacts POPIA-sensitive free-text PII patterns (emails, 13-digit South African
 * ID numbers, and phone numbers) from arbitrary text.
 */
export function redactFreeTextPii(input: string): RedactionResult {
  const redactions: string[] = [];
  let text = stripControlChars(input);

  const afterEmail = text.replace(EMAIL_PATTERN, () => {
    redactions.push('email');
    return '[REDACTED_EMAIL]';
  });
  text = afterEmail;

  const afterSaId = text.replace(SA_ID_PATTERN, () => {
    redactions.push('sa_id_number');
    return '[REDACTED_SA_ID]';
  });
  text = afterSaId;

  const afterSaPhone = text.replace(SA_PHONE_PATTERN, () => {
    redactions.push('phone_number');
    return '[REDACTED_PHONE]';
  });
  text = afterSaPhone;

  const afterIntlPhone = text.replace(INTL_PHONE_PATTERN, () => {
    redactions.push('phone_number');
    return '[REDACTED_PHONE]';
  });
  text = afterIntlPhone;

  return {
    text,
    redactions: Array.from(new Set(redactions)),
  };
}
