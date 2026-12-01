<!--
FILE: docs/superpowers/specs/2026-11-30-instruction-governance-design.md
PURPOSE: Target architecture and implementation waves for the CapeWise agent-instruction
  governance overhaul. Design-doc gate artifact for the 2026-11-30 instruction audit.
CANONICAL-FOR: The approved shape of the root instruction trio, citation-drift gate,
  tracked-surface policy for .claude//.agents/, and Copilot adapter layout.
LAST-VERIFIED: 2026-11-30
CHANGE NOTES:
  - 2026-11-30: Initial design doc from the OPENCODE instruction-audit mission. All 16
    decisions below were settled by interview with the repository owner. Not yet approved;
    no implementation edits may proceed before approval.
  - 2026-11-30 (approval + Wave 1): owner approved the package; native execution on the
    current branch (worktree blocked by sandbox write-deny, D13 deviation recorded).
    Wave 1 shipped as commit 7adde4ea (2 reviewer bodies + 2 symlinks) and a second
    commit for A2b (2 mandated skills + 2 symlinks). Findings A1/A1b/A11 corrected and
    A2 corrected + A2b/A2c added; D12 amended to 2-of-10/2-of-9; Wave 1 steps rewritten;
    §4 target and §7 risk table updated. Verification tails in §7 and §8.
  - 2026-11-30 (design-doc fidelity): A2's original "2 tracked symlinks dangle on every
    clone" evidence was WRONG. `git ls-files` with a weather filter returns 0 symlinks;
    the two weather symlinks are on-disk-only and never versioned. See §2.6. Four of
    this doc's own "§10" cites (lines 20, 42, 88, 230) were themselves dangling —
    the defect this doc exists to remove, caught in its own artifact and repointed
    to §2.6.
  - 2026-11-30 (docs-pass, commit 7adde4ea): A1 finding and §1 mission text still described
    the pre-commit state (2 reviewer bodies "invisible to git"). Corrected to record the
    post-fix tracked status; the original audit evidence is preserved alongside.
-->

# Instruction Governance Design — 2026-11-30

Status: **AWAITING APPROVAL** (brainstorming hard gate). Nothing in Waves 1–6 has been
applied. The only pre-existing edits in the tree — the `AGENTS.md` 174-line rewrite,
`docs/engineering/agent-operating-contract.md`, and the pre-compaction archive — predate
this design and are left untouched by it.

## 1. Mission and scope

CapeWise's agent-instruction ecosystem has drifted: the root contract triplicates a
143-line block, 268 files cite section numbers that a compaction deleted, two tracked
symlinks dangle on every clone, and of the custom-agent bodies the completion protocol
depends on, `docs-writer` had no `.agents/` counterpart in git and the two mandated
reviewer bodies were invisible to git (both fixed 2026-11-30 — see A1b/A11/D12). The work is a behaviour-preserving
reorganisation plus one new automated gate. No product code, no server change, no
deploy, no `git push`.

## 2. Evidence base

Everything below is disk-verified. Claims that did not survive verification are listed in
§2.6 so they are not re-introduced.

### 2.1 Inventory (Phase 1)

| Surface | Count | State |
|---|---|---|
| `AGENTS.md` | 174 lines | rewritten 2026-11-30, staged |
| `CLAUDE.md` | 290 lines | 20–143 copied global block, 144–216 adapter, 217–290 unrelated block |
| `GEMINI.md` | 149 lines | 11–98 same copied block, 100–149 adapter |
| Nested `AGENTS.md` (tracked) | 10 | `src/{components,server,backend,agent-core,mcp,db}`, `docs`, `docs/planning`, `functions`, plus 2 in `.agents/skills/` |
| `.claude/rules/*.md` | 13 | tracked, 27–31 lines each, compressed adapters |
| `.github/instructions/*.instructions.md` | 7 | Copilot scoped adapters |
| `.agents/skills` | 241 files | tracked |
| `.agents/custom-agents` | 10 on disk, 2 tracked (post-Wave-1) | `gis-invariants-reviewer`, `token-compliance-reviewer` committed 7adde4ea; 8 remain machine-local |
| `.claude/skills` symlinks | 26 tracked / 28 on disk | 26 tracked → `../../.agents/skills/<name>`, all resolve on `git archive`; 2 on-disk-only (`weather-fetcher`, `weather-svg-creator`) → absolute `/home/mr/.gemini/config/skills/…`, targets MISSING. **Untracked, so they never reach a clone** (A2 mechanism corrected) |
| `.claude/agents` symlinks | 3 on disk, all tracked (post-Wave-1) | → `.agents/custom-agents`; the 2 reviewers now have tracked targets (A1 fixed), `docs-writer` remains tracked via its in-symlink path |

