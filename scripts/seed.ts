/**
 * ============================================================
 * FILE: scripts/seed.ts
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
 * FILE: scripts/seed.ts
 * PURPOSE:
 *   TypeScript seeding script for the CapeWise project. Boots
 *   Firebase Admin from firebase-applet-config.json /
 *   FIREBASE_SERVICE_ACCOUNT_KEY, then seeds a tenant, users (with
 *   role/tenantId custom claims), suburbs, properties (ERFs) and
 *   dev feature flags, and exports credential files.
 *
 * RESPONSIBILITIES:
 *   - Initialize Firebase Admin (projectId + Firestore dbId from config)
 *   - Create auth users (super admin / tenant admin / standard user) with custom claims
 *   - Seed Firestore: tenant, user_profiles, suburbs, properties/ERFs, dev feature flags
 *   - Write seeded_credentials.json and credentials_export.md
 *
 * ARCHITECTURE ROLE:
 *   Developer/ops tooling; not part of the runtime application.
 *
 * KEY ELEMENTS:
 *   - seedDatabase()
 *   - usersToCreate (admin / tenant-admin / standard-user)
 *   - suburbsToSeed, propertiesToSeed
 *
 * DEPENDENCIES:
 *   - firebase-admin, node:path, node:fs, node:crypto
 *   - firebase-applet-config.json; env FIREBASE_SERVICE_ACCOUNT_KEY
 *
 * DATA FLOW:
 *   Input:
 *     firebase-applet-config.json + service-account env credential
 *   Output:
 *     Firestore writes, Auth user creation, seeded_credentials.json + credentials_export.md
 *
 * CHANGE NOTES:
 *   - projectId resolved from config file first, then GOOGLE_CLOUD_PROJECT / GCLOUD_PROJECT env
 *   - Contains hardcoded demo passwords (dev seed only)
 *   - 2026-10-03: all initializeApp calls pass distinct app name SEED_APP_NAME
 *     ('capewise-seed') — the imported ../src/server/functions/seedDatabase runs a
 *     module-scope initializeApp() that claims [DEFAULT]; re-init with different
 *     options crashed the seed (app/invalid-app-options)
 *
 * AI AGENT NOTES:
 *   - Run with FIREBASE_SERVICE_ACCOUNT_KEY set; do not target production
 * ============================================================
 */
