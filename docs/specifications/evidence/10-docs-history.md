<!--
FILE: docs/specifications/evidence/evidence/10-docs-history.md
PURPOSE: Forensic evidence pack from the 2026-10-07 repository audit that underpins the docs/specifications/ suite.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: No secret patterns found; unchanged.
-->

# Evidence Pack 10 — `docs-history`: Existing Documentation, Product Intent, Debt Signals, Direction

Forensic, read-only pass. No file inside `/home/mr/Desktop/firebase-project` was created, modified, or deleted.
Probe date for all VERIFIED RESULTS: 2026-10-07. Working tree at `master` = `d00572a` (dirty: 7 modified QA/Playwright files).
Secret policy: no secret values read or copied. `.env`, `seeded_credentials.json`, service-account keys, `credentials_export.md` contents were NOT read (field-name/heading only where noted).

---

## 1. Scope

Covered: `README.md`, `HANDOVER.md`, `CHANGELOG.md`, `SECURITY.md`, `CLAUDE.md`, `GEMINI.md`, `AGENTS.md` (§14/15/16 cross-refs only), the whole `docs/` tree (18 top-level areas + `archive/`), explicit product intent (users, problem statements, decisions D1–D23, roadmap, acceptance criteria, out-of-scope, competitive positioning, KPIs), code-level debt markers (`src/`, `server.ts`), and git history/branch direction. Load-bearing doc claims spot-checked against executable code and against `package.json`, `App.tsx`, `server.ts`, `src/**`, `.github/workflows/*`, and a live `npm run test:quality` execution.

Counts (VERIFIED): `git ls-files '*.md'` = **725** tracked markdown; `git ls-files 'docs/*.md'` = **338**. Line totals by area (from `find`+`wc`): `docs/archive/` 113 md / 9,186 lines (the single largest corpus), `docs/product/` 80 / 7,606, `docs/engineering/` 34 / 3,997, `docs/architecture/` 22 / 2,563, `docs/ai/` 6 / 1,328, `docs/superpowers/` 11 / 1,645, `docs/competitive/` 12 / 1,931, `docs/testing/` 1 / 834, `docs/decisions/` 12 / 824, `docs/qa/` 12 / 1,092, `docs/ui-ux/` 5 / 733, `docs/security/` 5 / 710, `docs/gis/` 5 / 713, `docs/operations/` 5 / 597, `docs/azure-storage/` 5 / 258, `docs/deployment/` 1 / 225, `docs/agent/` 4 / 351, `docs/research/` 2 / 191, `docs/data/` 1 / 39.

---

## 2. Document Index (path → what it covers → status)

Status legend: **V** = claims verified true against code today; **S** = stale (was true, superseded); **X** = contradicted by code (doc assertion is false); **P** = phantom/aspirational (describes a system that does not exist); **R** = reference/index only, low risk.

### 2.1 Repo root

| Path | Covers | Status |
|---|---|---|
| `README.md` (566 L) | Onboarding, stack, env table, architecture decisions, API reference, deployment, design system, project status | **X/S** — see §7 D1–D9 |
| `HANDOVER.md` (154 L) | Antigravity-era infra handover, valuation tariff table, component directory, Gemini routes | **P/S** — legacy project `studio-77615614-4629c`; AGENTS.md §12 marks historical, but the file itself carries no historical banner |
| `CHANGELOG.md` (176 L) | Keep-a-Changelog entries | **S** — newest entry 2026-09-13; nothing for Oct work |
| `SECURITY.md` (109 L) | Disclosure policy, supported versions, security invariants | **X** on trunk name (§7 D14) |
| `AGENTS.md` | Policy handbook | V overall; §5 line cites stale (§7 D10) |
| `CLAUDE.md` (47 L) / `GEMINI.md` (44 L) | Thin tool adapters, routing + commands | **V** — correctly compress-only; CLAUDE.md:18 states the true `npm run dev` shape |
| `credentials_export.md` (11 L, **untracked**, gitignored `.gitignore:22`) | Heading text: "CapeWise GIS — Generated Seeder Credentials" + a table | Handling concern — values NOT read. See §8 |

### 2.2 `docs/` top level

| Path | Covers | Status |
|---|---|---|
| `docs/README.md` (42 L, LAST-VERIFIED 2026-10-06) | Canonical IA index of `docs/`; ADR collision warning; eslint/Playwright/duplicate-config notes; QA-evidence-is-local-only note | **V** (one error: claims `docs/superpowers/state/` exists — it does not; only `plans/`, `specs/`) |
| `docs/gods-eye-view-provider-registry.md` (41 L) | Provider registry | **X duplicate** — same filename tracked at `docs/data/gods-eye-view-provider-registry.md` (39 L), content differs |

### 2.3 `docs/product/` (80 md)

Core (all read):

| Path | Covers | Status |
|---|---|---|
| `README.md` (64 L) | Product doc governance, directory map, status vocabulary (`COMPLETE/PARTIAL/FRAGMENTED/HIDDEN…`) | V |
| `feature-registry.md` (161 L, 2026-09-22) | **Canonical capability registry — 57 rows across 12 domains**, ID/status/delivery/priority/owner/entry-point/evidence/spec link | **V on evidence paths** (65 paths probed; only self-flagged `src/services/comparableSalesService.ts` missing) but **X on several Entry-Point routes** (§7 D11) |
| `features/` (57 spec files + README) | Per-feature specs `CW-<DOM>-<NNN>`; each carries YAML `last_verified: 2026-09-21` | V/R |
| `capability-map.md` (132 L, 2026-09-21) | Domain maturity %, over/under-built analysis, foundation matrix | **X** — cites "Deck.GL" and "MapLibre GL 6.6"; claims "Accessibility WCAG 2.2 AA = COMPLETE" |
| `workflow-inventory.md` (171 L, 2026-09-21) | **15 canonical user journeys** `WF-*` with target user, entry point, route, status, completeness % | **X** — `WF-PROP-001` success state celebrates "synthetic 26-char SG key"; `WF-PROP-003` cites `formatSyntheticSg26` (no such symbol) |
| `feature-backlog.md` (136 L, 2026-09-21) | P0/P1/P2/EXPERIMENT/NOT_RECOMMENDED candidate features | V (as intent) |
| `product-backlog-matrix.md` (72 L, 2026-09-10) | 10-area evaluation grid + P0/P1 sprint lists | **X** — cites `src/utils/pdfExport.ts` and `src/services/comparableSalesService.ts` (both absent); "(26/26 PASS)" regression claim |
| `implementation-roadmap.md` (145 L, 2026-09-06) | Phases 0→5+ with task status, dependency graph, risks | **S/X** — internal contradiction Cloud Run vs Azure (§7 D15) |
| `next-best-feature-recommendation.md` (155 L) | Selected "Enhanced Property Search Autocomplete with Instant SG26 Canonical Keys", dependency map, acceptance criteria, risk matrix, test strategy, rollout/rollback | **X** — recommends and defends synthetic SG26 generation (§7 D12) |
| `open-questions.md` (85 L, 2026-09-22) | `OQ-001`…`OQ-007` registry with owners, required evidence, target dates | V |
| `PROJECT_CONTEXT.md` (149 L, 2026-09-22) | "Operating brain": audience, core value, primary loop, 3 deployed surfaces, stack table | **S** — "Vite ^8.3.5", HEAD `e399056` |
| `CAPEWISE_PROJECT_DOCUMENTATION.md` (254 L) | Legacy comprehensive project doc (labelled Legacy in product/README) | S |
| `planning-scheme-heritage-*`, `property-intelligence-*` (4 files) | Campaign learnings + walkthroughs | S (2026-09-14 era) |
| `decisions/README.md` + 5 ADRs | Current/product ADR sequence (`ADR-0001..0004`, `ADR-0016`) with explicit ID-collision warning | V |

### 2.4 `docs/architecture/` (22 md)

