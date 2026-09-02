/**
 * ============================================================
 * FILE: src/utils/seedTenancy.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's utils layer, contributing to overall system architecture.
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
