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
 * ============================================================
 */
export async function checkAndSeedDatabase() {
  try {
    // If using Firebase emulators, skip the backend seeding check as the
    // emulator manages its own data persistence and quota is not an issue in dev mode.
    if (import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true') {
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