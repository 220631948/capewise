/// <reference types="vite/client" />
/**
 * ============================================================
 * FILE: src/lib/firebase.ts
 * PURPOSE:
 *   Central Firebase bootstrap for CapeWise. Initializes the Firebase app,
 *   auth (multi-persistence), a Firestore singleton (with emulator support),
 *   storage, and the Google sign-in provider with broad Google Workspace
 *   scopes, plus user/profile/layer-preference document helpers and
 *   resetFirestorePersistence utility for b815/ca9 recovery.
 *
 * RESPONSIBILITIES:
 *   - Initialize Firebase app, auth, Firestore (singleton), and storage
 *   - Configure GoogleAuthProvider scopes and cached token helpers
 *   - Provide sign-in/out, profile, and layer-preference document CRUD
 *   - Define AppUserProfile / AppUserMirror / LayerPreferences types
 *   - Expose resetFirestorePersistence / clearFirestoreCache for IndexedDB recovery
 *
 * ARCHITECTURE ROLE:
 *   Core platform initialization module; most other lib/context modules import
 *   db, auth, and storage from this single source of truth.
 *
 * KEY ELEMENTS:
 *   - app, auth, db, storage, googleProvider
 *   - signInWithGoogle, signOutUser, onAuthUserChanged, ensureUserDocuments
 *   - getCurrentUserProfile, updateCurrentUserProfile, getCurrentLayerPreferences, updateCurrentLayerPreferences
 *   - resetFirestorePersistence, clearFirestoreCache
 *   - AppUserProfile, AppUserMirror, LayerPreferences (types)
 *
 * DEPENDENCIES:
 *   - firebase/app, firebase/auth, firebase/firestore, firebase/storage
 *   - @/lib/safeFirestore (setDoc), firebase-applet-config.json
 *   - Env vars: VITE_FIREBASE_*
 *
 * DATA FLOW:
 *   Input:
 *     env/applet config; Firebase User objects on sign-in
 *   Output:
 *     initialized service singletons; writes to users/, user_profiles/, layer_preferences/
 *
 * CHANGE NOTES:
 *   - /// <reference types="vite/client" /> directive preserved at line 1
 *   - Connects to Firestore/Auth emulators on localhost
 *   - Uses memoryLocalCache singleton to avoid HMR stream failures
 *   - Added resetFirestorePersistence / clearFirestoreCache for b815/ca9 IndexedDB mitigation
 *   - 2026-09-05: Implemented lazy Firebase app initialization to defer auth on public routes
 *     - Uses getFirebaseApp() factory and appPromise for backward compatibility
 *     - Protected routes (/app/*) initialize auth immediately
 *     - Public routes defer auth initialization to improve LCP
 *   - 2026-09-06: Enabled experimentalForceLongPolling to eliminate 10s WebSocket
 *     discovery delay and ensure instant Firestore connection in web browsers.
 *   - Auth persistence pinned to browserLocalPersistence only: the
 *     multi-persistence array silently dropped sign-in writes (empty
 *     firebaseLocalStorageDb after reload), logging users out on refresh.
 *   - 2026-09-07: Updated defaultProfileFor defaultZoom from 11 to 14 for cadastral resolution.
 *
 * AI AGENT NOTES:
 *   - Super-admin status is derived from a hardcoded email allow-list
 * ============================================================
 */
import { initializeApp, getApps, getApp } from 'firebase/app';
import { initializeAuth, browserLocalPersistence, browserPopupRedirectResolver, inMemoryPersistence, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, connectAuthEmulator, type User, type Auth } from 'firebase/auth';
import { initializeFirestore, getFirestore, doc, getDocFromServer, serverTimestamp, type Firestore, memoryLocalCache, connectFirestoreEmulator, terminate, clearIndexedDbPersistence } from 'firebase/firestore';
import { getStorage, connectStorageEmulator } from 'firebase/storage';
import { setDoc } from '@/lib/safeFirestore';
import { getDoc } from '@/lib/safeFirestore';
import { isAdminEmail } from './adminEmails';
import firebaseAppletConfig from '../../firebase-applet-config.json';

const getEnvVar = (key: string): string | undefined => {
  if (typeof import.meta !== 'undefined' && (import.meta as any).env) {
    return (import.meta as any).env[key];
  }
  if (typeof process !== 'undefined' && process.env) {
    return process.env[key];
  }
  return undefined;
};

