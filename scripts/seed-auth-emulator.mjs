/**
 * Seeds the Firebase AUTH emulator with the CapeWise demo accounts,
 * preserving exact UIDs from seeded_credentials.json and setting
 * custom claims (role/tenantId) so Firestore rules resolve tenancy.
 */
import admin from 'firebase-admin';

process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:18080';

admin.initializeApp({ projectId: 'capewise-fd-dev' });

const accounts = [
  { uid: 'o2U7PpFq2ofuPvVXNtxF9foxZdw1', email: 'fdavids0214@gmail.com', password: 'CapeWise_Admin_2026!', displayName: 'Super Admin', claims: { role: 'super_admin', superadmin: true, tenantId: null } },
  { uid: 'eKcr8xABVOR2STqPaptsMP3nAUZ2', email: 'admin@companya.com', password: 'TenantAdmin_2026!', displayName: 'Company A Admin', claims: { role: 'tenant_admin', tenantId: 'tenant_companya' } },
  { uid: 'JknQAR4KwQat2hHELdVoMrUs6rk2', email: 'user@companya.com', password: 'StandardUser_2026!', displayName: 'Standard User', claims: { role: 'standard_user', tenantId: 'tenant_companya' } },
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
