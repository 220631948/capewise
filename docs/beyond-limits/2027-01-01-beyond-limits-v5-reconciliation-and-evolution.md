<!--
FILE: docs/beyond-limits/2027-01-01-beyond-limits-v5-reconciliation-and-evolution.md
PURPOSE: CapeWise Beyond Limits v5 autonomous evolution report (Deliverables A-H), live Git repository reconciliation inventory & execution report, and /grill-me operator decision gate.
LAST-VERIFIED: 2027-01-01 (verified against origin/master f87170976, local HEAD fix/live-browser-audit-polish 98c040084, live GitHub PR GraphQL snapshot of 160 open PRs ordered by UPDATED_AT DESC, live production health probes, and local 20-test unittest + repo QA gates)
CHANGE NOTES:
  - 2027-01-01: Authored Beyond Limits v5 reconciliation & evolution report alongside Python reconciliation automaton (`scripts/automation/git_reconcile_automaton.py`) and test suite (`scripts/automation/test_git_reconcile_automaton.py`). All backlog proposals remain PROPOSED pending owner intake into `docs/planning/15-NEXT-WORK-QUEUE.md`.
  - 2027-01-01 (review & hardening pass): Re-audited live against `origin/master` (`f87170976e88`, 160 open PRs) after hardening the Python automaton (global-flag/refspec guardrail bypass fixes, attached-HEAD invariant check, broken-symlink lossless snapshot, `-z` merge-tree + committed-branch overlap, GraphQL `UPDATED_AT DESC` merged-PR matching catching 3 additional `ALREADY_INTEGRATED` PRs `#1951`/`#1877`/`#1891`, secondary worktree ongoing-op detection catching `.worktrees/p2-1b` dangling `REBASE_HEAD`, stash `--include-untracked` + trunk integration checks, and branch unpushed/duplicate-SHA/remote-merged auditing).
-->

# CapeWise: Git Reconciliation Audit & Beyond Limits v5 Evolution Report

> **Date:** 2027-01-01 (UTC)
> **Working branch:** `fix/live-browser-audit-polish` @ `98c040084f01` (42 dirty paths; 131 commits behind `origin/master`)
> **Canonical trunk (`origin/HEAD`):** `origin/master` @ `f87170976e88` (local `master` @ `98c040084f01`)
> **Legacy secondary branch:** local `main` @ `c57775713590` / `origin/main` @ `02998b010a5d` (months diverged; protected by Ruleset `#22940676`)
> **Pre-deploy invariant (`verify-invariant`):** **FAIL (BLOCKED — DEPLOYMENT STOPPED)**
> **Automation delivered:** [git_reconcile_automaton.py](../../scripts/automation/git_reconcile_automaton.py) + [test_git_reconcile_automaton.py](../../scripts/automation/test_git_reconcile_automaton.py)

---

## Part 1 — Git Repository Reconciliation, Synchronisation & Deployment Report

### 1. Repository Status & Safety Checkpoints Created

| Ref / Surface | Starting State | Ending State | Notes |
| --- | --- | --- | --- |
| Current working branch (`HEAD`) | `fix/live-browser-audit-polish` @ `98c040084f01` | Unchanged (`98c040084f01`) | Preserved intact; lossless snapshots saved to `refs/backup/reconcile-20270101/dirty-worktree` and `refs/backup/reconcile-20270101-v2/dirty-worktree` (all 42 paths) |
| Local `master` | `98c040084f01` | Unchanged (`98c040084f01`) | 0 ahead / 131 behind `origin/master` (pure fast-forward available once dirty branch & PR queue stabilize) |
| Remote `origin/master` | `98c040084f01` (stale local tracking) | Fetched → `f87170976e88` | Live GitHub Actions `Auto-Update PR Branches and Auto-Merge` actively advancing `origin/master` (`#2010`, `#2056` landed during audit) |
| Local `main` / `origin/main` | `c57775713590` / `02998b010a5d` | Unchanged (backed up) | Legacy pre-consolidation branch; `AGENTS.md → "Git workflow"` designates `origin/HEAD` (`master`) as sole trunk |
| Dangling Git operations | Primary `.git/rebase-merge` + `.git/REBASE_HEAD` (`23b506df49cd`); secondary `.worktrees/p2-1b` `REBASE_HEAD` (`43755cadad1d`) | Preserved & backed up | **CRITICAL:** Primary stuck on `refs/heads/pr-1768` (1/68 commits, 67 remaining) while `HEAD` is `fix/live-browser-audit-polish` (`dangling_head_mismatch=true`). Do **not** run `git rebase --abort`. Secondary `.worktrees/p2-1b` also holds a dangling `REBASE_HEAD`. |
| Lossless backup refs created | None for 2027-01-01 | Additive backup refs under `refs/backup/reconcile-20270101/*` and `refs/backup/reconcile-20270101-v2/*` | Zero working-tree, index, branch, or stash mutations |

**Forensic Production Drift Warning (CRITICAL):**
Live Firebase Hosting (`https://capewise-fd-dev.web.app`, `last-modified: Wed, 30 Dec 2026 16:50:56 GMT`) currently serves `https://gis.westerncape.gov.za` inside its `Content-Security-Policy` header — a change that exists **only** in the uncommitted local working tree on `fix/live-browser-audit-polish` (`firebase.json` + `src/server/contentSecurityPolicy.ts`), **not** on `origin/master` (`f87170976e88`). Deploying `origin/master` before reconciling `fix/live-browser-audit-polish` would regress live production CSP and WCG live-layer mirrors.

### 2. Pull Request Reconciliation Inventory (160 Open PRs Audited Live)

Audited live via chunked GitHub GraphQL (`git_reconcile_automaton.py audit` executed from `/tmp` with `--repo`, querying open PRs and recently merged PRs ordered by `UPDATED_AT DESC`) against the active Ruleset `#22940676` (`Protect Default Branch (master & main)`: PR required, `required_review_thread_resolution: true`, `strict_required_status_checks_policy: true`, required context: `CI & Security Checks`, `current_user_can_bypass: "never"`).

