<!--
FILE: docs/engineering/AGENT_LEARNING_SYSTEM.md
PURPOSE: Implemented v1 design for a path-aware active-recall and spaced-review system that helps coding agents avoid known CapeWise failure patterns.
LAST-VERIFIED: 2026-10-27 (removed the `docs:mermaid` gate claim it recorded as PASS; no such npm script or script file exists — see §Worked example. The phantom-script recall question at §279 was reworded so it no longer emits a runnable command token)
STATUS: IMPLEMENTED (v1, local; no CI gate).
CHANGE NOTES:
  - 2026-10-21: created after a brainstorming session. Captures the approved scope, nine-card deck, CLI contract, state model, skill surface, test plan and rollout gates.
  - 2026-10-21: implemented under direct user authorization. Added §11.4 with the actual verification results, updated the integration and rollout status, and recorded the remaining pilot/phase-5 items. Nothing is committed.
-->

# Agent Learning System

> **Status:** Implemented v1 on 2026-10-21. The implementation, tests, CLI, skill and documentation are local and uncommitted; no CI gate is wired.
>
> **Scope:** Repo-level learning for coding agents working on CapeWise. Human onboarding remains in the root [`README.md`](../../README.md).

## 1. Context

CapeWise already has extensive reference documentation: `AGENTS.md`, nested `AGENTS.md` files, domain contracts, a documentation map, project maps, and a machine-local `.ai-memory` tree. What it does not have is a **retrieval-practice loop**. An agent can read a rule and still repeat the associated mistake because:

- the rule is embedded in a long reference document, not recalled at the moment of action;
- the relevant rule is not obviously connected to the files being edited;
- lessons live in incident reports or in `.ai-memory`, which is gitignored and absent from a fresh clone;
- existing gates catch some violations, but not semantic mistakes such as hardcoded statutory rates, stale “verified” claims, or a hidden button being mistaken for authorization.

The failure this system primarily targets is **repeat known mistakes**, not general documentation discovery.

### 1.1 Decisions already taken

| Decision | Choice |
|---|---|
| Primary audience | Coding agents first; human-readable output is a byproduct |
| Primary failure | Repeat known mistakes |
| Mechanism | Repo skill plus a path-aware recall CLI |
| Deck size | 9 cards: 3 security/tenancy, 3 spatial/statutory, 3 workflow/evidence |
| Grading | Deterministic multiple choice; no LLM |
| Review state | Shared, gitignored, project-level |
| Architecture | Standalone module under `scripts/learning/` |
| CI gate in v1 | None |

## 2. Goals and non-goals

### 2.1 Goals

1. Capture nine high-cost failure patterns as short, scenario-based cards.
2. Select cards by changed or planned path, plus cards that are due for review.
3. Require active recall before revealing the answer and citation.
4. Schedule reviews with a simple spaced-repetition policy.
5. Give agents one command sequence and a clear correction rule.
6. Keep the system testable, tool-neutral, and removable.
7. Avoid new dependencies and avoid touching the application bundle.

### 2.2 Non-goals for v1

- No CI enforcement or pre-commit block.
- No LLM grading or semantic answer checking.
- No `/app/docs` portal rendering.
- No per-agent progress tracking.
- No automatic generation from `.ai-memory` or audit reports.
- No new npm dependencies.
- No edit to `AGENTS.md` or nested `AGENTS.md` files.
- No claim that a passed recall check replaces `tsc`, `eslint`, `test:quality`, `security:gate`, or any other gate.

## 3. The seven techniques mapped to the tool

| Technique | Implementation |
|---|---|
| **Chunking** | Three domains, three cards each; one decision per card. |
| **Feynman pass** | Every card has a plain-language explanation after submission; a card that cannot be explained without jargon is not ready. |
| **SQ3R** | The card names the question, cites the canonical source, and asks the agent to read only for the decision; the explanation closes the loop. |
| **Active recall** | `check` prints questions and options without answers; `submit` reveals the result. |
| **Mind map** | The architecture diagram below and the three-domain overview table show how the pieces relate. |
| **Flashcards** | The nine cards are the flashcard deck. |
| **Spaced repetition** | Correct answers advance through 1, 3, 7, 14, 30 and 60-day intervals; incorrect answers reset and make the card due immediately. |

This repo-level system is complementary to any personal study ledger: it is the shared, versioned practice deck for the codebase, not a replacement for personal memory.

## 4. Architecture

