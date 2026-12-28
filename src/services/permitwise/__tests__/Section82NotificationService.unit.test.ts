/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/Section82NotificationService.unit.test.ts
 * PURPOSE:
 *   Unit test suite for MPBL Section 82 notification buffer computation,
 *   relationship classification, EPSG:4326 / Null Island guards, POPIA
 *   PII scrubbing, RFC4180 UTF-8 CSV & GeoJSON exports, notice letter &
 *   on-site notice board templates, Mode A commercial ODP gate, and
 *   A4/A3 Locality & Buffer Map PDF composition.
 *
 * RESPONSIBILITIES:
 *   - Verify deterministic affected-parcel sets across abutting, across-street,
 *     50m, and 100m buffer modes, excluding the subject parcel and deduplicating
 *     by canonical erf identifier
 *   - Verify Null Island [0, 0] and out-of-range coordinate fast-fail guards
 *   - Verify zero owner PII leaks across affected parcels, CSV, GeoJSON,
 *     notice letters, notice board specs, and LLM-safe summary payloads
 *   - Verify A4 and A3 Locality & Buffer Map PDF generation via
 *     composeCartographicMapPdf
 *   - Verify commercial CoCT ODP reuse gate and DEMO_FIXTURE_CADASTRE labels
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:all` / `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import {
  Section82NotificationService,
  type Section82SubjectParcel,
} from '@/services/permitwise/Section82NotificationService';
import {
  REZONING_STATUTORY_DISCLAIMER,
  SECTION_82_SACPLAN_BANNER,
} from '@/services/permitwise/statutoryDisclaimers';

/**
 * Helper to create a small closed rectangular GeoJSON Polygon in Cape Town
 * (EPSG:4326 [lng, lat]) offset by dxMeters east and dyMeters north from base.
 */
function makeRectParcel(
  baseLng: number,
  baseLat: number,
  dxMeters: number,
  dyMeters: number,
  widthMeters: number,
  heightMeters: number,
  props: Record<string, unknown>,
  id: string
): GeoJSON.Feature<GeoJSON.Polygon> {
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((baseLat * Math.PI) / 180);

  const minLng = baseLng + dxMeters / mPerDegLng;
  const maxLng = baseLng + (dxMeters + widthMeters) / mPerDegLng;
  const minLat = baseLat + dyMeters / mPerDegLat;
  const maxLat = baseLat + (dyMeters + heightMeters) / mPerDegLat;

  return {
    type: 'Feature',
    id,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat],
        ],
      ],
    },
    properties: props,
  };
}

// Cape Town Claremont anchor (strictly WGS84 [lng, lat], far from Null Island)
const BASE_LNG = 18.4654;
const BASE_LAT = -33.9806;

const SUBJECT_FEATURE = makeRectParcel(
  BASE_LNG,
  BASE_LAT,
  0,
  0,
  20,
  20,
  {
    SG26: 'C01600070000241500000',
    ERF_NO: '2415',
    SUBURB: 'Claremont',
    ADDRESS: '10 Main Road, Claremont',
    ZONING_CODE: 'SR1',
    provenance: 'DEMO_FIXTURE_CADASTRE',
  },
  'erf-2415'
);

const SUBJECT_PARCEL: Section82SubjectParcel = {
  id: 'erf-2415',
  sg26: 'C01600070000241500000',
  erfNumber: '2415',
  suburb: 'Claremont',
  streetAddress: '10 Main Road, Claremont',
  zoningCode: 'SR1',
  geometry: SUBJECT_FEATURE.geometry,
  provenance: 'DEMO_FIXTURE_CADASTRE',
};

