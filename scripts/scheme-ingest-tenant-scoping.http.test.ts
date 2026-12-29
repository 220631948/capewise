/**
 * ============================================================
 * FILE: scripts/scheme-ingest-tenant-scoping.http.test.ts
 * PURPOSE:
 *   End-to-end HTTP regression tests verifying fail-closed tenant scoping on
 *   POST /api/schemes/ingest in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify non-super-admin callers (tenant_admin) with null, missing,
 *     whitespace-only, or 'system' tenantId claims are rejected with HTTP 403
 *     TENANT_REQUIRED even when supplying a foreign payload.tenantId.
 *   - Verify non-super-admin callers with a valid tenantId claim are rejected
 *     with HTTP 403 TENANT_MISMATCH when supplying a differing payload.tenantId.
 *   - Verify non-super-admin callers with a valid tenantId claim pass route
 *     authorization and bind payload.tenantId to their verified tenantId
 *     (reaching downstream PQ validation rather than TENANT_REQUIRED).
 *   - Verify super_admin callers can still target a specified payload.tenantId
 *     (passing TENANT_REQUIRED to reach downstream PQ validation) and still
 *     receive TENANT_REQUIRED when omitting payload.tenantId or passing 'system'.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered HTTP security regression suite executed by
 *   `npm run test:discover` and CI.
 *
 * KEY ELEMENTS:
 *   - Local Firebase Auth emulator stub + alg:none JWT builder
 *   - Real Express server subprocess (`tsx server.ts`) on an ephemeral port
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:http,
 *     node:net, node:timers/promises
 *   - server.ts (spawned subprocess)
 *
 * DATA FLOW:
 *   Synthetic emulator JWTs -> POST /api/schemes/ingest & GET /api/schemes/:id -> HTTP assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to prevent regression of CWE-863 fail-open tenant
 *     scoping bypass on POST /api/schemes/ingest.
 *   - 2026-12-29: Updated legitimate tenant_admin & super_admin assertions to
 *     assert downstream PQ_SUM_INTEGRITY_VIOLATION (post-tenant validation) so
 *     the HTTP suite remains deterministic without a live PostgreSQL server
 *     after master migrated SectionalTitleIngestService to PostgresSectionalTitleRepository.
 *
 * AI AGENT NOTES:
 *   - Uses only local loopback sockets; never contacts external hosts or live
 *     Firebase projects.
 * ============================================================
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
};
const PROJECT_ID = firebaseConfig.projectId;

interface UserClaimsSpec {
  uid: string;
  email: string;
  role: string;
  tenantId?: string | null;
  includeTenantIdKey?: boolean;
  isSuperAdmin?: boolean;
}

const USERS = new Map<string, UserClaimsSpec>();

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
  return address.port;
}

function registerUser(spec: UserClaimsSpec): string {
  USERS.set(spec.uid, spec);
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const tokenClaims: Record<string, unknown> = {
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    auth_time: now,
    user_id: spec.uid,
    sub: spec.uid,
    uid: spec.uid,
    email: spec.email,
    email_verified: true,
    role: spec.role,
    iat: now,
    exp: now + 3600,
    firebase: {
      identities: { email: [spec.email] },
      sign_in_provider: 'password',
    },
  };
  if (spec.includeTenantIdKey !== false) {
    tokenClaims.tenantId = spec.tenantId ?? null;
  }
  if (spec.isSuperAdmin) {
    tokenClaims.isSuperAdmin = true;
  }
  const payload = Buffer.from(JSON.stringify(tokenClaims)).toString('base64url');
  return `${header}.${payload}.`;
}

async function startAuthEmulatorStub() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      let localId = 'unknown-user';
      try {
        const parsed = JSON.parse(body || '{}') as { localId?: string[] };
        if (Array.isArray(parsed.localId) && parsed.localId[0]) {
          localId = parsed.localId[0];
        }
      } catch {
        // ignore parse errors
      }
      const spec = USERS.get(localId);
      const customClaims: Record<string, unknown> = {};
      if (spec) {
        customClaims.role = spec.role;
        if (spec.includeTenantIdKey !== false) {
          customClaims.tenantId = spec.tenantId ?? null;
        }
        if (spec.isSuperAdmin) {
          customClaims.isSuperAdmin = true;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          users: [
            {
              localId,
              email: spec?.email ?? `${localId}@example.com`,
              customAttributes: JSON.stringify(customClaims),
              validSince: '0',
            },
          ],
        })
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    host: `127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function buildIngestPayload(overrides: {
  schemeNumber: string;
  parentErfId: string;
  tenantId?: unknown;
  participationQuota?: number;
}) {
  const body: Record<string, unknown> = {
    schemeNumber: overrides.schemeNumber,
    parentErfId: overrides.parentErfId,
    dataPayload: {
      scheme: {
        schemeNumber: overrides.schemeNumber,
        name: `TEST SCHEME ${overrides.schemeNumber}`,
        parentErfId: overrides.parentErfId,
        totalFloorAreaSqm: 100,
        status: 'REGISTERED',
      },
      sections: [
        {
          sectionNumber: 1,
          floorAreaM2: 100,
          participationQuota: overrides.participationQuota ?? 1.0,
        },
      ],
    },
  };
  if ('tenantId' in overrides) {
    body.tenantId = overrides.tenantId;
  }
  return body;
}

describe('POST /api/schemes/ingest fail-closed tenant scoping', () => {
  let base = '';
  let child: ChildProcess | null = null;
  let authStub: { host: string; close: () => Promise<void> } | null = null;

  before(async () => {
    authStub = await startAuthEmulatorStub();
    const port = await freePort();
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      GOOGLE_CLOUD_PROJECT: PROJECT_ID,
      GCLOUD_PROJECT: PROJECT_ID,
      FIREBASE_AUTH_EMULATOR_HOST: authStub.host,
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
      GCE_METADATA_HOST: '127.0.0.1:1',
      PORT: String(port),
    };

    child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env,
      stdio: 'ignore',
    });
    base = `http://127.0.0.1:${port}`;

    let ready = false;
    for (let attempt = 0; attempt < 150; attempt++) {
      if (child.exitCode !== null || child.signalCode !== null) {
        await authStub.close();
        throw new Error(`server exited before startup: ${child.signalCode || child.exitCode}`);
      }
      try {
        await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) });
        ready = true;
        break;
      } catch {
        await delay(200);
      }
    }
    assert.ok(ready, 'local server must start');
  });

  after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child?.kill('SIGKILL');
          resolve();
        }, 3000);
        child?.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (authStub) {
      await authStub.close();
    }
  });

  it('rejects tenant_admin with tenantId: null attempting cross-tenant ingest with 403 TENANT_REQUIRED', async () => {
    const attackerToken = registerUser({
      uid: 'unassigned-admin-null',
      email: 'unassigned-null@example.com',
      role: 'tenant_admin',
      tenantId: null,
      includeTenantIdKey: true,
    });

    const resp = await fetch(`${base}/api/schemes/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${attackerToken}`,
      },
      body: JSON.stringify(
        buildIngestPayload({
          schemeNumber: 'SS 9901/2026',
          parentErfId: 'ERF-CANARY-9901',
          tenantId: 'victim-tenant',
        })
      ),
    });

    assert.equal(resp.status, 403);
    const json = (await resp.json()) as { code?: string };
    assert.equal(json.code, 'TENANT_REQUIRED');
  });

  it('rejects tenant_admin with omitted tenantId claim with 403 TENANT_REQUIRED', async () => {
    const attackerToken = registerUser({
      uid: 'unassigned-admin-missing',
      email: 'unassigned-missing@example.com',
      role: 'tenant_admin',
      includeTenantIdKey: false,
    });

    const resp = await fetch(`${base}/api/schemes/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${attackerToken}`,
      },
      body: JSON.stringify(
        buildIngestPayload({
          schemeNumber: 'SS 9902/2026',
          parentErfId: 'ERF-CANARY-9902',
          tenantId: 'victim-tenant',
        })
      ),
    });

    assert.equal(resp.status, 403);
    const json = (await resp.json()) as { code?: string };
    assert.equal(json.code, 'TENANT_REQUIRED');
  });

  it('rejects tenant_admin with whitespace-only or reserved system tenantId with 403 TENANT_REQUIRED', async () => {
    for (const [label, tenantId] of [
      ['whitespace', '   '],
      ['system', 'system'],
    ] as const) {
      const token = registerUser({
        uid: `invalid-tenant-admin-${label}`,
        email: `invalid-${label}@example.com`,
        role: 'tenant_admin',
        tenantId,
      });

      const resp = await fetch(`${base}/api/schemes/ingest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(
          buildIngestPayload({
            schemeNumber: label === 'whitespace' ? 'SS 9903/2026' : 'SS 9904/2026',
            parentErfId: `ERF-CANARY-${label}`,
            tenantId: 'victim-tenant',
          })
        ),
      });

      assert.equal(resp.status, 403, `Expected 403 for ${label} tenantId`);
      const json = (await resp.json()) as { code?: string };
      assert.equal(json.code, 'TENANT_REQUIRED', `Expected TENANT_REQUIRED for ${label} tenantId`);
    }
  });

  it('rejects tenant_admin with valid tenantId supplying a foreign payload.tenantId with 403 TENANT_MISMATCH', async () => {
    const tenantAdminToken = registerUser({
      uid: 'tenant-a-admin',
      email: 'admin@tenant-a.example.com',
      role: 'tenant_admin',
      tenantId: 'tenant-a',
    });

    const resp = await fetch(`${base}/api/schemes/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantAdminToken}`,
      },
      body: JSON.stringify(
        buildIngestPayload({
          schemeNumber: 'SS 9905/2026',
          parentErfId: 'ERF-CANARY-9905',
          tenantId: 'victim-tenant',
        })
      ),
    });

    assert.equal(resp.status, 403);
    const json = (await resp.json()) as { code?: string };
    assert.equal(json.code, 'TENANT_MISMATCH');
  });

  it('binds legitimate tenant_admin ingestion strictly to verified userTenant', async () => {
    const tenantAdminToken = registerUser({
      uid: 'tenant-a-admin-ok',
      email: 'admin-ok@tenant-a.example.com',
      role: 'tenant_admin',
      tenantId: 'tenant-a',
    });

    // Omitting payload.tenantId must be bound to userTenant ('tenant-a') by the route.
    // Using an out-of-band participationQuota (0.5) deterministically stops inside
    // ingestScheme() AFTER cleanTenant validation and BEFORE PostgreSQL persistence,
    // proving the route passed authz and populated payload.tenantId = userTenant
    // (otherwise ingestScheme() would have thrown TENANT_REQUIRED first).
    const omittedTenantResp = await fetch(`${base}/api/schemes/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantAdminToken}`,
      },
      body: JSON.stringify(
        buildIngestPayload({
          schemeNumber: 'SS 9906/2026',
          parentErfId: 'ERF-LEGIT-9906',
          participationQuota: 0.5,
        })
      ),
    });

    assert.equal(omittedTenantResp.status, 400);
    const omittedTenantJson = (await omittedTenantResp.json()) as { code?: string };
    assert.equal(omittedTenantJson.code, 'PQ_SUM_INTEGRITY_VIOLATION');

    // Supplying matching payload.tenantId (with surrounding whitespace) also passes
    // route tenant scoping and reaches downstream PQ validation.
    const matchingTenantResp = await fetch(`${base}/api/schemes/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantAdminToken}`,
      },
      body: JSON.stringify(
        buildIngestPayload({
          schemeNumber: 'SS 9906/2026',
          parentErfId: 'ERF-LEGIT-9906',
          tenantId: '  tenant-a  ',
          participationQuota: 0.5,
        })
      ),
    });

    assert.equal(matchingTenantResp.status, 400);
    const matchingTenantJson = (await matchingTenantResp.json()) as { code?: string };
    assert.equal(matchingTenantJson.code, 'PQ_SUM_INTEGRITY_VIOLATION');
  });

  it('preserves super_admin ability to target a tenant and rejects omitted or system tenantId', async () => {
    const superAdminToken = registerUser({
      uid: 'platform-super-admin',
      email: 'super@capewise.example.com',
      role: 'super_admin',
      tenantId: null,
      isSuperAdmin: true,
    });

    // Valid target tenantId passes route authz and ingestScheme() TENANT_REQUIRED check,
    // reaching downstream PQ validation without requiring a live PostgreSQL instance.
    const okResp = await fetch(`${base}/api/schemes/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superAdminToken}`,
      },
      body: JSON.stringify(
        buildIngestPayload({
          schemeNumber: 'SS 9907/2026',
          parentErfId: 'ERF-SUPER-9907',
          tenantId: 'target-tenant',
          participationQuota: 0.5,
        })
      ),
    });
    assert.equal(okResp.status, 400);
    const okJson = (await okResp.json()) as { code?: string };
    assert.equal(okJson.code, 'PQ_SUM_INTEGRITY_VIOLATION');

    // Omitted payload.tenantId still triggers TENANT_REQUIRED from ingestScheme
    const omittedResp = await fetch(`${base}/api/schemes/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superAdminToken}`,
      },
      body: JSON.stringify(
        buildIngestPayload({
          schemeNumber: 'SS 9908/2026',
          parentErfId: 'ERF-SUPER-9908',
        })
      ),
    });
    assert.equal(omittedResp.status, 400);
    const omittedJson = (await omittedResp.json()) as { code?: string };
    assert.equal(omittedJson.code, 'TENANT_REQUIRED');

    // Reserved 'system' tenantId still triggers TENANT_REQUIRED from ingestScheme
    const systemResp = await fetch(`${base}/api/schemes/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superAdminToken}`,
      },
      body: JSON.stringify(
        buildIngestPayload({
          schemeNumber: 'SS 9909/2026',
          parentErfId: 'ERF-SUPER-9909',
          tenantId: 'system',
        })
      ),
    });
    assert.equal(systemResp.status, 400);
    const systemJson = (await systemResp.json()) as { code?: string };
    assert.equal(systemJson.code, 'TENANT_REQUIRED');
  });
});
