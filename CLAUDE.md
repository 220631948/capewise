<!--
FILE: CLAUDE.md
PURPOSE: Thin Claude Code adapter — routing + tool-unique commands only. All facts live upstream.
LAST-VERIFIED: 2026-10-09 (documentation routing; deployment not tested)
CHANGE NOTES:
  - 2026-10-02: instruction-system refactor — restated AGENTS.md content removed (doc headers, .agents layout, git/grilling/CI blocks); stale claims fixed (9-tool count → registry pointer, archived test paths). Pre-refactor copy: docs/engineering/archive/2026-10-02-instruction-refactor/CLAUDE.pre-refactor.md
  - 2026-10-06: AGENTS.md §18 Agent Operating Contract added (nine canonical behaviour rules); this adapter gained a compress-only pointer block + the verified deploy command surface (`deploy:all`/`deploy:azure`/`deploy:hosting`/`smoke` all confirmed present in package.json 2026-10-06). No new facts: every rule lives upstream in §18.
  - 2026-10-12: AGENTS.md §21 Agent Work Modes added (DISCOVER/PLAN/IMPLEMENT/RESUME); pointer in Operating rules below. No new facts: every mode lives upstream in §21.
-->

https://claudefa.st/blog/guide/mechanics/the-ai-layer
https://claudefa.st/blog/guide/mechanics/claude-md-mastery
https://claudefa.st/blog/guide/mechanics/what-to-delete-from-claude-md
https://claudefa.st/blog/guide/mechanics/subdirectory-claude-md
https://claudefa.st/blog/guide/mechanics/planning-modes
https://claudefa.st/blog/guide/mechanics/auto-memory
https://claudefa.st/blog/guide/mechanics/auto-dream


# AGENTS.md - CapeWise AI Development Instructions

## Project

CapeWise is a multi-tenant urban property intelligence and WebGIS platform focused on Cape Town and the Western Cape.

## Mandatory Documentation

Before making changes, consult the relevant project documentation.

### Core
- `README.md` - Project setup and overview
- `DESIGN.md` - UI/UX and interaction principles
- `ARCHITECTURE.md` - System architecture and boundaries
- [`docs/DOCUMENTATION_MAP.md`](docs/DOCUMENTATION_MAP.md) - Canonical source-of-truth matrix for all concerns
- `docs/REQUIREMENTS.md` - Functional and non-functional requirements
- `docs/PRODUCT.md` - Product objectives and scope

### Engineering
- `docs/API_CONTRACTS.md`
- `docs/DATA_MODEL.md`
- `docs/SECURITY.md`
- `docs/TESTING.md`
- `docs/DEPLOYMENT.md`
- `docs/GIS_DATA_GOVERNANCE.md`

### Planning
- `docs/ROADMAP.md`
- `docs/BACKLOG.md`
- `docs/IMPLEMENTATION_HANDOFF.md`
- `docs/REPOSITORY_AUDIT.md`
- `docs/decisions/`
- `docs/features/`

## Source-of-Truth Rules

1. Inspect the current repository before assuming documented behavior is implemented.
2. Current source code and executable configuration establish current implementation behavior.
3. Approved architecture decisions establish intended architectural constraints.
4. Requirements and feature specifications describe expected behavior, not necessarily existing functionality.
5. Historical documentation and proposed ADRs are not automatically authoritative.
6. Report contradictions rather than silently choosing an interpretation.

## Required Workflow

1. Discover and inspect the relevant code.
2. Read the applicable documentation.
3. Identify implementation gaps and documentation inconsistencies.
4. Classify findings as CURRENT, PARTIAL, PLANNED, PROPOSED, BLOCKED, or RESEARCH_REQUIRED.
5. Produce a scoped implementation plan with dependencies, risks and acceptance criteria.
6. Wait for approval before major architectural changes or feature implementation.
7. Implement one approved, manageable task at a time.
8. Run relevant lint, TypeScript, build, tests and security checks.
9. Update affected documentation after verified changes.

## Non-Negotiable Engineering Constraints

- Preserve tenant isolation and server-side authorization.
- Never treat UI-only feature restrictions as security controls.
- Use EPSG:4326 and longitude/latitude ordering at defined GIS interchange boundaries.
- Do not invent statutory zoning, valuation, parcel or other official evidence.
- Preserve evidence provenance, source dates, uncertainty and limitations.
- Do not expose credentials or sensitive tenant information.
- Never describe unimplemented features as complete.
- Do not merge or deploy failing changes.

## Agent Output Format

For each task provide:

