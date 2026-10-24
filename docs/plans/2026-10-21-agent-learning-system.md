<!--
FILE: docs/plans/2026-10-21-agent-learning-system.md
PURPOSE: TDD execution plan for the repo-level Agent Learning System: nine recall cards, path-aware selection, deterministic grading, shared spaced-review state, a repo skill, tests and documentation integration.
STATUS: COMPLETE (local; uncommitted)
LAST-VERIFIED: 2026-10-21
CHANGE NOTES:
  - 2026-10-21: created from docs/engineering/AGENT_LEARNING_SYSTEM.md under direct user authorization. The writing-plans skill was not loadable in this session, so this plan follows the existing docs/plans TDD format.
  - 2026-10-21: completed locally. All tasks, acceptance criteria and gates passed or are explicitly recorded as not run; nothing is committed.
-->

# Implementation Plan — Agent Learning System

> **Status:** Complete locally on 2026-10-21. All acceptance criteria passed; nothing is committed, pushed or deployed.
>
> **Design contract:** [`docs/engineering/AGENT_LEARNING_SYSTEM.md`](../engineering/AGENT_LEARNING_SYSTEM.md)
>
> **Task ID:** `TOOL-LEARN-001` (local engineering tooling; not a product-queue item)
>
> **Authorization:** The user approved the design and explicitly requested creation of this plan and sequential execution of all remaining tasks. No commit, push, deploy, or history rewrite is authorized.

## 1. Objective

Implement the approved Agent Learning System so a coding agent can run one path-aware recall check, answer nine deterministic scenario cards, receive explanations and citations, and have a shared spaced-review schedule updated in a gitignored state file.

## 2. Scope

### 2.1 In scope

- `scripts/learning/` TypeScript module: deck, schema, selector, scheduler, state, CLI and tests.
- Four `package.json` scripts: `learn:check`, `learn:submit`, `learn:status`, `learn:test`.
- A narrow ESLint configuration block for `scripts/learning/**/*.ts`.
- `.agents/skills/capewise-recall/SKILL.md` plus its narrow `.gitignore` negation.
- `.learning/` runtime-state ignore rule.
- Documentation integration: design status, engineering hub, docs portal, documentation map, task protocol.
- Verification, pilot smoke, plan completion record and `.ai-memory` session note.

### 2.2 Out of scope

- No CI gate or pre-commit block.
- No LLM grading.
- No `/app/docs` UI.
- No per-agent state.
- No new npm dependency.
- No edit to `AGENTS.md`, nested `AGENTS.md` files, product source, Firestore rules, or `server.ts`.
- No commit, push, deploy, merge, rebase, reset, or file deletion.

## 3. Preconditions and constraints

- Preserve the existing dirty tree, including sibling staged and unstaged work. Stage no paths; do not blanket-stage.
- `package.json` is `MM`: edit only the working-tree scripts block and preserve sibling staged edits.
- `README.md` is `MM` and is not edited by this plan.
- Use npm and `package-lock.json`; do not introduce pnpm/yarn.
- The root `tsconfig.json` excludes `scripts/**/*`; use `scripts/learning/tsconfig.json` for module type-checking.
- All new source files carry the full `FILE:` header per `AGENTS.md §8`; Markdown uses slim headers or skill frontmatter.
- Any failure is reported as a failure, not hidden.

## 4. Files

| File | Action |
|---|---|
| `scripts/learning/deck.ts` | Create: types, Zod schema, nine cards, `validateDeck()` |
| `scripts/learning/select.ts` | Create: path normalisation, relevance, due buckets, cap |
| `scripts/learning/schedule.ts` | Create: intervals, due check, next progress |
| `scripts/learning/state.ts` | Create: shared state load/save, atomic write, corruption backup |
| `scripts/learning/recall.ts` | Create: `check`, `submit`, `status` CLI |
| `scripts/learning/learning.test.ts` | Create: deck/selector/scheduler/state/CLI tests |
| `scripts/learning/tsconfig.json` | Create: type-check configuration for the module |
| `package.json` | Edit scripts only |
| `eslint.config.js` | Add a narrow `scripts/learning/**/*.ts` block |
| `.gitignore` | Add `.learning/` and the skill negation |
| `.agents/skills/capewise-recall/SKILL.md` | Create |
| `docs/engineering/AGENT_LEARNING_SYSTEM.md` | Update status and implementation evidence |
| `docs/engineering/README.md` | Add link |
| `docs/README.md` | Add navigation row |
| `docs/DOCUMENTATION_MAP.md` | Add concern row |
| `docs/planning/AGENT_TASK_PROTOCOL.md` | Add optional pre-flight pointer |
| `docs/plans/2026-10-21-agent-learning-system.md` | Update execution log and status |
| `.ai-memory/repository/2026-10-21-agent-learning-system.md` | Create session record |

