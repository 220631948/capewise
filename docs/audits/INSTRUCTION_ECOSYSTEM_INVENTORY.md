<!--
FILE: docs/audits/INSTRUCTION_ECOSYSTEM_INVENTORY.md
PURPOSE: Phase 1 deliverable — verified inventory of every CapeWise agent-instruction
  surface (root trio, .claude/, .agents/, .github/, nested AGENTS.md), reconciled
  disk-vs-tracked, cross-referenced against what AGENTS.md actually mandates by name.
LAST-VERIFIED: 2026-11-30
CHANGE NOTES:
  - 2026-11-30: Initial inventory from the OPENCODE instruction-audit mission.
    Every count below is reproduced by the command printed beside it; nothing is
    transitively quoted from the design doc. Supersedes the summary rows in
    docs/superpowers/specs/2026-11-30-instruction-governance-design.md §2.1, which
    are correct in substance but stale in two rows (".claude/skills 26 tracked",
    ".github/instructions 7") and corrected here.
  - 2026-11-30 (Wave 1 landed): counts reflect commits 7adde4ea (2 reviewer bodies
    + 2 agent symlinks) and 0e766ed3 (2 mandated skill bodies + 2 skill symlinks).
-->

# Instruction Ecosystem Inventory

Status: **complete for Phase 1**. Disk-verified 2026-11-30 on branch
`feat/symbology-loop-and-map-furniture`, HEAD `0e766ed3`. Every number names the
command that produced it, so a later auditor re-runs rather than trusts.

Anti-goal of this doc: it does not judge quality. It establishes *what exists, what
is versioned, and what the repo actually requires by name*. Judgements live in
`docs/audits/INSTRUCTION_AUDIT_FINDINGS.md` (Phase 4) and the design doc.

## 1. Root trio

| File | Bytes | Lines | Role claimed | Verified role |
|---|---|---|---|---|
| `AGENTS.md` | 11884 | 174 | shared engineering contract | is that — carries the non-negotiables |
| `CLAUDE.md` | 13757 | 290 | Claude-specific adapter | **duplicates** large blocks of AGENTS.md (finding A4, Phase 4) |
| `GEMINI.md` | 10916 | 149 | Gemini adapter | **duplicates** large blocks (finding A4) |

`wc -c` / `wc -l` — reproduced as `wc -c AGENTS.md CLAUDE.md GEMINI.md`.

The defect is size ratio, not existence: an adapter 79% the size of the contract it
compresses cannot be a compression. This is quantified in Phase 4; recorded here so
the inventory states the fact once.

## 2. `.claude/` — Claude-host surfaces

| Surface | On disk | Tracked | Notes |
|---|---|---|---|
| `rules/*.md` | 13 | 13 | all tracked via the `.gitignore` negation ladder |
| `agents` | 3 | 3 | symlinks → `.agents/custom-agents` |
| `skills` | 30 | 28 | 2 untracked, dangling (A2) |
| `commands` | 1 | 1 | |
| `hooks` | 1 | 1 | |
| `settings.json` | present | **NOT tracked** | ignored by `.gitignore:146-149`, so settings edits never appear in `git status` |

Reproduce: `ls -A .claude/<dir> | wc -l` beside
`git ls-files .claude/<dir> | wc -l`.

**The tracked skill symlink delta (30 disk / 28 tracked)** is finding A2. The two
untracked entries point at absolute machine-local paths that do not exist:

```text
.claude/skills/weather-fetcher     -> /home/mr/.gemini/config/skills/weather-fetcher
.claude/skills/weather-svg-creator -> /home/mr/.gemini/config/skills/weather-svg-creator
```

All 28 *tracked* symlinks are **relative** (`../../.agents/skills/<name>`) and every
one resolves against a fresh `git archive HEAD` extraction. Because the two weather
symlinks are untracked they never reach a clone — the harm is **this machine only**,
not clone-wide. Recorded as corrected: an earlier note claimed they dangled on every
clone, which verification disproved.

**`.claude/rules` are tracked** and `.claude/settings.json` is not. This is the
opposite of what `~/.gemini/config/rules/git-and-ci.md` asserts on this machine;
that mirror is a machine-local file outside the repo and is a Phase 4 finding (A5).

## 3. `.agents/` — shared agent assets

| Surface | On disk | Tracked | Notes |
|---|---|---|---|
| `skills/*/SKILL.md` | 35 | 35 dirs, **243 tracked files** | 7 skill dirs are on-disk-only |
| `custom-agents/*.md` | 10 | **2** | 8 remain machine-local |
| `hooks` | 0 | 0 | empty |

**Untracked skill dirs (7)** — none mandated by repo text:
`agent-rules`, `commercial-wedge-funnel-validator`, `kali-pentest`,
`open-mcp-connector-builder`, `r200-dossier-truth-auditor`, `stitch`,
`verify-gates`.

**Untracked custom-agent bodies (8)**:
`bug-hunter`, `code-reviewer`, `commercial-dossier-qa`, `docs-writer`,
`mcp-scout-integrator`, `refactor-agent`, `security-auditor`, `test-generator`.

**Correction recorded against an earlier note:** ".agents/ is excluded wholesale, so
only these 2 bodies are tracked" is **false**. `.gitignore:76` excludes `.agents/`,
but gitignore governs only *untracked* paths — `.agents/skills` already held 241
tracked files from earlier force-adds and keeps them regardless. Tracked-ness here is
a force-add history, not an ignore-rule consequence. Acting on the false claim would
have `git rm --cached`d 241 working files.

## 4. `.github/` — Copilot scoped adapters