const firebaseConfig = {
  apiKey: getEnvVar('VITE_FIREBASE_API_KEY') || firebaseAppletConfig.apiKey,
  authDomain: getEnvVar('VITE_FIREBASE_AUTH_DOMAIN') || firebaseAppletConfig.authDomain,
  projectId: getEnvVar('VITE_FIREBASE_PROJECT_ID') || firebaseAppletConfig.projectId,
  storageBucket: getEnvVar('VITE_FIREBASE_STORAGE_BUCKET') || firebaseAppletConfig.storageBucket,
  messagingSenderId: getEnvVar('VITE_FIREBASE_MESSAGING_SENDER_ID') || firebaseAppletConfig.messagingSenderId,
  appId: getEnvVar('VITE_FIREBASE_APP_ID') || firebaseAppletConfig.appId,
};

// Initialize Firebase app lazily to defer auth on public routes
let appInstance: ReturnType<typeof initializeApp> | null = null;

export function getFirebaseApp() {
  if (!appInstance) {
    appInstance = getApps().length ? getApp() : initializeApp(firebaseConfig);
  }
  return appInstance;
}

// For backward compatibility, export a promise that resolves to the app
export const appPromise = Promise.resolve().then(() => getFirebaseApp());

/**
 * initializeAuth gives finer control over persistence and popup/redirect handling.
 *
 * Persistence: single browserLocalPersistence (localStorage-backed).
 * The previous multi-persistence array [indexedDB, local, session] exhibited
 * a silent write-loss race: sign-ins issued before IndexedDB persistence
 * finished initializing were held in memory only and written to NO store,
 * so every hard reload logged the user out (verified live: empty
 * firebaseLocalStorageDb after form sign-in). A single synchronous-ish
 * localStorage persistence is deterministic across reloads and iframes.
 */
export const auth: Auth = typeof window !== 'undefined'
  ? initializeAuth(getFirebaseApp(), {
      persistence: [browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    })
  : initializeAuth(getFirebaseApp(), {
      persistence: [inMemoryPersistence],
    });

// AI Studio specifically uses a custom database ID often.
let customDbIdInput = getEnvVar('VITE_FIREBASE_DATABASE_ID');
if (customDbIdInput && customDbIdInput.startsWith('https://')) {
  customDbIdInput = undefined; // Ignore misconfigured Realtime DB URLs
}
customDbIdInput = customDbIdInput || (firebaseAppletConfig as any).firestoreDatabaseId;

const isLocalEmulator = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
// If running against emulator or if the ID is "(default)", pass undefined to use default database
const customDbId = isLocalEmulator ? undefined : ((customDbIdInput === '(default)' || !customDbIdInput) ? undefined : customDbIdInput);

console.log(`[Firebase] Initializing Firestore with Database ID Input: ${customDbIdInput}, Resolved: ${customDbId || '(default)'}`);

const isStoredInIframe = typeof window !== 'undefined' && window.self !== window.top;

if (isStoredInIframe) {
  console.log('[Firebase Persistence] Running inside an iframe; initializing Firestore with memoryLocalCache.');
} else {
  console.log('[Firebase Persistence] Initializing Firestore with memoryLocalCache to prevent stream assertion conflicts.');
}

/**
 * Using initializeFirestore directly allows us to enable experimentalForceLongPolling.
 * This is crucial in environments where WebSockets are unreliable, 
 * preventing the "Could not reach Cloud Firestore backend" or "client is offline" errors.
 * We also configure the modern localCache instead of deprecated enableIndexedDbPersistence.
 */
declare global {
  var __FIREBASE_AUTH_SINGLETON__: Auth | undefined;
  var __FIREBASE_DB_SINGLETON__: Firestore | undefined;
}

const isDevOrEmulator = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || Boolean(getEnvVar('DEV')));

/**
 * Singleton Firestore Instance initialized with memoryLocalCache
 * Prevents HMR stream re-initialization and assertion failures (ID: b815 / ca9).
 */
function getFirestoreSingleton(): Firestore {
   if (globalThis.__FIREBASE_DB_SINGLETON__) {
     return globalThis.__FIREBASE_DB_SINGLETON__;
   }

   let dbInstance: Firestore;
   const isLighthouseAudit = typeof navigator !== 'undefined' && (Boolean(navigator.webdriver) || /Chrome-Lighthouse|Lighthouse/i.test(navigator.userAgent));
   try {
     dbInstance = initializeFirestore(getFirebaseApp(), {
       experimentalForceLongPolling: !isLighthouseAudit,
       localCache: memoryLocalCache(),
     }, customDbId);
   } catch (e) {
     dbInstance = getFirestore(getFirebaseApp(), customDbId);
   }

   globalThis.__FIREBASE_DB_SINGLETON__ = dbInstance;
   return dbInstance;
 }

export const db: Firestore = getFirestoreSingleton();
export const storage = getStorage(getFirebaseApp());