- **Author distribution:** 160/160 open PRs authored by `google-labs-stitch[bot]`, targeting `master`.
- **Execution status:** **Audited and classified; zero PRs merged by this run** because (a) 0 PRs are `CLEAN` (`strict_required_status_checks_policy` requires up-to-date branches), (b) GitHub Actions `Auto-Update PR Branches and Auto-Merge` is concurrently updating and merging branches on `origin/master` (concurrent agent mutations on the same trunk violate single-owner coordination), and (c) 16 competing duplicate clusters, 4 already-integrated open PRs, and 2 systemic CI failure patterns require coordinated remediation first.

| Classification | Count | Disposition |
| --- | ---: | --- |
| `READY_TO_MERGE` | 0 | None currently `CLEAN` against moving `origin/master` |
| `NEEDS_REBASE` | 30 | Green required check (`CI & Security Checks == SUCCESS`), `MERGEABLE`, 0 unresolved threads, non-duplicate, non-high-risk; `BEHIND` trunk |
| `HAS_CONFLICTS` | 6 | `CONFLICTING` / `DIRTY` against `origin/master` (`#1894`, `#1929`, `#1954`, `#1973`, `#1981`, `#2120`) |
| `DUPLICATE` | 19 | Redundant competing implementations across **16 duplicate clusters** |
| `ALREADY_INTEGRATED` | 4 | `#1951` (→ `#1944`), `#1877` (→ `#1889`), `#1891` (→ `#1888`), `#2112` (→ `#2133`) |
| `BLOCKED` | 98 | Failing `Lint, Typecheck & Build` (85 PRs), failing test shards, pending/recomputing checks or mergeability, or unresolved review threads |
| `DRAFT` | 0 | None |
| `REQUIRES_HUMAN_REVIEW` | 3 | `#2033` (`.github/workflows/*`), `#1978` (`.github/workflows/ci.yml`), `#1899` (`firebase.json`); note `#1961` (`firestore.rules`) is currently `BLOCKED` on failing checks and also flagged high-risk |

**Two Systemic CI Root Causes Discovered:**
1. **Inherited GitGuardian Alert (`123/160` open PRs):** Incident `#44271187` ("Generic Password") on trunk commit `3376e7...` (`scripts/commercial-recovery-out-of-band.http.test.ts`) fails `GitGuardian Security Checks` on most PRs that merge `master`. It is **not** a required check under Ruleset `#22940676`, so it turns GitHub's combined `statusCheckRollup` red even when `CI & Security Checks` succeeds.
2. **Design Token / AST Gate Drift (`85/160` open PRs failing `Lint, Typecheck & Build`):** Sampled failures (e.g., `#2118`) fail on `Run UI Design Token Check` after trunk tightened token ratchets in `#2009`, `#2057`, and `#2086`. Additionally, `origin/master` commit `108c51d3e` failed `Tests (shard 4/4)` on `2027-01-01T00:11Z`.

**16 Verified Competing Duplicate Clusters (Canonical Candidate ← Duplicates):**
1. `#2152` ← `#2156`, `#2158` (public `/wayleave-screener` with teaser/B2B checkout)
2. `#1938` ← `#1939` (provincial farm dossier EO + sealing — verify against merged `#1909`/`#1937`/`#1972`)
3. `#1991` ← `#2109` (Sentinel-2 COG reflectance sampler + unified EO cards)
4. `#1948` ← `#1955` (unified dossier sealing, branding & quota persistence)
5. `#1934` ← `#1936` (RAG GIN/GIST indexes + parallel query + bounded fallback)
6. `#1873` ← `#1870` (Valhalla routing: App Service sidecar vs Azure Container Apps — architectural choice)
7. `#1869` ← `#1895` (Cloud Functions deploy + Cloud Scheduler watchlist trigger)
8. `#1999` ← `#1892` (unified spatial monitoring state engine)
9. `#2029` ← `#2054` (interactive suburb stress panel + live cross-layer radar join)
10. `#2128` ← `#2126` (ECD & primary clinic siting workbench; see also `#2129` PermitWise screener)
11. `#2132` ← `#2106`, `#2111` (ArcGIS HTTP 200 error normalization & cache blocking)
12. `#2024` ← `#1896`, `#1898` (unify DMS 2015 zoning engines onto `DmsScheduleRepository`)
13. `#1933` ← `#1928` (tile proxy byte-bounded LRU cache + single-flight coalescing)
14. `#1961` ← `#1943` (site-assembly summary vs on-demand geometry split)
15. `#1882` ← `#1872` (CSP `connect-src` expansion for 5 geospatial hosts)
16. `#1904` ← `#1890` (routed accessibility scorecard wiring across surfaces)

### 3. Branch, Dirty Working Tree, Stash & Worktree Reconciliation

- **Local & remote branches (`436` local; `1,214` remote-tracking branches excluding symbolic `origin/HEAD`):** `118` local branches fully merged into `origin/master`; `318` ahead of `origin/master` (`206` human/feature, `74` bot/tmp/pr, `38` backup/wip). Local branch hygiene signals: **`24`** local branches have unpushed commits relative to their upstream, **`19`** have `[gone]` upstreams, and **`33`** duplicate-SHA local branch groups point to identical commits. On `origin`, `89` remote branches are merged into `origin/master` and `1,125` are unmerged. Zero branches deleted without approval.
- **Dirty working tree on `fix/live-browser-audit-polish` (`git merge-tree --write-tree --name-only -z` dry-run against `origin/master` `f87170976e88`):**
  - `42` dirty paths (`37` modified + `5` untracked including this report and the automaton/tests); `22` overlapping files with `origin/master` (`12` auto-merge cleanly; **`10` content conflicts**); `20` disjoint local files.
  - Conflicting paths requiring semantic resolution: `firebase.json`, `package.json`, `server.ts`, `src/components/planning/CadDxfExportCard.tsx`, `src/config/cctOpenDataConfig.ts`, `src/pages/app/BillingExplorerPage.tsx`, `src/registry/gisEndpoints.ts`, `src/registry/mapLayerRegistry.ts`, `src/server/contentSecurityPolicy.ts`, `src/source_connectors/cctOpenDataClient.ts`.
  - Crucial architectural overlap: local `fix/live-browser-audit-polish` redirects several broken `esapqa` layers to WCG SpatialDataWarehouse mirrors (`WCG_SERVICES`), whereas `origin/master` merged `#2094`, `#2096`, `#2099`, `#2117`, and `#2010` (live AGOL catalog discovery + consolidated multi-host failover ArcGIS client). Resolving these 10 files requires choosing WCG fallback vs AGOL primary (or chaining AGOL primary → WCG fallback).
