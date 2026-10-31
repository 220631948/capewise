<!--
FILE: docs/plans/2026-10-21-feat-prop-001-sectional-title-disambiguation-tdd-plan.md
PURPOSE: TDD implementation plan for FEAT-PROP-001 (Sectional Title Unit Disambiguation & Scheme Register, PBI-015). Draft only — NOT implementation-authorized.
LAST-VERIFIED: 2026-10-31 (restored from unreachable checkpoint `1a2a764`; every §B source citation re-verified against baseline `1894b18` on branch `feat/recover-pbi015-sectional-title`; `DB-ENT-212` recorded as proposed pending owner allocation; still no sectional-title implementation in tree)
AUTHORITY: Medium (PLAN_DRAFT — requires §11 Tier-2 approval + blocker closure before any code change)
CHANGE NOTES:
  - 2026-10-30: Restored byte-identically from dangling commit `1a2a764` (no branch contained it) and re-verified every §B citation against `7ce0d0f`. Corrected five drifted line references (FeaturePopup, MapPage, ProductRoadmapSection and both `coctFY2025` entry points) and repointed the schema ID from the colliding `DB-ENT-008` to `DB-ENT-212`. No task, acceptance criterion or authorization changed.
  - 2026-10-31 (QDR-081 Reconciliation): Recorded settled persistence architecture — dedicated PostgreSQL schema `sectional_title` with Drizzle migrations (PBI-043 isolated energy_schema precedent), strict decimal PQ integrity constraint (sum to 1.0000), parent erf foreign keys, and shared corrections registry compliance (Patterns 1-6). Plan remains PLAN_DRAFT behind RES-004.
  - 2026-10-31: Re-verified all §B source citations against baseline `1894b18` on branch `feat/recover-pbi015-sectional-title`. Every symbol exists (parent-erf identity, sectional display strings, canonical rates entry point, PII scrub precedents, job-system tenantId/idempotencyKey contract), but line references drifted from `7ce0d0f` to `1894b18` and are corrected below (§B). `DB-ENT-212` is recorded as proposed pending owner allocation — not falsely claimed as registered. No task, acceptance criterion, or authorization changed; plan remains `PLAN_DRAFT` behind `RES-004`.
  - 2026-10-21: Initial PLAN_DRAFT authored from spec inspection + verified src/ greps. Sectional-title domain model, storage, ingestion and disambiguation UI are NOT FOUND in src/.
-->

# TDD Implementation Plan — `FEAT-PROP-001`: Sectional Title Unit Disambiguation & Scheme Register

> **Backlog Work Item:** `PBI-015` (Wave 3)
> **Plan Status:** `PLAN_DRAFT` — explicitly **NOT implementation-authorized**. Execution requires the §11 Tier-2 interactive approval gate plus closure of every §C blocker.
> **Test Harness (PROPOSED):** `npx tsx scripts/pbi015.sectional-title.test.ts` (`node:test` + `node:assert/strict`), mirroring the harness pattern of `scripts/pbi027.departure_delta.test.ts` and `scripts/site-assembly-feasibility.test.ts`.

---

## A. Identity & Authority