```mermaid
flowchart TD
    A["Agent loads capewise-recall skill"] --> B["Run learn check with paths"]
    B --> C["Select due and relevant cards"]
    C --> D["Print questions without answers"]
    D --> E["Agent answers in chat"]
    E --> F["Run learn submit"]
    F --> G["Score and reveal explanations"]
    G --> H["Update review schedule"]
    H --> I["Write state atomically"]
```

| Component | Responsibility |
|---|---|
| `scripts/learning/deck.ts` | The nine cards and their Zod schema; no runtime state. |
| `scripts/learning/select.ts` | Path-prefix matching, due-card inclusion, ordering, five-card cap. |
| `scripts/learning/schedule.ts` | Interval selection and next-due calculation; injected clock. |
| `scripts/learning/state.ts` | Load/save, atomic writes, corrupt-state backup, pending run. |
| `scripts/learning/recall.ts` | CLI entry point for `check`, `submit` and `status`. |
| `scripts/learning/learning.test.ts` | Schema, selector, scorer, scheduler and state tests. |
| `.agents/skills/capewise-recall/SKILL.md` | Agent trigger and protocol. Tracked with a narrow `.gitignore` negation. |
| `docs/engineering/AGENT_LEARNING_SYSTEM.md` | This design and the human contract. |
| `.learning/state.json` | Gitignored shared runtime state. |

### 4.1 Dependencies

- `zod` (already in `package.json`) for the deck schema.
- `tsx` (already in `package.json`) to run TypeScript scripts.
- `node:test` and `node:assert/strict` for tests.

No package is added. The CLI does not import React, Express, Firebase, or any application service.

## 5. Deck

### 5.1 Overview

| ID | Domain | Trigger paths | Scenario |
|---|---|---|---|
| `vite-secret-boundary` | security | `.env.example`, `src/`, `server.ts` | A private service-account key is needed. Where does it go? |
| `tenant-isolation-triangle` | security | `server.ts`, `firestore.rules`, `storage.rules`, `src/services/`, `src/pages/app/` | An admin-only button is hidden. Is the tenant boundary enforced? |
| `role-escalation-write` | security | `firestore.rules`, `server.ts`, `src/lib/adminEmails.ts` | A user updates their profile. Which field must the rule freeze? |
| `rates-canonical` | spatial | `src/services/`, `server.ts`, `src/components/` | A new export needs the FY2025 residential rate factor. What do you call? |
| `coordinate-order` | spatial | `src/services/`, `src/components/map/`, `src/pages/app/MapPage.tsx`, `server.ts` | An upstream API returns EPSG:3857 coordinates. What happens at the boundary? |
| `provenance-before-number` | spatial | `src/agent-core/`, `src/services/geminiService.ts`, `src/services/planning/` | No parcel record exists, but the user asks for a valuation. What is allowed? |
| `verify-before-done` | workflow | `src/`, `server.ts`, `scripts/`, `docs/` | Source inspection suggests a fix is correct. What can you claim? |
| `phantom-scripts` | workflow | `package.json`, `docs/`, `scripts/`, `README.md` | You want to document an npm script as a gate. What must you check first? |
| `trunk-and-staging` | workflow | `.github/`, `scripts/`, `docs/engineering/` | You are about to commit a multi-file change. Which workflow is allowed? |

### 5.2 Card schema

```ts
type Domain = 'security' | 'spatial' | 'workflow';
type OptionId = 'a' | 'b' | 'c' | 'd';

interface LearningCard {
  id: string;
  domain: Domain;
  title: string;
  paths: string[];
  question: string;
  options: { id: OptionId; text: string }[];
  correct: OptionId;
  explanation: string;
  source: string;
  evidence: string;
  failure: string;
}
```

Field rules:

- `id`: lowercase kebab-case, unique, stable.
- `domain`: exactly `security`, `spatial`, or `workflow`.
- `paths`: non-empty path prefixes. A trailing slash denotes a directory.
- `options`: three or four options with unique IDs.
- `correct`: must match one option ID.
- `explanation`: plain language, normally under 120 words.
- `source`: one repo-relative path that must exist on disk.
- `evidence`: a section, line range, or companion path; not machine-validated.
- `failure`: a one-sentence description of the real failure pattern. No secrets or personal data.

### 5.3 Card definitions

#### 5.3.1 `vite-secret-boundary`

- **Domain:** security
- **Paths:** `.env.example`, `src/`, `server.ts`
- **Question:** A new integration needs a private service-account key. Where should it live?
- **Options:**
  - a) In `.env` as `VITE_EE_API_KEY`, so the browser can call the service directly.
  - b) In the server environment as `GOOGLE_EARTH_ENGINE_API`, read only by `server.ts`.
  - c) In `src/config.ts` as a constant, so both client and server can import it.
  - d) In a Firestore settings document, so admins can rotate it without a deploy.
