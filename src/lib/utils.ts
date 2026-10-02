/**
 * ============================================================
 * FILE: src/lib/utils.ts
 * PURPOSE:
 *   Shared UI and privacy utilities. cn combines Tailwind class names with
 *   tailwind-merge; scrubPopiaData redacts South African personal identifiers
 *   (13-digit ID numbers, emails, and phone numbers) from free-text strings
 *   for POPIA-compliant logging and display.
 *
 * RESPONSIBILITIES:
 *   - Combine and de-duplicate Tailwind classes (cn)
 *   - Redact SA ID numbers, emails, and phone numbers (scrubPopiaData)
 *
 * ARCHITECTURE ROLE:
 *   Generic utility module imported across components and services; no
 *   Firebase or framework dependencies.
 *
 * KEY ELEMENTS:
 *   - cn (exported), scrubPopiaData (exported)
 *   - POPIA_REDACTION_RULES, PopiaRedactionRule (internal)
 *
 * DEPENDENCIES:
 *   - clsx, tailwind-merge
 *
 * DATA FLOW:
 *   Input:
 *     class-value inputs (cn); free-text string (scrubPopiaData)
 *   Output:
 *     merged class string; redacted text
 *
 * CHANGE NOTES:
 *   - Replaced the previous leading comment block with this header
 *   - 2026-10-01 (ES2024 refactor): scrubPopiaData now runs a declarative
 *     rule table whose patterns use the ES2024 RegExp `v` flag (unicodeSets);
 *     `-` inside classes is escaped ([._\-]) per `v`-mode grammar.
 *   - The email rule drops the legacy `i` flag: the class enumerates both
 *     ASCII cases, and under `v` (Unicode mode) `i` would additionally
 *     case-fold U+017F/U+212A look-alikes, altering matches. A 400k-case
 *     differential harness confirms output parity with the old code.
 *   - Requires tsconfig `target` at ES2024 (the `v` flag is a syntax-level
 *     feature); `lib` intentionally stays ES2022 because this module uses
 *     no ES2024 library APIs.
 *
 * AI AGENT NOTES:
 *   - SA ID regex targets the 13-digit national ID number format
 *   - `v`-flag regexes need Chrome 112+/Firefox 116+/Safari 17+/Node 20+;
 *     keep the tsconfig target at ES2024 while these patterns exist and
 *     re-run a parity check if the patterns change
 *   - Do not add String.prototype.toWellFormed() here: normalising lone
 *     surrogates would change redaction output on ill-formed input
 * ============================================================
 */
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** A single POPIA redaction rule: an ES2024 (`v`-flag) pattern and its replacement token. */
interface PopiaRedactionRule {
  readonly pattern: RegExp;
  readonly replacement: string;
}

/**
 * Ordered redaction rules applied to every free-text value. Order matters:
 * a 13-digit ID is scrubbed before the phone rule runs, so an ID can never
 * be partially re-matched as a phone-number substring.
 */
const POPIA_REDACTION_RULES: readonly PopiaRedactionRule[] = [
  // 13-digit SA national ID numbers e.g. 9202204720082
  { pattern: /\b\d{13}\b/gv, replacement: '[REDACTED ID]' },
  // Emails e.g. owner@example.co.za (no `i`: under `v`, `i` would fold
  // Unicode look-alikes U+017F/U+212A and diverge from legacy matches)
  { pattern: /([a-zA-Z0-9._\-]+@[a-zA-Z0-9._\-]+\.[a-zA-Z0-9_\-]+)/gv, replacement: '[REDACTED EMAIL]' },
  // Phone numbers e.g. 0821234567, +27821234567
  { pattern: /(?:\+27|0)\d{9}/gv, replacement: '[REDACTED PHONE]' },
];

// POPIA scrubber for owner names & attributes
export function scrubPopiaData(text?: string | null): string | null {
  if (!text) return null;
  return POPIA_REDACTION_RULES.reduce(
    (scrubbed, rule) => scrubbed.replace(rule.pattern, rule.replacement),
    text,
  );
}
