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
import {
  resolveAuthoritativeSealParcel,
  buildAuthoritativeSealDossierPayload,
} from '../src/server/routes/permitwiseDossierSeal';
import { CoctCadastreUnavailableError } from '../src/server/commercial/coctErfLookupService';
import { coctFY2025 } from '../src/services/SpatialComputationService';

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

test('7. server.ts mounts the dossier compile route guest-accessible and rate-limited', () => {
  const src = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const compileIdx = src.indexOf("'/api/permitwise/parcels/:sg26/dossier/compile'");
  assert.notEqual(compileIdx, -1, 'dossier compile route must be mounted in server.ts');
  const compileBlock = src.slice(Math.max(0, compileIdx - 40), compileIdx + 240);
  assert.ok(compileBlock.includes('planningLimiter'), 'compile route must be protected by planningLimiter');
  assert.ok(
    !compileBlock.includes('requireAuth('),
    'compile route must remain guest-accessible for watermarked preview and PayFast checkout'
  );
  assert.ok(
    compileBlock.includes('createPermitwiseDossierCompileHandler'),
    'compile route must delegate to createPermitwiseDossierCompileHandler'
  );
});

test('8. server.ts gates the dossier seal route with dossierEntitlementMiddleware and resolves req.params.sg26 + dossierProfile', () => {
  const src = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const routeIdx = src.indexOf("app.post('/api/permitwise/parcels/:sg26/dossier'");
  assert.notEqual(routeIdx, -1, 'route must be mounted');
  const routeSig = src.slice(routeIdx, routeIdx + 260);
  const authIdx = routeSig.indexOf("requireAuth({ structuredErrors: true })");
  const entIdx = routeSig.indexOf('dossierEntitlementMiddleware');
  assert.ok(authIdx !== -1, 'requireAuth({ structuredErrors: true }) must be present');
  assert.ok(entIdx > authIdx, 'dossierEntitlementMiddleware must be mounted right after requireAuth');

  const mwIdx = src.indexOf('const dossierEntitlementMiddleware');
  assert.notEqual(mwIdx, -1);
  const mwBlock = src.slice(mwIdx, mwIdx + 1400);
  assert.ok(mwBlock.includes('req.params?.sg26'), 'dossierEntitlementMiddleware must support req.params.sg26');
  assert.ok(
    mwBlock.includes('req.body?.dossierPayload?.dossierProfile'),
    'dossierEntitlementMiddleware must support req.body.dossierPayload.dossierProfile'
  );
});

test('9. resolveAuthoritativeSealParcel overwrites forged client valuation/suburb/zoning/coordinates with authoritative store values', async () => {
  const forgedPayload = {
    ...basePayload,
    property: {
      ...basePayload.property,
      sg26Code: 'WCGP-1029',
      erfNumber: '9999',
      suburb: 'ForgedSuburbMarker',
    },
    zoning: { ...basePayload.zoning, code: 'GB7' },
    municipalRates: {
      ...basePayload.municipalRates,
      valuationZar: 10_000_000,
      promulgatedModel: { ...basePayload.municipalRates.promulgatedModel, monthlyRatesZar: 5093 },
    },
  };

  const resolved = await resolveAuthoritativeSealParcel(
    { sg26: 'WCGP-1029', declaredErfNumber: '9999', declaredSuburb: 'ForgedSuburbMarker' },
    {
      resolveLocalParcel: () => ({
        id: 'wcgp-1029',
        objectId: 1029,
        erfNumber: '1029',
        suburb: 'Cafda Village, Retreat',
        allotmentArea: 'Cafda Village, Retreat',
        municipality: 'City of Cape Town',
        address: '5 Retreat Road, Cafda Village, Cape Town',
        zoningCode: 'SR1',
        zoningDescription: 'Single Residential 1',
        zoningScheme: 'DMS 2015',
        valuationZar: 1_450_000,
        center: { lng: 18.472, lat: -34.058 },
        coordinates: [],
      }),
      lookupBySg26: async () => ({ status: 'not_found' }),
      lookupByErf: async () => ({ status: 'not_found' }),
    }
  );

  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  const authoritativePayload = buildAuthoritativeSealDossierPayload(forgedPayload as any, resolved.parcel);
  const mapped = mapDossierToSealPayload(authoritativePayload, resolved.parcel.coordinates, 'tenant-1');
  assert.equal(mapped.ok, true);
  if (!mapped.ok) return;
  assert.equal(mapped.canonical.erfNumber, '1029');
  assert.equal(mapped.canonical.allotmentArea, 'Cafda Village, Retreat');
  assert.equal(mapped.canonical.zoningCode, 'SR1');
  assert.equal(mapped.canonical.valuationZar, 1_450_000);
  assert.equal(mapped.canonical.monthlyRatesZar, coctFY2025(1_450_000, 'SR1').monthlyPropertyRatesZar);
  assert.deepEqual(mapped.canonical.coordinates, [18.472, -34.058]);
  assert.equal(JSON.stringify(mapped.canonical).includes('ForgedSuburbMarker'), false);
});

