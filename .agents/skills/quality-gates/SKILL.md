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
# 1. Type-check (whole program, catches what lint misses)
npx tsc --noEmit

# 2. Lint src/ only. Quote the glob — zsh fails on an unquoted --include=*.ts
npx eslint "src/" --quiet

# 3. Quality regression (CI `validate` job uses this, NOT test:all)
npm run test:quality

# 4. Security scan — gitleaks over whole history
npm run security:scan

# 5. Governance gate — pass a dir or it no-ops on zero product files
npm run governance:gate -- --dir .

# 6. Docs link integrity
npm run docs:links

# 7. Compliance
npm run compliance:check
```

`npm run security:gate` and `npm run lint` (`eslint src/ && tsc --noEmit`) are
acceptable shorthands once steps 1-7 are individually proven green.

## The EPERM False-Glock (KNOWN HAZARD — read twice)

`npm run test:quality` and any `tsx --test` invocation can exit **0** while crashing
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

`npm run gates` already chains `lint` + `test:all` + `security:gate` +
`compliance:check` + `docs:links` + `docs:specs` + `docs:mermaid` + `governance:gate`.
It does NOT run `tsc --noEmit` separately (baked into `lint`) and does NOT run
`security:scan` (gitleaks over history) — add that one by hand.

Use `npm run gates` for the full sweep; use the per-gate list above when you want a
faster diagnostic loop or a subset matched to the changed surface.

## Scoping by what changed

Do not run the whole stack for a docs-only change. Match gates to the surface:

| Changed | Gates |
| --- | --- |
| `src/**` (product) | 1, 2, 3, 6, 7 |
| `docs/**`, `*.md` | 6 only |
| `.claude/rules/**` | 6 only (rules are docs) |
| `server.ts`, `src/server/**` | 1, 2, 3, 4, 6, 7 |
| scripts / shell | above + `bash -n <file>` + `shellcheck <file>` |

Shell scripts also need `bash -n` and shellcheck — a syntax error is invisible until
runtime otherwise.

## Reporting

State per gate: command, exit code, test count (when tests ran), and one-line verdict.
End with the single command that reproduces the failure. Never paste a summary of a
gate you did not run.