- Objective
- Relevant documentation
- Verified current behavior
- Gaps and contradictions
- Proposed implementation
- Files affected
- Dependencies and risks
- Acceptance criteria
- Validation results
- Documentation updates

## Task Management
 
- Use TaskCreate for multi-step work
- Set dependencies with addBlockedBy for sequential phases
- Update status to in_progress before starting each task
- Mark completed only after verification

When to Use Tasks
Tasks shine for complex work. Don't overcomplicate simple requests.

Use Tasks when:

Multi-step implementation with dependencies
Work spanning multiple sessions
Parallel subagent coordination
Projects where you'll pause and resume
Skip Tasks when:

Single-file changes
Quick questions
One-shot commands

After completing work, use a background agent to:
1. Review all changed files
2. Run the full test suite
3. Check for regressions
4. Report any issues found

Workflow:
1. Run all tests in /tests/feature-x/
2. If tests fail, implement code to make them pass
3. Run tests again
4. Repeat until all tests pass
5. Output "complete" only when test suite is green

## Default Mode

Start in **PLAN / READ-ONLY MODE** unless implementation is explicitly authorized.

Do not attempt to implement the entire roadmap in one execution.

---

# CLAUDE.md — Claude Code Adapter (CapeWise)

Compressed adapter. AGENTS.md decides on conflict; all detailed policies live in AGENTS.md.

## Commands (Claude-unique surface: the npm script list)

- **Dev (full stack, one process):** `npm run dev` — `tsx server.ts`; Vite middleware mounted in dev (no separate 5173 server)
- **Production backend:** `npm run start` — `node dist/server.cjs`
- **Build:** `npm run build` — `vite build` + esbuild server bundle
- **Lint & typecheck:** `npm run lint` (`eslint src/ && tsc --noEmit`)
- **Quality regression (CI-gated):** `npm run test:quality` (runs `src/services/planning/capewise-quality.regression.test.ts`)
- **Secret scan:** `npm run security:scan` (gitleaks) · **Seed:** `npm run seed` · **Clean:** `npm run clean` · **Smoke:** `npm run smoke`
- **Deploy (FACT, verified in `package.json` 2026-10-06):** `npm run deploy:azure` → `scripts/deploy-azure.sh` (Azure App Service API) · `npm run deploy:hosting` → `scripts/deploy-firebase.sh` (Firebase Hosting static SPA) · `npm run deploy:all` → `scripts/deploy-all.sh` (orchestrates both). Order is API first, then hosting. There is no bare top-level `deploy` script (only the three suffixed variants above). For a pre-deploy smoke probe see AGENTS.md §12.
- **Run a single test/demo file:** `npx tsx <file>.ts` (no unified framework; Playwright specs live in `e2e-verification/` — `npx playwright test`)

## Claude-specific behavior

