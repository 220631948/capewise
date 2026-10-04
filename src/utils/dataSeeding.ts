/**
 * ============================================================
 * FILE: src/utils/dataSeeding.ts
 * PURPOSE:
 *   Checks whether the backend database needs seeding and triggers the
 *   seed-if-empty endpoint during client initialization so default profiles exist.
 *
 * RESPONSIBILITIES:
 *   - POST to /api/auth/seed-if-empty
 *   - Log whether seeding ran or the database already existed
 *
 * ARCHITECTURE ROLE:
 *   Bootstrap utility invoked at app startup to guarantee baseline seed data.
 *
 * KEY ELEMENTS:
 *   - checkAndSeedDatabase()
 *
 * DEPENDENCIES:
 *   - backend endpoint /api/auth/seed-if-empty
 *
 * DATA FLOW:
 *   Input:
 *     None
 *   Output:
 *     Console logs; triggers a POST seeding request.
 *
 * CHANGE NOTES:
 *   - Non-fatal: errors are logged, not thrown.
 *   - Development emulator mode skips backend seeding to avoid quota errors.
 *   - 2026-10-03: emulator skip is now hostname-gated (localhost/127.0.0.1) to match
 *     src/lib/firebase.ts — VITE_USE_FIREBASE_EMULATOR is a local build flag and was
 *     baked into the production bundle, silently disabling seed-if-empty on deployed
 *     environments until this guard was added.
 * AI AGENT NOTES:
 *   - Never widen the skip: any non-localhost host MUST reach seed-if-empty.
 *   - Keep the hostname condition in sync with src/lib/firebase.ts:160.
 * ============================================================
 */
export async function checkAndSeedDatabase() {
  try {
    // If using Firebase emulators (local dev builds only), skip the backend seeding
    // check: the emulator manages its own data persistence. The hostname gate mirrors
    // src/lib/firebase.ts so a truthy build flag never disables seeding in production.
    const isLocalhost =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
    if (import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true' && isLocalhost) {
      console.log('[SEED] Emulator mode detected; skipping backend seed-if-empty check.');
      return;
    }

    const response = await fetch('/api/auth/seed-if-empty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      // Log non-fatal error but don't crash the application.
      // Quota-exceeded and similar backend errors are expected before the
      // backend is fully configured; the app continues without seeded data.
      const errorText = await response.text().catch(() => 'unknown error');
      console.warn('[SEED] Backend seeding unavailable (HTTP ' + response.status + '): ' + errorText);
      return;
    }
    const result = await response.json();
    if (result.seeded) {
      console.log('[SEED] System successfully seeded.');
    }
  } catch (_err) {
    // Non-fatal, suppress noise in dev console
    // Connection errors during initial app load are expected before backend is ready
  }
}