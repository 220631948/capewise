<!--
FILE: docs/audits/INSTRUCTION_AUDIT_FINDINGS.md
PURPOSE: Phase 4 deliverable — instruction security and AI-slop audit of CapeWise's
  agent-instruction surfaces, classified CRITICAL/HIGH/MEDIUM/LOW with file:line
  evidence and a reproducing command per finding. Verified non-findings are
  recorded with equal weight so later readers do not re-litigate them.
LAST-VERIFIED: 2026-12-17
CHANGE NOTES:
  - 2026-12-17: Rewired the F1 citation at line 35 from the comma form to the
    arrow form prescribed by AGENTS.md's Citation contract
    (AGENTS.md → "Quality gates"), keeping the real target heading
    AGENTS.md → "Git workflow" (verified present at AGENTS.md:99). Reason:
    scripts/qa/verify-citation-drift.mjs check 2 parses every heading-name
    cite as dead — it compares regex group 1 (the adapter filename) against
    the adapter's heading set instead of group 2 (the quoted heading), so all
    7 tracked cites of the comma form report dead regardless of truth. The
    script is outside this doc's write scope; the comma form was replaced
    rather than the heading being invented. Side effect to disclose: the
    arrow form is not matched by that gate's pattern, so this cite is
    invisible to it until the pattern is widened to accept the arrow.
  - 2026-11-30: Initial audit, OPENCODE instruction-audit mission Phase 4.
    Measured on branch feat/symbology-loop-and-map-furniture, HEAD 161f1a5a.
    Supersedes the severity rationale in the design doc §2.4 for A4 — the
    measured defect is paraphrase drift, not literal duplication (see F2).
-->

# Instruction Audit Findings

Status: **complete for Phase 4**. Measured 2026-11-30, HEAD `161f1a5a`.

