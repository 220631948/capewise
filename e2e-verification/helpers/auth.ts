/**
 * ============================================================
 * FILE: e2e-verification/helpers/auth.ts
 * PURPOSE:
 *   Shared authenticated-session helper for the Playwright
 *   verification suites. Drives the real sign-in UI against the
 *   Firebase Auth emulator so seeded accounts resolve their
 *   Firestore profile + custom-claim role, replacing the removed
 *   `capewise_dev_user` localStorage injectors.
 * RESPONSIBILITIES:
 *   - Expose the seeded emulator accounts + role union.
 *   - Seed non-auth localStorage keys via addInitScript.
 *   - Navigate to /sign-in (signing out first if needed) and
 *     authenticate a role through the live form.
 *   - Provide injectSuperAdmin/injectTenantAdmin/injectStandardUser
 *     wrappers preserving the legacy (page) signature.
 * ARCHITECTURE ROLE:
 *   Test-only utility imported by e2e-verification/*.spec.ts.
 * KEY ELEMENTS:
 *   - SEEDED_ACCOUNTS, SeededRole, BASE, seedKeys,
 *     ensureOnSignIn, signInViaUi, inject*
 * DEPENDENCIES:
 *   - @playwright/test (Page)
 *   - Firebase Auth emulator on :9099, seeded via scripts/emulator-seed.mjs
 * DATA FLOW:
 *   Input: role name (+ optional extra localStorage keys)
 *   Output: authenticated Playwright page on /app/*
 * CHANGE NOTES:
 *   - 2026-10-17: Created to replace dead capewise_dev_user injection
 *     (AuthContext purges that key on mount). UI sign-in is the only
 *     path that yields a valid Firebase session + role claims.
 *   - signInViaUi is idempotent: ensureOnSignIn signs out an existing
 *     session before re-authenticating a different role.
 * AI AGENT NOTES:
 *   - BASE reads BASE_URL (spec convention), NOT PLAYWRIGHT_BASE_URL.
 *   - Only super_admin/tenant_admin/standard_user are seeded; any
 *     other synthetic email now fails sign-in by design.
 * ============================================================
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { type Page } from '@playwright/test';

const roleEnvKey = {
  super_admin: 'SUPERADMIN',
  tenant_admin: 'TENANT_ADMIN',
  standard_user: 'USER',
} as const;

export type TestAccount = { email: string; password: string; uid: string };

export interface SignInOptions {
  /** When false, does NOT set capewise_onboarding_completed or capewise_onboarded_* in localStorage. */
  bypassOnboarding?: boolean;
  /** Additional localStorage keys to seed before navigation. */
  extraKeys?: Record<string, string>;
  /** Expected URL pattern after sign-in (defaults to /\/app/). */
  waitForUrl?: RegExp;
}

function testAccount(role: 'super_admin' | 'tenant_admin' | 'standard_user'): TestAccount {
  const key = roleEnvKey[role];
  const email = process.env[`DEV_TEST_${key}_EMAIL`];
  const password = process.env[`DEV_TEST_${key}_PASSWORD`];
  const uid = process.env[`DEV_TEST_${key}_UID`];
  if (!email || !password || !uid) {
    throw new Error(
      `Missing dev test credentials for ${role}: set DEV_TEST_${key}_EMAIL, DEV_TEST_${key}_PASSWORD and DEV_TEST_${key}_UID`
    );
  }
  return { email, password, uid };
}

export const SEEDED_ACCOUNTS: Readonly<Record<'super_admin' | 'tenant_admin' | 'standard_user', TestAccount>> = {
  get super_admin(): TestAccount {
    return testAccount('super_admin');
  },
  get tenant_admin(): TestAccount {
    return testAccount('tenant_admin');
  },
  get standard_user(): TestAccount {
    return testAccount('standard_user');
  },
};

export function getEmulatorTestAccount(
  envPrefix: 'PERSONAL' | 'ONBOARDING',
  defaults: TestAccount,
): TestAccount {
  return {
    email: process.env[`DEV_TEST_${envPrefix}_EMAIL`] || defaults.email,
    password:
      process.env[`DEV_TEST_${envPrefix}_PASSWORD`] ||
      process.env.SEED_USER_PASSWORD ||
      defaults.password,
    uid: process.env[`DEV_TEST_${envPrefix}_UID`] || defaults.uid,
  };
}

/**
 * Reset and re-seed the local Firebase Auth (:9099) and Firestore (:18080) emulators
 * so each fullstack spec starts from a deterministic, isolated state.
 */
