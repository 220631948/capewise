<!--
FILE: docs/planning/AGENT_TASK_PROTOCOL.md
PURPOSE: Canonical task discovery, queue consumption, authorization gates, and session handoff protocol for autonomous coding agents operating on CapeWise.
LAST-VERIFIED: 2026-10-21 (optional recall pre-flight bullet added; no gate or authorization threshold changed)
CHANGE NOTES:
  - 2026-10-21: added the optional Agent Learning System pre-flight bullet. The recall check is advisory; §5 gates remain authoritative.
  - 2026-10-09: Created. Consolidates task-selection rules from AGENTS.md §19.6, §19.10, §20, and 15-NEXT-WORK-QUEUE.md §2 into one actionable reference. Does not introduce new policy — all rules traced to upstream owners.
-->

# CapeWise Agent Task Protocol

> **Canonical owners:** `AGENTS.md §19.6`, `§19.10`, `§20` (discovery), `docs/planning/15-NEXT-WORK-QUEUE.md §2` (queue).  
> This document compresses those rules into a single actionable reference. It introduces no new policy. Where this file and an owner disagree, the owner wins.

---

## 1. Entry Checklist (run before every session)

```bash
# 1. Verify session health
git status --short
git branch -vv

# 2. Resolve trunk dynamically — never hardcode
TRUNK=$(git rev-parse --abbrev-ref origin/HEAD)
echo "Trunk: $TRUNK"

# 3. Fetch remote state
git fetch --all --prune

# 4. Baseline quality check
npm run test:quality
```

If `test:quality` fails, **stop**. Fix the regression before touching new work.

---

## 2. Task Discovery — Ordered Steps

1. **Check for an active task** on the current branch. Read `.ai-memory/` for any in-progress session note matching today's date and branch. If one exists and the task is incomplete, resume it rather than starting a new one.

2. **Open `15-NEXT-WORK-QUEUE.md`** and read the `NOW READY` table. Pull only from `NOW READY`. Never start a `NEXT`, `RESEARCH FIRST`, `BLOCKED`, `LATER`, or `DEFERRED` item without explicit unblocking.

3. **Select the highest-priority eligible item.** Eligibility requires:
   - Status `NOW READY` in the queue.
   - A linked implementation plan in `docs/plans/`.
   - No unresolved hard blockers listed in `§D BLOCKED`.

4. **Read the governing specification** before reading the plan:
   - Feature spec: `docs/features/<domain>/FEAT-*.md` or the `docs/features/<id>.md` path listed in the queue row.
   - Approved ADRs: check `docs/decisions/` for any `ADR-` file covering the domain.

5. **Read the implementation plan** in `docs/plans/`. Confirm it exists and is not a stub.

6. **Compare plan with actual code.** Grep for key symbols and check the files listed in the plan's "Files affected" section. Note any divergence as `ASSUMPTION` or `PARTIAL`.

7. **Verify authorization.** The queue listing a task as `NOW READY` is not implementation authorization. Explicit authorization requires one of:
   - A direct user instruction in the current session naming the task or its ID.
   - An approved plan already accepted by the user with no open blocker rows.
   - A prior session note in `.ai-memory/` confirming authorization for this exact task, written in this session or a directly resumed one.

   If none of the above applies, **present the task summary and ask for authorization** before writing any application code.

---

## 3. Pre-Implementation Review (Tier 2 gate)

Before any non-trivial code change, state:

| Item | Content |
|---|---|
| **Task ID** | e.g. `PBI-001` |
| **Governing spec** | path to `FEAT-*` or ADR |
| **What changes** | bullet list of files + behaviour |
| **What stays unchanged** | explicit scope boundary |
| **Security / tenancy surface** | any auth, Firestore rules, custom claims touched |
| **Acceptance criteria** | from the spec or plan |
| **Quality gates to run** | `tsc`, `eslint`, `test:quality`, `security:gate`, `compliance:check` if applicable |

- **Optional recall pre-flight:** when the task touches auth/tenancy, spatial/valuation, or git/CI/script paths — or before claiming completion — run `npm run learn:check -- --paths "<changed files>"` and answer the served cards. The recall check is advisory; the §5 gates remain authoritative.

Obtain explicit user approval before crossing this boundary. A pre-approved, clearly scoped plan satisfies this gate without repeated questioning — do not re-ask settled decisions.

---

## 4. Execution Loop (TDD)

```
for each task in the plan:
  1. Write failing test
  2. Run test — confirm RED
  3. Write minimal implementation
  4. Run test — confirm GREEN
  5. Refactor if needed
  6. Commit with Conventional Commit title: type(scope): subject
  7. Record progress in .ai-memory/ note
```

**One task at a time.** Do not start a second plan item until the first passes its gates.

---

## 5. Quality Gates (mandatory before marking any task complete)

```bash
npx tsc --noEmit                              # Gate 1 — compilation
npx eslint "src/" --quiet                     # Gate 2 — lint
npm run test:quality                          # Gate 3 — quality regression
npm run security:gate                         # Gate 4 — secret scan (staged/worktree)
npm run docs:links                            # Gate 5 — link integrity (docs changes only)
```

`npm run compliance:check` is advisory, not a completion gate. Run it when the change touches privacy, tenancy, valuation, or provenance surface. Paste the tail but a `BLOCKED` row there is a human assessment outstanding, not a code failure.

All five mandatory gates must show `PASS` or a justified `NOT_APPLICABLE`. An unrun gate is not a pass.

---

## 6. Completion Protocol

After all gates pass:

1. **Dispatch `docs-writer` agent** (defined at `.claude/agents/docs-writer.md`) to synchronize:
   - `FILE:` header blocks in every edited source file.
   - Affected `docs/` contract docs, roadmaps, and status docs.
   - `AGENTS.md §15` freshness entry if a documented contract moved.

2. **Write session record** to `.ai-memory/<YYYY-MM-DD>T<HHMMSS>+0200-<tool>-<slug>.md`:
   - Tool used, branch, task ID stated by user.
   - Progress: phases/steps done vs. pending.
   - Changed files summary.
   - Verification tail: gate commands run + result, or "NOT RUN: reason".

3. **Only then** report the task complete.

4. **Update `15-NEXT-WORK-QUEUE.md`** if the completed task unblocks a `BLOCKED` item — move that item to `NOW READY` and record the unblocking in `14-SPECIFICATION-UPDATE-REGISTER.md`.

---

## 7. Session Handoff

When a session ends before a task completes:

1. Write the `.ai-memory/` note with `progress: IN_PROGRESS` and list exactly which plan steps remain.
2. Do **not** mark the task complete in the queue.
3. On next session resume: find the note, confirm branch state matches, rerun `npm run test:quality` before continuing.

When handing off to a different agent or tool:

1. Pass the branch name, task ID, `.ai-memory/` note path, and the plan path.
2. Require the receiving agent to load applicable `AGENTS.md` chain (§20) before touching any files.
3. Do not assume the receiving agent inherits context — state decisions explicitly.

---

## 8. Forbidden Operations (never autonomous)

- Commit directly to `master` or `main`.
- `git push`, `git push --force`, `git merge`, `git rebase` into shared branches.
- `npm run deploy:*` or `firebase deploy`.
- Resolve semantic merge conflicts without user authorization.
- Promote `LATER`/`DEFERRED` items to `NOW READY`.
- Mark a task complete without passing all required gates.
- Treat a queue listing as implementation authorization.
