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
 *   - Defensive optional chaining on import.meta?.env for Node/tsx script compatibility
 * ============================================================
 */

const EMAIL_LIST = (((typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.VITE_ADMIN_EMAILS : undefined) as string | undefined) ?? '')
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
