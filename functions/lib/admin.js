"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAdminDb = getAdminDb;
exports.getAdminAuth = getAdminAuth;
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
 *
 * ARCHITECTURE ROLE:
 *   Self-contained Cloud Functions foundation module. Keeps
 *   `functions/` independent from the root Express app
 *   (`src/backend/firebase.ts`) while matching its modular SDK style.
 *
 * KEY ELEMENTS:
 *   - getAdminDb — returns the Firestore instance for the default app
 *   - getAdminAuth — returns the Auth instance for the default app
 *
 * DEPENDENCIES:
 *   - firebase-admin/app (`getApps`, `initializeApp`, `App`)
 *   - firebase-admin/firestore (`getFirestore`, `Firestore`)
 *   - firebase-admin/auth (`getAuth`, `Auth`)
 *
 * DATA FLOW:
 *   Input:
 *     Default Cloud Functions runtime credentials
 *   Output:
 *     Initialized Firebase Admin Firestore and Auth singletons
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to replace removed root `firebase-admin`
 *     namespace calls across `gisAgent.ts`, `invite.ts`, and
 *     `watchlistAlerts.ts`.
 *
 * AI AGENT NOTES:
 *   - Do not import from `src/backend/firebase.ts`; `functions/` is
 *     an independent npm package (`functions/AGENTS.md`).
 * ============================================================
 */
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const firestore_1 = require("firebase-admin/firestore");
function ensureAdminApp() {
    const apps = (0, app_1.getApps)();
    return apps.length > 0 ? apps[0] : (0, app_1.initializeApp)();
}
function getAdminDb() {
    return (0, firestore_1.getFirestore)(ensureAdminApp());
}
function getAdminAuth() {
    return (0, auth_1.getAuth)(ensureAdminApp());
}
//# sourceMappingURL=admin.js.map