| Path | Covers | Status |
|---|---|---|
| `ARCHITECTURE.md` (145 L) | GMP integration plan, mermaid topology, folder recommendations, phases 1–3, EPSG mandate | **X/P** — recommends routes that do not exist: `/api/places/autocomplete`, `/api/environmental/solar`, `/api/environmental/airQuality`, `/api/analysis/accessibility`, `/api/ai/zoning-report`; real ones are `/api/places/nearby`, `/api/places/nearbySearch`, `/api/places/details/:placeId` (server.ts:2010/2098/2429). Proposes `react-query`, Redis, `/api/v1/*` gateway. No LAST-VERIFIED stamp |
| `system-overview.md` (91 L) | "Goals / Proposed Architecture" | **P (worst offender)** — describes Next.js + Laravel 11 + Python FastAPI + Celery + Redis + PostGIS + Stripe + Ollama + docker-compose (`postgis/postgis:16-3.4`, `laravel`, `fastapi`, `celery`) + EPSG:32734 + RLS. **None of this exists**: no `Dockerfile`/`docker-compose.yml`, no `.py`, no `composer.json`/`artisan` (VERIFIED by direct `ls`/`find`) |
| `service-boundaries.md` (62 L) | Contracts between Next.js / Laravel / FastAPI / pg_tileserv, ports 3000/8000/8080/7800, `INTERNAL_API_KEY` HS256 | **P** — same phantom stack |
| `technical-debt-audit.md` (209 L, 2026-10-04) | **The debt register**: dead code, doc-drift table, bundle sizes, WCAG findings, TD-01…TD-10 scoring matrix, Top-10 opportunities | **V mostly**, but contains its own errors (§7 D13) |
| `spatial-intelligence-architecture.md` (72 L) | "Master blueprint … incorporating D1-D19", 5-layer fabric, EPSG invariants | **S/X** — only 72 lines; does not actually enumerate D1–D19; cites Vite-era-neutral prose |
| `provenance-model.md` | D9 answer discipline, 3-tier evidence ladder (D5/D6), anti-hallucination law | V |
| `open-data-strategy.md`, `data-fabric.md`, `earth-engine-strategy.md`, `carto-strategy.md`, `mcp-spatial-tools.md`, `osint-strategy.md`, `agent-architecture.md` | Expansion strategies keyed to D11/D18/D19/D3/D5/D14 | V as intent; several are unexecuted (CARTO, PMTiles bake = pilot) |
| `hero-unified-canvas.md` | Unified landing canvas spec, incl. "AnalyticsPreview deleted or grounded in real derived stats — no mock KPI data" | V/partial |
| `gods-eye-view-*` (3 files), `cpto-strategic-recommendations.md`, `capewise-gev-integration.md` | Cross-repo "God's Eye View" capability/evidence matrices + CPTO briefing + GEV reuse decisions (REUSE/ADAPT/REIMPLEMENT/INSPIRE/DEFER/REJECT) | S — research artefacts, Sep 2026 |
| `deep-init.md`, `project-map.md` (Last verified 2026-09-04, "Vite ^8.3.5"), `data-source-inventory.md` (2026-09-06), `library-registry.yaml`, `technology-registry.yaml` | Repo maps / registries | S |

### 2.5 `docs/ai/` (6 md) — the current program

| Path | Covers | Status |
|---|---|---|
| `gemini-integration.md` | Authoritative AI contract (rewritten 2026-10-02): SDK, dual paths, model tiers, PII scrub, `{fallback:true}` | V |
| `capewise-full-feature-implementation-plan.md` (521 L, 2026-10-06) | **Current direction.** Goal, approval/confirmed intent, global constraints, boundary evidence table, known/unknown confidence ledger, git recovery strategy, approaches considered, dependency graph, ownership matrix, shared `ParcelEvidenceSnapshot`/`EvidenceField` DTO, Tasks 0–12 with acceptance criteria, verification gates, "PLAN READY FOR REVIEW" | **S — superseded by HEAD `d00572a`.** Every "Create …" deliverable now exists (§7 D16) |
| `capewise-feature-matrix.md` (56 L, 2026-10-06) | 23 rows: PRESENT / EQUIVALENT / MISSING for requested features + owning task | **S** — same reason |
| `spatial-compliance-matrix.md` (2026-10-06) | **Release-blocking findings SP-01…SP-07** + CRS boundary rules + 7 proposed acceptance gates | **V — every SP I probed is real in code** (see §5) |
| `statutory-boundary-matrix.md` (2026-10-06) | Primary-source register, statutory decision-support boundaries, SPLUMA review dimensions, professional-role boundaries | V as intent; source reconciliation explicitly NOT done (SP-07) |
| `git-recovery-report.md` (2026-10-06) | Commit inventory, semantic recovery priorities, divergence, strategy | S |

### 2.6 `docs/decisions/` (12 md)

`decision-log.md` (legacy GeoVerity sequence ADR-0001..0015, explicit ID-collision warning, gaps 0011–0014, 0002/0003 have no file) — V as index. `ADR/*.md` (9 files) — accepted decisions (GeoVerity parent platform, evidence sealing SHA-256 + preflight, project-centric workbench, tri-panel dashboard, omni-search palette, urban planning domain, Phase-3 environmental AI, neighborhood profile, spatial UI evolution). `research-decisions.md` — **the D-register, D1–D14 + D16–D23** (see §3.3). `neighborhood-profile-audit.md` — S.

### 2.7 `docs/engineering/` (34 md)

`ENGINEERING-CHECKLIST.md` (14 baselines §A–§N), `AI-AGENT-GOVERNANCE.md`, `AI-INSTRUCTIONS-ARCHITECTURE.md`, `FRONTEND_APPLICATION_INTELLIGENCE.md` (607 L, 36-section frontend map, 2026-09-22), `domains/*.md` (9 canonical detail layers: agent-core, cloud-and-deployment, design-tokens, documentation-headers, git-and-ci, municipal-valuation, scripts-and-tooling, spatial-and-projections, tenancy-and-authorization), `archive/2026-10-02-instruction-refactor/` (21 pre-refactor snapshots, incl. the archived FastAPI-era Gemini doc).
Status: **V for structure; X on three specific claims** — `domains/git-and-ci.md:68`, `ENGINEERING-CHECKLIST.md:225`, `AI-AGENT-GOVERNANCE.md:145` all assert a `npm run test:security` gate that does not exist (§7 D10). `domains/agent-core.md:59` correctly states 15 tools with a runtime probe command (V).

### 2.8 Other areas

`docs/gis/` — `gee-architecture.md`, `postgis.md` (**P-adjacent**: asserts a PostGIS architecture while `implementation-roadmap.md:142` concludes "PostGIS is not a runtime dependency"), `vector-tiles.md`, `open-data-strategy.md`, `map-centric-workflow-audit.md` (Sep). `docs/data/` — provider registry + `pg-tenant-id-migration.sql`. `docs/deployment/production-deployment-guide.md` (225 L, 2026-09-13) — dual-cloud runbook. `docs/operations/` — diagnostic panel, error tracking, validation (2026-09-04), planning runbook, jules-sync operator manual. `docs/azure-storage/` (5 files, 2026-09-05) — migration + test results (V, matches AGENTS §12). `docs/security/` — 24-hour audit **duplicated as two files** (`…audit.md` 201 L and `…audit-report.md` 140 L), auth-propagation, firestore-tenant-scoping, SECRETS_MANAGEMENT. `docs/testing/app-map-qa-report.md` (834 L, LAST-VERIFIED 2026-10-04) — deepest single QA artifact; contains gate tails and "Remaining Issues: Count: 0" (§7 D17). `docs/qa/` (12) — Sep-era audits, `capewise-map-performance-audit.md` claims "all 29 CapeWise routes" (actual 62 `<Route>` elements in `src/App.tsx`); PNG evidence untracked per `docs/README.md:42`. `docs/ui-ux/` (5) — `audit.md`, `roadmap.md`, `modernization-roadmap.md` all dated **2026-08-04** (oldest live docs, Phase 0–N plan), `agent-ui-ux-audit.md`, `geospatial-data-providers.md`. `docs/research/` (2) — CARTO + OSINT capability maps. `docs/competitive/` (12, 1,931 L) — see §3.5. `docs/superpowers/` — 6 plans + 5 specs, dated 2026-09-05 → 2026-10-06. `docs/agent/` — `agent-architecture.md` (D2/D11/D12/D13/D14, 4-role design), `agent-capability-matrix.md` (RACI), `mcp-tool-inventory.md`, `agents/docs-writer.md` (LAST-VERIFIED 2026-10-02), and **3 YAML registries** (`skill-registry.yaml`, `subagent-registry.yaml`, `tool-registry.yaml`) that contain machine-local paths, e.g. `skill-registry.yaml:10` `path: "~/.gemini/config/skills/deep-dive/SKILL.md"` — violates AGENTS.md §16/§17 "zero machine paths in tracked governance" (**X**, and already an acknowledged gap in AGENTS §15). `docs/archive/historical-audits/` — 113 md (9,186 L): the agents-swarm transcripts (auditor_1..11, orchestrator_1..10, sentinel_1..4, teamwork_preview_*), chatgpt-export 01–05, stale-root-docs, RISK_REGISTER.md, TECH_DEBT.md, verification.md, walkthrough.md. Its README correctly declares itself non-canonical.