### 2.2 Citation drift (Phase 1)

268 files carry a dead `AGENTS.md §N` citation; 281 paths do when tracked files are
enumerated directly. Distribution: `§5`×74, `§3`×53, `§9`×52, `§6`×50, `§7`/`§10`×49,
`§12`×47, `§11`×41, `§2`×39, `§13`×32, `§8`×26, `§4`×18, `§18`×13, `§17`×11, `§15`/`§16`/
`§14`/`§1`×9–10, `§19`×7, `§21`×5, `§20`×3, `§34`×1.

The `§34` hit is the deliberate fixture in
`scripts/qa/verify-user-facing-governance-leaks.mjs:62`. It must be allowlisted, not
rewired.

### 2.3 Section-split hazard (Phase 1)

The pre-compaction 605-line file's `## 11. Git Workflow, Quality Gates & Interactive
Scoping` (cited 41×) now spans three headings — `## Git workflow` (AGENTS.md:99),
`## Quality gates` (106), `## Completion protocol` (125). `## 18. Agent Operating
Contract` (13×) moved wholesale to
`docs/engineering/agent-operating-contract.md`, and its `18.1`–`18.10` subsections became
named `###` rules. A single replacement string would mis-wire roughly a third of the 41.

### 2.4 Tracked-surface defects (Phase 4)

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| **A1** | CRITICAL (~~as of audit~~ — **fixed in commit 7adde4ea**) | Of the 3 agents the repo *mandates* (`docs-writer` via the completion protocol; both pre-merge reviewers), 2 were invisible to git: `gis-invariants-reviewer` and `token-compliance-reviewer`. A clone could not reproduce either mandatory review. Both are now tracked at `.agents/custom-agents/*.md` with their `.claude/agents/` symlinks | audit: `git ls-files .agents/custom-agents` → 0, `git check-ignore -v` → `.gitignore:76 .agents/` for both; post-fix: `git ls-files '.agents/custom-agents'` → 2 (`.gitignore:235–236`), `git ls-files .claude/agents` → 2 |
| **A1b** | CRITICAL | **A1 as originally written was wrong and is corrected.** `docs-writer` is NOT unversioned — it is tracked at `docs/agent/agents/docs-writer.md`, byte-identical to the working copy. "All 10 untracked" over-counted. 3 of 10 bodies have a second, tracked home | `git ls-files docs/agent` → 9 entries incl. `docs/agent/agents/{docs-writer,commercial-dossier-qa,mcp-scout-integrator}.md`; `diff -u` → docs-writer identical, other two differ only by a 10-line slim header |
| **A11** | HIGH | Two homes for the same 3 agent bodies. `docs/agent/agents/*.md` is tracked and its own `FILE:` headers declare it "canonical"; `.agents/custom-agents/*.md` is the machine-local copy the `.claude/agents` symlinks actually load. Tracking all 10 would create a permanent tracked duplicate of 3 | `docs/agent/agents/docs-writer.md:8` names itself canonical and documents the working copy; `git ls-files` on both paths |
| **A2** | CRITICAL | 2 on-disk symlinks point at absolute machine-local paths that do not exist. **Corrected 2026-11-30: they are NOT tracked** (verified: `git ls-files \| grep weather` → 0 symlinks), so they never reach a clone — the harm is local-machine only, not clone-wide | `.claude/skills/weather-fetcher` → `/home/mr/.gemini/config/skills/weather-fetcher` (MISSING, mtime Oct 12:18); same for `weather-svg-creator`. All 28 *tracked* symlinks verified resolving |
| **A2b** | CRITICAL | The 2 skills AGENTS.md *mandates by name* ("Agent skills" table) have **0 tracked files**, so a clone satisfies neither mandatory skill invocation. Same defect class as A1, different surface | `git ls-files .agents/skills/quality-gates` → 0 (body on disk, 5047 B); `git ls-files .agents/skills/gis-invariants-check` → 0 (body on disk, 7142 B); `.claude/skills/<name>` → `../../.agents/skills/<name>`, both untracked. 9 of 35 on-disk skills are untracked; only these 2 are repo-mandated |
| **A2c** | MEDIUM | `weather-agent` is registered in this session's agent list but its body is gone and it was never versioned, so it is unrecoverable from git | `.claude/agents/weather-agent.md` moved to Trash by the trash-cli `rm` interceptor during Wave 1; `.agents/custom-agents/weather-agent.md` MISSING; `git ls-files` → 0 |
| **A3** | HIGH | 268 files with dead `§N` citations | §2.2 |
| **A4** | HIGH | Root trio triplicates the same 143-line block (~1000 lines) | `CLAUDE.md:20–143` vs `GEMINI.md:11–98` |
| **A5** | HIGH | 74-line unrelated "Dream: Memory Consolidation" prompt inside the Claude adapter | `CLAUDE.md:217–290` |
| **A6** | MEDIUM | `copilot-instructions.md` duplicates 7 scoped files and has the highest citation density (14) | `.github/copilot-instructions.md` |
| **A7** | MEDIUM | `~/.gemini/config/rules/` mirror set diverges from canonical domains (60–140 lines vs 27–31); 7 of 13 have no mirror | machine-local, outside repo |
| **A7a** | HIGH | The Gemini `git-and-ci` mirror instructs `npm run test:security`, a **phantom script** absent from `package.json`, cites `.gitignore:46` (no such rule; the real rules are `.claude/*` :135 and `.agents/` :76), and asserts `.claude/rules/` is untracked — verified false, 13 tracked | `~/.gemini/config/rules/git-and-ci.md` vs `package.json` script list, `.gitignore:135,76`, `git ls-files .claude/rules` |
| **A7b** | HIGH | Same mirror names `gate` as "its required job" and claims `gate` requires the green steps. Verified false: `gate` (ci.yml:146) is `needs: [validate]` and echoes the result. The steps the mirror lists live in `validate` (ci.yml:67). It also asserts `checkout@v7`/`setup-node@v7`/`gitleaks-action@v3`; the real versions are `checkout@v4` (ci.yml:73), `setup-node@v4` Node 22 (ci.yml:83–85), `gitleaks-action@v2` (ci.yml:78) | `.github/workflows/ci.yml:67,146` + step commands :73–149 |
| **A8** | MEDIUM | `§11` fan-out makes a mechanical map unsafe | §2.3 |
| **A9** | LOW | Internal governance marker inside a tracked non-instruction file | `.gitignore:66` cites `AGENTS.md §15` |
| **A10** | LOW | `CLAUDE.md` lacks the prompt-injection hygiene rule that `GEMINI.md:125` carries | compare the two adapters |

