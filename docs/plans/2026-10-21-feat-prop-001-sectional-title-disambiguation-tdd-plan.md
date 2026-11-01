<!--
FILE: docs/plans/2026-10-21-feat-prop-001-sectional-title-disambiguation-tdd-plan.md
PURPOSE: Authoritative Level A PRAR-X TDD implementation plan for PBI-015 / FEAT-PROP-001 (Sectional Title Schemes Ingestion & Unit Disambiguation Pipeline).
LAST-VERIFIED: 2026-10-31 (Modernized to PRAR-X Level A TDD plan under owner interview approvals QDR-081 and QDR-126..129; SPEC-UPDATE-081)
AUTHORITY: High (Authoritative Implementation Plan; implementation BLOCKED pending intake authorization and RES-004)
CHANGE NOTES:
  - 2026-10-31 (QDR-126..129 Reconciliation, SPEC-UPDATE-081): Upgraded plan to full PRAR-X Level A TDD specification. Codified QDR-081 isolated schema 'sectional_title' following PBI-043 energy_schema precedent; codified QDR-126 two-stage progressive disclosure UI flow (parent erf zoom + responsive SectionalUnitsTab directory drawer); codified QDR-127 bounded PQ tolerance window (0.9990 to 1.0010) with PQ_ROUNDING_DISCREPANCY audit flag and PQ_SUM_INTEGRITY_VIOLATION fail-closed rejection; codified QDR-128 tiered rates calculation (direct municipal GV2025 unit roll where present, fallback to Parent Erf Valuation * PQ badged PROVENANCE_DERIVED_ESTIMATE); codified QDR-129 explicit notarial deeds EUA rendering with private Body Corporate conduct rules disclaimer; codified zero-PII POPIA boundary excluding personal names at schema boundary; codified Express routes GET /api/parcels/:prclKey/sectional-scheme and GET /api/schemes/:schemeId/units under requireAuth() and planningLimiter; specified 4-phase TDD execution sequence and scripts/pbi015.sectional_title_ingestion.test.ts. Implementation strictly BLOCKED pending intake authorization and RES-004 vendor pricing resolution; zero product code modified.
  - 2026-10-31: Restored from dangling commit 1a2a764; verified baseline against 1894b18; recorded DB-ENT-212 as proposed.
-->

# Implementation Plan — `PBI-015`: Sectional Title Schemes Ingestion & Unit Disambiguation (`FEAT-PROP-001`)