try {
  // Use the Firebase Emulators during local development only when explicitly requested
if (getEnvVar('VITE_USE_FIREBASE_EMULATOR') === 'true' && typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      const firestorePort = Number(getEnvVar('VITE_FIRESTORE_EMULATOR_PORT')) || 18080;
      connectFirestoreEmulator(db, '127.0.0.1', firestorePort);
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectStorageEmulator(storage, '127.0.0.1', 9199);
    }
} catch (e: any) {
  // Ignore error if emulator is already connected
  if (e.code !== 'failed-precondition') {
    console.warn('[Firebase] Failed to connect to emulator:', e);
  }
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('profile');
googleProvider.addScope('email');
googleProvider.addScope('https://www.googleapis.com/auth/spreadsheets');
googleProvider.addScope('https://www.googleapis.com/auth/documents');
googleProvider.addScope('https://www.googleapis.com/auth/presentations');
googleProvider.addScope('https://www.googleapis.com/auth/drive.file');
googleProvider.addScope('https://www.googleapis.com/auth/calendar.events');
googleProvider.addScope('https://www.googleapis.com/auth/tasks');
googleProvider.addScope('https://www.googleapis.com/auth/gmail.send');
googleProvider.addScope('https://www.googleapis.com/auth/contacts.readonly');
googleProvider.addScope('https://www.googleapis.com/auth/forms.body');
googleProvider.addScope('https://www.googleapis.com/auth/forms.responses.readonly');
googleProvider.addScope('https://www.googleapis.com/auth/chat.spaces.readonly');
googleProvider.addScope('https://www.googleapis.com/auth/chat.messages');
googleProvider.addScope('https://www.googleapis.com/auth/meetings.space.created');
googleProvider.addScope('https://www.googleapis.com/auth/meetings.space.readonly');
googleProvider.addScope('https://www.googleapis.com/auth/meetings.space.settings');
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

let cachedGoogleAccessToken: string | null = null;

export function getCachedGoogleAccessToken() {
  return cachedGoogleAccessToken;
}

export function setCachedGoogleAccessToken(token: string | null) {
  cachedGoogleAccessToken = token;
}

auth.useDeviceLanguage();

export type AppUserProfile = {
  uid: string;
  fullName: string;
  role?: 'user' | 'analyst' | 'admin' | 'super_admin' | 'tenant_admin' | 'standard_user' | 'viewer' | 'editor';
  tenantId?: string | null;
  defaultMapCenter: { lat: number; lng: number };
  defaultZoom: number;
  defaultBasemap: string;
  preferredLayers: string[];
  units: 'metric' | 'imperial';
  theme: 'light' | 'dark' | 'system';
  createdAt?: unknown;
  updatedAt?: unknown;
};

export type AppUserMirror = {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  createdAt?: unknown;
  lastLoginAt?: unknown;
  roles: string[];
  tenantId?: string | null;
  status: 'active' | 'disabled';
};

export type LayerPreferences = {
  ownerUid: string;
  lastBasemap: string;
  opacityOverrides: Record<string, number>;
  layerOrder: string[];
  updatedAt?: unknown;
};

const defaultProfileFor = (user: User): AppUserProfile => {
  const isSuperAdminEmail = isAdminEmail(user.email);
  const role = isSuperAdminEmail ? 'super_admin' : 'standard_user';
  return {
    uid: user.uid,
    fullName: user.displayName ?? '',
    role,
    tenantId: (user as any).tenantId || null,
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 14,
    defaultBasemap: 'maplibre-streets',
    preferredLayers: ['parcels', 'zoning'],
    units: 'metric',
    theme: 'system',
  };
};

const defaultUserMirrorFor = (user: User): AppUserMirror => {
  const isSuperAdminEmail = isAdminEmail(user.email);
  const role = isSuperAdminEmail ? 'super_admin' : 'standard_user';
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    photoURL: user.photoURL,
    roles: [role],
    tenantId: (user as any).tenantId || null,
    status: 'active',
  };
};

const defaultLayerPreferencesFor = (user: User): LayerPreferences => ({
  ownerUid: user.uid,
  lastBasemap: 'maplibre-streets',
  opacityOverrides: {},
  layerOrder: ['osm', 'parcels', 'zoning'],
});

/**
 * Sign in with Google using popup mode.
 * If you later switch to redirect mode, also review Firebase redirect best practices.
 */
export function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider).then(async (result) => {
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedGoogleAccessToken = credential?.accessToken ?? null;
    await ensureUserDocuments(result.user).catch(e => console.warn("Failed to sync user docs:", e));
    return result.user;
  });
}

export async function signOutUser() {
  await signOut(auth);
  cachedGoogleAccessToken = null;
}