- `.claude/rules/*.md` (13 files) auto-apply by `paths:` glob and compress `AGENTS.md` + `docs/engineering/domains/`. `.claude/skills|agents|commands` are symlinks into `.agents/` / user-global config — never author content under `.claude/` (AGENTS.md §16).
- Before editing any path, read its canonical domain doc; adapters are compressions, not sources.
- Follow AGENTS.md §8 for `FILE:` headers on edited/created **source** files (`.md`/config use slim headers), §10 for claim tagging (FACT/ASSUMPTION/VERIFIED), §11 for tiered interactive scoping and gates, §17 for governance of instruction-file edits.
- **Completion protocol (AGENTS.md §11):** after any code change, dispatch the repo-registered `docs-writer` Task subagent (`.claude/agents/docs-writer.md`) for the docs pass, then write a timestamped completion note to `.ai-memory/<date>T<time>+0200-<tool>-<slug>.md` (tool, branch, task, progress, changed files, verify tail; format in docs/engineering/AI-AGENT-GOVERNANCE.md §G). Never report complete before both.
- Do not run `git push`, force operations, or history rewrites without explicit user authorization (AGENTS.md §11 approval gates).
- **Documentation workflow:** read [AGENTS.md §19](AGENTS.md#19-documentation-and-agent-operating-contract) and [docs navigation](docs/README.md). Keep current-source verification separate from intended requirements; Proposed ADRs remain unapproved. Explicit documentation authorization permits scoped edits; otherwise follow the approval gates.

## Directory-Scoped Instructions

Follow the repository root `AGENTS.md`.

Before **changing** a file — create, edit, move or delete — read every
nested `AGENTS.md` from the repository root down to that directory, in
parent-to-child order. Reading, listing and searching are not gated.

The authoritative directory→file list is `AGENTS.md` §20.3. Nested files
are not guaranteed to auto-load in every host, so cite the one you used.

For `docs/**`, load `docs/AGENTS.md` first. Recheck on a directory,
branch, worktree or scope change, and before delegating to a subagent.

Tier 2 changes require the interview in
`docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md`; instruction-file
edits are never exempt from it.

## Operating rules

Read [AGENTS.md §18](AGENTS.md#18-agent-operating-contract-tool-neutral-behaviour-rules) for the ten canonical behavior rules and §19 for documentation routing and approval boundaries. Interactive interview protocol: [`docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md`](docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md). Security and Git gates: [`docs/engineering/SECURITY_AND_GIT_GATES.md`](docs/engineering/SECURITY_AND_GIT_GATES.md). This adapter introduces no independent policy. Preserve the host-specific conventions above; command availability does not grant authorization to execute deployments, seeds, cleanup or Git operations. Agent work modes (DISCOVER / PLAN / IMPLEMENT / RESUME): canonical definitions in [AGENTS.md §21](AGENTS.md#21-agent-work-modes-shared-definitions); task gating in [`docs/planning/AGENT_TASK_PROTOCOL.md`](docs/planning/AGENT_TASK_PROTOCOL.md), eligible work in [`docs/planning/15-NEXT-WORK-QUEUE.md`](docs/planning/15-NEXT-WORK-QUEUE.md). DISCOVER and PLAN never modify product code; IMPLEMENT works one READY task only; RESUME preserves uncommitted changes.

Practical Implementation: The PRD Approach
Ryan Carson's approach breaks down like this:

Start with a PRD (Product Requirements Document)

What are we building?
What's in scope?
What's explicitly out of scope?
Convert to user stories with acceptance criteria

Each story is a small, testable unit
Acceptance criteria define "done"
Structure for agent consumption

JSON or markdown format
Clear checkboxes for progress tracking
Links to relevant code locations
Run the loop

Agent picks the next uncompleted story
Implements it
Runs verification (tests)
Marks it complete
Moves to the next

https://claudefa.st/blog/guide/mechanics/ralph-wiggum-technique

# Dream: Memory Consolidation
 
You are performing a dream - a reflective pass over your memory files.
Synthesize what you've learned recently into durable, well-organized
memories so that future sessions can orient quickly.
 
Memory directory: `~/.claude/projects/<project>/memory/`
This directory already exists - write to it directly with the Write tool
(do not run mkdir or check for its existence).
 
Session transcripts: `~/.claude/projects/<project>/`
(large JSONL files - grep narrowly, don't read whole files)
 
## Phase 1 - Orient
 
- `ls` the memory directory to see what already exists
- Read `MEMORY.md` to understand the current index
- Skim existing topic files so you improve them rather than creating
  duplicates
- If `logs/` or `sessions/` subdirectories exist (assistant-mode layout),
  review recent entries there
 
## Phase 2 - Gather recent signal
 
Look for new information worth persisting. Sources in rough priority order:
 
1. **Daily logs** (`logs/YYYY/MM/YYYY-MM-DD.md`) if present - these are
   the append-only stream
2. **Existing memories that drifted** - facts that contradict something
   you see in the codebase now
3. **Transcript search** - if you need specific context (e.g., "what was
   the error message from yesterday's build failure?"), grep the JSONL
   transcripts for narrow terms:
   `grep -rn "<narrow term>" <project-transcripts>/ --include="*.jsonl"
| tail -50`
 
Don't exhaustively read transcripts. Look only for things you already
suspect matter.
 
## Phase 3 - Consolidate
 
For each thing worth remembering, write or update a memory file at the
top level of the memory directory. Use the memory file format and type
conventions from your system prompt's auto-memory section - it's the
source of truth for what to save, how to structure it, and what NOT
to save.
 
Focus on:
 
- Merging new signal into existing topic files rather than creating
  near-duplicates
- Converting relative dates ("yesterday", "last week") to absolute dates
  so they remain interpretable after time passes
- Deleting contradicted facts - if today's investigation disproves an old
  memory, fix it at the source
 
## Phase 4 - Prune and index
 
Update `MEMORY.md` so it stays under 200 lines. It's an **index**, not a
dump - link to memory files with one-line descriptions. Never write memory
content directly into it.
 
- Remove pointers to memories that are now stale, wrong, or superseded
- Demote verbose entries: keep the gist in the index, move the detail into
  the topic file
- Add pointers to newly important memories
- Resolve contradictions - if two files disagree, fix the wrong one
 
---
 
Return a brief summary of what you consolidated, updated, or pruned. If
nothing changed (memories are already tight), say so.