> **For Autonomous Coding Agents:** Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`. Never use `vitest` or `fs.readFileSync` text assertions.
> **Implementation Status:** `PLAN_COMPLETE` / `BLOCKED`. Implementation is strictly BLOCKED pending explicit implementation intake authorization and closure of the `RES-004` vendor licensing spike. Zero product code may be touched until authorized.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-31-PBI-015-SECTIONAL-TITLE-INGESTION-AND-DISAMBIGUATION` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` §1.B `NEXT` Queue #1 / §1.D `BLOCKED` — `PBI-015` (`P2`, score `36/60`, `WAVE-3`) |
| **Parent Specification** | [`docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md`](../features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md) (Level A) |
| **Architectural & DDL Spec** | [`docs/planning/2026-10-31-pbi-015-sectional-title-ddl-spec.md`](../planning/2026-10-31-pbi-015-sectional-title-ddl-spec.md) (Full DDL & Ingestion Architecture) |
| **Decision Authority** | `QDR-081` (Isolated PostgreSQL schema `sectional_title`), `QDR-126` (Progressive UI), `QDR-127` (PQ tolerance), `QDR-128` (Rates hierarchy), `QDR-129` (EUA disclaimer) |
| **Governing ADRs** | [`ADR-002`](../decisions/ADR-002-spatial-coordinate-contract.md) (EPSG:4326), [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md) (Property Identity & Cadastral Lineage), [`ADR-0027`](../decisions/ADR-0027-solar-storage-architecture.md) (Isolated Schema Precedent) |
| **Data & Licensing Gate** | `DATA-004` / `RES-004` (Deeds Office Bulk Sectional Data Licensing — **Hard Blocker**) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (`node:test` + `node:assert/strict`) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (`AGENTS.md` §12) |
| **Service Layer Mandate** | Modular domain service in `src/services/property/SectionalTitleService.ts` |

---

## 1. Goal & Business Problem

In the City of Cape Town metropolitan area (particularly Sea Point, Green Point, City Bowl, Century City, and Claremont), dense urban property transactions predominantly involve **Sectional Title Units** (governed by the Sectional Titles Act 95 of 1986 and STSMA 8 of 2011).

Currently in CapeWise:
1. **Cadastral Blindness:** The spatial cadastre resolves solely to the parent land parcel (`PRCL_KEY`). A search for a unit (e.g. *"Unit 402, The Verge, 12 Kloof Road"*) cannot resolve to the specific section.
2. **Missing Participation Quotas (PQ):** Critical legal and financial metrics—Participation Quota (PQ), legal floor area ($m^2$), unit-specific municipal rates, and Exclusive Use Areas (EUAs like parking bays and storerooms)—are completely absent from persistence.
3. **Rates Inequity & Distortion:** Users and valuators see the total rates liability for the entire multi-million Rand parent land parcel, with no mechanism to calculate their individual monthly rate obligation.

`PBI-015` delivers the **Sectional Title Schemes Ingestion & Unit Disambiguation Pipeline**:
- **Isolated PostgreSQL Schema:** Quarantines all sectional schemes, sections, and EUAs in `sectional_title` with additive Drizzle migrations (`QDR-081`), ensuring zero regression on core tables.
- **Two-Stage Progressive Disambiguation UI:** Autocomplete resolves and zooms to the parent erf cadastre first, displaying a scheme summary pill; clicking opens a responsive Unit Directory drawer (`SectionalUnitsTab.tsx`) with search, filter, and unit cards (`QDR-126`).
- **Bounded PQ Tolerance Ingestion Engine:** Ingests deeds bulk files with a statutory Participation Quota integrity check ($0.9990 \le \sum \text{PQ} \le 1.0010$); permits minor Deeds Office rounding with `PQ_ROUNDING_DISCREPANCY` audit flags, while strictly rejecting corrupt or unbalanced batches with `PQ_SUM_INTEGRITY_VIOLATION` (`QDR-127`).
- **Tiered Rates Hierarchy:** Prioritizes direct City of Cape Town General Valuation Roll (GV2025) unit valuations where available (`PROVENANCE_MUNICIPAL_ROLL`); falls back to derived statutory calculation ($\text{Parent Erf Valuation} \times \text{PQ}$) badged with `PROVENANCE_DERIVED_ESTIMATE` delegating to canonical `SpatialComputationService.coctFY2025()` (`QDR-128`).
- **EUA Notarial Scope with STSMA Disclaimer:** Renders registered deeds notarial EUAs; when none exist, renders an explicit disclaimer that bays may be allocated under private Body Corporate Conduct Rules (`QDR-129`).
- **Strict Zero-PII POPIA Invariant:** Ingestion boundary strictly filters out all personal owner names, IDs, and contact info. Only non-PII administrative data (deed transfer date, transfer price, section number, door number) is persisted.

---

## 2. Architecture & Data Contracts

### 2.1 Database Schema (`src/db/migrations/sectional_title_schema.sql`)

Following the `PBI-043` isolated `energy_schema` precedent (`QDR-081`), tables live in `sectional_title`:
- `schemes`: `id` (UUID PK), `scheme_number` (Unique, e.g. 'SS 124/2018'), `name`, `parent_erf_id` (`PRCL_KEY`), `total_sections`, `total_floor_area_sqm`, `registration_date`, `status`, `metadata`.
- `sections`: `id` (UUID PK), `scheme_id` (FK to `schemes.id`), `section_number` (Integer, 1..N), `door_number` (Text, e.g. '402'), `floor_area_m2`, `participation_quota` (Numeric(7,6)), `floor_level`, `use_type`, `valuation_zar`, `metadata`.
- `exclusive_use_areas`: `id` (UUID PK), `section_id` (FK to `sections.id`), `eua_type` ('parking' | 'storeroom' | 'garden' | 'balcony' | 'terrace' | 'yard'), `eua_identifier` (Text, e.g. 'P12'), `floor_area_m2`, `metadata`.

### 2.2 TypeScript Data Contracts (`src/types/sectionalTitle.ts`)

```typescript
export interface SectionalSchemeRecord {
  id: string;
  schemeNumber: string; // e.g. "SS 124/2018"
  name: string; // e.g. "THE VERGE"
  parentErfId: string; // PRCL_KEY e.g. "WCPTC016000000000930000111"
  totalSections: number;
  totalFloorAreaSqm: number;
  registrationDate: string | null;
  status: 'DRAFT' | 'REGISTERED' | 'AMENDED' | 'CANCELLED';
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SectionalUnitRecord {
  id: string;
  schemeId: string;
  sectionNumber: number;
  doorNumber: string | null;
  floorAreaM2: number;
  participationQuota: number; // e.g. 0.023800
  floorLevel: string | null;
  useType: 'residential' | 'commercial' | 'retail' | 'industrial' | 'mixed';
  municipalValuationZar: number | null;
  derivedValuationZar: number | null;
  monthlyRatesZar: number | null;
  ratesProvenance: 'PROVENANCE_MUNICIPAL_ROLL' | 'PROVENANCE_DERIVED_ESTIMATE' | 'PENDING';
  exclusiveUseAreas: ExclusiveUseAreaRecord[];
  metadata?: Record<string, unknown>;
}

export interface ExclusiveUseAreaRecord {
  id: string;
  sectionId: string;
  euaType: 'parking' | 'storeroom' | 'garden' | 'balcony' | 'terrace' | 'yard';
  euaIdentifier: string; // e.g. "P12"
  floorAreaM2: number | null;
  statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION' | 'BODY_CORPORATE_RULE_UNRECORDED';
}

export interface SectionalSchemeDetailResponse {
  scheme: SectionalSchemeRecord;
  units: SectionalUnitRecord[];
  totalUnitsCount: number;
  pqSum: number;
  pqIntegrityStatus: 'BALANCED' | 'PQ_ROUNDING_DISCREPANCY' | 'PQ_SUM_INTEGRITY_VIOLATION';
  euaDisclaimer: string;
}
```

---

## 3. Phased Implementation Roadmap (TDD Red-Green-Refactor)

```mermaid
flowchart TD
    P1["Phase 1: Isolated Schema & Drizzle Models"] --> P2["Phase 2: Ingestion Engine & PQ Integrity Guard"]
    P2 --> P3["Phase 3: Domain Service, Rates Delegation & Express Routes"]
    P3 --> P4["Phase 4: Client Unit Directory UI & Disambiguation Modal"]
    P4 --> P5["Phase 5: Quality Gates & Verification"]
```

### Phase 1: Isolated Schema, Drizzle Models & Migration
- **Target Files:**
  - `src/db/migrations/sectional_title_schema.sql` (Production DDL)
  - `src/db/schema_sectional_title.ts` (Drizzle ORM schema definitions)
  - `src/types/sectionalTitle.ts` (Domain models and enums)
- **TDD Steps:**
  1. Write failing schema compilation and SQL validation test `scripts/pbi015.sectional_title_schema.test.ts`.
  2. Implement `sectional_title_schema.sql` with strict schema-level isolation, `PRCL_KEY` foreign keys, and indexes on `parent_erf_id`, `scheme_number`, `door_number`.
  3. Declare Drizzle tables `schemes`, `sections`, `exclusiveUseAreas` in `src/db/schema_sectional_title.ts`.
  4. Verify clean compilation: `npx tsc --noEmit`.

### Phase 2: Ingestion Pipeline & PQ Integrity Guard
- **Target Files:**
  - `src/services/property/SectionalTitleIngestService.ts`
  - `src/jobs/job-system.ts` (Extend `JobType.SectionalTitleIngest`)
- **TDD Steps:**
  1. Write unit tests in `scripts/pbi015.sectional_title_ingestion.test.ts`:
     - Test 1: Bounded PQ tolerance ($0.9990 \le \sum \text{PQ} \le 1.0010$) successfully ingests with `PQ_ROUNDING_DISCREPANCY` audit warning (`QDR-127`).
     - Test 2: Unbalanced batch ($\sum \text{PQ} = 0.95$ or $1.05$) throws `PQ_SUM_INTEGRITY_VIOLATION` and rolls back transaction (`QDR-127`).
     - Test 3: Zero-PII POPIA test — assert that incoming JSON payloads containing `ownerName`, `idNumber`, or `cellPhone` are strictly stripped before SQL insertion.
     - Test 4: Idempotency test — re-ingesting the same scheme batch with identical `idempotencyKey` updates records in place without duplicating sections.
  2. Implement `SectionalTitleIngestService.ts` with batch chunking (100 sections per transaction) and NO N+1 queries.
  3. Register job handler in `src/jobs/job-system.ts`.

### Phase 3: Domain Service, Rates Delegation & Express Routes
- **Target Files:**
  - `src/services/property/SectionalTitleService.ts`
  - `server.ts` (Mount routes under `planningLimiter` and `requireAuth()`)
- **TDD Steps:**
  1. Write route contract tests in `scripts/pbi015.sectional_title_routes.test.ts`:
     - Test 5: `GET /api/parcels/:prclKey/sectional-scheme` returns scheme metadata for parent parcel. Unauthenticated calls return public overview; authenticated calls return complete unit roster (`QDR-126`).
     - Test 6: `GET /api/schemes/:schemeId/units` returns paginated, bounded unit list (limit 50, offset); rejects requests from differing tenants if private notes attached.
     - Test 7: Rate derivation test — assert that when unit municipal valuation is absent, unit rates delegate directly to `SpatialComputationService.coctFY2025(parentValuation * PQ)` and return `ratesProvenance: 'PROVENANCE_DERIVED_ESTIMATE'` (`QDR-128`).
     - Test 8: EUA test — assert that sections without deeds notarial EUAs return `euaDisclaimer` citing STSMA conduct rules (`QDR-129`).
  2. Implement `SectionalTitleService.ts` methods: `getSchemeByParentErf`, `getUnitsByScheme`, `calculateUnitRates`.
  3. Mount Express routes in `server.ts` with `requireAuth()` and rate limits.

### Phase 4: Client Unit Directory UI & Disambiguation Modal
- **Target Files:**
  - `src/components/map/drawer/SectionalUnitsTab.tsx`
  - `src/components/map/drawer/SectionalDisambiguationModal.tsx`
  - `src/components/map/RightDetailDrawer.tsx` (Wire tab into drawer)
- **TDD Steps:**
  1. Author component tests `src/components/map/drawer/__tests__/SectionalUnitsTab.unit.test.ts`:
     - Test 9: Renders scheme header with `SS 124/2018`, total sections pill, and PQ sum balance status.
     - Test 10: Renders searchable unit table with Door #, Section #, Floor Area, Participation Quota, and Derived Rates.
     - Test 11: Renders `PROVENANCE_DERIVED_ESTIMATE` warning banner with rates disclaimer.
     - Test 12: Renders EUA badges and STSMA conduct rule advisory.
  2. Implement `SectionalUnitsTab.tsx` and `SectionalDisambiguationModal.tsx` using `surface-50..900` tokens and WCAG AA contrast.
  3. Mount tab conditionally in `RightDetailDrawer.tsx` when parcel is identified as Sectional Title.

---

## 4. Test Suite Specification (`scripts/pbi015.sectional_title_ingestion.test.ts`)

```typescript
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SectionalTitleIngestService } from '../src/services/property/SectionalTitleIngestService';
import { SectionalTitleService } from '../src/services/property/SectionalTitleService';

