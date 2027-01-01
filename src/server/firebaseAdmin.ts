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
 *   - 2026-12-30: Added null-safe getAdminStorage() via modular firebase-admin/storage
 *     for account deletion avatar cleanup.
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
import { getStorage, type Storage } from 'firebase-admin/storage';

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

export function getAdminStorage(): Storage | null {
  const app = getAdminApp();
  return app ? getStorage(app) : null;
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

  try {
    const existingApps = getApps();
    if (existingApps && existingApps.length > 0 && existingApps[0]) {
      adminApp = existingApps[0];
      console.log('[INIT] Using existing Firebase Admin app.');
    } else {
      // Check for service account key first
      const saKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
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
          console.log('[INIT] Key hint (first 15 chars):', saKey.trim().substring(0, 15));

          const projectId =
            config?.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || undefined;
          adminApp = initializeApp({ projectId });
          console.log(`[INIT] Falling back to Default Application Credentials for project: ${projectId}`);
        }
      } else {
        const projectId =
          config?.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || undefined;
        adminApp = initializeApp({ projectId });
        console.log(
          `[INIT] Initialized via Default Application Credentials (no SA key found) for project: ${projectId}`,
        );
      }
    }
  } catch (initErr: unknown) {
    const message = initErr instanceof Error ? initErr.message : String(initErr);
    console.error('[INIT] Early initialization error:', message);
    // Continue anyway to see if we can recover later
  }

  return adminApp;
}