- **Correct:** b
- **Explanation:** Vite exposes every `VITE_` variable to the browser bundle. A private key must stay server-only and be read by the Express proxy. `GOOGLE_EARTH_ENGINE_API` is the documented server-only name; client code calls the proxy, not the upstream service.
- **Source:** `docs/engineering/ENVIRONMENT_VARIABLES.md`
- **Evidence:** `AGENTS.md §6`; `scripts/qa/verify-vite-secret-names.mjs`
- **Failure:** A `VITE_`-prefixed private key ships to the browser; this repository removed unused `VITE_EE_*` and `VITE_EARTH_ENGINE_*` names for that reason.

#### 5.3.2 `tenant-isolation-triangle`

- **Domain:** security
- **Paths:** `server.ts`, `firestore.rules`, `storage.rules`, `src/services/`, `src/pages/app/`
- **Question:** An admin-only export button is hidden for non-admin users. Is the tenant boundary enforced?
- **Options:**
  - a) Yes. If the button is not rendered, the action cannot happen.
  - b) No. Enforce verified claims, a server-side `tenantId` scope, and the storage path on every read and write.
  - c) No. Add a client-side route guard and keep the API unchanged.
  - d) Yes, provided the user is authenticated.
- **Correct:** b
- **Explanation:** Hiding UI is not authorization. The enforcement triangle is authentication and claims, the server/database query scope, and the storage path; all three must agree. A hidden button can still be called directly.
- **Source:** `docs/engineering/domains/tenancy-and-authorization.md`
- **Evidence:** `AGENTS.md §6`; `firestore.rules`; `server.ts`
- **Failure:** Treating a hidden button or a client route guard as a tenant boundary.

#### 5.3.3 `role-escalation-write`

- **Domain:** security
- **Paths:** `firestore.rules`, `server.ts`, `src/lib/adminEmails.ts`, `src/contexts/`
- **Question:** A standard user updates their own profile document. Which field must the write rule freeze unless the writer is `super_admin`?
- **Options:**
  - a) `displayName`
  - b) `role`
  - c) `avatarUrl`
  - d) `lastSeenAt`
- **Correct:** b
- **Explanation:** A user must not be able to escalate their own role. Firestore rules must verify `request.resource.data.role == resource.data.role` unless the writer is `super_admin`. Membership changes are separate authorized operations, not a self-service profile update.
- **Source:** `firestore.rules`
- **Evidence:** `AGENTS.md §6`; `docs/engineering/domains/tenancy-and-authorization.md`
- **Failure:** A profile-update rule that checks authentication but allows `role` to change.

#### 5.3.4 `rates-canonical`

- **Domain:** spatial
- **Paths:** `src/services/`, `server.ts`, `src/components/`
- **Question:** A new export needs the FY2025 residential rate factor. What should the code call?
- **Options:**
  - a) Use the literal `0.0063`, because the factor is stable.
  - b) Call `coctFY2025()` or `computeValuationMatrix`, which owns the statutory bands.
  - c) Copy the factor from an existing component so the export matches the UI.
  - d) Read the factor from a client-side constant to avoid a network call.
- **Correct:** b
- **Explanation:** Rate factors are statutory data with temporal bands. `coctFY2025()` is the canonical FY2025 entry point; UI, exports, and services must delegate rather than restate the factor. A literal can silently diverge when the bands change.
- **Source:** `src/services/SpatialComputationService.ts`
- **Evidence:** `AGENTS.md §5`; `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md`
- **Failure:** Hardcoded rate factors in UI, exports, or service wrappers; this repository has a documented rate-hardcoding incident.

#### 5.3.5 `coordinate-order`

- **Domain:** spatial
- **Paths:** `src/services/`, `src/components/map/`, `src/pages/app/MapPage.tsx`, `server.ts`
- **Question:** An upstream API returns EPSG:3857 coordinates. What is the correct behavior at the GeoJSON/interchange boundary?
- **Options:**
  - a) Pass them to MapLibre as GeoJSON; it projects internally.
  - b) Transform them to EPSG:4326 `[longitude, latitude]` before the boundary.
  - c) Swap latitude and longitude, then store them as WGS84.
  - d) Clamp latitude to ±85.0511 and keep the projected values.
