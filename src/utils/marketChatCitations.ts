/**
 * ============================================================
 * FILE: src/utils/marketChatCitations.ts
 * PURPOSE:
 *   Compact structured citation syntax, parser, and prompt instruction for
 *   Market Analyst AI parcel and suburb references.
 *
 * RESPONSIBILITIES:
 *   - Define the compact citation token format (`[[parcel:ID|Label]]` and
 *     `[[suburb:Name|Label]]`).
 *   - Parse arbitrary assistant text into ordered plain-text and interactive
 *     citation segments while degrading malformed or unrecognized tokens to
 *     plain readable text.
 *   - Provide formatting helpers and the Gemini system instruction snippet.
 *
 * ARCHITECTURE ROLE:
 *   Pure, dependency-free utility shared by `geminiService.ts` (prompt
 *   instruction + local fallback output) and `MarketChatPanel.tsx` (chip
 *   rendering inside ReactMarkdown).
 *
 * KEY ELEMENTS:
 *   - MarketChatCitationKind ('parcel' | 'suburb')
 *   - MarketChatCitation
 *   - MarketChatTextSegment
 *   - parseMarketChatCitations()
 *   - formatParcelCitation() / formatSuburbCitation()
 *   - MARKET_CHAT_CITATION_INSTRUCTION
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input: Assistant reply text containing optional citation tokens
 *   Output: Array of text and validated citation segments
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for grounded Market Chat map actions.
 *
 * AI AGENT NOTES:
 *   - Never throw on malformed tokens; always degrade to plain text so
 *     ReactMarkdown rendering stays resilient.
 * ============================================================
 */

export type MarketChatCitationKind = 'parcel' | 'suburb';

export interface MarketChatCitation {
  kind: MarketChatCitationKind;
  /** Canonical parcel/erf identifier or suburb name. */
  target: string;
  /** Human-readable chip label. */
  label: string;
  /** Original matched token text. */
  raw: string;
}

export type MarketChatTextSegment =
  | { type: 'text'; value: string }
  | { type: 'citation'; citation: MarketChatCitation };

const MAX_CITATION_TARGET_LEN = 80;
const MAX_CITATION_LABEL_LEN = 80;
const CITATION_TOKEN_RE = /\[\[(parcel|suburb):([^\]|\r\n]+?)(?:\|([^\]\r\n]+?))?\]\]/g;

/**
 * Concise system-instruction snippet telling Gemini how to emit interactive
 * parcel and suburb citation chips and handle zoomed-out empty viewports.
 */
export const MARKET_CHAT_CITATION_INSTRUCTION =
  'When referencing a specific visible parcel or suburb from the provided JSON context, emit compact inline citations using [[parcel:<id>|<label>]] (for example [[parcel:12345|Erf 12345]]) or [[suburb:<name>]] (for example [[suburb:Sea Point]]). Only cite parcels and suburbs present in the provided context. If parcelCount is 0 and no parcel features are provided, clearly state that no parcel features are currently rendered in the viewport and instruct the user to zoom in.';

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function sanitizeTokenPart(value: string, maxLen: number): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > maxLen) return '';
  if (hasControlChars(cleaned)) return '';
  return cleaned;
}

/**
 * Format a validated parcel citation token for assistant responses.
 */
export function formatParcelCitation(id: string, label?: string): string {
  const cleanId = sanitizeTokenPart(id, MAX_CITATION_TARGET_LEN);
  if (!cleanId) return label ? label.trim() : '';
  const cleanLabel = label ? sanitizeTokenPart(label, MAX_CITATION_LABEL_LEN) : '';
  if (cleanLabel && cleanLabel !== cleanId) {
    return `[[parcel:${cleanId}|${cleanLabel}]]`;
  }
  return `[[parcel:${cleanId}]]`;
}

/**
 * Format a validated suburb citation token for assistant responses.
 */
export function formatSuburbCitation(name: string, label?: string): string {
  const cleanName = sanitizeTokenPart(name, MAX_CITATION_TARGET_LEN);
  if (!cleanName) return label ? label.trim() : '';
  const cleanLabel = label ? sanitizeTokenPart(label, MAX_CITATION_LABEL_LEN) : '';
  if (cleanLabel && cleanLabel !== cleanName) {
    return `[[suburb:${cleanName}|${cleanLabel}]]`;
  }
  return `[[suburb:${cleanName}]]`;
}

function defaultLabelForCitation(kind: MarketChatCitationKind, target: string): string {
  if (kind === 'parcel') {
    return /^erf\b/i.test(target) ? target : `Erf ${target}`;
  }
  return target;
}

/**
 * Parse text into plain-text and validated parcel/suburb citation segments.
 * Unrecognized kinds, empty targets, unclosed brackets, or malformed tokens
 * remain plain readable text.
 */
export function parseMarketChatCitations(text: string): MarketChatTextSegment[] {
  if (!text) return [];
  if (!text.includes('[[')) {
    return [{ type: 'text', value: text }];
  }

  const segments: MarketChatTextSegment[] = [];
  let lastIndex = 0;

  CITATION_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = CITATION_TOKEN_RE.exec(text)) !== null) {
    const [raw, kindRaw, targetRaw, labelRaw] = match;
    const matchStart = match.index;

    const kind: MarketChatCitationKind = kindRaw === 'parcel' ? 'parcel' : 'suburb';
    const target = sanitizeTokenPart(targetRaw ?? '', MAX_CITATION_TARGET_LEN);
    const labelCandidate = labelRaw ? sanitizeTokenPart(labelRaw, MAX_CITATION_LABEL_LEN) : '';

    // Reject targets containing nested brackets or invalid empty content
    const isValid =
      Boolean(target) &&
      !target.includes('[') &&
      !target.includes(']') &&
      (!labelRaw || (Boolean(labelCandidate) && !labelCandidate.includes('[') && !labelCandidate.includes(']')));

    if (!isValid) {
      continue;
    }

    if (matchStart > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, matchStart) });
    }

    segments.push({
      type: 'citation',
      citation: {
        kind,
        target,
        label: labelCandidate || defaultLabelForCitation(kind, target),
        raw,
      },
    });

    lastIndex = matchStart + raw.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: text }];
}