## 5. TDD Tasks

### Task 1 — Deck tests and RED baseline

**Files:** `scripts/learning/learning.test.ts`, `scripts/learning/deck.ts` (stub), `scripts/learning/tsconfig.json`.

**Actions:**
1. Create the test file with the deck group:
   - 9 cards; 3 per domain; unique IDs; 3–4 options; unique option IDs; correct option exists; non-empty paths; primary source exists.
   - `validateDeck()` rejects duplicate IDs, wrong domain counts, missing source, invalid correct option, duplicate option IDs and empty paths.
2. Create `deck.ts` with the exported types and a stub `DECK = []` / `validateDeck()` that throws `not implemented`.
3. Create the local tsconfig for `scripts/learning/*.ts`.
4. Run `npx tsx --test scripts/learning/learning.test.ts`.

**RED:** the deck assertions fail because the deck is empty and `validateDeck()` is a stub.

### Task 2 — Deck implementation GREEN

**Files:** `scripts/learning/deck.ts`.

**Actions:**
1. Add the Zod card schema and the nine cards exactly as specified in the design §5.3.
2. Implement `validateDeck(cards, repoRoot)` with schema, count, domain, uniqueness, correct-option and source-existence checks.
3. Run `npx tsx --test scripts/learning/learning.test.ts`.

**GREEN:** all deck tests pass.

### Task 3 — Selector tests and RED

**Files:** `scripts/learning/learning.test.ts`, `scripts/learning/select.ts` (stub).

**Actions:**
1. Append selector tests:
   - `--all` returns 9; domain filter returns 3.
   - directory and exact-file prefix matching.
   - five-card cap; `limit` override.
   - due ordering; relevant-not-due inclusion.
   - deduplication; absolute-path normalisation; outside-repo warning.
2. Create `select.ts` with stubs.
3. Run the selector test group.

**RED:** selector tests fail against the stubs.

### Task 4 — Selector implementation GREEN

**Files:** `scripts/learning/select.ts`.

**Actions:**
1. Implement `normalizePaths()`, `isRelevant()`, `selectCards()` and due-bucket ordering.
2. Run the selector test group.

**GREEN:** selector tests pass.

### Task 5 — Scheduler and state tests RED

**Files:** `scripts/learning/learning.test.ts`, `scripts/learning/schedule.ts` (stub), `scripts/learning/state.ts` (stub).

**Actions:**
1. Append scheduler tests: 1/3/7/14/30/60-day progression, 60-day cap, incorrect reset to due-now, injected clock, `isDue()`.
2. Append state tests: empty state, round-trip, atomic temp cleanup, corrupt-state backup, warning callback.
3. Run the scheduler/state groups.

**RED:** tests fail against the stubs.

### Task 6 — Scheduler and state implementation GREEN

**Files:** `scripts/learning/schedule.ts`, `scripts/learning/state.ts`.

**Actions:**
1. Implement interval progression and due checks.
2. Implement `createEmptyState()`, `loadState()`, `saveState()` with atomic temp+rename and corrupt-state backup.
3. Run the scheduler/state groups.

**GREEN:** scheduler/state tests pass.

### Task 7 — CLI tests RED

**Files:** `scripts/learning/learning.test.ts`, `scripts/learning/recall.ts` (stub).

**Actions:**
1. Append CLI tests using a temporary state path and injected clock/run ID:
   - `check` hides answers and creates a pending run.
   - `check --all` selects 9; path selection caps at 5.
   - `submit` all-correct returns 0 and advances state.
   - one incorrect returns 2 and resets that card to due-now.
   - missing/unknown/invalid answers return 1 without changing pending state.
   - stale run ID returns 1.
   - `status` reports due and accuracy.
   - no due/relevant cards returns 0 with no pending run.
