/**
 * ============================================================
 * FILE: src/backend/firebase.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's backend layer, contributing to overall system architecture.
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
 * FILE: src/backend/firebase.ts
 * PURPOSE:
 *   Lazy initializer for the Firebase Admin app and Firestore
 *   database used by server-side code and cloud function triggers.
 *
 * RESPONSIBILITIES:
 *   - Initialize the Firebase Admin app using application-default credentials
 *   - Expose a cached Firestore instance (getDb)
 *
 * ARCHITECTURE ROLE:
 *   Backend foundation module; other backend modules consume the
 *   admin app and db singletons from here.
 *
 * KEY ELEMENTS:
 *   - getAdminApp
 *   - getDb
 *
 * DEPENDENCIES:
 *   - firebase-admin (app, firestore)
 *
 * DATA FLOW:
 *   Input:
 *     Application Default Credentials / GOOGLE_APPLICATION_CREDENTIALS
 *   Output:
 *     Admin app + Firestore instance (cached singletons)
 *
 * CHANGE NOTES:
 *   - Uses applicationDefault credentials
 *
 * AI AGENT NOTES:
 *   - Server / cloud-function scope only; do not call during client render
 * ============================================================
 */
import { initializeApp, getApps, applicationDefault, App } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

// Lazy initialize Firebase Admin to avoid crashes if credentials aren't set in environment
let adminApp: App | null = null;

export function getAdminApp(): App | null {
  if (!adminApp) {
    try {
      const apps = getApps();
      if (apps.length > 0) {
        adminApp = apps[0];
      } else {
        adminApp = initializeApp({
          credential: applicationDefault()
        });
      }
    } catch (error) {
      console.warn("Could not initialize Firebase Admin SDK. Please ensure GOOGLE_APPLICATION_CREDENTIALS are set.", error);
    }
  }
  return adminApp;
}

/**
 * Retrieves a Firestore database instance from the Firebase Admin SDK.
 * 
 * @returns A Firestore database instance from the initialized Admin app
 * @throws Error if Firebase Admin has not been initialized
 * @note This function depends on getAdminApp() being called first
 */
export function getDb(): Firestore {
  const app = getAdminApp();
  if (!app) throw new Error("Firebase Admin not initialized.");
  return getFirestore(app);
}
