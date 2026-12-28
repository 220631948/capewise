/**
 * ============================================================
 * FILE: src/server/functions/seedDatabase.test.ts
 * PURPOSE:
 *   Co-located unit tests for src/server/functions/seedDatabase.ts
 *   covering password generation, env password resolution, and
 *   bootstrap secret authorization guards on the HTTP handler.
 * RESPONSIBILITIES:
 *   - Verify cryptoRandomPassword length, character classes, and entropy
 *   - Verify resolveSeedPasswords env override vs random fallback
 *   - Verify seedDatabase fails closed with HTTP 401 when secret is missing or wrong
 * ARCHITECTURE ROLE:
 *   Co-located unit test suite for src/server/functions/seedDatabase.ts.
 * KEY ELEMENTS:
 *   - cryptoRandomPassword, resolveSeedPasswords, seedDatabase
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./seedDatabase.ts
 * DATA FLOW:
 *   Input: Synthetic HTTP request/response mocks and controlled process.env
 *   Output: Password contract and HTTP 401 guard assertions
 * CHANGE NOTES:
 *   - Initial co-located unit test suite for seedDatabase.ts.
 * AI AGENT NOTES:
 *   - Runs completely offline without touching live Firestore or writing files.
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { afterEach, describe, test } from 'node:test';
import express from 'express';
import {
  cryptoRandomPassword,
  resolveSeedPasswords,
  seedDatabase,
} from './seedDatabase.ts';

const SAVED_ENV = {
  ADMIN_BOOTSTRAP_SECRET: process.env.ADMIN_BOOTSTRAP_SECRET,
  SUPER_ADMIN_PASSWORD: process.env.SUPER_ADMIN_PASSWORD,
  TENANT_ADMIN_PASSWORD: process.env.TENANT_ADMIN_PASSWORD,
  STANDARD_USER_PASSWORD: process.env.STANDARD_USER_PASSWORD,
};

function restoreEnv(): void {
  for (const [key, value] of Object.entries(SAVED_ENV)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

async function withSeedServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.all('/seed', (req, res) => {
    void (seedDatabase as unknown as (r: express.Request, s: express.Response) => unknown)(req, res);
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('seedDatabase helpers and auth guards', () => {
  afterEach(() => {
    restoreEnv();
  });

  test('cryptoRandomPassword generates requested length with all character classes', () => {
    const pw = cryptoRandomPassword(24);
    assert.equal(pw.length, 24);
    assert.match(pw, /[A-Z]/, 'must contain uppercase letter');
    assert.match(pw, /[a-z]/, 'must contain lowercase letter');
    assert.match(pw, /[0-9]/, 'must contain digit');
    assert.match(pw, /[!@#$%^&*()_+\-=[\]{}|;:,.<>?]/, 'must contain symbol');

    const pw2 = cryptoRandomPassword(24);
    assert.notEqual(pw, pw2, 'successive passwords should differ');
  });

  test('resolveSeedPasswords uses env overrides when configured and falls back to generated passwords', () => {
    const customOverride = cryptoRandomPassword(18);
    process.env.SUPER_ADMIN_PASSWORD = customOverride;
    delete process.env.TENANT_ADMIN_PASSWORD;
    delete process.env.STANDARD_USER_PASSWORD;

    const resolved = resolveSeedPasswords();
    assert.equal(resolved.superAdminPassword, customOverride);
    assert.equal(resolved.tenantAdminPassword.length, 20);
    assert.equal(resolved.standardUserPassword.length, 20);
    assert.notEqual(resolved.tenantAdminPassword, resolved.standardUserPassword);
  });

  test('seedDatabase returns 401 when ADMIN_BOOTSTRAP_SECRET is not configured', async () => {
    delete process.env.ADMIN_BOOTSTRAP_SECRET;
    await withSeedServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/seed`, {
        method: 'POST',
        headers: { authorization: 'Bearer any-value' },
      });
      assert.equal(response.status, 401);
      const text = await response.text();
      assert.match(text, /ADMIN_BOOTSTRAP_SECRET is required/);
    });
  });

  test('seedDatabase returns 401 when provided secret does not match ADMIN_BOOTSTRAP_SECRET', async () => {
    process.env.ADMIN_BOOTSTRAP_SECRET = 'expected-bootstrap-secret-for-unit-test';
    await withSeedServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/seed?secret=also-wrong`, {
        method: 'POST',
        headers: { authorization: 'Bearer wrong-secret' },
      });
      assert.equal(response.status, 401);
      const text = await response.text();
      assert.match(text, /Unauthorized seeder trigger/);
    });
  });
});