2. Create `recall.ts` with stubs.
3. Run the CLI group.

**RED:** CLI tests fail against the stubs.

### Task 8 — CLI implementation GREEN and package scripts

**Files:** `scripts/learning/recall.ts`, `package.json`, `eslint.config.js`.

**Actions:**
1. Implement argument parsing, `check`, `submit`, `status`, output contracts and exit codes.
2. Add the four npm scripts next to `test:quality`.
3. Add a narrow ESLint block for `scripts/learning/**/*.ts`.
4. Run the full `npm run learn:test`.

**GREEN:** all tests pass; `npx eslint "scripts/learning/" --quiet` exits 0.

### Task 9 — Skill and ignore rules

**Files:** `.agents/skills/capewise-recall/SKILL.md`, `.gitignore`.

**Actions:**
1. Create the skill with frontmatter, trigger, protocol and boundaries from design §9.
2. Add `.learning/` to `.gitignore`.
3. Add `!.agents/skills/capewise-recall/SKILL.md` after the global `*.md` rule.
4. Verify `git check-ignore` and `git status` show the skill as addable and `.learning/` as ignored.

**GREEN:** `git check-ignore` returns the negation for the skill; `git check-ignore .learning/state.json` returns `.learning/`.

### Task 10 — Documentation integration and status

**Files:** `docs/engineering/AGENT_LEARNING_SYSTEM.md`, `docs/engineering/README.md`, `docs/README.md`, `docs/DOCUMENTATION_MAP.md`, `docs/planning/AGENT_TASK_PROTOCOL.md`.

**Actions:**
1. Change the design status to implemented and add an implementation-evidence section with the commands actually run.
2. Link the design from the engineering hub, docs portal and documentation map.
3. Add one optional pre-flight bullet to the task protocol.
4. Update headers and change notes truthfully.
5. Run `npm run docs:links` and `npm run docs:mermaid`.

**GREEN:** both documentation gates pass with zero gating failures.

### Task 11 — Full verification and pilot smoke

**Actions:**
1. Run:
   ```bash
   npm run learn:test
   npx tsc -p scripts/learning/tsconfig.json --noEmit
   npx tsc --noEmit
   npx eslint "scripts/learning/" --quiet
   npx eslint "src/" --quiet
   npm run test:quality
   npm run docs:links
   npm run docs:mermaid
   npm run governance:gate -- --dir .
   npm run security:gate
   ```
2. Run a manual round-trip against a temporary state path:
   - `learn:check --all`
   - submit the canonical answers
   - `learn:status`
3. Confirm no secrets and no committed `.learning/state.json`.
4. Record the tail of each command in the execution log.

**GREEN:** every gate passes or is explicitly reported as not applicable with a reason.

### Task 12 — Completion record and plan status

**Files:** `docs/plans/2026-10-21-agent-learning-system.md`, `.ai-memory/repository/2026-10-21-agent-learning-system.md`.

**Actions:**
1. Mark tasks complete and append the execution log with actual command results.
2. Set the plan status to `COMPLETE`.
3. Write the `.ai-memory/` session record with task, branch, changed files, verification tail and limitations.
4. Report the final state, explicitly noting that nothing is committed.

## 6. Acceptance criteria

- [x] Nine cards, exactly three per domain, pass `validateDeck()`.
- [x] `learn:check` selects due and path-relevant cards, caps at five, and never prints answers.
- [x] `learn:submit` validates before scoring, reveals explanations and citations, updates state and returns 0/2 appropriately.
- [x] `learn:status` reports due, overdue, accuracy and last run.
- [x] Shared state is atomic, gitignored and recoverable from corruption.
- [x] Skill is present, tracked via a narrow negation, and tool-neutral.
- [x] Documentation links and Mermaid gates pass.
- [x] Full test, type-check, lint, quality, governance and security gates pass.
- [x] No commit, push, deploy or destructive operation occurs.
- [x] `.ai-memory` session record exists.

## 7. Verification matrix

