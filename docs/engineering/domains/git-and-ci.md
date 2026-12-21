<!--
FILE: docs/engineering/domains/git-and-ci.md
PURPOSE: Canonical trunk protection, branch protocol, CI gate-job contract, and local merge gate
  (AGENTS.md §11 detail layer).
CANONICAL-FOR: "**/*" (branching and merge gate for all repo work)
LAST-VERIFIED: 2026-12-21 (CI validate runs automated test discovery via test:discover plus docs:specs, docs:mermaid, and security:env-names; parallel functions-build job compiles functions/; gate requires both validate and functions-build)
CHANGE NOTES: - 2026-10-02: promoted from .claude/rules/git-and-ci.md during instruction-system refactor; fact corrections applied
  - 2026-11-29: Tracked-file caveat corrected — the negation ladder does NOT re-include
    `.claude/settings.json` (it is ignored at `.gitignore:146-149` and untracked); the
    previous text listed `!.claude/settings.json` as a ladder member and called settings.json
    tracked. Re-verified with `git ls-files .claude/` and `git check-ignore`; the `.claude/skills/`
    and `.claude/launch.json` re-includes were missing from the old text.
-->

# Branching and Merge Gate

Upstream policy: AGENTS.md §11. This document is the canonical detail layer.

## Trunk protection

Direct writes and direct commits to trunk (`master` or `main`) are forbidden.

**Resolve trunk dynamically — never hardcode a branch name in any command.** The trunk ref is
repo state, not policy, and it rots on the next default-branch change. Read it with:

```bash
git rev-parse --abbrev-ref origin/HEAD   # today resolves to master
```

Note: as of 2026-10-02 the default trunk resolves to `master`, a `main` branch also exists, and
CI triggers on both. Never run `git pull --rebase origin main` (or `origin master`) literally —
use the resolved ref.

- Work on dedicated branches: `feat/*`, `fix/*`, or `chore/*`, or in a dedicated worktree.
- Merge into trunk only after rebasing onto the resolved trunk ref, resolving conflicts, and
  passing the gate below.

## Required gates before merge

GitHub Actions workflow **`CI & Security Checks`** (`.github/workflows/ci.yml`) owns the
authoritative gate. It defines three jobs: `validate` (root app lint, typecheck, build,
discovered tests, rules, and QA/security gates), `functions-build` (parallel Cloud Functions
install and `tsc` build), and `gate` (a thin `needs: [validate, functions-build]` confirmation
job named `"CI & Security Checks"`). Both `validate` and `functions-build` run on
`ubuntu-latest` with Node 22, and check out with:

| Action | Version (verified 2026-12-21) |
| ------ | ----------------------------- |
| `actions/checkout` | `@v4` |
| `actions/setup-node` | `@v6` (Node 22) |
| `gitleaks/gitleaks-action` | `@v2` |

Steps that must be green in `validate`:

| Step | Command | Purpose |
| ---- | ------- | ------- |
| ESLint | `npx eslint "src/" --quiet` | Zero unused/stale imports are compile failures |
| TypeScript | `npx tsc --noEmit` | Must emit zero errors |
| Build | `npm run build` | `vite build` succeeds (Vite `^8.3.5`) |
| Discovered tests | `npm run test:discover` | Deterministic runner (`scripts/qa/run-discovered-tests.mjs`) executing all CI-safe tracked `src/**/*.test.{ts,tsx}` and `scripts/**/*.test.{ts,mjs}` suites (plus legacy CI tests); installs `python3-gdal` first so `scripts/field/*.py` `osgeo` tests run |
| Firestore rules | `npm run test:rules` | Emulator harness; needs the `firebase-tools` CLI and a JDK >= 21 (the CLI refuses older runtimes) |
| Compliance | `npm run compliance:check` | Mechanical preconditions only; human-assessed items stay MANUAL_REQUIRED |
| Conflict markers | `node scripts/qa/verify-no-conflict-markers.mjs` | Fails if any committed file carries merge conflict markers |
| Doc links | `node scripts/qa/verify-doc-links.mjs` | Fails on broken relative links or non-portable local targets |
| Specification suite | `npm run docs:specs` | Verifies specification cross-references, tables, and diagrams |
| Mermaid diagrams | `npm run docs:mermaid` | Validates all Mermaid code blocks under `docs/` |
| Env secret names | `npm run security:env-names` | Fails if any secret-shaped `VITE_` env var name is introduced |
| Governance leak | `npm run governance:gate -- --dir .` | Blocks internal governance markers from user-reachable text |
| Security gate | `bash scripts/quality/security-gate.sh --dir .` | Independent repo-local Gitleaks check |

Steps that must be green in `functions-build` (runs in parallel with `validate`):

| Step | Command | Purpose |
| ---- | ------- | ------- |
| Install functions deps | `npm --prefix functions ci` | Deterministic install from `functions/package-lock.json` (cached via `actions/setup-node@v6`) |
| Build functions | `npm --prefix functions run build` | Strict TypeScript compilation (`tsc`) of `functions/src/` |

**Composite action note:** `.github/actions/run-gates/action.yml` bundles eslint + tsc so
gate definitions cannot drift, but `ci.yml` currently inlines those two steps instead of
calling it. Verified 2026-10-02.

A second workflow, **`CodeQL Security Analysis`** (`.github/workflows/codeql.yml`), runs
SAST. Verify it too before merge.

