/**
 * ============================================================
 * FILE: src/server/firebaseAdmin.test.ts
 * PURPOSE:
 *   Static regression guard and unit tests for modular Firebase Admin SDK usage
 *   across `server.ts` and `src/server/`. Mirrors the modular import discipline
 *   guard in `scripts/functions-security.test.ts` and verifies the typed
 *   `firebaseAdmin.ts` helper behavior.
 *
 * RESPONSIBILITIES:
 *   - Enforce zero root `'firebase-admin'` namespace imports/requires in
 *     `server.ts` and every `.ts` file under `src/server/`
 *   - Enforce zero legacy admin compat-shim or untyped `adminApp: any` regressions
 *     in `server.ts` and `src/server/`
 *   - Verify `initializeServerAdminApp`, `getAdminApp`, `getAdminAuth`, and
 *     `getAdminDb` behavior without live credentials
 *
 * ARCHITECTURE ROLE:
 *   Node test runner (`tsx --test`) regression suite wired into `test:quality`.
 *
 * KEY ELEMENTS:
 *   - collectTypeScriptFiles — recursive directory walker for `src/server/`
 *   - Modular import & compat-shim static regression tests
 *   - Typed accessor and initialization unit tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./firebaseAdmin.ts
 *   - firebase-admin/app (`deleteApp`, `getApps`)
 *
 * DATA FLOW:
 *   Input: Source files (`server.ts`, `src/server/**\/*.ts`) and synthetic init options
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - Initial creation alongside modular Firebase Admin refactor.
 *
 * AI AGENT NOTES:
 *   - Runs with zero live Firebase credentials; cleans up any initialized test
 *     Firebase Admin app in `after` hooks.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { deleteApp, getApps } from 'firebase-admin/app';
import {
  getAdminApp,
  getAdminAuth,
  getAdminDb,
  initializeServerAdminApp,
} from './firebaseAdmin.ts';

function collectTypeScriptFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTypeScriptFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

test('server.ts and src/server/ use modular Firebase Admin subpath imports without root namespace imports', () => {
  const serverEntry = path.resolve('server.ts');
  const serverDir = path.resolve('src/server');
  const tsFiles = [serverEntry, ...collectTypeScriptFiles(serverDir)];

  assert.ok(tsFiles.length > 1, 'expected server.ts and TypeScript files under src/server/');

  const rootAdminImportPattern = /(?:from\s+|require\(\s*)['"]firebase-admin['"]/;
  const legacyCompatShimSymbol = ['ensureAdminApp', 'Compat'].join('');
  const compatShimPattern = new RegExp(`\\b${legacyCompatShimSymbol}\\b`);
  const untypedAdminAppPattern = /\badminApp\s*:\s*any\b/;
  const selfPath = path.resolve('src/server/firebaseAdmin.test.ts');

  for (const filePath of tsFiles) {
    const relPath = path.relative(process.cwd(), filePath);
    const content = fs.readFileSync(filePath, 'utf8');

    assert.equal(
      rootAdminImportPattern.test(content),
      false,
      `${relPath} must not import the root 'firebase-admin' namespace; use modular subpath imports (firebase-admin/app, firebase-admin/auth, firebase-admin/firestore)`,
    );

    if (filePath !== selfPath) {
      assert.equal(
        compatShimPattern.test(content),
        false,
        `${relPath} must not reintroduce ${legacyCompatShimSymbol}`,
      );
      assert.equal(
        untypedAdminAppPattern.test(content),
        false,
        `${relPath} must not declare untyped adminApp: any`,
      );
    }
  }
});

test('firebaseAdmin accessors return null before initialization and typed instances after ADC initialization', async () => {
  const prevSaKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

  try {
    // Before initialization (assuming clean process with no apps)
    if (getApps().length === 0) {
      assert.equal(getAdminApp(), null);
      assert.equal(getAdminAuth(), null);
      assert.equal(getAdminDb(), null);
    }

    const app = initializeServerAdminApp({ projectId: 'capewise-unit-test' });
    assert.ok(app, 'initializeServerAdminApp should return a Firebase Admin App via ADC fallback');
    assert.equal(getAdminApp(), app);

    // Calling initializeServerAdminApp again reuses the existing app singleton
    const reused = initializeServerAdminApp({ projectId: 'capewise-unit-test' });
    assert.equal(reused, app);

    const auth = getAdminAuth();
    assert.ok(auth, 'getAdminAuth should return a typed Auth instance');
    assert.equal(typeof auth.verifyIdToken, 'function');
    assert.equal(typeof auth.getUser, 'function');
    assert.equal(typeof auth.setCustomUserClaims, 'function');
    assert.equal(typeof auth.createCustomToken, 'function');

    const db = getAdminDb();
    assert.ok(db, 'getAdminDb should return a typed Firestore instance');
    assert.equal(typeof db.collection, 'function');
  } finally {
    if (prevSaKey !== undefined) {
      process.env.FIREBASE_SERVICE_ACCOUNT_KEY = prevSaKey;
    }
    for (const existing of getApps()) {
      await deleteApp(existing);
    }
  }
});

test('initializeServerAdminApp throws on malformed FIREBASE_SERVICE_ACCOUNT_KEY without logging key prefixes', async () => {
  const prevSaKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  const prevNodeEnv = process.env.NODE_ENV;
  const secretSentinel = '{malformed-secret-prefix-do-not-log';
  process.env.FIREBASE_SERVICE_ACCOUNT_KEY = secretSentinel;
  process.env.NODE_ENV = 'development';

  const loggedMessages: string[] = [];
  const origLog = console.log;
  const origError = console.error;
  console.log = (...args: unknown[]) => {
    loggedMessages.push(args.map(String).join(' '));
  };
  console.error = (...args: unknown[]) => {
    loggedMessages.push(args.map(String).join(' '));
  };

  try {
    for (const existing of getApps()) {
      await deleteApp(existing);
    }

    assert.throws(
      () => initializeServerAdminApp({ projectId: 'capewise-unit-test' }),
      'malformed FIREBASE_SERVICE_ACCOUNT_KEY must throw instead of falling back to ADC',
    );
    assert.equal(getApps().length, 0, 'no fallback ADC app should be initialized on malformed SA key');

    const combinedLogs = loggedMessages.join('\n');
    assert.equal(
      combinedLogs.includes('Key hint'),
      false,
      'error logs must not print Key hint prefixes',
    );
    assert.equal(
      combinedLogs.includes(secretSentinel.slice(0, 15)),
      false,
      'error logs must not expose any prefix of FIREBASE_SERVICE_ACCOUNT_KEY',
    );
  } finally {
    console.log = origLog;
    console.error = origError;
    if (prevSaKey === undefined) {
      delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    } else {
      process.env.FIREBASE_SERVICE_ACCOUNT_KEY = prevSaKey;
    }
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
    for (const existing of getApps()) {
      await deleteApp(existing);
    }
  }
});

test('initializeServerAdminApp throws in production when credentials are missing', async () => {
  const envKeys = [
    'NODE_ENV',
    'FIREBASE_SERVICE_ACCOUNT_KEY',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'FIRESTORE_EMULATOR_HOST',
    'FIREBASE_AUTH_EMULATOR_HOST',
    'K_SERVICE',
    'GCE_METADATA_HOST',
  ] as const;
  const saved: Record<string, string | undefined> = {};
  for (const key of envKeys) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.NODE_ENV = 'production';

  try {
    for (const existing of getApps()) {
      await deleteApp(existing);
    }

    assert.throws(
      () => initializeServerAdminApp({ projectId: 'capewise-unit-test' }),
      /Firebase Admin credentials are required in production/,
    );
    assert.equal(getApps().length, 0, 'no app should be initialized when production credentials are absent');
  } finally {
    for (const key of envKeys) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
    for (const existing of getApps()) {
      await deleteApp(existing);
    }
  }
});