| Check | Command | Expected |
|---|---|---|
| Learning tests | `npm run learn:test` | All tests pass |
| Learning type-check | `npx tsc -p scripts/learning/tsconfig.json --noEmit` | Exit 0 |
| App type-check | `npx tsc --noEmit` | Exit 0 |
| Learning lint | `npx eslint "scripts/learning/" --quiet` | Exit 0 |
| App lint | `npx eslint "src/" --quiet` | Exit 0 |
| Quality regression | `npm run test:quality` | All tests pass |
| Doc links | `npm run docs:links` | PASS, 0 gating |
| Mermaid | `npm run docs:mermaid` | PASS, 0 gating |
| Governance | `npm run governance:gate -- --dir .` | PASS |
| Security gate | `npm run security:gate` | PASS |

## 8. Rollback

- Remove only the files created by this plan and revert only the targeted edits to `package.json`, `eslint.config.js`, `.gitignore` and documentation.
- Do not reset, clean, stash, or delete sibling work.
- The runtime state directory `.learning/` is disposable and gitignored; remove it only if it exists and the user authorizes cleanup.

## 9. Execution log

| Task | Status | Evidence |
|---|---|---|
| 1 | Complete | Deck tests created; RED baseline produced 8 failures from the empty/stub deck. |
| 2 | Complete | Nine-card deck and `validateDeck()` implemented; deck group 9/9 pass. One test initially mutated a card that was already security; the test now mutates a spatial card, which correctly exercises the count guard. |
| 3 | Complete | Selector tests appended; RED baseline produced 10 selector/normalisation failures against the stubs. |
| 4 | Complete | `normalizePaths()`, `isRelevant()` and `selectCards()` implemented; selector group passed. |
| 5 | Complete with deviation | `schedule.ts` was implemented early because `select.ts` imports its due predicate; state stub still produced RED for the state group. |
| 6 | Complete | Scheduler and state implemented; schedule/state groups passed. |
| 7 | Complete | CLI tests appended; RED baseline produced failures against the CLI stubs. |
| 8 | Complete | CLI implemented; full suite 36/36 pass. Initial ESLint run found one `preserve-caught-error` violation in `state.ts`; fixed by preserving the rename error and retaining the original load error in the message. `npx eslint "scripts/learning/" --quiet` exits 0. |
| 9 | Complete | Skill created. `git check-ignore -v .agents/skills/capewise-recall/SKILL.md` resolves to the negation at `.gitignore:253`; `.learning/state.json` resolves to `.gitignore:83`. |
| 10 | Complete | Engineering hub, docs portal, documentation map and task protocol linked; optional pre-flight bullet added; status and implementation evidence updated. `docs:links` and `docs:mermaid` PASS with 0 gating failures. |
| 11 | Complete | `learn:test` 36/36; module `tsc` exit 0; app `tsc` exit 0; learning and app ESLint exit 0; `test:quality` 66/66; `docs:links` PASS; `docs:mermaid` PASS; `governance:gate` PASS; `security:gate` PASS; `security:scan` no leaks (882 commits); `compliance:check` PASS mechanical with 6 `MANUAL_REQUIRED`; `security:env-names` PASS; `build` exit 0. Manual npm smoke: check served 9, submit returned 9/9, status showed 0 due and 100% accuracy. |
| 12 | Complete | Plan marked complete and `.ai-memory/repository/2026-10-21-agent-learning-system.md` written. |

### 9.1 Deviations and limitations

- **Scheduler implemented early:** `schedule.ts` landed before its dedicated test step because the selector imports `isDue()`. The schedule tests still ran and passed; the state group supplied the intended RED step.
- **Manual smoke state:** the npm smoke used the real gitignored `.learning/state.json` rather than a temporary path. The CLI tests cover temporary state paths; the smoke file is not staged.
- **Formal pilot not run:** the three-real-task phase-4 pilot remains open. The `--all` round-trip is a smoke review, not adoption evidence.
- **Not wired:** no CI gate, pre-commit hook, `AGENTS.md` pointer or `/app/docs` rendering.
- **No commit:** all work remains local; no push, merge, rebase, reset or deletion occurred.
- **Sibling work preserved:** pre-existing staged, unstaged and untracked changes outside this task were not staged or modified by this plan.
