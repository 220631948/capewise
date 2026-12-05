/**
 * ============================================================
 * FILE: src/lib/adminEmails.ts
 * PURPOSE:
 *   Single source of truth for the platform super-admin allow-list.
 *   Client-side: ADMIN_EMAILS is always empty; authorization in
 *   production derives exclusively from verified Firebase custom
 *   claims (role/tenantId/isSuperAdmin), never from email
 *   addresses. Server-side (server.ts) reads ADMIN_EMAILS env var
 *   and is the authoritative source.
 *
 *   VITE_ADMIN_EMAILS must NOT be read in the client bundle — it
 *   would embed real email addresses in shipped JS. This file
 *   intentionally does not reference import.meta.env.
 *
 * RESPONSIBILITIES:
 *   - Export isAdminEmail(email) for emulator-mode convenience only
 *   - Export ADMIN_EMAILS (empty on client, populated server-side)
 *
 * ARCHITECTURE ROLE:
 *   Pure module with zero Firebase imports — safe to import from
 *   lib/firebase, safeFirestore, contexts, and utilities.
 *
 * CHANGE NOTES:
 *   - Fix F (security): removed VITE_ADMIN_EMAILS read from client
 *     bundle. Admin emails are server-side only; client-side
 *     isAdminEmail() is gated on emulator mode in all callers.
 * ============================================================
 */

// Client-side allow-list is intentionally empty. Production
// authorization derives exclusively from verified custom claims;
// email addresses are never an authorization input on live backends.
const ADMIN_EMAILS: string[] = [];

export { ADMIN_EMAILS };
export const isAdminEmail = (email?: string | null): boolean => {
  if (!email) return false;
  return ADMIN_EMAILS.includes(email.trim().toLowerCase());
};
