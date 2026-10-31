<!--
FILE: docs/plans/2026-10-30-feat-plan-002-heritage-overlay-screener-tdd-plan.md
PURPOSE: TDD implementation plan for FEAT-PLAN-002 (Heritage Protection Overlay (HPOZ) & Section 34 Screener, PBI-013). Draft only — NOT implementation-authorized.
LAST-VERIFIED: 2026-10-30 (static evidence pass against master `7ce0d0f`; heritage engine and UI surfaces exist over a hardcoded five-feature dataset, DATA-006 ingest and structure-age source do not)
AUTHORITY: Medium (PLAN_DRAFT — requires §11 Tier-2 approval + DATA-006/RES-007 closure before any code change)
CHANGE NOTES:
  - 2026-10-30: Initial PLAN_DRAFT. Authored because `SPEC-UPDATE-037` recorded six plan-coverage artifacts but only five were ever written; this feature's plan was the missing one. Baseline established by a read-only audit at `7ce0d0f`. Records that the feature is PARTIALLY_IMPLEMENTED over hand-authored geometry, not unimplemented.
  - 2026-10-31 (QDR-083 Reconciliation): Confirmed tri-state verdict model (TRIGGERED inside HPOZ, BUFFER_PROXIMITY within 50m, OUTSIDE_MAPPED_HPOZ with mandatory Section 34 NHRA caveat; no 'Clear' badge permitted) and shared corrections registry compliance (Patterns 1-6).
  - 2026-10-31: Re-verified all §B source citations against baseline `1894b18` on branch `feat/recover-pbi013-heritage`. Corrected drifted line references (HeritageService checkHeritageStatus :79→:22, coctHeritageBoundaries Grade :52→:12, mapLayerRegistry import :108→:107 and alias resolution :1282→:1312/:1312-1316→:1319-1323, StatutoryHardBlockerService §34 :104-135→:115-145, PlanningScreeningService NHRA-HERITAGE-04 :227-254→:228-245, PropertyPDFReport heritage render :395-415→:399-404, HeritagePage hardcoded result :63-83→:65-74 and screening :104-139→:105-130, MapPage.tsx :5304→:5400, ActiveVectorLayer.tsx :77→:76, geminiService.ts scrubParcelData :122→:31, job-system.ts JobType :118→:39). `scrubParcelData` already at :31-33 at this baseline (consistent with PBI-015 plan). `DB-ENT-212` not referenced by this plan. No task, acceptance criterion, or authorization changed; plan remains `PLAN_DRAFT` behind `DATA-006`/`RES-007`.
-->

# TDD Implementation Plan — `FEAT-PLAN-002`: Heritage Protection Overlay (HPOZ) & Section 34 Screener

> **Backlog Work Item:** `PBI-013` (Wave 3)
> **Plan Status:** `PLAN_DRAFT` — explicitly **NOT implementation-authorized**. Execution requires the §11 Tier-2 interactive approval gate plus closure of the `DATA-006` / `RES-007` gates in §C.
> **Test Harness (EXISTING):** `npx tsx scripts/test-planning-heritage.ts` — currently `215 Passed, 0 Failed` at `7ce0d0f`, but **not registered in `package.json`** and not part of any CI gate. This plan extends that script rather than creating a parallel harness.

---

## A. Identity & Authority

- **Canonical Specification:** [`docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md`](../features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md) — Status `PROPOSED`, Spec Level **B** (Feature Brief), P2. Owner: Town Planning Architect / Legal Regulatory Analyst.
- **Prerequisite Clearance Specification:** [`docs/planning/2026-10-31-pbi-013-heritage-prerequisite-spec.md`](../planning/2026-10-31-pbi-013-heritage-prerequisite-spec.md) (Codified QDR-083 tri-state verdict model, Section 34 NHRA 60-year structure protection notice, DATA-006 CoCT Open Data ETL pipeline + PostGIS schema, RES-007 HWC RFI & legal safe-harbor disclaimers).
- **Requirements family:** `CW-PLN-004` (Heritage Conservation Management). Related: `PBI-013`, `DATA-006` (CoCT HPOZ layer & provincial heritage register), `RES-007` (HWC structure-age access), `FEAT-REP-001` (dossier consumer, spec §2).
- **Wave:** `WAVE-3`. Queue position: §1.C `RESEARCH FIRST` (`15-NEXT-WORK-QUEUE.md`).
- **ADRs:** [`ADR-002`](../decisions/ADR-002-spatial-coordinate-contract.md) (EPSG:4326 interchange boundary, Null-Island rejection).
- **Portfolio boundary (spec, "Portfolio disposition — 2026-10-15"):** HPOZ membership, heritage grading and reliable structure age are **separate evidence fields**. Cadastre registration date is not construction year. Unknown age remains unknown. **Outside a mapped HPOZ is not heritage-clear.** A 60-year flag is a review prompt, not a permit determination.
- **Authority limit:** documentation approval is neither implementation nor charging authority.

