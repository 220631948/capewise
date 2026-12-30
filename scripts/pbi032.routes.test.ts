/**
 * ============================================================
 * FILE: scripts/pbi032.routes.test.ts
 * PURPOSE:
 *   Behavioral + contract tests for the PBI-032 dossier seal-registration
 *   surface: the pure canonical mapping (dossierSealMapping) and the mounted
 *   route contract in server.ts (auth composition, fail-closed ledger).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapDossierToSealPayload } from '../src/services/permitwise/dossierSealMapping';

const basePayload = {
  dossierId: 'dossier-1',
  dossierProfile: 'TIER_2_FEASIBILITY',
  generatedAt: '2026-10-24T00:00:00.000Z',
  property: {
    erfNumber: '1029',
    sg26Code: 'SG26-A-000001029',
    suburb: 'Camps Bay',
    municipality: 'City of Cape Town',
    extentM2: 1200,
    registeredOwner: 'Jane Q. Public',
  },
  municipalRates: {
    valuationStatus: 'VALUED',
    valuationZar: 9_500_000,
    promulgatedModel: { monthlyRatesZar: 5127, rateFactor: 0.00648, annualRatesZar: 61524, description: 'FY2026 residential band' },
    interimUniformModel: { monthlyRatesZar: 5170, rateFactor: 0.00654, annualRatesZar: 62047, description: 'Interim uniform' },
    judicialNotice: 'SAPOA v City of Cape Town notice',
  },
  zoning: { code: 'res-2', schemeName: 'DMS 2015', category: 'Residential', primaryRights: [], consentUses: [], prohibitedUses: [] },
  legalAndProvenance: { cryptographicSealSha256: 'x', shortCode: 'CW-X', statutoryDisclaimer: 'd', dataLicenseAttribution: 'a', cadastralSource: 'c' },
};

const validCoords = [18.4241, -33.9249];

test('1. maps impersonal canonical fields and excludes owner identity', () => {
  const res = mapDossierToSealPayload(basePayload as any, validCoords, 'tenant-1');
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.canonical.erfNumber, '1029');
  assert.equal(res.canonical.allotmentArea, 'Camps Bay');
  assert.equal(res.canonical.valuationZar, 9_500_000);
  assert.equal(res.canonical.monthlyRatesZar, 5127);
  assert.equal(res.canonical.zoningCode, 'RES-2');
  assert.deepEqual(res.canonical.coordinates, validCoords);
  assert.equal(JSON.stringify(res.canonical).includes('Jane Q. Public'), false, 'POPIA: owner name must not enter the canonical seal');
});

test('2. unvalued parcel seals with zero numerics instead of failing', () => {
  const unvalued = { ...basePayload, municipalRates: { ...basePayload.municipalRates, valuationStatus: 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED', valuationZar: null, promulgatedModel: { ...basePayload.municipalRates.promulgatedModel, monthlyRatesZar: null } } };
  const res = mapDossierToSealPayload(unvalued as any, validCoords, 'tenant-1');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.canonical.valuationZar, 0);
    assert.equal(res.canonical.monthlyRatesZar, 0);
  }
});

test('3. rejects Null Island [0,0] with a structured code', () => {
  const res = mapDossierToSealPayload(basePayload as any, [0, 0], 'tenant-1');
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.code, 'NULL_ISLAND');
});

test('4. rejects out-of-range and malformed coordinates', () => {
  for (const bad of [[200, -33], [18, -95], 'nope', [18], null]) {
    const res = mapDossierToSealPayload(basePayload as any, bad as any, 'tenant-1');
    assert.equal(res.ok, false, `expected rejection for ${JSON.stringify(bad)}`);
    if (!res.ok) assert.equal(res.code, 'INVALID_COORDINATES');
  }
});

test('5. rejects structurally incomplete dossiers', () => {
  const noZoning = { ...basePayload } as any;
  delete noZoning.zoning;
  const res = mapDossierToSealPayload(noZoning, validCoords, 'tenant-1');
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.code, 'INVALID_DOSSIER');
});

test('6. server.ts mounts the dossier route authenticated, limiter-gated, and fail-closed', () => {
  const src = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const routeIdx = src.indexOf("app.post('/api/permitwise/parcels/:sg26/dossier'");
  assert.notEqual(routeIdx, -1, 'route must be mounted');
  const routeBlock = src.slice(routeIdx, routeIdx + 2600);
  assert.ok(routeBlock.includes('planningLimiter'), 'rate limiter composition required');
  assert.ok(routeBlock.includes("requireAuth({ structuredErrors: true })"), 'authentication composition required');
  assert.ok(routeBlock.includes('SEAL_STORE_UNAVAILABLE'), '503 fail-closed when the seal ledger is unreachable');
  assert.ok(routeBlock.includes('SG26_MISMATCH'), 'payload/route parcel cross-check required');
});

test('7. server.ts mounts the dossier compile route authenticated and rate-limited', () => {
  const src = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const compileIdx = src.indexOf("'/api/permitwise/parcels/:sg26/dossier/compile'");
  assert.notEqual(compileIdx, -1, 'dossier compile route must be mounted in server.ts');
  const compileBlock = src.slice(Math.max(0, compileIdx - 40), compileIdx + 240);
  assert.ok(compileBlock.includes('planningLimiter'), 'compile route must be protected by planningLimiter');
  assert.ok(
    compileBlock.includes('requireAuth({ structuredErrors: true })'),
    'compile route must require bearer authentication with structured errors'
  );
  assert.ok(
    compileBlock.includes('createPermitwiseDossierCompileHandler'),
    'compile route must delegate to createPermitwiseDossierCompileHandler'
  );
});
