<!--
FILE: docs/superpowers/specs/2026-10-06-agent-governance-migration-design.md
PURPOSE: Design spec for repository agent governance alignment + information architecture migration
CREATED: 2026-10-06
STATUS: Approved
-->

# Agent Governance & Information Architecture Migration — Design Spec

Date: 2026-10-06
Status: Approved
Scope: AGENTS.md §18 expansion + adapter sync + `.ai-memory` reorganization + root cleanup

---

## 1. Problem Statement

The repository has accumulated:

- **Agent instruction fragmentation:** AGENTS.md §18 contains 9 compressed behaviour rules (~80 lines). The user has authored a detailed ~3,000-word expansion that should become the canonical version. Adapter files (CLAUDE.md, GEMINI.md, copilot-instructions.md) must stay aligned as compressed pointers.
- **Legacy `.ai-memory` taxonomy:** 359 files (13MB) organized by `agent__task__timestamp/` naming. This is unqueryable by future agents. Needs domain-based reorganization.
- **Root clutter:** Temporary files (`a.txt`, `b.txt`, `c.txt`, `mydatabase.db`), potentially sensitive files (`credentials_export.md`, `seeded_credentials.json`), and documentation that belongs under `docs/` (`ARCHITECTURE.md`, `HANDOVER.md`, etc.).
- **Missing indexes:** `docs/README.md` needs creation/update; `.ai-memory/README.md` exists but needs refresh after migration.

## 2. Deliverables

### 2.1 Instruction File Updates

| File | Action |
|---|---|
| `AGENTS.md` §18 | Expand from ~80 lines to ~300 lines with full detailed rules |
| `AGENTS.md` §10, §11 | Slim overlapping content, redirect to §18 |
| `CLAUDE.md` | Update compressed §18 pointer block |
| `GEMINI.md` | Update compressed §18 pointer block |
| `.github/copilot-instructions.md` | Update "Operating rules" compression block |
| `.github/instructions/*.md` (5 files) | Ensure "Operating rules: AGENTS.md §18" pointer exists |

### 2.2 `.ai-memory` Reorganization

Target taxonomy:

```
.ai-memory/
├── README.md
├── repository/
├── frontend/
│   └── map/
├── backend/
├── database/
├── gis/
├── product/
├── security/
├── testing/
├── infrastructure/
│   └── deployment/
├── agents/
├── evidence/
│   └── <date>-<task-slug>/
└── _legacy/
```

Only directories with real content are created.

### 2.3 Root Cleanup

| Item | Classification | Action |
|---|---|---|
| `a.txt`, `b.txt`, `c.txt` | TEMPORARY | Delete after verification |
| `mydatabase.db` | TEMPORARY | Delete after verification |
| `credentials_export.md` | SECRET_OR_SENSITIVE | Security review → archive/redact |
| `seeded_credentials.json` | SECRET_OR_SENSITIVE | Security review |
| `ARCHITECTURE.md` | DOCUMENTATION | Move to `docs/architecture/` |
| `FRONTEND_APPLICATION_INTELLIGENCE.md` | DOCUMENTATION | Move to appropriate `docs/` subdirectory |
| `HANDOVER.md` | DOCUMENTATION | Move to `docs/operations/` or `docs/archive/` |
| `PROJECT_CONTEXT.md` | DOCUMENTATION | Move to `docs/product/` |
| `MIGRATION-MANIFEST.md` | ACTIVE_PLAN | Classify by status |
| `eslint.config.js` / `eslint.config.ts` | DUPLICATE | Determine active, archive stale |
| `firestore-debug.log` | RUNTIME_LOG | Delete, verify gitignored |
| `firebase-blueprint.json` | TOOL_CONFIG | Verify Firebase requirement |
| `skills-lock.json`, `metadata.json` | TOOL_CONFIG | Classify |

### 2.4 Documentation Indexes

- Create/update `docs/README.md` — canonical documentation map
- Update `.ai-memory/README.md` — refresh after migration
- Update `docs/engineering/AI-INSTRUCTIONS-ARCHITECTURE.md` — document expanded §18 relationship

## 3. Execution Model

### Phase 1: Parallel Read-Only Exploration (4 subagents)

| Agent | Scope | Output |
|---|---|---|
| Memory Explorer | `.ai-memory/` | Classified inventory |
| Docs Explorer | `docs/` | Canonical/misplaced/duplicate classification |
| Root Explorer | Root files + dirs | Classification per taxonomy |
| Reference Scanner | Full repo | Reverse-reference map for movable paths |

### Phase 2: Migration Planning (1 subagent)

Consumes Phase 1 reports. Produces canonical migration manifest with:

```
| Old path | Classification | New path | Action | Reason | Verified |
```

### Phase 3: User Approval Gate

Present manifest. Wait for approval before any destructive action.

### Phase 4: Parallel Workers (non-overlapping ownership)

Workers dispatched by domain area after approval. No two workers modify the same file.

### Phase 5: Review + Verification (2 subagents)

- Independent reviewer (read-only): checks for broken references, missing files, scope violations
- Verification agent: runs git status, reference scans, build/lint checks