- **Stashes (`43` preserved; audited with `--include-untracked` and read-only `merge-tree` integration check against `origin/master`):**
  - **`3` `ALREADY_INTEGRATED`** (`stash@{5}`, `stash@{11}`, `stash@{33}` — confirmed zero diff against `origin/master`, retained pending explicit drop approval).
  - **`7` `CLEAN_UNINTEGRATED`** (including `stash@{0}` `preserve-pr1768-package-manifest-2026-12-30` and `stash@{1}` `preserve-pr1768-citation-drift-baseline-2026-12-30`).
  - **`33` `CONFLICTS_WITH_TRUNK`** (including `stash@{2}` `temp-master-cleanup`).
  - **`7` stashes contain untracked files (`^3`)** previously hidden from plain `git stash show`: `stash@{15}` (44 total / 33 untracked), `stash@{16}` (70 total / 65 untracked), `stash@{19}` (43 / 19), `stash@{35}` (10 / 1), `stash@{37}` (24 / 12), `stash@{39}` (7 / 2), `stash@{42}` (9 / 6). Zero stashes dropped.
- **Worktrees (`22` inspected including per-worktree ongoing-op detection):**
  - `1` primary dirty worktree (`/mnt/storage_500gb/home-mr/Desktop/capewise`, 42 dirty paths, dangling `rebase-merge` + `REBASE_HEAD`).
  - `1` secondary worktree with **dangling ongoing Git op** (`KEEP_ONGOING_GIT_OP`): `.worktrees/p2-1b` (`DETACHED`, modified `scripts/qa/run-map-browser-qa.ts`, plus dangling `REBASE_HEAD` `43755cadad`).
  - `2` additional secondary dirty worktrees (`KEEP_DIRTY`): `.claude/worktrees/beyond-limits-v2` (untracked `.learning/state.json`), `.wt/laneD` (untracked `lighthouse-out/test-root-desktop.json`).
  - `9` clean worktrees with unmerged commits (`KEEP_UNMERGED`): `capewise-wt-symb-slice`, `.worktrees/p2-integration`, `.worktrees/beyond-limits-v3`, `.worktrees/landing-map-craft`, `.worktrees/qa-ui-ux-remediation`, `.wt/laneA`, `.wt/laneB`, `.wt/laneC`, `.wt/laneE`.
  - `9` clean worktrees with 0 unmerged commits and no ongoing ops (`SAFE_TO_PRUNE_AFTER_CONFIRM`): `capewise-wt-docs-cw-nf`, `.claude/worktrees/reconcile-20261206`, `.worktrees/p2-1a`, `.worktrees/p2-2a`, `.worktrees/p2-2b`, `.worktrees/p2-3a`, `.worktrees/p2-3b`, `.worktrees/verify-trunk`, `.wt/bisect`.

### 4. Git Synchronisation & Deployment Gate Status

- **Invariant verification (`python3 -B scripts/automation/git_reconcile_automaton.py verify-invariant`):** Exited `2` (`FAIL`):
  - `head_attached`: `true` (`refs/heads/fix/live-browser-audit-polish`)
  - `head_matches_local_trunk`: `true` (`98c040084f01`)
  - `local_trunk_matches_remote_trunk`: `false` (`98c040084f01` vs `f87170976e88`)
  - `head_matches_remote_trunk`: `false`
  - `working_tree_clean`: `false` (`42` dirty paths)
  - `index_clean`: `true`
  - `trunk_diff_empty`: `false`
  - `no_ongoing_or_dangling_git_ops`: `false` (primary `.git/rebase-merge` + `.git/REBASE_HEAD`; secondary `.worktrees/p2-1b` `REBASE_HEAD`)
- **Live deployment probes (read-only):**
  - Azure API (`https://capewise-fd-dev-api.azurewebsites.net/api/health`): HTTP `200`, `{"status":"ok","mode":"production","hasAdmin":true}`.
  - Firebase Hosting (`https://capewise-fd-dev.web.app`): HTTP `200`, `last-modified: Wed, 30 Dec 2026 16:50:56 GMT`.
  - Both `az` (`Azure for Students`) and `firebase` CLI logins verified active, and `scripts/deploy-all.sh` (`npm run deploy:all`) verified as the canonical dual-cloud release entrypoint.
- **Deployment status:** **NOT DEPLOYED — STOPPED AT DEPLOYMENT GATE.** Five independent blockers prevent deployment: (1) invariant failure, (2) live production CSP regression hazard if `origin/master` deploys before `fix/live-browser-audit-polish` is merged, (3) dangling rebase state in primary repo and `.worktrees/p2-1b`, (4) active GitHub Actions merge queue with 160 open PRs & `108c51d3e` shard 4/4 failure, and (5) no explicit human release approval for this run.

---

## `/grill-me` — Operator Decision Gate (Required Before Mutating Waves)

Before executing any mutating Git/GitHub or deployment wave, confirm your preferred option on these six concrete decisions:

1. **Dangling `.git/rebase-merge` (`pr-1768`, 67 commits remaining) & `.worktrees/p2-1b` `REBASE_HEAD`:**
   - **Option A (Recommended):** Move primary `.git/rebase-merge` + `.git/REBASE_HEAD` into `.ai-memory/archived-rebase-pr1768/` (already backed up at `refs/backup/reconcile-20270101*/dangling-rebase-*`) and archive `.worktrees/p2-1b`'s `REBASE_HEAD` without touching `HEAD` or working files.
   - **Option B:** Leave both untouched and do all future branch work in a fresh clean worktree branched from `origin/master`.
2. **GIS Layer Failover Strategy on the 10 Conflicting Files (`fix/live-browser-audit-polish` vs `origin/master`):**
   - **Option A (Recommended):** Rebase `fix/live-browser-audit-polish` onto `origin/master`, keeping `origin/master`'s live AGOL catalog discovery (`#2117`/`#2094`) + consolidated multi-host failover client (`#2010`) as primary while retaining WCG SpatialDataWarehouse (`https://gis.westerncape.gov.za`) as secondary mirror + keeping `POST /api/csp-report`, `requireAuth()` on `/api/admin/bootstrap`, `RezoningWizard` fixes, and `geminiRoutes.ts` 503 hardening.
   - **Option B:** Keep `WCG_SERVICES` as primary for the CoCT layers that failed live browser QA and override AGOL defaults.