### 2.5 Resolved contradiction (Phase 3)

`.claude/rules/git-and-ci.md` and `~/.gemini/config/rules/git-and-ci.md` disagree about
which CI job owns the gate. Checked against `.github/workflows/ci.yml`: job `validate`
(line 67) runs lint/typecheck/build/`test:quality`; job `gate` (line 146) is a `needs:
[validate]` confirmation that only echoes. **`.claude/rules` is correct**; the Gemini
mirror is wrong. Recorded, not silently patched — the fix lands in Wave 5.

### 2.6 Verified non-findings

Claims carried in from earlier notes that did **not** survive re-verification, and are
therefore *not* in scope:

- "Production-Ready Authentication System (Specification Certified) — ✅ COMPLETE" — grep
  for `Specification Certified|Production-Ready|✅ COMPLETE` across tracked markdown
  returns nothing. Absent on 2026-11-30.
- A duplicated superpowers "Workflow Engine" boilerplate block — no such headings remain
  in either adapter.
- Tracked instruction files claiming dead MCP servers are available — grep for
  `mcp__(ai-memory|sec-audit|jules-bridge|playwright|stitch|gdal-geoprocessing|...)`
  across tracked `.md`/`.json` returns nothing in the root trio. `GEMINI.md:120` already
  declares inbound MCP as per-machine host config. The seven servers that failed to
  connect this session (`ai-memory`, `filesystem`, `gdal-geoprocessing`, `rea`,
  `jules-bridge`, `playwright`, `stitch`) are a **session capability gap, not a tracked
  false-availability defect**.