- **Correct:** b
- **Explanation:** The interchange and storage boundary is EPSG:4326 with `[longitude, latitude]`. Projected upstream data must be transformed before it becomes GeoJSON. `toEPSG3857` throws on latitude beyond ±85.0511; it does not clamp, so option d is wrong twice.
- **Source:** `docs/engineering/domains/spatial-and-projections.md`
- **Evidence:** `AGENTS.md §3`; `docs/decisions/ADR-002-spatial-coordinate-contract.md`
- **Failure:** Passing EPSG:3857 coordinates as GeoJSON, swapping lat/lng, or describing the projection helper as clamping.

#### 5.3.6 `provenance-before-number`

- **Domain:** spatial
- **Paths:** `src/agent-core/`, `src/services/geminiService.ts`, `src/services/planning/`
- **Question:** No parcel record is available, but the user asks for a numeric valuation. What is the correct response?
- **Options:**
  - a) Estimate a number and label it “AI-generated insight”.
  - b) State the evidence gap and decline to assert a numeric valuation, zoning code, area, or coordinate.
  - c) Use a nearby suburb average without a source.
  - d) Return a range without provenance so the user can decide.
- **Correct:** b
- **Explanation:** An agent is forbidden from asserting numeric valuations, zoning codes, areas, or coordinates without verifiable evidence. The “AI-generated insight” label applies to allowed estimates, not to inventing a parcel-level number. State what is missing and what evidence would resolve it.
- **Source:** `docs/architecture/provenance-model.md`
- **Evidence:** `AGENTS.md §13`; `docs/specifications/REPORTING_AND_PROVENANCE.md`
- **Failure:** Producing a plausible parcel-level number from general knowledge or an unsourced suburb average.

#### 5.3.7 `verify-before-done`

- **Domain:** workflow
- **Paths:** `src/`, `server.ts`, `scripts/`, `docs/`
- **Question:** Source inspection suggests a fix is correct, but you have not run the gates. What can you claim?
- **Options:**
  - a) “Fixed” — the code path is clear.
  - b) “Verified in source” — inspection is verification.
  - c) “Implemented, not yet verified” — then run the relevant gates before claiming fixed.
  - d) “Production ready” — the change is small.
- **Correct:** c
- **Explanation:** Verification requires running the strongest practical checks. An unrun check is never a pass, and “verified in source” is not a verification result. Report what was changed, what was run, and what remains unverified.
- **Source:** `docs/engineering/AI-AGENT-GOVERNANCE.md`
- **Evidence:** `AGENTS.md §10`, `§18.6`, `§18.9`
- **Failure:** Claiming fixed, working, or resolved from code inspection alone; this repository has a documented false “verified” incident.

#### 5.3.8 `phantom-scripts`

- **Domain:** workflow
- **Paths:** `package.json`, `docs/`, `scripts/`, `README.md`
- **Question:** You want to document a `test:security` script as a required gate in governance docs, but it is not in `package.json`. What must you do first?
- **Options:**
  - a) Document it; CI will create the script later.
  - b) Check `package.json`; if the script does not exist, use the real script or remove the claim.
  - c) Add it to the README and open a follow-up issue.
  - d) Assume it exists because another document mentions it.
- **Correct:** b
- **Explanation:** A documented script that `package.json` does not define is a phantom gate. `scripts/qa/verify-documented-scripts.mjs` exists to catch this. Cite the real script or delete the claim; never preserve a phantom gate because it sounds authoritative.
- **Source:** `scripts/qa/verify-documented-scripts.mjs`
- **Evidence:** `AGENTS.md §11`; `package.json`
- **Failure:** Scripts such as `test:security`, `test:cct`, and `test:planning` were documented as gates for months while never existing in `package.json`.

#### 5.3.9 `trunk-and-staging`

- **Domain:** workflow
- **Paths:** `.github/`, `scripts/`, `docs/engineering/`
- **Question:** You are about to commit a multi-file change. Which workflow is allowed?
- **Options:**
  - a) `git add -A` on the current branch, then commit.
  - b) Resolve trunk with `git rev-parse --abbrev-ref origin/HEAD`; if on trunk, branch first; stage explicit paths; commit with a conventional title.
  - c) Commit directly to `master`; branch protection will catch it.
  - d) `git reset --hard` to clean unrelated files, then reapply your changes.
- **Correct:** b
- **Explanation:** Never commit directly to trunk; resolve trunk dynamically rather than hardcoding a branch name. Stage explicit paths, never blanket-stage, and preserve unrelated work. A hard reset can destroy user changes and is prohibited without explicit authorization.
- **Source:** `docs/engineering/domains/git-and-ci.md`
- **Evidence:** `AGENTS.md §11`, `§18.3`; `docs/engineering/SECURITY_AND_GIT_GATES.md`
- **Failure:** Committing on trunk, using `git add -A`, or hard-resetting a dirty tree.