3. **16 Competing Stitch PR Clusters + 4 Already-Integrated PRs (`#1951`, `#1877`, `#1891`, `#2112`):**
   - **Option A (Recommended):** Temporarily pause `Auto-Update PR Branches and Auto-Merge`, close the 4 `ALREADY_INTEGRATED` PRs + 19 lower-ranked duplicate PRs with cross-link comments, and let CI drain the remaining 30 clean `NEEDS_REBASE` PRs cleanly.
   - **Option B:** Close only the 4 `ALREADY_INTEGRATED` PRs and leave all 16 clusters open for manual per-PR diff review.
4. **Valhalla Routing Deployment Architecture (`#1873` vs `#1870`):**
   - **Option A (Recommended for Azure for Students cost ceiling):** `#1873` (App Service sidecar with baked Cape Town tiles — zero extra Container Apps resource billing).
   - **Option B:** `#1870` (Dedicated private Azure Container Apps deployment — better isolation/scaling, separate compute billing).
5. **Legacy `main` / `origin/main` Divergence (`c577757135` / `02998b010a` vs `master` `f87170976e`):**
   - **Option A (Recommended):** Keep `master` as sole trunk per `AGENTS.md → "Git workflow"`, retire/archive `main` only after updating Ruleset `#22940676` and CI triggers.
   - **Option B:** Open a sync PR merging `master` → `main` so both branches stay pinned to the exact same SHA.
6. **Production Release (`npm run deploy:all`) Authorization:**
   - **Option A (Recommended):** Hold production deployment until Wave 0–4 pass `verify-invariant` + `npm run gates` + `origin/master` shard 4/4 green, then explicitly authorize `npm run deploy:all`.
   - **Option B:** Authorize an immediate staging/preview verification first.

---

## Part 2 — CapeWise: Beyond Limits v5 Deliverables (A–H)

### A. Current-State Assessment (Verified Against `origin/master` `f87170976` + Local Workspace)

Between `98c040084` (Dec 30) and `f87170976` (Jan 1), **131 commits** landed on `origin/master`, substantially expanding CapeWise beyond v4:

| Capability Domain | Status | Verified Implementation Evidence | Known Gap / Technical Debt |
| --- | --- | --- | --- |
| Core WebGIS, Cadastre, Zoning & DMS 2015 | **VERIFIED EXISTING** | React 19 + Vite 8 + MapLibre GL 6 + Turf modular subpackages; `coctFY2025()`, `DmsScheduleRepository`, `verify-dms-schedule.mjs`; live CoCT SG26 adapter (`#1889`) & AGOL catalog discovery (`#2117`, `#2094`) | 3 unmerged competing PRs (`#1896`/`#1898`/`#2024`) still attempt DMS unification; live `esapqa` endpoints intermittently degrade |
| Vertical Planning & Infrastructure Workbenches | **VERIFIED EXISTING (FRAGMENTED)** | Shipped on `origin/master`: PermitWise, Rezoning Wizard, Site Assembly, Solar Dispatch/Financing, Valuation Appeals (Dual-Model SAPOA), Billing Explorer (`#2096`/`#2099`), PBSA/NSFAS (`#2002`), WCLA Liquor (`#2135`), Outdoor/DOOH (`#2133`), Energy Wheeling (`#2113`/`#2125`), Corridor Trenching (`#2008`), Provincial Farms (`#1909`/`#1937`/`#1972`) | ~15 separate vertical workbenches lack a unified cross-workbench "Highest & Best Use" comparator; ECD/Clinic (`#2126`/`#2128`/`#2129`), EPC (`#2007`), Adaptive Reuse (`#1986`), Industrial/DC (`#2006`), SuDS (`#2003`), Telecom/EV/BESS (`#2001`) still queued in open PRs |
| CAD / 3D Massing & Sealed Dossiers | **VERIFIED EXISTING** | Pure-TS AutoCAD R2000/R12 DXF (`#2095`/`#2098`), public `/cad-preview` (`#2062`), `pdf-lib` sealed PDFs, `/verify/:sealId` with direct PDF digest lookup (`#2116`), atomic quota & branding (`#1937`) | Duplicate sealing PRs (`#1948`/`#1955`); IFC/OBJ 3D export remains stranded on older local branch `feat/pbi015-sectional-units-map-layer` (`535cb2bfe`) |
| Earth Observation, Wildfire & Environmental | **PARTIALLY IMPLEMENTED** | Server-only Sentinel-2 COG sampler, STAC item tiling (`#1919`), registry-managed EO/fire providers (`#2079`), server FIRMS loader (`#1988`), flood screener (`EnvironmentalHazardService`) | Competing COG PRs (`#1991`/`#2109`, `#2076`/`#2077`) & PostGIS flood unification (`#2124`) open; no nightly precomputed suburb/erf spectral parquet |
| Suburb Stress 360° & Acquisition Radar | **PARTIALLY IMPLEMENTED** | Live paginated GV2022/GV2025 stress service + fail-closed Acquisition Radar (`#2023`, `#2078`) | Live multi-layer cross-join (`DATA-031`/`032`/`033`/`041`) still queued in competing PRs (`#2029`/`#2054`); relies on runtime ArcGIS fan-out rather than pre-joined analytical tables |
| Vector Tiling & Cadastre Scale (`PBI-051`) | **PARTIALLY IMPLEMENTED** | Spatial-bucketed imported layer tiles (`#2115`); PMTiles client/route scaffolding exists | Master ~700k-parcel PMTiles archive still unbuilt (`M1-M5` unrun per `docs/planning/15-NEXT-WORK-QUEUE.md`); no DuckDB/GeoParquet analytical store |
| Routed Accessibility (`PBI-053`) | **BLOCKED (ARCH CHOICE)** | Straight-line radial scorecard live with mandatory disclaimer | Valhalla routed isochrone deployment split between `#1873` (App Service sidecar) vs `#1870` (Azure Container Apps) |
| GeoAI, RAG & Outbound MCP v2 | **VERIFIED EXISTING** | `src/agent-core` (framework-free, `MAX_STEPS=8`), deterministic underwriting intents (`#1983`), lexical RAG with `search_tsv` GIN indexes (`#2005`), MCP v2 with SSRF/egress/budget guards & tenant API keys (`#1942`, `#1989`, `#2020`, `#2032`), `/llms.txt` + `/.well-known/*` | Public `/developers` sandbox portal (`#2063`) & MCP bylaw RAG wiring (`#1981`) still open; no multi-workbench synthesis prompt |
| Security, Tenancy & CI/CD Governance | **PARTIALLY DEGRADED** | Active Ruleset `#22940676`, 5-job `ci.yml` + CodeQL + Gitleaks pinned CLI, POPIA self-serve export/delete (`#2055`), out-of-band admin invites (`#1975`) | **Critical ops debt:** GitGuardian incident `#44271187` fires on 123/160 PRs; `108c51d3e` failed shard 4/4; 160 open Stitch PRs with 16 duplicate clusters and 4 already-integrated PRs; live Firestore rules still behind `master` (`R-OPS-03`); `__pycache__/` missing from `.gitignore` |

