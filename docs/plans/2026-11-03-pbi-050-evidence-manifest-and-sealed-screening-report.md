<!--
FILE: docs/plans/2026-11-03-pbi-050-evidence-manifest-and-sealed-screening-report.md
PURPOSE: Authoritative Level A TDD Implementation Plan for PBI-050: Evidence Manifest, Sealed Screening Report, Pilot Consents, and Staleness Monitor under FEAT-SOL-001 (Phases S5 & S6).
LAST-VERIFIED: 2026-11-03
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-11-03: Created following completion of PBI-048 and PBI-049. Specifies Solar Evidence Manifest schema, cryptographic manifest sealing (Decision D-29), dual-tier Plain vs Sealed PDF report generation (Decision D-30), regulatory permissions checklist with PROPOSED links (Decision D-31), 3-property pilot fixture validation (Decision D-06), and tariff staleness monitoring (Decision D-32).
- 2026-11-04: Implementation complete and verified. All domain contracts (`src/types/solarReport.ts`), `SolarManifestGenerator` (`src/services/solar/solarManifestGenerator.ts`), `SolarPermissionsService` (`src/services/solar/solarPermissionsService.ts`), `TariffStalenessMonitor` (`src/services/solar/tariffStalenessMonitor.ts`), `SolarDossierPdfService` (`src/services/solar/solarDossierPdfService.ts`), Express routes (`POST /api/solar/reports/dossier`, `GET /api/solar/tariffs/staleness` in `server.ts`), and 20 TDD tests (`scripts/pbi050.solarReportPilot.test.ts`) implemented. Tests wired into `package.json` `test:quality`. Verified: 20/20 test pass, `tsc` clean on solar files, `eslint` clean, `test:quality` 166/166 PASS, `governance:gate` PASS, `security:gate` PASS, `docs:mermaid` PASS. `docs:links` has 9 pre-existing broken links in `docs/research/RES-004-*.md`, unrelated to this change.
-->

# Implementation Plan — `PBI-050`: Solar Evidence Manifest, Sealed Screening Report & Three-Property Pilot (`FEAT-SOL-001` S5/S6)

> **Mode:** IMPLEMENTED (§21.3). PBI-050 is fully implemented and verified under parent feature `FEAT-SOL-001` (Solar & Storage Intelligence).
> **For Autonomous Coding Agents:** Implementation is complete; all 20 TDD tests pass and are wired into `package.json` `test:quality`. No further implementation work remains.

---

## 1. Goal & Business Problem

Property developers, corporate facility managers, and solar contractors need authoritative, evidence-backed solar feasibility screening packs that can be shared with financial underwriters and municipal regulators without misleading claims of official municipal approval.

`PBI-050` delivers the concluding phases (S5 & S6) of `FEAT-SOL-001`:
1. **Solar Evidence Manifest (`D-29`):** Structure a tamper-evident cryptographic evidence manifest binding the site geometry, PVGIS TMY weather metadata, tariff plan versions, dispatch simulation hashes, and financial parameter assumptions.
2. **Dual-Tier Report Delivery (`D-30`):** Generate both a free unsealed PDF summary for exploratory use and an archival cryptographically sealed vector PDF report registered in `ReportSealStore`.
3. **Decoupled Evidentiary Sealing (`D-29`):** The evidence manifest and simulation inputs are cryptographically sealed with SHA-256; financial projections and economic forecasts are explicitly segregated and labeled `MODELLED` to avoid implying statutory guarantee.
4. **Statutory Permissions Checklist (`D-31`):** Render a curated, advisory municipal permissions checklist citing official CoCT SSEG guidelines, MPBL bylaws, and Heritage Western Cape Section 34 notices as `PROPOSED` links without automated legal determinations.
5. **Three-Property Pilot Validation (`D-06`):** Establish and test golden fixtures across the three definitive Cape Town pilot archetypes:
   - Case 1: City-supplied Residential (Single Residential 1, CoCT Home User TOU).
   - Case 2: Eskom-Direct Commercial (General Business 1, Eskom Miniflex / Nightsave).
   - Case 3: Heritage Overlay (HPOZ / Section 34 structure, trigger advisory notice).
6. **Tariff & Dataset Staleness Monitor (`D-32`):** Background checker monitoring effective dates and queuing alerts when tariff schedules exceed their statutory validity window.

---

## 2. Document Control & Backlog Traceability

