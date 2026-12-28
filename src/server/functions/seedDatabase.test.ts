/**
 * ============================================================
 * FILE: src/server/functions/seedDatabase.test.ts
 * PURPOSE:
 *   Offline unit tests for src/server/functions/seedDatabase.ts covering
 *   cryptographic password generation, environment override resolution,
 *   and HTTP bootstrap secret fail-closed authorization guards.
 *
 * RESPONSIBILITIES:
 *   - Verify cryptoRandomPassword length, character classes, and entropy
 *   - Verify resolveSeedPasswords respects env overrides and generates fallbacks
 *   - Verify seedDatabase returns 401 when ADMIN_BOOTSTRAP_SECRET is unset
 *   - Verify seedDatabase returns 401 on missing/wrong secret query or header
 *
 * ARCHITECTURE ROLE:
 *   Co-located unit test suite for seedDatabase.ts (100% offline, no live Firebase).
 *
 * KEY ELEMENTS:
 *   - cryptoRandomPassword()
 *   - resolveSeedPasswords()
 *   - seedDatabase HTTP auth guard
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./seedDatabase.ts
 * ============================================================
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  cryptoRandomPassword,
  resolveSeedPasswords,
  seedDatabase,
} from './seedDatabase.ts';

async function withSeedServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.all('/seed', (req, res) => {
    void (seedDatabase as unknown as (r: express.Request, s: express.Response) => unknown)(req, res);
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('seedDatabase utilities and auth guards', () => {
  const envKeys = [
    'ADMIN_BOOTSTRAP_SECRET',
    'SUPER_ADMIN_PASSWORD',
    'TENANT_ADMIN_PASSWORD',
    'STANDARD_USER_PASSWORD',
  ] as const;

  const savedEnv: Partial<Record<(typeof envKeys)[number], string | undefined>> = {};

  beforeEach(() => {
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  it('cryptoRandomPassword generates requested length with all required character classes', () => {
    const pw = cryptoRandomPassword(24);
    assert.equal(pw.length, 24);
    assert.match(pw, /[A-Z]/);
    assert.match(pw, /[a-z]/);
    assert.match(pw, /[2-9]/);
    assert.match(pw, /[!@#$%^&*()_+\-=[\]{}|;:,.<>?]/);

    const pw2 = cryptoRandomPassword(24);
    assert.notEqual(pw, pw2);
  });

  it('resolveSeedPasswords uses env overrides when present and generates random passwords otherwise', () => {
    const syntheticSuper = cryptoRandomPassword(22);
    const syntheticTenant = cryptoRandomPassword(22);
    process.env.SUPER_ADMIN_PASSWORD = syntheticSuper;
    process.env.TENANT_ADMIN_PASSWORD = syntheticTenant;

    const resolved = resolveSeedPasswords();
    assert.equal(resolved.superAdminPassword, syntheticSuper);
    assert.equal(resolved.tenantAdminPassword, syntheticTenant);
    assert.equal(resolved.standardUserPassword.length, 20);
  });

  it('seedDatabase fails closed with 401 when ADMIN_BOOTSTRAP_SECRET is not configured', async () => {
    await withSeedServer(async (baseUrl) => {
      const resp = await fetch(`${baseUrl}/seed`);
      assert.equal(resp.status, 401);
      const text = await resp.text();
      assert.match(text, /ADMIN_BOOTSTRAP_SECRET/);
    });
  });

  it('seedDatabase rejects missing or mismatched secret with 401 before touching Firestore', async () => {
    process.env.ADMIN_BOOTSTRAP_SECRET = 'synthetic_bootstrap_secret_value';

    await withSeedServer(async (baseUrl) => {
      const missingResp = await fetch(`${baseUrl}/seed`);
      assert.equal(missingResp.status, 401);
      assert.match(await missingResp.text(), /Unauthorized/i);

      const wrongResp = await fetch(`${baseUrl}/seed?secret=also_wrong`, {
        headers: { authorization: 'Bearer wrong_secret' },
      });
      assert.equal(wrongResp.status, 401);
    });
  });
});
