<!--
FILE: docs/refactoring/PBI-051_PHASE6_RUNBOOK_DRAFT_2026-11-05.md
PURPOSE: Docs-only Phase 6 runbook draft for PBI-051 (Serverless Cadastral PMTiles). No runtime/browser/blob/deploy actions performed.
LAST-VERIFIED: 2026-11-05 (read-only evidence; Phase 5 PENDING)
CHANGE NOTES:
  - 2026-11-05: Initial draft. M1-M5 marked PENDING/operator steps only.
-->
# PBI-051 Phase 6 Runbook Draft (docs-only, 2026-11-05)

## Status / authorization
- **Authorized (scoped):** docs-only runbook draft in clean detached worktree at local `origin/master` `ec4e220f` (#566). No app run, no browser, no blob/SAS use, no Azure provisioning, no deploy, no product code changes, no edits in dirty checkout.
- **Phase 5 (M1–M5): PENDING — not executed.** Do not claim AC met.

## Evidence baseline
| Item | Evidence |
|---|---|
| PBI-051 core | `origin/master ec4e220f` — Phases 1–4 implemented/gates passed per plan header; `scripts/pbi051.pmtiles.test.ts` present on master. |
| Follow-up branch | `fix/pbi051-attribution-zoom-boundary @ 66ebe837` — **not ancestor of `origin/master`** (`git merge-base --is-ancestor` no). Changes `ActiveVectorLayer.tsx`, `scripts/pbi051.pmtiles.test.ts`, PBI-051 plan doc (descriptor attribution + descriptor maxzoom; T9b). **Review/diff vs #566 head before merge; ancestor check means not already merged, not that it’s obsolete.** |
| ADRs | ADR-0028 D1 accepted, ADR-0029 accepted (per plan refs). |

## Phase 6 runbook (draft)

### 1) Feature flags / env (operator-verified, no secrets)
- Verify canonical flag names/defaults in implementation (`src/services/tiles/pmtilesDescriptor.ts`, PMTiles source hooks/layer code) before rollout. Record exact names in execution evidence. Keep secrets/SAS/connection strings out of docs/logs/chat.
- Rollback lever (verify in code): PMTiles disabled => safe fallback path as implemented.

### 2) Archive build/publish procedure (references only)
- Use `scripts/tiles/build-coct-pmtiles.ts` + `scripts/tiles/coctCadastreSource.ts` and PBI-051 plan Phase 1–2. **Operator executes only with authorization + confirmed data/licence rights.**
- Publish descriptor/archive per ADR-0028 D1; verify CORS, range requests, cache headers, and attribution metadata.

### 3) Enable/disable/rollback
- **Disable/rollback:** turn PMTiles flag off, deploy only if explicitly authorized, verify fallback; record SHA/time/evidence.
- **Enable:** only after M1–M5 evidence passes or explicit owner risk acceptance.

### 4) Attribution / licence / provenance
- Preserve CoCT/Open Data attribution/licence/provenance. Reconcile `66ebe837` attribution/maxzoom behavior before enablement.

### 5) Observability / error contracts
- Monitor descriptor fetch/tile-range/fallback/render errors; user-safe errors only (no secrets/internal infra). Report perf with cache-state (warm/cold/cross-region limits stated honestly).

### 6) M1–M5 operator checklist (PENDING)
| ID | Check | Evidence required | Status |
|---|---|---|---|
| M1 | Archive completeness (feature-count baseline context) | build output/counts/manifest/descriptor | PENDING |
| M2 | Browser render; no `/api/tiles/*` or `imported_geojson` reads during PMTiles window | network trace/screenshot metadata | PENDING |
| M3 | Perf p50/p95 + cache-state honesty | timed runs labeled by cache/cross-region | PENDING |
| M4 | Rollback flag restores safe fallback | before/after evidence | PENDING |
| M5 | Licence/provenance/attribution correct | UI/DOM evidence | PENDING |

## `66ebe837` verification (isolated, 2026-11-05)
- `fix/pbi051-attribution-zoom-boundary @ 66ebe837` reviewed in detached worktree `/tmp/claude-1000/capewise-pbi051-runbook-20261105` (`node_modules` symlinked to main repo; no install).
- Changed files only: `src/components/map/ActiveVectorLayer.tsx`, `scripts/pbi051.pmtiles.test.ts`, `docs/plans/2026-11-04-pbi-051-serverless-cadastral-vector-tiles.md`.
- Behavior: PMTiles `Source` passes descriptor attribution to MapLibre; zoom swap follows descriptor maxzoom; T9b covers both.
- Targeted characterization: `node --import tsx --test scripts/pbi051.pmtiles.test.ts` → **14/14 PASS** (incl. T9b).
- Merge status: **not ancestor of `origin/master ec4e220f`** (not already merged). Merge/cherry-pick needs explicit scoped auth; single-owner, isolated.

## Open actions (need explicit scoped auth)
- Merge/cherry-pick/close decision for `66ebe837` vs `origin/master`/PR #566 state.
- Execute M1–M5 with runtime/browser/readable archive state.
- Reconcile PBI-050 queue/plan truth against master evidence in an isolated docs branch/worktree (main checkout not edited).
- Any deploy/Azure/publish/flag change in shared/prod env. No git rebase/merge/push without exact scope (PRs/SHAs, base, strategy, conflict/force/prune/delete authority, gates, risk acceptance; `gh`/origin 401).