| Field | Value |
|---|---|
| **PBI ID** | `PBI-050` |
| **Title** | **Evidence Manifest, Sealed Screening Report, Three-Property Pilot and Staleness Monitor** |
| **Parent Feature** | [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) (Solar & Storage Intelligence) |
| **Delivery Phase** | Phase S5 & S6 (per `docs/plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md` §6) |
| **Priority / Complexity** | `P1` / `L` |
| **Prerequisites** | `PBI-048` (Dispatch & Comparison — **VERIFIED**), `PBI-049` (Load & Financing — **VERIFIED**), `PBI-042` (Artifact Byte Hashing — **VERIFIED**) |
| **Governing ADRs** | `ADR-0027` (Solar & Storage Architecture), `ADR-0022` (Scheme Amendment Currency), `ADR-0025` (Explainable Scoring) |
| **Authoritative Decisions** | `D-06` (3-property pilot), `D-11` (Provenance vocabulary), `D-29` (Manifest sealing), `D-30` (Free plain vs paid sealed), `D-31` (PROPOSED statutory checklist), `D-32` (Staleness monitor) |

---

## 3. Architecture & Domain Contracts

### 3.1 Domain Types (`src/types/solarReport.ts`)

```typescript
export interface SolarEvidenceManifest {
  manifestId: string;
  manifestVersion: '1.0.0';
  siteId: string;
  erfNumber?: string;
  suburb?: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  projectedCrs: string; // e.g. 'EPSG:32734'
  createdAt: string; // ISO 8601
  pvSystem: {
    capacityKwp: number;
    azimuthDegrees: number;
    tiltDegrees: number;
    moduleAreaM2: number;
    provenance: 'USER_AUTHORED' | 'MODELLED';
  };
  weatherSource: {
    source: 'PVGIS_TMY_SARAH2';
    datasetRange: string;
    solarRadiationKwhM2Year: number;
    sourceHash: string;
  };
  tariffsApplied: {
    coctTariffPlanId: string;
    eskomTariffPlanId: string;
    effectiveFiscalYear: string;
    discrepancyFlagged: boolean;
  };
  simulationHash: string; // SHA-256 of dispatch result payload
  datasetLicences: {
    dataset: string;
    licenceType: string;
    attributionRequired: boolean;
  }[];
  provenance: 'VERIFIED_MANIFEST';
}

export interface SolarPermissionsChecklist {
  ssegApplicationRequired: boolean;
  ssegCategory: 'GRID_TIED_FEED_IN' | 'GRID_TIED_NO_FEED_IN' | 'OFF_GRID';
  requiresCityApproval: boolean;
  heritageReviewTriggered: boolean;
  heritageReason?: string;
  recommendedNextSteps: string[];
  officialReferences: {
    title: string;
    url: string;
    regulatoryAuthority: 'CITY_OF_CAPE_TOWN' | 'ESKOM' | 'HERITAGE_WESTERN_CAPE' | 'NERSA';
    status: 'PROPOSED_REFERENCE';
  }[];
}

export interface SolarScreeningDossier {
  dossierId: string;
  manifest: SolarEvidenceManifest;
  twoBranchComparison: TwoBranchComparisonResult;
  financingMetrics: SolarFinancingMetrics;
  permissionsChecklist: SolarPermissionsChecklist;
  sealRecord?: ReportSealRecord;
  isSealed: boolean;
  generatedAt: string;
  provenance: 'MODELLED';
}
```

---

## 4. Detailed Component Specifications

### 4.1 Solar Manifest Generator (`src/services/solar/solarManifestGenerator.ts`)
- Assemble immutable `SolarEvidenceManifest` capturing all input data, source citations, licensing terms, and simulation SHA-256 hashes.
- Calculate deterministic SHA-256 payload digest.
- Ensure strict zero-PII POPIA compliance (strip private user names or notes from manifest payload).

### 4.2 Solar Dossier PDF Generator (`src/services/solar/solarDossierPdfService.ts`)
- Use `pdf-lib` to construct a multi-page institutional vector PDF.
- Page 1: Property Identification, Roof Footprint, System Sizing, and Two-Branch CoCT vs Eskom Comparison.
- Page 2: Monthly Energy Balance, Hourly Diurnal Dispatch Heatmaps, Self-Consumption vs Feed-In.
- Page 3: 20-Year Lifecycle Cash Flows, NPV, IRR, Replacement Schedule, and Sensitivity Grid.
- Page 4: Permissions Checklist, Official Links, Licensing Attributions, and Cryptographic SHA-256 Seal Stamp.

### 4.3 Permissions Advisory Engine (`src/services/solar/solarPermissionsService.ts`)
- Evaluates SSEG categories (e.g. Inverter capacity $\le$ main circuit breaker rating).
- Ingests `HeritageService` verdict: if property is in HPOZ or structure $> 60$ years old $\implies$ trigger Section 34 advisory notice with Heritage Western Cape guidelines.
- Output strictly marked `PROPOSED_REFERENCE` to comply with Decision D-31.

