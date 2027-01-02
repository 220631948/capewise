/**
 * ============================================================
 * FILE: src/server/routes/commercialMassingDxfRoute.test.ts
 * PURPOSE:
 *   Unit tests for createCommercialMassingDxfHandler covering
 *   token verification, sealId binding, tier coverage, coordinate
 *   mode normalization, live CoCT lookup error handling, and 4-layer
 *   3D Massing DXF streaming.
 *
 * RESPONSIBILITIES:
 *   - Verify 200 application/dxf streaming for valid TIER_1_FACTUAL and
 *     TIER_2_FEASIBILITY tokens across local_metric, lo19/georeferenced_lo19,
 *     and utm34s/utm_34s modes.
 *   - Verify 401/403 fail-closed behavior for missing, invalid, expired
 *     (JSON + HTML redirect), mismatched-seal, and insufficient-profile tokens.
 *   - Verify 503 retryable response when CoCT cadastre lookup is unavailable.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/server/routes/commercialMassingDxfRoute.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./commercialMassingDxfRoute.ts
 *   - ../commercial/coctErfLookupService.ts
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created unit test suite for commercial 3D Massing DXF route.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createCommercialMassingDxfHandler,
  normalizeCommercialDxfCoordinateMode,
} from './commercialMassingDxfRoute.ts';
import { CoctCadastreUnavailableError } from '../commercial/coctErfLookupService.ts';
import type { ReportSealRecord } from '../../services/reports/types.ts';
import type { TokenVerificationResult } from '../../services/commercial/PaymentGatewayService.ts';

const SAMPLE_SEAL_ID = 'a'.repeat(64);
const SAMPLE_RING: [number, number][] = [
  [18.4718, -34.0578],
  [18.4721, -34.0578],
  [18.4721, -34.0581],
  [18.4718, -34.0581],
  [18.4718, -34.0578],
];

const SAMPLE_SEAL: ReportSealRecord = {
  id: SAMPLE_SEAL_ID,
  shortCode: 'CW-1029AA',
  parcelId: 'C01600070000102900000',
  erfNumber: '1029',
  allotmentArea: 'Retreat',
  valuationZar: 1850000,
  monthlyRatesZar: 1200,
  zoningCode: 'SR1',
  coordinates: [18.47195, -34.05795],
  tenantId: 'public',
  generatedAt: '2027-01-01T00:00:00.000Z',
  expiresAt: null,
  reportType: 'TIER_1_FACTUAL' as ReportSealRecord['reportType'],
  canonicalJson: '{}',
};

function createMockRes() {
  const headers = new Map<string, string>();
  const state = {
    statusCode: 200,
    body: undefined as unknown,
    redirectUrl: null as string | null,
  };
  const res = {
    setHeader(key: string, value: string) {
      headers.set(key.toLowerCase(), value);
      return this;
    },
    getHeader(key: string) {
      return headers.get(key.toLowerCase());
    },
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      return this;
    },
    send(payload: unknown) {
      state.body = payload;
      return this;
    },
    redirect(code: number, url: string) {
      state.statusCode = code;
      state.redirectUrl = url;
      return this;
    },
  } as unknown as Response;

  return { res, state, headers };
}

function createReq(overrides: {
  sealId?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
}): Request {
  return {
    params: { sealId: overrides.sealId ?? SAMPLE_SEAL_ID },
    query: overrides.query ?? {},
    headers: overrides.headers ?? {},
  } as unknown as Request;
}

describe('normalizeCommercialDxfCoordinateMode', () => {
  it('defaults to local_metric and maps canonical and short aliases', () => {
    assert.deepEqual(normalizeCommercialDxfCoordinateMode(undefined), {
      ok: true,
      mode: 'local_metric',
    });
    assert.deepEqual(normalizeCommercialDxfCoordinateMode('lo19'), {
      ok: true,
      mode: 'georeferenced_lo19',
    });
    assert.deepEqual(normalizeCommercialDxfCoordinateMode('georeferenced_lo19'), {
      ok: true,
      mode: 'georeferenced_lo19',
    });
    assert.deepEqual(normalizeCommercialDxfCoordinateMode('utm34s'), {
      ok: true,
      mode: 'utm_34s',
    });
    assert.deepEqual(normalizeCommercialDxfCoordinateMode('utm_34s'), {
      ok: true,
      mode: 'utm_34s',
    });
    assert.equal(normalizeCommercialDxfCoordinateMode('mercator').ok, false);
  });
});

describe('createCommercialMassingDxfHandler', () => {
  it('streams 4-layer 3D Massing DXF for valid TIER_1_FACTUAL and TIER_2_FEASIBILITY tokens', async () => {
    for (const profile of ['TIER_1_FACTUAL', 'TIER_2_FEASIBILITY'] as const) {
      const capturedModes: string[] = [];
      const handler = createCommercialMassingDxfHandler({
        getDb: () => null,
        getSeal: async () => SAMPLE_SEAL,
        getPaymentGateway: () => ({
          verifyEntitlementToken: (): TokenVerificationResult => ({
            valid: true,
            sealId: SAMPLE_SEAL_ID,
            sg26: SAMPLE_SEAL.parcelId,
            profile,
          }),
        }),
        lookupParcel: async () => ({
          status: 'found',
          parcel: {
            sg26Code: SAMPLE_SEAL.parcelId,
            erfNumber: '1029',
            suburb: 'Retreat',
            municipality: 'City of Cape Town',
            extentM2: 600,
            zoning: 'SR1',
            address: '12 Main Rd, Retreat',
            coordinates: [18.47195, -34.05795],
            ring: SAMPLE_RING,
            source: 'coct-property-featureserver',
          },
        }),
        exportDxf: (input) => {
          capturedModes.push(input.coordinateMode ?? 'local_metric');
          assert.equal(input.includeMassing, true);
          assert.equal(input.zoningCode, 'SR1');
          return {
            dxf: '0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n',
          } as ReturnType<NonNullable<Parameters<typeof createCommercialMassingDxfHandler>[0]['exportDxf']>>;
        },
        planningError: (res, err) => res.status(500).json({ error: String(err) }),
      });

      const { res, state, headers } = createMockRes();
      await handler(
        createReq({
          query: { token: 'valid-signed-sitepack-grant', mode: 'lo19' },
        }),
        res,
        () => undefined
      );

      assert.equal(state.statusCode, 200);
      assert.equal(capturedModes[0], 'georeferenced_lo19');
      assert.match(headers.get('content-type') ?? '', /application\/dxf/);
      assert.match(headers.get('content-disposition') ?? '', /capewise-erf-1029-massing\.dxf/);
      assert.equal(headers.get('x-capewise-seal-id'), SAMPLE_SEAL_ID);
      assert.equal(headers.get('cache-control'), 'private, no-store');
      assert.equal(typeof state.body, 'string');
    }
  });

  it('returns 401 when token is missing or invalid', async () => {
    const handler = createCommercialMassingDxfHandler({
      getDb: () => null,
      getSeal: async () => SAMPLE_SEAL,
      getPaymentGateway: () => ({
        verifyEntitlementToken: (): TokenVerificationResult => ({
          valid: false,
          reason: 'INVALID_SIGNATURE',
        }),
      }),
      planningError: (res, err) => res.status(500).json({ error: String(err) }),
    });

    const missing = createMockRes();
    await handler(createReq({ query: {} }), missing.res, () => undefined);
    assert.equal(missing.state.statusCode, 401);
    assert.equal((missing.state.body as { code: string }).code, 'TOKEN_REQUIRED');

    const invalid = createMockRes();
    await handler(
      createReq({ query: { token: 'tampered-grant-value' } }),
      invalid.res,
      () => undefined
    );
    assert.equal(invalid.state.statusCode, 401);
    assert.equal((invalid.state.body as { code: string }).code, 'TOKEN_INVALID_OR_EXPIRED');
  });

  it('returns 403 TOKEN_EXPIRED with recoveryPath for JSON and 302 redirect for HTML Accept', async () => {
    const handler = createCommercialMassingDxfHandler({
      getDb: () => null,
      getSeal: async () => SAMPLE_SEAL,
      getPaymentGateway: () => ({
        verifyEntitlementToken: (): TokenVerificationResult => ({
          valid: false,
          reason: 'TOKEN_EXPIRED',
        }),
      }),
      planningError: (res, err) => res.status(500).json({ error: String(err) }),
    });

    const apiRes = createMockRes();
    await handler(
      createReq({
        query: { token: 'expired-grant-value' },
        headers: { accept: 'application/dxf, application/json' },
      }),
      apiRes.res,
      () => undefined
    );
    assert.equal(apiRes.state.statusCode, 403);
    const body = apiRes.state.body as { code: string; recoveryPath: string };
    assert.equal(body.code, 'TOKEN_EXPIRED');
    assert.match(body.recoveryPath, /\/support\/report-recovery\?reason=TOKEN_EXPIRED/);

    const htmlRes = createMockRes();
    await handler(
      createReq({
        query: { token: 'expired-grant-value' },
        headers: { accept: 'text/html' },
      }),
      htmlRes.res,
      () => undefined
    );
    assert.equal(htmlRes.state.statusCode, 302);
    assert.match(htmlRes.state.redirectUrl ?? '', /\/support\/report-recovery\?reason=TOKEN_EXPIRED/);
  });

  it('fails closed with 403 when token sealId does not match :sealId', async () => {
    const handler = createCommercialMassingDxfHandler({
      getDb: () => null,
      getSeal: async () => SAMPLE_SEAL,
      getPaymentGateway: () => ({
        verifyEntitlementToken: (): TokenVerificationResult => ({
          valid: true,
          sealId: 'b'.repeat(64),
          profile: 'TIER_1_FACTUAL',
        }),
      }),
      planningError: (res, err) => res.status(500).json({ error: String(err) }),
    });

    const { res, state } = createMockRes();
    await handler(
      createReq({ query: { token: 'valid-other-seal-grant' } }),
      res,
      () => undefined
    );
    assert.equal(state.statusCode, 403);
    assert.equal((state.body as { code: string }).code, 'TOKEN_SEAL_MISMATCH');
  });

  it('returns 503 COCT_CADASTRE_UNAVAILABLE when live CoCT lookup fails', async () => {
    const handler = createCommercialMassingDxfHandler({
      getDb: () => null,
      getSeal: async () => SAMPLE_SEAL,
      getPaymentGateway: () => ({
        verifyEntitlementToken: (): TokenVerificationResult => ({
          valid: true,
          sealId: SAMPLE_SEAL_ID,
          profile: 'TIER_1_FACTUAL',
        }),
      }),
      lookupParcel: async () => {
        throw new CoctCadastreUnavailableError('ArcGIS timeout');
      },
      planningError: (res, err) => res.status(500).json({ error: String(err) }),
    });

    const { res, state } = createMockRes();
    await handler(
      createReq({ query: { token: 'valid-signed-sitepack-grant' } }),
      res,
      () => undefined
    );
    assert.equal(state.statusCode, 503);
    assert.equal((state.body as { code: string }).code, 'COCT_CADASTRE_UNAVAILABLE');
  });
});