**Local Tooling Inventory (Verified Installed vs Unavailable):**
- **Installed locally:** `python3` (`3.14.11`), `node` (`v24.22.2`), `npm`, `gh` (authenticated), `gitleaks`, `az` (logged in), `firebase` (logged in), `docker`, `psql`, `qgis`, `gdalinfo`/`ogrinfo`, `rea` (`/home/mr/.npm-global/bin/rea`).
- **Not installed locally (do not claim used):** `craft-anything`, `duckdb` CLI, `tippecanoe`, `pmtiles` CLI, `actionlint`, `zizmor`, Linear/Notion MCP connections.

### B. Competitor & Open-Source Intelligence (Clean-Room Synthesis)

| # | Reference Platform / OSS Project | Observed Capability | User Problem Solved | UX & Technical Approach | Clean-Room CapeWise Application | Differentiation & Complexity | Sources & License |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **Zoneomics** | AI/NLP extraction of fragmented municipal zoning bylaws into queryable parameters & instant Zoning Briefs | Eliminates reading 400-page municipal scheme PDFs per parcel | Address/lat-lon lookup → structured height/FAR/setback/permitted-use JSON + API + CAD/Bentley integrations | Expand CapeWise's `DmsScheduleRepository` beyond CoCT into a **Western Cape Multi-Municipality Zoning Crosswalk** (Stellenbosch, Drakenstein, Overstrand, Swartland, George) with `ZeroInventionValue` provenance & verbatim bylaw URLs | Zoneomics is US-focused; CapeWise pairs statutory SA scheme math with 3D massing & CAD DXF (`M`) | Zoneomics product docs (commercial; clean-room pattern only) |
| 2 | **Regrid (Standardized Zoning)** | Uniform cross-jurisdiction zoning schema (`zoning_type`, `subtype`, numeric controls, local `_LABEL` + source link) over parcel polygons | Enables portfolio screening across municipal boundaries without losing legal traceability | County/municipality GeoParquet/bulk parcel feeds joined to canonical zoning table via `zoning_id` | Adopt standardized cross-municipality zoning attribute contract alongside raw municipal code + gazette version hash (`ADR-0022`) | Unlocks Western Cape regional developers & REITs (`M`) | Regrid Standardized Zoning schema docs (commercial; clean-room pattern) |
| 3 | **LightBox Zoning Intelligence** | Multi-key parcel/zoning lookup (`Parcel_LID`, address, polygon) for CRE lender underwriting | Fast risk mitigation against non-conforming uses & density caps during due diligence | Unified REST/tile endpoints pairing official local labels with lender-grade risk flags | Surface non-conforming / hard-blocker flags + statutory currency badge directly in a single-call underwriting API (`POST /api/underwriting/parcel`) & MCP tool | Ties directly into CapeWise's cryptographic PDF seal (`S`) | LightBox Zoning API docs (commercial; clean-room pattern) |
| 4 | **Lightstone Property (SA)** | Dominant South African AVM, deeds history, comparable sales, and bank-grade property reports | Valuation benchmarking and mortgage collateral assessment in SA | Proprietary Deeds Office + bank valuation history + suburb repeat-sales indices | **Do not compete head-on on Deeds ownership** (`RES-004` gated); win the complementary **Pre-Acquisition Development Yield, Statutory Rates Objection & Municipal Feasibility** layer that Lightstone lacks | Clear moat: Lightstone tells what sold; CapeWise calculates what can legally be built, what rates are over-assessed, and exports CAD DXF (`M`) | Lightstone Property SA public product pages (commercial) |
| 5 | **CoCT CityMap / Online Zoning Viewer** | Official Esri enterprise municipal GIS viewer (zoning, GV roll, historical aerials, BDM cases) | Free authoritative lookup of municipal records | Heavy Esri web app; no financial modeling, yield math, objection pack generation, or AI synthesis | Treat CoCT ArcGIS/WCG as verifiable Tier-0 upstream sources; add multi-layer synthesis, offline-resilient caching, CAD/PDF output, and change monitoring | Transforms raw GIS layers into decision-ready commercial deliverables (`S-M`) | City of Cape Town GIS / Esri public docs (CoCT Policy 27781 v3) |
| 6 | **Felt** | Zero-setup collaborative WebGIS with instant drag-and-drop geospatial uploads & shareable map rooms | Teams pass screenshots/shapefiles over email with broken projections | Browser-first MapLibre UI + Tippecanoe/PMTiles auto-tiling + live collaborative annotations | Upgrade CapeWise's `/app/import` + Drawings into **Shareable Deal Map Rooms** (drag-and-drop GeoJSON/SHP/KML/DXF → tenant-scoped PMTiles/bucketed tiles + permalink snapshot) | High viral team adoption for brokers/planners (`M`) | Felt engineering blog & public product docs (commercial; OSS tooling) |
| 7 | **Protomaps / PMTiles v3** | Single-file serverless vector/raster tile archive over HTTP Range Requests on commodity blob storage | Eliminates always-on tile servers and millions of tiny `{z}/{x}/{y}` files | Static `.pmtiles` blob on Azure Blob (`capewisefddev/app-uploads/tiles/`) read directly by MapLibre via `pmtiles` protocol | Execute `PBI-051` M1–M5: bake 700k CoCT parcels + zoning + GV2025 + HPOZ + flood into versioned `.pmtiles` archives served straight from existing Azure Blob | Cuts tile latency to <50ms, ~zero compute cost, eliminates ArcGIS 429/outage risk (`M`) | Protomaps / PMTiles v3 (BSD-3-Clause) |
| 8 | **DuckDB Spatial + GeoParquet** | In-process columnar spatial OLAP (`ST_Intersects`, `ST_AsMVT`, direct GeoParquet reads) without running a permanent PostGIS cluster | Running city-wide multi-layer joins across 700k parcels in Node/ArcGIS times out or explodes memory | Offline/scheduled Python or GitHub Actions DuckDB Spatial job joins CoCT GeoParquet layers → emits pre-scored Acquisition Radar JSON/Parquet + PMTiles | Power **Live Multi-Layer Acquisition Radar & Suburb Stress 360°** with zero paid database tier upgrade (local/CI DuckDB ETL → Azure Blob static artifacts) | True MacGyver zero-cost leap: 700k-parcel 6-layer join in seconds for $0/month (`M`) | DuckDB Spatial (MIT) / OGC GeoParquet (Apache-2.0) |
| 9 | **Martin (MapLibre Rust Tile Server)** | Sub-50ms Rust MVT tile server reading PostGIS, MBTiles, and PMTiles with zero GC pauses | Node.js `geojson-vt` dynamic tiling consumes Express event-loop CPU under concurrent load | Optional sidecar or future migration only if dynamic PostGIS tiling exceeds Express `geojson-vt` capacity | **Deferred / Watchlist:** Keep `geojson-vt` + static Azure Blob PMTiles for now to preserve single-runtime Azure App Service simplicity; adopt Martin only when dynamic multi-tenant PostGIS tile QPS justifies a second runtime | Avoids premature microservice sprawl (`L` — deferred) | MapLibre Martin (MIT / Apache-2.0) |