// Candidate neighbours with deliberate PII fields to verify POPIA scrubbing
const CANDIDATE_FEATURES: GeoJSON.Feature[] = [
  // Subject parcel itself (must be excluded)
  SUBJECT_FEATURE,
  // Abutting neighbour on East boundary (touches at dx=20m)
  makeRectParcel(
    BASE_LNG,
    BASE_LAT,
    20,
    0,
    20,
    20,
    {
      SG26: 'C01600070000241600000',
      ERF_NO: '2416',
      SUBURB: 'Claremont',
      ADDRESS: '12 Main Road, Claremont',
      ZONING_CODE: 'SR1',
      owner: 'Jane Sensitive Owner',
      ownerName: 'Jane Sensitive Owner',
      ownerType: 'Natural Person',
      ownershipCategory: 'Private Individual',
      idNumber: '8001015009087',
      owner_email: 'jane.owner@example.co.za',
      titleDeedNumber: 'T12345/2020',
      provenance: 'DEMO_FIXTURE_CADASTRE',
    },
    'erf-2416'
  ),
  // Duplicate of Erf 2416 from another layer (must be deduplicated)
  makeRectParcel(
    BASE_LNG,
    BASE_LAT,
    20,
    0,
    20,
    20,
    {
      SG26: 'C01600070000241600000',
      ERF_NO: '2416',
      SUBURB: 'Claremont',
      ADDRESS: '12 Main Road, Claremont',
      ZONING_CODE: 'SR1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
    },
    'erf-2416-dup'
  ),
  // Across-street neighbour (18m south across a road reserve)
  makeRectParcel(
    BASE_LNG,
    BASE_LAT,
    0,
    -38,
    20,
    20,
    {
      SG26: 'C01600070000242000000',
      ERF_NO: '2420',
      SUBURB: 'Claremont',
      ADDRESS: '11 Main Road, Claremont',
      ZONING_CODE: 'GR2',
      owner: 'John Across Street',
      idNumber: '7505055001081',
      provenance: 'DEMO_FIXTURE_CADASTRE',
    },
    'erf-2420'
  ),
  // Within 50m radius (40m east of subject east edge => dx=60m)
  makeRectParcel(
    BASE_LNG,
    BASE_LAT,
    60,
    0,
    20,
    20,
    {
      SG26: 'C01600070000243000000',
      ERF_NO: '2430',
      SUBURB: 'Claremont',
      ADDRESS: '18 Main Road, Claremont',
      ZONING_CODE: 'MU1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
    },
    'erf-2430'
  ),
  // Within 100m radius (75m east of subject east edge => dx=95m)
  makeRectParcel(
    BASE_LNG,
    BASE_LAT,
    95,
    0,
    20,
    20,
    {
      SG26: 'C01600070000244000000',
      ERF_NO: '2440',
      SUBURB: 'Claremont',
      ADDRESS: '24 Main Road, Claremont',
      ZONING_CODE: 'GB1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
    },
    'erf-2440'
  ),
  // Outside 100m radius (160m east => must never appear)
  makeRectParcel(
    BASE_LNG,
    BASE_LAT,
    180,
    0,
    20,
    20,
    {
      SG26: 'C01600070000249900000',
      ERF_NO: '2499',
      SUBURB: 'Claremont',
      ADDRESS: '99 Far Road, Claremont',
      ZONING_CODE: 'SR1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
    },
    'erf-2499'
  ),
];

describe('Section82NotificationService — spatial buffer modes & classification', () => {
  it('computes deterministic affected-parcel sets for abutting, across_street, radius_50m, and radius_100m excluding subject and duplicates', () => {
    const abutting = Section82NotificationService.computeAffectedParties(SUBJECT_PARCEL, {
      mode: 'abutting',
      candidateFeatures: CANDIDATE_FEATURES,
    });
    assert.deepEqual(
      abutting.affectedParcels.map((p) => p.erfNumber),
      ['2416']
    );
    assert.equal(abutting.affectedParcels[0].relationship, 'abutting');
    assert.equal(abutting.affectedParcels[0].distanceMeters, 0);
    assert.equal(abutting.counts.total, 1);
    assert.equal(abutting.counts.abutting, 1);

    const across = Section82NotificationService.computeAffectedParties(SUBJECT_PARCEL, {
      mode: 'across_street',
      candidateFeatures: CANDIDATE_FEATURES,
    });
    assert.deepEqual(
      across.affectedParcels.map((p) => p.erfNumber),
      ['2416', '2420']
    );
    assert.equal(across.counts.abutting, 1);
    assert.equal(across.counts.acrossStreet, 1);

    const r50 = Section82NotificationService.computeAffectedParties(SUBJECT_PARCEL, {
      mode: 'radius_50m',
      candidateFeatures: CANDIDATE_FEATURES,
    });
    assert.deepEqual(
      r50.affectedParcels.map((p) => p.erfNumber),
      ['2416', '2420', '2430']
    );
    assert.equal(r50.counts.abutting, 1);
    assert.equal(r50.counts.acrossStreet, 1);
    assert.equal(r50.counts.withinRadius, 1);

    const r100 = Section82NotificationService.computeAffectedParties(SUBJECT_PARCEL, {
      mode: 'radius_100m',
      candidateFeatures: CANDIDATE_FEATURES,
    });
    assert.deepEqual(
      r100.affectedParcels.map((p) => p.erfNumber),
      ['2416', '2420', '2430', '2440']
    );
    assert.equal(r100.counts.total, 4);
    assert.equal(r100.counts.withinRadius, 2);
    // Subject erf 2415 and far erf 2499 must never appear
    assert.equal(
      r100.affectedParcels.some((p) => p.erfNumber === '2415' || p.erfNumber === '2499'),
      false
    );
  });

  it('supports centroid-only subject parcels when polygon geometry is absent', () => {
    const centroidSubject: Section82SubjectParcel = {
      erfNumber: '2415',
      suburb: 'Claremont',
      center: [BASE_LNG, BASE_LAT],
      zoningCode: 'SR1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
    };
    const res = Section82NotificationService.computeAffectedParties(centroidSubject, {
      mode: 'radius_100m',
      candidateFeatures: CANDIDATE_FEATURES,
    });
    assert.ok(res.affectedParcels.length >= 3);
    assert.equal(res.affectedParcels.some((p) => p.erfNumber === '2415'), false);
  });
});

