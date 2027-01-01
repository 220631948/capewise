/// <reference types="vite/client" />
/**
 * ============================================================
 * FILE: src/lib/firebase.ts
 * PURPOSE:
 *   Central Firebase bootstrap for CapeWise. Initializes the Firebase app,
 *   auth (browserLocalPersistence / inMemoryPersistence), a Firestore singleton
 *   (with memoryLocalCache and emulator support), storage, baseline Google
 *   Sign-In (profile and email only), incremental Google Meet-only OAuth
 *   consent, sign-out token revocation, and user bootstrap document helpers.
 *
 * RESPONSIBILITIES:
 *   - Initialize Firebase app, auth, Firestore (singleton), and storage
 *   - Configure baseline GoogleAuthProvider (profile/email only) and incremental Meet-only provider
 *   - Provide Google sign-in, incremental Meet OAuth access, best-effort token revocation on sign-out,
 *     initial user document provisioning, and doc read helper
 *
 * ARCHITECTURE ROLE:
 *   Core platform initialization module; most other lib/context modules import
 *   db, auth, and storage from this single source of truth.
 *
 * KEY ELEMENTS:
 *   - app, auth, db, storage
 *   - GOOGLE_MEET_SPACE_SCOPE, GOOGLE_OAUTH_REVOKE_ENDPOINT
 *   - signInWithGoogle, requestGoogleMeetAccess, revokeGoogleAccessToken, signOutUser
 *   - ensureUserDocuments, getDocWithRetry
 *   - getCurrentIdToken, getCachedGoogleAccessToken
 *   - sendCurrentUserVerificationEmail, reloadCurrentUserVerification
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
 *   - 2026-12-31: Exported sendCurrentUserVerificationEmail and
 *     reloadCurrentUserVerification helpers for self-serve email verification
 *     recovery on ProfilePage and AccountSecurityCard.
 *   - 2026-12-30: Wired reauthenticateWithCredential, updatePassword, and multiFactor
 *     helpers for self-serve password rotation, MFA enrollment/removal, and
 *     re-authenticated account deletion.
 *   - 2026-12-24: Removed dead exports, unused __FIREBASE_AUTH_SINGLETON__ global,
 *     dead-only SDK imports, and restricted internal-only symbols to module-private scope.
 *   - 2026-12-31: Locked incremental Google Meet consent to the active Firebase user
 *     via per-request provider with login_hint, reauthenticateWithPopup/linkWithPopup,
 *     UID verification, and cached token invalidation on UID transitions.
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
  reauthenticateWithPopup,
  linkWithPopup,
  signOut,
  connectAuthEmulator,
  reauthenticateWithCredential,
  sendEmailVerification,
  updatePassword,
  multiFactor,
  TotpMultiFactorGenerator,
  type PopupRedirectResolver,
  type User,
  type MultiFactorInfo,
  type TotpSecret,
} from 'firebase/auth';
import { initializeFirestore, getFirestore, doc, serverTimestamp, type Firestore, memoryLocalCache, connectFirestoreEmulator } from 'firebase/firestore';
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

export const GOOGLE_MEET_SPACE_SCOPE = 'https://www.googleapis.com/auth/meetings.space.created';
export const GOOGLE_OAUTH_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

// Baseline Google Sign-In requests only identity scopes (profile and email).
const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('profile');
googleProvider.addScope('email');
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

// Build a per-request Meet-only incremental consent provider locked to the
// active user's email (when available) so Meet authorization never prompts
// mid-session account switching.
export function createGoogleMeetProvider(email?: string | null): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope('profile');
  provider.addScope('email');
  provider.addScope(GOOGLE_MEET_SPACE_SCOPE);

  const customParameters: Record<string, string> = {
    prompt: 'consent',
    include_granted_scopes: 'false',
  };
  const normalizedEmail = typeof email === 'string' ? email.trim() : '';
  if (normalizedEmail) {
    customParameters.login_hint = normalizedEmail;
  }
  provider.setCustomParameters(customParameters);
  return provider;
}

let cachedGoogleAccessToken: string | null = null;
let cachedFirebaseIdToken: string | null = null;
let cachedFirebaseUid: string | null = null;

export function getCachedGoogleAccessToken() {
  return cachedGoogleAccessToken;
}

export function clearCachedGoogleAccessToken(): void {
  cachedGoogleAccessToken = null;
}

export function getCurrentIdToken(): string | null {
  return cachedFirebaseIdToken;
}

if (isBrowser) {
  try {
    auth.onIdTokenChanged(async (user) => {
      const nextUid = user?.uid ?? null;
      if (cachedFirebaseUid && cachedFirebaseUid !== nextUid) {
        cachedGoogleAccessToken = null;
      }
      cachedFirebaseUid = nextUid;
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
    // Baseline sign-in requests only profile and email; Meet OAuth access is
    // requested incrementally via requestGoogleMeetAccess().
    cachedGoogleAccessToken = null;
    await ensureUserDocuments(result.user).catch(e => console.warn("Failed to sync user docs:", e));
    return result.user;
  });
}

export interface RequestGoogleMeetAccessDeps {
  currentUser?: User | null;
  reauthenticate?: typeof reauthenticateWithPopup;
  link?: typeof linkWithPopup;
  credentialFromResult?: typeof GoogleAuthProvider.credentialFromResult;
  resolver?: PopupRedirectResolver;
  buildProvider?: (email?: string | null) => GoogleAuthProvider;
}

function createAuthError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export async function requestGoogleMeetAccess(
  deps?: RequestGoogleMeetAccessDeps
): Promise<string | null> {
  const activeUser = deps && 'currentUser' in deps ? deps.currentUser : auth.currentUser;
  if (!activeUser) {
    throw createAuthError(
      'auth/no-current-user',
      'You must be signed in before authorizing Google Meet access.'
    );
  }

  const startingUid = activeUser.uid;
  const buildProvider = deps?.buildProvider ?? createGoogleMeetProvider;
  const meetProvider = buildProvider(activeUser.email);
  const resolver =
    deps && 'resolver' in deps
      ? deps.resolver
      : isBrowser
        ? browserPopupRedirectResolver
        : undefined;

  const hasGoogleProvider =
    Array.isArray(activeUser.providerData) &&
    activeUser.providerData.some((info) => info?.providerId === GoogleAuthProvider.PROVIDER_ID);

  const reauthFn = deps?.reauthenticate ?? reauthenticateWithPopup;
  const linkFn = deps?.link ?? linkWithPopup;

  const result = hasGoogleProvider
    ? await reauthFn(activeUser, meetProvider, resolver)
    : await linkFn(activeUser, meetProvider, resolver);

  if (!result?.user || result.user.uid !== startingUid) {
    throw createAuthError(
      'auth/user-mismatch',
      'Google Meet authorization returned a different account than your signed-in session. Please authorize with your signed-in Google account.'
    );
  }

  const extractCredential = deps?.credentialFromResult ?? GoogleAuthProvider.credentialFromResult;
  const credential = extractCredential(result);
  cachedGoogleAccessToken = credential?.accessToken ?? null;
  return cachedGoogleAccessToken;
}

export async function revokeGoogleAccessToken(
  token?: string | null,
  fetchImpl: typeof fetch | undefined = globalThis.fetch
): Promise<void> {
  const tokenToRevoke = typeof (token ?? cachedGoogleAccessToken) === 'string'
    ? String(token ?? cachedGoogleAccessToken).trim()
    : '';
  if (!tokenToRevoke || typeof fetchImpl !== 'function') {
    return;
  }
  try {
    await fetchImpl(GOOGLE_OAUTH_REVOKE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ token: tokenToRevoke }).toString(),
    });
  } catch (err) {
    console.warn('[Firebase] Best-effort Google OAuth token revocation failed:', err);
  }
}

export async function signOutUser(tokenOverride?: string | null) {
  const tokenToRevoke = tokenOverride ?? cachedGoogleAccessToken;
  cachedGoogleAccessToken = null;
  try {
    await revokeGoogleAccessToken(tokenToRevoke);
  } catch {
    // Best-effort revocation must never block Firebase sign-out.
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

export async function sendCurrentUserVerificationEmail(user: User): Promise<void> {
  await sendEmailVerification(user);
}

export async function reloadCurrentUserVerification(user: User): Promise<boolean> {
  await user.reload();
  const refreshedUser =
    auth.currentUser && auth.currentUser.uid === user.uid ? auth.currentUser : user;
  const freshToken = await refreshedUser.getIdToken(true);
  cachedFirebaseIdToken = freshToken;
  return Boolean(refreshedUser.emailVerified);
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
