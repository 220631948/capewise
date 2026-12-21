/**
 * ============================================================
 * FILE: scripts/seed-auth-emulator.mjs
 * PURPOSE:
 *   Seeds the Firebase AUTH emulator with the CapeWise demo accounts,
 *   preserving exact UIDs from seeded_credentials.json and setting
 *   custom claims (role/tenantId) so Firestore rules resolve tenancy.
 * RESPONSIBILITIES:
 *   - Create initial demo auth users in Firebase Auth emulator
 *   - Assign custom user claims (super_admin, tenant_admin, standard_user)
 *   - Verify seeded accounts count and attributes
 * ARCHITECTURE ROLE:
 *   Developer tooling for emulator authentication seeding.
 * KEY ELEMENTS:
 *   - accounts: Super Admin, Company A Admin, Standard User
 * DEPENDENCIES:
 *   - firebase-admin/app, firebase-admin/auth
 * DATA FLOW:
 *   Input: Environment variables (FIREBASE_AUTH_EMULATOR_HOST)
 *   Output: Seeded Auth emulator accounts with custom claims
 * CHANGE NOTES:
 *   - Updated to modular getAuth / getApps for firebase-admin v13+ ESM compatibility
 * AI AGENT NOTES:
 *   - Keep UIDs and credentials synchronized with emulator-seed.mjs
 * ============================================================
 */
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:18080';

const app = getApps().length === 0 ? initializeApp({ projectId: 'capewise-fd-dev' }) : getApps()[0];
const auth = getAuth(app);

const testAccount = (role) => {
  const key = { super_admin: 'SUPERADMIN', tenant_admin: 'TENANT_ADMIN', standard_user: 'USER' }[
    role
  ];
  const email = process.env[`DEV_TEST_${key}_EMAIL`];
  const password = process.env[`DEV_TEST_${key}_PASSWORD`];
  const uid = process.env[`DEV_TEST_${key}_UID`];
  if (!email || !password || !uid) {
    throw new Error(
      `Missing dev test credentials for ${role}: set DEV_TEST_${key}_EMAIL/_PASSWORD/_UID`
    );
  }
  return { email, password, uid };
};

const accounts = [
  {
    ...testAccount('super_admin'),
    displayName: 'Super Admin',
    claims: { role: 'super_admin', superadmin: true, tenantId: null },
  },
  {
    ...testAccount('tenant_admin'),
    displayName: 'Company A Admin',
    claims: { role: 'tenant_admin', tenantId: 'tenant_companya' },
  },
  {
    ...testAccount('standard_user'),
    displayName: 'Standard User',
    claims: { role: 'standard_user', tenantId: 'tenant_companya' },
  },
];

for (const a of accounts) {
  try {
    await auth.createUser({
      uid: a.uid,
      email: a.email,
      password: a.password,
      displayName: a.displayName,
      emailVerified: true,
    });
    console.log('CREATED:', a.email);
  } catch (e) {
    if (
      String(e).toLowerCase().includes('already exists') ||
      String(e).toLowerCase().includes('already-exists')
    ) {
      console.log('EXISTS:', a.email);
    } else {
      console.error('FAIL:', a.email, String(e).slice(0, 200));
      continue;
    }
  }
  try {
    await auth.setCustomUserClaims(a.uid, a.claims);
    console.log('  CLAIMS SET:', JSON.stringify(a.claims));
  } catch (e) {
    console.error('  CLAIMS FAIL:', String(e).slice(0, 150));
  }
}

const list = await auth.listUsers();
console.log('FINAL_ACCOUNT_COUNT:', list.users.length);
list.users.forEach((u) =>
  console.log('-', u.email, '| uid:', u.uid, '| claims:', JSON.stringify(u.customClaims))
);
process.exit(0);