---

## B. Current Implementation State (verified 2026-10-30 by static inspection at `7ce0d0f`)

1. **A real spatial engine exists (FACT):**
   - `src/services/planning/HeritageService.ts:71` — `HeritageService` class; `:22` — `checkHeritageStatus`; `:59` — status union `'inside' | 'buffer_50m' | 'clear' | 'unknown'`.
   - `:163-166` — 50 m proximity buffer evaluation, emitting `buffer_50m` with a gazette-citing `provenanceNote` (`:174`).
   - `src/services/planning/HeritageService.ts` is the correct extension point; it is already consumed and unit-exercised.
2. **The dataset behind it is hand-authored, not ingested (FACT):**
   - `src/data/coctHeritageBoundaries.ts` — five features only (Bo-Kaap, and four further HPOZ rectangles), with hand-simplified axis-aligned geometry. Import at `src/registry/mapLayerRegistry.ts:107`, bound at `:534` and `:550`; alias resolution at `:1312` (`resolveCanonicalId`) and `:1319-1323` (`getLayer`).
   - `src/services/planning/DatasetAdapterService.ts:371` — `case 'coct_heritage_inventory'` returns one synthetic rectangle. Declared at `src/types/dataset-registry.ts:274`.
   - No fetch, no ingest script, no source connector. **`DATA-006` is a declared dataset with a synthetic adapter.**
3. **Heritage grading is split across two incompatible vocabularies (FACT):**
   - `src/data/coctHeritageBoundaries.ts:12` — `'Grade 1' | 'Grade 2' | 'Grade 3A' | 'Grade 3B'`. Spec §3 requires Grade I, II, IIIA, IIIB, **IIIC**, **Not Conservation-Worthy** — six values, of which only four exist here, in a different notation.
   - `src/pages/app/HeritagePage.tsx:43` declares a third vocabulary (`Grade IIIC`, `Not Graded`) but only ever assigns `Grade IIIB`/`Not Graded` from a suburb-name heuristic (`:122`).
4. **Structure age does not exist as a field (FACT):** no structure-age source, fetch, or populated field anywhere in tree. `yearBuilt?: number` is declared once (`src/types/capewise.ts:306`) and never assigned. Every §34 trigger today is a caller-supplied boolean: `src/services/permitwise/StatutoryHardBlockerService.ts:50`, `src/types/planning.ts:74` (`hasHeritageStructure`). **`RES-007` remains open.**
5. **Section 34 surfaces exist but are flag-driven (FACT):**
   - `src/services/permitwise/StatutoryHardBlockerService.ts:115-145` — §34 structure-age blocker gated on `isStructureAge60Plus` / `structureAgeYears >= 60` supplied by the caller; §27 fatal blocker at `:90-110`.
   - `src/services/planning/PlanningScreeningService.ts:228-245` — rule `NHRA-HERITAGE-04`, gated on `proposal.hasHeritageStructure || parcel.isHeritage`.
   - These are **two parallel heritage implementations** keyed on flags, neither calling `HeritageService`. Reuse must consolidate, not add a third.
6. **Dossier section is already wired (FACT, source-level):** `src/services/dossierModel.ts:403` (`buildPlanningSection`, `safeCheckHeritage` at `:448`), rendered at `src/components/report/PropertyPDFReport.tsx:399-404`, fed by `server.ts:6924`.
7. **The flagship screen is a demo, and the map layer is unreachable after canonicalisation (FACT):**
   - `src/pages/app/HeritagePage.tsx:65-74` — hardcoded initial result (Bo-Kaap, "Grade IIIA", 2026-09-15 `verifiedAt`). Screening at `:105-130` is suburb-name matching plus an area threshold. Not in the sidebar nav.
   - `src/pages/app/MapPage.tsx:5400` gates the heritage render on `activeLayers.includes('heritage_protection_overlay')`, but `activeLayers` is canonicalised to `heritage_protection` (`src/registry/mapLayerRegistry.ts:522-523`, alias resolution `:1312` (`resolveCanonicalId`) and `:1319-1323` (`getLayer`); `src/hooks/useMapSessionPersistence.ts:93-95`). **The gate cannot match the canonical id.** The only component listing the canonical id, `src/components/map/ActiveVectorLayer.tsx:76`, has no importers.
   - `src/components/property/ParcelOverlaysList.tsx:103-108` labels the layer `DEMO · overlay not yet live-joined` — an accurate first-party admission.