### C. CapeWise Beyond Limits v5 Innovation Roadmap

| Priority | Initiative | Business Value | User Value | Feasibility | Effort | Infra Cost | Risk | Differentiation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **P1 (Critical Foundation)** | **Repo & CI Governance Stabilization:** Run Python reconciliation automaton Wave 0–4, eliminate 16 duplicate PR clusters, fix GitGuardian `#44271187` & `108c51d3e` shard 4/4, reconcile `fix/live-browser-audit-polish` without live CSP regression | High (unblocks safe shipping) | High (stops live regressions) | High | `S` | `$0` | Low | Foundational reliability |
| **P1 (Critical Foundation)** | **Automated Bot-PR Deduplication Gate in CI:** Wire `git_reconcile_automaton.py` (or shared overlap classifier) into PR creation/reconcile workflow to auto-label & halt duplicate Stitch PRs before burning 5-job CI minutes | High (cuts CI waste ~40%) | Medium | High | `S` | `$0` | Low | Stops trunk churn at source |
| **P2 (Core Product)** | **Live DuckDB Spatial + GeoParquet Pipeline for Acquisition Radar & `PBI-051` PMTiles:** Nightly/weekly zero-cost ETL joining CoCT cadastre, GV2025, DMS headroom, BDM pipeline (`DATA-031`), Grid Capacity (`DATA-032`), and hazards into static GeoParquet + `.pmtiles` on Azure Blob | Very High (monetizable investor feed) | Very High (<50ms city-wide screening) | High | `M` | `$0` (existing Blob + GH Actions) | Medium (upstream schema drift mitigated by `#1960`) | Beats CityMap & fills Lightstone blind spot |
| **P2 (Core Product)** | **Unified Parcel Workbench & "Highest & Best Use" Comparator:** Consolidate 15 vertical workbenches under a single parcel-context launcher comparing Residential/GR, PBSA, Adaptive Reuse, Solar, and Rates Objection ROI side by side | Very High (drives R199/R450 → Pro upgrades) | Very High (removes tool sprawl) | High | `M` | `$0` | Low | Turns 15 point tools into one cohesive SaaS platform |
| **P3 (High-Value Expansion)** | **Western Cape Multi-Municipality Zoning Crosswalk (Stellenbosch, Drakenstein, Overstrand, George):** Standardized Regrid/Zoneomics-style zoning schema + versioned bylaw citations | Very High (2x+ addressable market beyond CoCT) | High | Medium (open-data availability varies per municipality) | `L` | `$0` | Medium (data licensing audit required per municipality) | First standardized provincial zoning intelligence engine in SA |
| **P3 (High-Value Expansion)** | **Routed 15-Minute Isochrones (`PBI-053` via Valhalla Sidecar `#1873`):** Replace straight-line radial estimates with real road/walk/transit network isochrones | Medium-High | High (planners, retail, ECD, PBSA) | High (PR `#1873` already drafted) | `S-M` | `$0` (sidecar on existing App Service, subject to RAM check) | Medium (App Service memory ceiling) | Real network routing without Mapbox/Google per-call fees |
| **P4 (Advanced Innovation)** | **GeoAI Underwriting Copilot v3 + Collaborative Deal Map Rooms:** Conversational multi-workbench synthesis (citing RAG bylaws + live parcel math + DXF + sealed PDF) & shareable Felt-style deal rooms | High (enterprise lock-in) | Very High | High | `M-L` | Existing Gemini quota | Medium (advisory boundary + POPIA scrubbing mandatory) | Unmatched AI + statutory CAD/PDF end-to-end loop |
| **P5 (Experimental Research)** | **3D Urban Digital Twin (CesiumJS / MapLibre 3D Tiles + Shadow/View-Corridor Analysis):** Interactive solar envelope, Table Mountain view-corridor & neighbor-impact simulator using Lo19/DEM + DMS envelopes | Medium-High (architects & luxury developers) | High | Medium (DEM/DSM open data licensing in Cape Town) | `L` | Low (static tiles on Blob) | Medium | Category-defining visual differentiation |

### D. Technical Architecture Recommendations

