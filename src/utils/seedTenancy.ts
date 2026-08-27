

/**
 * ============================================================
 * FILE: src/utils/seedTenancy.ts
 * PURPOSE:
 *   Triggers backend seeding of initial tenant and demo user data, then logs the
 *   created credentials for demonstration use.
 *
 * RESPONSIBILITIES:
 *   - POST to /api/seed to (re)seed the tenant and users
 *   - Throw an Error when the backend returns a non-OK response
 *   - Log the seeded demo credentials as a console table
 *
 * ARCHITECTURE ROLE:
 *   Demo/bootstrap seeding helper that simulates a "City of Cape Town Analyst Team"
 *   tenant for development environments.
 *
 * KEY ELEMENTS:
 *   - seedTenantData()
 *
 * DEPENDENCIES:
 *   - backend endpoint /api/seed
 *
 * DATA FLOW:
 *   Input:
 *     None
 *   Output:
 *     Returns the seed response data; logs the users credential table.
 *
 * CHANGE NOTES:
 *   - Throws on failure (unlike checkAndSeedDatabase, which only logs).
 *
 * AI AGENT NOTES:
 *   - The returned data can be surfaced in the UI by the caller.
 * ============================================================
 */
;

export async function seedTenantData() {
  console.log('--- Starting System Re-Seeding (from backend) ---');

  const res = await fetch('/api/seed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Seed failed');
  }

  console.log('--- Seeding Complete! ---');
  console.log('Use the following credentials:');
  console.table(data.users.map((u: any) => ({
    email: u.email,
    password: u.password,
    role: u.claims.role,
    tenantId: u.claims.tenantId || 'None'
  })));
  
  // Return the data so we can optionally show it in UI
  return data;
}