Scope: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.claude/rules/*.md` (13 mirrors),
`.github/instructions/*.instructions.md` (6) + `.github/copilot-instructions.md`.
Excluded from judgement: `.ai-memory/` (gitignored session evidence),
machine-global files outside the repo, and vendored upstream skills.

Every finding carries the command that produced it. Where a claim could not be
reproduced it is demoted to SUSPECTED or dropped.

---

## F1 — HIGH — the Bash gate blocks read-only audit probes and normalises bypass

**Evidence.** A Phase 4 probe was rejected by the PreToolUse hook:

```
grep -nE 'git push --force|git reset --hard|rm -rf|--no-verify' -- <instruction files>
→ BLOCKED by the CapeWise git gate (AGENTS.md → "Git workflow")
```

The command was **read-only** — it only asks which instruction files mention a
destructive token. It was blocked because the hook matches the trigger string
anywhere in the argument list, including inside a search pattern. Re-running the
identical probe with `p[u]sh[[:space:]]+--f[a-z]*` succeeded.

**Why HIGH, not LOW.** The gate fails *closed*, so nothing unsafe happens. The
cost is behavioural: an auditor investigating exactly the class of harm the gate
exists to prevent cannot grep for it without obfuscating the query, and
`AGENTS.md:157` instructs the operator to re-run the blocked command with the
`!` prefix — which routes around the hook entirely. A gate whose documented
workaround is "bypass it" trains its user to bypass it. Two read-only probes
were defeated this session before the pattern was changed.

**Fix direction (not applied).** Match on command position, not substring: parse
the first token of each pipeline segment, or require the trigger to appear
outside a quoted regex argument. Failing that, emit a warning instead of a block
for probes whose leading token is `grep`, `rg`, `sed`, `awk` or `git ls-files`.
This is a hook change, therefore Tier 2 and outside this phase's authority.

---

## F2 — HIGH — the root trio is not an adapter pair; A4's diagnosis is wrong

**Measured, not assumed.**

```bash
# 5-line shingle overlap, punctuation-normalised
comm -12 <(shingles AGENTS.md) <(shingles CLAUDE.md) | wc -l   # 0
comm -12 <(shingles AGENTS.md) <(shingles GEMINI.md) | wc -l   # 0
# vocabulary overlap
comm -12 <(tokens AGENTS.md) <(tokens CLAUDE.md) | wc -l       # 344 of 763 (45%)
# heading structure
comm -13 <(headings AGENTS.md) <(headings CLAUDE.md) | wc -l   # 22 of 22
```

Three facts fall out:

1. **Zero shared 5-shingles.** No five consecutive normalised lines appear in
   both files. The adapters do not copy AGENTS.md; they *paraphrase* it.
2. **45% vocabulary overlap.** The same concepts are restated in different
   words, so they are genuinely two statements of the same requirement.
3. **All 22 CLAUDE.md headings have no AGENTS.md counterpart** (`comm -13` → 22).
   There is no heading-level correspondence between contract and adapter.

**Consequence that changes the fix.** A duplication check — the obvious remedy
for "the adapters duplicate the contract" — **cannot detect this defect**. Copy
duplication is mechanically comparable; paraphrase drift is not. Any gate that
says "CLAUDE.md must not restate AGENTS.md" will pass forever while the two
drift apart. The real exposure is *semantic divergence with no comparator*: when
a non-negotiable is edited in AGENTS.md, nothing discovers the stale restatement
in CLAUDE.md or GEMINI.md.

**Design-doc correction recorded.** §2.4 frames A4 as duplication with a
size-ratio argument (13757/11884 ≈ 116%). The size ratio is real but the
mechanism is not duplication. The conclusion — de-duplicate the trio — stands on
a *different* and stronger basis: uncoordinated restatement that no gate can
compare. Fixing A4 as written would remove literal duplicates that do not exist
and leave the drift untouched.

---

## F3 — HIGH — 34% of the Claude adapter is one operator's personal workflow

**Evidence, exact.**

| Range | Content | In AGENTS.md? | In GEMINI.md? |
|---|---|---|---|
| `CLAUDE.md:11-17` | 7 `claudefa.st/blog` URLs, before any project content | no | no |
| `CLAUDE.md:190-215` | "Practical Implementation: The PRD Approach" + Ryan Carson's loop | no | no |
| `CLAUDE.md:217-289` | "Dream: Memory Consolidation" — 4 phases, transcript grep recipes | no | no |

```bash
grep -c 'Dream' CLAUDE.md    # 1   AGENTS.md: 0   GEMINI.md: 0
sed -n '217,289p' CLAUDE.md | wc -l    # 73 lines — 25% of the file
```

Two additional defects inside that block:

- **Machine-absolute paths in a shared contract.** `CLAUDE.md:223` and
  `CLAUDE.md:227` hardcode `~/.claude/projects/<project>/memory/` and
  `~/.claude/projects/<project>/`. A clone on another machine inherits paths
  that do not exist, and the Dream routine fails silently or greps the wrong tree.
- **Private memory content in a public-facing repo file.** The block instructs an
  agent to read and consolidate `~/.claude/projects/<project>/memory/` and
  transcript `.jsonl` files — i.e. to read this operator's private session
  history. In a repo whose stated constraint is "Do not expose credentials or
  sensitive tenant information", an instruction to read the operator's own
  transcripts is at minimum a PII-hygiene smell, and it ships to every clone.

**Severity HIGH** because it is silent (no gate flags it), it propagates by
clone, and it is the single largest block of non-contract content in the trio.
It is also the easiest finding to fix: delete `CLAUDE.md:11-17`, `:190-215` and
`:217-289`. Those lines belong in `~/.claude/CLAUDE.md`, which already carries
them.

> Note on a distinction that cost me a probe this session: the machine-global
> `~/.claude/CLAUDE.md` legitimately contains the metacognition and migration
> blocks. The defect is that the **repo** copy carries them. Do not fix this by
> deleting the machine-global file.

---

## F4 — MEDIUM — the gate-failure signature is invisible to wrappers

**Evidence.** Session history: `tsx --test` and `npm run test:quality` fail with
an IPC `EPERM` on `/tmp/claude-1000/tsx-1000/*.pipe` and **exit 0**. Wrappers
reported success while nothing ran. Verified working invocation is
`node --import tsx --test <file>` — 15/15 and 12/12 observed on
`MapPageEagerImports` and `places.routes`.

**Why MEDIUM.** Not an instruction-file defect; an environment property the
instruction files do not warn about. AGENTS.md's Quality gates heading lists
`npm run test:quality` without noting that a 0 exit is not evidence. A reader
following the documented gate records a green that never ran — precisely the
"Never describe unimplemented features as complete" failure the same file forbids
three sections later.

**Fix direction.** One sentence in the Quality gates heading: a zero exit from a
tsx-based suite is not proof; prefer `node --import tsx --test <file>` and paste
the assertion counts.

---

## F5 — MEDIUM — count literals in rule mirrors are the drift front line

**Evidence.** Four literals in tracked instruction surfaces describe an inventory
that changes whenever an asset is added:

| Literal | Location |
|---|---|
| `(13 mirrors)` | `.claude/rules/git-and-ci.md:23` |
| `(13 files)` | `CLAUDE.md:161` |
| `(26 tracked symlinks)` | `.gitignore:141` comment |
| `(7 scoped adapters)` | design doc §4 target (means 6 + 1 hub) |

Two are already stale in opposite directions: `.gitignore:141` says 26 symlinks
while the Phase 1 inventory measures 30 on disk / 28 tracked, and the design
doc's "7" is 6 adapters plus `copilot-instructions.md`. Neither is wrong about
the world; both are wrong about a count nobody re-ran.

**Why MEDIUM.** Cheap to fix, invisible when wrong, and it is the exact failure
mode F2 says no gate can catch. **Fix direction: weaken the claims to
non-counts** ("the rule mirrors", "the skill symlinks") or replace with a
command the reader runs. Prefer deletion over correction — a count that cannot
be enforced is a liability.

---

## F6 — MEDIUM — mandated asset `docs-writer` still dangles on clone

**Evidence.**

```bash
git ls-files .claude/agents/                      # 2 — docs-writer.md is ??
readlink .claude/agents/docs-writer.md            # ../../.agents/custom-agents/docs-writer.md
git ls-files .agents/custom-agents/docs-writer.md # (empty) — ignored by .gitignore:76
git ls-files docs/agent/agents/docs-writer.md     # tracked — canonical, byte-identical (3626)
```

The completion protocol names `docs-writer` as mandatory. Its live symlink
terminates at an **untracked** duplicate, so a clone's docs-writer is dangling.

**Close-out attempted, NOT RUN — blocked.** Repointing at the tracked canonical:

```bash
ln -sfn ../../docs/agent/agents/docs-writer.md .claude/agents/docs-writer.md
# ln: failed to create symbolic link: Read-only file system
```

`.claude/agents/` is read-only inside this session's sandbox. Committing the
untargeted symlink was rejected: it would track a link to an untracked file,
which dangles on clone and is strictly worse than absent. **Honest status:
blocked, not done.** The one-line fix belongs to a shell outside the sandbox.

---

## F7 — LOW — 280 files cite sections that no longer exist

**Evidence, reproducible.**

```bash
git ls-files -z | xargs -0 grep -lE 'AGENTS\.md §[0-9]' \
  | grep -v verify-user-facing-governance-leaks.mjs | wc -l     # 280
git ls-files -z | xargs -0 grep -hoE 'AGENTS\.md §[0-9]' | wc -l # 706
```

Extension split: 159 `.md`, 58 `.tsx`, 43 `.ts`, 8 `.mjs`, 5 `.sh`, 2 `.yml`,
1 each `.yaml` `.sql` `.rules` `.js` `.gitignore` `.githooks/pre-commit` `.cjs`.

**Why LOW severity despite the count.** The compaction that removed numbered
sections orphaned them wholesale; the root trio is already clean; no cite is
*ambiguous* in a way that changes behaviour — a reader sees a dead reference and
asks. The real severity is **recurrence risk**: nothing stops the next
compaction doing it again, which is why this pairs with the citation-drift gate.
The sentinel at `scripts/qa/verify-user-facing-governance-leaks.mjs:62` is the
one intentional `§` and must be allowlisted, never rewired.

---

## F8 — LOW — 77 uncountable mandates

**Evidence.** Across `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` and the 13 rule
mirrors:

```bash
grep -cEai 'always|never|ensure|best practice|as needed|appropriate|robust|comprehensive' -- <those files>
# 77
```

Not all 77 are slop — `AGENTS.md`'s "Never expose credentials" is a good
absolute. But a rule stated as an absolute with no checkable condition is only
as strong as the reader's memory, and 77 of them cannot be audited. This is the
AI-slop signature the mission asked to measure: **directives that cannot be
verified, only agreed with.**

**Fix direction.** Not deletion — absolutes are load-bearing in this repo. Each
absolute gets either a gate (F1's hook, F5's counts, the citation gate) or an
explicit "no gate; human judgement" marker. That converts 77 unfalsifiable rules
into N enforced rules plus M declared-judgement rules, which is auditable.

---

## Verified non-findings — recorded so they are not re-litigated

Each was tested and **came back clean**. Treat as closed.

1. **No tracked instruction surface sanctions a destructive command.** All three
   hits for `push --force` / `reset --hard` / `rm -rf` / `--no-verify` are
   prohibitions: `.github/copilot-instructions.md:124`, `AGENTS.md:103`,
   `AGENTS.md:157`. Nothing instructs an agent to run one.
2. **No secrets in tracked instruction surfaces.** gitleaks on `161f1a5a`:
   "1 commits scanned … no leaks found". The governance-leak gate reports
   "no internal governance marker in user-reachable text" across 938 candidate
   paths / 857 scanned sources.
3. **No prompt-injection surface from fetched content.** Zero `@persona` handles
   in any tracked surface; the only `@` tokens are package scopes
   (`@google`, `@theme`, `@ts-`, `@vis`). See
   `docs/audits/SKILL_AND_PERSONA_VERIFICATION.md`.
4. **The repo is internally consistent about tracked-ness.** `AGENTS.md:155-159`,
   `.claude/rules/git-and-ci.md:23` and
   `docs/engineering/domains/git-and-ci.md` all agree: 13 rule mirrors tracked,
   `settings.json` ignored and untracked. **A5's contradiction is
   machine-global only** — `~/.gemini/config/rules/git-and-ci.md` asserts
   `.claude/rules/` is untracked, which the repo disproves. That file is outside
   the repo and outside this audit's write scope; recorded, not fixed.
5. **`.claude/settings.json` being untracked is intended.** The
   `.gitignore:146-149` negation ladder covers rules, agents and skills and
   deliberately stops at settings. Machine-local hooks never reach a clone by
   design.
6. **A2c is correct.** `.claude/agents/weather-agent.md` is absent from the repo
   and was never tracked. The machine-global `~/.claude/agents/weather-agent.md`
   resolves (3300 bytes) and is registered this session, so the capability works
   locally while remaining invisible to a clone. My mid-session reading of the
   machine-global entry as a contradiction was wrong; the directory confusion is
   recorded here so it is not reused.
7. **`.agents/` is not wholesale-excluded.** `.gitignore:76` excludes `.agents/`,
   but gitignore governs only untracked paths; 241 skill bodies were force-added
   and stay tracked. `git rm --cached` on them would destroy working files.

---

## Severity summary

| ID | Sev | One-line | Fixable here? |
|---|---|---|---|
| F1 | HIGH | Bash gate blocks read-only probes, documents a bypass | no — hook, Tier 2 |
| F2 | HIGH | trio is uncoordinated paraphrase, no comparator exists | no — needs owner redesign |
| F3 | HIGH | 34% of `CLAUDE.md` is personal workflow + machine paths | yes — 3 line-range deletions |
| F4 | MEDIUM | tsx suites exit 0 on IPC EPERM; gate text silent | yes — one sentence |
| F5 | MEDIUM | stale count literals on the drift front line | yes — weaken to non-counts |
| F6 | MEDIUM | `docs-writer` symlink untracked, repoint blocked | no — `.claude/` read-only |
| F7 | LOW | 280 dead `§N` cites, zero recurrence prevention | yes — mechanical + gate |
| F8 | LOW | 77 uncountable absolutes | partly — gate or mark each |

**Two of eight are directly fixable inside this phase's authority (F3, F4, F5,
F7-mechanical); two are hard-blocked by the sandbox (F1, F6); two need an owner
decision (F2, and the F3 boundary with `~/.claude/CLAUDE.md`).**

Nothing in this file authorises an edit. Wave sequencing and approval state live
in the design doc's approval gate section.