---

## 3. Extracted Product Intent

### 3.1 What the product is FOR (consistent across README.md:65, overview.md, HANDOVER.md:9, PROJECT_CONTEXT.md:20-27, capability-map.md:17)
Multi-tenant enterprise **Urban Property Intelligence + GIS** platform for the **City of Cape Town / Western Cape**. Core promise, most precise formulation (`PROJECT_CONTEXT.md:24-26`): *"ERF → valuation roll + zoning + comparables + spatial buffers in one decision unit"*; primary loop *"Search ERF → parcel on map → valuation & zoning → spatial/rates analysis"*. Category claim (`strategic-positioning-and-innovations.md:33`): creates the category **"Evidence-Led Urban Property Intelligence"`.

### 3.2 Target users / personas (explicit)
- Roles named: property professionals, urban planners, GIS analysts (README.md:80); municipal valuation analyst, property analyst, planning professional, tenant admin (PROJECT_CONTEXT.md:23).
- Per-workflow personas (`workflow-inventory.md:16-31`): Property Analyst, Urban Planner, **Valuer**, **Land Surveyor**, Property Investor, Risk Analyst, GIS Analyst, Urban Designer, Acquisition Lead, Due Diligence Lead, Tenant Admin, Developer, All Users.
- Calibrated against named fixtures: **Erf 1029 / "5 Retreat Road", Cafda Village** (`capability-map.md:61`, `product-backlog-matrix.md` P0-1).
- Deployment audiences: solo builder + agent fleet (`research-decisions.md:106`), investor/client demo (108).

### 3.3 Decision register with IDs (authoritative source = `docs/decisions/research-decisions.md`)
D1 MCP both directions · D2 agent orchestration in existing Azure App Service Express API · D3 H2 delegable CARTO engine, CapeWise = system of record · D4 PostGIS operational store + BigQuery batch · D5 three-tier evidence model · D6 Analysis Object as primary durable artifact · D7 egress allowlist + geometry-only + human-gated · D8 per-tenant budgets + pre-execution estimator · D9 evidence-or-labelled-general-knowledge answer discipline · D10 agent is a full co-worker for writes with audit (accepted risk, confidence Medium) · D11 EO order NDVI→land cover→heat→fire/flood, STAC-first · D12 Unified Intelligence Rail · D13 degraded mode with per-claim badges · D14 GCP-native observability · **D15 is referenced by `docs/agent/agent-architecture.md:115` and `docs/research/osint-capability-map.md:49` but has NO entry in the register** — the budget-degradation decision is recorded as D20 instead · D16 SSE streaming · D17 dual-mode hybrid planner · D18 hybrid PMTiles + geojson-vt tiling · D19 dual-transport outbound MCP · D20 pre-execution budget estimation with graceful degradation · D21 threshold-based spatial offload (N≤250 Turf, N>250 PostGIS/BQ) · D22 bi-temporal ledger + quarterly snapshot diffing · D23 risk-based HITL approval gates.
Supplementary locked parameters (`research-decisions.md:104-110`): POPIA region-flexible; team shape solo+agents; **anti-scope: no Esri platform dependency**; delivery clock investor demo 1–3 months; NL surface English, i18n-ready; "Express server.ts stays dev-only until separately prioritized" (**contradicted** — Express is the live prod API host per AGENTS §12 / README:364).
AGENTS.md §13 cites D2, D9, D11, D16, D17, D18, D19. **No single doc enumerates D1–D19/D23**; `spatial-intelligence-architecture.md` claims to incorporate them but is 72 lines and does not.

### 3.4 Roadmap items and acceptance criteria
- Phased roadmap: `implementation-roadmap.md` Phases 0–5+ (statuses: Phase 1 done, 2.4 budget guardrails "In Progress", 2.5/2.6 CARTO "Backlog", 3.2/3.3 "Planned", 3.4 "In Progress", 4.6 shared package "Backlog", 5.x unprioritised).
- **Program of record**: `docs/ai/capewise-full-feature-implementation-plan.md` Tasks 0–12, each with explicit file boundaries, interfaces, checkbox tasks and an **Acceptance:** line. First releasable slice = Tasks 0–7; Tasks 8–12 independent. Owner matrix assigns 11 exclusive write domains; `server.ts`, `MapPage.tsx`, `src/types/evidence.ts`, rule files require serialized edits.
- Acceptance gates: 7 proposed gates in `spatial-compliance-matrix.md` mapped per-SP; browser QA declared **required** for user-facing acceptance and "passing TypeScript, source-text tests, or historic screenshots is insufficient" (plan, Global constraints).
- Campaign plans: `docs/superpowers/plans/*` (GEV integration, map stability, instruction-system upgrade, map-workspace composition remediation, full-feature recovery execution) + `docs/superpowers/specs/*` (landing 3D, Lighthouse remediation + suburb scan, planning scheme heritage, instruction-system design, agent-governance migration).

### 3.5 Competitive positioning (`docs/competitive/`, 12 docs / 1,931 L)
Tiering (README:540, competitive-landscape.md): **Tier-1** Lightstone, Property24, Propple; **Tier-2** DEEDSOnline, Prop Data; **Tier-3** DeedsWeb, CCT CityMap. Also profiled: Property AI, Proply, Private Property. Four-silo market framing + threat table in `strategic-positioning-and-innovations.md:24-40`. **Top-3 claimed moats**: (1) DMS 2015 zoning→3D massing engine, (2) live statutory financial/utility underwriting via `coctFY2025()`, (3) deterministic spatial agent + MCP ecosystem. Measured comparison claims present but **unverified by any in-repo harness**: "CCT CityMap heavy JS bundle 5.1 MB, slow initial load 8.4 s vs CapeWise 1.8 s" (`strategic-positioning-and-innovations.md:40`). Artifacts: 22-column `competitive-research-ledger.md`, `competitor-feature-gaps.md` (CPS scoring), `competitive-matrix.md`, `competitive-evidence.md` ("immutable evidence registry"), `competitive-watchlist.md`, `competitor-workflow-research.md`, `cape-town-competitors.md`, `strategic-moats-and-innovations.md`, `capewise-platform-comparison-and-moat-analysis.md` (2026-10-03), `capewise-competitive-analysis-and-strategic-recommendations.md`.

### 3.6 KPI / success metrics — **near-absent** (a real gap)
`grep -r "KPI|success metric|North Star|target metric" docs` (excluding archive) returns only **two** hits: `ADR/0006…:11` ("System Health KPIs & Quality Metrics" panel concept) and `hero-unified-canvas.md:501` ("no mock KPI data"). No numeric product KPIs, no SLAs, no adoption targets anywhere. The closest substitutes: capability maturity % (capability-map.md §2), workflow completeness % (workflow-inventory.md, 60–95%), Lighthouse scores (`docs/qa/lighthouse-baseline.md`: Landing P33/A100/BP100/SEO100, Map P58; `docs/testing/app-map-qa-report.md` §11: desktop performance 82 vs target ≥80), ROI ratio (`next-best-feature-recommendation.md:71`), user-value 8–10/10 (`product-backlog-matrix.md`), and the plan's qualitative "Success:" line. **TBD: no measurable success criteria exist.**

### 3.7 Out-of-scope / NOT-doing statements (explicit)
- Plan Global constraints + "Out of scope for the first release": production deployment, new paid feeds, infrastructure migration, legal certification, automatic statutory approvals; "no new subscriptions or infrastructure spend"; "no invented statutory facts".
- `feature-backlog.md` "Not Recommended (Explicit Anti-Patterns)": (1) Vertex AI / heavy Cloud SQL migration — REJECT; (2) monolithic commercial Street View wrapper — REJECT (GMP ToS); (3) **unbounded autonomous scraping of private property portals** (Property24, PrivateProperty) — REJECT (copyright + brittle selectors).
- `feature-registry.md` "Deferred / Not Recommended": Vertex AI/Cloud SQL `NOT_NEEDED`; "Google Maps Platform replacement `NOT_NEEDED` — MapLibre serves all vector tile needs; no GMaps dependency" (**contradicted**: `@vis.gl/react-google-maps`, `react-map-gl`, and ~15 `/api/maps/*` + `/api/places/*` + `/api/streetview/*` routes are live and load-bearing).
- Anti-scope: no Esri platform dependency; no Blaze upgrade → no App Hosting/Cloud Run (AGENTS §12, roadmap:145); "no composite score in v1, no fake Walk Score" (ADR-0010, CHANGELOG:48).
- Cloud Functions deploy separately, runtime nodejs24 (AGENTS §12).

---

## 4. Exhaustive inventories

### 4.1 Feature registry — 57 capabilities (`docs/product/feature-registry.md:38-173`)
Status per row as recorded 2026-09-22. **COMPLETE/PRODUCTION**: CW-PAR-001, CW-PAR-002, CW-PAR-003; CW-PLN-001, CW-PLN-002, CW-PLN-003; CW-VAL-001, CW-VAL-002, CW-VAL-003, CW-VAL-004; CW-ENV-001, CW-ENV-002, CW-ENV-003; CW-MAP-001, CW-MAP-002, CW-MAP-003, CW-MAP-004; CW-SPA-001, CW-SPA-002, CW-SPA-003; CW-DEC-001, CW-DEC-002; CW-AIX-001, CW-AIX-002; CW-COL-001, CW-COL-002; CW-DAT-001, CW-DAT-002; CW-ENT-001, CW-ENT-002, CW-ENT-003, CW-ENT-004; CW-EXP-001, CW-EXP-002, CW-EXP-003.
**PARTIAL**: CW-PAR-004, CW-PAR-005, CW-PAR-006 (BETA); CW-PLN-004 (BETA), CW-PLN-005 (EXPERIMENTAL); CW-VAL-005 (BETA); CW-ENV-004 (BETA); CW-MAP-005 (BETA), CW-MAP-006; CW-SPA-004, CW-SPA-005 (BETA); CW-DEC-003 (BETA); CW-AIX-003, CW-AIX-004 (BETA); CW-COL-003, CW-COL-004 (BETA), CW-COL-005; CW-DAT-003, CW-DAT-004 (BETA); CW-ENT-005; CW-EXP-004, CW-EXP-005.
Counts: **57 total = 30 COMPLETE + 27 PARTIAL**; zero MISSING. Summary table (`feature-registry.md:19-32`) claims 34 complete / 23 partial — **arithmetic does not match the rows** (minor drift).
Dangling IDs referenced elsewhere but absent from the registry: **`CW-PLT-001`** (used by product ADR-0001/0016 and OQ-006) and **`CW-ENV-005`** (feature-backlog.md experiment).

### 4.2 Workflows — 15 (`workflow-inventory.md:16-31`)
WF-PROP-001 Find Property/Parcel 95% · WF-PROP-002 Select Parcel 90% · WF-PROP-003 Inspect Identity 95% · WF-PLAN-001 Zoning & Statutory Controls 90% · WF-VAL-001 Valuation/Rates/CMA 85% · WF-ENV-001 Environmental Hazard & Flood 85% · WF-MAP-001 Toggle/Filter Layers 90% · WF-SPA-001 Draw/Measure/Buffer 90% · WF-DEC-001 Compare Properties **PARTIAL 60%** · WF-WORK-001 Save/Restore Workspace 80% · WF-PROJ-001 Add Parcel to Pipeline 85% · WF-EXP-001 Export Dossier **PARTIAL 70%** · WF-AIX-001 NL Spatial Copilot 90% · WF-REC-001 Error/Offline Recovery 80% · WF-TEN-001 Switch Tenant 95%.

### 4.3 Open questions — 7 (`open-questions.md:18-24`)
OQ-001 sectional-title child units OPEN · OQ-002 Deeds Office licensing/POPIA OPEN · OQ-003 server-side static map RESOLVED (2026-09-20, MapLibre canvas snapshot) · OQ-004 consolidation statutory disclaimers OPEN · OQ-005 Gemini SDK/model RESOLVED (2026-09-04) · OQ-006 33-PR merge gate OPEN (ruling 2026-09-22: MERGE NONE) · OQ-007 compare weight tenant scoping OPEN.

### 4.4 ADR inventory — two colliding sequences
Legacy `docs/decisions/ADR/` (9 files): 0001 GeoVerity reference tenant, [0002 summary-only, no file], [0003 summary-only, no file], 0004 evidence-finding preflight + SHA-256 sealing, 0005 project-centric workbench + preflight modal, 0006 tri-panel dashboard + role-gated sealing, 0007 omni-search overlay registry + landing modernization, 0008 urban planning intelligence domain, 0009 Phase-3 environmental AI, 0010 neighborhood profile accessibility (11 sub-decisions), ADR-0015 spatial UI evolution (13 mandates; the only file using the `ADR-NNNN-` prefix). Gaps: 0011–0014 never allocated.
Current `docs/product/decisions/` (5 files): ADR-0001 feature-registry governance IMPLEMENTED, ADR-0002 map-interaction-mode ownership IMPLEMENTED, ADR-0003 statutory-valuation source-of-truth IMPLEMENTED, ADR-0004 AI evidence contract ACCEPTED, ADR-0016 feature-registry governance PROPOSED (**duplicate of 0001, consolidation pending**). Next free = ADR-0017.

### 4.5 Agent-core tools — **15, VERIFIED**
`src/agent-core/tools/registry.ts:91-104` plus `createCctFeatureTools()` (3, `cctFeatureTools.ts:128/176/222`). Names: `spatial_buffer, spatial_intersection, cct_parcels, cct_zoning, cct_valuations, parcel_lookup, osm_query, osm_geocoder, stac_sentinel_ndvi, env_solar, env_airquality, gemini_area_summary, neighborhood_profile, tax_udz_simulator, evidence_compile`. Matches `AGENTS.md §13` and `domains/agent-core.md:59` ("Count as of 2026-10-06: 15"); the historical "9" and "18" figures were both stale. README.md:312-319 lists only 7 of 15 and mis-classifies `coctFY2025()` as an agent "Analysis Tool".

### 4.6 npm scripts — 15 real (`package.json:6-22`)
`dev`(tsx server.ts) · `build`(vite build + esbuild→dist/server.cjs) · `start` · `preview` · `seed` · `clean` · `lint`(eslint src/ && tsc --noEmit) · `test:quality` · `security:scan` · `security:protect` · `prepare` · `deploy:hosting` · `deploy:azure` · `deploy:all` · `smoke`.
**Phantom names still documented**: `test:security`, `dev:frontend`, `dev:api`.

### 4.7 GitHub workflows (10) + instructions (5) + rules (13)
`ci.yml`, `codeql.yml`, `dependabot-automerge.yml`, `deploy-production.yml`, `firebase-hosting-merge.yml`, `lighthouse-ci.yml`, `pr-labeler.yml`, `pr-title-lint.yml`, `release.yml`, `security-scan.yml`. `ci.yml:46-51` triggers push/PR on `[master, main]`; `ci.yml:87-96` validate job = eslint --quiet, tsc --noEmit, build, `npx tsx …capewise-quality.regression.test.ts`. `.claude/rules/*.md` = **13** (V vs AGENTS §16). `.github/instructions/*.md` = **5** (V).

### 4.8 Docs' own "Known Limitations" and "Documentation Gaps" (already self-declared)
README.md:504-519 (Firebase Storage unprovisioned, BigQuery under-used, Azure AD planned, PostgreSQL migration in progress, 3D heights from OSM only, Sentinel-2 COG tuning pending; missing API reference, agent-tool guide, enterprise deployment checklist, user manual, admin/billing guide). AGENTS §15 four known gaps (README env table, HANDOVER legacy infra, `.env.example` firebase default + real-looking admin emails, industrial band unresolved, `docs/agent/*.yaml` machine paths).

---

## 5. Debt signals in code (clustered, representative)

Marker census over `src/` + `server.ts` (`*.ts`, `*.tsx`), VERIFIED by `grep -c`/`grep -rn` (2026-10-07):
`TODO` 0 · `FIXME` 0 · `HACK` 0 · `XXX` 2 — and **both are false positives** (`MultiParcelPortfolioSummary.tsx:44` currency format `R X,XXX,XXX`; `CommunityMappingService.ts:41` POPIA label `'Resident #XXX'`). `@deprecated` 10 · `stub` 30 · `placeholder` 239 · `mock` 138 · `hardcoded` 44 · `"not implemented"` 4 · `for now` 7 · `temporar*` 13.
**INFERRED (chain: zero TODO/FIXME but 7,606 L of product docs + a 209-L debt register):** engineering debt is tracked in documentation, not inline in code. Consequence: code markers are NOT a reliable debt index here; docs and `docs/ai/spatial-compliance-matrix.md` are.

Cluster A — **fabricated authority** (P0, matches SP-01/02/05/06):
`src/utils/capeTownMunicipalSearch.ts:293` `valuationYear: '2023 GV Roll'`; `src/hooks/useErfSearch.ts:150` and `:371` assign `status: 'statutory_verified'`; `:396-397` push `generateSyntheticErfRecord(...)` into live parsed results; `src/types/domain.ts:310-320` `formatSg26Code()` builds `C016{allot4}{erf8}{portion5}{remainder5}` with zero-padded defaults → collisions; `src/services/planning/PlanningScreeningService.ts:128-130` unknown zoning → `'SR1'`, `:132` missing area → `500`, `:163` `'Compliant with primary rights. Proceed to architectural elevation review.'`; `src/source_connectors/cctOpenDataClient.ts:763` `marketValuation: props.MARKET_VALUATION || props.VALUATION || 2100000` while `:759` `status:'live'` and `:775` `verificationStatus:'verified-source-record'`.
The quality suite actively encodes the synthetic path: `capewise-quality.regression.test.ts:874` `check('cadastre/sg26-code-length-and-formatting')` (and `:898` asserts synthetic records must carry `status:'synthetic'`, i.e. a partial guard exists).

Cluster B — **CRS correctness** (P0, SP-03):
`src/source_connectors/cctOpenDataClient.ts:143` `reprojectLoToWgs84(y, x, centralMeridian = 19)` and `:181` `const lng = centralMeridian - (lngRad * 180) / Math.PI;` — mirrored-longitude defect, verified in source. `proj4` is not declared in `package.json`.

Cluster C — **statutory rate duplication (AGENTS §5 P0 TRUST debt)**:
`server.ts:6276`, `:6349`, `:6589`, `:6672` `const rateFactor = isCommercial ? 0.0126 : 0.0063;` plus label text `:6755`; `src/components/landing/LiveMvpGisCard.tsx:105/121/137` inline `rateFactor`; `src/db/postgres-planning-schema.sql:294-299` PL/pgSQL `rate_factor := 0.0126 / 0.0063`. AGENTS.md §5 and `domains/municipal-valuation.md:28` cite lines `5991, 6114, 6397, 6480, 6563` — **stale by ~285–300 lines**; the debt itself is real.

Cluster D — **estimation / demo data presented as data**:
`src/components/map/RightDetailDrawer.tsx:1137` `amenitiesCount={12} // Mocked count`; `:1891` `id: 'comp-mock-1'`; `src/components/map/TimeSeriesSliderHUD.tsx:97` "Yearly Cape Town aggregated analytics benchmark mock/calculated data"; `src/components/valuation/ValuationExplainPanel.tsx:313-314` `hint="constant proxy (dates not yet wired)"` / `"(distance not yet wired)"`; `src/components/property/ParcelOverlaysList.tsx:92` `'DEMO · deterministic by erf — live join not yet wired'`; `src/fixtures/mockParcelFixtures.ts` (whole file, `isMockFixture: true`); `src/pages/app/ParcelDetailPage.tsx:189` `transactions: [], // Not available here yet`; `src/components/map/SpatialDiagnosticsOverlay.tsx:202-219` Algolia mock-client detection.

Cluster E — **declared-unavailable compute paths** (honest, not debt, but scope signals):
`server.ts:5333-5342` `"Unavailable — Earth Engine terrain computation not implemented"` (avgElevation / maxSlope); `src/agent-core/tools/parcelLookup.ts:82` `throw new Error('parcel_lookup is not wired: deps.parcelLookup is missing')`; `src/components/map/CoreMapViewer.tsx:74` "3D map unavailable — the Google Maps platform key is not configured"; `src/components/neighborhood/NeighborhoodProfile.tsx:164` fixture-mode notice.

Cluster F — **deprecated-but-live surfaces** (10 `@deprecated`):
`src/components/map/AlgoliaFloatingSearch.tsx:64`, `src/components/map/GooglePlacesAutocomplete.tsx:54`, `src/components/search/OmniSearchCommandPalette.tsx:54` (three superseded-by-`OmniSearchPalette` surfaces still on disk), `src/components/map/BaseMapToggle.tsx:52`, `src/store/index.ts:52` legacy barrel, `src/registry/layerCapabilityRegistry.ts:54` duplicate registry, `src/registry/mapLayerRegistry.ts:1324`, `src/hooks/useErfSearch.ts:99`, `src/hooks/useDeals.ts:87`, `src/hooks/useVectorLayer.ts:266`.

Cluster G — **dependency debt** (VERIFIED against `package.json`):
`@google/generative-ai@^0.24.1` declared with zero imports (TD-02, still open); **`react-router@^8.4.0` and `react-router-dom@^7.18.4` coexist** (major-version split — not documented anywhere I read); `framer-motion@^13.4.6` **and** `motion@^13.4.6` both declared; `react-resizable-panels` pinned exactly `2.1.7`. `eslint.config.js` (2026-09-13) and `eslint.config.ts` (2026-09-02) both present — docs/README.md:37 declares the `.ts` known debt.
**Phantom dependencies named by live docs: `deck.gl` (absent from package.json; also referenced in `technical-debt-audit.md:79` vendor-gis description and `capability-map.md:101`), `cobe` (absent), `pdfmake` (absent — `src/utils/pdfGenerator.ts:50` actually imports `pdf-lib`), `proj4` (absent, acknowledged).** `vite.config.ts:73-74` explicitly records "removed the @deck.gl/* branch … deck.gl is no longer a dependency" — so the docs contradict their own build config.
`dist/server.cjs` measured **21 MB** (+35 MB map) on 2026-10-07 vs audit's 19.8 MB — TD-03 still open and slightly worse. Largest client chunks measured: `vendor-gis` 1040 kB, `vendor-firebase` 621 kB, `es` 423 kB (audit calls this "pdfmake"; it is a `…/es/` build-path chunk, not pdfmake), `MapPage` 387 kB, `vendor-turf` 363 kB, `vendor-ui` 347 kB, `RightDetailDrawer` 301 kB.

Cluster H — **type/quality debt**: `technical-debt-audit.md:110/133` states **827** `no-explicit-any` warnings. `grep -c ": any\b"` over `src/` = **559** (VERIFIED 2026-10-07). Different instruments; treat 827 as unreproducible today and the true count as ESLint-run-dependent. **TBD** (needs a live `npx eslint` count).

---

## 6. Git history and architectural direction

Totals (VERIFIED): **367 commits on `master`**, range 2026-08-02 → 2026-10-07 (~2 months of visible history).
Commit-type census over the last 150 commits: 23 `Merge`, 10 `chore(deps)`, 9 `docs`, 7 `fix(security)`, 6 `fix(map)`, 5 emoji-prefixed (`🛡️` security, `🎨` ui, `⚡` perf — Antigravity/Jules bot style), 4 `fix(app-map)`, 4 `chore(security)`, 3 `fix(a11y)`, 3 `docs(qa)`, 3 `docs(product)`, 3 `ci`, 3 `chore(qa)`, 2 `perf(spatial)`, 2 `fix(qa)`, 2 `fix(deals)`, 2 `feat(valuation)`, 2 `security`.

Four discernible waves:
1. **Aug 2026** — build-out and UI/UX modernization (`docs/ui-ux/*` dated 2026-08-04).
2. **Sep 2026** — agent-core/POC6, Azure Blob offload, Phase-3 environmental + neighborhood profile, panel-layout refactor, landing 3D (`CHANGELOG.md:17-118`).
3. **Late Sep – early Oct** — QA/security hardening: `a6a909c` "remove email super-admin backdoor, 401 on invalid ID token, tenant-check storage writes", `17dee8f` "authenticate spatial-analyze, guard notes IDOR, block role escalation", the 24-hour architectural security audit (`9df09a8`, `f4c53fd`, duplicated commits `670ae68`/`7dd6892`/`0928ff0`/`4a725d1` all with the same message), a11y batch (`b681854`, `df82eec`, `50e109a`), perf batch (`fcdf546`, `f6a5828`, `b237fae`), plus a 2026-10-04/05 `/app/map` QA campaign (`630546c`, `e044ed7`, `79bcb13`).
4. **2026-10-06/07 — the present direction**: instruction-system IA migration (`b9b20b9` docs(ai) publish plan+matrices) followed by `d00572a` **"feat(release): full-feature program integration and map workstation layout remediation" — 240 files, +8,628 / −1,808**, which is the plan being executed.

Branch topology (VERIFIED): `git rev-parse --abbrev-ref origin/HEAD` → `origin/master`. Local `master` vs `origin/master` = **0 ahead / 2 behind on the remote side** (i.e. `d00572a` and `b9b20b9` are **local-only, unpushed**). Local `main` has **3 commits not in master** (incl. `05f4f23` "chore(sync): synchronize main branch with latest master [release]"); `origin/main` is **65 commits behind local `main`**. 29+ `backup/*` branches (incl. 28 `backup/stash-NN` refs) exist. **HEAD sits directly on `master`** with 7 modified untracked-in-CI files — AGENTS §11 "never commit or work directly on trunk" is being violated by the current state.

**Direction implied:** converge on evidence integrity and source-of-truth consolidation (one `ParcelEvidenceSnapshot`, no synthetic cadastral facts), push trust/authorization enforcement to boundaries (AuthGuard recovery, geometry sanitizer middleware, BudgetGovernor), unify duplicated UI surfaces (DockedHUDToolbar, overlay registry store, workstation layout), and grow outbound agent/MCP + 3D/admin/planning surfaces. All Task 8–12 deliverables are now on disk.

---

## 7. Doc-vs-Reality Divergences (each verified)

| # | Claim | Location | Reality (VERIFIED) |
|---|---|---|---|
| D1 | "React 19 with **Vite ^8.3.5** build tool" | `README.md:102`; also `docs/product/overview.md` §2 "Vite 6, React Router 7, **MapLibre GL 5**, **deck.gl 9**", `PROJECT_CONTEXT.md:8/57` "Vite 6", `project-map.md` "Vite 6", `next-best-feature-recommendation.md:38` "MapLibre GL JS 6.6" | `package.json` → `vite ^8.3.1`, `maplibre-gl ^6.11.2`, `react-router ^8.4.0` + `react-router-dom ^7.18.4`, **no deck.gl** |
| D2 | "`POSTGRES_URL` … configured through `POSTGRES_URL`" (README:129, env row README:178, README:374) | `README.md:129,178,374` | `src/db/index.ts:49-52` reads `SQL_HOST/SQL_USER/SQL_PASSWORD/SQL_DB_NAME`. `POSTGRES_URL` appears in **0 code files** (Grep: only docs/adapters/AGENTS). Already self-declared as a gap in `technical-debt-audit.md:59` and AGENTS §15 — README still unfixed |
| D3 | "`resolveStorageProviderId()` falls back to Azure, so Azure is the only working upload path" | `README.md:126-127` | `src/types/storage.ts:86-88` returns `'azure'` **only if** `VITE_STORAGE_PROVIDER==='azure'`, else `'firebase'`. The code fallback is Firebase; README inverts it |
| D4 | "All API routes require Firebase ID token verification unless noted" | `README.md:299` | Not true as written; `/api/health`, `/api/places/nearby`, `/api/proxy`, `seed-if-empty`, `/api/mcp/*` and others differ; recent commits were specifically about *adding* auth (`17dee8f`, `a6a909c`). `docs/ai/…plan` boundary table says "Private requests return 401 … 403" as a *PROPOSED* requirement |
| D5 | "3D … unified single-canvas … one `TerrainHeroMap` instance … prior dual-canvas consolidated" | `README.md:88, 282-287` | `TerrainHeroMap.tsx` exists under `components/landing/`; `Map3DPage.tsx` and `MassingSimulator.tsx` and `Parcel3DMassingCard` also exist — `capability-map.md:35` itself calls 3D "overbuilt with multiple competing prototypes". Single-canvas claim not corroborated |
| D6 | "`@google/generative-ai` still declared with zero imports" | AGENTS §14; `technical-debt-audit.md:47` | **V** — `package.json` declares `^0.24.1` |
| D7 | "`gemini-2.5-pro` is a documented tier with NO call site — never describe it as active" | AGENTS §14 | `HANDOVER.md:98` lists `gemini-2.5-pro` as an **active model with routes** (`/api/gemini/zoning`, `/api/gemini/comparables`) that do not exist as such (real action protocol is `POST /api/gemini` with actions) — HANDOVER is the contradicted doc |
| D8 | Project status table "Core GIS / Valuation / Spatial / 3D / Multi-tenancy / Data Import / AI Agent = ✅ Implemented"; "PostgreSQL 🔧 in progress" | `README.md:521-536` | Contradicted the same week by `spatial-compliance-matrix.md:10` "SP-01..SP-06 are **release-blocking**" |
| D9 | "`Firebase Storage (development) with fallback to Azure`" | `README.md:358` | Firebase Storage bucket is **not provisioned** (AGENTS §12, README:507) |
| D10 | "`npm run test:security`" is a real, CI-gating suite | `docs/engineering/domains/git-and-ci.md:68` ("CI DOES gate on `npm run test:security` — the old 'not a test suite' framing is retired"); `ENGINEERING-CHECKLIST.md:225`; `AI-AGENT-GOVERNANCE.md:145` ("exit 0 (40 passing)") | **`test:security` does not exist in `package.json`** (15 scripts, verified). `ci.yml:96` runs `npx tsx src/services/planning/capewise-quality.regression.test.ts` directly. The guard `scripts/qa/verify-documented-scripts.mjs:60-67` scans only 6 surfaces (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.claude/rules/git-and-ci.md`, `.claude/rules/testing.md`, `.github/instructions/testing.instructions.md`) and therefore reports **"PASS - all 27 documented npm script(s) exist"** while `docs/engineering/**` is un-scanned. AGENTS §9's claim that the checker "now fails on any `npm run <name>` named in tracked governance" is **overstated**. The 40-passing figure is real but belongs to `test:quality` (VERIFIED: `SUMMARY passed=40 failed=0`) |
| D11 | Registry Entry Points: CW-MAP-005 → `/app/3d`; CW-ENT-003 → `/app/super-admin`; CW-ENT-005 → `/app/impersonation-logs`; CW-ENT-002 → `/app/tenant/*` | `docs/product/feature-registry.md:92,159,161,158` | Actual routes in `src/App.tsx:239,231,235,254-261` are `map3d`, `admin-dashboard`, `admin-impersonation-logs`, `/app/team`,`/app/roles`,`/app/permissions`,`/app/settings`. No `/app/3d`, no `/app/super-admin`, no `/app/tenant/*` |
| D12 | Recommends shipping **canonical synthetic SG26 keys** and lists "Missing/Malformed SG26 → mitigation: defensive fallback using `formatSyntheticSg26(erfNumber, suburb)`"; test strategy asserts "`C016` Cape Town prefix and synthetic record metadata" | `docs/product/next-best-feature-recommendation.md:41,52,126,133-141`; `docs/product/workflow-inventory.md:37,49` ("Success State … synthetic 26-char SG key"; "Services … `formatSyntheticSg26`") | `spatial-compliance-matrix.md:25` SP-02 declares exactly this SG26 synthesis a **P0 release-blocking fabrication** to be removed ("SG26 opaque exact source-issued id … do NOT swap in another guessed layout"). Also `formatSyntheticSg26` is a phantom symbol — the real export is `formatSg26Code` (`src/types/domain.ts:310`). Two product docs and the compliance matrix are in direct opposition, ~2 weeks apart |
| D13 | `technical-debt-audit.md` own numbers | lines 79–82, 110, 133, 141 | Calls the 433 kB `es` chunk "pdfmake … statically imported in `pdfGenerator.ts`" — pdfmake is **not a dependency**; `pdfGenerator.ts:50` imports `pdf-lib`. TD-08's entire premise is a phantom library. Server bundle is 21 MB today, not 19.8. `: any` grep = 559, not 827 |
| D14 | "`main` (HEAD)" is the supported primary branch; "renamed primary branch `master` to `main`" | `SECURITY.md:56-63` (incl. 2026-09-11 change note) | `origin/HEAD → origin/master`; local HEAD is `master`; both branches exist; `ci.yml:48` and `deploy-production.yml:45` trigger on `[master, main]`. The rename did **not** happen |
| D15 | Roadmap dependency graph "P4 [**Cloud Run**] ← needs P1+P2" | `docs/product/implementation-roadmap.md:131` | Same doc's risk table line 145 says "API has prod host (Azure App Service) … no Firebase App Hosting/Cloud Run planned". Internally contradictory, and Azure is correct per D2 + AGENTS §12 |
| D16 | "MISSING … Create `X`" statuses in `docs/ai/capewise-feature-matrix.md:24-46` and plan Tasks 3/6/7/8/9/10/11/12 | matrix + plan (both LAST-VERIFIED 2026-10-06, STATUS "PLAN READY FOR REVIEW", `:192` "implementation … pending") | **All now exist** as of `d00572a` (2026-10-07): `SG26Autocomplete.tsx`, `DockedHUDToolbar.tsx`, `BudgetGovernor.ts`, `TariffEstimator.tsx`, `RezoningWizard.tsx`, `HeritagePage.tsx`, `WorkspacesPage.tsx`, `MassingSimulator.tsx`, `ObliqueViewer.tsx`, `useVectorTileCache.ts`, `useTransitCatchment.ts`, `usePropertyWatchlist.ts`, `useLoCoords.ts`, `src/server/authGuard.ts`, `server/middleware/geometrySanitizer.ts`, `server/mcp/spatialServer.ts`, `avmService.ts`, `coordinateTransformService.ts`, `dossierPdfService.ts`, `floodRiskService.ts`, `osmQueryService.ts`, `sentinelStacService.ts`. The doc set describes a state that no longer exists |
| D17 | "Remaining Issues: Count: 0 / Critical Bugs: 0 / Major Bugs: 0 / Functional PASS / Accessibility PASS … all PASS" | `docs/testing/app-map-qa-report.md:355-386` (§14) | Same file's own header (`:7`) records "**new findings F9 3D crash, silent guest bookmark failure, / landing 116x decode errors**" from the 2026-10-04 engagement. The acceptance block is from the prior engagement and was never retracted |
| D18 | "`docs/superpowers/ (specs/, plans/, state/ — state/ is active-only)`" | `docs/README.md:31` | `docs/superpowers/state/` does not exist (`ls` verified) |
| D19 | "`docs/ai/gemini-integration.md` … superseded the former FastAPI/Ollama doc — **old copy archived**"; `technical-debt-audit.md:62` marks that drift "**RESOLVED**" | AGENTS §14; audit:62 | The phantom-stack prose is **still live and un-archived** in `docs/architecture/system-overview.md` (§2 Goals: Next.js/Laravel 11/FastAPI/Celery/Redis/Ollama; §10 docker-compose) and `docs/architecture/service-boundaries.md` (Laravel :8000, FastAPI :8080, pg_tileserv :7800, `INTERNAL_API_KEY`, Stripe webhooks). The archived copy in `docs/engineering/archive/2026-10-02-instruction-refactor/gemini-integration.fastapi-stack.pre-refactor.md` is a *different* file |
| D20 | "Google Maps Platform replacement `NOT_NEEDED` — MapLibre serves all vector tile needs; **no GMaps dependency**" | `docs/product/feature-registry.md:182` | `@vis.gl/react-google-maps ^1.10.1` + `react-map-gl ^8.1.2` are declared deps; `src/components/map/CoreMapViewer.tsx:74` gates on a Google Maps key; `server.ts` serves `/api/places/nearbySearch`, `/api/places/details/:placeId`, `/api/streetview/*`, `/api/maps/*`. GMaps is a live, load-bearing dependency |
| D21 | "PostGIS is the operational/interactive spatial store" (D4) / `docs/gis/postgis.md` "PostGIS Spatial Database Architecture" / D21 threshold pushdown N>250 | `research-decisions.md:30-35,157-164`; `docs/gis/postgis.md` | `implementation-roadmap.md:142` concludes the opposite with a dated probe: "P0.12 verified 2026-09-06: Drizzle schema has no geometry columns, `postgres-planning-schema.sql` is not loaded at runtime, all spatial math is Turf.js — **PostGIS is not a runtime dependency**". D4/D21 remain unimplemented **TBD** |
| D22 | "all 29 CapeWise routes … audited … zero actionable console errors" | `docs/qa/capewise-map-performance-audit.md:6,32,46` | `src/App.tsx` contains **62 `<Route>` elements** (VERIFIED `grep -c`), incl. `dashboard`, `planning`, `library`, `heritage`, `rezoning-wizard`, `planning/wizard`, `workspaces`, `admin-workspaces`, `/signin`, `/signup` redirects not in any route table |
| D23 | `docs/product/overview.md` §4 route table + §6/§7 service/hook lists | overview.md | Missing 10 live routes (above); lists `deck.gl`, `cobe`, `supercluster` in stack (deck.gl/cobe absent); `src/services/comparableSalesService.ts` listed (absent); `docs/product/product-backlog-matrix.md` cites `src/utils/pdfExport.ts` (absent) |
| D24 | README "Spatial Agent Tools" section lists 7 tools and calls `coctFY2025()` an agent tool | `README.md:312-323` | Registry has **15** tools (§4.5); `coctFY2025()` is a `SpatialComputationService` function, not a registered tool |
| D25 | `docs/agent/*.yaml` registries | `skill-registry.yaml:10` `"~/.gemini/config/skills/deep-dive/SKILL.md"` | AGENTS §16/§17 "zero machine paths in tracked governance" — live violation, self-acknowledged in AGENTS §15 |
| D26 | Duplicate doc pairs | `docs/security/24-hour-architectural-security-audit.md` (201 L) vs `-report.md` (140 L); `docs/gods-eye-view-provider-registry.md` (41 L) vs `docs/data/gods-eye-view-provider-registry.md` (39 L, both tracked, content differs) | Unreconciled duplicates — an index, not a source, exists for either |
| D27 | Stale line cites in canonical docs | AGENTS §5 (`server.ts:5991,6114,6397,6480,6563`) and `domains/municipal-valuation.md:28` (same) | Real locations today: `6276, 6349, 6589, 6672, 6755`. AGENTS §13 already adopts the correct practice ("cite the pointer, not the count/line") for tools but not for rates |
| D28 | Regression suite size | `product-backlog-matrix.md` "(26/26 PASS)"; `next-best-feature-recommendation.md:147` "all 33+ automated regression tests" | **40 checks** — `grep -c "await check("` = 40 and live run printed `SUMMARY passed=40 failed=0` (VERIFIED 2026-10-07) |

---

## 8. Risks & Weaknesses

**R1 — Documentation drift is the dominant project risk, not code.** 28 verified divergences above; three of them (`README.md:521-536` "✅ Implemented", `capability-map.md:132` "Accessibility COMPLETE", `app-map-qa-report.md:355-386` "Remaining Issues: 0") would let a new agent or buyer conclude the product is release-ready in the same week `spatial-compliance-matrix.md` declared six P0 blockers. **FACT.**
**R2 — A second, contradictory product doctrine exists.** The Sep-21/22 product corpus (`next-best-feature-recommendation.md`, `workflow-inventory.md`, `product-backlog-matrix.md`) prescribes synthetic SG26 and synthetic cadastral enrichment as the *desired* behaviour; the Oct-6 compliance matrix classifies the same as P0. Nothing in the older docs points forward to the newer. Any agent asked to "finish P0-2" would re-implement a blocker. **FACT.**
**R3 — Guardrail gap.** `scripts/qa/verify-documented-scripts.mjs` gives a green PASS while scanning 6 of ~725 markdown surfaces; `docs/engineering/**` (the highest-precedence canonical layer after AGENTS.md) is un-scanned and contains the phantom `test:security` claims. The phantom-script class of defect AGENTS §9 declares closed is still open in the canonical docs. **FACT.**
**R4 — Line-number citation as the doc primitive.** AGENTS §5/§14 and `domains/municipal-valuation.md:28` pin facts to `server.ts` line numbers in an 8,000-line file that grew 1,489 lines in one commit; they were wrong within 5 days. Docs that cite paths (not lines) held up. **FACT.**
**R5 — Trunk discipline breach + unpushed mass change.** `d00572a` (+8,628/−1,808, 240 files) committed directly on local `master`, unpushed; `main` diverges by 3 commits and `origin/main` is 65 behind; 28 `backup/stash-*` refs. Single-machine risk for the entire recovery program. **FACT** (`git rev-list --left-right --count origin/master...HEAD` → `0 2`).
**R6 — Phantom-stack docs are still in the canonical `docs/architecture/` tree** (`system-overview.md`, `service-boundaries.md`) and are exactly the kind of file an injection-hygeneic agent would still treat as architecture. They also contradict AGENTS §1 ("no Docker, no Python/Go services"). **FACT.**
**R7 — Secrets-adjacent hygiene.** `credentials_export.md` ("Generated Seeder Credentials") and `seeded_credentials.json` sit at repo root; both are gitignored (`.gitignore:21-22`) and untracked — **correct** — and `docs/superpowers/specs/2026-10-06-agent-governance-migration-design.md` already lists them as root cleanup. Separately, `docs/testing/app-map-qa-report.md:53` records a concrete dev SuperAdmin Firebase UID in a **tracked** doc; values were not reproduced here. Recommend scrubbing identifiers from tracked QA docs. **FACT (existence/line); handling concern.**
**R8 — No measurable success criteria.** §3.6: two KPI mentions across 725 docs, no SLA, no adoption or accuracy targets; Lighthouse is the only quantified gate and its baselines live in three different docs with different dates. **FACT.**
**R9 — Unbounded/mocked data paths presented as analytics** (Cluster D) directly under the D9 "evidence-or-labelled" mandate and AGENTS §10 P0 trust rule; `ValuationExplainPanel.tsx:313-314` openly ships constant proxy scores. **FACT.**
**R10 — Duplicate live surfaces** (3 deprecated search components + `OmniSearchPalette`; two layer-capability registries; two eslint configs; two Playwright configs (declared intentional at `docs/README.md:38`) ; two security-audit docs; two provider registries; `react-router` 8 + `react-router-dom` 7). Some are deliberate, several are not documented as such. **FACT.**

---

## 9. Gaps (scaffolded-but-unwired / missing)

- **CARTO integration (D3, D5 "engine", roadmap 2.5/2.6)** — all Backlog; `carto-strategy.md`, `docs/research/carto-capability-map.md` exist, zero code path found. **MISSING.**
- **Shared `agent-core` package extraction (roadmap 4.6)** — Backlog. **MISSING.**
- **Per-tenant budget guardrails (roadmap 2.4 "In Progress"; D8/D20)** — `BudgetGovernor.ts` now exists (2026-10-07) but `spatial-compliance-matrix`/plan record budget as hardcoded in `server.ts` agent routes and `requiresAuth/egress` fields as unenforced; post-`d00572a` state **TBD**.
- **Earth Engine / terrain compute** — declared "not implemented" at `server.ts:5333-5342`. **STUB.**
- **PostGIS pushdown (D4/D21), bi-temporal ledger + quarterly delta ingestion (D22)** — no runtime evidence; `postgres-planning-schema.sql` documented as not loaded. **DESIGN ONLY.**
- **PMTiles static cadastre (D18)** — `pmtiles ^4.5.0` declared, solar pilot bake referenced (`implementation-roadmap.md:68` "Pilot"); full 700k-parcel archive is a **Pilot/TBD**, and `scripts/output/solar-coverage-boundary.json` is regenerable-only output (`docs/README.md:40`).
- **Sectional-title child units (OQ-001)**, **Deeds Office transaction ledger (CW-VAL-005, OQ-002, `ParcelDetailPage.tsx:189`)**, **Section 13 certificate assistant (feature-backlog P0-3)**, **heritage drafting (CW-PLN-004)** — explicitly partial.
- **Workspace administration UI, heritage route, planning wizard** — `MISSING (name)` on 2026-10-06, files created 2026-10-07; **acceptance not yet evidenced** (browser QA is required by the plan and is not re-recorded).
- **Docs absent by design:** no root `ROADMAP.md`/`DECISIONS.md`/`TECH_DEBT.md`/`RISK_REGISTER.md`/`PROJECT_STATUS.md`/`HANDOFF_REPORT.md` (VERIFIED absent; the last is still cited by `CHANGELOG.md:158,171`); the equivalent content is scattered as archived copies in `docs/archive/historical-audits/`. No consolidated index of D1–D23. No user manual, no admin/billing guide, no full API reference (self-declared `README.md:514-519`).
- **QA evidence is machine-local:** 27 PNG/JSON artifacts referenced by tracked `docs/qa/` and `docs/testing/` reports are gitignored (`docs/README.md:42`) — a fresh clone gets conclusions without their evidence.

---

## 10. Open Questions

1. Which doctrine governs SG26/cadastral synthesis — `docs/product/next-best-feature-recommendation.md` + `workflow-inventory.md` (prescribe it) or `docs/ai/spatial-compliance-matrix.md` SP-01/SP-02 (P0 blocker, remove it)? Until decided, the product docs and the compliance matrix will keep generating opposite instructions.
2. Is the plan's Task status (2026-10-06) or HEAD `d00572a` (2026-10-07) the source of truth? Every "MISSING" row in `capewise-feature-matrix.md` is now a created file — has any of it passed the gates and browser QA the plan requires?
3. Which branch is trunk? `origin/HEAD → origin/master`, `SECURITY.md` says `main (HEAD)`, local `main` is +3 vs `master`, `origin/main` is −65. Do we finish the announced rename or retract `SECURITY.md`?
4. What actually happened to `npm run test:security`? Three canonical docs assert CI gates on it and a 40-passing result; `package.json` has no such script and `ci.yml:96` runs `test:quality`. Either add the script or correct all three docs (and widen `verify-documented-scripts.mjs` beyond 6 surfaces).
5. Are `docs/architecture/system-overview.md` and `service-boundaries.md` (Next.js/Laravel/FastAPI/Celery/Docker) superseded-and-to-be-archived, or a retained future-state target? They directly contradict AGENTS §1 and are labelled "RESOLVED" in `technical-debt-audit.md:62` but were never moved.
6. Which architecture doc is canonical: `ARCHITECTURE.md` (145 L, GMP-focused, recommends non-existent `/api/*` routes) vs `spatial-intelligence-architecture.md` (72 L) vs `system-overview.md` vs `PROJECT_CONTEXT.md` vs `FRONTEND_APPLICATION_INTELLIGENCE.md` (607 L)?
7. Should ADR sequences be consolidated? `ADR-0001`/`ADR-0004` name different decisions in two trees; `ADR-0016` duplicates `ADR-0001`; both trees defer consolidation to "owner acceptance".
8. Where is the canonical D1–D23 register surfaced to readers? Only `research-decisions.md`; `D15` is referenced twice elsewhere but does not exist as an entry (its content is D20).
9. Can the 15 agent-tool, 62-route, 40-check counts be auto-derived in docs (runtime probes) instead of hand-stated, given the documented history of stale counts (9 → 18 → 15) and stale route tables (29 vs 62)?
10. Do we accept `@vis.gl/react-google-maps` as a permanent dependency or enforce `feature-registry.md:182`'s "no GMaps dependency" claim? The two cannot both stand.
11. Is PostGIS in scope (D4/D21, `docs/gis/postgis.md`) or out (roadmap:142 verified non-dependency)? Same question for BigQuery (AGENTS §12 silent, README:118 "Analytics workloads", roadmap:141 "STAC hedge").
12. What are the product's success metrics? No KPI/SLA exists in 725 docs; the Lighthouse target (≥80) is the only quantified gate.
13. Are `framer-motion` + `motion` (same version) and `react-router@8` + `react-router-dom@7` intentional? If not, which is canonical and who migrates?
14. Is the 21 MB `dist/server.cjs` acceptable for Azure App Service cold start, or does TD-03 (externalise heavy Node deps) have an owner/date? Its premise has already drifted from 19.8 MB.
15. Who owns the 12-doc `docs/competitive/` corpus and its benchmark numbers (5.1 MB / 8.4 s vs "CapeWise 1.8 s")? No in-repo harness reproduces them.
16. Should the 9,186-line `docs/archive/historical-audits/` corpus (incl. agents-swarm transcripts with imperative text) be indexed and clearly quarantined as untrusted data per AGENTS §17?
17. Should dev Firebase UIDs/seeded admin identifiers be scrubbed from tracked QA reports (`app-map-qa-report.md:53`) and `.env.example`'s "real-looking admin emails" (AGENTS §15)?
18. Do we retain both `docs/security/24-hour-architectural-security-audit*.md` files and both `gods-eye-view-provider-registry.md` copies, or consolidate?