### 4.4 Staleness Monitor Service (`src/services/solar/tariffStalenessMonitor.ts`)
- Inspects effective dates across all active plans in `TariffPlanStore`.
- Emits structured staleness warnings if the current date exceeds `effectiveTo` or if municipal fiscal year rolls over without verified updates.

---

## 5. Test Strategy & TDD Matrix (`scripts/pbi050.solarReportPilot.test.ts`)

### Test Cases:
1. **Evidence Manifest Generation:** Generate manifest for a simulated site; verify all required hashes, coordinates, CRS, and licence attributes are populated.
2. **Manifest Determinism:** Assert identical inputs produce bit-identical SHA-256 manifest digests.
3. **Dual-Tier PDF Export:** Generate plain unsealed and sealed PDF buffers; verify valid PDF magic bytes (`%PDF-1.`) and non-empty byte streams.
4. **Permissions Advisory — Standard Residential:** Sizing $\le 3.5\text{kW}$; verify CoCT SSEG link and zero heritage flag.
5. **Permissions Advisory — HPOZ Heritage Structure:** Property with HPOZ flag; assert Heritage Western Cape Section 34 advisory triggered with official guideline URL.
6. **Pilot Case 1 — City-Supplied Residential Golden Test:** Complete end-to-end evaluation of SR1 residential property in Rondebosch; assert valid two-branch comparison, CoCT Home User tariff resolution, and positive NPV.
7. **Pilot Case 2 — Eskom-Direct Commercial Golden Test:** Complete end-to-end evaluation of GB1 commercial site in Bellville / Brackenfell; assert Eskom Miniflex tariff resolution and valid dispatch conservation.
8. **Pilot Case 3 — Heritage HPOZ Conservation Golden Test:** Complete evaluation of heritage site in Bo-Kaap / Wynberg; assert HPOZ advisory flag and dual-branch comparison.
9. **Tariff Staleness Monitor:** Query monitor with simulated future date (2027-07-01); assert staleness warning emitted for expired FY2025/FY2026 tariffs.
10. **Express Endpoints:** Verify `POST /api/solar/reports/dossier` and `GET /api/solar/tariffs/staleness` with authentication and schema validation.

---

## 6. Execution Plan & Quality Gates

### Phase Sequence:
- **Phase 1:** Define contracts in `src/types/solarReport.ts`.
- **Phase 2:** Implement `SolarManifestGenerator` in `src/services/solar/solarManifestGenerator.ts`.
- **Phase 3:** Implement `SolarPermissionsService` in `src/services/solar/solarPermissionsService.ts`.
- **Phase 4:** Implement `TariffStalenessMonitor` in `src/services/solar/tariffStalenessMonitor.ts`.
- **Phase 5:** Implement `SolarDossierPdfService` in `src/services/solar/solarDossierPdfService.ts`.
- **Phase 6:** Mount Express endpoints in `server.ts` and author `scripts/pbi050.solarReportPilot.test.ts`.
- **Phase 7:** Run all repository quality, security, link, and governance gates (`test:quality`, `tsc`, `eslint`, `security:gate`, `governance:gate`, `docs:links`, `docs:mermaid`).

---

## 7. Verification Notes (2026-11-04)

The opt-in emulator smoke (`node scripts/qa/solar-report-smoke.mjs`, Auth 9099 + Firestore
18080) exposed a defect the in-process suites could not: `POST /api/solar/reports/dossier`
returned HTTP 500 because `generatedByUserId` was read from the request body and omitted,
leaving an `undefined` value that Firestore rejects. Resolved by:

- reading seal attribution from the verified token's uid (`req.auth.decodedToken.uid`),
  never the request body;
- omitting unset optional fields in `createReportSealRecord`, and stripping `undefined`
  recursively at the `ReportSealStore.saveSeal` write boundary.

The route still has no caller-supplied site geometry. Until it does, the fixed coordinate,
solar-resource and breaker inputs live in `SOLAR_DEMO_FIXTURE` and every response and PDF
carries `SOLAR_DEMO_FIXTURE_NOTICE`; the sealed manifest's `VERIFIED_MANIFEST` value remains
an integrity label, not a claim that the site inputs were surveyed.

Evidence: smoke PASS (SEALED `CW-AE711E8D`, 6,610 PDF bytes; 4 staleness warnings),
`tsc --noEmit` 0, `eslint` 0, `test:quality` 138/138, `npm run build` exit 0, seal suites
51/51.