1. **Adopt the Serverless Spatial Analytical Lake (GeoParquet + DuckDB Spatial → Azure Blob PMTiles) — Zero New Paid Services:**
   - **Problem:** Live Express routes that fan out across 4–6 CoCT ArcGIS FeatureServers (for Acquisition Radar, Suburb Stress 360°, and cadastre overlays) inherit Esri latency, 429 throttling, and schema drift (`esapqa` outages).
   - **Recommendation:** Run a scheduled Python/DuckDB Spatial ETL job (in GitHub Actions or local operator runner) that fetches verified CoCT/WCG open datasets, validates EPSG:4326 `[lon, lat]` + Null Island + topology, joins them into versioned **GeoParquet** + **PMTiles v3** artifacts, and publishes them to the existing private/public Azure Blob container (`capewisefddev/app-uploads/tiles/`). Express serves pre-scored reads with ETag/CDN caching while falling back transparently to live ArcGIS only for single-erf freshness checks.
   - **Trade-off:** Adds an offline build step (daily/weekly refresh cadence with explicit `asOfDate` provenance badge) in exchange for 10x–50x faster UI latency, deterministic tests, and zero ArcGIS outage cascading.
2. **Enforce Single-Owner PR Queue & Automated Pre-CI Deduplication:**
   - **Problem:** 160 open Stitch PRs with 16 duplicate clusters, 4 already-integrated PRs, and 85 `ui:tokens`/lint failures burn CI runners and race against manual branches.
   - **Recommendation:** Run `scripts/automation/git_reconcile_automaton.py audit` in a scheduled read-only CI step (or integrate its hub-file-aware duplicate detector with `#2033`), auto-labeling duplicate/already-integrated bot PRs before invoking the 4-shard test matrix + Playwright a11y audit.
3. **Resilient Multi-Origin GIS Client Chain (AGOL Primary → WCG SpatialDataWarehouse Secondary → Fail-Closed):**
   - **Recommendation:** Unify `fix/live-browser-audit-polish`'s proven WCG mirror URLs (`https://gis.westerncape.gov.za`) with `origin/master`'s live AGOL catalog discovery (`#2117`/`#2094`) as a deterministic two-tier failover chain, ensuring CSP (`firebase.json` + `contentSecurityPolicy.ts`) stays parity-tested across both origins.
4. **Add Python Bytecode Hygiene to `.gitignore`:**
   - **Finding:** `.gitignore` currently does not ignore `__pycache__/` or `*.pyc`, so running `scripts/field/*.py` or `scripts/automation/*.py` without `-B` pollutes `git status`. Add `__pycache__/` and `*.py[cod]` in the next trunk hygiene PR.

### E. Actionable Implementation Backlog (`PROPOSED` — Not Yet Promoted to `NOW READY`)

*Per `docs/AGENTS.md`, all items below are **PROPOSED** until explicitly triaged and promoted by the owner into `docs/planning/15-NEXT-WORK-QUEUE.md`.*

1. **`PROP-BL5-01` (P1 — Repo & CI Stabilization Wave 0–4):** Archive dangling primary `.git/rebase-merge` and `.worktrees/p2-1b` `REBASE_HEAD`, resolve GitGuardian `#44271187` test fixture on a clean commit + rotate/dismiss false positive in GitGuardian dashboard, diagnose & fix `108c51d3e` shard 4/4 test failure, close the 4 `ALREADY_INTEGRATED` PRs (`#1951`, `#1877`, `#1891`, `#2112`) + 19 verified duplicates, and rebase `fix/live-browser-audit-polish` cleanly onto `origin/master` preserving live CSP & WCG fallbacks.
   - *Acceptance criteria:* `python3 -B scripts/automation/git_reconcile_automaton.py verify-invariant` exits `0`; `npm run gates` + `npm run build` pass; `CI & Security Checks` green on `origin/master`.
2. **`PROP-BL5-02` (P1 — CI Duplicate Bot-PR Gate):** Wire `git_reconcile_automaton.py` duplicate & already-integrated checks into `.github/workflows/jules-pr-reconcile.yml` (reconciled with PR `#2033`) to short-circuit redundant Stitch PRs before running Playwright/4-shard CI.
   - *Acceptance criteria:* Automated comment + `duplicate` label posted on competing clusters; `actionlint` & `zizmor` clean.
3. **`PROP-BL5-03` (P2 — Zero-Cost DuckDB Spatial + GeoParquet Acquisition Radar & PMTiles Pipeline):** Build `scripts/data/build_cape_town_lake.py` (DuckDB Spatial ETL) joining `DATA-001` cadastre, `DATA-031` BDM pipeline, `DATA-032` Grid Capacity, `DATA-033` GV2025 valuations, and `DATA-041` overlays into GeoParquet + `PBI-051` PMTiles archive with EPSG:4326 `[lon, lat]`, Null Island rejection, and provenance manifest.
   - *Acceptance criteria:* Live multi-layer Acquisition Radar replaces `illustrative-preview` seed rows with verified `asOfDate` provenance; zero fabricated Deeds ownership claims; <100ms API p95.
4. **`PROP-BL5-04` (P2 — Unified "Highest & Best Use" Parcel Comparator):** Add a single Parcel Feasibility Matrix tab comparing DMS base rights, PBSA yield, Adaptive Reuse DC credit, Solar NPV/IRR, and GV2025 Rates Objection savings for the active erf.
   - *Acceptance criteria:* Reuses existing pure calculators (`coctFY2025()`, `DmsScheduleRepository`, `SolarFinancingEngine`); 0 `ui:tokens` regressions; WCAG 2.2 AA table parity.
5. **`PROP-BL5-05` (P3 — Western Cape Multi-Municipality Zoning Crosswalk Spike):** Research & licence-audit open zoning datasets for Stellenbosch, Drakenstein, Overstrand, and George (`docs/planning/08-licence-registry.json`), then define the canonical crosswalk schema (`zoning_type`, `subtype`, `local_code`, `gazette_url`, `ZeroInventionValue`).
   - *Acceptance criteria:* Licence clearance recorded before ingesting any non-CoCT dataset; strict fail-closed `INSUFFICIENT_EVIDENCE` for unmapped zones.

### F. Working Implementations Delivered This Cycle

