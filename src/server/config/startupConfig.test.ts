/**
 * ============================================================
 * FILE: src/server/config/startupConfig.test.ts
 * PURPOSE:
 *   Unit and subprocess startup tests for centralized Zod startup
 *   configuration validation (`src/server/config/startupConfig.ts`) and
 *   fail-closed `server.ts` bootstrap behavior.
 *
 * RUN:
 *   npx tsx --test src/server/config/startupConfig.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import net from 'node:net';
import {
  DEFAULT_AUDIT_IP_SALT,
  getValidatedStartupConfig,
  initStartupConfig,
  parseFirebaseServiceAccountKey,
  resetStartupConfigForTests,
  StartupConfigError,
  validateStartupConfig,
} from './startupConfig.ts';
import { getAuditSalt } from '../../services/audit/AuditLogService.ts';

let cachedPem: string | null = null;
function getEphemeralPem(): string {
  if (!cachedPem) {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    cachedPem = privateKey;
  }
  return cachedPem;
}

function makeServiceAccountJson(projectId = 'capewise-prod-test'): string {
  return JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    client_email: `svc@${projectId}.iam.gserviceaccount.com`,
    private_key: getEphemeralPem(),
  });
}

async function freePort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = srv.address();
  assert.ok(addr && typeof addr !== 'string');
  const port = addr.port;
  await new Promise<void>((resolve, reject) =>
    srv.close((err) => (err ? reject(err) : resolve())),
  );
  return port;
}

describe('startupConfig — Zod production and non-production validation', () => {
  test('aggregates all missing production variables into a single StartupConfigError without leaking secrets', () => {
    const ephemeralSqlSentinel = `test-sql-${randomBytes(8).toString('hex')}`;
    assert.throws(
      () =>
        validateStartupConfig({
          NODE_ENV: 'production',
          SQL_PASSWORD: ephemeralSqlSentinel,
        }),
      (err: unknown) => {
        assert.ok(err instanceof StartupConfigError);
        assert.ok(err.failingVariables.includes('FIREBASE_SERVICE_ACCOUNT_KEY'));
        assert.ok(err.failingVariables.includes('AUDIT_IP_SALT'));
        assert.ok(err.failingVariables.includes('MAPS_MEDIA_SIGNING_SECRET'));
        assert.ok(err.failingVariables.includes('GOOGLE_CLOUD_PROJECT'));
        assert.ok(!err.message.includes(ephemeralSqlSentinel));
        return true;
      },
    );
  });

  test('rejects default AUDIT_IP_SALT in production', () => {
    const validSa = makeServiceAccountJson();
    assert.throws(
      () =>
        validateStartupConfig({
          NODE_ENV: 'production',
          FIREBASE_SERVICE_ACCOUNT_KEY: validSa,
          AUDIT_IP_SALT: DEFAULT_AUDIT_IP_SALT,
          MAPS_MEDIA_SIGNING_SECRET: 'prod-media-signing-value',
          GOOGLE_CLOUD_PROJECT: 'capewise-prod-test',
        }),
      (err: unknown) => {
        assert.ok(err instanceof StartupConfigError);
        assert.deepEqual(err.failingVariables, ['AUDIT_IP_SALT']);
        return true;
      },
    );
  });

  test('rejects malformed FIREBASE_SERVICE_ACCOUNT_KEY in both production and development without leaking key prefixes', () => {
    const malformedValue = 'malformed-secret-prefix-do-not-log-12345';

    for (const nodeEnv of ['production', 'development']) {
      assert.throws(
        () =>
          validateStartupConfig({
            NODE_ENV: nodeEnv,
            FIREBASE_SERVICE_ACCOUNT_KEY: malformedValue,
            AUDIT_IP_SALT: 'custom-audit-salt-value',
            MAPS_MEDIA_SIGNING_SECRET: 'custom-media-secret-value',
            GOOGLE_CLOUD_PROJECT: 'capewise-test',
          }),
        (err: unknown) => {
          assert.ok(err instanceof StartupConfigError);
          assert.ok(err.failingVariables.includes('FIREBASE_SERVICE_ACCOUNT_KEY'));
          assert.ok(
            !err.message.includes('malformed-secret-prefix'),
            'StartupConfigError must never leak raw key prefixes',
          );
          return true;
        },
      );
    }
  });

  test('accepts valid direct JSON and Base64 FIREBASE_SERVICE_ACCOUNT_KEY in production', () => {
    const rawJson = makeServiceAccountJson('capewise-json-proj');
    const directConfig = validateStartupConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      FIREBASE_SERVICE_ACCOUNT_KEY: rawJson,
      AUDIT_IP_SALT: 'prod-audit-salt-non-default',
      MAPS_MEDIA_SIGNING_SECRET: 'prod-maps-media-secret-value',
    });
    assert.equal(directConfig.isProduction, true);
    assert.equal(directConfig.port, 8080);
    assert.equal(directConfig.projectId, 'capewise-json-proj');
    assert.equal(directConfig.firebaseServiceAccount?.projectId, 'capewise-json-proj');
    assert.equal(directConfig.sqlHost, null);

    const b64 = Buffer.from(makeServiceAccountJson('capewise-b64-proj'), 'utf8').toString('base64');
    const b64Config = validateStartupConfig({
      NODE_ENV: 'production',
      FIREBASE_SERVICE_ACCOUNT_KEY: b64,
      AUDIT_IP_SALT: 'prod-audit-salt-non-default',
      MAPS_MEDIA_SIGNING_SECRET: 'prod-maps-media-secret-value',
    });
    assert.equal(b64Config.projectId, 'capewise-b64-proj');
    assert.equal(b64Config.firebaseServiceAccount?.clientEmail, 'svc@capewise-b64-proj.iam.gserviceaccount.com');
  });

  test('allows non-production startup without production secrets or SQL_HOST', () => {
    const devConfig = validateStartupConfig({
      NODE_ENV: 'development',
    });
    assert.equal(devConfig.isProduction, false);
    assert.equal(devConfig.port, 3000);
    assert.equal(devConfig.firebaseServiceAccount, null);
    assert.equal(devConfig.sqlHost, null);
  });

  test('parseFirebaseServiceAccountKey rejects JSON missing required service account fields', () => {
    assert.throws(
      () => parseFirebaseServiceAccountKey(JSON.stringify({ project_id: 'only-project' })),
      /client_email/,
    );
  });

  test('getAuditSalt consumes validated startup config when initialized', () => {
    const prevSalt = process.env.AUDIT_IP_SALT;
    delete process.env.AUDIT_IP_SALT;
    resetStartupConfigForTests();

    try {
      initStartupConfig({
        NODE_ENV: 'production',
        FIREBASE_SERVICE_ACCOUNT_KEY: makeServiceAccountJson(),
        AUDIT_IP_SALT: 'validated-startup-audit-salt',
        MAPS_MEDIA_SIGNING_SECRET: 'validated-startup-media-secret',
      });
      assert.equal(getValidatedStartupConfig()?.auditIpSalt, 'validated-startup-audit-salt');
      assert.equal(getAuditSalt(), 'validated-startup-audit-salt');
    } finally {
      resetStartupConfigForTests();
      if (prevSalt !== undefined) {
        process.env.AUDIT_IP_SALT = prevSalt;
      }
    }
  });
});

describe('server.ts fail-closed production bootstrap', () => {
  test(
    'exits non-zero before binding PORT and reports every failing variable when production secrets are missing or default',
    { timeout: 30_000 },
    async () => {
      const port = await freePort();
      const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
        cwd: process.cwd(),
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          NODE_ENV: 'production',
          PORT: String(port),
          AUDIT_IP_SALT: DEFAULT_AUDIT_IP_SALT,
          FIREBASE_SERVICE_ACCOUNT_KEY: 'invalid-key-prefix-never-print-me',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr?.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      const exitCode = await new Promise<number | null>((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code) => resolve(code));
      });

      const combined = `${stdout}\n${stderr}`;
      assert.notEqual(exitCode, 0, 'server must exit with non-zero status on invalid production config');
      assert.ok(
        !combined.includes(`Server running on http://localhost:${port}`),
        'server must abort before binding PORT',
      );
      assert.ok(combined.includes('FIREBASE_SERVICE_ACCOUNT_KEY'), 'must report FIREBASE_SERVICE_ACCOUNT_KEY');
      assert.ok(combined.includes('AUDIT_IP_SALT'), 'must report AUDIT_IP_SALT');
      assert.ok(combined.includes('MAPS_MEDIA_SIGNING_SECRET'), 'must report MAPS_MEDIA_SIGNING_SECRET');
      assert.ok(
        !combined.includes('invalid-key-prefix-never-print-me'),
        'must never leak raw FIREBASE_SERVICE_ACCOUNT_KEY contents or prefix',
      );
    },
  );
});
