/**
 * ============================================================
 * FILE: src/lib/firebaseLazy.ts
 * PURPOSE:
 *   Single-flight dynamic import facade for Firebase SDKs and
 *   CapeWise's Firebase bootstrap (`src/lib/firebase.ts`). Keeps
 *   `vendor-firebase` out of the public entry bundle while allowing
 *   global providers to hydrate Firebase on demand.
 *
 * RESPONSIBILITIES:
 *   - Cache single-flight dynamic imports for `@/lib/firebase`,
 *     `firebase/auth`, `firebase/firestore`, and `@/lib/safeFirestore`
 *   - Expose `getLoadedFirebaseModule()` for synchronous checks after load
 *   - Expose `hasFirebaseSessionHint()` to detect an existing local
 *     auth session without importing the Firebase SDK
 *
 * ARCHITECTURE ROLE:
 *   Lazy boundary between globally mounted React context providers
 *   and the synchronous Firebase singletons in `src/lib/firebase.ts`.
 *
 * KEY ELEMENTS:
 *   - loadFirebaseModule, getLoadedFirebaseModule
 *   - loadFirebaseAuth, loadFirestore, loadSafeFirestore
 *   - hasFirebaseSessionHint
 *
 * DEPENDENCIES:
 *   - Dynamic imports only: ./firebase, ./safeFirestore,
 *     firebase/auth, firebase/firestore
 *
 * DATA FLOW:
 *   Input: On-demand calls from global providers (session hint, user action,
 *     consumer mount, or `/app/*` navigation)
 *   Output: Cached module namespaces; boolean session hint
 * ============================================================
 */

type FirebaseModule = typeof import('./firebase');
type FirebaseAuthModule = typeof import('firebase/auth');
type FirestoreModule = typeof import('firebase/firestore');
type SafeFirestoreModule = typeof import('./safeFirestore');

let firebaseModulePromise: Promise<FirebaseModule> | null = null;
let loadedFirebaseModule: FirebaseModule | null = null;
let firebaseAuthPromise: Promise<FirebaseAuthModule> | null = null;
let firestorePromise: Promise<FirestoreModule> | null = null;
let safeFirestorePromise: Promise<SafeFirestoreModule> | null = null;

export interface FirebaseLazyTestOverrides {
  firebaseModule?: Partial<FirebaseModule>;
  firebaseAuth?: Partial<FirebaseAuthModule>;
  firestore?: Partial<FirestoreModule>;
  safeFirestore?: Partial<SafeFirestoreModule>;
}

/**
 * Test-only hook allowing JSDOM unit tests to inject mocked Firebase modules
 * without live credentials or network access.
 */
export function setFirebaseLazyTestOverrides(overrides: FirebaseLazyTestOverrides): void {
  if (overrides.firebaseModule) {
    loadedFirebaseModule = overrides.firebaseModule as FirebaseModule;
    firebaseModulePromise = Promise.resolve(loadedFirebaseModule);
  }
  if (overrides.firebaseAuth) {
    firebaseAuthPromise = Promise.resolve(overrides.firebaseAuth as FirebaseAuthModule);
  }
  if (overrides.firestore) {
    firestorePromise = Promise.resolve(overrides.firestore as FirestoreModule);
  }
  if (overrides.safeFirestore) {
    safeFirestorePromise = Promise.resolve(overrides.safeFirestore as SafeFirestoreModule);
  }
}

/**
 * Resets cached module promises and test overrides between test cases.
 */
export function resetFirebaseLazyTestOverrides(): void {
  firebaseModulePromise = null;
  loadedFirebaseModule = null;
  firebaseAuthPromise = null;
  firestorePromise = null;
  safeFirestorePromise = null;
}

/**
 * Dynamically loads `@/lib/firebase` once and caches both the in-flight
 * promise and the resolved module namespace.
 */
export function loadFirebaseModule(): Promise<FirebaseModule> {
  if (!firebaseModulePromise) {
    firebaseModulePromise = import('./firebase')
      .then((mod) => {
        loadedFirebaseModule = mod;
        return mod;
      })
      .catch((err) => {
        firebaseModulePromise = null;
        throw err;
      });
  }
  return firebaseModulePromise;
}

/**
 * Returns the already-loaded `@/lib/firebase` module synchronously, or null
 * if Firebase has not been hydrated yet.
 */
export function getLoadedFirebaseModule(): FirebaseModule | null {
  return loadedFirebaseModule;
}

/**
 * Dynamically loads `firebase/auth` once (single-flight cached).
 */
export function loadFirebaseAuth(): Promise<FirebaseAuthModule> {
  if (!firebaseAuthPromise) {
    firebaseAuthPromise = import('firebase/auth').catch((err) => {
      firebaseAuthPromise = null;
      throw err;
    });
  }
  return firebaseAuthPromise;
}

/**
 * Dynamically loads `firebase/firestore` once (single-flight cached).
 */
export function loadFirestore(): Promise<FirestoreModule> {
  if (!firestorePromise) {
    firestorePromise = import('firebase/firestore').catch((err) => {
      firestorePromise = null;
      throw err;
    });
  }
  return firestorePromise;
}

/**
 * Dynamically loads `@/lib/safeFirestore` once (single-flight cached).
 */
export function loadSafeFirestore(): Promise<SafeFirestoreModule> {
  if (!safeFirestorePromise) {
    safeFirestorePromise = import('./safeFirestore').catch((err) => {
      safeFirestorePromise = null;
      throw err;
    });
  }
  return safeFirestorePromise;
}

/**
 * Synchronous, zero-dependency check for whether the browser likely holds an
 * existing Firebase Auth session (written by `browserLocalPersistence` or
 * CapeWise's claims cache). Used on public routes to avoid downloading
 * `vendor-firebase` for cold unauthenticated visitors while preserving
 * signed-in header controls in `PublicLayout`.
 */
export function hasFirebaseSessionHint(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const storage = window.localStorage;
    if (!storage) return false;
    if (storage.getItem('capewise_cached_claims') || storage.getItem('capewise_last_token_refresh')) {
      return true;
    }
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith('firebase:authUser:')) {
        const val = storage.getItem(key);
        if (val && val !== 'null' && val !== '{}') {
          return true;
        }
      }
    }
  } catch {
    // Storage unavailable (private/sandboxed mode): assume no persisted session.
    return false;
  }
  return false;
}
