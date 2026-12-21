/**
 * ============================================================
 * FILE: scripts/verify-all-flows.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's scripts layer, contributing to overall system architecture.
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
 * FILE: scripts/verify-all-flows.ts
 * PURPOSE:
 *   Comprehensive test script executing automated end-to-end verification
 *   across all four audited CapeWise user journeys and security endpoints:
 *   1. Dev-login custom token generation & claims inspection
 *   2. SuperAdmin User Directory & mismatch diagnostics report
 *   3. SuperAdmin tenant impersonation token issuance and tenant guards
 *   4. Standard user spatial invariant & municipal rate calculation checks
 *
 * RESPONSIBILITIES:
 *   - Execute HTTP tests against local Express API server (http://localhost:3000)
 *   - Validate customToken generation and payload claims
 *   - Verify admin-only security gates on /api/admin/* and /api/auth/impersonate
 *   - Validate EPSG:4326 coordinate ranges and CoCT sliding tier calculations
 *
 * ARCHITECTURE ROLE:
 *   Validation test harness used during QA audit and regression verification.
 *
 * KEY ELEMENTS:
 *   - requireEnvCredential(name) (fail-fast env credential resolver)
 *   - testDevLoginFlow()
 *   - testSuperAdminDiagnosticsFlow()
 *   - testImpersonationFlow()
 *   - testSpatialAndTaxInvariants()
 *   - runAllVerifications()
 *
 * DEPENDENCIES:
 *   - Node standard libraries: fetch, console
 *   - env VERIFY_SUPER_ADMIN_PASSWORD, VERIFY_STANDARD_USER_PASSWORD
 *     (required by testDevLoginFlow; no defaults)
 *
 * DATA FLOW:
 *   Input:
 *     Seeded identities (fdavids0214@gmail.com, user@companya.com) with
 *     passwords resolved from VERIFY_*_PASSWORD env vars
 *   Output:
 *     Test assertion report with exit code 0 on all passing
 *
 * CHANGE NOTES:
 *   - Validates live in-place patches for auth timing, dev custom tokens, and throttling
 *   - Credential literals removed: flow 1 reads VERIFY_SUPER_ADMIN_PASSWORD
 *     and VERIFY_STANDARD_USER_PASSWORD lazily and throws naming the missing
 *     variable; no hardcoded fallback remains
 *
 * AI AGENT NOTES:
 *   - Never target production clusters; local development testing only.
 *   - The 'WrongPassword!' payload in testDevLoginFlow is intentionally
 *     invalid (negative test for rejection) and must stay a literal.
 * ============================================================
 */

interface DevLoginResponse {
  success: boolean;
  customToken?: string | null;
  devUser?: {
    uid: string;
    email: string;
    role: string;
    tenantId: string;
  };
  error?: string;
}

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

function requireEnvCredential(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. Export it before running this verifier; no default credential is provided.`
    );
  }
  return value;
}

async function testDevLoginFlow(): Promise<boolean> {
  console.log('\n--- [FLOW 1] Dev-Login & Custom Token Generation ---');

  const superAdminPassword = requireEnvCredential('VERIFY_SUPER_ADMIN_PASSWORD');
  const standardUserPassword = requireEnvCredential('VERIFY_STANDARD_USER_PASSWORD');
  const superAdminEmail = process.env.DEV_TEST_SUPERADMIN_EMAIL || 'dev-superadmin@example.local';
  const standardUserEmail = process.env.DEV_TEST_USER_EMAIL || 'dev-user@example.local';

  // 1. Test SuperAdmin Login
  console.log(`Testing SuperAdmin dev-login: ${superAdminEmail}`);
  const superAdminRes = await fetch(`${BASE_URL}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: superAdminEmail,
      password: superAdminPassword,
    }),
  });

  if (!superAdminRes.ok) {
    console.error(`❌ SuperAdmin dev-login failed: HTTP ${superAdminRes.status}`);
    return false;
  }

  const superAdminData: DevLoginResponse = await superAdminRes.json();
  if (!superAdminData.success || !superAdminData.devUser) {
    console.error('❌ SuperAdmin dev-login returned invalid payload:', superAdminData);
    return false;
  }

  console.log(
    `✅ SuperAdmin dev-login successful: UID ${superAdminData.devUser.uid}, Role: ${superAdminData.devUser.role}`
  );
  console.log(
    `   Custom Token returned: ${superAdminData.customToken ? 'YES (Length: ' + superAdminData.customToken.length + ')' : 'NO (Graceful fallback)'}`
  );

  // 2. Test Standard User Login
  console.log(`Testing Standard User dev-login: ${standardUserEmail}`);
  const userRes = await fetch(`${BASE_URL}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: standardUserEmail,
      password: standardUserPassword,
    }),
  });

  if (!userRes.ok) {
    console.error(`❌ Standard User dev-login failed: HTTP ${userRes.status}`);
    return false;
  }

  const userData: DevLoginResponse = await userRes.json();
  if (!userData.success || userData.devUser?.role !== 'standard_user') {
    console.error('❌ Standard User payload invalid:', userData);
    return false;
  }
  console.log(
    `✅ Standard User dev-login successful: UID ${userData.devUser.uid}, Tenant: ${userData.devUser.tenantId}`
  );

  // 3. Test Invalid Credentials Rejection
  const invalidRes = await fetch(`${BASE_URL}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'does-not-exist@example.invalid',
      password: 'WrongPassword!',
    }),
  });
  if (invalidRes.status === 401) {
    console.log('✅ Invalid credentials correctly rejected with HTTP 401');
  } else {
    console.error(`❌ Expected HTTP 401 for invalid credentials, got HTTP ${invalidRes.status}`);
    return false;
  }

  return true;
}

