/**
 * ============================================================
 * FILE: functions/src/admin.ts
 * PURPOSE:
 *   Package-local lazy initializer for the Firebase Admin SDK
 *   shared across all Cloud Functions in `functions/src/`.
 *
 * RESPONSIBILITIES:
 *   - Lazily initialize the default Firebase Admin app using
 *     modular `firebase-admin/app` APIs (`getApps`, `initializeApp`)
 *   - Expose `getAdminDb()` backed by `firebase-admin/firestore`
 *   - Expose `getAdminAuth()` backed by `firebase-admin/auth`
 *   - Expose `getAdminFunctions()` backed by `firebase-admin/functions`
 *
 * ARCHITECTURE ROLE:
 *   Self-contained Cloud Functions foundation module. Keeps
 *   `functions/` independent from the root Express app
 *   (`src/backend/firebase.ts`) while matching its modular SDK style.
 *
 * KEY ELEMENTS:
 *   - getAdminDb — returns the Firestore instance for the default app
 *   - getAdminAuth — returns the Auth instance for the default app
 *   - getAdminFunctions — returns the Functions (Cloud Tasks) instance for the default app
 *
 * DEPENDENCIES:
 *   - firebase-admin/app (`getApps`, `initializeApp`, `App`)
 *   - firebase-admin/firestore (`getFirestore`, `Firestore`)
 *   - firebase-admin/auth (`getAuth`, `Auth`)
 *   - firebase-admin/functions (`getFunctions`, `Functions`)
 *
 * DATA FLOW:
 *   Input:
 *     Default Cloud Functions runtime credentials
 *   Output:
 *     Initialized Firebase Admin Firestore, Auth, and Functions singletons
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added `getAdminFunctions()` for Firebase v2 Cloud Tasks fan-out.
 *   - 2026-12-21: Created to replace removed root `firebase-admin`
 *     namespace calls across `gisAgent.ts`, `invite.ts`, and
 *     `watchlistAlerts.ts`.
 *
 * AI AGENT NOTES:
 *   - Do not import from `src/backend/firebase.ts`; `functions/` is
 *     an independent npm package (`functions/AGENTS.md`).
 * ============================================================
 */
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getFunctions, type Functions } from 'firebase-admin/functions';

function ensureAdminApp(): App {
  const apps = getApps();
  return apps.length > 0 ? apps[0] : initializeApp();
}

export function getAdminDb(): Firestore {
  return getFirestore(ensureAdminApp());
}

export function getAdminAuth(): Auth {
  return getAuth(ensureAdminApp());
}

export function getAdminFunctions(): Functions {
  return getFunctions(ensureAdminApp());
}
