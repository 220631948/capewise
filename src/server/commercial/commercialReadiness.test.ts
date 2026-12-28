/**
 * ============================================================
 * FILE: src/server/commercial/commercialReadiness.test.ts
 * PURPOSE:
 *   Unit and live HTTP tests for South African commercial launch statutory
 *   readiness validation and fail-closed gating on paid checkout endpoints.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import {
  COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE,
  createCommercialReadinessMiddleware,
  getCommercialReadiness,
  isValidCipcRegistrationNumber,
  isValidSaVatRegistrationNumber,
  toPublicCommercialReadiness,
} from './commercialReadiness';

const VALID_NON_VAT_ENV: Record<string, string> = {
  LEGAL_ENTITY_NAME: 'CapeWise Geospatial (Pty) Ltd',
  CIPC_REGISTRATION_NUMBER: '2026/123456/07',
  LEGAL_PHYSICAL_ADDRESS: '12 Bree Street, Cape Town, 8001, South Africa',
  INFORMATION_OFFICER_CONTACT: 'Information Officer — legal@capewise.co.za',
  VAT_STATUS: 'not_registered',
};

const VALID_VAT_ENV: Record<string, string> = {
  ...VALID_NON_VAT_ENV,
  VAT_STATUS: 'registered',
  VAT_REGISTRATION_NUMBER: '4123456789',
};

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

describe('commercialReadiness statutory validator', () => {
  it('fails closed when environment variables are unset', () => {
    const status = getCommercialReadiness({});
    assert.equal(status.ready, false);
    assert.equal(status.code, COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE);
    assert.equal(status.vatRegistered, false);
    assert.equal(status.vatNumberConfigured, false);
    assert.deepEqual(status.missingFields, [
      'LEGAL_ENTITY_NAME',
      'CIPC_REGISTRATION_NUMBER',
      'LEGAL_PHYSICAL_ADDRESS',
      'INFORMATION_OFFICER_CONTACT',
      'VAT_STATUS',
    ]);

    const pub = toPublicCommercialReadiness(status);
    assert.equal(pub.commercialLaunchReady, false);
    assert.equal(pub.vatNumberConfigured, false);
    assert.equal(pub.code, COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE);
    assert.equal(pub.supplier, null);
  });

  it('rejects placeholder values, malformed CIPC numbers, and missing VAT number when VAT_STATUS=registered', () => {
    assert.equal(isValidCipcRegistrationNumber('2026/123456/07'), true);
    assert.equal(isValidCipcRegistrationNumber('TBD'), false);
    assert.equal(isValidCipcRegistrationNumber('2026-123456-07'), false);

    assert.equal(isValidSaVatRegistrationNumber('4123456789'), true);
    assert.equal(isValidSaVatRegistrationNumber('1234567890'), false);
    assert.equal(isValidSaVatRegistrationNumber('41234'), false);

    const placeholderStatus = getCommercialReadiness({
      ...VALID_NON_VAT_ENV,
      LEGAL_ENTITY_NAME: 'TBD',
    });
    assert.equal(placeholderStatus.ready, false);
    assert.ok(placeholderStatus.missingFields.includes('LEGAL_ENTITY_NAME'));

    const missingVatNumber = getCommercialReadiness({
      ...VALID_NON_VAT_ENV,
      VAT_STATUS: 'registered',
    });
    assert.equal(missingVatNumber.ready, false);
    assert.equal(missingVatNumber.vatRegistered, true);
    assert.equal(missingVatNumber.vatNumberConfigured, false);
    assert.deepEqual(missingVatNumber.missingFields, ['VAT_REGISTRATION_NUMBER']);
  });

  it('unlocks commercial readiness when statutory vars are valid for non-VAT or VAT-registered entities', () => {
    const nonVat = getCommercialReadiness(VALID_NON_VAT_ENV);
    assert.equal(nonVat.ready, true);
    assert.equal(nonVat.code, null);
    assert.equal(nonVat.vatRegistered, false);
    assert.equal(nonVat.vatNumberConfigured, false);
    assert.equal(nonVat.supplier.vatRegistrationNumber, null);

    const vat = getCommercialReadiness(VALID_VAT_ENV);
    assert.equal(vat.ready, true);
    assert.equal(vat.code, null);
    assert.equal(vat.vatRegistered, true);
    assert.equal(vat.vatNumberConfigured, true);
    assert.equal(vat.supplier.vatRegistrationNumber, '4123456789');

    const pub = toPublicCommercialReadiness(vat);
    assert.equal(pub.commercialLaunchReady, true);
    assert.equal(pub.vatNumberConfigured, true);
    assert.equal(pub.code, null);
    assert.equal(pub.supplier?.legalEntityName, VALID_VAT_ENV.LEGAL_ENTITY_NAME);
  });

  it('middleware returns HTTP 503 COMMERCIAL_LEGAL_NOT_CONFIGURED when incomplete and calls next() when complete', () => {
    let statusCode = 0;
    let jsonPayload: Record<string, unknown> | null = null;
    let nextCalled = false;

    const closedMiddleware = createCommercialReadinessMiddleware(() => ({}));
    closedMiddleware(
      {} as never,
      {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(payload: Record<string, unknown>) {
          jsonPayload = payload;
          return this;
        },
      } as never,
      () => {
        nextCalled = true;
      }
    );

    assert.equal(statusCode, 503);
    assert.equal(jsonPayload?.code, COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE);
    assert.equal(nextCalled, false);

    const openMiddleware = createCommercialReadinessMiddleware(() => VALID_NON_VAT_ENV);
    openMiddleware({} as never, {} as never, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
  });

  it('wires requireCommercialLaunchReady on both paid checkout routes in server.ts', () => {
    const serverSource = readFileSync(new URL('../../../server.ts', import.meta.url), 'utf8');
    assert.match(
      serverSource,
      /app\.post\(\s*["']\/api\/billing\/create-checkout-session["'][\s\S]{0,220}requireCommercialLaunchReady/,
      'POST /api/billing/create-checkout-session must enforce requireCommercialLaunchReady'
    );
    assert.match(
      serverSource,
      /app\.post\(\s*['"]\/api\/commercial\/checkout\/snapshot['"][\s\S]{0,140}requireCommercialLaunchReady/,
      'POST /api/commercial/checkout/snapshot must enforce requireCommercialLaunchReady'
    );
  });

  it(
    'live Express server fails closed with 503 COMMERCIAL_LEGAL_NOT_CONFIGURED on /api/commercial/checkout/snapshot and reports commercialLaunchReady=false on /api/commercial/readiness',
    { timeout: 45000 },
    async () => {
      const port = await freePort();
      const env: NodeJS.ProcessEnv = {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'production',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
        GCE_METADATA_HOST: '127.0.0.1:1',
        PORT: String(port),
        PAYFAST_MERCHANT_ID: '10000100',
        PAYFAST_MERCHANT_KEY: 'test-merchant-key',
        PAYFAST_PASSPHRASE: 'test-signing-phrase',
        PAYFAST_SANDBOX: 'true',
        PAYMENT_HMAC_SECRET: 'test-hmac-secret',
      };

      const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
        cwd: process.cwd(),
        env,
        stdio: 'ignore',
      });
      const base = `http://127.0.0.1:${port}`;

      try {
        let ready = false;
        for (let attempt = 0; attempt < 150; attempt++) {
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

        const readinessRes = await fetch(`${base}/api/commercial/readiness`);
        assert.equal(readinessRes.status, 200);
        const readinessBody = (await readinessRes.json()) as {
          commercialLaunchReady: boolean;
          vatNumberConfigured: boolean;
          code: string | null;
        };
        assert.equal(readinessBody.commercialLaunchReady, false);
        assert.equal(readinessBody.vatNumberConfigured, false);
        assert.equal(readinessBody.code, COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE);

        const checkoutRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: 'TIER_1_FACTUAL',
            erfNumber: '1234',
            suburb: 'Camps Bay',
            buyerEmail: 'buyer@capewise.co.za',
            returnUrl: 'https://capewise.co.za/commercial/success',
            cancelUrl: 'https://capewise.co.za/commercial/cancel',
          }),
        });
        assert.equal(checkoutRes.status, 503);
        const checkoutBody = (await checkoutRes.json()) as { code?: string; checkoutUrl?: string };
        assert.equal(checkoutBody.code, COMMERCIAL_LEGAL_NOT_CONFIGURED_CODE);
        assert.equal(checkoutBody.checkoutUrl, undefined);
      } finally {
        child.kill('SIGTERM');
        if (child.exitCode === null && child.signalCode === null) {
          await new Promise<void>((resolve) => child.once('exit', () => resolve()));
        }
      }
    }
  );
});
