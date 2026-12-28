/**
 * ============================================================
 * FILE: src/server/services/dueDiligence/piiRedactor.ts
 * PURPOSE:
 *   Deterministic server-side POPIA PII redaction for extracted legal
 *   document text (title deeds, Surveyor-General diagrams, zoning
 *   certificates). Removes natural-person owner names, South African
 *   13-digit ID numbers, and mortgage bond amounts before persistence
 *   or downstream response return.
 *
 * RESPONSIBILITIES:
 *   - Redact 13-digit South African identity numbers.
 *   - Redact mortgage bond / purchase / consideration ZAR amounts.
 *   - Redact natural-person owner names in proprietor/transfer clauses.
 *   - Redact all text fields on ExtractedDocumentFields and report counts.
 *   - Never log raw document text or redacted PII values.
 *
 * ARCHITECTURE ROLE:
 *   Paired with src/server/middleware/llmPayloadScrubber.ts (scrubObject)
 *   to enforce end-to-end POPIA hygiene on document extraction endpoints.
 * ============================================================
 */

import type {
  ExtractedDocumentFields,
  RedactionSummary,
} from '../../../types/dueDiligence.ts';

// 13-digit South African ID numbers (YYMMDD SSSS C A Z), optionally hyphenated or spaced
const SA_ID_PATTERN =
  /\b(?:ID\s*(?:No\.?|Number)?\s*[:#-]?\s*)?\d{6}[-\s]?\d{4}[-\s]?[01]\d{2}\b/gi;

// Mortgage bond / purchase consideration amounts in ZAR
const BOND_AMOUNT_PATTERN =
  /\b(?:mortgage\s+bond(?:\s+no\.?\s*[A-Z0-9/-]+)?|bond\s+amount|bond\s+value|purchase\s+price|consideration|in\s+the\s+(?:capital\s+)?sum\s+of)\s*[:,-]?\s*(?:R|ZAR)\s?\d[\d\s,]*(?:\.\d{1,2})?/gi;

// Direct R / ZAR bond clause references with numeric amounts
const BOND_CLAUSE_AMOUNT_PATTERN =
  /\b(?:bond|mortgage)\b[^.;\n]{0,40}?\b(?:R|ZAR)\s?\d[\d\s,]*(?:\.\d{1,2})?/gi;

// Natural-person owner / transferee declarations in deeds
const OWNER_LABEL_PATTERN =
  /\b(?:registered\s+owner|owner\s+name|proprietor|transferee|transferor|mortgagor|in\s+favour\s+of|held\s+by)\s*[:,-]?\s*(?:(?:Mr\.?|Mrs\.?|Ms\.?|Miss|Dr\.?|Prof\.?)\s+)?[A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){1,3}/g;

// Titled natural-person references (e.g. "Mr John Smith", "Mrs. Jane Doe")
const TITLED_PERSON_PATTERN =
  /\b(?:Mr\.?|Mrs\.?|Ms\.?|Miss|Dr\.?|Prof\.?)\s+[A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){1,2}\b/g;

export interface TextRedactionResult {
  redactedText: string;
  summary: RedactionSummary;
}

/**
 * Redacts POPIA-sensitive natural-person identifiers and financial bond values
 * from arbitrary extracted deed text.
 */
export function redactDeedPii(text: string): TextRedactionResult {
  if (!text) {
    return {
      redactedText: text,
      summary: {
        ownerNamesRedacted: 0,
        saIdNumbersRedacted: 0,
        bondAmountsRedacted: 0,
      },
    };
  }

  let saIdNumbersRedacted = 0;
  let bondAmountsRedacted = 0;
  let ownerNamesRedacted = 0;

  let result = text.replace(SA_ID_PATTERN, () => {
    saIdNumbersRedacted += 1;
    return '[REDACTED_SA_ID]';
  });

  result = result.replace(BOND_AMOUNT_PATTERN, () => {
    bondAmountsRedacted += 1;
    return '[REDACTED_BOND_AMOUNT]';
  });

  result = result.replace(BOND_CLAUSE_AMOUNT_PATTERN, (match) => {
    bondAmountsRedacted += 1;
    return match.replace(/\b(?:R|ZAR)\s?\d[\d\s,]*(?:\.\d{1,2})?/i, '[REDACTED_BOND_AMOUNT]');
  });

  result = result.replace(OWNER_LABEL_PATTERN, (match) => {
    ownerNamesRedacted += 1;
    const prefixMatch = match.match(
      /^(?:registered\s+owner|owner\s+name|proprietor|transferee|transferor|mortgagor|in\s+favour\s+of|held\s+by)\s*[:,-]?\s*/i
    );
    return `${prefixMatch ? prefixMatch[0] : ''}[REDACTED_OWNER]`;
  });

  result = result.replace(TITLED_PERSON_PATTERN, () => {
    ownerNamesRedacted += 1;
    return '[REDACTED_OWNER]';
  });

  return {
    redactedText: result,
    summary: {
      ownerNamesRedacted,
      saIdNumbersRedacted,
      bondAmountsRedacted,
    },
  };
}

function mergeRedactionSummaries(a: RedactionSummary, b: RedactionSummary): RedactionSummary {
  return {
    ownerNamesRedacted: a.ownerNamesRedacted + b.ownerNamesRedacted,
    saIdNumbersRedacted: a.saIdNumbersRedacted + b.saIdNumbersRedacted,
    bondAmountsRedacted: a.bondAmountsRedacted + b.bondAmountsRedacted,
  };
}

/**
 * Redacts all string fields inside an ExtractedDocumentFields payload in place
 * (returning a sanitized copy) and updates piiRedacted + redactionSummary.
 */
export function redactExtractedDocumentFields(
  fields: ExtractedDocumentFields
): ExtractedDocumentFields {
  let summary: RedactionSummary = {
    ownerNamesRedacted: 0,
    saIdNumbersRedacted: 0,
    bondAmountsRedacted: 0,
  };

  const redactOptional = (value: string | null): string | null => {
    if (value === null) return null;
    const out = redactDeedPii(value);
    summary = mergeRedactionSummaries(summary, out.summary);
    return out.redactedText;
  };

  const redactArray = (items: string[]): string[] =>
    items.map((item) => {
      const out = redactDeedPii(item);
      summary = mergeRedactionSummaries(summary, out.summary);
      return out.redactedText;
    });

  const redactedReasons: Record<string, string> = {};
  for (const [key, reason] of Object.entries(fields.unverifiedReasons || {})) {
    const out = redactDeedPii(reason);
    summary = mergeRedactionSummaries(summary, out.summary);
    redactedReasons[key] = out.redactedText;
  }

  return {
    ...fields,
    erfNumber: redactOptional(fields.erfNumber),
    suburb: redactOptional(fields.suburb),
    zoningCode: redactOptional(fields.zoningCode),
    servitudeClauses: redactArray(fields.servitudeClauses || []),
    restrictiveConditions: redactArray(fields.restrictiveConditions || []),
    unverifiedReasons: redactedReasons,
    piiRedacted: true,
    redactionSummary: summary,
  };
}
