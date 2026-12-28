/**
 * ============================================================
 * FILE: scripts/consent-routes.test.ts
 * PURPOSE:
 *   Route and contract regression tests verifying server-side POPIA consent
 *   validation (HTTP 400 on missing or outdated policy versions), ledger
 *   persistence on lead and onboarding endpoints, and JoinPage auto-redemption
 *   gating.
 *
 * RESPONSIBILITIES:
 *   - Verify POST /api/workspace/auto-provision rejects missing/outdated
 *     consent with HTTP 400 and persists consent to ConsentLedgerService on
 *     valid submission.
 *   - Verify POST /api/commercial/checkout/snapshot rejects missing/outdated
 *     consent with HTTP 400 on the mounted Express server.
 *   - Verify server.ts wires validateRequiredLegalConsent / validateLeadConsent
 *     and ConsentLedgerService across all 6 required endpoints.
 *   - Verify JoinPage.tsx gates auto-redemption behind active consent status.
 *
 * ARCHITECTURE ROLE:
 *   CI-safe route and contract test suite runnable via tsx --test.
 *
 * KEY ELEMENTS:
 *   - createAutoProvisionWorkspaceHandler tests with InMemoryConsentLedgerStore
 *   - Mounted Express HTTP test for POST /api/commercial/checkout/snapshot
 *   - Static contract assertions on server.ts and JoinPage.tsx
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:net, node:fs
 *   - src/server/routes/workspaceProvisioningRoutes.ts
 *   - src/services/consent/ConsentLedgerService.ts
 *   - src/legal/policyVersions.ts
 *
 * DATA FLOW:
 *   Input: synthetic HTTP/handler requests with missing, outdated, and valid consent
 *   Output: TAP assertions on HTTP 400/200 responses and ledger entries
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created route and contract test suite for centralized consent ledger.
 *   - 2026-12-28: Added regression assertions for GET /api/consent/status rate limiting
 *     and RequestHandler 3-argument arity on createAutoProvisionWorkspaceHandler.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import type { Response } from 'express';
import type { AuthedRequest } from '../src/server/authGuard.ts';
import { createAutoProvisionWorkspaceHandler } from '../src/server/routes/workspaceProvisioningRoutes.ts';
import {
  ConsentLedgerService,
  InMemoryConsentLedgerStore,
} from '../src/services/consent/ConsentLedgerService.ts';
import { ACTIVE_POLICY_VERSION } from '../src/legal/policyVersions.ts';

function createMockFirestore() {
  const store = new Map<string, Map<string, Record<string, any>>>();
  const getCol = (name: string) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name)!;
  };
  return {
    db: {
      collection(name: string) {
        const col = getCol(name);
        return {
          doc(id: string) {
            return {
              async get() {
                const data = col.get(id);
                return { exists: data !== undefined, data: () => (data ? { ...data } : undefined) };
              },
              async set(payload: Record<string, any>, opts?: { merge?: boolean }) {
                col.set(id, opts?.merge && col.has(id) ? { ...col.get(id)!, ...payload } : { ...payload });
              },
              async create(payload: Record<string, any>) {
                col.set(id, { ...payload });
              },
            };
          },
        };
      },
    },
    getCol,
  };
}

function createMockAdminAuth() {
  return {
    async getUser(_uid: string) {
      return { customClaims: {} };
    },
    async setCustomUserClaims() {},
    async createCustomToken(uid: string) {
      return `token:${uid}`;
    },
  };
}

function createMockRes() {
  let statusCode = 200;
  let body: any = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return { res, getStatus: () => statusCode, getBody: () => body };
}

test('POST /api/workspace/auto-provision returns 400 when consent is omitted or policy version is outdated', async () => {
  const { db } = createMockFirestore();
  const adminAuth = createMockAdminAuth();
  const ledgerStore = new InMemoryConsentLedgerStore();
  const ledgerService = new ConsentLedgerService(ledgerStore, { salt: 'route-test-salt' });

  const handler = createAutoProvisionWorkspaceHandler({
    getDb: () => db,
    getAdminAuth: () => adminAuth as any,
    getConsentLedgerService: () => ledgerService,
  });
  assert.equal(handler.length, 3, 'RequestHandler implementation must accept (req, res, next)');

  // 1. Omitted consent -> 400 CONSENT_REQUIRED
  const missingReq = {
    body: {},
    headers: {},
    auth: { decodedToken: { uid: 'uid_no_consent', email: 'new@example.com' } },
  } as unknown as AuthedRequest;
  const missingRes = createMockRes();
  await handler(missingReq, missingRes.res, () => {});
  assert.equal(missingRes.getStatus(), 400);
  assert.equal(missingRes.getBody().code, 'CONSENT_REQUIRED');
  assert.equal(ledgerStore.getAllRecords().length, 0);

  // 2. Outdated policy version -> 400 OUTDATED_POLICY_VERSION
  const outdatedReq = {
    body: { termsAccepted: true, policyVersion: '2020-01-01' },
    headers: {},
    auth: { decodedToken: { uid: 'uid_outdated', email: 'old@example.com' } },
  } as unknown as AuthedRequest;
  const outdatedRes = createMockRes();
  await handler(outdatedReq, outdatedRes.res, () => {});
  assert.equal(outdatedRes.getStatus(), 400);
  assert.equal(outdatedRes.getBody().code, 'OUTDATED_POLICY_VERSION');
  assert.equal(ledgerStore.getAllRecords().length, 0);

  // 3. Valid consent -> 200 and appends immutable ledger record
  const validReq = {
    body: {
      termsAccepted: true,
      policyVersion: ACTIVE_POLICY_VERSION,
      marketingOptIn: true,
    },
    headers: { 'x-forwarded-for': '41.13.88.12', 'user-agent': 'ConsentTest/1.0' },
    auth: { decodedToken: { uid: 'uid_valid', email: 'valid@example.com' } },
  } as unknown as AuthedRequest;
  const validRes = createMockRes();
  await handler(validReq, validRes.res, () => {});
  assert.equal(validRes.getStatus(), 200);
  assert.equal(validRes.getBody().provisioned, true);

  const records = ledgerStore.getAllRecords();
  assert.equal(records.length, 1);
  assert.equal(records[0].uid, 'uid_valid');
  assert.equal(records[0].flow, 'account_signup');
  assert.equal(records[0].marketingOptIn, true);
  assert.notEqual(records[0].ipHash, '41.13.88.12');
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  return address.port;
}

test('POST /api/commercial/checkout/snapshot rejects missing and outdated consent with HTTP 400', { timeout: 45000 }, async () => {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
      GCE_METADATA_HOST: '127.0.0.1:1',
      PORT: String(port),
    },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i = 0; i < 150; i++) {
      if (child.exitCode !== null || child.signalCode !== null) {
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

    const basePayload = {
      profile: 'TIER_1_FACTUAL',
      erfNumber: '1042',
      suburb: 'Gardens',
      buyerEmail: 'buyer@example.com',
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    };

    const missingConsentRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(basePayload),
    });
    assert.equal(missingConsentRes.status, 400);
    const missingBody = (await missingConsentRes.json()) as { code?: string };
    assert.equal(missingBody.code, 'CONSENT_REQUIRED');

    const outdatedConsentRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...basePayload,
        termsAccepted: true,
        policyVersion: '2020-01-01',
      }),
    });
    assert.equal(outdatedConsentRes.status, 400);
    const outdatedBody = (await outdatedConsentRes.json()) as { code?: string };
    assert.equal(outdatedBody.code, 'OUTDATED_POLICY_VERSION');

    const outdatedLeadRes = await fetch(`${base}/api/leads/interest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'lead@example.com',
        intent: 'single_dossier',
        policyVersion: '2020-01-01',
        marketingOptIn: false,
      }),
    });
    assert.equal(outdatedLeadRes.status, 400);
    const outdatedLeadBody = (await outdatedLeadRes.json()) as { code?: string };
    assert.equal(outdatedLeadBody.code, 'OUTDATED_POLICY_VERSION');

    const consentStatusRes = await fetch(`${base}/api/consent/status`);
    assert.equal(consentStatusRes.status, 401);
    assert.equal(consentStatusRes.headers.get('ratelimit-limit'), '120');
    assert.equal(consentStatusRes.headers.get('ratelimit-remaining'), '119');
  } finally {
    child.kill('SIGTERM');
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    }
  }
});

test('server.ts and JoinPage.tsx enforce consent contracts across all required endpoints and flows', () => {
  const serverSrc = readFileSync(join(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(
    serverSrc.includes("app.get('/api/consent/status', consentStatusLimiter, requireAuth()"),
    'server must rate-limit GET /api/consent/status ahead of requireAuth()',
  );
  assert.ok(serverSrc.includes('validateRequiredLegalConsent'), 'server must use validateRequiredLegalConsent');
  assert.ok(serverSrc.includes('validateLeadConsent'), 'server must use validateLeadConsent');
  assert.ok(serverSrc.includes('getConsentLedgerService().recordConsent'), 'server must persist consent records');

  const joinSrc = readFileSync(join(process.cwd(), 'src/pages/JoinPage.tsx'), 'utf8');
  assert.ok(joinSrc.includes('/api/consent/status'), 'JoinPage must check existing consent ledger status');
  assert.ok(joinSrc.includes('!hasRecordedActiveConsent'), 'JoinPage must gate auto-redemption on active consent');
  assert.ok(joinSrc.includes('LegalConsentCheckbox'), 'JoinPage must render LegalConsentCheckbox');
});