- "Two tracked symlinks dangle on every `git clone`" — **WRONG, corrected 2026-11-30.**
  `git ls-files` with a weather filter returns **0** symlinks. All 28 *tracked* symlinks
  resolve against their own directory and none is absolute; the two weather skills
  (`weather-fetcher`, `weather-svg-creator`) are **on-disk-only**, their symlink targets
  point at absolute machine-local paths that do not exist, and — being untracked — they
  **never reach a clone**. A2's harm is therefore *this machine only*. Acting on the
  original claim would have `git rm --cached`d working tracked assets.
- "`.agents/` is excluded wholesale, so only these 2 bodies are tracked" — **WRONG,
  corrected 2026-11-30.** `.gitignore:76` excludes `.agents/`, but gitignore governs only
  *untracked* paths: `.agents/skills` already holds 241 tracked files (force-added
  earlier), and they stay tracked regardless. The tracked/untracked split is a
  force-add history, not an ignore-rule consequence. 241 + 2 = 243 tracked bodies now.
- This design doc's own "§10" cites (4 of them, formerly lines 20/42/88/230) were
  themselves dangling — **no §10 heading ever existed in this file.** Repointed to §2.6
  during Wave 1. The doc was committing the exact dead-citation defect it was written to
  remove; that is recorded here rather than quietly repaired so the citation-drift gate
  keeps the same test against itself.

## 3. Settled decisions

Each decision names the alternative that was rejected, so a future reviewer can see the
trade that was made.