8. **NOT FOUND in tree (2026-10-30):** any heritage table or migration (`src/db/` has no heritage reference; `src/db/migrations/` contains only `energy_schema.sql`); any `/api/planning/heritage*` route; any heritage tool in `src/agent-core/` or `src/mcp/`; any e2e coverage (`e2e-verification/` has no heritage match).

---

## C. Preconditions, Blockers, Data & Privacy

- **BLOCKER (open) — `DATA-006` HPOZ layer:** the five in-tree polygons are hand-authored approximations with gazette citations but no verified lineage. No boundary may be presented as promulgated until the layer is ingested, versioned and extent-qualified. `docs/product/capability-map.md` currently overclaims that HPOZ boundaries "display accurately" — this plan treats that claim as unverified.
- **BLOCKER (open) — `RES-007` structure age:** HWC structure-age access is unresolved. Section 34 applicability cannot be computed from any in-tree source. **Cadastre registration date must never be substituted** (spec, portfolio boundary).
- **Legal wording gate:** the spec requires qualified review of trigger wording. The ship-blocking string "Section 34 Trigger: … HWC Demolition Permit Required" (spec §3) must not be rendered as a determination until that review is recorded. Until then the §34 output is a review prompt.
- **Decisions required before implementation:** whether `HeritageService` becomes the single heritage authority (recommended — it already has geometry logic others lack) with `PlanningScreeningService` and `StatutoryHardBlockerService` delegating to it; storage for an ingested layer (Drizzle + GiST, per §B database baseline) versus a versioned GeoJSON module.
- **Privacy:** heritage screening consumes parcel geometry and tenant context only; no owner PII. Any AI-summarised heritage output passes `scrubParcelData` (`src/services/geminiService.ts:31`) first.
- **Two defects are fixable without the data blockers** (still require their own task authorization — listed here so they are not rediscovered as new work):
  - **C.1 Map layer gate:** the alias-vs-canonical mismatch in §B.7 renders the heritage layer unreachable. Fix is a one-line canonical id change plus a regression assertion; no dataset dependency.
  - **C.2 Unregistered test script:** `scripts/test-planning-heritage.ts` passes 215/215 but runs in no gate. `SPEC-UPDATE-037`-class defect: a green script that CI never executes proves nothing on merge.

---

## D. Target Design (PROPOSED unless cited as existing)

1. **Verdict model:** `HeritageVerdict = INSIDE_MAPPED_HPOZ | WITHIN_50M_BUFFER | OUTSIDE_MAPPED_EXTENT | UNKNOWN_COVERAGE | REVIEW_REQUIRED`, each carrying `datasetId`, `datasetVersionDate`, `retrievedAt` and the named overlay in the user-facing string. `HeritageService`'s existing `inside | buffer_50m | clear | unknown` maps onto this; `clear` becomes `OUTSIDE_MAPPED_EXTENT` so it can never read as heritage-clear.
2. **Grading:** one enum with the spec's six values. A grading value is emitted only when the ingested record carries one; otherwise `unknown`, never a default and never inferred from suburb.
3. **Structure age:** a distinct nullable field with explicit provenance (`source`, `retrievedAt`, `confidence`). Absent age yields `UNKNOWN` — never `0`, never cadastre year. If `RES-007` produces no licensed source, the §34 capability ships as a manual user-input review prompt with `source: 'user-entered'`, mirroring the `FEAT-PROP-001` fallback pattern.
4. **Consolidation:** `HeritageService` becomes the single geometry authority. `PlanningScreeningService` and `StatutoryHardBlockerService` delegate to it instead of consuming independent flags. No fourth implementation.
5. **Ingestion:** replace the `DatasetAdapterService.ts:371` synthetic adapter with a versioned ingest job; extend `JobType` (`src/jobs/job-system.ts:39`) rather than adding a scheduler. Bounded batch upsert, `idempotencyKey`, GiST index on geometry.
6. **Surfaces:** extend the existing dossier section (`dossierModel.ts:403`) rather than adding a report path; expose verdicts through one authenticated planning route; make `HeritagePage` read the same service the drawer reads, deleting the suburb heuristic and the hardcoded initial result.
7. **Geometry invariants:** EPSG:4326 `[lng, lat]` at every boundary; Null-Island `[0,0]` rejected; topology validated before intersection; sliver epsilon per house precedent to avoid boundary false-negatives.