describe('Section82NotificationService — EPSG:4326 & Null Island guardrails', () => {
  it('rejects Null Island [0, 0] fast with explicit EPSG:4326 validation error', () => {
    assert.throws(
      () =>
        Section82NotificationService.computeAffectedParties(
          {
            erfNumber: '1',
            suburb: 'Cape Town',
            center: [0, 0],
          },
          { mode: 'radius_50m', candidateFeatures: [] }
        ),
      /\[EPSG:4326\].*Null Island/i
    );
  });

  it('rejects out-of-range coordinates (swapped lat/lng or >180) fast', () => {
    assert.throws(
      () =>
        Section82NotificationService.computeAffectedParties(
          {
            erfNumber: '1',
            suburb: 'Cape Town',
            center: [210, -33.92],
          },
          { mode: 'radius_50m', candidateFeatures: [] }
        ),
      /\[EPSG:4326\]/
    );

    assert.throws(
      () =>
        Section82NotificationService.computeAffectedParties(
          {
            erfNumber: '1',
            suburb: 'Cape Town',
            center: [18.42, -95],
          },
          { mode: 'abutting', candidateFeatures: [] }
        ),
      /\[EPSG:4326\]/
    );
  });
});

describe('Section82NotificationService — POPIA compliance & exports', () => {
  it('exports RFC4180 UTF-8 BOM CSV and EPSG:4326 GeoJSON with zero owner PII', () => {
    const result = Section82NotificationService.computeAffectedParties(SUBJECT_PARCEL, {
      mode: 'radius_100m',
      candidateFeatures: CANDIDATE_FEATURES,
    });

    const csv = Section82NotificationService.buildCsv(result);
    assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
    assert.ok(csv.includes('Erf Number'));
    assert.ok(csv.includes('Street Address'));
    assert.ok(csv.includes('Suburb'));
    assert.ok(csv.includes('Zoning Code'));
    assert.ok(csv.includes('Relationship'));
    assert.ok(csv.includes('Distance (m)'));
    assert.ok(csv.includes('2416'));
    assert.ok(csv.includes('Abutting'));
    assert.ok(csv.includes('Across-Street'));
    assert.ok(csv.includes('Within Radius'));

    const geojson = Section82NotificationService.buildGeoJson(result);
    assert.equal(geojson.type, 'FeatureCollection');
    assert.equal(geojson.properties.crs, 'EPSG:4326');
    // Subject + Buffer + 4 affected erven = 6 features
    assert.equal(geojson.features.length, 6);

    const affectedFeature = geojson.features.find(
      (f) => (f.properties as Record<string, unknown>)?.erfNumber === '2416'
    );
    assert.ok(affectedFeature);
    const props = affectedFeature.properties as Record<string, unknown>;
    assert.ok((props.longitude as number) > 18 && (props.longitude as number) < 19);
    assert.ok((props.latitude as number) < -33 && (props.latitude as number) > -35);

    const llmPayload = JSON.stringify(Section82NotificationService.buildLlmSafeSummary(result));
    const letter = Section82NotificationService.generateNoticeLetter(result, {
      proposedZoning: 'GR2',
      caseReference: 'LUM-2026-001',
    });
    const board = Section82NotificationService.generateOnSiteNoticeBoardSpec(result, {
      proposedZoning: 'GR2',
      caseReference: 'LUM-2026-001',
    });

    // Assert zero PII values or keys appear in any output surface
    const allOutputs = [csv, JSON.stringify(geojson), llmPayload, letter, board.renderedSpecText].join('\n');
    const forbiddenPiiTokens = [
      'Jane Sensitive Owner',
      'John Across Street',
      '8001015009087',
      '7505055001081',
      'jane.owner@example.co.za',
      'T12345/2020',
      '"ownerName"',
      '"ownerType"',
      '"ownershipCategory"',
      '"idNumber"',
      '"owner_email"',
      '"titleDeedNumber"',
    ];
    for (const token of forbiddenPiiTokens) {
      assert.equal(allOutputs.includes(token), false, `PII token leaked: ${token}`);
    }

    // Notice letter & notice board statutory requirements
    assert.ok(letter.includes('30 calendar days'));
    assert.ok(letter.includes('[AFRIKAANS]'));
    assert.ok(letter.includes('[ISIXHOSA]'));
    assert.ok(letter.includes(SECTION_82_SACPLAN_BANNER));
    assert.ok(letter.includes(REZONING_STATUTORY_DISCLAIMER));

    assert.equal(board.dimensionsMm.width, 594);
    assert.equal(board.dimensionsMm.height, 841);
    assert.equal(board.commentPeriodDays, 30);
    assert.deepEqual(board.languages, ['English', 'Afrikaans', 'isiXhosa']);
    assert.ok(board.renderedSpecText.includes(SECTION_82_SACPLAN_BANNER));
    assert.ok(board.renderedSpecText.includes(REZONING_STATUTORY_DISCLAIMER));
  });

  it('gates commercial CoCT ODP features when COCT_COMMERCIAL_CLEARANCE_APPROVED is false', () => {
    const commercialFeature = makeRectParcel(
      BASE_LNG,
      BASE_LAT,
      20,
      0,
      20,
      20,
      {
        SG26: 'C01600070000999900000',
        ERF_NO: '9999',
        SUBURB: 'Claremont',
        commercialCoctOdp: true,
        provenance: 'COCT_ODP_COMMERCIAL',
      },
      'commercial-9999'
    );

    const gated = Section82NotificationService.computeAffectedParties(SUBJECT_PARCEL, {
      mode: 'abutting',
      candidateFeatures: [commercialFeature],
    });
    assert.equal(gated.commercialOdPReuseAllowed, false);
    assert.equal(gated.excludedCommercialFeaturesCount, 1);
    assert.equal(gated.affectedParcels.length, 0);
  });
});