### 5.4 Validation

`validateDeck()` runs on every `check` and in the tests. It rejects:

- a deck that does not contain exactly nine cards;
- a domain count other than three;
- duplicate card IDs;
- missing or duplicate option IDs;
- a `correct` value that matches no option;
- fewer than three or more than four options;
- empty `paths`;
- a `source` path that does not exist relative to the repo root.

Line-number drift in `evidence` is a known limitation. The validator checks that the primary source file exists, not that a cited line still contains the claimed text.

## 6. Selection

### 6.1 Path matching

Paths are normalised to repo-relative POSIX form: strip a leading `./`, replace backslashes, and reject absolute paths outside the repository with a warning. A card matches when any changed path equals a prefix or begins with a directory prefix:

```ts
function isRelevant(card: LearningCard, changed: string[]): boolean {
  return card.paths.some((prefix) =>
    changed.some((path) =>
      path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`)
    )
  );
}
```

### 6.2 Buckets and ordering

A card is **due** when it has no state or its `nextDue` is at or before the current time.

1. **Due and relevant**: oldest `nextDue` first, then ID.
2. **Due and not relevant**: oldest `nextDue` first, then ID.
3. **Relevant but not due**: soonest `nextDue` first, then ID.

Merge the buckets, drop duplicates, and take the first five. A path-relevant card may appear before it is due; answering it advances its schedule. This is a deliberate just-in-time review, not a replacement for spacing.

If `--paths` is omitted, only due cards are selected. If nothing qualifies, print `No cards due or relevant` and exit 0 without creating a pending run. `--all` serves all nine cards and bypasses the five-card cap. `--domain security|spatial|workflow` filters before bucketing.

## 7. CLI contract

### 7.1 Commands

```bash
npm run learn:check -- --paths server.ts,src/services/foo.ts
npm run learn:submit -- --run 20261021T141500-abc123 --answers "rates-canonical=b,verify-before-done=c"
npm run learn:status
```

`package.json` adds:

```json
{
  "learn:check": "tsx scripts/learning/recall.ts check",
  "learn:submit": "tsx scripts/learning/recall.ts submit",
  "learn:status": "tsx scripts/learning/recall.ts status",
  "learn:test": "tsx --test scripts/learning/learning.test.ts"
}
```

### 7.2 `check`

- Creates a pending run with a unique `runId` and the selected card IDs.
- Prints the run ID, card count, and each card's title, scenario, and options.
- Never prints the correct option, the explanation, or the citation.
- Does not change review dates or streaks.
- If a previous pending run exists, it is replaced. The new run is the only one that can be submitted.

### 7.3 `submit`

- Requires `--run` and `--answers`.
- `--answers` is a comma-separated list of `card-id=option` pairs.
- Rejects missing answers, unknown card IDs, duplicate answers, and invalid option IDs before scoring. The error lists exactly what is missing or invalid; no state is written.
- Rejects a run ID that does not match the pending run.
- Scores every card, prints `correct` or `incorrect`, the explanation, and the source/evidence pointer, then prints a summary such as `2/3 correct`.
- Clears the pending run on success.
- Exit codes: `0` all correct; `1` usage, validation, or state error; `2` submitted but one or more answers were incorrect.

### 7.4 `status`

- Prints per-domain card counts, due and overdue totals, submission accuracy, and the last run.
- Does not modify state.
- Exit code `0` unless the state cannot be read.

### 7.5 Output constraints

- Plain text, stable ordering, no ANSI color required.
- No secrets, no raw `.env` values, no user data.
- No `--json` mode in v1. The skill does not need to parse output; it reads the summary.
- The CLI is not a gate. A nonzero exit from `submit` means “review the cited source”, not “the repository is broken”.

## 8. State and scheduling

### 8.1 State file

Path: `.learning/state.json`. The `.learning/` directory is added to `.gitignore`; it is machine-local shared state and must never be committed.

```json
{
  "version": 1,
  "updatedAt": "2026-10-21T14:15:00.000Z",
  "pending": {
    "runId": "20261021T141500-abc123",
    "cardIds": ["rates-canonical", "verify-before-done"],
    "createdAt": "2026-10-21T14:15:00.000Z"
  },
  "cards": {
    "rates-canonical": {
      "attempts": 2,
      "correct": 1,
      "streak": 0,
      "lastResult": "incorrect",
      "lastReviewed": "2026-10-21T14:15:00.000Z",
      "nextDue": "2026-10-21T14:15:00.000Z"
    }
  },
  "lastRun": {
    "runId": "20261021T141500-abc123",
    "at": "2026-10-21T14:15:00.000Z",
    "total": 2,
    "correct": 1
  }
}
```

### 8.2 Scheduling

Intervals: `1, 3, 7, 14, 30, 60` days.

- Correct: `streak = min(streak + 1, intervals.length)`; `nextDue = now + intervals[streak - 1]` days.
- Incorrect: `streak = 0`; `nextDue = now`, so the card is due again immediately.
- Every submission increments `attempts`; a correct submission increments `correct`.
- `lastResult` is `correct` or `incorrect`; `lastReviewed` is the submission time.

The immediate retry on an incorrect answer is intentional: the skill requires the agent to read the citation and re-run until the card is answered correctly. `status` reports submission accuracy, not first-attempt accuracy.

### 8.3 Writes and failure handling

- Create `.learning/` if missing.
- Write to `state.json.tmp`, then rename over `state.json`. Remove the temp file on failure.
- If `state.json` cannot be parsed, rename it to `state.corrupt-<timestamp>.json`, print a warning, and start from a fresh state. If the rename fails, exit 1 and do not overwrite the corrupt file.
- A stale `submit` fails without writing.
- Concurrency is limited to one pending run; a new `check` replaces the old one. There is no lock in v1. This is documented as a limitation, not hidden.

## 9. Skill

### 9.1 Location and tracking

Path: `.agents/skills/capewise-recall/SKILL.md`.

The repository ignores `*.md` globally. This file is tracked with a narrow negation:

```gitignore
!.agents/skills/capewise-recall/SKILL.md
```

`skills-lock.json` is not modified. It tracks third-party provenance; this is a repo-authored skill. The file is a new instruction surface, so its diff is reviewed for secrets, authority expansion, and contradictions with `AGENTS.md`.

### 9.2 Frontmatter

```yaml
---
name: capewise-recall
description: Run a path-aware active-recall check for CapeWise's known failure patterns before editing high-risk code or claiming completion.
---
```

### 9.3 Trigger

- Before editing auth/tenancy, spatial/valuation, or git/CI/script paths.
- Before claiming a task is complete.
- At session start when `learn:status` shows overdue cards.
- After a user correction or when switching domains.

### 9.4 Protocol

1. Collect changed or planned paths with `git diff --name-only` or an explicit list.
2. Run `npm run learn:check -- --paths <files>`.
3. Answer every served card without opening the cited source first; then submit.
4. If any answer is incorrect, read the cited source, re-run `check`, and re-answer until all cards are correct.
5. Proceed. The check is advisory; existing gates remain authoritative.

### 9.5 Boundaries

- Do not edit `.learning/state.json` by hand.
- Do not treat a passed check as proof of correctness or as a replacement for a gate.
- Do not add secrets or personal data to cards.
- Do not expand the skill into a general documentation reader; it is a recall loop, not a second documentation map.

## 10. Documentation and integration

- This document is the canonical design and human contract.
- Implemented links are present in `docs/engineering/README.md`, `docs/README.md`, and `docs/DOCUMENTATION_MAP.md`.
- The optional pre-flight bullet is present in `docs/planning/AGENT_TASK_PROTOCOL.md`: run the recall check when touching high-risk paths or before claiming completion.
- `AGENTS.md` was **not** edited in v1. A pointer there is a phase-5 decision that requires pilot evidence and a security review.
- The authenticated `/app/docs` portal does **not** render this page in v1. A future renderer can consume the same deck.
- The page uses a slim Markdown header per `AGENTS.md §8`; source files use the full `FILE:` skeleton.

## 11. Testing

### 11.1 Test groups

| Group | Cases |
|---|---|
| Deck | 9 cards; 3 per domain; unique IDs; 3–4 options; unique option IDs; correct option exists; sources exist; paths non-empty |
| Selector | Exact file match; directory prefix; no match; due ordering; relevant-not-due; five-card cap; deduplication; absolute path; outside-repo path |
| Scorer | All correct; mixed; invalid option; missing answer; unknown card; duplicate answer |
| Scheduler | First correct 1 day; second 3; third 7; fourth 14; fifth 30; sixth 60; incorrect resets and is due now; injected clock |
| State | Default state; round-trip; atomic temp cleanup; corrupt backup; pending overwrite; stale run rejection |

### 11.2 Commands

```bash
npm run learn:test
npx tsc -p scripts/learning/tsconfig.json --noEmit
npx tsc --noEmit
npx eslint "scripts/learning/" --quiet
npx eslint "src/" --quiet
npm run test:quality
npm run docs:links
npm run governance:gate -- --dir .
npm run security:gate
npm run security:scan
npm run compliance:check
npm run security:env-names
npm run build
```

The root `tsconfig.json` excludes `scripts/**/*`; the module-local
`scripts/learning/tsconfig.json` is therefore the type-check gate for the learning code.

Manual smoke:

```bash
npm run learn:check -- --paths server.ts
npm run learn:submit -- --run <id> --answers "<card-id>=<option>,..."
npm run learn:status
```

Confirm that `.learning/state.json` is ignored and that no state file contains secrets.

### 11.3 CI posture

`learn:test` is **not** wired into `ci.yml` or `test:quality` in v1. This is deliberate: the first goal is to prove adoption and value, not to add another blocking gate. Phase 5 may wire the schema tests if the pilot succeeds.

### 11.4 Implementation evidence (2026-10-21)

All commands below were run from the repository root after the implementation. Nothing is committed.

| Check | Result |
|---|---|
| `npm run learn:test` | 36 tests, 36 pass, 0 fail |
| `npx tsc -p scripts/learning/tsconfig.json --noEmit` | exit 0 |
| `npx tsc --noEmit` | exit 0 |
| `npx eslint "scripts/learning/" --quiet` | exit 0 |
| `npx eslint "src/" --quiet` | exit 0 |
| `npm run test:quality` | 66 pass, 0 fail |
| `npm run docs:links` | PASS, 0 gating failures (advisory anchor warnings only) |
| `docs:mermaid` | **NEVER EXISTED** — removed 2026-10-27. This file taught the phantom-script lesson in its own recall questions while listing this gate here and recording it as "PASS". No such npm script, no `scripts/qa/verify-mermaid-blocks.mjs`. Kept as a worked example of exactly the failure this system is meant to prevent: a documented gate is not an executed gate. |
| `npm run governance:gate -- --dir .` | PASS, no internal marker in user-reachable text |
| `npm run security:gate` | PASS, staged scan clean |
| `npm run security:scan` | no leaks found (882 commits scanned) |
| `npm run compliance:check` | PASS mechanical preconditions; 6 human-assessed items remain `MANUAL_REQUIRED` |
| `npm run security:env-names` | PASS, 0 secret-shaped `VITE_` names |
| `npm run build` | exit 0 |
| Manual smoke | `check --all` served 9; `submit` returned 9/9; `status` showed 0 due and 100% accuracy |
| `.learning/state.json` | ignored by `.gitignore`; never staged |
| Skill tracking | `!.agents/skills/capewise-recall/SKILL.md` is the matching negation |

**Not run in v1:** the formal three-real-task pilot (phase 4), CI wiring, an `AGENTS.md` pointer, `/app/docs` rendering, per-agent state, and any commit/push/deploy. The manual `--all` review is a smoke test, not evidence that the pilot adoption target has been met.

## 12. Rollout

| Phase | Work | Exit condition |
|---|---|---|
| 1 | Deck, schema, selector, scheduler, state, tests | All unit tests pass |
| 2 | CLI, `package.json` scripts, manual smoke | `check`/`submit`/`status` round-trip works |
| 3 | Skill, `.gitignore` negation, docs, links | Gate suite passes; skill is discoverable |
| 4 | Pilot on three real tasks, one per domain | Metrics recorded in `.ai-memory` |
| 5 | Decide on `AGENTS.md` pointer, CI, portal, per-agent state | Evidence-based; not part of v1 |

The pilot uses real work, not invented exercises. If no suitable task appears in a domain, run `--all` as a review instead of manufacturing a change.

Implementation status: phases 1–3 are complete locally. Phase 4 has a nine-card smoke review, not the three-real-task pilot; the adoption target remains unmeasured. Phase 5 remains a decision queue and is not authorized by this implementation.

## 13. Metrics

| Measure | Source | Target |
|---|---|---|
| Deck completeness | `validateDeck()` | 9 cards, 3 per domain |
| Adoption | Pilot log | At least 2 of 3 tasks run the check |
| Completion | `submit` output | At least 80% of served cards answered |
| Correction | Pilot log | At least one incorrect answer leads to reading the citation and changing the action |
| Cost | Pilot log | Median overhead under 60 seconds |
| Safety | Gate results | No quality-gate regression |

Lagging measure: a manual count of carded mistakes recurring in later reviews or audits. This is a pilot signal, not proof that the system reduces mistakes.

Pilot evidence goes to `.ai-memory/repository/2026-10-21-agent-learning-pilot.md` (gitignored). Durable lessons from the pilot are merged into this document or a follow-up audit; raw logs stay in `.ai-memory/evidence/`.

## 14. Risks and limitations

| Risk | Mitigation |
|---|---|
| Agents ignore the skill | One command, at most five cards, path-aware, and a clear docs pointer; the pilot measures adoption |
| MCQ guessing or answer sharing | Scenario distractors come from real failures; answers are hidden until submit; accuracy is tracked; variant cards can be added later |
| Shared-state collisions | One run at a time, stale-run rejection, atomic writes; the limitation is documented |
| Deck rot | Source existence is validated; cards cite canonical owners; quarterly review; docs gates catch broken links |
| Skill ignored by git | A narrow negation is verified with `git check-ignore` and `git status`; the diff is reviewed |
| Over-review from path-triggered cards | Five-card cap; schedule advances after a correct answer; `status` exposes load; tune after the pilot |
| False sense of enforcement | Skill and docs say advisory; no CI gate; existing gates remain authoritative |
| Citation drift | `evidence` is not machine-validated; reviewers update pointers when the source moves |
| Governance-marker leakage | Docs and skill are engineer surfaces; if the deck is ever rendered to customers, revisit `AGENTS.md §18.10` |

Known limitations:

- Shared state means agents do not have individual progress; one agent can advance a card for everyone.
- Deterministic MCQ measures recognition and decision-making, not deep explanation.
- Path prefixes are syntactic; a card can be selected for a file that is only loosely related.
- The system does not generate cards automatically; authoring is deliberate.
- The system does not replace `AGENTS.md`, the documentation map, `.ai-memory`, or any gate.

## 15. Decisions and open questions

### 15.1 Decisions

- **D1:** Use a standalone TypeScript module under `scripts/learning/`; Markdown-native cards and an enforcement-first diff scanner were rejected for v1.
- **D2:** Ship nine cards, three per domain.
- **D3:** Use a shared, gitignored `.learning/state.json`.
- **D4:** Grade with deterministic multiple choice; reveal explanations only after submission.
- **D5:** No CI gate in v1.
- **D6:** Keep the design in `docs/engineering/AGENT_LEARNING_SYSTEM.md`; `docs/superpowers/specs/` is a historical archive.
- **D7:** Track the repo-authored skill with a narrow `.gitignore` negation; do not add it to `skills-lock.json`.
- **D8:** Do not edit `AGENTS.md` in v1.

### 15.2 Open questions for phase 5

- Should a one-line pointer be added to `AGENTS.md §18.7` after the pilot?
- Should `learn:test` be added to `ci.yml` or `test:quality`?
- Should the deck be rendered in `/app/docs`?
- Is per-agent state worth the fragmentation cost?
- Should the deck gain a tenth card for governance-marker leakage, or wait for evidence?

## 16. References

- [`AGENTS.md`](../../AGENTS.md) — universal repo policy.
- [`../DOCUMENTATION_MAP.md`](../DOCUMENTATION_MAP.md) — source-of-truth router.
- [`AI-AGENT-GOVERNANCE.md`](AI-AGENT-GOVERNANCE.md) — proof discipline and instruction governance.
- [`../planning/AGENT_TASK_PROTOCOL.md`](../planning/AGENT_TASK_PROTOCOL.md) — task protocol.
- [`domains/tenancy-and-authorization.md`](domains/tenancy-and-authorization.md) — enforcement triangle.
- [`domains/spatial-and-projections.md`](domains/spatial-and-projections.md) — coordinate contract.
- [`domains/git-and-ci.md`](domains/git-and-ci.md) — trunk and staging rules.
- [`../architecture/provenance-model.md`](../architecture/provenance-model.md) — evidence tiers.
- [`../REPORTING_AND_PROVENANCE.md`](../REPORTING_AND_PROVENANCE.md) — report provenance.
- [`../decisions/ADR-002-spatial-coordinate-contract.md`](../decisions/ADR-002-spatial-coordinate-contract.md) — coordinate ADR.
- [`domains/cloud-and-deployment.md`](domains/cloud-and-deployment.md) — deployment environment contract.
- [`../audits/IMPLEMENTATION_VERIFICATION_MATRIX.md`](../audits/IMPLEMENTATION_VERIFICATION_MATRIX.md) — rate-hardcoding evidence.
