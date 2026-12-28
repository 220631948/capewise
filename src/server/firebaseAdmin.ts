/**
 * ============================================================
 * FILE: src/server/firebaseAdmin.ts
 * PURPOSE:
 *   Centralized, strictly typed Firebase Admin SDK initializer and
 *   accessor module for the Express server (`server.ts`) and its
 *   downstream route/service dependencies.
 *
 * RESPONSIBILITIES:
 *   - Initialize the Firebase Admin `App` using pure modular
 *     `firebase-admin/app` APIs (`cert`, `getApps`, `initializeApp`)
 *   - Preserve existing credential fallback order: existing app reuse,
 *     JSON/Base64 `FIREBASE_SERVICE_ACCOUNT_KEY` parsing, and ADC fallback
 *   - Expose null-safe typed accessors: `getAdminApp()`, `getAdminAuth()`,
 *     and `getAdminDb()` with named Firestore database selection
 *
 * ARCHITECTURE ROLE:
 *   Server-side Firebase Admin foundation module (`src/server/`).
 *   Keeps `functions/` independent (`functions/src/admin.ts` remains
 *   package-local).
 *
 * KEY ELEMENTS:
 *   - initializeServerAdminApp(config?) — startup initializer
 *   - getAdminApp() — returns `App | null` (with lazy `getApps()` recovery)
 *   - getAdminAuth() — returns `Auth | null` via `getAuth(app)`
 *   - getAdminDb(databaseId?) — returns `Firestore | null` via `getFirestore`
 *
 * DEPENDENCIES:
 *   - firebase-admin/app (`cert`, `getApps`, `initializeApp`, `App`, `ServiceAccount`)
 *   - firebase-admin/auth (`getAuth`, `Auth`)
 *   - firebase-admin/firestore (`getFirestore`, `Firestore`)
 *
 * DATA FLOW:
 *   Input:
 *     Optional `FirebaseAdminConfig` (`projectId`, `firestoreDatabaseId`)
 *     and `process.env.FIREBASE_SERVICE_ACCOUNT_KEY` / ADC environment
 *   Output:
 *     Typed Firebase Admin `App`, `Auth`, and `Firestore` singletons
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Extracted from `server.ts` to eliminate legacy root
 *     `firebase-admin` default import, untyped `adminApp`, and
 *     dynamic `.auth()` compatibility monkey-patching.
 *
 * AI AGENT NOTES:
 *   - Never import the root `'firebase-admin'` namespace here or anywhere
 *     in `server.ts` / `src/server/`. Always use modular subpaths.
 * ============================================================
 */

import { cert, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { parseFirebaseServiceAccountKey } from './config/startupConfig.ts';

export type FirebaseAdminConfig = Partial<{
  projectId: string | null;
  firestoreDatabaseId: string | null;
}>;

export let adminApp: App | null = null;
let _db: Firestore | null = null;
let configuredFirestoreDatabaseId: string | undefined;

export function getAdminApp(): App | null {
  const apps = getApps();
  if (!apps || apps.length === 0) {
    adminApp = null;
    _db = null;
    return null;
  }
  if (!adminApp) {
    adminApp = apps[0] ?? null;
  }
  return adminApp;
}

export function getAdminAuth(): Auth | null {
  const app = getAdminApp();
  return app ? getAuth(app) : null;
}

export function getAdminDb(databaseId?: string): Firestore | null {
  const app = getAdminApp();
  if (!app) {
    console.warn('[INIT] getDb called but adminApp is not initialized yet.');
    return null;
  }

  if (_db) return _db;

  try {
    const dbId = databaseId ?? configuredFirestoreDatabaseId;
    if (dbId && dbId !== '(default)' && dbId !== '') {
      console.log(`[INIT] Initializing Firestore for database ID: ${dbId}`);
      _db = getFirestore(app, dbId);
    } else {
      console.log('[INIT] Initializing Firestore for default database.');
      _db = getFirestore(app);
    }
    return _db;
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    console.error('[INIT] Failed to initialize Firestore:', message);
    _db = getFirestore(app);
    return _db;
  }
}

export function initializeServerAdminApp(config?: FirebaseAdminConfig | null): App | null {
  if (config?.firestoreDatabaseId) {
    configuredFirestoreDatabaseId = config.firestoreDatabaseId;
  }

  const existingApps = getApps();
  if (existingApps && existingApps.length > 0 && existingApps[0]) {
    adminApp = existingApps[0];
    console.log('[INIT] Using existing Firebase Admin app.');
    return adminApp;
  }

  adminApp = null;
  _db = null;

  const isProduction = process.env.NODE_ENV === 'production';
  const saKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim();

  if (saKey) {
    // Reject malformed payloads in ALL environments; never log key material or fall back to ADC.
    const serviceAccount = parseFirebaseServiceAccountKey(saKey);
    const projectId =
      config?.projectId ||
      serviceAccount.projectId ||
      serviceAccount.project_id ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.GCLOUD_PROJECT ||
      undefined;

    try {
      adminApp = initializeApp({
        credential: cert(serviceAccount as ServiceAccount),
        projectId,
      });
      console.log(`[INIT] Initialized via Service Account for project: ${projectId}`);
      return adminApp;
    } catch (initErr: unknown) {
      const message = initErr instanceof Error ? initErr.message : String(initErr);
      throw new Error(
        `[INIT] Failed to initialize Firebase Admin with FIREBASE_SERVICE_ACCOUNT_KEY: ${message}`,
      );
    }
  }

  if (isProduction) {
    throw new Error(
      '[INIT] FIREBASE_SERVICE_ACCOUNT_KEY is required in production; refusing to fall back to Application Default Credentials.',
    );
  }

  const projectId =
    config?.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || undefined;
  adminApp = initializeApp({ projectId });
  console.log(
    `[INIT] Initialized via Default Application Credentials (no SA key found) for project: ${projectId}`,
  );
  return adminApp;
}
