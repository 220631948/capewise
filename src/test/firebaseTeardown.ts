/**
 * ============================================================
 * FILE: src/test/firebaseTeardown.ts
 * PURPOSE:
 *   Shared Firebase/Firestore teardown helper for Node unit tests so suites
 *   that transitively import `src/lib/firebase.ts` close Firestore streams and
 *   Firebase Auth listeners cleanly instead of hanging the Node event loop.
 *
 * RESPONSIBILITIES:
 *   - Terminate any active Firestore singleton (`__FIREBASE_DB_SINGLETON__`)
 *   - Delete all initialized Firebase app instances via `deleteApp()`
 *   - Stay a zero-side-effect no-op when no Firebase app was initialized
 *   - Register an `after` hook from `node:test` via `registerFirebaseTeardown()`
 *
 * ARCHITECTURE ROLE:
 *   Test-only teardown utility consumed by unit suites that mount components
 *   or hooks importing `@/lib/firebase`.
 *
 * KEY ELEMENTS:
 *   - teardownFirebase, registerFirebaseTeardown
 *
 * DEPENDENCIES:
 *   - node:test (after)
 *   - firebase/app (getApps, deleteApp)
 *   - firebase/firestore (terminate, type Firestore)
 *
 * DATA FLOW:
 *   Input:  Active Firebase apps / global Firestore singleton (if initialized)
 *   Output: Closed Firestore streams and deleted Firebase apps; prompt process exit
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to eliminate the 92.2s post-pass Firestore Listen
 *     hang in Node unit tests such as `FilterPanel.unit.test.tsx`.
 * ============================================================
 */

import { after } from 'node:test';
import { deleteApp, getApps } from 'firebase/app';
import { terminate, type Firestore } from 'firebase/firestore';

type GlobalWithFirebaseSingleton = typeof globalThis & {
  __FIREBASE_DB_SINGLETON__?: Firestore;
};

/**
 * Terminate any initialized Firestore singleton and delete all Firebase apps.
 * Safe no-op when `src/lib/firebase.ts` was never initialized during the suite.
 */
export async function teardownFirebase(): Promise<void> {
  const apps = getApps();
  const g = globalThis as GlobalWithFirebaseSingleton;
  const db = g.__FIREBASE_DB_SINGLETON__;

  if (db) {
    delete g.__FIREBASE_DB_SINGLETON__;
    await terminate(db).catch(() => {});
  }

  if (apps.length === 0) {
    return;
  }

  await Promise.all(apps.map((app) => deleteApp(app).catch(() => {})));
}

/**
 * Register a `node:test` `after` hook that calls `teardownFirebase()`.
 * Call once at top-level or inside a `describe` block in suites that may
 * transitively initialize `src/lib/firebase.ts`.
 */
export function registerFirebaseTeardown(): void {
  after(async () => {
    await teardownFirebase();
  });
}