```mermaid
flowchart TD
    A["Parcel geometry EPSG:4326, Null-Island rejected"] --> B["Resolve HPOZ layer version and extent"]
    B --> C{"Parcel inside published extent?"}
    C -- "No" --> D["OUTSIDE_MAPPED_EXTENT: name the overlay and say it is not heritage-clear"]
    C -- "Yes" --> E["HeritageService point-in-polygon + 50m buffer"]
    E --> F{"Membership result"}
    F -- "Inside" --> G["INSIDE_MAPPED_HPOZ with grade if recorded"]
    F -- "Within buffer" --> H["WITHIN_50M_BUFFER: advisory"]
    F -- "Boundary touch or unknown accuracy" --> I["REVIEW_REQUIRED"]
    F -- "Empty within coverage" --> D
    G --> J["Structure age: recorded, user-entered, or UNKNOWN"]
    H --> J
    I --> J
    J --> K["Advisory output, no permit determination"]
```

---

## E. TDD Plan

**First failing test:** `checkHeritageVerdict(parcelInsidePublishedHpoz)` returns `INSIDE_MAPPED_HPOZ` carrying `datasetId` and `datasetVersionDate`. **Expected failure:** the verdict model does not exist — the import fails, proving the test targets new behaviour. The existing `HeritageService.checkHeritageStatus` keeps passing unchanged throughout T0–T2.

| Layer | Test focus | Assertion sketch |
|---|---|---|
| Unit | Tri-state separation | Outside extent → `OUTSIDE_MAPPED_EXTENT`, and the string never contains "clear" or "not heritage"; inside extent with no intersection → the same state naming the overlay; the two are never interchangeable |
| Unit | Grading fidelity | All six spec grades round-trip; a record without a grade yields `unknown`; a suburb-name input can never produce a grade |
| Unit | Structure age | Missing age → `UNKNOWN`; cadastre date supplied as age is rejected; user-entered age carries `source: 'user-entered'` |
| Unit | Buffer semantics | 50 m boundary case returns `WITHIN_50M_BUFFER`, not `INSIDE`; a 60 m case returns `OUTSIDE_MAPPED_EXTENT` |
| Unit | No-permit-determination language | Every output string matches an advisory allowlist; "permit required", "approved", "compliant", "heritage-clear" asserted absent |
| Integration | Consolidation | `PlanningScreeningService` and `StatutoryHardBlockerService` delegate to `HeritageService`; a spy asserts no independent geometry or flag path remains |
| Integration | Route contract | One authenticated planning route returns bounded verdicts; unauthenticated rejected; malformed id rejected |
| Integration | Batch lookups | One bounded query per parcel (NO N+1); query count independent of overlay count |
| Security | Tenant isolation | Cached verdicts scoped by `tenantId`; tenant A cannot read tenant B entries |
| GIS accuracy | Coordinate + topology | Fixtures in EPSG:4326 `[lng, lat]`; `[0,0]` rejected with a structured error; invalid topology rejected before intersection; intersect area sanity-checked against parcel area |
| Regression | Map layer reachability (C.1) | `heritage_protection` canonical id produces a mounted layer; the alias form resolves to the same layer |

**Regression home:** extend `scripts/test-planning-heritage.ts` and register it in `package.json` so a gate actually runs it (C.2). Spatial invariants additionally covered by `src/services/planning/capewise-quality.regression.test.ts` (buffer/geometry section).

### Execution sequencing (PROPOSED)

| Task | Deliverable | Verification |
|---|---|---|
| T0 | Contract freeze: verdict enum, six-value grading enum, nullable age with provenance | `npx tsc --noEmit` green with new types only |
| T1 | First failing test committed into `scripts/test-planning-heritage.ts` | `npx tsx scripts/test-planning-heritage.ts` fails on missing verdict model |
| T2 | Verdict + grading + age semantics over fixtures; delete the suburb heuristic and hardcoded initial result | Tri-state, grading, age and buffer rows green |
| T2a | **(no data dependency)** Fix the alias/canonical gate in `MapPage.tsx:5304`; assert layer reachability | Regression row green |
| T2b | **(no data dependency)** Register `scripts/test-planning-heritage.ts` in `package.json` and the §11 gate list | `npm run <new-script>` green; phantom-script gate still passes |
| T3 | Consolidate `PlanningScreeningService` + `StatutoryHardBlockerService` onto `HeritageService` | Consolidation row green; existing planning tests unaffected |
| T4 | `DATA-006` ingest job replacing the `DatasetAdapterService:371` synthetic adapter; GiST index; versioned layer | Ingest idempotency + NO N+1 rows green |
| T5 | Route + dossier section update; advisory-wording sweep across every heritage string | Route + no-permit-determination rows green |
| T6 | Docs pass + full §11 gate list | Gate output pasted in the PR |

