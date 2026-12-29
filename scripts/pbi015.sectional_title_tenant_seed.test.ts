/**
 * ============================================================
 * FILE: scripts/pbi015.sectional_title_tenant_seed.test.ts
 * PURPOSE:
 *   Comprehensive verification suite for the authoritative PostgreSQL-backed
 *   CoCT GV2025 & Deeds Office sectional title pipeline.
 *
 * VERIFICATION COVERAGE:
 *   1. PostgreSQL migration SQL contains statutory_origin, municipal_roll_year,
 *      valuation_source, sta_s32_4_altered_quota, [0.9999, 1.0001] PQ band,
 *      and STA s32(1) floor-area proportionality trigger
 *   2. Dev-only CLI fixture (`THE VERGE`, SS 124/2018) satisfies STA s32(1):
 *      exact floor area sum 3,605.00 m², PQ sum 1.0000, penthouse PQ 0.0333,
 *      GV2025 roll provenance, and mixed EUA statutory origins
 *   3. SectionalTitleIngestService enforces [0.9999, 1.0001] PQ band (rejects 1.0005),
 *      STA s32(1) proportionality, STA s32(4) altered-quota exemption, tenant
 *      isolation (rejects 'system' and cross-tenant collisions), and preserves
 *      per-EUA statutoryOrigin (never hardcoding NOTARIAL_DEED_OF_CESSION)
 *   4. SectionalTitleService computes rates ONLY from verified per-unit municipal
 *      roll valuations via coctFY2025(), leaves unmatched units PENDING with null
 *      rates (no parent-erf apportionment under MPRA s10(1)), and emits STSMA
 *      s10(7)(a) & s10(7)(b) disclaimer
 *   5. CoCT GV2025 + Deeds Office / CSOS reconciliation connector scrubs all PII
 *      via scrubSectionalTitleFeed(), populates matched GV2025 unit valuations,
 *      and leaves unmatched units PENDING
 *   6. Static production wiring checks: zero demo seeding in AuthContext.tsx,
 *      zero SectionalTitleStore imports in src/ or server.ts, MapPage fetches
 *      live /api/parcels/:parcelId/sectional-scheme and /api/schemes/:schemeId/units
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import type {
  SectionalSchemeRecord,
  SectionalUnitRecord,
  SectionalTitleIngestPayload,
} from '../src/types/sectionalTitle.ts';
import { STSMA_EUA_DISCLAIMER } from '../src/types/sectionalTitle.ts';
import type {
  ISectionalTitleRepository,
  SchemeOwnershipRef,
  TenantQueryOptions,
} from '../src/db/sectionalTitleRepository.ts';
import { SectionalTitleService } from '../src/services/property/SectionalTitleService.ts';
import { SectionalTitleIngestService } from '../src/services/property/SectionalTitleIngestService.ts';
import {
  reconcileDeedsWithCoctGv2025,
  syncReconciledScheme,
} from '../src/source_connectors/coctSectionalTitleConnector.ts';
import {
  buildTheVergeDevFixture,
  SEA_POINT_DEMO_ERF,
} from './seed-sectional-title-demo.ts';

/**
 * Lightweight test double implementing ISectionalTitleRepository so service &
 * ingestion contracts can be verified deterministically without a live PG server.
 */
class StubSectionalTitleRepository implements ISectionalTitleRepository {
  public schemes = new Map<string, SectionalSchemeRecord>();
  public sectionsByScheme = new Map<string, SectionalUnitRecord[]>();
  public idempotencyIndex = new Map<string, string>();

  async getSchemeById(
    id: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    const scheme = this.schemes.get(id) ?? null;
    if (!scheme) return null;
    if (tenantId) {
      return scheme.tenantId === tenantId ? scheme : null;
    }
    if (options?.allowSuperAdmin) {
      return scheme.tenantId === 'system' ? null : scheme;
    }
    return null;
  }

