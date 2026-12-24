/**
 * ============================================================
 * FILE: src/server/firebaseAdmin.ts
 * PURPOSE:
 *   Centralized, strictly typed modular Firebase Admin SDK initializer and
 *   accessor module for the Express server (`server.ts`) and `src/server/`.
 *   Replaces legacy default `firebase-admin` namespace imports and untyped
 *   Admin app monkey-patching with modular `firebase-admin/app`,
 *   `firebase-admin/auth`, and `firebase-admin/firestore` APIs.
 *
 * RESPONSIBILITIES:
 *   - Initialize the Firebase Admin `App` singleton with existing-app reuse,
 *     JSON/Base64 `FIREBASE_SERVICE_ACCOUNT_KEY` parsing, and ADC fallback
 *   - Expose null-safe, strictly typed `getAdminApp()`, `getAdminAuth()`, and
 *     `getAdminDb()` accessors
 *   - Support named Firestore database selection with default-database fallback
 *
 * ARCHITECTURE ROLE:
 *   Server-side Firebase Admin foundation module imported by `server.ts`.
 *   Mirrors `functions/src/admin.ts` while remaining independent of `functions/`.
 *
 * KEY ELEMENTS:
 *   - initializeServerAdminApp — initializes or reuses the Firebase Admin App
 *   - getAdminApp — returns the typed `App | null` singleton (with getApps recovery)
 *   - getAdminAuth — returns the typed `Auth | null` service for the active App
 *   - getAdminDb — returns the typed `Firestore | null` instance (named or default)
 *   - hasExplicitFirebaseCredentials — checks whether explicit SA/ADC/emulator env vars are set
 *   - isMissingAdcError — detects google-auth-library NO_ADC_FOUND rejections
 *
 * DEPENDENCIES:
 *   - firebase-admin/app (`App`, `cert`, `getApps`, `initializeApp`)
 *   - firebase-admin/auth (`Auth`, `getAuth`)
 *   - firebase-admin/firestore (`Firestore`, `getFirestore`)
 *   - Environment variables: `FIREBASE_SERVICE_ACCOUNT_KEY`,
 *     `GOOGLE_CLOUD_PROJECT`, `GCLOUD_PROJECT`
 *
 * DATA FLOW:
 *   Input:
 *     Optional `{ projectId, firestoreDatabaseId }` from `firebase-applet-config.json`
 *     and server environment variables
 *   Output:
 *     Typed `App | null`, `Auth | null`, and `Firestore | null` singletons
 *
 * CHANGE NOTES:
 *   - Preserves exact initialization order, ADC fallback, named Firestore DB
 *     selection, and `[INIT]` log messages previously inline in `server.ts`.
 *   - Never attaches compat `.auth()` / `.firestore()` methods onto `App`.
 *
 * AI AGENT NOTES:
 *   - Never import from the root `'firebase-admin'` namespace; use modular
 *     subpath imports only (`firebase-admin/app`, `firebase-admin/auth`,
 *     `firebase-admin/firestore`).
 *   - Keep `functions/` independent of this module (`functions/src/admin.ts`).
 * ============================================================
 */