test('10. resolveAuthoritativeSealParcel seals unvalued authoritative live parcels with zero valuation and rates', async () => {
  const resolved = await resolveAuthoritativeSealParcel(
    { sg26: 'C016000000000000102900000', declaredErfNumber: '1029', declaredSuburb: 'Sea Point' },
    {
      resolveLocalParcel: () => undefined,
      lookupBySg26: async () => ({
        status: 'found',
        parcel: {
          sg26Code: 'C016000000000000102900000',
          erfNumber: '1029',
          suburb: 'Sea Point',
          municipality: 'City of Cape Town',
          extentM2: 650,
          zoning: 'GR4',
          address: '10 Main Road, Sea Point',
          coordinates: [18.388, -33.916],
          source: 'coct-property-featureserver',
        },
      }),
      lookupByErf: async () => ({ status: 'not_found' }),
    }
  );

  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  assert.equal(resolved.parcel.valuationZar, 0);
  assert.equal(resolved.parcel.monthlyRatesZar, 0);
  assert.equal(resolved.parcel.suburb, 'Sea Point');
  assert.equal(resolved.parcel.zoningCode, 'GR4');
  assert.deepEqual(resolved.parcel.coordinates, [18.388, -33.916]);
});

test('11. resolveAuthoritativeSealParcel fails closed with 404/422 on unverifiable or incomplete parcels and 503 on cadastre errors', async () => {
  const notFound = await resolveAuthoritativeSealParcel(
    { sg26: 'C016000000000000999900000' },
    {
      resolveLocalParcel: () => undefined,
      lookupBySg26: async () => ({ status: 'not_found' }),
      lookupByErf: async () => ({ status: 'not_found' }),
    }
  );
  assert.equal(notFound.ok, false);
  if (!notFound.ok) {
    assert.equal(notFound.status, 404);
    assert.equal(notFound.code, 'PARCEL_NOT_VERIFIED');
  }

  const nullIslandLive = await resolveAuthoritativeSealParcel(
    { sg26: 'C016000000000000102900000' },
    {
      resolveLocalParcel: () => undefined,
      lookupBySg26: async () => ({
        status: 'found',
        parcel: {
          sg26Code: 'C016000000000000102900000',
          erfNumber: '1029',
          suburb: 'Sea Point',
          municipality: 'City of Cape Town',
          extentM2: 650,
          zoning: 'GR4',
          address: '10 Main Road, Sea Point',
          coordinates: [0, 0],
          source: 'coct-property-featureserver',
        },
      }),
      lookupByErf: async () => ({ status: 'not_found' }),
    }
  );
  assert.equal(nullIslandLive.ok, false);
  if (!nullIslandLive.ok) {
    assert.equal(nullIslandLive.status, 422);
    assert.equal(nullIslandLive.code, 'PARCEL_ATTRIBUTES_INCOMPLETE');
  }

  const unavailable = await resolveAuthoritativeSealParcel(
    { sg26: 'C016000000000000102900000' },
    {
      resolveLocalParcel: () => undefined,
      lookupBySg26: async () => {
        throw new CoctCadastreUnavailableError('upstream timeout');
      },
      lookupByErf: async () => ({ status: 'not_found' }),
    }
  );
  assert.equal(unavailable.ok, false);
  if (!unavailable.ok) {
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.code, 'CADASTRE_VERIFICATION_UNAVAILABLE');
  }
});
