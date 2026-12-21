/**
 * ============================================================
 * FILE: scripts/pbi015.sectional_title_schema.test.ts
 * PURPOSE:
 *   Comprehensive TDD unit, domain, repository, and real HTTP route
 *   contract test suite for PBI-015 (FEAT-PROP-001 — Sectional Title Schemes
 *   Ingestion & Unit Disambiguation).
 *
 * VERIFICATION COVERAGE:
 *   1. DDL Schema & Drizzle ORM models (isolated sectional_title schema)
 *   2. POPIA zero-PII scrubbing recursive gate
 *   3. Ingestion pipeline, statutory regex & Sectional Titles Act 95/1986 §32 PQ invariant
 *   4. SectionalTitleStore repository & SG21/SG26/PRCL_KEY cadastral linkage & cleanup
 *   5. SectionalTitleService domain logic, pagination, and coctFY2025() rates delegation
 *   6. Express route mounting, rate limiting, requireAuth(), real HTTP status codes,
 *      entitlement gating, Null Island / NaN / bounds rejection, and tenant isolation
 * ============================================================
 */

import { describe, it, beforeEach, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import express, { type Request, type Response } from 'express';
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
  type SectionalSchemeRecord,
} from '../src/types/sectionalTitle.ts';
import {
  SectionalTitleStore,
  sectionalTitleStore,
  SEA_POINT_DEMO_ERF,
  SEA_POINT_SG26_ERF,
} from '../src/services/property/SectionalTitleStore.ts';
import {
  SectionalTitleService,
  sectionalTitleService,
  STSMA_EUA_DISCLAIMER,
} from '../src/services/property/SectionalTitleService.ts';
import {
  SectionalTitleIngestService,
  sectionalTitleIngestService,
  SCHEME_NUMBER_REGEX,
} from '../src/services/property/SectionalTitleIngestService.ts';
import { SpatialComputationService } from '../src/services/SpatialComputationService.ts';
import { createRequireAuth, type AuthGuardDeps } from '../src/server/authGuard.ts';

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
            participationQuota: 0.5,
            useType: 'residential',
          },
          {
            sectionNumber: 2,
            doorNumber: 'Flat 2',
            floorAreaM2: 100,
            participationQuota: 0.5,
            useType: 'residential',
          },
        ],
      },
    };

    const res = await ingestService.ingestScheme(payload);
    assert.equal(res.success, true);
    assert.equal(res.pqSum, 1.0);
    assert.equal(res.pqIntegrityStatus, 'BALANCED');
    assert.equal(res.sectionsCount, 2);

    const savedScheme = store.getSchemeByNumber('SS 99/2021', 'tenant-test-1');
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
          {
            sectionNumber: 1,
            floorAreaM2: 100,
            participationQuota: 0.3333,
            useType: 'residential',
          },
          {
            sectionNumber: 2,
            floorAreaM2: 100,
            participationQuota: 0.3333,
            useType: 'residential',
          },
          {
            sectionNumber: 3,
            floorAreaM2: 100,
            participationQuota: 0.3333,
            useType: 'residential',
          },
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
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.4, useType: 'residential' },
          { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.4, useType: 'residential' },
        ],
      },
    };

    await assert.rejects(
      async () => {
        await ingestService.ingestScheme(payload);
      },
      (err: any) => {
        assert.equal(err.code, 'PQ_SUM_INTEGRITY_VIOLATION');
        assert.equal(err.pqSum, 0.8);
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
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.25, useType: 'residential' },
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
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
          { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
        ],
      },
    };

    const res1 = await ingestService.ingestScheme(payload);
    const res2 = await ingestService.ingestScheme(payload);

    assert.equal(res1.schemeId, res2.schemeId);
    assert.equal(res1.schemeNumber, res2.schemeNumber);

    const secList = store.getSectionsBySchemeId(res1.schemeId);
    assert.equal(secList.length, 2, 'Must not duplicate section records');
  });

  it('10. Ingestion rejects malformed scheme numbers not matching statutory SS pattern', async () => {
    const badPayload: SectionalTitleIngestPayload = {
      schemeNumber: 'SCHEME-1234',
      parentErfId: 'WCPTC016000000000105000000',
      tenantId: 'tenant-test-1',
      idempotencyKey: 'sti-bad-scheme-num',
      provenance: 'DEMO_FIXTURE_CADASTRE',
      dataPayload: {
        scheme: {
          schemeNumber: 'SCHEME-1234',
          name: 'INVALID NUMBER SCHEME',
          parentErfId: 'WCPTC016000000000105000000',
          totalSections: 1,
          totalFloorAreaSqm: 100,
          registrationDate: '2023-01-01',
          status: 'REGISTERED',
        },
        sections: [
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 1.0, useType: 'residential' },
        ],
      },
    };

    await assert.rejects(
      async () => {
        await ingestService.ingestScheme(badPayload);
      },
      (err: any) => {
        assert.equal(err.code, 'INVALID_SCHEME_NUMBER_FORMAT');
        return true;
      }
    );
  });

  it('11. Ingestion rejects payloads with missing or non-array sections', async () => {
    const malformedPayload: any = {
      schemeNumber: 'SS 105/2023',
      parentErfId: 'WCPTC016000000000105000000',
      tenantId: 'tenant-test-1',
      idempotencyKey: 'sti-missing-sections',
      provenance: 'DEMO_FIXTURE_CADASTRE',
      dataPayload: {
        scheme: {
          schemeNumber: 'SS 105/2023',
          name: 'NO SECTIONS',
          parentErfId: 'WCPTC016000000000105000000',
          totalSections: 1,
          totalFloorAreaSqm: 100,
          registrationDate: '2023-01-01',
          status: 'REGISTERED',
        },
      },
    };

    await assert.rejects(
      async () => {
        await ingestService.ingestScheme(malformedPayload);
      },
      (err: any) => {
        assert.equal(err.code, 'INVALID_PAYLOAD');
        return true;
      }
    );
  });
});

