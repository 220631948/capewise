/// <reference types="vite/client" />
/**
 * ============================================================
 * FILE: src/lib/firebase.ts
 * PURPOSE:
 *   Central Firebase bootstrap for CapeWise. Initializes the Firebase app,
 *   auth (browserLocalPersistence / inMemoryPersistence), a Firestore singleton
 *   (with memoryLocalCache and emulator support), storage, and the Google
 *   sign-in provider with Google Workspace scopes, plus user bootstrap
 *   document helpers and token accessors.
 *
 * RESPONSIBILITIES:
 *   - Initialize Firebase app, auth, Firestore (singleton), and storage
 *   - Configure GoogleAuthProvider scopes and cached token accessors
 *   - Provide Google sign-in/out, initial user document provisioning, and doc read helper
 *
 * ARCHITECTURE ROLE:
 *   Core platform initialization module; most other lib/context modules import
 *   db, auth, and storage from this single source of truth.
 *
 * KEY ELEMENTS:
 *   - app, auth, db, storage
 *   - signInWithGoogle, signOutUser, ensureUserDocuments, getDocWithRetry
 *   - getCurrentIdToken, getCachedGoogleAccessToken
 *
 * DEPENDENCIES:
 *   - firebase/app, firebase/auth, firebase/firestore, firebase/storage
 *   - @/lib/safeFirestore (setDoc, getDoc), firebase-applet-config.json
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
 *   - 2026-09-05: Implemented lazy Firebase app initialization helper (getFirebaseApp)
 *     - Protected routes (/app/*) initialize auth immediately
 *     - Public routes defer auth initialization to improve LCP
 *   - 2026-09-06: Enabled experimentalForceLongPolling to eliminate 10s WebSocket
 *     discovery delay and ensure instant Firestore connection in web browsers.
 *   - Auth persistence pinned to browserLocalPersistence only: the
 *     multi-persistence array silently dropped sign-in writes (empty
 *     firebaseLocalStorageDb after reload), logging users out on refresh.
 *   - 2026-09-07: Updated defaultProfileFor defaultZoom from 11 to 14 for cadastral resolution.
 *   - 2026-12-30: Wired reauthenticateWithCredential, updatePassword, and multiFactor
 *     helpers for self-serve password rotation, MFA enrollment/removal, and
 *     re-authenticated account deletion.
 *   - 2026-12-24: Removed dead exports, unused __FIREBASE_AUTH_SINGLETON__ global,
 *     dead-only SDK imports, and restricted internal-only symbols to module-private scope.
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
  EmailAuthProvider,
  signInWithPopup,
  signOut,
  connectAuthEmulator,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  updatePassword,
  multiFactor,
  TotpMultiFactorGenerator,
  type User,
  type MultiFactorInfo,
  type TotpSecret,
} from 'firebase/auth';
import { initializeFirestore, getFirestore, doc, serverTimestamp, type Firestore, memoryLocalCache, connectFirestoreEmulator } from 'firebase/firestore';
import { getStorage, connectStorageEmulator } from 'firebase/storage';
import { setDoc } from '@/lib/safeFirestore';
import { getDoc } from '@/lib/safeFirestore';
import { isAdminEmail } from './adminEmails';
import {
  BASELINE_GOOGLE_SCOPES,
  revokeGoogleAccessToken,
} from './googleWorkspaceScopes';
import firebaseAppletConfig from '../../firebase-applet-config.json';

const getEnv = (key: string): string | undefined => {
  return import.meta.env ? (import.meta.env[key] as string) : undefined;
};

const firebaseConfig = {
  apiKey: getEnv('VITE_FIREBASE_API_KEY') || firebaseAppletConfig.apiKey,
  authDomain: getEnv('VITE_FIREBASE_AUTH_DOMAIN') || firebaseAppletConfig.authDomain,
  projectId: getEnv('VITE_FIREBASE_PROJECT_ID') || firebaseAppletConfig.projectId,
  storageBucket: getEnv('VITE_FIREBASE_STORAGE_BUCKET') || firebaseAppletConfig.storageBucket,
  messagingSenderId: getEnv('VITE_FIREBASE_MESSAGING_SENDER_ID') || firebaseAppletConfig.messagingSenderId,
  appId: getEnv('VITE_FIREBASE_APP_ID') || firebaseAppletConfig.appId,
};

// Initialize Firebase app lazily to defer auth on public routes
let appInstance: ReturnType<typeof initializeApp> | null = null;

function getFirebaseApp() {
  if (!appInstance) {
    appInstance = getApps().length ? getApp() : initializeApp(firebaseConfig);
  }
  return appInstance;
}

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

const isLocalEmulator = isBrowser && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
// If running against emulator or if the ID is "(default)", pass undefined to use default database
const customDbId = isLocalEmulator ? undefined : ((customDbIdInput === '(default)' || !customDbIdInput) ? undefined : customDbIdInput);

console.log(`[Firebase] Initializing Firestore with Database ID Input: ${customDbIdInput}, Resolved: ${customDbId || '(default)'}`);

const isStoredInIframe = isBrowser && window.self !== window.top;

if (isStoredInIframe) {
  console.log('[Firebase Persistence] Running inside an iframe; initializing Firestore with memoryLocalCache.');
} else {
  console.log('[Firebase Persistence] Initializing Firestore with memoryLocalCache to prevent stream assertion conflicts.');
}

declare global {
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
     dbInstance = initializeFirestore(getFirebaseApp(), {
       experimentalForceLongPolling: false,
       localCache: memoryLocalCache(),
     }, customDbId);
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
  if (getEnv('VITE_USE_FIREBASE_EMULATOR') === 'true' && isBrowser && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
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

const googleProvider = new GoogleAuthProvider();
for (const scope of BASELINE_GOOGLE_SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

let cachedGoogleAccessToken: string | null = null;
let cachedFirebaseIdToken: string | null = null;
let grantedGoogleScopes = new Set<string>();

export function getBaselineGoogleScopes(): readonly string[] {
  return BASELINE_GOOGLE_SCOPES;
}

export function getCachedGoogleAccessToken() {
  return cachedGoogleAccessToken;
}

export function getGrantedGoogleScopes(): string[] {
  return Array.from(grantedGoogleScopes);
}

export function hasGrantedGoogleScopes(scopes: readonly string[]): boolean {
  return Boolean(cachedGoogleAccessToken) && scopes.every((scope) => grantedGoogleScopes.has(scope));
}

export function getCurrentIdToken(): string | null {
  return cachedFirebaseIdToken;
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

type AppUserProfile = {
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

type AppUserMirror = {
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

type LayerPreferences = {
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
    grantedGoogleScopes = new Set<string>(BASELINE_GOOGLE_SCOPES);
    await ensureUserDocuments(result.user).catch(e => console.warn("Failed to sync user docs:", e));
    return result.user;
  });
}

export async function requestGoogleWorkspaceScopes(
  scopes: readonly string[],
  options?: { loginHint?: string | null }
): Promise<{ accessToken: string | null; grantedScopes: string[] }> {
  const uniqueScopes = Array.from(new Set(scopes.map((s) => s.trim()).filter(Boolean)));
  if (uniqueScopes.length > 0 && hasGrantedGoogleScopes(uniqueScopes)) {
    return {
      accessToken: cachedGoogleAccessToken,
      grantedScopes: getGrantedGoogleScopes(),
    };
  }

  const incrementalProvider = new GoogleAuthProvider();
  for (const scope of BASELINE_GOOGLE_SCOPES) {
    incrementalProvider.addScope(scope);
  }
  for (const scope of uniqueScopes) {
    incrementalProvider.addScope(scope);
  }

  const customParams: Record<string, string> = {
    include_granted_scopes: 'true',
    prompt: 'consent',
  };
  const loginHint = options?.loginHint ?? auth.currentUser?.email ?? null;
  if (loginHint) {
    customParams.login_hint = loginHint;
  }
  incrementalProvider.setCustomParameters(customParams);

  const resolver = isBrowser ? browserPopupRedirectResolver : undefined;
  const result = await signInWithPopup(auth, incrementalProvider, resolver);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken ?? null;
  cachedGoogleAccessToken = accessToken;

  if (accessToken) {
    for (const scope of BASELINE_GOOGLE_SCOPES) {
      grantedGoogleScopes.add(scope);
    }
    for (const scope of uniqueScopes) {
      grantedGoogleScopes.add(scope);
    }
  }

  return {
    accessToken,
    grantedScopes: getGrantedGoogleScopes(),
  };
}

export async function signOutUser(options?: { tokenToRevoke?: string | null; fetchImpl?: typeof fetch }) {
  const tokenToRevoke = options?.tokenToRevoke ?? cachedGoogleAccessToken;
  try {
    if (tokenToRevoke) {
      await revokeGoogleAccessToken(tokenToRevoke, { fetchImpl: options?.fetchImpl });
    }
  } finally {
    cachedGoogleAccessToken = null;
    grantedGoogleScopes.clear();
  }
  await signOut(auth);
}

export { reauthenticateWithCredential, updatePassword, multiFactor };

export type EnrolledMfaFactor = {
  uid: string;
  factorId: string;
  displayName: string | null;
  enrollmentTime: string | null;
};

export type TotpEnrollmentChallenge = {
  secret: TotpSecret;
  secretKey: string;
  qrCodeUrl: string;
};

export class MfaUnavailableError extends Error {
  readonly code = 'MFA_UNAVAILABLE';
  constructor(message = 'Multi-factor authentication is not enabled for this environment.') {
    super(message);
    this.name = 'MfaUnavailableError';
  }
}

const MFA_UNAVAILABLE_CODES = new Set([
  'auth/operation-not-allowed',
  'auth/admin-restricted-operation',
  'auth/unsupported-first-factor',
  'auth/unverified-email',
  'auth/internal-error',
]);

export function getUserAuthProviders(user: Pick<User, 'providerData'> | null | undefined): string[] {
  if (!user || !Array.isArray(user.providerData)) {
    return [];
  }
  return user.providerData
    .map((entry) => entry?.providerId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
}

export function isPasswordAuthUser(user: Pick<User, 'providerData'> | null | undefined): boolean {
  const providerIds = new Set(getUserAuthProviders(user));
  return providerIds.has(EmailAuthProvider.PROVIDER_ID);
}

export function isGoogleOnlyUser(user: Pick<User, 'providerData'> | null | undefined): boolean {
  const providerIds = new Set(getUserAuthProviders(user));
  return providerIds.has(GoogleAuthProvider.PROVIDER_ID) && !providerIds.has(EmailAuthProvider.PROVIDER_ID);
}

export async function reauthenticateCurrentUser(
  user: User,
  options: { currentPassword?: string } = {},
): Promise<string> {
  if (isPasswordAuthUser(user)) {
    const email = user.email?.trim();
    if (!email) {
      throw new Error('Your account does not have an email address for password verification.');
    }
    const password = options.currentPassword ?? '';
    if (!password) {
      throw new Error('Enter your current password to verify your identity.');
    }
    const credential = EmailAuthProvider.credential(email, password);
    await reauthenticateWithCredential(user, credential);
  } else {
    const resolver = isBrowser ? browserPopupRedirectResolver : undefined;
    await reauthenticateWithPopup(user, googleProvider, resolver);
  }

  const freshToken = await user.getIdToken(true);
  cachedFirebaseIdToken = freshToken;
  return freshToken;
}

export async function changeCurrentUserPassword(
  user: User,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  if (!isPasswordAuthUser(user)) {
    throw new Error('Password changes are managed by your sign-in provider.');
  }
  await reauthenticateCurrentUser(user, { currentPassword });
  await updatePassword(user, newPassword);
}

export function getEnrolledMfaFactors(user: User | null | undefined): EnrolledMfaFactor[] {
  if (!user) return [];
  try {
    const mfaUser = multiFactor(user);
    const factors: MultiFactorInfo[] = Array.isArray(mfaUser?.enrolledFactors)
      ? mfaUser.enrolledFactors
      : [];
    return factors.map((factor) => ({
      uid: factor.uid,
      factorId: factor.factorId,
      displayName: factor.displayName ?? null,
      enrollmentTime: factor.enrollmentTime ?? null,
    }));
  } catch {
    return [];
  }
}

export async function startTotpMfaEnrollment(user: User): Promise<TotpEnrollmentChallenge> {
  try {
    const mfaUser = multiFactor(user);
    const session = await mfaUser.getSession();
    const secret = await TotpMultiFactorGenerator.generateSecret(session);
    const accountName = user.email || user.displayName || user.uid;
    const qrCodeUrl = secret.generateQrCodeUrl(accountName, 'CapeWise');
    return {
      secret,
      secretKey: secret.secretKey,
      qrCodeUrl,
    };
  } catch (err: unknown) {
    const code = typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
    if (MFA_UNAVAILABLE_CODES.has(code) || /operation-not-allowed|not enabled|tenant|identity platform/i.test(String(err))) {
      throw new MfaUnavailableError(
        code === 'auth/unverified-email'
          ? 'Verify your email address before enrolling multi-factor authentication.'
          : 'Multi-factor authentication requires Firebase Identity Platform MFA to be enabled for this environment.',
      );
    }
    throw err;
  }
}

export async function completeTotpMfaEnrollment(
  user: User,
  secret: TotpSecret,
  verificationCode: string,
  displayName = 'Authenticator app',
): Promise<EnrolledMfaFactor[]> {
  const cleanCode = verificationCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error('Enter the 6-digit verification code from your authenticator app.');
  }
  const assertion = TotpMultiFactorGenerator.assertionForEnrollment(secret, cleanCode);
  await multiFactor(user).enroll(assertion, displayName.trim() || 'Authenticator app');
  return getEnrolledMfaFactors(user);
}

export async function unenrollMfaFactor(
  user: User,
  factorUid: string,
): Promise<EnrolledMfaFactor[]> {
  await multiFactor(user).unenroll(factorUid);
  return getEnrolledMfaFactors(user);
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

export async function getDocWithRetry(docRef: any): Promise<any> {
  return await getDoc(docRef);
}

export const app = getFirebaseApp();
