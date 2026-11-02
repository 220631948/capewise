/**
 * ============================================================
 * FILE: scripts/pbi015.sectional_title_schema.test.ts
 * PURPOSE:
 *   Comprehensive TDD unit, domain, repository, and route contract
 *   test suite for PBI-015 (FEAT-PROP-001 — Sectional Title Schemes
 *   Ingestion & Unit Disambiguation).
 *
 * VERIFICATION COVERAGE:
 *   1. DDL Schema & Drizzle ORM models (isolated sectional_title schema)
 *   2. POPIA zero-PII scrubbing recursive gate
 *   3. Ingestion pipeline & Sectional Titles Act 95/1986 §32 PQ invariant
 *   4. SectionalTitleStore repository & SG21/PRCL_KEY cadastral linkage
 *   5. SectionalTitleService domain logic & coctFY2025() rates delegation
 *   6. Express route mounting, rate limiting, requireAuth(), and entitlement gating
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  sectionalTitleSchema,
  schemes,
  sections,
  exclusiveUseAreas,
  schemesRelations,
  sectionsRelations,
  exclusiveUseAreasRelations,
} from '../src/db/schema_sectional_title.ts';
import {
  scrubSectionalTitleFeed,
  type SectionalTitleIngestPayload,
} from '../src/types/sectionalTitle.ts';
import {
  SectionalTitleStore,
  sectionalTitleStore,
  SEA_POINT_DEMO_ERF,
} from '../src/services/property/SectionalTitleStore.ts';
import {
  SectionalTitleService,
  sectionalTitleService,
  STSMA_EUA_DISCLAIMER,
} from '../src/services/property/SectionalTitleService.ts';
import {
  SectionalTitleIngestService,
  sectionalTitleIngestService,
} from '../src/services/property/SectionalTitleIngestService.ts';
import { SpatialComputationService } from '../src/services/SpatialComputationService.ts';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..');

describe('PBI-015: Sectional Title Isolated Schema & DDL Verification', () => {
  it('1. SQL migration file exists and creates isolated sectional_title schema', () => {
    const migrationPath = join(REPO_ROOT, 'src/db/migrations/sectional_title_schema.sql');
    assert.ok(existsSync(migrationPath), 'Migration SQL file must exist');

    const sql = readFileSync(migrationPath, 'utf8');
    assert.ok(
      sql.includes('CREATE SCHEMA IF NOT EXISTS sectional_title;'),
      'Must create schema sectional_title'
    );
    assert.ok(
      sql.includes('CREATE TABLE IF NOT EXISTS sectional_title.schemes'),
      'Must create schemes table'
    );
    assert.ok(
      sql.includes('CREATE TABLE IF NOT EXISTS sectional_title.sections'),
      'Must create sections table'
    );
    assert.ok(
      sql.includes('CREATE TABLE IF NOT EXISTS sectional_title.exclusive_use_areas'),
      'Must create exclusive_use_areas table'
    );
  });

  it('2. DDL enforces Sectional Titles Act 95 of 1986 §32 PQ summing trigger', () => {
    const migrationPath = join(REPO_ROOT, 'src/db/migrations/sectional_title_schema.sql');
    const sql = readFileSync(migrationPath, 'utf8');

    assert.ok(
      sql.includes('fn_validate_scheme_pq_sum()'),
      'Must declare validation trigger function'
    );
    assert.ok(
      sql.includes('CREATE CONSTRAINT TRIGGER trg_validate_scheme_pq'),
      'Must declare deferrable constraint trigger'
    );
    assert.ok(
      sql.includes('DEFERRABLE INITIALLY DEFERRED'),
      'Trigger must be initially deferred for batch inserts'
    );
    assert.ok(
      sql.includes('STATUTORY_PQ_SUM_VIOLATION'),
      'Trigger must raise statutory exception on violation'
    );
  });

  it('3. Drizzle ORM schema models are declared with proper types and relations', () => {
    assert.ok(sectionalTitleSchema, 'sectionalTitleSchema must be exported');
    assert.equal(sectionalTitleSchema.schemaName, 'sectional_title');

    assert.ok(schemes, 'schemes table must be exported');
    assert.ok(sections, 'sections table must be exported');
    assert.ok(exclusiveUseAreas, 'exclusiveUseAreas table must be exported');

    // Verify key columns
    assert.ok(schemes.schemeNumber, 'schemes.schemeNumber must exist');
    assert.ok(schemes.parentErfId, 'schemes.parentErfId must exist');
    assert.ok(sections.participationQuota, 'sections.participationQuota must exist');
    assert.ok(sections.doorNumber, 'sections.doorNumber must exist');
    assert.ok(exclusiveUseAreas.euaType, 'exclusiveUseAreas.euaType must exist');

    // Verify relations
    assert.ok(schemesRelations, 'schemesRelations must exist');
    assert.ok(sectionsRelations, 'sectionsRelations must exist');
    assert.ok(exclusiveUseAreasRelations, 'exclusiveUseAreasRelations must exist');
  });

  it('4. Zero-PII POPIA scrubbing strictly strips personal information from feed payloads', () => {
    const dirtyFeed = {
      schemeNumber: 'SS 124/2018',
      name: 'THE VERGE',
      parentErfId: 'WCPTC016000000000930000111',
      totalSections: 42,
      ownerName: 'Jan de Villiers',
      idNumber: '8001015009087',
      cellPhone: '+27821234567',
      sections: [
        {
          sectionNumber: 1,
          doorNumber: 'Unit 101',
          floorAreaM2: 75.5,
          participationQuota: 0.0238,
          buyerName: 'Private Investor Trust',
          bondholder: 'Standard Bank',
          bondAmount: 2500000,
          conveyancer: 'Smith & Jones Attorneys',
          contactNumber: '0215551234',
          email: 'investor@example.com',
          exclusiveUseAreas: [
            {
              euaType: 'parking',
              euaIdentifier: 'P1',
              floorAreaM2: 14.0,
            },
          ],
        },
      ],
    };

    const clean = scrubSectionalTitleFeed(dirtyFeed);

    assert.equal(clean.schemeNumber, 'SS 124/2018');
    assert.equal(clean.name, 'THE VERGE');
    assert.equal((clean as any).ownerName, undefined);
    assert.equal((clean as any).idNumber, undefined);
    assert.equal((clean as any).cellPhone, undefined);

    const cleanSection = clean.sections[0];
    assert.equal(cleanSection.sectionNumber, 1);
    assert.equal(cleanSection.doorNumber, 'Unit 101');
    assert.equal((cleanSection as any).buyerName, undefined);
    assert.equal((cleanSection as any).bondholder, undefined);
    assert.equal((cleanSection as any).bondAmount, undefined);
    assert.equal((cleanSection as any).email, undefined);
    assert.equal((cleanSection as any).contactNumber, undefined);
    assert.equal((cleanSection as any).conveyancer, undefined);
    assert.equal(cleanSection.exclusiveUseAreas[0].euaIdentifier, 'P1');
  });
});

describe('PBI-015: SectionalTitleIngestService & Statutory Invariant Verification', () => {
  let store: SectionalTitleStore;
  let ingestService: SectionalTitleIngestService;

  beforeEach(() => {
    store = new SectionalTitleStore();
    ingestService = new SectionalTitleIngestService(store);
  });

  it('5. Ingesting balanced scheme (sum PQ = 1.0000) succeeds and records BALANCED status', async () => {
    const payload: SectionalTitleIngestPayload = {
      schemeNumber: 'SS 99/2021',
      parentErfId: 'WCPTC016000000000999000000',
      tenantId: 'tenant-test-1',
      idempotencyKey: 'sti-test-balanced-1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
      dataPayload: {
        scheme: {
          schemeNumber: 'SS 99/2021',
          name: 'OCEAN CREST',
          parentErfId: 'WCPTC016000000000999000000',
          totalSections: 2,
          totalFloorAreaSqm: 200,
          registrationDate: '2021-03-15',
          status: 'REGISTERED',
        },
        sections: [
          {
            sectionNumber: 1,
            doorNumber: 'Flat 1',
            floorAreaM2: 100,
            participationQuota: 0.5000,
            useType: 'residential',
          },
          {
            sectionNumber: 2,
            doorNumber: 'Flat 2',
            floorAreaM2: 100,
            participationQuota: 0.5000,
            useType: 'residential',
          },
        ],
      },
    };

    const res = await ingestService.ingestScheme(payload);
    assert.equal(res.success, true);
    assert.equal(res.pqSum, 1.0000);
    assert.equal(res.pqIntegrityStatus, 'BALANCED');
    assert.equal(res.sectionsCount, 2);

    const savedScheme = store.getSchemeByNumber('SS 99/2021');
    assert.ok(savedScheme);
    assert.equal(savedScheme.name, 'OCEAN CREST');
  });

  it('6. Ingesting scheme with Deeds Office fractional discrepancy (0.9999) succeeds with warning', async () => {
    const payload: SectionalTitleIngestPayload = {
      schemeNumber: 'SS 101/2022',
      parentErfId: 'WCPTC016000000000101000000',
      tenantId: 'tenant-test-1',
      idempotencyKey: 'sti-test-rounding-1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
      dataPayload: {
        scheme: {
          schemeNumber: 'SS 101/2022',
          name: 'TABLE VIEW SUITES',
          parentErfId: 'WCPTC016000000000101000000',
          totalSections: 3,
          totalFloorAreaSqm: 300,
          registrationDate: '2022-07-20',
          status: 'REGISTERED',
        },
        sections: [
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.3333, useType: 'residential' },
          { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.3333, useType: 'residential' },
          { sectionNumber: 3, floorAreaM2: 100, participationQuota: 0.3333, useType: 'residential' },
        ],
      },
    };

    const res = await ingestService.ingestScheme(payload);
    assert.equal(res.success, true);
    assert.equal(res.pqSum, 0.9999);
    assert.equal(res.pqIntegrityStatus, 'PQ_ROUNDING_DISCREPANCY');
    assert.ok(res.warnings && res.warnings.length > 0);
  });

  it('7. Ingesting scheme with out-of-tolerance PQ sum (0.8000) throws statutory violation', async () => {
    const payload: SectionalTitleIngestPayload = {
      schemeNumber: 'SS 102/2022',
      parentErfId: 'WCPTC016000000000102000000',
      tenantId: 'tenant-test-1',
      idempotencyKey: 'sti-test-violation-1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
      dataPayload: {
        scheme: {
          schemeNumber: 'SS 102/2022',
          name: 'BROKEN SCHEME',
          parentErfId: 'WCPTC016000000000102000000',
          totalSections: 2,
          totalFloorAreaSqm: 200,
          registrationDate: '2022-08-01',
          status: 'REGISTERED',
        },
        sections: [
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.4000, useType: 'residential' },
          { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.4000, useType: 'residential' },
        ],
      },
    };

    await assert.rejects(
      async () => {
        await ingestService.ingestScheme(payload);
      },
      (err: any) => {
        assert.equal(err.code, 'PQ_SUM_INTEGRITY_VIOLATION');
        assert.equal(err.pqSum, 0.8000);
        return true;
      }
    );
  });

  it('8. Schemes marked as DRAFT bypass PQ enforcement for batch staging', async () => {
    const payload: SectionalTitleIngestPayload = {
      schemeNumber: 'SS 103/2023',
      parentErfId: 'WCPTC016000000000103000000',
      tenantId: 'tenant-test-1',
      idempotencyKey: 'sti-test-draft-1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
      dataPayload: {
        scheme: {
          schemeNumber: 'SS 103/2023',
          name: 'DRAFT DEVELOPMENT',
          parentErfId: 'WCPTC016000000000103000000',
          totalSections: 4,
          totalFloorAreaSqm: 400,
          registrationDate: '2023-01-01',
          status: 'DRAFT',
        },
        sections: [
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.2500, useType: 'residential' },
        ],
      },
    };

    const res = await ingestService.ingestScheme(payload);
    assert.equal(res.success, true);
    assert.equal(res.sectionsCount, 1);
  });

  it('9. Ingestion with idempotencyKey is strictly idempotent across repeated invocations', async () => {
    const payload: SectionalTitleIngestPayload = {
      schemeNumber: 'SS 104/2023',
      parentErfId: 'WCPTC016000000000104000000',
      tenantId: 'tenant-test-1',
      idempotencyKey: 'sti-idempotent-batch-99',
      provenance: 'DEMO_FIXTURE_CADASTRE',
      dataPayload: {
        scheme: {
          schemeNumber: 'SS 104/2023',
          name: 'IDEMPOTENT CREST',
          parentErfId: 'WCPTC016000000000104000000',
          totalSections: 2,
          totalFloorAreaSqm: 200,
          registrationDate: '2023-05-10',
          status: 'REGISTERED',
        },
        sections: [
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.5000, useType: 'residential' },
          { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.5000, useType: 'residential' },
        ],
      },
    };

    const res1 = await ingestService.ingestScheme(payload);
    const res2 = await ingestService.ingestScheme(payload);

    assert.equal(res1.schemeId, res2.schemeId);
    assert.equal(res1.schemeNumber, res2.schemeNumber);

    const sections = store.getSectionsBySchemeId(res1.schemeId);
    assert.equal(sections.length, 2, 'Must not duplicate section records');
  });
});

describe('PBI-015: SectionalTitleStore & Cadastral Linkage Verification', () => {
  beforeEach(() => {
    sectionalTitleStore.reset();
  });

  it('10. Pre-seeded Sea Point fixture resolves by parent cadastre erf ID and SG21 key', () => {
    const scheme1 = sectionalTitleStore.getSchemeByParentErf(SEA_POINT_DEMO_ERF);
    assert.ok(scheme1, 'Must resolve by SEA_POINT_DEMO_ERF');
    assert.equal(scheme1.name, 'THE VERGE');
    assert.equal(scheme1.schemeNumber, 'SS 124/2018');

    const scheme2 = sectionalTitleStore.getSchemeByParentErf('C01600010000123400000');
    assert.ok(scheme2, 'Must resolve by alternate SG21 key');
    assert.equal(scheme2.id, scheme1.id);
  });

  it('11. Resolves scheme by scheme number and ID', () => {
    const schemeByNum = sectionalTitleStore.getSchemeByNumber('SS 124/2018');
    assert.ok(schemeByNum);
    assert.equal(schemeByNum.name, 'THE VERGE');

    const schemeById = sectionalTitleStore.getSchemeById(schemeByNum.id);
    assert.ok(schemeById);
    assert.equal(schemeById.schemeNumber, 'SS 124/2018');
  });

  it('12. Retrieves 42 sections sorted by sectionNumber with associated EUAs', () => {
    const scheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018');
    assert.ok(scheme);

    const units = sectionalTitleStore.getSectionsBySchemeId(scheme.id);
    assert.equal(units.length, 42);
    assert.equal(units[0].sectionNumber, 1);
    assert.equal(units[41].sectionNumber, 42);

    // Section 1 should have parking P1
    const unit1 = units[0];
    assert.ok(unit1.exclusiveUseAreas.length > 0);
    assert.equal(unit1.exclusiveUseAreas[0].euaType, 'parking');
    assert.equal(unit1.exclusiveUseAreas[0].euaIdentifier, 'P1');
  });

  it('13. deleteScheme() removes scheme and associated sections', () => {
    const scheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018');
    assert.ok(scheme);

    const deleted = sectionalTitleStore.deleteScheme(scheme.id);
    assert.equal(deleted, true);

    assert.equal(sectionalTitleStore.getSchemeById(scheme.id), null);
    assert.equal(sectionalTitleStore.getSchemeByNumber('SS 124/2018'), null);
    assert.equal(sectionalTitleStore.getSectionsBySchemeId(scheme.id).length, 0);
  });
});

describe('PBI-015: SectionalTitleService & Canonical Rates Computation', () => {
  beforeEach(() => {
    sectionalTitleStore.reset();
  });

  it('14. getSchemeByParentErf() resolves summary status and handles missing erf safely', () => {
    const resTrue = sectionalTitleService.getSchemeByParentErf(SEA_POINT_DEMO_ERF);
    assert.equal(resTrue.hasSectionalScheme, true);
    assert.ok(resTrue.scheme);
    assert.equal(resTrue.scheme.name, 'THE VERGE');

    const resFalse = sectionalTitleService.getSchemeByParentErf('NONEXISTENT_ERF_9999');
    assert.equal(resFalse.hasSectionalScheme, false);
    assert.equal(resFalse.scheme, undefined);

    const resEmpty = sectionalTitleService.getSchemeByParentErf('');
    assert.equal(resEmpty.hasSectionalScheme, false);
  });

  it('15. getUnitsByScheme() calculates balanced PQ sum and provides STSMA disclaimer', () => {
    const scheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018');
    assert.ok(scheme);

    const res = sectionalTitleService.getUnitsByScheme(scheme.id);
    assert.ok(res);
    assert.equal(res.totalUnitsCount, 42);
    assert.equal(res.pqSum, 1.0000);
    assert.equal(res.pqIntegrityStatus, 'BALANCED');
    assert.equal(res.euaDisclaimer, STSMA_EUA_DISCLAIMER);
  });

  it('16. Unit rates calculation strictly delegates to canonical SpatialComputationService.coctFY2025()', () => {
    const scheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018');
    assert.ok(scheme);

    // Call service with parent valuation R100,000,000
    const res = sectionalTitleService.getUnitsByScheme(scheme.id, {
      parentValuationZar: 100_000_000,
      zoning: 'Single Residential 1',
    });
    assert.ok(res);

    const unit1 = res.units[0];
    assert.ok(unit1.derivedValuationZar);
    assert.equal(unit1.ratesProvenance, 'PROVENANCE_MUNICIPAL_ROLL'); // pre-seeded unit has municipalValuationZar

    // Verify rate matches canonical coctFY2025 exactly
    const expectedCanonical = SpatialComputationService.coctFY2025(
      unit1.derivedValuationZar,
      'Single Residential 1'
    );
    assert.equal(unit1.monthlyRatesZar, expectedCanonical.monthlyPropertyRatesZar);
    assert.ok(unit1.ratesEstimate);
    assert.equal(unit1.ratesEstimate.monthlyRatesZar, expectedCanonical.monthlyPropertyRatesZar);
    assert.equal(unit1.ratesEstimate.statutoryExemptionZar, expectedCanonical.exemptValueZar);
    assert.equal(unit1.ratesEstimate.advisory, 'AI-generated insight (Advisory only)');
  });

  it('17. Standalone calculateUnitRates() produces identical results to coctFY2025()', () => {
    const parentValuation = 50_000_000;
    const pq = 0.0500; // R2,500,000 unit
    const expectedValuation = 2_500_000;

    const rates = sectionalTitleService.calculateUnitRates(parentValuation, pq, 'Single Residential 1');
    const expectedCanonical = SpatialComputationService.coctFY2025(expectedValuation, 'Single Residential 1');

    assert.equal(rates.valuationZar, expectedValuation);
    assert.equal(rates.monthlyRatesZar, expectedCanonical.monthlyPropertyRatesZar);
    assert.equal(rates.statutoryExemptionZar, expectedCanonical.exemptValueZar);
    assert.equal(rates.ratesProvenance, 'PROVENANCE_DERIVED_ESTIMATE');
  });
});

describe('PBI-015: Express Route Mounting & Security Contract Verification', () => {
  it('18. server.ts mounts all 5 Sectional Title endpoints with planningLimiter and requireAuth()', () => {
    const src = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

    const expectedRoutes = [
      "app.get('/api/parcels/:parcelId/sectional-scheme'",
      "app.get('/api/schemes/by-coordinate'",
      "app.get('/api/schemes/:schemeId'",
      "app.get('/api/schemes/:schemeId/units'",
      "app.post('/api/schemes/ingest'",
    ];

    for (const route of expectedRoutes) {
      const idx = src.indexOf(route);
      assert.notEqual(idx, -1, `Route ${route} must be mounted in server.ts`);

      const routeSlice = src.slice(idx, idx + 400);
      assert.ok(routeSlice.includes('planningLimiter'), `Route ${route} must compose planningLimiter`);
      assert.ok(
        routeSlice.includes("requireAuth({ structuredErrors: true })"),
        `Route ${route} must compose requireAuth({ structuredErrors: true })`
      );
    }
  });

  it('19. Null-Island coordinates [0, 0] are rejected with NULL_ISLAND_REJECTED in server.ts', () => {
    const src = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const coordRouteIdx = src.indexOf("app.get('/api/schemes/by-coordinate'");
    assert.notEqual(coordRouteIdx, -1);

    const block = src.slice(coordRouteIdx, coordRouteIdx + 1200);
    assert.ok(block.includes('NULL_ISLAND_REJECTED'), 'Must reject coordinates [0,0] with NULL_ISLAND_REJECTED');
    assert.ok(block.includes('OUT_OF_BOUNDS'), 'Must reject coordinates outside Western Cape with OUT_OF_BOUNDS');
  });

  it('20. Unit roster endpoint /api/schemes/:schemeId/units enforces entitlement gating', () => {
    const src = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const unitsRouteIdx = src.indexOf("app.get('/api/schemes/:schemeId/units'");
    assert.notEqual(unitsRouteIdx, -1);

    const block = src.slice(unitsRouteIdx, unitsRouteIdx + 2200);
    assert.ok(block.includes('ENTITLEMENT_REQUIRED'), 'Must return ENTITLEMENT_REQUIRED when unentitled');
    assert.ok(block.includes('402'), 'Must return HTTP 402 for unentitled users');
    assert.ok(block.includes('sectional_title_intelligence'), 'Must check sectional_title_intelligence entitlement');
  });
});
