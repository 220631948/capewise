<!--
FILE: docs/engineering/domains/scripts-and-tooling.md
PURPOSE: Inventory of `scripts/`, `bin/`, `functions/` and `.githooks/` — what each area is for, which files have automated callers, and which are manual-only harnesses. Produced during the repository IA migration so a new agent can tell "wired into the pipeline" from "someone's debug script" without reading 101 files.
LAST-VERIFIED: 2026-10-06 (counts and caller lists regenerated from `git ls-files` + `git grep` on the day of writing)
CHANGE NOTES: Regenerate the caller list with the commands at the bottom before moving or renaming anything here. Do not treat "no automated caller" as proof of staleness.
-->

# Scripts & Tooling Inventory

`scripts/` holds **101 tracked files**: 68 at the top level, 14 in `scripts/qa/`, 13 in `scripts/archive/`, and 6 spread across `db/`, `maintenance/`, `testing/`, `examples/`, `output/`. By extension: 55 `.ts`, 18 `.cjs`, 17 `.mjs`, 6 `.js`, 4 `.sh`, 1 `.json`.

There is no single organizing rule; the tree grew from many separate QA and verification campaigns. This page records what is actually wired up, which is the part that matters for safety.

## Automated callers — never move or rename these without updating the caller

| Path | Called by |
|---|---|
| `scripts/seed.ts` | `npm run seed` **and** CI |
| `scripts/smoke-test-deployment.ts` | `npm run smoke` **and** CI |
| `scripts/deploy-all.sh`, `scripts/deploy-azure.sh`, `scripts/deploy-firebase.sh` | CI workflows |
| `scripts/poc6-demo.ts` | CI + agent-core docs (`AGENTS.md` §13 demo smoke) |
| `scripts/neighborhood-slice1.test.ts`, `…slice2.test.ts`, `…slice5.test.ts`, `…neighborhood-tenant-cache.test.ts` | CI (`npm run test:discover`) |
| `src/services/planning/capewise-quality.regression.test.ts` | `npm run test:quality` (the real test gate; **there is no `npm test`**) |
| `server.ts` | `npm run dev` (`tsx`) and the build that emits `dist/server.cjs` for `npm start` |

`npm run` exposes 5 file targets and all 5 exist — verified 2026-10-06 by parsing `package.json`: `file targets referenced by package scripts: 5, missing: 0`.

## Everything else: manual harnesses, not dead code

**38** scripts have **no automated caller** anywhere in tracked content (checked across `package.json`, `.github/`, `.githooks/`, `docs/`, and other scripts). They are ad-hoc browser inspectors, Lighthouse drivers, geometry/canvas diagnosticians, and one-off slice verifications — run by hand with `npx tsx <file>` or `node <file>`.

**Absence of a caller is not evidence of staleness.** These scripts exist precisely because a human runs them occasionally, and the objective's own rule applies: do not delete scripts merely because their names look old or their callers are missing. **No script was deleted, moved, or renamed by the IA migration.**

Canonical naming rules (enforced by `npm run qa:test-scripts` / `scripts/qa/verify-test-scripts.mjs`):

- CI-runnable script tests use canonical `scripts/*.test.ts` (or `*.test.mjs`) naming so `npm run test:discover` auto-discovers them without manual registration (including migrated `phase3.test.ts`, `task-1-layout.test.ts`, and `neighborhood-slice{1,2,5}.test.ts`). Top-level `scripts/test_*.ts` and `scripts/test-*.ts` files outside `scripts/archive/` are rejected fail-closed.
- Live-browser Playwright probes live under **`scripts/manual/`** without a `test-` prefix or `.test.ts` suffix so they stay outside unit test auto-discovery.

## Adjacent tooling areas

- **`scripts/qa/`** — the maintained QA harnesses (`run-lighthouse-dual-benchmark.mjs`, `verify-documented-scripts.mjs`, `verify-lazy-regressions.mjs`, `verify-truncation-and-zoom.mjs`, `axe-diag.mjs`, …). `verify-documented-scripts.mjs` is a guard: it fails if tracked governance names an `npm run <name>` that `package.json` does not define. Keep it working. The **UI verification lane** exposes three of them as `npm run ui:tokens` (static token/contrast gate, no server needed, exits non-zero on contract violations; `-- --strict` promotes the ledger classes), `npm run ui:live` and `npm run ui:visual` (real Chromium against a running dev server on `QA_BASE_URL`, default `http://localhost:3002`). They are operator lanes, not pre-push gates, because they need a live server.
- **`scripts/archive/` (13)** — historical `test-*.js` from earlier sprints. Read-only archaeology; not part of any gate.
- **`scripts/output/solar-coverage-boundary.json`** — the one tracked *generated* file in the tree. Regenerable output of `scripts/solar-bake.ts` with no other consumer; retained because regeneration needs live GIS access CI lacks. Regenerate: `npx tsx scripts/solar-bake.ts`.
- **`bin/capewise-mcp.ts`** — stdio entry point for the MCP server (decision D19).
- **`functions/lib/*.js`** — **compiled Cloud Functions output. Never hand-edit** (AGENTS.md §8).
- **`.githooks/`** — `pre-commit` and `pre-push`; `core.hooksPath` is set by `npm run prepare`. The pre-push hook is where the quality gates run.

## Regenerating this page's facts

```bash
git ls-files scripts/ | wc -l                      # total tracked
node -e 'const p=require("./package.json"),fs=require("fs"),
  re=/(?:^|\s)(?:npx\s+)?(?:tsx|node|bash)\s+([\w./-]+\.(?:ts|tsx|js|mjs|cjs|sh))/g;
  for(const [k,v] of Object.entries(p.scripts)){let m;re.lastIndex=0;
  while((m=re.exec(String(v))))console.log(m[1],"<- npm run",k)}'
git grep -hoE 'scripts/[\w./-]+\.(ts|tsx|js|mjs|cjs|sh)' -- .github .githooks package.json functions | sort -u
# manual-only set: for each tracked script, count references to its basename across all tracked files, excluding itself
```