  async getSchemeByParentErf(
    parentErfId: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    const target = parentErfId.trim().toUpperCase();
    for (const scheme of this.schemes.values()) {
      const meta = (scheme.metadata ?? {}) as Record<string, unknown>;
      const matchesErf =
        scheme.parentErfId.toUpperCase() === target ||
        String(meta.sg26Code ?? '').toUpperCase() === target ||
        String(meta.sg21Code ?? '').toUpperCase() === target;
      if (!matchesErf) continue;
      if (tenantId && scheme.tenantId === tenantId) return scheme;
      if (!tenantId && options?.allowSuperAdmin && scheme.tenantId !== 'system') return scheme;
    }
    return null;
  }

  async getSchemeByNumber(
    schemeNumber: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    const target = schemeNumber.trim().toUpperCase();
    for (const scheme of this.schemes.values()) {
      if (scheme.schemeNumber.toUpperCase() !== target) continue;
      if (tenantId && scheme.tenantId === tenantId) return scheme;
      if (!tenantId && options?.allowSuperAdmin && scheme.tenantId !== 'system') return scheme;
    }
    return null;
  }

  async getSchemeOwnershipByNumber(schemeNumber: string): Promise<SchemeOwnershipRef | null> {
    const target = schemeNumber.trim().toUpperCase();
    for (const scheme of this.schemes.values()) {
      if (scheme.schemeNumber.toUpperCase() === target) {
        return { id: scheme.id, tenantId: scheme.tenantId ?? '' };
      }
    }
    return null;
  }

  async getSchemeOwnershipByParentErf(parentErfId: string): Promise<SchemeOwnershipRef | null> {
    const target = parentErfId.trim().toUpperCase();
    for (const scheme of this.schemes.values()) {
      if (scheme.parentErfId.toUpperCase() === target) {
        return { id: scheme.id, tenantId: scheme.tenantId ?? '' };
      }
    }
    return null;
  }

  async getSchemeOwnershipByIdempotencyKey(key: string): Promise<SchemeOwnershipRef | null> {
    const id = this.idempotencyIndex.get(key.trim());
    if (!id) return null;
    const scheme = this.schemes.get(id);
    return scheme ? { id: scheme.id, tenantId: scheme.tenantId ?? '' } : null;
  }

  async getSectionsBySchemeId(
    schemeId: string,
    tenantId?: string,
    options?: TenantQueryOptions & { limit?: number; offset?: number },
  ): Promise<SectionalUnitRecord[]> {
    const scheme = await this.getSchemeById(schemeId, tenantId, options);
    if (!scheme) return [];
    const list = [...(this.sectionsByScheme.get(schemeId) ?? [])].sort(
      (a, b) => a.sectionNumber - b.sectionNumber,
    );
    if (options?.limit) {
      const offset = options.offset ?? 0;
      return list.slice(offset, offset + options.limit);
    }
    return list;
  }

  async upsertSchemeWithSections(
    scheme: SectionalSchemeRecord,
    sections: SectionalUnitRecord[],
    idempotencyKey?: string,
  ): Promise<{ schemeId: string }> {
    if (!scheme.tenantId || scheme.tenantId === 'system') {
      const err = new Error('TENANT_REQUIRED') as Error & { code?: string };
      err.code = 'TENANT_REQUIRED';
      throw err;
    }
    this.schemes.set(scheme.id, scheme);
    this.sectionsByScheme.set(scheme.id, sections);
    if (idempotencyKey) {
      this.idempotencyIndex.set(idempotencyKey.trim(), scheme.id);
    }
    return { schemeId: scheme.id };
  }

  async deleteScheme(id: string, tenantId: string): Promise<boolean> {
    const existing = this.schemes.get(id);
    if (!existing || existing.tenantId !== tenantId) return false;
    this.schemes.delete(id);
    this.sectionsByScheme.delete(id);
    return true;
  }
}

const TENANT_A = 'tenant-alpha';
const TENANT_B = 'tenant-beta';

const readRepoFile = (relativePath: string): string =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

