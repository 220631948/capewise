/**
 * ============================================================
 * FILE: scripts/seed-auth-emulator.mjs
 * PURPOSE:
 *   Seeds the Firebase AUTH emulator with the three CapeWise demo
 *   identities (super admin, tenant admin, standard user) while
 *   preserving their exact UIDs from seeded_credentials.json, then
 *   sets custom claims (role/tenantId) so Firestore rules resolve
 *   tenancy.
 *
 * RESPONSIBILITIES:
 *   - Point the Admin SDK at the Auth/Firestore emulators
 *   - Create the three demo users when absent (skip when already-exists)
 *   - Set role/tenantId custom claims on each account
 *
 * ARCHITECTURE ROLE:
 *   Developer tooling for the emulator environment; not part of the
 *   runtime application.
 *
 * KEY ELEMENTS:
 *   - requireEnvCredential(name) (fail-fast env credential resolver)
 *   - accounts[] (uid/email/password/displayName/claims for the 3 demos)
 *   - emulator hosts: Auth 127.0.0.1:9099, Firestore 127.0.0.1:18080
 *
 * DEPENDENCIES:
 *   - firebase-admin
 *   - env EMULATOR_SEED_SUPER_ADMIN_PASSWORD, EMULATOR_SEED_TENANT_ADMIN_PASSWORD,
 *     EMULATOR_SEED_STANDARD_USER_PASSWORD (all required, no defaults)
 *
 * DATA FLOW:
 *   Input:
 *     emulator connection env vars + the three EMULATOR_SEED_*_PASSWORD env vars
 *   Output:
 *     Auth user creation and custom-claim writes in the Auth emulator
 *
 * CHANGE NOTES:
 *   - Passwords are no longer committed literals; they resolve from
 *     EMULATOR_SEED_*_PASSWORD env vars and a missing var throws before
 *     any Auth emulator write
 *
 * AI AGENT NOTES:
 *   - Emulator-only fixtures: never reuse these values in production config
 *   - Shares EMULATOR_SEED_* var names with scripts/emulator-seed.mjs
 * ============================================================
 */
/**
 * Seeds the Firebase AUTH emulator with the CapeWise demo accounts,
 * preserving exact UIDs from seeded_credentials.json and setting
 * custom claims (role/tenantId) so Firestore rules resolve tenancy.
 */
import admin from 'firebase-admin';

process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:18080';

admin.initializeApp({ projectId: 'capewise-fd-dev' });

function requireEnvCredential(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. Export it before running seed-auth-emulator; no default credential is provided.`
    );
  }
  return value;
}

const accounts = [
  { uid: 'o2U7PpFq2ofuPvVXNtxF9foxZdw1', email: 'fdavids0214@gmail.com', password: requireEnvCredential('EMULATOR_SEED_SUPER_ADMIN_PASSWORD'), displayName: 'Super Admin', claims: { role: 'super_admin', superadmin: true, tenantId: null } },
  { uid: 'eKcr8xABVOR2STqPaptsMP3nAUZ2', email: 'admin@companya.com', password: requireEnvCredential('EMULATOR_SEED_TENANT_ADMIN_PASSWORD'), displayName: 'Company A Admin', claims: { role: 'tenant_admin', tenantId: 'tenant_companya' } },
  { uid: 'JknQAR4KwQat2hHELdVoMrUs6rk2', email: 'user@companya.com', password: requireEnvCredential('EMULATOR_SEED_STANDARD_USER_PASSWORD'), displayName: 'Standard User', claims: { role: 'standard_user', tenantId: 'tenant_companya' } },
];

for (const a of accounts) {
  try {
    await admin.auth().createUser({
      uid: a.uid, email: a.email, password: a.password,
      displayName: a.displayName, emailVerified: true,
    });
    console.log('CREATED:', a.email);
  } catch (e) {
    if (String(e).includes('already-exists')) {
      console.log('EXISTS:', a.email);
    } else { console.error('FAIL:', a.email, String(e).slice(0, 200)); continue; }
  }
  try {
    await admin.auth().setCustomUserClaims(a.uid, a.claims);
    console.log('  CLAIMS SET:', JSON.stringify(a.claims));
  } catch (e) { console.error('  CLAIMS FAIL:', String(e).slice(0, 150)); }
}

const list = await admin.auth().listUsers();
console.log('FINAL_ACCOUNT_COUNT:', list.users.length);
list.users.forEach(u => console.log('-', u.email, '| uid:', u.uid, '| claims:', JSON.stringify(u.customClaims)));
process.exit(0);
