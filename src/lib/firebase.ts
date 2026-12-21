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
 *   - getCurrentIdToken, setCurrentIdToken, getCachedGoogleAccessToken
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
 *   - Safe optional chaining on import.meta?.env for Node/tsx standalone script compatibility
 *   - 2026-10-18 (S2-001): defaultProfileFor/defaultUserMirrorFor derive super_admin from the email allow-list only in emulator mode; live-mode defaults are standard_user with no fabricated tenancy.
 *   - Conditional auth persistence (browserLocalPersistence in browser, inMemoryPersistence in Node)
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
import {
  initializeAuth,
  browserLocalPersistence,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  connectAuthEmulator,
  type User,
  type Auth,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  doc,
  serverTimestamp,
  type Firestore,
  memoryLocalCache,
  connectFirestoreEmulator,
  terminate,
  clearIndexedDbPersistence,
} from 'firebase/firestore';
import { getStorage, connectStorageEmulator } from 'firebase/storage';
import { setDoc } from '@/lib/safeFirestore';
import { getDoc } from '@/lib/safeFirestore';
import { isAdminEmail } from './adminEmails';
import firebaseAppletConfig from '../../firebase-applet-config.json';

const getEnv = (key: string): string | undefined => {
  return import.meta.env ? (import.meta.env[key] as string) : undefined;
};