- **Canonical Specification:** [`docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md`](../features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md) — Status `PROPOSED`, Spec Level A, P2.
- **Architectural & DDL Specification:** [`docs/planning/2026-10-31-pbi-015-sectional-title-ddl-spec.md`](../planning/2026-10-31-pbi-015-sectional-title-ddl-spec.md) (Codified QDR-081 isolated schema 'sectional_title', Sectional Titles Act 95/1986 §32 deferred trigger, zero-PII POPIA sanitization, JobType.SectionalTitleIngest).
- **Requirements family:** `CW-PAR-001..003` — cadastral search, parcel identity card, statutory badge bar (owner row: [traceability §9](../planning/13-TRACEABILITY-MATRIX.md)).
- **Related IDs:** `CAP-002`, `CAP-003`, `CAP-025` (parent-erf cadastral identity; zero sectional collections per spec §7); `ENAB-012` (Scheduled Cadastre-to-Algolia Sync, Wave 2); `PBI-015`; `DATA-004` (deeds feed), `DATA-005` (SG sectional plans); `RES-004` (vendor pricing spike — **hard blocker**, spec §31); `DB-ENT-212` (relational schema — reassigned 2026-10-30; see §A drift note); `CFR-010` ([traceability §1](../planning/13-TRACEABILITY-MATRIX.md)).
- **Wave:** `WAVE-3`.
- **ADRs:** [`ADR-002`](../decisions/ADR-002-spatial-coordinate-contract.md) (EPSG:4326 spatial coordinate contract), [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md) (property identity & cadastral lineage).
- **Spec citation drift (FACT, 2026-10-21; re-confirmed 2026-10-30):** spec §8/§15 cite `AlgoliaParcelSearch.tsx`; glob `src/**/AlgoliaParcelSearch*` returns no files. The disambiguation UI target must be re-confirmed against the current search component before any drawer work. This plan treats the spec citation as stale.
- **Schema-ID collision (FACT, 2026-10-30; re-confirmed 2026-10-31 at `1894b18`):** this spec and `FEAT-VAL-002` both cited `DB-ENT-008`, but [05-BACKEND-SCHEMA.md](../specifications/05-BACKEND-SCHEMA.md) already owns that ID for `tenants/{t}/auditLogs/{logId}` (§4.3, `:179`). `05-BACKEND-SCHEMA.md`'s last allocated ID at this baseline is `DB-ENT-018` (`:189`); `DB-ENT-212` is **proposed as the next free ID for the sectional-title relational entity but is not yet registered** in this baseline — allocation awaits owner confirmation per `00-PLANNING-INDEX.md` §5 ID-family ownership. An implementer must not reuse `DB-ENT-008` and must register the allocated ID before persistence work.

---

## B. Current Implementation State (verified 2026-10-21 by grep/read)

1. **Parent-erf parcel identity exists (FACT):**
   - `src/agent-core/tools/cctFeatureTools.ts:40` — `SL_LAND_PRCL_KEY` is the shared CoCT ArcGIS join key for parcel identity (no valuation columns).
   - `src/data/wcg_provincial_cadastre_seed.json:48` — seeded 21-character `PRCL_KEY` values (e.g. `WCPTC016000000000930000111`).
   - `src/types/domain.ts:305` — erf number documented as issued by the Surveyor-General / Deeds Office.
2. **Sectional-title signals are display strings only (FACT):**
   - `src/components/map/FeaturePopup.tsx:192` — raw string containing `sectional` or `body corporate` is categorized as `Sectional Title Scheme`. Label mapping only; no identity model.
   - `src/lib/agentSkills.ts:63` — prose mention of `Sectional Title` vs `Freehold` in agent skill text.
   - `src/pages/app/MapPage.tsx:5162` — hardcoded demo string `applicant: 'Sectional Title Trustees'`.
   - `src/components/landing/ProductRoadmapSection.tsx:178` — unshipped roadmap marketing copy naming sectional registers under the `FEAT-RES-002` card, whose owning spec is scoped to deeds e-lodgement only. Marketing attribution drift; no code effect.
3. **NOT FOUND in src/ (2026-10-21):** `SectionalSchemeRecord` type; sectional scheme / section / unit collections in Firestore or Drizzle; unit roster ingestion; scheme-name indexing or `Unit X`/`Flat Y` query parsing; `SectionalUnitsTab.tsx`; `GET /api/schemes/:schemeId/units` or `GET /api/parcels/:parcelId/sectional-scheme` routes; PQ-based unit rate derivation.
4. **Canonical rates entry point (FACT, re-verified 2026-10-30):** `src/services/SpatialComputationService.ts:335` (`SpatialComputationService.coctFY2025`) and `:1007` (exported alias). P0 TRUST rule (root `AGENTS.md` §5): unit rates must delegate here; never hardcode factors.
5. **PII surface (FACT):** `ownerName` fields exist at `src/types/domain.ts:263` and `src/types/capewise.ts:310`; scrub precedents: `src/services/geminiService.ts:31-33` (`scrubParcelData` deletes `ownerName`) and `src/components/map/drawer/PropertyTab.tsx:33` (`scrubPopiaData`).