### Repo-invariant checklist (applies to every task above)

- EPSG:4326 `[lng, lat]` at every GeoJSON/JSON interchange boundary; projected upstream data explicitly transformed.
- Null-Island `[0, 0]` rejection before any buffer/intersection computation.
- **No heritage-clear inference.** Absence of a mapped overlay is never a negative finding.
- **No permit determination.** §34 output stays a review prompt until legal wording review is recorded.
- **Cadastre date is never construction year.**
- NO N+1; bounded `LIMIT` on every layer and roster query.
- No hardcoded rate factors — any valuation path delegates through `coctFY2025()` (root `AGENTS.md` §5).
- No governance markers in user-reachable strings (§18.10).

---

## F. Risk & Rollback

- **False-negative liability (primary risk):** a user reads "not in HPOZ" as "free to demolish". Mitigated structurally by the verdict enum (no `clear` state), advisory allowlist tests, and retaining the disclaimer already present on `HeritageService` output.
- **Stale overlay version:** provenance pins `datasetVersionDate`; on fetch failure or extent mismatch the verdict degrades to `UNKNOWN_COVERAGE`, never to a negative finding.
- **Dataset withdrawal:** ingested layers are versioned and additive; rollback removes the layer version and disables the job type — no destructive migration.
- **Scope creep into legal advice:** T5 wording sweep is a gate, not a nicety. Any string asserting a permit requirement without the legal review is a release blocker.
- **Rollback path:** verdict model and route are flag-gated; the existing `HeritageService` path remains intact until T3 lands, so reverting T3 restores flag-driven consumers.

---

## G. Release Readiness Gates

1. Code gates (root `AGENTS.md` §11): `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`, `npm run security:scan`, `npm run security:gate`, `npm run compliance:check`, `npm run docs:links`, `npm run docs:mermaid`, `npm run governance:gate`.
2. Data gates: `DATA-006` lineage, licence, version and extent recorded in the licensing backlog; the `coct_heritage_inventory` registry row reconciled to the real ingested source rather than the synthetic adapter.
3. Research gates: `RES-007` closed, **or** the §34 path explicitly ships as user-entered only with that limitation stated in the UI and the dossier.
4. Legal gate: qualified review of trigger wording recorded before any permit-determination string ships.
5. Provenance gates: every verdict carries dataset + version/date + retrieval timestamp; intersections described at dataset scale/date only (§19.8).
6. Test-registration gate (C.2): the heritage script runs in CI before this plan is called complete.

---

## H. Completion Criteria

- All §E rows green with pasted output; first-failing-test history preserved in the implementation PR.
- Adverse cases demonstrated end to end: outside extent → `OUTSIDE_MAPPED_EXTENT` (never "heritage-clear"); missing age → `UNKNOWN`; §34 wording present only as a review prompt, or absent.
- Suburb-name heuristic and the hardcoded `HeritagePage` initial result are deleted, and a test asserts no grade can originate from a suburb string.
- One heritage geometry authority; no parallel flag-driven heritage logic remains in `PlanningScreeningService` or `StatutoryHardBlockerService`.
- Map layer reachable under its canonical id; test script registered in a real gate.
- Documentation synchronized (§11 completion protocol): this plan promoted from `PLAN_DRAFT`, spec status amended if disposition changes, `docs/product/capability-map.md` corrected if the claim now holds, traceability row checked, `.ai-memory/` record written.
- Unverified limits stated plainly: structure age remains unknown unless a licensed source lands.

---

*References: [FEAT-PLAN-002 spec](../features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md) · [Traceability matrix](../planning/13-TRACEABILITY-MATRIX.md) · [Data & licensing backlog](../planning/08-DATA-AND-LICENSING-BACKLOG.md) · [Research backlog](../planning/07-RESEARCH-VALIDATION-BACKLOG.md) · House-style precedents: PBI-015 plan `2026-10-21-feat-prop-001-sectional-title-disambiguation-tdd-plan.md` (separate branch `feat/recover-pbi015-sectional-title`; link resolves on merge)*
