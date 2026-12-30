---
# SPDX-License-Identifier: CC-BY-SA-4.0
# SPDX-FileCopyrightText: CapeWise
name: quality-gates
description: "Run CapeWise pre-push quality gates in the right order and report honest pass/fail. Use before any push/merge, after code changes, when asked 'is this shippable', or when a gate reports a result that needs verification against the tsx EPERM false-green hazard."
license: "(MIT AND CC-BY-SA-4.0). See LICENSE-MIT and LICENSE-CC-BY-SA-4.0"
compatibility: "Requires bash, npm, git 2.0+."
metadata:
  author: CapeWise
  version: "1.0.0"
  repository: https://github.com/220631948/capewise
allowed-tools: Bash(npx:*) Bash(npm:*) Bash(node:*) Bash(git:*) Read Glob Grep
---

# Quality Gates Skill

Runs the repo's pre-push gate stack. Never claims a gate passed when it was skipped,
blocked, or erroring.

## When to Use

- Before `git push` or opening a PR
- After any source change under `src/`, `server.ts`, or `agent-core/`
- When a gate result looks suspicious (exit code contradicted by missing output)
- When asked whether a change is safe to merge

## The Gate Order

Run in this order — cheapest and most diagnostic first. Stop and report on the first
failure rather than running the rest to "collect" failures.

```bash
# Typecheck & Lint (whole program + scripts/learning/tsconfig.json + bin/tsconfig.json; all 8 CI lint targets)
npm run typecheck
npm run lint

# Tests (auto-discovered CI-safe test suite; CI runs 4 parallel shards in `tests`, alongside `lint-typecheck-build`, `security-compliance`, `a11y-audit`, and `functions-build`)
npm run test:discover

# Build, Tokens & Runtime Contracts
npm run qa:dms-schedule
npm run ui:tokens
npm run build
npm run qa:lazy-chunks
npm run qa:maplibre-worker

# Security, Docs & Compliance
npm run security:scan
npm run security:gate
npm run security:env-names
npm run qa:conflict-markers
npm run qa:test-scripts
npm run qa:reachability
npm run qa:ci-parity
npm run governance:gate -- --dir .
npm run jargon:gate -- --dir .
npm run docs:links
npm run citations:gate
npm run citations:statutory
npm run docs:specs
npm run docs:mermaid
npm run compliance:check

# Cloud Functions (git-tracking & firebase.json predeploy guard + build)
npm run qa:functions-guard
npm --prefix functions run build

# Accessibility Audit (mirrors `jobs.a11y-audit`; browser-dependent Playwright + @axe-core/playwright against a built local server)
node scripts/qa/a11y-ci-audit.mjs --base-url http://127.0.0.1:3001 --out-dir a11y-audit-out

# GitHub Actions Workflow Lint (when touching .github/workflows/ or .github/actions/)
actionlint && zizmor --no-online-audits .github/workflows/ .github/actions/
```

`npm run security:gate` and `npm run gates` are acceptable shorthands once the
individual gates above are understood.

## The EPERM False-Glock (KNOWN HAZARD — read twice)

`npm run test:discover`, `npm run test:quality`, and any `tsx --test` invocation can exit **0** while crashing
with an IPC EPERM on `/tmp/claude-*/tsx-*/*.pipe`. Exit 0 is not proof.

**Always verify a test gate with BOTH:**

1. exit code 0
2. a non-zero pass count in the actual output

If the output shows `EPERM` or the wrapper hangs, the gate is **NOT RUN** — report it
as env-blocked, never as green.

When the wrapper is unreliable, run the file directly with node's TS loader:

```bash
node --import tsx --test src/services/planning/capewise-quality.regression.test.ts
```

Truth table:

| Exit code | Output | Report as |
| --- | --- | --- |
| 0 | N > 0 tests, 0 failures | PASSED |
| 0 | `EPERM` / no test counts | **BLOCKED (not run)** |
| non-zero | failures listed | FAILED |
| non-zero | command not found / phantom script | BLOCKED (not run) |

