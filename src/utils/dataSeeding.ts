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
 *
 * AI AGENT NOTES:
 *   - The response's `seeded` flag distinguishes fresh seed from pre-existing data.
 * ============================================================
 */
export async function checkAndSeedDatabase() {
  try {
    const response = await fetch('/api/auth/seed-if-empty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      const detail = await response.text();
      console.warn(`[SEED] Backend seeding unavailable (HTTP ${response.status}): ${detail}`);
      return;
    }
    const result = await response.json();
    if (result.seeded) {
      console.log("[SEED] System successfully seeded.");
    } else {
      console.log("[SEED] Database already existed, no seeding needed.");
    }
  } catch (err) {
    console.error("[SEED] Error checking/seeding database:", err);
  }
}