import admin from 'firebase-admin';
import { App, initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { resolveSeedPasswords } from '../src/server/functions/seedDatabase';
import { withSpatialBuckets } from '../src/server/tiles/spatialBuckets.ts';

// Force load envs if using dotenv (optional, but good practice for local scripts)
// import * as dotenv from 'dotenv';
// dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

// App name must be distinct from [DEFAULT]: importing ../src/server/functions/seedDatabase
// executes a module-scope initializeApp() with no options, which claims the [DEFAULT] app
// with a different configuration — this script's own initializeApp then throws
// app/invalid-app-options and the catch-block fallback re-throws the same error.
const SEED_APP_NAME = 'capewise-seed';

async function seedDatabase() {
  console.log('Starting database seeding process...');

  // Load config
  let firebaseConfig: any;
  try {
    const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const fileContent = fs.readFileSync(configPath, 'utf8');
      firebaseConfig = JSON.parse(fileContent);
      console.log(`Loaded firebase-applet-config.json for project: ${firebaseConfig?.projectId}`);
      if (firebaseConfig?.projectId) {
        process.env.GOOGLE_CLOUD_PROJECT = firebaseConfig.projectId;
        process.env.GCLOUD_PROJECT = firebaseConfig.projectId;
      }
    } else {
      console.log('No firebase-applet-config.json found. Proceeding with env vars.');
    }
  } catch (e) {
    console.error('Error reading firebase-applet-config.json:', e);
  }

  // Initialize Firebase Admin
  let adminApp: App;
  try {
    const saKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (saKey) {
      let key = saKey.trim();
      if (key.startsWith('"') && key.endsWith('"')) {
        key = key.substring(1, key.length - 1);
      }

      let serviceAccount: any = null;
      if (key.startsWith('{')) {
        serviceAccount = JSON.parse(key);
      } else {
        try {
          const decoded = Buffer.from(key.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
            'utf8'
          );
          if (decoded.trim().startsWith('{')) {
            serviceAccount = JSON.parse(decoded);
          }
        } catch (e) {}

        if (!serviceAccount) serviceAccount = JSON.parse(key);
      }

      const projectId = firebaseConfig?.projectId || serviceAccount.project_id;
      adminApp = initializeApp(
        {
          credential: cert(serviceAccount),
          projectId,
        },
        SEED_APP_NAME
      );
      console.log(`Initialized via Service Account for project: ${projectId}`);
    } else {
      const projectId =
        firebaseConfig?.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
      adminApp = initializeApp({ projectId }, SEED_APP_NAME);
      console.log(`Initialized via Default Application Credentials for project: ${projectId}`);
    }
  } catch (err: any) {
    console.error(
      'Failed to parse Service Account, falling back to Default Application Credentials:',
      err.message
    );
    const projectId =
      firebaseConfig?.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
    adminApp = initializeApp({ projectId }, SEED_APP_NAME);
    console.log('Initialized via Default Application Credentials for project: ' + projectId);
  }

  const dbId = firebaseConfig?.firestoreDatabaseId;
  const db = getFirestore(adminApp, dbId || undefined);

  try {
    const tenantId = 'tenant_companya';

    // Create Tenant
    console.log(`Setting up tenant: ${tenantId}...`);
    await db.collection('tenants').doc(tenantId).set(
      {
        id: tenantId,
        name: 'Company A',
        status: 'active',
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    // Cryptographically secure password resolution (ENV with secure random fallback)
    const { superAdminPassword, tenantAdminPassword, standardUserPassword } =
      resolveSeedPasswords();

    // Test-user identity sourced from DEV_TEST_* env vars (see .env.example).
    // Never hardcode personal emails or production UIDs in seed scripts.
    const devTestUser = (role, fallbackEmail, fallbackUid) => {
      const key = {
        super_admin: 'SUPERADMIN',
        tenant_admin: 'TENANT_ADMIN',
        standard_user: 'USER',
      }[role];
      return {
        email: process.env[`DEV_TEST_${key}_EMAIL`] || fallbackEmail,
        uid: process.env[`DEV_TEST_${key}_UID`] || fallbackUid,
      };
    };
    const superAdmin = devTestUser(
      'super_admin',
      'dev-superadmin@example.local',
      'o2U7PpFq2ofuPvVXNtxF9foxZdw1'
    );
    const tenantAdmin = devTestUser(
      'tenant_admin',
      'dev-tenant-admin@example.local',
      'eKcr8xABVOR2STqPaptsMP3nAUZ2'
    );
    const standardUser = devTestUser(
      'standard_user',
      'dev-user@example.local',
      'JknQAR4KwQat2hHELdVoMrUs6rk2'
    );

    const usersToCreate = [
      {
        uid: superAdmin.uid,
        email: superAdmin.email,
        password: superAdminPassword,
        role: 'super_admin',
        isSuperAdmin: true,
        tenantId: null,
        displayName: 'System SuperAdmin',
      },
      {
        uid: tenantAdmin.uid,
        email: tenantAdmin.email,
        password: tenantAdminPassword,
        role: 'tenant_admin',
        isSuperAdmin: false,
        tenantId: tenantId,
        displayName: 'Organization Admin',
      },
      {
        uidToSet: standardUser.uid,
        email: standardUser.email,
        password: standardUserPassword,
        role: 'standard_user',
        isSuperAdmin: false,
        tenantId: tenantId,
        displayName: 'Standard User',
      },
    ];

    const createdUsers = [];

    for (const u of usersToCreate) {
      console.log(`Processing user: ${u.email}...`);
      const setUid = (u as any).uidToSet || u.uid;
      let authUser: { uid: string } = { uid: setUid };

      try {
        let existing: { uid: string } | null = null;
        try {
          existing = await getAuth(adminApp).getUserByEmail(u.email);
        } catch (e) {
          // User does not exist — that's fine, we'll create them.
        }

        if (existing) {
          // Idempotent re-seed: update the existing Auth record so the
          // seed password is actually applied (not just written to local files).
          await getAuth(adminApp).updateUser(existing.uid, {
            email: u.email,
            password: u.password,
            emailVerified: true,
            displayName: u.displayName,
          });
          authUser = { uid: existing.uid };
          console.log(`Updated existing Auth user ${u.email} (uid=${existing.uid}).`);
        } else {
          const created = await getAuth(adminApp).createUser({
            uid: setUid,
            email: u.email,
            password: u.password,
            displayName: u.displayName,
            emailVerified: true,
          });
          authUser = created;
        }

        const claims: any = {
          role: u.role,
          tenantId: u.tenantId,
          isSuperAdmin: u.isSuperAdmin,
        };
        await getAuth(adminApp).setCustomUserClaims(authUser.uid, claims);
        console.log(`Set custom claims for ${u.email}:`, claims);
      } catch (authErr: any) {
        console.warn(
          `[WARN] Failed to configure Firebase Auth user ${u.email} in cloud: ${authErr.message || authErr}. Proceeding with Firestore profile creation.`
        );
      }

      const userProfile = {
        uid: authUser.uid,
        email: u.email,
        fullName: u.displayName,
        role: u.role,
        tenantId: u.tenantId,
        isSuperAdmin: u.isSuperAdmin,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
        defaultZoom: 12,
        defaultBasemap: 'hybrid',
        theme: 'dark-intelligence',
      };

      await db.collection('users').doc(authUser.uid).set(userProfile, { merge: true });
      await db.collection('user_profiles').doc(authUser.uid).set(userProfile, { merge: true });
      console.log(`Created profile for ${u.email} in Firestore.`);

      // Export the password that was applied to live Auth (createUser or
      // updateUser above), so credentials_export.md always matches Auth.
      createdUsers.push({
        email: u.email,
        password: u.password,
        uid: authUser.uid,
        role: u.role,
        tenantId: u.tenantId,
      });
    }

    // Export generated credentials to local secure container files
    const jsonExportPath = path.join(process.cwd(), 'seeded_credentials.json');
    const mdExportPath = path.join(process.cwd(), 'credentials_export.md');

    fs.writeFileSync(jsonExportPath, JSON.stringify(createdUsers, null, 2), 'utf8');

    const mdContent = `
# CapeWise GIS — Generated Seeder Credentials

| Role | Email Identifier | Auto-Generated Secure Password | UID | Tenant Container |
| :--- | :--- | :--- | :--- | :--- |
| **Super Admin** | \`${createdUsers[0].email}\` | \`${createdUsers[0].password}\` | \`${createdUsers[0].uid}\` | *System-Global* |
| **Tenant Admin** | \`${createdUsers[1].email}\` | \`${createdUsers[1].password}\` | \`${createdUsers[1].uid}\` | \`${createdUsers[1].tenantId}\` |
| **Standard User** | \`${createdUsers[2].email}\` | \`${createdUsers[2].password}\` | \`${createdUsers[2].uid}\` | \`${createdUsers[2].tenantId}\` |

---
*Date Generated: ${new Date().toISOString()}*
*Security Clearance: High*
*These credentials have been exported and logged programmatically.*
`;
    fs.writeFileSync(mdExportPath, mdContent.trim(), 'utf8');

    console.log(
      '[SEED] Local seeder script triggered. Successfully generated secure credentials and exported files.'
    );
    createdUsers.forEach((r) => {
      console.log(`[SEED_CRED] Role: ${r.role} | Email: ${r.email} | Pass: ${r.password}`);
    });

    // Seed Additional Orgs/Tenants
    console.log('Setting up secondary tenant: tenant_companyb...');
    await db.collection('tenants').doc('tenant_companyb').set(
      {
        id: 'tenant_companyb',
        name: 'Company B (Secondary GIS Tenant)',
        status: 'active',
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    // Seed Suburbs
    console.log('Seeding suburbs...');
    const suburbsToSeed = [
      { name: 'Manenberg', code: '7764', region: 'Cape Flats', avgLandValueZar: 1200000 },
      { name: 'Hanover Park', code: '7764', region: 'Cape Flats', avgLandValueZar: 1100000 },
      { name: 'Athlone', code: '7764', region: 'Cape Flats', avgLandValueZar: 2500000 },
      { name: 'Gugulethu', code: '7750', region: 'Cape Flats', avgLandValueZar: 1300000 },
      {
        name: 'Mitchells Plain',
        code: '7785',
        region: 'Cape Flats East',
        avgLandValueZar: 1800000,
      },
    ];
    for (const sub of suburbsToSeed) {
      await db
        .collection('suburbs')
        .doc(sub.name.toLowerCase().replace(/\s+/g, '-'))
        .set(sub, { merge: true });
    }

    // Seed Properties (erfs and tenant properties)
    console.log('Seeding properties...');
    const propertiesToSeed = [
      {
        id: 'erf-8001-1234',
        erfNumber: '1234',
        allotmentArea: 'Cape Town CBD',
        zoning: 'MU3',
        lastValuation: 14500000,
        landValue: 5000000,
        improvementValue: 9500000,
        address: '12 Loop Street, Cape Town CBD',
        extentSqm: 450,
        center: { lat: -33.922, lng: 18.4215 },
        bedrooms: 0,
        propertyType: 'Commercial',
        status: 'Active',
      },
      {
        id: 'erf-8005-5678',
        erfNumber: '5678',
        allotmentArea: 'Sea Point',
        zoning: 'GR4',
        lastValuation: 22000000,
        landValue: 10000000,
        improvementValue: 12000000,
        address: '88 Beach Road, Sea Point',
        extentSqm: 650,
        center: { lat: -33.9189, lng: 18.3889 },
        bedrooms: 3,
        propertyType: 'Residential',
        status: 'Active',
      },
      {
        id: 'erf-7700-9101',
        erfNumber: '9101',
        allotmentArea: 'Rondebosch',
        zoning: 'SR1',
        lastValuation: 8500000,
        landValue: 4000000,
        improvementValue: 4500000,
        address: '34 Belmont Road, Rondebosch',
        extentSqm: 800,
        center: { lat: -33.9615, lng: 18.4716 },
        bedrooms: 4,
        propertyType: 'Residential',
        status: 'Active',
      },
      {
        id: 'erf-7925-4321',
        erfNumber: '4321',
        allotmentArea: 'Woodstock',
        zoning: 'MU2',
        lastValuation: 6800000,
        landValue: 2800000,
        improvementValue: 4000000,
        address: '105 Albert Road, Woodstock',
        extentSqm: 350,
        center: { lat: -33.9272, lng: 18.4468 },
        bedrooms: 2,
        propertyType: 'Commercial/Residential',
        status: 'Active',
      },
      {
        id: 'erf-7785-8765',
        erfNumber: '8765',
        allotmentArea: 'Mitchells Plain',
        zoning: 'SR2',
        lastValuation: 1800000,
        landValue: 600000,
        improvementValue: 1200000,
        address: '12 Symphony Way, Mitchells Plain',
        extentSqm: 250,
        center: { lat: -34.0483, lng: 18.6047 },
        bedrooms: 3,
        propertyType: 'Residential',
        status: 'Active',
      },
    ];

    for (const prop of propertiesToSeed) {
      const enrichedProp = withSpatialBuckets(prop);
      await db.collection('erfs').doc(prop.id).set(enrichedProp, { merge: true });
      await db
        .collection('tenants')
        .doc('tenant_companya')
        .collection('properties')
        .doc(prop.id)
        .set(enrichedProp, { merge: true });
    }

    console.log('Seeding feature flags...');
    const devFeatureFlags = {
      enable3DMap: true,
      enableGisAgent: true,
      enableVoiceSearch: true,
      enableOfflineCache: true,
      updatedAt: FieldValue.serverTimestamp(),
    };
    await db.collection('feature_flags').doc('dev').set(devFeatureFlags, { merge: true });

    console.log('Database seeded successfully!');
    process.exit(0);
  } catch (err: any) {
    console.error('Seed Error:', err);
    process.exit(1);
  }
}

seedDatabase();