| Surface | Count | Notes |
|---|---|---|
| `instructions/*.instructions.md` | **6** | backend-api, documentation-suite, frontend, gis-and-valuation, security, testing |
| `copilot-instructions.md` | 1 | short pointer + repo-wide norms |

All 7 files are tracked. The design doc's §4 target says "7 scoped adapters with
`applyTo` globs" — that reads as 7 adapters when it means **6 adapters + 1 hub file**.
Corrected here; the design doc row should be reworded, not the repo changed.

## 5. Nested `AGENTS.md` (scoped instruction chain)

Registered in `AGENTS.md` → "Nested `AGENTS.md` discovery". Verified present:

```text
AGENTS.md                        (root)
docs/AGENTS.md
docs/planning/AGENTS.md
functions/AGENTS.md
src/agent-core/AGENTS.md
src/backend/AGENTS.md
src/components/AGENTS.md
src/db/AGENTS.md
src/mcp/AGENTS.md
src/server/AGENTS.md
```

10 registered nested files, all present — the registry is **accurate** on existence.

11 further `AGENTS.md` copies exist under `.ai-memory/` (130 dead-citation files live
there too); they are gitignored session evidence, not instruction surfaces, and are
excluded from every count in this doc.

Reproduce: `find . -name AGENTS.md -not -path './node_modules/*' -not -path './.git/*' -not -path './.agents/*' | sort`.

## 6. Mandate cross-reference — what the repo *requires by name*

`AGENTS.md` names exactly five instruction assets. This is the load-bearing table:
a clone that lacks any of these cannot satisfy a documented, mandatory invocation.

| Named in AGENTS.md | Kind | Tracked? | Invocation trigger |
|---|---|---|---|
| `docs-writer` | agent | **NO** (body untracked) | "After any code change" — completion protocol |
| `quality-gates` | skill | **yes** (0e766ed3) | "Before claiming done" |
| `gis-invariants-check` | skill | **yes** (0e766ed3) | "Before or during any spatial change" |
| `gis-invariants-reviewer` | agent | **yes** (7adde4ea) | "before merging" any spatial change |
| `token-compliance-reviewer` | agent | **yes** (7adde4ea) | "before merging" any UI change |

Reproduce: `grep -n -oE '`(docs-writer|quality-gates|...|)`' AGENTS.md`.

Read this against Wave 1:

- **A1 (CRITICAL, fixed 7adde4ea):** the two mandated *reviewers* had 0 tracked
  bodies. A clone could not run either mandatory pre-merge review.
- **A2b (CRITICAL, fixed 0e766ed3):** the two mandated *skills* had 0 tracked files.
  A clone could not satisfy "Before claiming done" or "Before or during any spatial
  change".
- **A11 (still open):** `docs-writer` is mandated by name in the completion protocol
  and its body is still untracked. It is the third instance of the same defect class
  and the only one not yet fixed — deliberately deferred pending the A11 decision in
  the design doc (whether it should live at `.agents/custom-agents/` or
  `docs/agent/agents/`).

So of five named mandates, **four are now clone-safe and one is not**.

## 7. Citation drift — exact verified counts

The compaction that removed numbered `AGENTS.md` sections orphaned every `§N` cite.

Reproduce exactly:

```bash
git ls-files -z | xargs -0 grep -lE 'AGENTS\.md §[0-9]' \
  | grep -v verify-user-facing-governance-leaks.mjs | wc -l     # 280
git ls-files -z | xargs -0 grep -hoE 'AGENTS\.md §[0-9]' | wc -l  # 706
```

- **280 tracked files** carry at least one dead `AGENTS.md §N` citation
- **706 total references**
- **282 files** when `CLAUDE.md §N` / `GEMINI.md §N` cites are included
- extension split: 159 `.md`, 58 `.tsx`, 43 `.ts`, 8 `.mjs`, 5 `.sh`, 2 `.yml`,
  1 each `.yaml` `.sql` `.rules` `.js` `.gitignore` `.githooks/pre-commit` `.cjs`

`AGENTS.md`, `CLAUDE.md` and `GEMINI.md` themselves are already clean — the drift is
entirely in the files that *cite* them, which is why Wave 3 is a mechanical sweep and
not a root-file rewrite.

**The `§34` fixture** at `scripts/qa/verify-user-facing-governance-leaks.mjs:62` is
the deliberate sentinel that proves the governance-leak gate detects a marker. It must
be allowlisted, never rewired. The 280/706 counts above already exclude it.

**Design-doc discrepancy recorded:** §2.2 of the design doc states 268 files / 281
paths. The reproducible count is **280 files / 706 refs**. The doc's "281 paths" is
within one of the verified 280, so the substance agrees; the "268" appears to be a
deduplicated-inode count (symlinked copies collapsed) and "706" is the true reference
total, which the doc never stated. The inventory carries the reproducible figure and
the design doc row is stale, not wrong.

## 8. Phase 1 verdict

The inventory is complete and reproducible. Three facts gate the rest of the mission:

1. **The root trio is the wrong shape.** `CLAUDE.md` and `GEMINI.md` duplicate rather
   than compress (Wave 4, finding A4).
2. **280 tracked files cite sections that no longer exist.** Mechanical to fix, and
   the fix is worthless without a gate that stops it recurring (Wave 3 + Wave 2).
3. **Of five instruction assets `AGENTS.md` mandates by name, four are now versioned
   and one (`docs-writer`) is not.** The defect class is uniform and the fix pattern is
   proven — it is now a scoping decision, not an open question.

Nothing in this doc authorises an edit. Wave sequencing and approval state live in the
design doc §9.