const firebaseConfig = {
  apiKey: getEnv('VITE_FIREBASE_API_KEY') || firebaseAppletConfig.apiKey,
  authDomain: getEnv('VITE_FIREBASE_AUTH_DOMAIN') || firebaseAppletConfig.authDomain,
  projectId: getEnv('VITE_FIREBASE_PROJECT_ID') || firebaseAppletConfig.projectId,
  storageBucket: getEnv('VITE_FIREBASE_STORAGE_BUCKET') || firebaseAppletConfig.storageBucket,
  messagingSenderId:
    getEnv('VITE_FIREBASE_MESSAGING_SENDER_ID') || firebaseAppletConfig.messagingSenderId,
  appId: getEnv('VITE_FIREBASE_APP_ID') || firebaseAppletConfig.appId,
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

const isBrowser = typeof window !== 'undefined';

export const auth = initializeAuth(getFirebaseApp(), {
  persistence: isBrowser ? [browserLocalPersistence] : [inMemoryPersistence],
});

// AI Studio specifically uses a custom database ID often.
let customDbIdInput = getEnv('VITE_FIREBASE_DATABASE_ID');
if (customDbIdInput && customDbIdInput.startsWith('https://')) {
  customDbIdInput = undefined; // Ignore misconfigured Realtime DB URLs
}
customDbIdInput = customDbIdInput || (firebaseAppletConfig as any).firestoreDatabaseId;

const isLocalEmulator =
  isBrowser &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
// If running against emulator or if the ID is "(default)", pass undefined to use default database
const customDbId = isLocalEmulator
  ? undefined
  : customDbIdInput === '(default)' || !customDbIdInput
    ? undefined
    : customDbIdInput;

console.log(
  `[Firebase] Initializing Firestore with Database ID Input: ${customDbIdInput}, Resolved: ${customDbId || '(default)'}`
);

const isStoredInIframe = isBrowser && window.self !== window.top;

if (isStoredInIframe) {
  console.log(
    '[Firebase Persistence] Running inside an iframe; initializing Firestore with memoryLocalCache.'
  );
} else {
  console.log(
    '[Firebase Persistence] Initializing Firestore with memoryLocalCache to prevent stream assertion conflicts.'
  );
}

declare global {
  var __FIREBASE_AUTH_SINGLETON__: Auth | undefined;
  var __FIREBASE_DB_SINGLETON__: Firestore | undefined;
}

/**
 * Singleton Firestore Instance initialized with memoryLocalCache
 * Prevents HMR stream re-initialization and assertion failures (ID: b815 / ca9).
 */
function getFirestoreSingleton(): Firestore {
  if (globalThis.__FIREBASE_DB_SINGLETON__) {
    return globalThis.__FIREBASE_DB_SINGLETON__;
  }

  let dbInstance: Firestore;
  try {
    dbInstance = initializeFirestore(
      getFirebaseApp(),
      {
        experimentalForceLongPolling: false,
        localCache: memoryLocalCache(),
      },
      customDbId
    );
  } catch (e) {
    dbInstance = customDbId
      ? getFirestore(getFirebaseApp(), customDbId)
      : getFirestore(getFirebaseApp());
  }

  globalThis.__FIREBASE_DB_SINGLETON__ = dbInstance;
  return dbInstance;
}

export const db: Firestore = getFirestoreSingleton();
export const storage = getStorage(getFirebaseApp());

try {
  // Use the Firebase Emulators during local development only when explicitly requested
  if (
    getEnv('VITE_USE_FIREBASE_EMULATOR') === 'true' &&
    isBrowser &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ) {
    const firestorePort = Number(getEnv('VITE_FIRESTORE_EMULATOR_PORT')) || 18080;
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
let cachedFirebaseIdToken: string | null = null;

export function getCachedGoogleAccessToken() {
  return cachedGoogleAccessToken;
}

export function setCachedGoogleAccessToken(token: string | null) {
  cachedGoogleAccessToken = token;
}

export function getCurrentIdToken(): string | null {
  return cachedFirebaseIdToken;
}

export function setCurrentIdToken(token: string | null) {
  cachedFirebaseIdToken = token;
}

if (isBrowser) {
  try {
    auth.onIdTokenChanged(async (user) => {
      if (user) {
        try {
          cachedFirebaseIdToken = await user.getIdToken();
        } catch {
          cachedFirebaseIdToken = null;
        }
      } else {
        cachedFirebaseIdToken = null;
      }
    });
  } catch (e) {
    console.warn('[Firebase] onIdTokenChanged hook warning:', e);
  }
}

auth.useDeviceLanguage();

export type AppUserProfile = {
  uid: string;
  fullName: string;
  role?:
    | 'user'
    | 'analyst'
    | 'admin'
    | 'super_admin'
    | 'tenant_admin'
    | 'standard_user'
    | 'viewer'
    | 'editor';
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
  // Email-derived admin applies only in local emulator mode (S2-001; §6: claims/profile
  // documents are the live authority).
  const isSuperAdminEmail =
    getEnv('VITE_USE_FIREBASE_EMULATOR') === 'true' && isAdminEmail(user.email);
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
  const isSuperAdminEmail =
    getEnv('VITE_USE_FIREBASE_EMULATOR') === 'true' && isAdminEmail(user.email);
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

export function signInWithGoogle() {
  const resolver = isBrowser ? browserPopupRedirectResolver : undefined;
  return signInWithPopup(auth, googleProvider, resolver).then(async (result) => {
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedGoogleAccessToken = credential?.accessToken ?? null;
    await ensureUserDocuments(result.user).catch((e) =>
      console.warn('Failed to sync user docs:', e)
    );
    return result.user;
  });
}

export async function signOutUser() {
  await signOut(auth);
  cachedGoogleAccessToken = null;
}

export function onAuthUserChanged(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}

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

    if (!userSnap?.exists()) {
      promises.push(
        setDoc(
          userRef,
          {
            ...defaultUserMirrorFor(user),
            tenantId: (user as any).tenantId || null,
            createdAt: serverTimestamp(),
            lastLoginAt: serverTimestamp(),
          },
          { merge: true }
        )
      );
    }

    if (!profileSnap?.exists()) {
      promises.push(
        setDoc(
          profileRef,
          {
            ...defaultProfileFor(user),
            tenantId: (user as any).tenantId || null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        )
      );
    }

    if (!prefsSnap?.exists()) {
      promises.push(
        setDoc(
          layerPrefsRef,
          {
            ...defaultLayerPreferencesFor(user),
            tenantId: (user as any).tenantId || null,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        )
      );
    }

    await Promise.all(promises);
  } catch (err) {
    console.warn('ensureUserDocuments failed:', err);
  }
}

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
    { merge: true }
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
  partial: Partial<LayerPreferences>
) {
  const prefRef = doc(db, 'layer_preferences', uid);
  await setDoc(
    prefRef,
    {
      ...partial,
      ownerUid: uid,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export const app = getFirebaseApp();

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

export async function clearFirestoreCache(): Promise<void> {
  try {
    await clearIndexedDbPersistence(db);
  } catch (err) {
    console.warn('[Firebase] clearFirestoreCache:', err);
  }
}
