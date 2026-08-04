/// <reference types="vite/client" />
import { initializeApp, getApps, getApp } from 'firebase/app';
import { initializeAuth, browserLocalPersistence, browserSessionPersistence, indexedDBLocalPersistence, browserPopupRedirectResolver, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, connectAuthEmulator, type User, type Auth } from 'firebase/auth';
import { initializeFirestore, getFirestore, doc, getDocFromServer, serverTimestamp, type Firestore, memoryLocalCache, connectFirestoreEmulator } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import { setDoc } from '@/lib/safeFirestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || firebaseAppletConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || firebaseAppletConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || firebaseAppletConfig.projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || firebaseAppletConfig.storageBucket,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseAppletConfig.messagingSenderId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || firebaseAppletConfig.appId,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

/**
 * initializeAuth gives finer control over persistence and popup/redirect handling
 */
export const auth = initializeAuth(app, {
  persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
  popupRedirectResolver: browserPopupRedirectResolver,
});

// AI Studio specifically uses a custom database ID often.
let customDbIdInput = import.meta.env.VITE_FIREBASE_DATABASE_ID;
if (customDbIdInput && customDbIdInput.startsWith('https://')) {
  customDbIdInput = undefined; // Ignore misconfigured Realtime DB URLs
}
customDbIdInput = customDbIdInput || (firebaseAppletConfig as any).firestoreDatabaseId;

// If the ID is "(default)" or empty, we pass undefined to use the default database correctly in the JS SDK.
const customDbId = (customDbIdInput === '(default)' || !customDbIdInput) ? undefined : customDbIdInput;

console.log(`[Firebase] Initializing Firestore with Database ID Input: ${customDbIdInput}, Resolved: ${customDbId || '(default)'}`);

const isStoredInIframe = typeof window !== 'undefined' && window.self !== window.top;

if (isStoredInIframe) {
  console.log('[Firebase Persistence] Running inside an iframe; initializing Firestore with memoryLocalCache to prevent transaction failures.');
} else {
  console.log('[Firebase Persistence] Initializing Firestore with persistentMultipleTabManager for multi-tab offline caching.');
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

const isDevOrEmulator = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || import.meta.env.DEV);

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
    dbInstance = initializeFirestore(app, {
      experimentalAutoDetectLongPolling: true,
      localCache: memoryLocalCache(),
    }, customDbId);
  } catch (e) {
    dbInstance = getFirestore(app, customDbId);
  }

  globalThis.__FIREBASE_DB_SINGLETON__ = dbInstance;
  return dbInstance;
}

export const db: Firestore = getFirestoreSingleton();

try {
  // Use the Firestore Emulator during local development or when requested
  // Check if we are running in a true local browser environment (127.0.0.1 or localhost)
  // We do NOT use import.meta.env.DEV alone because cloud-preview environments also run Vite in DEV mode.
  if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
    console.log('[Firebase] Detected true local host. Connecting to Firestore Emulator on port 8080.');
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    console.log('[Firebase] Detected true local host. Connecting to Auth Emulator on port 9099.');
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
} catch (e: any) {
  // Ignore error if emulator is already connected
  if (e.code !== 'failed-precondition') {
    console.warn('[Firebase] Failed to connect to emulator:', e);
  }
}

export const storage = getStorage(app);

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
  const isSuperAdminEmail = user.email === 'fdavids0214@gmail.com' || user.email === 'ferdidavids8@gmail.com' || user.email === 'admin@system.local';
  const role = isSuperAdminEmail ? 'super_admin' : 'standard_user';
  return {
    uid: user.uid,
    fullName: user.displayName ?? '',
    role,
    tenantId: (user as any).tenantId || null,
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 11,
    defaultBasemap: 'maplibre-streets',
    preferredLayers: ['parcels', 'zoning'],
    units: 'metric',
    theme: 'system',
  };
};

const defaultUserMirrorFor = (user: User): AppUserMirror => {
  const isSuperAdminEmail = user.email === 'fdavids0214@gmail.com' || user.email === 'ferdidavids8@gmail.com' || user.email === 'admin@system.local';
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
  const { getDoc } = await import('./safeFirestore');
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
  const { getDoc } = await import('./safeFirestore');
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
export { app };