## Phantom Script Hazard

Verified against `package.json` (2026-11-29) — the scripts that **exist**:

`dev`, `build`, `start`, `preview`, `seed`, `clean`, `lint`, `test:health`,
`test:spatial`, `test:quality`, `test:rules`, `test:authz`, `test:domain`,
`test:unit`, `test:all`, `test:hooks`, `gates`, `ui:tokens`, `ui:live`, `ui:visual`,
`ui:hud`, `learn:*`, `security:scan`, `security:protect`, `security:env-names`,
`security:gate`, `compliance:check`, `docs:links`, `docs:specs`, `docs:mermaid`,
`governance:gate`, `prepare`, `deploy:*`, `smoke`, `smoke:pmtiles`, `data:suburbs`,
`qa:conflict-markers`.

The scripts that **DO NOT EXIST** (phantom — a bug if cited in docs or run in CI):
`test`, `test:security`, `test:cct`, `test:planning`, `docs:specs` exists, but
`test:audit`, `test:e2e`, `format`, `prettier` do not.

`scripts/qa/verify-documented-scripts.mjs` fails the build on a documented
`npm run <name>` that `package.json` lacks. Read `package.json` before citing a script
name in governance, docs, or a commit message.

## One command instead of seven

`npm run gates` already chains `qa:dms-schedule` + `lint` (which includes `typecheck`) + `ui:tokens` +
`test:all` (`test:discover`) + `qa:conflict-markers` + `qa:test-scripts` +
`verify-lazy-chunk-boundaries.mjs --if-built` + `qa:maplibre-worker` + `qa:reachability` +
`security:env-names` + `security:gate` + `compliance:check` + `docs:links` + `citations:gate` +
`citations:statutory` + `docs:specs` + `docs:mermaid` + `governance:gate` + `jargon:gate` +
`qa:ci-parity` + `qa:functions-guard` + `npm --prefix functions run build`.
It does NOT run `build`, `security:scan` (gitleaks over history), `a11y-audit` (Playwright), or `actionlint`/`zizmor` — add those by hand.

Use `npm run gates` for the full sweep; use the per-gate list above when you want a
faster diagnostic loop or a subset matched to the changed surface.

## Scoping by what changed

Do not run the whole stack for a docs-only change. Match gate categories to the surface:

| Changed | Gate categories |
| --- | --- |
| `src/**` (product) | Typecheck & Lint, Tests, Build/Tokens & Runtime Contracts, Security/Docs & Compliance (+ Accessibility Audit for public/guest route UI changes) |
| `docs/**`, `*.md` | Security, Docs & Compliance (`docs:links`, `citations:gate`, `docs:specs`, `docs:mermaid`, `qa:conflict-markers`, `qa:ci-parity`) |
| `.claude/rules/**` | Security, Docs & Compliance (rules are docs — `docs:links`, `citations:gate`, `qa:conflict-markers`, `qa:ci-parity`) |
| `server.ts`, `src/server/**` | Typecheck & Lint, Tests, Build/Tokens & Runtime Contracts, Security/Docs & Compliance |
| `functions/**`, `firebase.json` | Cloud Functions (`qa:functions-guard`, `npm --prefix functions run build`), Security/Docs & Compliance |
| `.github/workflows/**`, `.github/actions/**` | GitHub Actions Workflow Lint (`actionlint`, `zizmor`), `qa:ci-parity`, Security/Docs & Compliance |
| scripts / shell | relevant categories above + `bash -n <file>` + `shellcheck <file>` |

Shell scripts also need `bash -n` and shellcheck — a syntax error is invisible until
runtime otherwise.

## Reporting

State per gate: command, exit code, test count (when tests ran), and one-line verdict.
End with the single command that reproduces the failure. Never paste a summary of a
gate you did not run.