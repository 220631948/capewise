/**
 * ============================================================
 * FILE: src/lib/adminEmails.ts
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
 * FILE: src/lib/adminEmails.ts
 * PURPOSE:
 *   Single source of truth for the platform super-admin allow-list on
 *   the client. Reads VITE_ADMIN_EMAILS (comma-separated) at build time
 *   and falls back to the legacy dev fixtures when unset. Server-side
 *   gates read ADMIN_EMAILS in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Export isAdminEmail(email) for role bootstrap, security gates,
 *     and diagnostics across the client.
 *
 * ARCHITECTURE ROLE:
 *   Pure module with zero Firebase imports — safe to import from
 *   lib/firebase, safeFirestore, contexts, and utilities.
 *
 * CHANGE NOTES:
 *   - B4: centralized hard-coded email checks (2026-08-17)
 * ============================================================
 */

const EMAIL_LIST = ((import.meta.env.VITE_ADMIN_EMAILS as string | undefined) ?? '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

// Legacy dev fixtures — only used when VITE_ADMIN_EMAILS is unset.
const FALLBACK_ADMIN_EMAILS = [
  'fdavids0214@gmail.com',
  'fdavids02147@gmail.com',
  'ferdidavids8@gmail.com',
  'admin@system.local',
];

const ADMIN_EMAILS = EMAIL_LIST.length > 0 ? EMAIL_LIST : FALLBACK_ADMIN_EMAILS;

export const isAdminEmail = (email?: string | null): boolean => {
  if (!email) return false;
  return ADMIN_EMAILS.includes(email.trim().toLowerCase());
};