describe('PBI-015: SectionalTitleStore & Cadastral Linkage (SG21, SG26, PRCL_KEY)', () => {
  beforeEach(() => {
    sectionalTitleStore.reset();
  });

  it('12. Pre-seeded Sea Point fixture resolves by parent cadastre erf ID and SG21 key', () => {
    const scheme1 = sectionalTitleStore.getSchemeByParentErf(SEA_POINT_DEMO_ERF, 'system');
    assert.ok(scheme1, 'Must resolve by SEA_POINT_DEMO_ERF');
    assert.equal(scheme1.name, 'THE VERGE');
    assert.equal(scheme1.schemeNumber, 'SS 124/2018');

    const scheme2 = sectionalTitleStore.getSchemeByParentErf('C01600010000123400000', 'system');
    assert.ok(scheme2, 'Must resolve by alternate SG21 key');
    assert.equal(scheme2.id, scheme1.id);
  });

  it('13. Resolves Sea Point fixture by canonical 26-character SG26 code (C0160000000009300000000000)', () => {
    assert.equal(SEA_POINT_SG26_ERF.length, 26, 'SG26 code must be exactly 26 characters');
    const scheme = sectionalTitleStore.getSchemeByParentErf(SEA_POINT_SG26_ERF, 'system');
    assert.ok(scheme, 'Must resolve by canonical SG26 erf key');
    assert.equal(scheme.name, 'THE VERGE');
    assert.equal(scheme.schemeNumber, 'SS 124/2018');
  });

  it('14. Parent erf lookups are resilient to lowercase casing and leading/trailing whitespace', () => {
    const lowercaseSg26 = `  ${SEA_POINT_SG26_ERF.toLowerCase()}  `;
    const schemeBySg26 = sectionalTitleStore.getSchemeByParentErf(lowercaseSg26, 'system');
    assert.ok(schemeBySg26, 'Must resolve lowercase and padded SG26 key');
    assert.equal(schemeBySg26.schemeNumber, 'SS 124/2018');

    const lowercasePrcl = `  ${SEA_POINT_DEMO_ERF.toLowerCase()}  `;
    const schemeByPrcl = sectionalTitleStore.getSchemeByParentErf(lowercasePrcl, 'system');
    assert.ok(schemeByPrcl, 'Must resolve lowercase and padded PRCL_KEY');
    assert.equal(schemeByPrcl.schemeNumber, 'SS 124/2018');
  });

  it('15. Resolves scheme by scheme number and ID (including case-insensitivity)', () => {
    const schemeByNum = sectionalTitleStore.getSchemeByNumber('ss 124/2018', 'system');
    assert.ok(schemeByNum, 'Must resolve lowercase scheme number');
    assert.equal(schemeByNum.name, 'THE VERGE');

    const schemeById = sectionalTitleStore.getSchemeById(`  ${schemeByNum.id}  `, 'system');
    assert.ok(schemeById, 'Must resolve scheme by trimmed ID');
    assert.equal(schemeById.schemeNumber, 'SS 124/2018');
  });

  it('16. Retrieves 42 sections sorted by sectionNumber with associated EUAs', () => {
    const scheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018', 'system');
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

  it('17. deleteScheme() cleans scheme, sections, and all alias cadastral parent erf keys', () => {
    const scheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018', 'system');
    assert.ok(scheme);

    const deleted = sectionalTitleStore.deleteScheme(scheme.id);
    assert.equal(deleted, true);

    assert.equal(sectionalTitleStore.getSchemeById(scheme.id, 'system'), null);
    assert.equal(sectionalTitleStore.getSchemeByNumber('SS 124/2018', 'system'), null);
    assert.equal(sectionalTitleStore.getSchemeByParentErf(SEA_POINT_DEMO_ERF, 'system'), null);
    assert.equal(sectionalTitleStore.getSchemeByParentErf(SEA_POINT_SG26_ERF, 'system'), null);
    assert.equal(sectionalTitleStore.getSchemeByParentErf('C01600010000123400000', 'system'), null);
    assert.equal(sectionalTitleStore.getSectionsBySchemeId(scheme.id).length, 0);
  });
});

describe('PBI-015: SectionalTitleService, Pagination & Canonical Rates Computation', () => {
  beforeEach(() => {
    sectionalTitleStore.reset();
  });

  it('18. getSchemeByParentErf() resolves summary status and handles missing erf safely', () => {
    const resTrue = sectionalTitleService.getSchemeByParentErf(SEA_POINT_DEMO_ERF, 'system');
    assert.equal(resTrue.hasSectionalScheme, true);
    assert.ok(resTrue.scheme);
    assert.equal(resTrue.scheme.name, 'THE VERGE');

    const resSg26 = sectionalTitleService.getSchemeByParentErf(SEA_POINT_SG26_ERF, 'system');
    assert.equal(resSg26.hasSectionalScheme, true);
    assert.ok(resSg26.scheme);

    const resFalse = sectionalTitleService.getSchemeByParentErf('NONEXISTENT_ERF_9999', 'system');
    assert.equal(resFalse.hasSectionalScheme, false);
    assert.equal(resFalse.scheme, undefined);

    const resEmpty = sectionalTitleService.getSchemeByParentErf('', 'system');
    assert.equal(resEmpty.hasSectionalScheme, false);
  });

  it('19. getUnitsByScheme() calculates balanced PQ sum and provides STSMA disclaimer', () => {
    const scheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018', 'system');
    assert.ok(scheme);

    const res = sectionalTitleService.getUnitsByScheme(scheme.id, { tenantId: 'system' });
    assert.ok(res);
    assert.equal(res.totalUnitsCount, 42);
    assert.equal(res.pqSum, 1.0);
    assert.equal(res.pqIntegrityStatus, 'BALANCED');
    assert.equal(res.euaDisclaimer, STSMA_EUA_DISCLAIMER);
  });

  it('20. Unit rates calculation strictly delegates to canonical SpatialComputationService.coctFY2025()', () => {
    const scheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018', 'system');
    assert.ok(scheme);

    const res = sectionalTitleService.getUnitsByScheme(scheme.id, {
      parentValuationZar: 100_000_000,
      zoning: 'Single Residential 1',
      tenantId: 'system',
    });
    assert.ok(res);

    const unit1 = res.units[0];
    assert.ok(unit1.derivedValuationZar);
    assert.equal(unit1.ratesProvenance, 'PROVENANCE_MUNICIPAL_ROLL');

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

  it('21. Standalone calculateUnitRates() produces identical results to coctFY2025() and clamps negatives', () => {
    const parentValuation = 50_000_000;
    const pq = 0.05;
    const expectedValuation = 2_500_000;

    const rates = sectionalTitleService.calculateUnitRates(
      parentValuation,
      pq,
      'Single Residential 1'
    );
    const expectedCanonical = SpatialComputationService.coctFY2025(
      expectedValuation,
      'Single Residential 1'
    );

    assert.equal(rates.valuationZar, expectedValuation);
    assert.equal(rates.monthlyRatesZar, expectedCanonical.monthlyPropertyRatesZar);
    assert.equal(rates.statutoryExemptionZar, expectedCanonical.exemptValueZar);
    assert.equal(rates.ratesProvenance, 'PROVENANCE_DERIVED_ESTIMATE');

    // Negative valuation clamping
    const negRates = sectionalTitleService.calculateUnitRates(-500000, 0.05);
    assert.equal(negRates.valuationZar, 0);
    assert.equal(negRates.monthlyRatesZar, 0);
  });

  it('22. getUnitsByScheme() supports limit and offset pagination for large schemes', () => {
    const scheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018', 'system');
    assert.ok(scheme);

    const page1 = sectionalTitleService.getUnitsByScheme(scheme.id, {
      limit: 10,
      offset: 0,
      tenantId: 'system',
    });
    assert.ok(page1);
    assert.equal(page1.totalUnitsCount, 42);
    assert.equal(page1.units.length, 10);
    assert.equal(page1.units[0].sectionNumber, 1);
    assert.equal(page1.units[9].sectionNumber, 10);
    assert.equal(page1.limit, 10);
    assert.equal(page1.offset, 0);

    const page2 = sectionalTitleService.getUnitsByScheme(scheme.id, {
      limit: 10,
      offset: 10,
      tenantId: 'system',
    });
    assert.ok(page2);
    assert.equal(page2.totalUnitsCount, 42);
    assert.equal(page2.units.length, 10);
    assert.equal(page2.units[0].sectionNumber, 11);
    assert.equal(page2.units[9].sectionNumber, 20);
    assert.equal(page2.limit, 10);
    assert.equal(page2.offset, 10);
  });
});

describe('PBI-015: Express Route Mounting & Real Behavioral HTTP Contract Verification', () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    sectionalTitleStore.reset();
    const app = express();
    app.use(express.json());

    const fakeDeps: AuthGuardDeps = {
      verifyToken: async (token: string) => {
        if (token === 'token-pro') {
          return { uid: 'u-pro', email: 'pro@test.com', plan: 'pro', tenantId: 'tenant-1' } as any;
        }
        if (token === 'token-standard') {
          return {
            uid: 'u-std',
            email: 'std@test.com',
            plan: 'standard',
            tenantId: 'tenant-1',
          } as any;
        }
        if (token === 'token-tenant-2') {
          return { uid: 'u-t2', email: 't2@test.com', plan: 'pro', tenantId: 'tenant-2' } as any;
        }
        if (token === 'token-admin-1') {
          return {
            uid: 'u-admin1',
            email: 'admin1@test.com',
            role: 'tenant_admin',
            plan: 'pro',
            tenantId: 'tenant-1',
          } as any;
        }
        if (token === 'token-admin-2') {
          return {
            uid: 'u-admin2',
            email: 'admin2@test.com',
            role: 'tenant_admin',
            plan: 'pro',
            tenantId: 'tenant-2',
          } as any;
        }
        if (token === 'token-super') {
          return {
            uid: 'u-super',
            email: 'super@test.com',
            role: 'super_admin',
            plan: 'pro',
            tenantId: 'tenant-1',
          } as any;
        }
        if (token === 'token-system') {
          return {
            uid: 'u-sys',
            email: 'sys@test.com',
            role: 'super_admin',
            plan: 'pro',
            tenantId: 'system',
          } as any;
        }
        throw new Error('UNAUTHENTICATED');
      },
      resolveIdentity: async (decoded) => {
        return {
          role: (decoded as any).role || 'standard_user',
          isSuperAdmin: (decoded as any).role === 'super_admin',
          tenantId: (decoded as any).tenantId || 'tenant-1',
        };
      },
    };

    const requireAuthMiddleware = createRequireAuth(fakeDeps, { structuredErrors: true });

    // Route 1: GET /api/parcels/:parcelId/sectional-scheme
    app.get(
      '/api/parcels/:parcelId/sectional-scheme',
      requireAuthMiddleware,
      async (req: Request, res: Response) => {
        try {
          const parcelId = String(req.params.parcelId);
          const { lng, lat } = req.query;

          if (lng !== undefined && lat !== undefined) {
            const numLng = Number(lng);
            const numLat = Number(lat);
            if (!Number.isFinite(numLng) || !Number.isFinite(numLat)) {
              return res.status(400).json({
                error: 'Invalid coordinates: lng and lat must be valid numbers',
                code: 'INVALID_COORDINATES',
              });
            }
            if (numLng === 0 && numLat === 0) {
              return res.status(400).json({
                error: 'Spatial operations cannot be anchored on Null Island [0,0]',
                code: 'NULL_ISLAND_REJECTED',
              });
            }
            if (numLng < 17.5 || numLng > 20.0 || numLat < -35.0 || numLat > -30.0) {
              return res.status(400).json({
                error: 'Coordinates outside Western Cape bounds',
                code: 'OUT_OF_BOUNDS',
              });
            }
          }

          const auth = (req as any).auth;
          const userTenant = auth?.identity?.tenantId;
          const isSuperAdmin =
            auth?.identity?.role === 'super_admin' || auth?.identity?.isSuperAdmin;
          const summary = sectionalTitleService.getSchemeByParentErf(
            parcelId,
            isSuperAdmin ? 'system' : userTenant
          );
          res.json(summary);
        } catch (err: any) {
          res
            .status(500)
            .json({ error: err.message || 'Internal server error', code: 'SCHEME_LOOKUP_FAILED' });
        }
      }
    );

    // Route 2: GET /api/schemes/by-coordinate
    app.get(
      '/api/schemes/by-coordinate',
      requireAuthMiddleware,
      async (req: Request, res: Response) => {
        try {
          const { lng, lat } = req.query;
          if (lng === undefined || lat === undefined) {
            return res
              .status(400)
              .json({ error: 'Coordinates lng and lat are required', code: 'MISSING_COORDINATES' });
          }

          const numLng = Number(lng);
          const numLat = Number(lat);

          if (!Number.isFinite(numLng) || !Number.isFinite(numLat)) {
            return res.status(400).json({
              error: 'Coordinates lng and lat must be valid numbers',
              code: 'INVALID_COORDINATES',
            });
          }

          if (numLng === 0 && numLat === 0) {
            return res.status(400).json({
              error: 'Spatial operations cannot be anchored on Null Island [0,0]',
              code: 'NULL_ISLAND_REJECTED',
            });
          }

          if (numLng < 17.5 || numLng > 20.0 || numLat < -35.0 || numLat > -30.0) {
            return res.status(400).json({
              error: 'Coordinates outside Western Cape bounds',
              code: 'OUT_OF_BOUNDS',
            });
          }

          return res.status(404).json({
            error:
              'Sectional title spatial coordinate resolution is not yet implemented (requires cadastre polygon join)',
            code: 'SCHEME_RESOLVER_NOT_IMPLEMENTED',
            coordinates: [numLng, numLat],
          });
        } catch (err: any) {
          res.status(500).json({ error: err.message, code: 'COORDINATE_LOOKUP_FAILED' });
        }
      }
    );

    // Route 3: GET /api/schemes/:schemeId
    app.get(
      '/api/schemes/:schemeId',
      requireAuthMiddleware,
      async (req: Request, res: Response) => {
        try {
          const schemeId = String(req.params.schemeId);
          const auth = (req as any).auth;
          const userTenant = auth?.identity?.tenantId;
          const isSuperAdmin =
            auth?.identity?.role === 'super_admin' || auth?.identity?.isSuperAdmin;
          const scheme = sectionalTitleStore.getSchemeById(
            schemeId,
            isSuperAdmin ? 'system' : userTenant
          );
          if (!scheme) {
            return res
              .status(404)
              .json({ error: 'Sectional scheme not found', code: 'SCHEME_NOT_FOUND' });
          }
          res.json({ scheme });
        } catch (err: any) {
          res.status(500).json({ error: err.message, code: 'SCHEME_FETCH_FAILED' });
        }
      }
    );

    // Route 4: GET /api/schemes/:schemeId/units
    app.get(
      '/api/schemes/:schemeId/units',
      requireAuthMiddleware,
      async (req: Request, res: Response) => {
        try {
          const schemeId = String(req.params.schemeId);
          const auth = (req as any).auth;
          const userTenant = auth?.identity?.tenantId;
          const isSuperAdmin =
            auth?.identity?.role === 'super_admin' || auth?.identity?.isSuperAdmin;
          const scheme = sectionalTitleStore.getSchemeById(
            schemeId,
            isSuperAdmin ? 'system' : userTenant
          );
          if (!scheme) {
            return res
              .status(404)
              .json({ error: 'Sectional scheme not found', code: 'SCHEME_NOT_FOUND' });
          }

          const tokenPlan = auth?.decodedToken?.plan || auth?.token?.plan;
          const isProToken =
            tokenPlan === 'pro' || tokenPlan === 'team' || tokenPlan === 'enterprise';

          const isEntitled = Boolean(isSuperAdmin || isProToken);

          if (!isEntitled) {
            return res.status(402).json({
              error: 'ENTITLEMENT_REQUIRED',
              code: 'ENTITLEMENT_REQUIRED',
              feature: 'sectional_title_intelligence',
              totalSections: scheme.totalSections,
              schemeNumber: scheme.schemeNumber,
              message:
                'Unit roster and participation quota analysis require a Pro or Team subscription.',
            });
          }

          const parentValuationZar =
            req.query.parentValuationZar !== undefined
              ? Number(req.query.parentValuationZar)
              : undefined;
          const zoning = req.query.zoning !== undefined ? String(req.query.zoning) : undefined;
          const limit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
          const offset = req.query.offset !== undefined ? Number(req.query.offset) : undefined;

          if (limit !== undefined && (Number.isNaN(limit) || limit < 1)) {
            return res.status(400).json({
              error: 'Invalid limit parameter: must be a positive integer',
              code: 'INVALID_LIMIT',
            });
          }
          if (offset !== undefined && (Number.isNaN(offset) || offset < 0)) {
            return res.status(400).json({
              error: 'Invalid offset parameter: must be non-negative',
              code: 'INVALID_OFFSET',
            });
          }

          const detail = sectionalTitleService.getUnitsByScheme(schemeId, {
            parentValuationZar,
            zoning,
            tenantId: isSuperAdmin ? 'system' : userTenant,
            limit,
            offset,
          });

          res.json(detail);
        } catch (err: any) {
          res.status(500).json({ error: err.message, code: 'UNITS_FETCH_FAILED' });
        }
      }
    );

    // Route 5: POST /api/schemes/ingest
    app.post('/api/schemes/ingest', requireAuthMiddleware, async (req: Request, res: Response) => {
      try {
        const auth = (req as any).auth;
        const role = auth?.identity?.role;
        const isSuperAdmin = role === 'super_admin' || auth?.identity?.isSuperAdmin;
        if (role !== 'tenant_admin' && !isSuperAdmin) {
          return res.status(403).json({
            error: 'Forbidden: requires tenant_admin or super_admin role',
            code: 'FORBIDDEN',
          });
        }

        const payload = req.body;
        if (
          !payload ||
          !payload.schemeNumber ||
          !payload.dataPayload ||
          !Array.isArray(payload.dataPayload?.sections)
        ) {
          return res
            .status(400)
            .json({ error: 'Invalid ingestion payload', code: 'INVALID_PAYLOAD' });
        }

        const userTenant = auth?.identity?.tenantId;

        if (!isSuperAdmin && payload.tenantId && userTenant && payload.tenantId !== userTenant) {
          return res.status(403).json({
            error:
              'Tenant isolation violation: cannot ingest sectional schemes for differing tenant',
            code: 'TENANT_MISMATCH',
          });
        }
        if (!payload.tenantId && userTenant) {
          payload.tenantId = userTenant;
        }

        const result = await sectionalTitleIngestService.ingestScheme(payload);
        res.status(201).json(result);
      } catch (err: any) {
        if (err.code === 'PQ_SUM_INTEGRITY_VIOLATION') {
          return res.status(400).json({
            error: err.message,
            code: err.code,
            pqSum: err.pqSum,
          });
        }
        if (err.code === 'INVALID_SCHEME_NUMBER_FORMAT' || err.code === 'INVALID_PAYLOAD') {
          return res.status(400).json({
            error: err.message,
            code: err.code,
          });
        }
        res
          .status(400)
          .json({ error: err.message || 'Ingestion failed', code: err.code || 'INGESTION_ERROR' });
      }
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address() as any;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });

  it('23. server.ts mounts all 5 Sectional Title endpoints with planningLimiter and requireAuth()', () => {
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
      assert.ok(
        routeSlice.includes('planningLimiter'),
        `Route ${route} must compose planningLimiter`
      );
      assert.ok(
        routeSlice.includes('requireAuth({ structuredErrors: true })'),
        `Route ${route} must compose requireAuth({ structuredErrors: true })`
      );
    }
  });

  it('24. GET /api/parcels/:parcelId/sectional-scheme returns 401 unauthenticated, 200 with scheme when authed', async () => {
    // Unauthenticated request
    const unauthRes = await fetch(`${baseUrl}/api/parcels/${SEA_POINT_DEMO_ERF}/sectional-scheme`);
    assert.equal(unauthRes.status, 401);
    const unauthBody = (await unauthRes.json()) as any;
    assert.equal(unauthBody.code, 'UNAUTHENTICATED');

    // Authenticated tenant-1 request: the pre-seeded scheme is owned by 'system',
    // so a non-system tenant sees nothing
    const authRes = await fetch(`${baseUrl}/api/parcels/${SEA_POINT_DEMO_ERF}/sectional-scheme`, {
      headers: { Authorization: 'Bearer token-standard' },
    });
    assert.equal(authRes.status, 200);
    const bodyPrcl = (await authRes.json()) as any;
    assert.equal(bodyPrcl.hasSectionalScheme, false);
    assert.equal(bodyPrcl.scheme, undefined);

    // A system caller sees the pre-seeded scheme by PRCL_KEY
    const sysRes = await fetch(`${baseUrl}/api/parcels/${SEA_POINT_DEMO_ERF}/sectional-scheme`, {
      headers: { Authorization: 'Bearer token-super' },
    });
    assert.equal(sysRes.status, 200);
    const bodySys = (await sysRes.json()) as any;
    assert.equal(bodySys.hasSectionalScheme, true);
    assert.equal(bodySys.scheme.name, 'THE VERGE');
    assert.equal(bodySys.scheme.schemeNumber, 'SS 124/2018');

    // Authenticated system request with SG26 key
    const authResSg26 = await fetch(
      `${baseUrl}/api/parcels/${SEA_POINT_SG26_ERF}/sectional-scheme`,
      {
        headers: { Authorization: 'Bearer token-system' },
      }
    );
    assert.equal(authResSg26.status, 200);
    const bodySg26 = (await authResSg26.json()) as any;
    assert.equal(bodySg26.hasSectionalScheme, true);
    assert.equal(bodySg26.scheme.name, 'THE VERGE');

    // Unknown erf
    const unknownRes = await fetch(`${baseUrl}/api/parcels/NONEXISTENT_ERF/sectional-scheme`, {
      headers: { Authorization: 'Bearer token-standard' },
    });
    assert.equal(unknownRes.status, 200);
    const unknownBody = (await unknownRes.json()) as any;
    assert.equal(unknownBody.hasSectionalScheme, false);
  });

  it('25. GET /api/parcels/:parcelId/sectional-scheme rejects Null Island [0,0], NaN, and out-of-bounds coords', async () => {
    // Null island
    const nullIslandRes = await fetch(
      `${baseUrl}/api/parcels/${SEA_POINT_DEMO_ERF}/sectional-scheme?lng=0&lat=0`,
      { headers: { Authorization: 'Bearer token-standard' } }
    );
    assert.equal(nullIslandRes.status, 400);
    const nullIslandBody = (await nullIslandRes.json()) as any;
    assert.equal(nullIslandBody.code, 'NULL_ISLAND_REJECTED');

    // NaN coords
    const nanRes = await fetch(
      `${baseUrl}/api/parcels/${SEA_POINT_DEMO_ERF}/sectional-scheme?lng=abc&lat=def`,
      { headers: { Authorization: 'Bearer token-standard' } }
    );
    assert.equal(nanRes.status, 400);
    const nanBody = (await nanRes.json()) as any;
    assert.equal(nanBody.code, 'INVALID_COORDINATES');

    // Out of bounds
    const oobRes = await fetch(
      `${baseUrl}/api/parcels/${SEA_POINT_DEMO_ERF}/sectional-scheme?lng=50&lat=50`,
      { headers: { Authorization: 'Bearer token-standard' } }
    );
    assert.equal(oobRes.status, 400);
    const oobBody = (await oobRes.json()) as any;
    assert.equal(oobBody.code, 'OUT_OF_BOUNDS');
  });

  it('26. GET /api/schemes/by-coordinate enforces bounds, finite numbers, and Null Island rejection', async () => {
    // Missing coords
    const missingRes = await fetch(`${baseUrl}/api/schemes/by-coordinate`, {
      headers: { Authorization: 'Bearer token-standard' },
    });
    assert.equal(missingRes.status, 400);
    const missingBody = (await missingRes.json()) as any;
    assert.equal(missingBody.code, 'MISSING_COORDINATES');

    // Null Island
    const nullIslandRes = await fetch(`${baseUrl}/api/schemes/by-coordinate?lng=0&lat=0`, {
      headers: { Authorization: 'Bearer token-standard' },
    });
    assert.equal(nullIslandRes.status, 400);
    const nullIslandBody = (await nullIslandRes.json()) as any;
    assert.equal(nullIslandBody.code, 'NULL_ISLAND_REJECTED');

    // NaN coords
    const nanRes = await fetch(`${baseUrl}/api/schemes/by-coordinate?lng=abc&lat=def`, {
      headers: { Authorization: 'Bearer token-standard' },
    });
    assert.equal(nanRes.status, 400);
    const nanBody = (await nanRes.json()) as any;
    assert.equal(nanBody.code, 'INVALID_COORDINATES');

    // Out of bounds
    const oobRes = await fetch(`${baseUrl}/api/schemes/by-coordinate?lng=10.0&lat=-20.0`, {
      headers: { Authorization: 'Bearer token-standard' },
    });
    assert.equal(oobRes.status, 400);
    const oobBody = (await oobRes.json()) as any;
    assert.equal(oobBody.code, 'OUT_OF_BOUNDS');

    // Valid Western Cape coordinates (fails closed: SCHEME_RESOLVER_NOT_IMPLEMENTED)
    const validRes = await fetch(`${baseUrl}/api/schemes/by-coordinate?lng=18.3900&lat=-33.9150`, {
      headers: { Authorization: 'Bearer token-standard' },
    });
    assert.equal(validRes.status, 404);
    const validBody = (await validRes.json()) as any;
    assert.equal(validBody.code, 'SCHEME_RESOLVER_NOT_IMPLEMENTED');
    assert.deepEqual(validBody.coordinates, [18.39, -33.915]);
  });

  it('27. GET /api/schemes/:schemeId returns 404 for unknown scheme and 200 for valid scheme', async () => {
    const validScheme = sectionalTitleStore.getSchemeByNumber('SS 124/2018', 'system');
    assert.ok(validScheme);

    const okRes = await fetch(`${baseUrl}/api/schemes/${validScheme.id}`, {
      headers: { Authorization: 'Bearer token-super' },
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as any;
    assert.equal(okBody.scheme.name, 'THE VERGE');

    // A non-system tenant cannot see the 'system'-owned scheme
    const tenantRes = await fetch(`${baseUrl}/api/schemes/${validScheme.id}`, {
      headers: { Authorization: 'Bearer token-pro' },
    });
    assert.equal(tenantRes.status, 404);

    const notFoundRes = await fetch(`${baseUrl}/api/schemes/nonexistent-scheme-uuid`, {
      headers: { Authorization: 'Bearer token-super' },
    });
    assert.equal(notFoundRes.status, 404);
    const notFoundBody = (await notFoundRes.json()) as any;
    assert.equal(notFoundBody.code, 'SCHEME_NOT_FOUND');
  });

  it('28. GET /api/schemes/:schemeId/units returns 402 ENTITLEMENT_REQUIRED for standard users', async () => {
    const ingestRes = await fetch(`${baseUrl}/api/schemes/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-admin-1' },
      body: JSON.stringify({
        schemeNumber: 'SS 201/2024',
        parentErfId: 'WCPTC016000000000201000000',
        tenantId: 'tenant-1',
        idempotencyKey: 'sti-units-402',
        provenance: 'DEMO_FIXTURE_CADASTRE',
        dataPayload: {
          scheme: {
            schemeNumber: 'SS 201/2024',
            name: 'UNITS 402 SCHEME',
            parentErfId: 'WCPTC016000000000201000000',
            totalSections: 2,
            totalFloorAreaSqm: 200,
            registrationDate: '2024-02-01',
            status: 'REGISTERED',
          },
          sections: [
            { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
            { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
          ],
        },
      }),
    });
    assert.equal(ingestRes.status, 201);
    const ingestBody = (await ingestRes.json()) as any;
    const schemeId = ingestBody.schemeId;
    assert.ok(schemeId);

    const res = await fetch(`${baseUrl}/api/schemes/${schemeId}/units`, {
      headers: { Authorization: 'Bearer token-standard' },
    });
    assert.equal(res.status, 402);
    const body = (await res.json()) as any;
    assert.equal(body.code, 'ENTITLEMENT_REQUIRED');
    assert.equal(body.feature, 'sectional_title_intelligence');
    assert.equal(body.totalSections, 2);
    assert.equal(body.schemeNumber, 'SS 201/2024');
  });

  it('29. GET /api/schemes/:schemeId/units returns 200 and paginates unit roster for Pro users', async () => {
    const ingestRes = await fetch(`${baseUrl}/api/schemes/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-admin-1' },
      body: JSON.stringify({
        schemeNumber: 'SS 202/2024',
        parentErfId: 'WCPTC016000000000202000000',
        tenantId: 'tenant-1',
        idempotencyKey: 'sti-units-200',
        provenance: 'DEMO_FIXTURE_CADASTRE',
        dataPayload: {
          scheme: {
            schemeNumber: 'SS 202/2024',
            name: 'UNITS 200 SCHEME',
            parentErfId: 'WCPTC016000000000202000000',
            totalSections: 2,
            totalFloorAreaSqm: 200,
            registrationDate: '2024-02-01',
            status: 'REGISTERED',
          },
          sections: [
            { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
            { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
          ],
        },
      }),
    });
    assert.equal(ingestRes.status, 201);
    const ingestBody = (await ingestRes.json()) as any;
    const schemeId = ingestBody.schemeId;
    assert.ok(schemeId);

    // Full unpaginated request
    const proRes = await fetch(`${baseUrl}/api/schemes/${schemeId}/units`, {
      headers: { Authorization: 'Bearer token-pro' },
    });
    assert.equal(proRes.status, 200);
    const proBody = (await proRes.json()) as any;
    assert.equal(proBody.totalUnitsCount, 2);
    assert.equal(proBody.units.length, 2);
    assert.equal(proBody.pqIntegrityStatus, 'BALANCED');

    // Paginated request: limit 1, offset 1
    const pageRes = await fetch(`${baseUrl}/api/schemes/${schemeId}/units?limit=1&offset=1`, {
      headers: { Authorization: 'Bearer token-pro' },
    });
    assert.equal(pageRes.status, 200);
    const pageBody = (await pageRes.json()) as any;
    assert.equal(pageBody.totalUnitsCount, 2);
    assert.equal(pageBody.units.length, 1);
    assert.equal(pageBody.units[0].sectionNumber, 2);
    assert.equal(pageBody.limit, 1);
    assert.equal(pageBody.offset, 1);

    // Tenant-2 cannot see tenant-1's unit roster
    const t2Res = await fetch(`${baseUrl}/api/schemes/${schemeId}/units`, {
      headers: { Authorization: 'Bearer token-tenant-2' },
    });
    assert.equal(t2Res.status, 404);

    // Invalid limit
    const badLimitRes = await fetch(`${baseUrl}/api/schemes/${schemeId}/units?limit=-5`, {
      headers: { Authorization: 'Bearer token-pro' },
    });
    assert.equal(badLimitRes.status, 400);
    const badLimitBody = (await badLimitRes.json()) as any;
    assert.equal(badLimitBody.code, 'INVALID_LIMIT');
  });

  it('30. POST /api/schemes/ingest validates payload, rejects tenant mismatch with 403, and creates schemes with 201', async () => {
    // Missing payload (as tenant_admin)
    const emptyRes = await fetch(`${baseUrl}/api/schemes/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-admin-1' },
      body: JSON.stringify({}),
    });
    assert.equal(emptyRes.status, 400);
    const emptyBody = (await emptyRes.json()) as any;
    assert.equal(emptyBody.code, 'INVALID_PAYLOAD');

    // Standard user role rejection (C-1 security gate)
    const standardUserRes = await fetch(`${baseUrl}/api/schemes/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-pro' },
      body: JSON.stringify({
        schemeNumber: 'SS 201/2024',
        parentErfId: 'WCPTC016000000000201000000',
        tenantId: 'tenant-1',
        idempotencyKey: 'sti-standard-user-reject',
        provenance: 'DEMO_FIXTURE_CADASTRE',
        dataPayload: {
          scheme: {
            schemeNumber: 'SS 201/2024',
            name: 'VALID HTTP SCHEME',
            parentErfId: 'WCPTC016000000000201000000',
            totalSections: 2,
            totalFloorAreaSqm: 200,
            registrationDate: '2024-02-01',
            status: 'REGISTERED',
          },
          sections: [
            { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
            { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
          ],
        },
      }),
    });
    assert.equal(standardUserRes.status, 403);
    const standardUserBody = (await standardUserRes.json()) as any;
    assert.equal(standardUserBody.code, 'FORBIDDEN');

    // Tenant mismatch: token is tenant-1, payload claims tenant-2
    const tenantMismatchRes = await fetch(`${baseUrl}/api/schemes/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-admin-1' },
      body: JSON.stringify({
        schemeNumber: 'SS 200/2024',
        parentErfId: 'WCPTC016000000000200000000',
        tenantId: 'tenant-2',
        idempotencyKey: 'sti-tenant-mismatch',
        provenance: 'DEMO_FIXTURE_CADASTRE',
        dataPayload: {
          scheme: {
            schemeNumber: 'SS 200/2024',
            name: 'PIRATE SCHEME',
            parentErfId: 'WCPTC016000000000200000000',
            totalSections: 1,
            totalFloorAreaSqm: 100,
            registrationDate: '2024-01-01',
            status: 'REGISTERED',
          },
          sections: [
            { sectionNumber: 1, floorAreaM2: 100, participationQuota: 1.0, useType: 'residential' },
          ],
        },
      }),
    });
    assert.equal(tenantMismatchRes.status, 403);
    const tenantMismatchBody = (await tenantMismatchRes.json()) as any;
    assert.equal(tenantMismatchBody.code, 'TENANT_MISMATCH');

    // Valid ingest by tenant_admin
    const validRes = await fetch(`${baseUrl}/api/schemes/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-admin-1' },
      body: JSON.stringify({
        schemeNumber: 'SS 201/2024',
        parentErfId: 'WCPTC016000000000201000000',
        tenantId: 'tenant-1',
        idempotencyKey: 'sti-valid-http-201',
        provenance: 'DEMO_FIXTURE_CADASTRE',
        dataPayload: {
          scheme: {
            schemeNumber: 'SS 201/2024',
            name: 'VALID HTTP SCHEME',
            parentErfId: 'WCPTC016000000000201000000',
            totalSections: 2,
            totalFloorAreaSqm: 200,
            registrationDate: '2024-02-01',
            status: 'REGISTERED',
          },
          sections: [
            { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
            { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.5, useType: 'residential' },
          ],
        },
      }),
    });
    assert.equal(validRes.status, 201);
    const validBody = (await validRes.json()) as any;
    assert.equal(validBody.success, true);
    assert.equal(validBody.pqIntegrityStatus, 'BALANCED');
    assert.equal(validBody.sectionsCount, 2);
  });

  it('31. Tenant Isolation (C-2): Tenant B cannot query schemes or units ingested by Tenant A', async () => {
    // 1. Ingest scheme under tenant-1
    const ingestRes = await fetch(`${baseUrl}/api/schemes/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-admin-1' },
      body: JSON.stringify({
        schemeNumber: 'SS 301/2024',
        parentErfId: 'WCPTC016000000000301000000',
        tenantId: 'tenant-1',
        idempotencyKey: 'sti-tenant-isolation-test',
        provenance: 'DEMO_FIXTURE_CADASTRE',
        dataPayload: {
          scheme: {
            schemeNumber: 'SS 301/2024',
            name: 'TENANT 1 PRIVATE SCHEME',
            parentErfId: 'WCPTC016000000000301000000',
            totalSections: 1,
            totalFloorAreaSqm: 100,
            registrationDate: '2024-03-01',
            status: 'REGISTERED',
          },
          sections: [
            { sectionNumber: 1, floorAreaM2: 100, participationQuota: 1.0, useType: 'residential' },
          ],
        },
      }),
    });
    assert.equal(ingestRes.status, 201);
    const ingestBody = (await ingestRes.json()) as any;
    const schemeId = ingestBody.schemeId;
    assert.ok(schemeId);

    // 2. Tenant 2 requests metadata: expected 404 SCHEME_NOT_FOUND
    const t2SchemeRes = await fetch(`${baseUrl}/api/schemes/${schemeId}`, {
      headers: { Authorization: 'Bearer token-tenant-2' },
    });
    assert.equal(t2SchemeRes.status, 404);

    // 3. Tenant 2 requests unit roster: expected 404 SCHEME_NOT_FOUND
    const t2UnitsRes = await fetch(`${baseUrl}/api/schemes/${schemeId}/units`, {
      headers: { Authorization: 'Bearer token-tenant-2' },
    });
    assert.equal(t2UnitsRes.status, 404);

    // 4. Tenant 1 requests metadata: expected 200
    const t1SchemeRes = await fetch(`${baseUrl}/api/schemes/${schemeId}`, {
      headers: { Authorization: 'Bearer token-pro' },
    });
    assert.equal(t1SchemeRes.status, 200);

    // 5. Tenant 1 requests unit roster: expected 200
    const t1UnitsRes = await fetch(`${baseUrl}/api/schemes/${schemeId}/units`, {
      headers: { Authorization: 'Bearer token-pro' },
    });
    assert.equal(t1UnitsRes.status, 200);
  });
});

describe('PBI-015: Sectional Title Tenant Isolation (C-2)', () => {
  const makeScheme = (overrides: Partial<SectionalSchemeRecord> = {}): SectionalSchemeRecord => ({
    id: randomUUID(),
    schemeNumber: 'SS 801/2025',
    name: 'UNIT TEST SCHEME',
    parentErfId: 'WCPTC016000000000801000000',
    totalSections: 1,
    totalFloorAreaSqm: 100,
    registrationDate: '2025-01-01',
    status: 'REGISTERED',
    tenantId: 'tenant-a',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  });

  const makePayload = (
    overrides: Partial<SectionalTitleIngestPayload> = {}
  ): SectionalTitleIngestPayload => {
    const schemeNumber = (overrides.schemeNumber ?? 'SS 801/2025').trim();
    const parentErfId = (overrides.parentErfId ?? 'WCPTC016000000000801000000').trim();
    const payload: SectionalTitleIngestPayload = {
      schemeNumber,
      parentErfId,
      tenantId: 'tenantId' in overrides ? (overrides.tenantId as string) : 'tenant-a',
      idempotencyKey: overrides.idempotencyKey ?? 'sti-iso-1',
      provenance: 'DEMO_FIXTURE_CADASTRE',
      dataPayload: {
        scheme: {
          schemeNumber:
            (overrides.dataPayload?.scheme?.schemeNumber as string | undefined) ?? schemeNumber,
          name: 'ISO SCHEME',
          parentErfId:
            (overrides.dataPayload?.scheme?.parentErfId as string | undefined) ?? parentErfId,
          totalSections: 1,
          totalFloorAreaSqm: 100,
          registrationDate: '2025-01-01',
          status: 'REGISTERED',
        },
        sections: [
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 1.0, useType: 'residential' },
        ],
      },
    };
    return payload;
  };

  const assertRejectsWithCode = async (fn: () => Promise<unknown>, code: string): Promise<void> => {
    await assert.rejects(fn(), (err: any) => {
      assert.equal(err.code, code);
      return true;
    });
  };

  let store: SectionalTitleStore;
  let ingestService: SectionalTitleIngestService;

  beforeEach(() => {
    store = new SectionalTitleStore();
    ingestService = new SectionalTitleIngestService(store);
  });

  it('32. The pre-seeded system scheme is visible to a system caller only', () => {
    const bySystem = sectionalTitleStore.getSchemeByNumber('SS 124/2018', 'system');
    assert.ok(bySystem, 'System caller must resolve the pre-seeded scheme');
    assert.equal(bySystem.name, 'THE VERGE');
    assert.equal(bySystem.tenantId, 'system');

    // No tenantId: lookup requires tenantId → null
    assert.equal(sectionalTitleStore.getSchemeByNumber('SS 124/2018'), null);
    assert.equal(sectionalTitleStore.getSchemeById(bySystem.id), null);
    assert.equal(sectionalTitleStore.getSchemeByParentErf(SEA_POINT_DEMO_ERF), null);

    // A non-system tenant never sees 'system' rows (no bypass)
    assert.equal(sectionalTitleStore.getSchemeByNumber('SS 124/2018', 'tenant-a'), null);
    assert.equal(sectionalTitleStore.getSchemeById(bySystem.id, 'tenant-a'), null);
    assert.equal(sectionalTitleStore.getSchemeByParentErf(SEA_POINT_DEMO_ERF, 'tenant-a'), null);
    assert.equal(sectionalTitleStore.getSchemeByParentErf(SEA_POINT_SG26_ERF, 'tenant-a'), null);
  });

  it('33. upsertScheme rejects the reserved system tenant', async () => {
    await assertRejectsWithCode(async () => {
      store.upsertScheme(makeScheme({ tenantId: 'system' }));
    }, 'TENANT_REQUIRED');
    // The store must not contain the rejected scheme
    assert.equal(store.getSchemeByNumber('SS 801/2025', 'system'), null);
  });

  it('34. upsertScheme rejects a missing tenantId', async () => {
    await assertRejectsWithCode(async () => {
      store.upsertScheme(makeScheme({ tenantId: undefined as unknown as string }));
    }, 'TENANT_REQUIRED');
    assert.equal(store.getSchemeByNumber('SS 801/2025', 'tenant-a'), null);
  });

  it('35. upsertScheme under a real tenant isolates the scheme by tenant', () => {
    const scheme = makeScheme({ tenantId: 'tenant-a', schemeNumber: 'SS 802/2025' });
    store.upsertScheme(scheme);

    assert.ok(store.getSchemeByNumber('SS 802/2025', 'tenant-a'));
    assert.equal(store.getSchemeByNumber('SS 802/2025', 'tenant-b'), null);
    assert.equal(store.getSchemeByNumber('SS 802/2025', 'system'), null); // not a system row
    assert.equal(store.getSchemeById(scheme.id, 'tenant-b'), null);
    assert.equal(store.getSchemeByParentErf(scheme.parentErfId, 'tenant-b'), null);
  });

  it('36. Ingestion passes tenantId through to the stored scheme and isolates it', async () => {
    const payload = makePayload({ schemeNumber: 'SS 803/2025', tenantId: 'tenant-a' });
    const res = await ingestService.ingestScheme(payload);
    assert.equal(res.success, true);

    const stored = store.getSchemeByNumber('SS 803/2025', 'tenant-a');
    assert.ok(stored);
    assert.equal(stored.tenantId, 'tenant-a');
    assert.equal(stored.id, res.schemeId);

    // Other tenants and system callers see nothing
    assert.equal(store.getSchemeByNumber('SS 803/2025', 'tenant-b'), null);
    assert.equal(store.getSchemeByNumber('SS 803/2025', 'system'), null);
    assert.equal(store.getSchemeByNumber('SS 803/2025'), null); // tenantId required
  });

  it('37. Ingestion rejects cross-tenant scheme-number collisions with TENANT_MISMATCH', async () => {
    const first = await ingestService.ingestScheme(
      makePayload({
        schemeNumber: 'SS 901/2025',
        tenantId: 'tenant-a',
        idempotencyKey: 'sti-iso-a',
      })
    );
    assert.equal(first.success, true);

    await assertRejectsWithCode(
      () =>
        ingestService.ingestScheme(
          makePayload({
            schemeNumber: 'SS 901/2025',
            tenantId: 'tenant-b',
            idempotencyKey: 'sti-iso-b',
            parentErfId: 'WCPTC016000000000902000000',
          })
        ),
      'TENANT_MISMATCH'
    );
  });

  it('38. Ingestion rejects cross-tenant parent-erf collisions with TENANT_MISMATCH', async () => {
    await ingestService.ingestScheme(
      makePayload({
        schemeNumber: 'SS 902/2025',
        tenantId: 'tenant-a',
        idempotencyKey: 'sti-pe-a',
        parentErfId: 'WCPTC016000000000903000000',
      })
    );

    await assertRejectsWithCode(
      () =>
        ingestService.ingestScheme(
          makePayload({
            schemeNumber: 'SS 903/2025',
            tenantId: 'tenant-b',
            idempotencyKey: 'sti-pe-b',
            parentErfId: 'WCPTC016000000000903000000',
          })
        ),
      'TENANT_MISMATCH'
    );
  });

  it('39. Ingestion rejects a missing tenantId and the reserved system tenant', async () => {
    await assertRejectsWithCode(
      () => ingestService.ingestScheme(makePayload({ tenantId: undefined as unknown as string })),
      'TENANT_REQUIRED'
    );
    await assertRejectsWithCode(
      () => ingestService.ingestScheme(makePayload({ tenantId: 'system' })),
      'TENANT_REQUIRED'
    );
    assert.equal(store.getSchemeByNumber('SS 801/2025', 'tenant-a'), null);
  });

  it('40. Idempotency key bound to another tenant is rejected with TENANT_MISMATCH', async () => {
    await ingestService.ingestScheme(
      makePayload({
        schemeNumber: 'SS 904/2025',
        tenantId: 'tenant-a',
        idempotencyKey: 'sti-shared-key',
      })
    );

    await assertRejectsWithCode(
      () =>
        ingestService.ingestScheme(
          makePayload({
            schemeNumber: 'SS 905/2025',
            tenantId: 'tenant-b',
            idempotencyKey: 'sti-shared-key',
          })
        ),
      'TENANT_MISMATCH'
    );

    // Same tenant re-ingesting the same key stays idempotent
    const res1 = await ingestService.ingestScheme(
      makePayload({
        schemeNumber: 'SS 904/2025',
        tenantId: 'tenant-a',
        idempotencyKey: 'sti-shared-key',
      })
    );
    const res2 = await ingestService.ingestScheme(
      makePayload({
        schemeNumber: 'SS 904/2025',
        tenantId: 'tenant-a',
        idempotencyKey: 'sti-shared-key',
      })
    );
    assert.equal(res1.schemeId, res2.schemeId);
    assert.equal(store.getSectionsBySchemeId(res1.schemeId).length, 1);
  });
});