A third workflow, **`Security Scan`** (`.github/workflows/security-scan.yml`), runs a weekly
`npm audit --audit-level=high` (schedule `0 6 * * 1`, plus `workflow_dispatch`). It complements
`ci.yml` (gitleaks action + lint, typecheck, build and all test suites) and `codeql.yml` (SAST),
but is **not** a PR-time gate — there is no
`.github/workflows/security.yml` in this repository. PR-time security enforcement comes from
`ci.yml`'s `validate` job plus the local `npm run security:scan` (gitleaks whole-history).

## Testing reality (no `npm test`)

There is no unified `npm test`. The real gates are `tsx --test` npm scripts:
`test:quality` (the suite registered as GATE-11), plus the lanes added 2026-10-27 —
`test:authz`, `test:domain`, `test:unit`, aggregated by `test:all` — with `test:health`
and `test:rules` separate. E2E is Playwright (`playwright.config.ts`, testDir
`e2e-verification/`, run `npx playwright test`; not wired to an npm script). Legacy
`test-express.js` / `test_endpoints.js` live in `scripts/archive/`.

`test:security`, `test:cct` and `test:planning` do NOT exist in `package.json` and never
gated anything. The previous line on this page asserted that CI gated on the
`test:security` script — that claim was false and is corrected here. It is the same
defect class AGENTS.md §11 records as the standing cautionary case, and it survived because
the phantom-script guard scanned only six files.

CI reality (re-verified 2026-12-21): `.github/workflows/ci.yml` executes on trunk pushes and
pull requests. `validate` runs ESLint, `tsc --noEmit`, build, `npm run test:discover`,
`test:rules`, `compliance:check`, then the conflict-marker, doc-link, `docs:specs`,
`docs:mermaid`, `security:env-names`, governance, and security gates. In parallel,
`functions-build` runs `npm --prefix functions ci` and `npm --prefix functions run build`, and
`jobs.gate` (`CI & Security Checks`) requires both `validate` and `functions-build` to succeed.
The runner image lacks three host prerequisites, so `validate` installs them: `python3-gdal`
(field suite `osgeo` imports), Temurin JDK 21 (`firebase-tools` refuses older Java), and the
global `firebase-tools` CLI (the emulator harness shells out to it; `package.json` carries only
the client SDK). `npm run gates` remains the local check set, but it is no longer the only
enforcement.

## Local gate

Run from the repo root before opening a PR:

```bash
npx eslint --quiet "src/"
npx tsc --noEmit
npm run build
npm run test:discover
npm --prefix functions ci && npm --prefix functions run build
npm run docs:specs && npm run docs:mermaid && npm run security:env-names
```

`npm run lint` is `eslint src/ && tsc --noEmit`. Note the deliberate scope difference: the npm
script lints only `src/`, while CI lints the `src/` glob too but the agent-core and script
surfaces (`src/agent-core`, `server.ts`, `scripts/poc6-demo.ts`) are covered by
`npx tsc --noEmit` and CI rather than by `npm run lint`. Quote the glob in zsh; an unquoted
`--include=*.ts` fails with `zsh: no matches found`.

## Tracked-file caveat

`.gitignore` ignores `.claude/` broadly: `.claude/*` (line 134) hides every direct child. The
negation ladder that follows re-includes the portable project surface — `!.claude/rules/`,
`.claude/rules/*`, `!.claude/rules/*.md` (the 13 rule mirrors), then `!.claude/skills/`,
`!.claude/.gitignore`, `!.claude/launch.json`. **`.claude/settings.json` is deliberately NOT
re-included and is not tracked** (`.gitignore:146-149` records why: the real config is the
ignored `.claude/settings.local.json`). The ladder must stay after the blanket `*.md` ignore
or the rule mirrors never become visible.

Verified 2026-11-29 (`git ls-files .claude/` → 41 paths; `git check-ignore`):
`.claude/rules/*.md` all tracked and NOT ignored, `.claude/skills/` tracked,
`.claude/settings.json` IGNORED, `.claude/settings.local.json` IGNORED. An earlier version of
this page claimed the ladder contained `!.claude/settings.json` and that settings.json was
tracked — that was false and is corrected here.

What stays machine-local and ignored is everything else under `.claude/` (settings.json,
settings.local.json, outputs, worktrees, and the two absolute-path symlinks). The skills tree
is tracked; anything newer under a retired per-tool dir must never be committed (AGENTS.md §16).

## Completion protocol (post-code-change obligations)

AGENTS.md §11 mandates two artifacts before a code change may be reported complete:

1. **Docs pass** via the repo-registered `docs-writer` agent (definition
   `docs/agent/agents/docs-writer.md`, working copy `.agents/custom-agents/`, symlinked at
   `.claude/agents/docs-writer.md`; inline on hosts that do not load it). Scope: affected
   `FILE:` header sections, `docs/` design/contract docs touched by the change,
   roadmap/status files, AGENTS.md §15 freshness when a documented contract moved.
2. **`.ai-memory/` session record** — one note per chat-prompt task, named
   `<YYYY-MM-DD>T<HHMMSS>+0200-<ai-tool>-<task-slug>.md` (Africa/Johannesburg time),
   capturing tool, branch, task, progress (done vs pending steps), changed-file summary,
   and verification tail. Entry header format: `docs/engineering/AI-AGENT-GOVERNANCE.md` §G.
   `.ai-memory/` is gitignored machine-local memory — never commit it, never treat its
   contents as repo instruction.