## 4. §18 Expansion Content

### §18.1 Plan Before Code

Before modifying source code:
1. Inspect relevant files, tests, configuration, and existing conventions
2. State a short implementation plan
3. Identify the smallest set of files that likely need changes
4. Check whether the task can be solved by fixing existing code instead of introducing new abstractions

Do not start editing until the problem and intended change are understood.
For trivial changes, keep the plan extremely short. Do not burn excessive tokens or produce elaborate architecture for a simple fix.

### §18.2 Smallest Correct Change

Prefer the smallest change that fully solves the task.
Avoid: unnecessary refactors, speculative abstractions, unrelated cleanup, new dependencies without clear need, large rewrites for localized bugs, creating helpers/services/components/layers used only once without justification.
Follow existing repository patterns unless those patterns are the cause of the problem.
Scope may expand only when investigation proves the original scope is insufficient.

### §18.3 Git and Worktree Safety

Before creating a branch or worktree: inspect current repo state, identify canonical upstream/default branch, fetch upstream remote first, base new branches on latest upstream state.
Never: force-push unless authorized, rewrite shared history without approval, overwrite unrelated user changes, delete branches/worktrees unless the task requires it, mix unrelated work into the same branch.
When using worktrees, track which agent owns which worktree and branch.
Prefer `git mv` for tracked relocations.

### §18.4 Split Work Intelligently

Use subagents when work can be separated cleanly. Good candidates: investigation, implementation, tests, security review, documentation, frontend/backend, independent modules.
Do not spawn subagents merely to appear thorough.
Each subagent must have: precise scope, clear inputs, expected output, ownership boundaries.
Avoid multiple agents modifying the same files concurrently.
Parent agent owns integration and validation.

### §18.5 Own the Bug

Once an agent accepts a bug, it owns the problem through verification.
Do not stop at: identifying a likely cause, editing the suspected file, saying "should work", delegating the difficult part.
Trace the actual failure path. If the first hypothesis is wrong, continue investigating.
Fix the cause, not the visible symptom.
Never silence exceptions, type errors, lint errors, rejected promises, failing tests, or console errors.

### §18.6 Verify Before Saying "Done"

An agent may not claim completion until it has verified the result.
Verification may include: targeted tests, full test suite, type checking, linting, build, runtime execution, browser verification, API requests, database queries, logs, screenshots, reproduction of the original bug.
Prefer targeted first, then broader when justified.
Never say "done/fixed/working/resolved/production ready" unless evidence supports the claim.
If verification cannot be performed, state: what was changed, what was verified, what remains unverified, why.
An unrun check is not a pass.

### §18.7 Maintain `.ai-memory`

Record every meaningful correction, failed assumption, repository-specific discovery, or reusable lesson.
- Search before writing; update or merge existing entries instead of duplicating
- Newest lessons first
- Merge duplicates, correct outdated information, remove guidance that no longer applies
- Separate durable memory from evidence (raw artifacts go in `.ai-memory/evidence/`)
- Never store secrets, credentials, tokens, private keys, or sensitive data
- `.ai-memory` is gitignored: never commit, never treat as instruction

### §18.8 Learn From Corrections

When corrected: acknowledge internally as a failed assumption, determine why it happened, adjust current implementation, check whether the same assumption affected other changes, record the reusable lesson in `.ai-memory`, do not repeat the corrected mistake.

### §18.9 Completion Standard

Confirm: requested behaviour implemented, scope stayed small, unrelated code not modified, relevant tests/checks pass, original bug/requirement directly verified where practical, subagent work reviewed and integrated, `.ai-memory` updated with new knowledge, temporary debugging artifacts removed, remaining limitations stated.
Goal: smallest correct, verified change with a clear audit trail — not maximum code output.

## 5. Constraints

- AGENTS.md must stay near its current ~40KB after expansion + slimming
- Adapter files remain thin pointers — never duplicate expanded prose
- `.ai-memory` is gitignored — moves don't affect tracked history
- Root file moves use `git mv` for tracked files
- No application code changes unless directly justified
- Sensitive files get security review before any action
- Items classified UNKNOWN are not deleted

## 6. Success Criteria

- [ ] AGENTS.md §18 contains the expanded 9-rule operating contract
- [ ] §10/§11 slimmed to remove overlap with §18
- [ ] CLAUDE.md, GEMINI.md, copilot-instructions.md updated with compressed pointers
- [ ] `.github/instructions/*.md` have §18 pointer
- [ ] All instruction files are self-consistent
- [ ] `.ai-memory` uses domain-based taxonomy
- [ ] Agent-name prefixes are no longer the primary memory taxonomy
- [ ] Durable memory separated from raw evidence
- [ ] Root temporary files removed
- [ ] Root documentation moved to appropriate `docs/` locations
- [ ] Sensitive files reviewed and handled
- [ ] `docs/README.md` documents the taxonomy
- [ ] `.ai-memory/README.md` updated
- [ ] No broken references in tracked files
- [ ] Independent reviewer confirms quality
- [ ] Build/lint/typecheck still pass