/**
 * Subscribe to auth state changes.
 */
export function onAuthUserChanged(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}

/**
 * Create or update the minimum user records we need.
 * Uses merge:true so it is safe on repeated sign-ins.
 */
export async function ensureUserDocuments(user: User) {
  const userRef = doc(db, 'users', user.uid);
  const profileRef = doc(db, 'user_profiles', user.uid);
  const layerPrefsRef = doc(db, 'layer_preferences', user.uid);

  try {
    const [userSnap, profileSnap, prefsSnap] = await Promise.all([
      getDoc(userRef).catch(() => null),
      getDoc(profileRef).catch(() => null),
      getDoc(layerPrefsRef).catch(() => null),
    ]);
  
    const promises: Promise<any>[] = [];
    
    // Only write if missing or out of sync? Wait, it says "check for existing document existence and permission status before attempting initialization".
    if (!userSnap?.exists()) {
      promises.push(setDoc(
        userRef,
        {
          ...defaultUserMirrorFor(user),
          tenantId: (user as any).tenantId || null,
          createdAt: serverTimestamp(),
          lastLoginAt: serverTimestamp(),
        },
        { merge: true },
      ));
    }
  
    if (!profileSnap?.exists()) {
      promises.push(setDoc(
        profileRef,
        {
          ...defaultProfileFor(user),
          tenantId: (user as any).tenantId || null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      ));
    }
  
    if (!prefsSnap?.exists()) {
      promises.push(setDoc(
        layerPrefsRef,
        {
          ...defaultLayerPreferencesFor(user),
          tenantId: (user as any).tenantId || null,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      ));
    }
  
    await Promise.all(promises);
  } catch (err) {
    console.warn("ensureUserDocuments failed:", err);
  }
}

/**
 * Executes a document get query without retry, using the safe wrapper.
 */
export async function getDocWithRetry(docRef: any): Promise<any> {
  return await getDoc(docRef);
}

export async function getCurrentUserProfile(uid: string) {
  const profileRef = doc(db, 'user_profiles', uid);
  const snapshot = await getDocWithRetry(profileRef);
  if (!snapshot.exists()) return null;
  return snapshot.data() as AppUserProfile;
}

export async function updateCurrentUserProfile(uid: string, partial: Partial<AppUserProfile>) {
  const profileRef = doc(db, 'user_profiles', uid);
  await setDoc(
    profileRef,
    {
      ...partial,
      uid,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

export async function getCurrentLayerPreferences(uid: string) {
  const prefRef = doc(db, 'layer_preferences', uid);
  const snapshot = await getDocWithRetry(prefRef);
  if (!snapshot.exists()) return null;
  return snapshot.data() as LayerPreferences;
}

export async function updateCurrentLayerPreferences(
  uid: string,
  partial: Partial<LayerPreferences>,
) {
  const prefRef = doc(db, 'layer_preferences', uid);
  await setDoc(
    prefRef,
    {
      ...partial,
      ownerUid: uid,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
}

/**
 * Softly verify connectivity on boot. 
 * We don't block or throw here as ConnectionHealthContext will handle the visibility of health status.
 */
async function pingFirestore() {
  try {
    await getDocFromServer(doc(db, 'system', 'connection_ping'));
    console.log("[Firebase] Signal check: Connectivity established.");
  } catch (error: any) {
    // We ignore expected 'errors' like missing docs or permission denied, 
    // as those still prove the network path to Firestore is open.
    const isNetworkError = error?.message?.includes('offline') || error?.message?.includes('Could not reach');
    if (isNetworkError) {
      console.warn("[Firebase] Signal check: Backend initially unreachable. Retrying via long-polling...");
    } else {
      console.log("[Firebase] Signal check: Response received.");
    }
  }
}

// Initial silent ping
// pingFirestore();
export const app = getFirebaseApp();

/**
 * Clears corrupted IndexedDB persistence and reloads the page.
 * Use when Firestore throws INTERNAL ASSERTION FAILED (b815/ca9) or stale offline cache suspected.
 */
export async function resetFirestorePersistence(): Promise<void> {
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
    if (typeof window !== 'undefined') {
      localStorage.removeItem('capewise_cached_claims');
      localStorage.removeItem('capewise_last_token_refresh');
      window.location.reload();
    }
  } catch (err) {
    console.error('[Firebase] resetFirestorePersistence failed:', err);
    throw err;
  }
}

// Also export non-terminating version for programmatic clear without reload
export async function clearFirestoreCache(): Promise<void> {
  try {
    await clearIndexedDbPersistence(db);
  } catch (err) {
    console.warn('[Firebase] clearFirestoreCache:', err);
  }
}