---

## C. Preconditions, Blockers, Data & Privacy

- **BLOCKER (open):** `RES-004` — Deeds Office sectional feed vendor pricing/licensing not resolved (spec §31 marks it hard blocker; `DATA-004` row at [08-DATA-AND-LICENSING-BACKLOG.md](../planning/08-DATA-AND-LICENSING-BACKLOG.md) records "Requires Commercial License" and reuse/privacy "not blanket-cleared").
- **BLOCKER (open):** sectional-title unit **geometry coverage** — public parent-erf geometry cannot establish unit footprints (spec §22 pins the map highlight to the parent polygon; no unit-geometry source is licensed or verified). No unit-geometry rendering may be promised.
- **POPIA (mandatory):** spec §26 requires zero personal owner names. Unit roster ingestion must exclude owner-identity columns **at the schema/ingestion boundary**, not only in UI. Any LLM-bound payload must pass `scrubParcelData` (`src/services/geminiService.ts:31`) first.
- **Storage architecture (settled, QDR-081):** Dedicated PostgreSQL schema `sectional_title` with additive Drizzle migrations (`src/db/migrations/sectional_title_schema.sql`), following the `PBI-043` isolated `energy_schema` precedent. Tables: `schemes`, `sections`, `exclusive_use_areas`. Numeric decimal Participation Quotas enforce strict statutory integrity ($\sum \text{PQ} = 1.0000$ per scheme). Parent erf linkage via `PRCL_KEY` foreign key.
- **Access & Entitlement (settled, Pattern 1 & 6):** Server-side entitlement hook composes `requireAuth()` with minimum `standard_user` role; scheme boundary overview is guest-visible; unit-level details require Pro subscription entitlement (`requireEntitlement('sectional_title_intelligence')`).
- **Shared corrections registry:** Complies with all 6 patterns in [`docs/planning/2026-10-31-prar-x-shared-corrections-registry.md`](../planning/2026-10-31-prar-x-shared-corrections-registry.md).
- **Rates invariant:** unit valuation/rates derivation must be expressed as `coctFY2025(parentOrUnitValuation, zoning)` — adding any hardcoded factor is a §5 violation.

---

## D. Target Design (PROPOSED — nothing below exists in tree)

1. **Identity ladder:** parent erf (`PRCL_KEY`) → scheme (`SS <number>/<year>`) → registered section (`sectionNumber`) → marketing unit/door. Parent extent/valuation are never attached to a unit as unit-specific (spec portfolio boundary).
2. **Types:** `SectionalSchemeRecord` per spec §17 (scheme key, `parentErfId`, scheme name/number, unit roster with sectionNumber, optional doorNumber, floorAreaM2, participationQuota, exclusiveUseAreas). Marked `PROPOSED` until merged.
3. **Ingestion:** extend `JobType` in `src/jobs/job-system.ts:39` with an ingest job for licensed roster batches; job documents keep `tenantId` + `idempotencyKey` (existing `enqueue` contract at `src/jobs/job-system.ts:17`). Batch upserts; bounded `LIMIT`; NO N+1 (fetch roster per scheme in one bounded query).
4. **Search/disambiguation:** index scheme names; parse `Unit X` / `Flat Y` suffixes (FR-006). When the same door number matches two schemes, the API returns both candidates with a `requiresSelection` flag — the client must prompt, never auto-pick (portfolio adverse case).
5. **Unit rates:** unit municipal rates derived via `coctFY2025()`; where the roll lists the unit separately, use the roll record and say so; otherwise show parent-valuation × PQ **labeled as a derived estimate**.
6. **Manual fallback wizard** (FR-009): user-entered door/extent/PQ persisted with explicit `source: 'user-entered'` provenance so it can never masquerade as deeds data.
7. **Geometry:** map highlight renders the parent erf polygon only; the unit card states geometry reflects the scheme parent land parcel (spec §22). Coordinates stay EPSG:4326 `[lng, lat]`; Null-Island `[0,0]` centers rejected.

