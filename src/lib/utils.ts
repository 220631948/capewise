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
 *
 * DEPENDENCIES:
 *   - clsx, tailwind-merge
 *   - ../utils/popiaScrubber (CLIENT_POPIA_PROFILE, scrubPopiaText)
 *
 * DATA FLOW:
 *   Input:
 *     class-value inputs (cn); free-text string (scrubPopiaData)
 *   Output:
 *     merged class string; redacted text
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Configured extendTailwindMerge with @theme --text-* font-size
 *     tokens (display-xl/lg/md, h1/h2/h3, body, small, meta, caption) so cn()
 *     does not strip text-* color classes when merging custom typography sizes.
 *   - 2026-12-26: Delegated scrubPopiaData to pure src/utils/popiaScrubber.ts
 *   - Replaced the previous leading comment block with this header
 *
 * AI AGENT NOTES:
 *   - SA ID regex targets the 13-digit national ID number format
 *   - Keep CUSTOM_TEXT_SIZE_TOKENS in sync with @theme --text-* in src/index.css
 * ============================================================
 */
import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
import { CLIENT_POPIA_PROFILE, scrubPopiaText } from "../utils/popiaScrubber";

const CUSTOM_TEXT_SIZE_TOKENS = [
  "display-xl",
  "display-lg",
  "display-md",
  "h1",
  "h2",
  "h3",
  "body",
  "small",
  "meta",
  "caption",
] as const;

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [...CUSTOM_TEXT_SIZE_TOKENS],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// POPIA scrubber for owner names & attributes
export function scrubPopiaData(text?: string | null): string | null {
  if (!text) return null;
  return scrubPopiaText(text, CLIENT_POPIA_PROFILE);
}