describe('Section82NotificationService — Locality & Buffer Map PDF composition', () => {
  it('composes valid A4 and A3 Locality & Buffer Map PDFs via composeCartographicMapPdf', async () => {
    const result = Section82NotificationService.computeAffectedParties(SUBJECT_PARCEL, {
      mode: 'radius_50m',
      candidateFeatures: CANDIDATE_FEATURES,
    });

    const a4 = await Section82NotificationService.composeLocalityMapPdf(result, {
      paperSize: 'A4',
      orientation: 'landscape',
      caseReference: 'LUM-2026-082',
    });
    assert.ok(a4.bytes instanceof Uint8Array);
    assert.ok(a4.bytes.byteLength > 1000);
    assert.ok(a4.filename.endsWith('.pdf'));

    const a4Doc = await PDFDocument.load(a4.bytes);
    assert.equal(a4Doc.getPageCount(), 1);
    const a4Size = a4Doc.getPage(0).getSize();
    assert.ok(a4Size.width > a4Size.height, 'A4 landscape width should exceed height');

    const a3 = await Section82NotificationService.composeLocalityMapPdf(result, {
      paperSize: 'A3',
      orientation: 'landscape',
    });
    const a3Doc = await PDFDocument.load(a3.bytes);
    assert.equal(a3Doc.getPageCount(), 1);
    const a3Size = a3Doc.getPage(0).getSize();
    assert.ok(a3Size.width > a4Size.width, 'A3 landscape should be wider than A4 landscape');
  });
});