| # | Decision | Rejected |
|---|---|---|
| D1 | Root trio → **full adapters, de-duped**: keep per-tool detail, delete the duplicated blocks | adapter-only trio; single file |
| D2 | Citation drift → **new script gate + fix now** | fix only; restore `§N` |
| D3 | Rewire → **scripted map, owner reviews the diff** | canonical-only; hand-authored |
| D4 | Weather symlinks → **restore bodies from archive, then inline-copy into `.agents/skills/`** | delete; re-author |
| D5 | AGENTS.md stays **pointers-only**; verify each target | restore detail inline; risk-line-per-area |
| D6 | `§11` → **whole-section fallback, then a manual sweep of the residue** | per-line keyword routing; defer |
| D7 | Gate scope → **markdown + TS/TSX comments, new script, CI + `npm run gates`** | markdown only; fold into `governance:gate` |
| D8 | Dream block → **delete** | extract to skill; move to `.ai-memory/` |
| D9 | Host-config split → **align both adapters to Gemini's documented stance**, qualified by D12 | keep tracking both |
| D10 | Gemini mirrors → **regenerate from canonical domains** (global-config side effect, flagged) | leave alone; delete |
| D11 | Copilot → **keep 7 scoped files, reduce root to a pointer** | collapse to one file; rewire only |
| D12 | Custom agents → **track the 2 mandated unversioned bodies (`gis-invariants-reviewer`, `token-compliance-reviewer`) plus their `.claude/agents` symlinks; `docs-writer` stays versioned at `docs/agent/agents/`** | track all 10 bodies via `git add -f` + real negations (**superseded 2026-11-30 — see A11: it would create a permanent tracked duplicate of 3 bodies that already have a tracked canonical home**); `git rm --cached` the 3 `docs/agent/` copies to consolidate on one home (rejected — deletes the home the bodies' own `FILE:` headers name, and needs owner authorization) |
| D13 | Branching → **separate branch off trunk, dirty tree left alone** | commit in place; partial staging |
| D14 | Report → **`docs/audits/` file + shareable page** | file only; file + local note |
| D15 | Report format → the mission's 10 numbered sections, evidence-cited |
| D16 | Approval → this design doc, before any edit |

**D9 and D12 interact.** D9 says stop versioning host config under `.claude/`; D12 says
put the canonical agent bodies under `.agents/`. Together they mean: `.claude/agents`
symlinks may be untracked *only because* `.agents/custom-agents` becomes tracked. Doing
D9 without D12 would delete the reviewers from the repo.

**D12 as amended (2026-11-30).** The tree already carries an unstaged `.gitignore` edit
adding `!.claude/agents/` and `!.claude/agents/*.md` (verified: `git status -uall
-- .claude/agents` now lists 3 `??` entries where it previously listed none). So
`.claude/agents/*.md` is addable *today* without touching `.gitignore`. That makes the
symlink-tracking half of D12 executable now; only the body-tracking half needs
`git add -f`. Scope is narrowed to the two mandated reviewers and their symlinks —
tracking all 10 bodies is deferred pending the A11 duplication decision.

**Open question carried forward, not silently resolved (mission: "report
contradictions"):** which of `docs/agent/agents/` and `.agents/custom-agents/` is the
single canonical home for the 3 shared bodies. Today `docs-writer` loads from
`.agents/custom-agents/` while its versioned copy lives in `docs/agent/agents/`. The
symlink repoint that would fix this (`.claude/agents/docs-writer.md` →
`../../docs/agent/agents/docs-writer.md`) is blocked: `.claude/agents` is in this
session's sandbox write-deny list, and the `rm`/`ln` needed are hook-intercepted. Needs
either owner authorization or an out-of-sandbox run.

## 4. Target architecture

```
AGENTS.md                      174 lines — the contract. Pointer table, no duplicated rules.
CLAUDE.md                      ~95 lines — Claude adapter: commands Claude runs, hooks,
                               tool quirks, pointer table. No global-config copy, no Dream block.
GEMINI.md                      ~95 lines — Gemini adapter: reading order, MCP boundary
                               (already correct at :120), prompt-injection hygiene.
docs/engineering/domains/     canonical detail (10 files, all present and verified).
docs/engineering/agent-operating-contract.md
                               the ten named behaviour rules (restores old §16–§19).
docs/engineering/AI-AGENT-GOVERNANCE.md
                               claim taxonomy, injection hygiene, scoping, completion.
.github/instructions/         7 scoped adapters with applyTo globs.
.github/copilot-instructions.md
                               short pointer + repo-wide norms only.
.agents/custom-agents/        2 tracked bodies (the two mandated reviewers, new);
                               3 further bodies have a tracked canonical home at
                               docs/agent/agents/ and are NOT duplicated here;
                               5 generic stubs stay machine-local.
.agents/skills/               241 tracked bodies + 2 SKILL.md bodies that AGENTS.md
                               mandates by name (243 files tracked in total).
                               "All .agents/ is untracked" is FALSE — .gitignore:76
                               only governs untracked paths; 241 existing bodies stay
                               tracked regardless. Weather skills stay ABSENT: no
                               repo text mandates them, and A2's clone-wide harm was
                               disproven (the two symlinks were never versioned).
.claude/skills/               26 tracked symlinks (all → ../../.agents/skills/<name>)
                               + the 2 mandated skill symlinks, all resolving on clone.
.claude/agents/               2 tracked symlinks (targets tracked in step 1);
                               docs-writer.md untracked until A11 is settled.
```

**Citation form**: `AGENTS.md → "Quality gates"`. Never `AGENTS.md §11`.

## 5. Implementation waves

Non-destructive, reversible, one concern each. No wave touches product code.

**Wave 1 — Tracked surface (A1, A2, D12, D4)**
1. `git add -f` the two mandated reviewer bodies only —
   `.agents/custom-agents/gis-invariants-reviewer.md`,
   `.agents/custom-agents/token-compliance-reviewer.md` — each with a slim `FILE:`
   header added first (docs/AGENTS.md requires one for every file created or edited).
   Do **not** add the other 8 bodies: 3 duplicate a tracked canonical home (A11), 5 are
   218–289-byte generic stubs with no CapeWise content and no `.claude/agents` symlink.
2. ~~Replace the two inert negations at `.gitignore:235–236`~~ — **already done in the
   unstaged tree**, and for `.claude/agents` rather than `.agents/custom-agents`. Verified
   effective: the negations land after `.claude/*` (:135) so the parent is not excluded.
   Left unstaged: `.gitignore` carries 30 insertions of unrelated in-progress work
   (`.worktrees/`, `.playwright-mcp/`) that is not this mission's to commit.
3. ~~Restore `weather-fetcher` and `weather-svg-creator`~~ — **cancelled by verification.
   A2's mechanism was wrong**: the two symlinks are on-disk-only and untracked
   (`git ls-files | grep weather` → 0 symlinks), so nothing reaches a clone and there is no
   tracked-surface defect here. The archive bodies exist (2097 B + 1993 B) but nothing
   mandates them and no `.claude/rules`/`AGENTS.md` text references them, so restoring is
   unrequested scope (YAGNI). Their dangling absolute targets stay a *local machine* defect
   only, recorded in §2.6 rather than fixed. If the owner wants them, that is a separate
   request with its own review.
4. ~~`git rm --cached` the two escaping symlinks~~ — **cancelled: there are none.** All 28
   *tracked* symlinks were verified to resolve against their own directory, and none is
   absolute. Acting on this would have `git rm --cached`d working tracked assets.
5. `git add .claude/agents/gis-invariants-reviewer.md
   .claude/agents/token-compliance-reviewer.md` — a tracked symlink resolves on clone
   only if its target is tracked; steps 1 and 5 are one unit. `.claude/agents/docs-writer.md`
   stays untracked because its tracked target lives at `docs/agent/agents/docs-writer.md`
   (A11 open question).
6. **A2b.** `git add -f .agents/skills/{quality-gates,gis-invariants-check}/SKILL.md`
   (0 tracked each; the 2 skills `AGENTS.md` "Agent skills" mandates by name). Then
   `git add .claude/skills/{quality-gates,gis-invariants-check}` as one unit with the
   bodies — a tracked symlink resolves on clone only if its target is tracked. Both bodies
   were read in full before staging (5047 B + 7142 B, SPDX `CapeWise` copyright, no
   secret-shaped strings, no machine-home paths, no emails). Bodies carry YAML frontmatter,
   not the slim `FILE:` header — that form is for `.md` docs and agent bodies, not skills.
   Deliberately NOT staged: the other 7 untracked skills (`agent-rules`, `kali-pentest`,
   `stitch`, `open-mcp-connector-builder`, `commercial-wedge-funnel-validator`,
   `r200-dossier-truth-auditor`, `verify-gates`) — no repo rule mandates any of them.
7. Verify: `git ls-files .agents/custom-agents | wc -l` → 2;
   `git ls-files .claude/agents | wc -l` → 2; `git ls-files
   .agents/skills/{quality-gates,gis-invariants-check} | wc -l` → 1 each; every tracked
   symlink resolves under a clean `git archive HEAD`; `git add -A` was NOT used at any step.

**Wave 2 — De-duplicate the trio (A4, A5, D1, D8)**
1. Delete `CLAUDE.md:217–290` (Dream block).
2. Delete `CLAUDE.md:20–143` and `GEMINI.md:11–98` (the copied global blocks).
3. Rewrite each adapter to ~95 lines in its own voice; delete the two preambles at
   `CLAUDE.md:1–19` and `GEMINI.md:4–10`.
4. No rule is deleted — it either stays in `AGENTS.md` or moves to its canonical domain doc.

**Wave 3 — Citation rewire (A3, A8, D3, D6)**
1. Script emits an old→new anchor table, `§11` routed by whole-section fallback.
2. `§18`/`§18.x` → the named rule in `agent-operating-contract.md`.
3. `§34` allowlisted, never touched.
4. Full diff to the owner for review before any commit.

**Wave 4 — The gate (A3, D2, D7)**
`scripts/qa/verify-agent-citations.mjs`: scans tracked `.md` and `.ts`/`.tsx` for
`(AGENTS|CLAUDE|GEMINI)\.md §[0-9]`, allowlists `verify-user-facing-governance-leaks.mjs`,
this audit report, and `docs/engineering/archive/**`. Registered in `package.json` and
added to `ci.yml` after `npm run build`. Proof discipline: the script must be shown to
fail on a seeded fixture before it is called green.

**Wave 5 — Adapter and mirror truth (A6, A7, A10, D5, D11)**
1. Reduce `copilot-instructions.md` to a pointer; leave the 7 scoped files structurally
   intact (rewire their citations in Wave 3).
2. Regenerate `~/.gemini/config/rules/` from `docs/engineering/domains/` — a global-config
   edit outside this repo, executed only with the owner present.
3. Add the prompt-injection hygiene rule to `CLAUDE.md` (A10).
4. Re-point the `.gitignore:66` marker to heading form (A9).
5. Verify all 10 detail-layer targets resolve — **already verified 2026-11-30**.

**Wave 6 — Validation and report**
`npx tsc --noEmit`; `npx eslint src/ --quiet`; `npm run test:quality`;
`npm run governance:gate -- --dir .`; `npm run compliance:check`; `npm run docs:links`;
`scripts/qa/verify-documented-scripts.mjs`; `node scripts/qa/verify-agent-citations.mjs`.
Then the Phase 8 report and the completion protocol.

## 6. Verification

A gate that did not run is NOT RUN, never green. Wrapper exit codes in this environment
can mask failures (`tsx --test` IPC EPERM exits 0), so I read actual output tails rather
than trusting `$?`.

## 7. Risks

| Risk | Mitigation |
|---|---|
| Wave 1 force-adds agent bodies that contain secrets | read both bodies in full before staging (done 2026-11-30: 2 files, ~4.6 kB + ~3.3 kB; no secrets, no machine-home paths, only prose path references); scope narrowed from 10 to 2 bodies so the remaining 8 are never force-added |
| Wave 1 tracks a symlink whose target is untracked → dangling on clone | steps 1 and 5 land in the same commit; `git ls-tree` verified after staging |
| Tracking 2 of 10 bodies reads as an incomplete fix | A1/A1b/A11 record that the CRITICAL is "mandated agents unversioned", and both mandated reviewers are now versioned; `docs-writer` was already versioned |
| Wave 2 deletes a rule that only lived in the copied block | heading-by-heading diff of the deleted block against `AGENTS.md` + domain docs before deletion |
| Wave 3 mis-maps `§11` | owner reviews the full diff; the ~13 ambiguous lines are reported rather than guessed |
| Wave 4 gate fails on the repo's own fixture | fixture allowlisted first; seeded negative test proves the gate bites |
| Wave 5 edits global `~/.gemini` config | owner present; changes are per-file and reversible |
| Dirty tree (54 `M` + 30 `??`) contaminated by this work | D13: separate branch from `origin/master`; only instruction paths touched |

## 8. Out of scope

Product code, `server.ts`, tests for app behaviour, deploys, `git push`, force operations,
history rewrites, and anything in `dist/`. The in-flight map-furniture compaction stays
on its own branch.

## 9. Approval gate

**Approved 2026-11-30** as one package — all six waves on a single branch off trunk, one
review pass. Wave 1 was *not* split ahead of the package, so the two CRITICAL findings
(A1, A2) stay open until the full branch lands. The citation gate (Wave 4) lands after the
rewire (Wave 3), so it never fails on the way in.

Approve this doc and I proceed Wave 1 → 6, reporting after each wave. Amend it and I
re-scope. Do not approve and nothing is built.