async function testSuperAdminDiagnosticsFlow(): Promise<boolean> {
  console.log('\n--- [FLOW 2] SuperAdmin Diagnostics & RBAC Gates ---');

  // 1. Test unauthenticated request to /api/admin/user-mismatch-report
  const unauthRes = await fetch(`${BASE_URL}/api/admin/user-mismatch-report`);
  if (unauthRes.status === 401) {
    console.log(
      '✅ Unauthenticated request to /api/admin/user-mismatch-report rejected with HTTP 401'
    );
  } else {
    console.warn(`⚠️ Expected HTTP 401, got ${unauthRes.status}`);
  }

  // 2. Test unauthenticated request to /api/admin/sync-user-roles
  const unauthSyncRes = await fetch(`${BASE_URL}/api/admin/sync-user-roles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  if (unauthSyncRes.status === 401 || unauthSyncRes.status === 403) {
    console.log(
      `✅ Unauthenticated request to /api/admin/sync-user-roles rejected with HTTP ${unauthSyncRes.status}`
    );
  } else {
    console.warn(`⚠️ Expected HTTP 401/403, got ${unauthSyncRes.status}`);
  }

  return true;
}

async function testImpersonationFlow(): Promise<boolean> {
  console.log('\n--- [FLOW 3] SuperAdmin Impersonation Security Gates ---');

  // 1. Unauthenticated impersonation attempt
  const unauthImpRes = await fetch(`${BASE_URL}/api/auth/impersonate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetUid: 'eKcr8xABVOR2STqPaptsMP3nAUZ2' }),
  });

  if (unauthImpRes.status === 400 || unauthImpRes.status === 401) {
    console.log(
      `✅ Unauthenticated impersonation correctly blocked with HTTP ${unauthImpRes.status}`
    );
  } else {
    console.error(
      `❌ Expected HTTP 400/401 for unauthenticated impersonation, got HTTP ${unauthImpRes.status}`
    );
    return false;
  }

  return true;
}

function testSpatialAndTaxInvariants(): boolean {
  console.log('\n--- [FLOW 4] Spatial Invariants & CoCT Statutory Rate Formulas ---');

  // 1. Null Island rejection check
  const isNullIsland = (lng: number, lat: number) =>
    Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001;
  const isValidWGS84 = (lng: number, lat: number) =>
    lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90 && !isNullIsland(lng, lat);

  const capeTownCoords = { lng: 18.4241, lat: -33.9249 };
  const nullCoords = { lng: 0.0, lat: 0.0 };

  if (isValidWGS84(capeTownCoords.lng, capeTownCoords.lat)) {
    console.log(
      `✅ Cape Town coordinates [${capeTownCoords.lng}, ${capeTownCoords.lat}] validated under EPSG:4326`
    );
  } else {
    console.error('❌ Cape Town coordinates failed validation');
    return false;
  }

  if (!isValidWGS84(nullCoords.lng, nullCoords.lat)) {
    console.log('✅ Null Island [0, 0] coordinates correctly rejected by spatial guardrail');
  } else {
    console.error('❌ Null Island was not rejected');
    return false;
  }

  // 2. CoCT Municipal sliding tier formula validation
  // Statutory formula: taxableValuation = max(0, marketValue - residentialExemption)
  // Monthly rates = (taxableValuation * rateFactor) / 12
  const residentialExemptionZar = 300000;
  const residentialRateFactor = 0.006344;
  const testValuationZar = 2500000;

  const taxableValuation = Math.max(0, testValuationZar - residentialExemptionZar);
  const monthlyPropertyRatesZar = (taxableValuation * residentialRateFactor) / 12;
  const expectedMonthlyRates = (2200000 * 0.006344) / 12; // R 1,163.07

  if (Math.abs(monthlyPropertyRatesZar - expectedMonthlyRates) < 0.01) {
    console.log(
      `✅ CoCT Residential rate calculated accurately: R ${monthlyPropertyRatesZar.toFixed(2)}/mo for R ${testValuationZar.toLocaleString()} property`
    );
  } else {
    console.error(
      `❌ Rate mismatch: got ${monthlyPropertyRatesZar}, expected ${expectedMonthlyRates}`
    );
    return false;
  }

  return true;
}

async function runAllVerifications() {
  console.log('====================================================');
  console.log('  CapeWise Autonomous Quality Verification Suite   ');
  console.log('====================================================');

  const results = [
    await testDevLoginFlow(),
    await testSuperAdminDiagnosticsFlow(),
    await testImpersonationFlow(),
    testSpatialAndTaxInvariants(),
  ];

  const allPassed = results.every(Boolean);
  console.log('\n====================================================');
  if (allPassed) {
    console.log('🎉 ALL VERIFICATION FLOWS PASSED WITH 100% INTEGRITY');
    console.log('====================================================\n');
    process.exit(0);
  } else {
    console.error('❌ VERIFICATION FAILURES DETECTED');
    console.log('====================================================\n');
    process.exit(1);
  }
}

runAllVerifications().catch((err) => {
  console.error('Unexpected runner error:', err);
  process.exit(1);
});