```mermaid
flowchart TD
    A["Parent Erf PRCL_KEY resolved by search"] --> B["Scheme Resolution: parentErfId to SS key"]
    B --> C{"Multiple schemes or ambiguous door number?"}
    C -- "Yes" --> D["Return candidates + requiresSelection flag: user picks"]
    C -- "No" --> E["Load Unit Roster: section, door, m2, PQ"]
    D --> E
    E --> F["Unit rates via coctFY2025 delegation, labeled derived if estimated"]
    F --> G["Export dossier: parent erf + legal section identity"]
```

---

## E. TDD Plan

**First failing test (PROPOSED path `scripts/pbi015.sectional-title.test.ts`):**
`resolveSchemeForParentErf('WCPTC016000000000930000111')` returns the seeded scheme record `SS 124/2018`. **Expected failure:** module/route does not exist — the import fails or the resolver is undefined, proving the test exercises new behavior.

| Layer | Test focus (PROPOSED unless a real path exists) | Assertion sketch |
|---|---|---|
| Unit | Identity ladder parsing | `SS 124/2018` parses to schemeNumber `124/2018`; malformed scheme keys rejected with structured error |
| Unit | PQ integrity | Roster PQs sum to 1.0 (±epsilon); a roster that does not sum to 100% fails validation before persistence |
| Unit | Ambiguity | Same door number in two schemes returns both candidates + `requiresSelection: true`; resolver never silently picks |
| Unit | Rates delegation | Unit rates computed through `coctFY2025` (`src/services/SpatialComputationService.ts:335`); a spy asserts no local factor math |
| Unit | Manual fallback | Wizard output persists with `source: 'user-entered'` and is excluded from deeds-derived provenance |
| Integration | Routes | `GET /api/parcels/:id/sectional-scheme` and `GET /api/schemes/:id/units` (PROPOSED) return bounded rosters; unauthenticated requests rejected |
| Integration | Batch fetch | Roster load uses one bounded query per scheme (NO N+1 guard: query count independent of unit count) |
| Security | Entitlement | Unit details gated by `sectional_title_intelligence`; guest sees scheme overview with unit detail blurred (spec §19/§20) |
| Security | PII | Ingested roster rows contain no owner-name column; persistence test asserts the field is absent at the schema boundary; any AI payload path runs `scrubParcelData` first |
| Tenant isolation | Cross-tenant read | A `standard_user` of tenant A cannot read tenant B's manual unit entries or job documents (job docs carry `tenantId` per `src/jobs/job-system.ts` header) |
| GIS accuracy | Geometry honesty | Map fixture asserts highlight geometry equals the parent erf polygon; card string asserts parent-parcel wording; `[0,0]` center rejected; coordinates are `[lng, lat]` |

**Regression home:** once green, register the suite in the quality path used by CI (`npm run test:quality` → `src/services/planning/capewise-quality.regression.test.ts` pattern) or keep it as a dedicated `npx tsx` script wired into the §11 gate list — decision recorded at implementation time.

### Execution sequencing (PROPOSED)

