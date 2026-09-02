/**
 * ============================================================
 * FILE: src/lib/utils.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's lib layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *
 * DATA FLOW:
 *   Input:
 *     class-value inputs (cn); free-text string (scrubPopiaData)
 *   Output:
 *     merged class string; redacted text
 *
 * CHANGE NOTES:
 *   - Replaced the previous leading comment block with this header
 *
 * AI AGENT NOTES:
 *   - SA ID regex targets the 13-digit national ID number format
 * ============================================================
 */
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// POPIA scrubber for owner names & attributes
export function scrubPopiaData(text?: string | null): string | null {
  if (!text) return null;
  let scrubbed = text;
  // Remove 13-digit SA ID patterns
  scrubbed = scrubbed.replace(/\b\d{13}\b/g, '[REDACTED ID]');
  // Remove emails
  scrubbed = scrubbed.replace(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/gi, '[REDACTED EMAIL]');
  // Remove phone numbers e.g. 0821234567, +27821234567
  scrubbed = scrubbed.replace(/(?:\+27|0)\d{9}/g, '[REDACTED PHONE]');
  return scrubbed;
}