import { cert, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export interface ServerAdminInitOptions {
  projectId: string | null;
  firestoreDatabaseId?: string;
}

let _adminApp: App | null = null;
let _db: Firestore | null = null;
let _firestoreDatabaseId: string | undefined;

/**
 * Initialize or reuse the Firebase Admin `App` singleton for the Express server.
 * Preserves existing-app reuse, JSON/Base64 service account parsing, and ADC fallback.
 */
export function initializeServerAdminApp(
  options: ServerAdminInitOptions = { projectId: null },
): App | null {
  if (options.firestoreDatabaseId !== undefined) {
    _firestoreDatabaseId = options.firestoreDatabaseId;
  }

  try {
    const existingApps = getApps();
    if (existingApps && existingApps.length > 0 && existingApps[0]) {
      _adminApp = existingApps[0];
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
              const decoded = Buffer.from(
                key.replace(/-/g, '+').replace(/_/g, '/'),
                'base64',
              ).toString('utf8');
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

          const projectId = options.projectId || serviceAccount?.project_id;
          _adminApp = initializeApp({
            credential: cert(serviceAccount as ServiceAccount),
            projectId,
          });
          console.log(`[INIT] Initialized via Service Account for project: ${projectId}`);
        } catch (parseErr: unknown) {
          const msg = parseErr instanceof Error ? parseErr.message : String(parseErr);
          console.error('[INIT] Critical error parsing FIREBASE_SERVICE_ACCOUNT_KEY:', msg);
          console.log('[INIT] Key hint (first 15 chars):', saKey.trim().substring(0, 15));

          const projectId =
            options.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
          _adminApp = initializeApp({ projectId });
          console.log(`[INIT] Falling back to Default Application Credentials for project: ${projectId}`);
        }
      } else {
        const projectId =
          options.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
        _adminApp = initializeApp({ projectId });
        console.log(
          `[INIT] Initialized via Default Application Credentials (no SA key found) for project: ${projectId}`,
        );
      }
    }
  } catch (initErr: unknown) {
    const msg = initErr instanceof Error ? initErr.message : String(initErr);
    console.error('[INIT] Early initialization error:', msg);
    // Continue anyway to see if we can recover later
  }

  return _adminApp;
}

/**
 * Returns the initialized Firebase Admin `App`, recovering from `getApps()[0]`
 * if an app was registered externally, or `null` if uninitialized.
 */
export function getAdminApp(): App | null {
  if (!_adminApp) {
    const apps = getApps();
    if (apps && apps.length > 0 && apps[0]) {
      _adminApp = apps[0];
    }
  }
  return _adminApp;
}

/**
 * Returns the typed Firebase Admin `Auth` service for the active `App`,
 * or `null` if Firebase Admin has not been initialized.
 */
export function getAdminAuth(): Auth | null {
  const app = getAdminApp();
  return app ? getAuth(app) : null;
}

/**
 * Returns the typed Firebase Admin `Firestore` instance for the active `App`,
 * selecting the configured named database when present, or `null` if uninitialized.
 */
export function getAdminDb(firestoreDatabaseId?: string): Firestore | null {
  if (_db) return _db;

  const app = getAdminApp();
  if (!app) {
    console.warn('[INIT] getDb called but adminApp is not initialized yet.');
    return null;
  }

  const dbId = firestoreDatabaseId ?? _firestoreDatabaseId;
  try {
    if (dbId && dbId !== '(default)' && dbId !== '') {
      console.log(`[INIT] Initializing Firestore for database ID: ${dbId}`);
      _db = getFirestore(app, dbId);
    } else {
      console.log('[INIT] Initializing Firestore for default database.');
      _db = getFirestore(app);
    }
    return _db;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[INIT] Failed to initialize Firestore:', msg);
    _db = getFirestore(app);
    return _db;
  }
}

/**
 * Returns true when explicit Firebase/GCP credentials or a local Firestore
 * emulator are configured in the environment.
 */
export function hasExplicitFirebaseCredentials(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(
    env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim() ||
      env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
      env.FIRESTORE_EMULATOR_HOST?.trim(),
  );
}

/**
 * Detects `google-auth-library`'s missing Application Default Credentials error
 * (`NO_ADC_FOUND`), which `@google-cloud/firestore` / `google-gax` can surface
 * as an internal unhandled rejection during `GrpcClient.createStub()`.
 */
export function isMissingAdcError(reason: unknown): boolean {
  const message =
    reason instanceof Error
      ? reason.message
      : typeof reason === 'string'
        ? reason
        : typeof reason === 'object' && reason !== null && 'message' in reason
          ? String((reason as { message?: unknown }).message ?? '')
          : '';
  return message.includes('Could not load the default credentials');
}