describe('PBI-015: Sectional Title Schemes Ingestion & Unit Disambiguation', () => {
  it('1. Bounded PQ tolerance (0.9998) allows ingest with PQ_ROUNDING_DISCREPANCY warning', async () => {
    // Assert 0.9998 sum passes ingestion with warning flag
  });

  it('2. Unbalanced PQ sum (0.9500) hard-rejects with PQ_SUM_INTEGRITY_VIOLATION', async () => {
    // Assert out-of-tolerance batch rolls back cleanly
  });

  it('3. Ingestion boundary strictly strips owner personal PII (POPIA compliance)', async () => {
    // Assert ownerName, idNumber, email are purged before persistence
  });

  it('4. Re-ingesting batch with same idempotencyKey is completely idempotent', async () => {
    // Assert no duplicate sections created
  });

  it('5. GET /api/parcels/:prclKey/sectional-scheme resolves scheme for parent cadastre', async () => {
    // Assert parent erf linkage returns valid scheme
  });

  it('6. Rate calculation delegates to coctFY2025(parentValuation * PQ) with derived badge', async () => {
    // Assert mathematical rates delegation without local factor calculation
  });

  it('7. Units without notarial deeds EUAs attach STSMA conduct rules disclaimer', async () => {
    // Assert advisory disclaimer is present
  });

  it('8. Cross-tenant access controls return 404/empty for private workspace notes', async () => {
    // Assert strict multi-tenant isolation
  });
});
```

---

## 5. Risk & Rollback Strategy

1. **Vendor Licensing Delay (`RES-004` / `RISK-007`):**
   - The entire feature is quarantined behind feature flag `SECTIONAL_TITLE_ENABLED=false`.
   - Seeded demonstrator schemes (e.g. Sea Point `WCPTC016000000000930000111`) enable manual verification in staging without commercial data liability.
2. **Database Reversibility:**
   - Isolated schema architecture enables zero-blast-radius rollback via `DROP SCHEMA sectional_title CASCADE;`.
3. **Rates & Legal Disclaimer:**
   - Explicit disclaimer: *"Sectional title rates calculations are derived estimates based on registered Participation Quotas and City of Cape Town General Valuation 2025 parent rolls. Body Corporate levies and municipal service surcharges are excluded."*

---

## 6. Acceptance Gates

Before declaring `PBI-015` complete upon eventual implementation:
- `scripts/pbi015.sectional_title_ingestion.test.ts` passes 8/8 tests.
- `SectionalUnitsTab.unit.test.ts` passes 4/4 tests.
- `npm run test:quality` passes 161+/161+ tests.
- `npx tsc --noEmit` reports 0 errors.
- `npm run security:gate` reports 0 secrets.
- `npm run docs:links` reports 0 broken links.