1. **[scripts/automation/git_reconcile_automaton.py](../../scripts/automation/git_reconcile_automaton.py):** Zero-dependency Python 3 stdlib CLI implementing:
   - Fail-closed destructive Git command guardrails (`SafetyViolationError` stripping global flags `-C`/`-c`/`--git-dir` and blocking `reset --hard`, `clean -f*`, `push --force/-f/--force-with-lease/+ref/:ref/--delete`, `stash drop/clear`, `branch -D/-df/--delete --force`, `worktree remove -f/--force`, `update-ref -d`, `checkout/switch -f`).
   - `protect` — Lossless, non-destructive `refs/backup/<prefix>/*` snapshots including full tracked + untracked + deleted + broken-symlink dirty-tree commit via temporary `GIT_INDEX_FILE` without modifying working tree, `.git/index`, `HEAD`, or `refs/stash`.
   - `audit` — Complete PR (chunked GraphQL with `UPDATED_AT DESC` merged-PR matching, re-run CheckRun deduplication, `CHANGES_REQUESTED`/wrong-base/draft-cluster/mergeable-`UNKNOWN` guards, hub-file-aware 16-cluster duplicate detector, and systemic CI alert detector), branch (local + remote merged/unmerged, unpushed, `[gone]`, duplicate-SHA groups), worktree (true primary detection + per-worktree ongoing-op detection), stash (`--include-untracked` + read-only `merge-tree` integration check), and `git merge-tree --write-tree --name-only -z` conflict audit covering both committed and dirty edits.
   - `merge-tree-check` — Zero-mutation 3-way conflict check against canonical trunk.
   - `reconcile-plan` — Dependency-ordered Wave 0–5 reconciliation plan generator.
   - `verify-invariant` — Exit-code-enforced (`0` pass / `2` fail) pre-deployment invariant checker requiring attached working branch + SHA parity + clean tree/index + zero ongoing ops.
2. **[scripts/automation/test_git_reconcile_automaton.py](../../scripts/automation/test_git_reconcile_automaton.py):** 20-test Python `unittest` suite exercising real ephemeral Git repos (bare remotes, lossless dirty snapshots with broken symlinks and file-to-dir replacements, dangling `.git/rebase-merge` and linked-worktree `REBASE_HEAD` detection, committed+dirty+spaced+orphan `merge-tree` checks, stash untracked+integration checks, branch unpushed/duplicate-SHA checks, attached-HEAD invariant enforcement) and all 8 PR classifications + regression edge cases.
3. **Live Protection & Audit Artifacts Created:**
   - Lossless backup refs written under `refs/backup/reconcile-20270101/*` and `refs/backup/reconcile-20270101-v2/*` (capturing all 42 dirty paths).
   - Full live JSON + Markdown reconciliation inventory generated under gitignored `.ai-memory/reconcile-20270101/`.

### G. Validation Evidence

- `python3 -B -m unittest -v scripts/automation/test_git_reconcile_automaton.py` — **20/20 PASS** (verified real Git repo integration, 30 destructive guardrail variants, broken-symlink & file-to-dir snapshots, linked-worktree ongoing ops, stash untracked/integration checks, all 8 PR classifications & edge cases, attached-HEAD CLI exit codes).
- `python3 -B scripts/automation/git_reconcile_automaton.py protect --prefix reconcile-20270101-v2` — **PASS** (9 additive backup refs covering all 42 dirty paths; zero working-tree/index/stash mutation).
- `cd /tmp && python3 -B /home/mr/Desktop/capewise/scripts/automation/git_reconcile_automaton.py --repo /home/mr/Desktop/capewise audit --out-dir /home/mr/Desktop/capewise/.ai-memory/reconcile-20270101` — **PASS** (live GraphQL end-to-end from outside repo: 160 open PRs, 16 duplicate clusters, 4 `ALREADY_INTEGRATED` PRs, 436 local branches, 1,214 remote branches, 22 worktrees including `.worktrees/p2-1b` dangling `REBASE_HEAD`, 43 stashes including 3 already-integrated & 7 with untracked files, 10 exact `merge-tree` conflicts).
- `python3 -B scripts/automation/git_reconcile_automaton.py verify-invariant` — **EXITED 2 (EXPECTED FAIL — BLOCKED)** confirming deployment gate holds accurately.
- Additional repository QA gates (`typecheck`, `ui:tokens`, `qa:dms-schedule`, `qa:ci-parity`, `docs:links`, `citations:gate`, `citations:statutory`, `docs:specs`, `docs:mermaid`, `governance:gate`, `jargon:gate`, `qa:conflict-markers`, `qa:test-scripts`, `security:env-names`, `gitleaks`, `RezoningWizard.unit.test.ts`) executed and recorded in the `.ai-memory/` completion note.

### H. Decision & Research Log

- **Decision 1 (Dynamic Trunk Resolution over Prompt's Literal `main`):** Prompt referenced `main` / `origin/main`; `git rev-parse --abbrev-ref origin/HEAD` resolves to `origin/master`, and `AGENTS.md → "Git workflow"` establishes `master` as sole trunk. Automaton resolves trunk dynamically and surfaces legacy `main` divergence explicitly rather than silently rewriting `main`.
- **Decision 2 (No Concurrent PR Merges / No Production Deploy):** Rejected auto-merging PRs locally while GitHub Actions `Auto-Update PR Branches and Auto-Merge` actively mutates `origin/master`, and stopped at the Deployment Gate due to live production CSP regression risk and lack of explicit release authorization.
- **Decision 3 (Pure Python 3 Stdlib Automaton over External Packages):** Avoided adding `PyGithub`/`GitPython` dependencies so the automaton runs cleanly on any Node 24 + Python 3 host using existing authenticated `gh` and `git` CLIs.
- **Decision 4 (Precision Tuning on Duplicate PR Clustering):** Initial file-overlap heuristic over-merged 5 pairs transitively through shared hub files (`RightDetailDrawer.tsx`, `HeroCopy.tsx`, `server.ts`); tightened with `_HUB_FILES` exclusion + mandatory topic signal (`title_ov >= 0.25` or matching scope), raising precision to 16/16 verified duplicate clusters.
- **Decision 5 (Deferred Martin Rust Tile Server):** Evaluated Martin vs existing `geojson-vt` + Azure Blob PMTiles; deferred Martin to avoid introducing a second backend runtime before QPS demands it.