| Task | Deliverable | Verification |
|---|---|---|
| T0 | Contract freeze: `SectionalSchemeRecord` type + scheme-key parser | `npx tsc --noEmit` green with new types only |
| T1 | First failing test committed (`scripts/pbi015.sectional-title.test.ts`) | `npx tsx scripts/pbi015.sectional-title.test.ts` fails on missing module |
| T2 | Scheme resolver + ambiguity detection (smallest correct change, §18.2) | T1 assertions green |
| T3 | Roster persistence + ingestion job type (bounded batch upsert) | PQ-sum + NO N+1 rows green |
| T4 | Routes + entitlement gates (`sectional_title_intelligence`) | Integration + security rows green |
| T5 | Disambiguation UI + manual fallback wizard | Tenant-isolation + GIS-accuracy rows green |
| T6 | Docs pass + quality gates | §11 gate list output pasted in the PR |

### Repo-invariant checklist (applies to every task above)

- EPSG:4326 `[lng, lat]` at every GeoJSON/JSON interchange boundary; EPSG:3857 GeoJSON never accepted as input.
- Null-Island `[0, 0]` centering rejected with a structured, explainable failure.
- `scrubParcelData` before any parcel payload reaches an LLM; owner names excluded at the ingestion boundary, not only in UI.
- NO N+1: roster loads batched per scheme; query count independent of unit count.
- Mandatory bounded `LIMIT` on every list query; no unbounded scans of scheme or unit collections.
- No hardcoded rate factors anywhere — delegation through `coctFY2025()` only (root `AGENTS.md` §5 P0 TRUST rule).

---

## F. Risk & Rollback

- **Vendor licensing collapses** (`RISK-007`): feature ships behind a flag with manual-entry fallback only; no feed dependency.
- **Bad roster batch:** ingestion is idempotent per `idempotencyKey`; re-run after fix. Failed jobs follow the existing retry posture (`maxRetries = 3`, `src/jobs/job-system.ts` header).
- **Rollback path:** all schema additions are additive (new collections/tables + flags). Rollback = disable flag and ingestion job type; no destructive migration is required or permitted.
- **Data-quality risk:** PQ/extent errors propagate into rates. Mitigation: §E PQ-sum validation and derived-estimate labeling; never present estimates as gazetted roll values.

---

## G. Release Readiness Gates

1. Code gates (root `AGENTS.md` §11): `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`, `npm run security:scan`, `npm run security:gate`, `npm run compliance:check`, `npm run docs:links`, `npm run docs:mermaid`, `npm run governance:gate`.
2. Data gates: `RES-004` closed with a signed vendor contract recorded in the licensing backlog; `DATA-004`/`DATA-005` terms recorded before any paid delivery.
3. Provenance gates: every unit figure carries source + retrieval timestamp per [`docs/architecture/provenance-model.md`](../architecture/provenance-model.md) (D9: no numeric assertion without verifiable evidence).
4. Governance gates: no owner PII in any export; no internal governance markers in product strings (§18.10).

---

## H. Completion Criteria

- All §E tests green with pasted output; the first-failing-test history is preserved in the implementation PR description.
- Adverse cases demonstrated: same-door two-scheme selection prompt; unit-specific output **declined** when licensed unit data is missing; zero owner PII anywhere in UI/exports/LLM payloads.
- Unit rates traceable to `coctFY2025()`; no hardcoded factor introduced anywhere.
- Documentation synchronized (§11 completion protocol): this plan updated from `PLAN_DRAFT`, spec status amended if disposition changes, `docs/planning/13-TRACEABILITY-MATRIX.md` row checked, and a `.ai-memory/` session record written.
- Unverified limits stated plainly: sectional unit geometry coverage remains unavailable unless a licensed source lands.

---

*References: [FEAT-PROP-001 spec](../features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md) · [Traceability matrix](../planning/13-TRACEABILITY-MATRIX.md) · [Data & licensing backlog](../planning/08-DATA-AND-LICENSING-BACKLOG.md) · [House-style precedent plan](2026-10-16-feat-spat-001-site-assembly-studio.md)*
