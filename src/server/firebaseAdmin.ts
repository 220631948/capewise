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
 *   - 2026-12-27: Removed key prefix hint logging, stopped falling back to ADC on
 *     malformed FIREBASE_SERVICE_ACCOUNT_KEY, and rethrow initialization/missing
 *     credential errors in production so deployments fail fast before binding PORT.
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

export type FirebaseAdminConfig = Partial<{
  projectId: string | null;
  firestoreDatabaseId: string | null;
}>;

export let adminApp: App | null = null;
let _db: Firestore | null = null;
let configuredFirestoreDatabaseId: string | undefined;

export function getAdminApp(): App | null {
  if (!adminApp) {
    const apps = getApps();
    if (apps && apps.length > 0 && apps[0]) {
      adminApp = apps[0];
    }
  }
  return adminApp;
}

export function getAdminAuth(): Auth | null {
  const app = getAdminApp();
  return app ? getAuth(app) : null;
}

export function getAdminDb(databaseId?: string): Firestore | null {
  if (_db) return _db;

  const app = getAdminApp();
  if (!app) {
    console.warn('[INIT] getDb called but adminApp is not initialized yet.');
    return null;
  }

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

  const isProduction = process.env.NODE_ENV === 'production';
  const saKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  const hasServiceAccountKey = Boolean(saKey);

  try {
    const existingApps = getApps();
    if (existingApps && existingApps.length > 0 && existingApps[0]) {
      adminApp = existingApps[0];
      console.log('[INIT] Using existing Firebase Admin app.');
    } else {
      // Check for service account key first
      if (saKey) {
        try {
          let key = saKey.trim();
          // Remove potential wrapping quotes
          if (key.startsWith('"') && key.endsWith('"')) {
            key = key.substring(1, key.length - 1);
          }

          let serviceAccount: (ServiceAccount & { project_id?: string }) | null = null;

          // Strategy: Try JSON directly first, then try decoding if it looks like base64
          if (key.startsWith('{')) {
            try {
              serviceAccount = JSON.parse(key);
              console.log('[INIT] SA key parsed as direct JSON.');
            } catch (e) {
              console.error('[INIT] SA key starts with { but failed to parse as JSON.');
              throw e;
            }
          } else {
            // Maybe it is base64?
            try {
              const decoded = Buffer.from(key.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
              if (decoded.trim().startsWith('{')) {
                serviceAccount = JSON.parse(decoded);
                console.log('[INIT] SA key successfully decoded from Base64.');
              }
            } catch {
              // Ignore and try raw parse if it wasn't base64
            }

            if (!serviceAccount) {
              // Last ditch effort: try parsing raw key even if it doesn't start with {
              serviceAccount = JSON.parse(key);
              console.log('[INIT] SA key parsed as raw JSON (no leading { detected).');
            }
          }

          const projectId = config?.projectId || serviceAccount?.project_id || undefined;
          adminApp = initializeApp({
            credential: cert(serviceAccount as ServiceAccount),
            projectId,
          });
          console.log(`[INIT] Initialized via Service Account for project: ${projectId}`);
        } catch (parseErr: unknown) {
          const message = parseErr instanceof Error ? parseErr.message : String(parseErr);
          console.error('[INIT] Critical error parsing FIREBASE_SERVICE_ACCOUNT_KEY:', message);
          throw parseErr;
        }
      } else {
        const hasRuntimeCredentials = Boolean(
          process.env.GOOGLE_APPLICATION_CREDENTIALS ||
          process.env.FIRESTORE_EMULATOR_HOST ||
          process.env.FIREBASE_AUTH_EMULATOR_HOST ||
          process.env.K_SERVICE ||
          process.env.GCE_METADATA_HOST,
        );
        if (isProduction && !hasRuntimeCredentials) {
          throw new Error(
            '[INIT] Firebase Admin credentials are required in production (set FIREBASE_SERVICE_ACCOUNT_KEY or configure GCP ADC).',
          );
        }
        const projectId =
          config?.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || undefined;
        adminApp = initializeApp({ projectId });
        console.log(
          `[INIT] Initialized via Default Application Credentials (no SA key found) for project: ${projectId}`,
        );
      }
    }
  } catch (initErr: unknown) {
    adminApp = null;
    const message = initErr instanceof Error ? initErr.message : String(initErr);
    console.error('[INIT] Early initialization error:', message);
    if (isProduction || hasServiceAccountKey) {
      throw initErr;
    }
    // Continue anyway in non-production to see if we can recover later
  }

  return adminApp;
}