describe('Authoritative Sectional Title Pipeline (PostgreSQL + CoCT GV2025 + Deeds)', () => {
  let repo: StubSectionalTitleRepository;
  let ingestService: SectionalTitleIngestService;
  let service: SectionalTitleService;

  beforeEach(() => {
    repo = new StubSectionalTitleRepository();
    ingestService = new SectionalTitleIngestService(repo);
    service = new SectionalTitleService(repo);
  });

  it('1. SQL migration defines additive provenance columns and STA s32(1) trigger', () => {
    const sql = readRepoFile('src/db/migrations/sectional_title_schema.sql');
    assert.ok(sql.includes('CREATE SCHEMA IF NOT EXISTS sectional_title'));
    assert.ok(sql.includes('sta_s32_4_altered_quota BOOLEAN NOT NULL DEFAULT FALSE'));
    assert.ok(sql.includes('municipal_roll_year INTEGER'));
    assert.ok(sql.includes('valuation_source TEXT'));
    assert.ok(sql.includes('statutory_origin TEXT NOT NULL'));
    assert.ok(sql.includes('NOT BETWEEN 0.9999 AND 1.0001'));
    assert.ok(sql.includes('STATUTORY_STA_S32_1_PROPORTIONALITY_VIOLATION'));
    assert.ok(sql.includes('STATUTORY_FLOOR_AREA_MISMATCH'));
    assert.ok(sql.includes('DEFERRABLE INITIALLY DEFERRED'));
    // Must not alter any public schema table
    assert.ok(!/ALTER TABLE\s+public\./i.test(sql), 'migration must remain strictly within sectional_title schema');
  });

  it('2. Dev CLI fixture THE VERGE is STA s32(1)-compliant and passes ingestion', async () => {
    const fixture = buildTheVergeDevFixture(TENANT_A);
    assert.equal(fixture.dataPayload.scheme.totalFloorAreaSqm, 3605.0);
    assert.equal(fixture.dataPayload.sections.length, 42);

    const floorSum = fixture.dataPayload.sections.reduce((acc, s) => acc + s.floorAreaM2, 0);
    assert.equal(floorSum, 3605.0, '41 x 85m² + 1 x 120m² must sum to exactly 3,605.00 m²');

    const penthouse = fixture.dataPayload.sections[41];
    assert.equal(penthouse.floorAreaM2, 120.0);
    assert.equal(penthouse.participationQuota, 0.0333, 'penthouse PQ must match 120/3605 ≈ 0.0333');

    const result = await ingestService.ingestScheme(fixture);
    assert.equal(result.success, true);
    assert.equal(result.pqSum, 1);
    assert.equal(result.pqIntegrityStatus, 'BALANCED');
    assert.equal(result.sectionsCount, 42);

    const detail = await service.getUnitsByScheme(result.schemeId, { tenantId: TENANT_A });
    assert.ok(detail);
    assert.equal(detail.pqSum, 1);
    assert.equal(detail.pqIntegrityStatus, 'BALANCED');
    assert.equal(detail.units[0].municipalRollYear, 2025);
    assert.equal(detail.units[0].valuationSource, 'COCT_GV2025_ROLL');
    assert.equal(detail.units[0].ratesProvenance, 'PROVENANCE_MUNICIPAL_ROLL');
    assert.ok((detail.units[0].monthlyRatesZar ?? 0) > 0);
    // Verify mixed EUA statutory origins preserved
    const origins = new Set(
      detail.units.flatMap((u) => u.exclusiveUseAreas.map((e) => e.statutoryOrigin)),
    );
    assert.ok(origins.has('NOTARIAL_DEED_OF_CESSION'));
    assert.ok(origins.has('BODY_CORPORATE_RULE_UNRECORDED'));
  });

  it('3. Ingest rejects PQ sum 1.0005 (outside [0.9999, 1.0001]) and STA s32(1) mismatches', async () => {
    const badPqPayload: SectionalTitleIngestPayload = {
      schemeNumber: 'SS 200/2025',
      parentErfId: 'ERF-200',
      tenantId: TENANT_A,
      idempotencyKey: 'bad-pq-1',
      provenance: 'DEEDS_OFFICE_OFFICIAL',
      dataPayload: {
        scheme: {
          schemeNumber: 'SS 200/2025',
          name: 'BAD PQ SCHEME',
          parentErfId: 'ERF-200',
          totalSections: 2,
          totalFloorAreaSqm: 200,
          registrationDate: '2025-01-10',
          status: 'REGISTERED',
        },
        sections: [
          { sectionNumber: 1, floorAreaM2: 100, participationQuota: 0.5003, useType: 'residential' },
          { sectionNumber: 2, floorAreaM2: 100, participationQuota: 0.5002, useType: 'residential' },
        ],
      },
    };

    await assert.rejects(
      () => ingestService.ingestScheme(badPqPayload),
      (err: Error & { code?: string }) => err.code === 'PQ_SUM_INTEGRITY_VIOLATION',
    );

    // STA s32(1) proportionality violation: 120m² penthouse given 0.40 instead of 0.60
    const badPropPayload: SectionalTitleIngestPayload = {
      schemeNumber: 'SS 201/2025',
      parentErfId: 'ERF-201',
      tenantId: TENANT_A,
      idempotencyKey: 'bad-prop-1',
      provenance: 'DEEDS_OFFICE_OFFICIAL',
      dataPayload: {
        scheme: {
          schemeNumber: 'SS 201/2025',
          name: 'BAD PROP SCHEME',
          parentErfId: 'ERF-201',
          totalSections: 2,
          totalFloorAreaSqm: 200,
          registrationDate: '2025-01-10',
          status: 'REGISTERED',
        },
        sections: [
          { sectionNumber: 1, floorAreaM2: 80, participationQuota: 0.6, useType: 'residential' },
          { sectionNumber: 2, floorAreaM2: 120, participationQuota: 0.4, useType: 'residential' },
        ],
      },
    };

    await assert.rejects(
      () => ingestService.ingestScheme(badPropPayload),
      (err: Error & { code?: string }) => err.code === 'STA_S32_PROPORTIONALITY_VIOLATION',
    );

    // Explicit STA s32(4) altered-quota flag allows commercial/mixed-use schemes with altered PQs
    const commercialAlteredPayload: SectionalTitleIngestPayload = {
      ...badPropPayload,
      schemeNumber: 'SS 202/2025',
      parentErfId: 'ERF-202',
      idempotencyKey: 'commercial-s32-4',
      dataPayload: {
        scheme: {
          ...badPropPayload.dataPayload.scheme,
          schemeNumber: 'SS 202/2025',
          parentErfId: 'ERF-202',
          staS32_4AlteredQuota: true,
        },
        sections: [
          { sectionNumber: 1, floorAreaM2: 80, participationQuota: 0.6, useType: 'commercial' },
          { sectionNumber: 2, floorAreaM2: 120, participationQuota: 0.4, useType: 'retail' },
        ],
      },
    };
    const alteredRes = await ingestService.ingestScheme(commercialAlteredPayload);
    assert.equal(alteredRes.success, true);
  });

  it('4. Tenant isolation rejects system tenant writes and cross-tenant reads/collisions', async () => {
    const sysFixture = buildTheVergeDevFixture('system');
    await assert.rejects(
      () => ingestService.ingestScheme(sysFixture),
      (err: Error & { code?: string }) => err.code === 'TENANT_REQUIRED',
    );

    const tenantAFixture = buildTheVergeDevFixture(TENANT_A);
    await ingestService.ingestScheme(tenantAFixture);

    // Tenant B cannot see Tenant A's scheme
    const crossRead = await service.getSchemeByParentErf(SEA_POINT_DEMO_ERF, TENANT_B);
    assert.equal(crossRead.hasSectionalScheme, false);

    // Tenant B cannot overwrite Tenant A's scheme number
    const tenantBCollision = buildTheVergeDevFixture(TENANT_B);
    await assert.rejects(
      () => ingestService.ingestScheme(tenantBCollision),
      (err: Error & { code?: string }) => err.code === 'TENANT_MISMATCH',
    );
  });

  it('5. CoCT GV2025 + Deeds/CSOS reconciliation scrubs PII, populates GV2025 values, and leaves unmatched units PENDING', async () => {
    const syncResult = await syncReconciledScheme(
      {
        tenantId: TENANT_A,
        deedsPlan: {
          schemeNumber: 'SS 555/2024',
          name: 'ATLANTIC TERRACES',
          parentErfId: 'ERF-555',
          totalSections: 2,
          totalFloorAreaSqm: 200,
          registrationDate: '2024-05-01',
          status: 'REGISTERED',
          metadata: {
            // Forbidden PII keys must be stripped by scrubSectionalTitleFeed
            ownerName: 'Jane Doe',
            idNumber: '8001015009087',
          } as Record<string, unknown>,
          sections: [
            {
              sectionNumber: 1,
              doorNumber: 'Unit 1A',
              floorAreaM2: 100,
              participationQuota: 0.5,
              useType: 'residential',
              exclusiveUseAreas: [
                {
                  euaType: 'parking',
                  euaIdentifier: 'P1',
                  floorAreaM2: 15,
                  statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
                  notarialDeedNumber: 'SK 1234/2024',
                },
                {
                  euaType: 'storeroom',
                  euaIdentifier: 'S1',
                  floorAreaM2: 6,
                  // Unspecified origin must fail-closed to BODY_CORPORATE_RULE_UNRECORDED
                },
              ],
            },
            {
              sectionNumber: 2,
              doorNumber: 'Unit 2A',
              floorAreaM2: 100,
              participationQuota: 0.5,
              useType: 'residential',
              exclusiveUseAreas: [],
            },
          ],
        },
        csosMetadata: {
          schemeNumber: 'SS 555/2024',
          csosRegistrationNumber: 'CSOS/PR/24/WC/00555',
          bodyCorporateManagingAgent: 'Cape Body Corporate Admin',
        },
        coctRollRecords: [
          // Only Section 1 is present in CoCT GV2025 roll; Section 2 is unmatched
          {
            schemeNumber: 'SS 555/2024',
            sectionNumber: 1,
            valuationZar: 2_800_000,
            rollYear: 2025,
            rollType: 'GV2025',
          },
        ],
      },
      ingestService,
    );

    assert.equal(syncResult.reconciliation.matchedUnitCount, 1);
    assert.equal(syncResult.reconciliation.pendingUnitCount, 1);
    assert.deepEqual(syncResult.reconciliation.unmatchedSectionNumbers, [2]);

    const detail = await service.getUnitsByScheme(syncResult.ingestion.schemeId, {
      tenantId: TENANT_A,
    });
    assert.ok(detail);
    // POPIA PII stripped
    assert.equal((detail.scheme.metadata as Record<string, unknown>)?.ownerName, undefined);
    assert.equal((detail.scheme.metadata as Record<string, unknown>)?.idNumber, undefined);
    // CSOS metadata merged
    assert.equal(
      (detail.scheme.metadata as Record<string, unknown>)?.csos_registration_number,
      'CSOS/PR/24/WC/00555',
    );

    const [unit1, unit2] = detail.units;
    // Unit 1: verified GV2025 roll valuation & positive rates
    assert.equal(unit1.valuationZar, 2_800_000);
    assert.equal(unit1.municipalRollYear, 2025);
    assert.equal(unit1.valuationSource, 'COCT_GV2025_ROLL');
    assert.equal(unit1.ratesProvenance, 'PROVENANCE_MUNICIPAL_ROLL');
    assert.ok((unit1.monthlyRatesZar ?? 0) > 0);
    // EUA origins accurately preserved
    assert.equal(unit1.exclusiveUseAreas[0].statutoryOrigin, 'NOTARIAL_DEED_OF_CESSION');
    assert.equal(unit1.exclusiveUseAreas[1].statutoryOrigin, 'BODY_CORPORATE_RULE_UNRECORDED');

    // Unit 2: unmatched -> PENDING rates, ZERO parent-erf apportionment (MPRA s10(1))
    assert.equal(unit2.valuationZar, null);
    assert.equal(unit2.monthlyRatesZar, null);
    assert.equal(unit2.ratesEstimate, null);
    assert.equal(unit2.ratesProvenance, 'PENDING');

    // Standalone calculateUnitRates returns PENDING when unit valuation is null
    const pendingCalc = service.calculateUnitRates(null, 'Single Residential 1');
    assert.equal(pendingCalc.ratesProvenance, 'PENDING');
    assert.equal(pendingCalc.monthlyRatesZar, null);

    // STSMA disclaimer cites both s10(7)(a) Management Rules and s10(7)(b) Conduct Rules
    assert.ok(STSMA_EUA_DISCLAIMER.includes('10(7)(a)'));
    assert.ok(STSMA_EUA_DISCLAIMER.includes('10(7)(b)'));
    assert.ok(STSMA_EUA_DISCLAIMER.includes('Management Rules'));
    assert.ok(STSMA_EUA_DISCLAIMER.includes('Conduct Rules'));
  });

  it('6. Reconcile helper scrubs PII and prototype-polluting keys on unit-level metadata', () => {
    const poisonedMeta = JSON.parse(
      '{"buyerName":"Secret Buyer","email":"secret@example.com","wing":"North","__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2}}',
    ) as Record<string, unknown>;
    const { payload } = reconcileDeedsWithCoctGv2025({
      tenantId: TENANT_A,
      deedsPlan: {
        schemeNumber: 'SS 777/2025',
        name: 'CLEAN SCHEME',
        parentErfId: 'ERF-777',
        totalSections: 1,
        totalFloorAreaSqm: 100,
        registrationDate: '2025-01-01',
        status: 'REGISTERED',
        sections: [
          {
            sectionNumber: 1,
            floorAreaM2: 100,
            participationQuota: 1.0,
            useType: 'residential',
            metadata: poisonedMeta,
          },
        ],
      },
      coctRollRecords: [],
    });

    const meta = payload.dataPayload.sections[0].metadata as Record<string, unknown>;
    assert.equal(meta.buyerName, undefined);
    assert.equal(meta.email, undefined);
    assert.equal(meta.wing, 'North');
    assert.equal(Object.prototype.hasOwnProperty.call(meta, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(meta, 'constructor'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(meta, 'prototype'), false);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  });
});

describe('Static Production Wiring & Zero-Demo-Seeding Guardrails', () => {
  it('7. SectionalTitleStore.ts is deleted and no runtime demo seeding exists in AuthContext.tsx', () => {
    assert.equal(
      existsSync(new URL('../src/services/property/SectionalTitleStore.ts', import.meta.url)),
      false,
      'SectionalTitleStore.ts must be removed',
    );

    const authSrc = readRepoFile('src/contexts/AuthContext.tsx');
    assert.ok(!authSrc.includes('seedDemoForTenant'), 'AuthContext must never call seedDemoForTenant');
    assert.ok(!authSrc.includes('SectionalTitleStore'), 'AuthContext must not import SectionalTitleStore');
  });

  it('8. MapPage fetches live sectional title data from backend APIs and mounts SectionalUnitsLayer', () => {
    const mapSrc = readRepoFile('src/pages/app/MapPage.tsx');
    assert.ok(!mapSrc.includes('SectionalTitleStore'), 'MapPage must not import SectionalTitleStore');
    assert.ok(
      mapSrc.includes('/api/parcels/${encodeURIComponent(parcelKey)}/sectional-scheme'),
      'MapPage must fetch scheme summary from /api/parcels/:parcelId/sectional-scheme',
    );
    assert.ok(
      mapSrc.includes('/api/schemes/${encodeURIComponent(baseScheme.id)}/units'),
      'MapPage must fetch unit roster from /api/schemes/:schemeId/units',
    );
    assert.ok(mapSrc.includes('feature={drawerFeature}'), 'drawer must receive the enriched feature');
    assert.ok(mapSrc.includes('<SectionalUnitsLayer'), 'MapPage must mount the sectional units layer');
    assert.ok(
      mapSrc.includes("setRightDrawerTab('scheme-units'"),
      'marker click must open the drawer on the Scheme Units tab',
    );
  });

  it('9. SectionalUnitsTab listens for capewise:unit-selected and never hardcodes 100.00% Total PQ', () => {
    const tabSrc = readRepoFile('src/components/map/drawer/SectionalUnitsTab.tsx');
    assert.ok(
      tabSrc.includes("window.addEventListener('capewise:unit-selected'"),
      'SectionalUnitsTab must listen for map marker selection events',
    );
    assert.ok(
      tabSrc.includes("window.removeEventListener('capewise:unit-selected'"),
      'SectionalUnitsTab must clean up the listener on unmount',
    );
    assert.ok(!tabSrc.includes('>100.00%<'), 'SectionalUnitsTab must not hardcode Total PQ to 100.00%');
    assert.ok(tabSrc.includes('/api/schemes/'), 'SectionalUnitsTab must support live /api/schemes/:schemeId/units');
  });
});