export function resetEmulatorSeed(): void {
  const scriptPath = resolve(process.cwd(), 'scripts/emulator-seed.mjs');
  execFileSync(process.execPath, [scriptPath, '--reset'], {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'pipe',
  });
}

export type SeededRole = keyof typeof SEEDED_ACCOUNTS;

export const BASE =
  process.env.BASE_URL ||
  process.env.PLAYWRIGHT_BASE_URL ||
  process.env.APP_MAP_BASE_URL ||
  'http://localhost:3000';

function roleStorage(role: SeededRole, bypassOnboarding = true): Record<string, string> {
  const base: Record<string, string> = {
    capewise_force_bypass_errors: 'true',
    'vite-ui-theme': 'light',
  };
  if (bypassOnboarding) {
    base.capewise_onboarding_completed = 'true';
    base.capewise_tour_completed = 'true';
  }
  if (role === 'super_admin') return { ...base, capewise_browse_mode: 'general' };
  if (role === 'tenant_admin') return { ...base, capewise_browse_mode: 'admin' };
  return base;
}

/** Register localStorage keys that apply on every subsequent navigation. */
export async function seedKeys(
  page: Page,
  values: Record<string, string>,
): Promise<void> {
  await page.addInitScript((entries: Record<string, string>) => {
    for (const [key, value] of Object.entries(entries)) {
      localStorage.setItem(key, value);
    }
  }, values);
}

/**
 * Land on /sign-in with the email field visible. If an existing session
 * redirects away from the form, sign out and retry.
 */
export async function ensureOnSignIn(page: Page): Promise<void> {
  await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' });
  const email = page.locator('#email');
  const ready = await email
    .waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false);
  if (ready) return;

  await page.evaluate(() => {
    try {
      localStorage.clear();
      sessionStorage.clear();
      indexedDB.deleteDatabase('firebaseLocalStorageDb');
    } catch {}
  }).catch(() => {});
  await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' });
  await email.waitFor({ state: 'visible', timeout: 10000 });
}

/**
 * Authenticate arbitrary emulator credentials through the real /sign-in form.
 * When `options.bypassOnboarding` is false, no onboarding completion flags are written
 * to localStorage so first-run onboarding flows can be exercised end-to-end.
 */
export async function signInWithCredentials(
  page: Page,
  account: Pick<TestAccount, 'email' | 'password'> & { uid?: string },
  options: SignInOptions = {},
): Promise<void> {
  const { bypassOnboarding = false, extraKeys = {}, waitForUrl = /\/app/ } = options;
  const keys: Record<string, string> = {
    'vite-ui-theme': 'light',
    ...extraKeys,
  };
  if (bypassOnboarding) {
    keys.capewise_onboarding_completed = 'true';
    keys.capewise_tour_completed = 'true';
    if (account.uid) {
      keys[`capewise_onboarded_${account.uid}`] = 'true';
    }
  }
  await seedKeys(page, keys);

  await ensureOnSignIn(page);
  await page.fill('#email', account.email);
  await page.fill('#password', account.password);
  const btn = page.getByRole('button', { name: /Sign in|Initialize Session|Decrypting/i }).first();
  await btn.waitFor({ state: 'visible', timeout: 10000 });
  await btn.click();
  await page.waitForURL(waitForUrl, { timeout: 30000 });
  await page.waitForTimeout(500);
}

/**
 * Authenticate a seeded role through the real sign-in form. Idempotent:
 * an existing session is signed out first, so a spec may inject a
 * different role mid-test.
 */
export async function signInViaUi(
  page: Page,
  role: SeededRole,
  extraKeys: Record<string, string> = {},
  options: { bypassOnboarding?: boolean } = {},
): Promise<void> {
  const account = SEEDED_ACCOUNTS[role];
  const bypassOnboarding = options.bypassOnboarding ?? true;
  await signInWithCredentials(page, account, {
    bypassOnboarding,
    extraKeys: {
      ...roleStorage(role, bypassOnboarding),
      ...extraKeys,
    },
  });
}

export const injectSuperAdmin = (page: Page): Promise<void> =>
  signInViaUi(page, 'super_admin');

export const injectTenantAdmin = (page: Page): Promise<void> =>
  signInViaUi(page, 'tenant_admin');

export const injectStandardUser = (page: Page): Promise<void> =>
  signInViaUi(page, 'standard_user');
