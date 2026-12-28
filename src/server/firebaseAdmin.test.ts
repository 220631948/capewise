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
import { generateKeyPairSync } from 'node:crypto';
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

test('initializeServerAdminApp throws on malformed FIREBASE_SERVICE_ACCOUNT_KEY instead of falling back to ADC', async () => {
  const prevSaKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  const prevNodeEnv = process.env.NODE_ENV;

  try {
    for (const existing of getApps()) {
      await deleteApp(existing);
    }

    process.env.NODE_ENV = 'development';
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY = 'not-valid-json-or-base64-secret-prefix';

    assert.throws(
      () => initializeServerAdminApp({ projectId: 'capewise-unit-test' }),
      /FIREBASE_SERVICE_ACCOUNT_KEY/,
    );
    assert.equal(getApps().length, 0, 'malformed SA key must not initialize an ADC fallback app');
    assert.equal(getAdminApp(), null);
  } finally {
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

test('initializeServerAdminApp fails closed in production when FIREBASE_SERVICE_ACCOUNT_KEY is missing and succeeds with valid key', async () => {
  const prevSaKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  const prevNodeEnv = process.env.NODE_ENV;

  try {
    for (const existing of getApps()) {
      await deleteApp(existing);
    }

    process.env.NODE_ENV = 'production';
    delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

    assert.throws(
      () => initializeServerAdminApp({ projectId: 'capewise-prod-test' }),
      /FIREBASE_SERVICE_ACCOUNT_KEY is required in production/,
    );
    assert.equal(getApps().length, 0, 'production mode must not fall back to ADC');

    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const saJson = JSON.stringify({
      type: 'service_account',
      project_id: 'capewise-prod-test',
      client_email: 'svc@capewise-prod-test.iam.gserviceaccount.com',
      private_key: privateKey,
    });
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY = Buffer.from(saJson, 'utf8').toString('base64');

    const app = initializeServerAdminApp({ projectId: 'capewise-prod-test' });
    assert.ok(app, 'valid Base64 service account key should initialize Admin App in production');
    assert.equal(getAdminApp(), app);
  } finally {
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
