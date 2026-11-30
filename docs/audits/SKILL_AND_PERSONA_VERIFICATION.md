<!--
FILE: docs/audits/SKILL_AND_PERSONA_VERIFICATION.md
PURPOSE: Phase 2 deliverable — verification that every skill and persona the repo
  names is real, readable, and resolvable before any invocation, recording which
  are versioned, which are machine-local, and which are unreachable from a clone.
LAST-VERIFIED: 2026-11-30
CHANGE NOTES:
  - 2026-11-30: Initial verification, OPENCODE instruction-audit mission Phase 2.
    Every claim carries the command that produced it. Companion to
    docs/audits/INSTRUCTION_ECOSYSTEM_INVENTORY.md (Phase 1), which is status
    not judgement; this file is the invocation-readiness half.
-->

# Skill & Persona Verification

Status: **complete for Phase 2**. Disk-verified 2026-11-30 on branch
`feat/symbology-loop-and-map-furniture`, HEAD `0e766ed3`.

The mission's Phase 2 rule is: *verify before invoking, resolve and read every
requested handle, never fabricate.* This file records the result of doing that
against every handle CapeWise actually names — and, separately, against every
persona handle this session was asked to consider.

## 1. The four-state separation

| State | Meaning |
|---|---|
| **Registered** | the host lists it, so an invocation is accepted |
| **Resolvable** | the body exists on this machine and a path reaches it |
| **Versioned** | `git ls-files` names it, so a clone reaches it |
| **Read** | a human/agent actually opened it this session |

A skill can be registered and resolvable while **not versioned** — it works on
this machine and is silent on every clone. That gap is the only defect class
this table exists to surface.

## 2. Repo-mandated assets — the load-bearing table

`AGENTS.md` names exactly five instruction assets. Reproduce:

```bash
grep -n -oE '`(docs-writer|quality-gates|gis-invariants-check|gis-invariants-reviewer|token-compliance-reviewer)`' AGENTS.md
```

| Named asset | Kind | Registered | Resolvable | Versioned | Read | Verdict |
|---|---|---|---|---|---|---|
| `docs-writer` | agent | yes | yes | **partial** | yes | body tracked at `docs/agent/agents/`; **`.claude/agents/` symlink untracked** → A11 |
| `quality-gates` | skill | yes | yes | **yes** (`0e766ed3`) | yes | clone-safe |
| `gis-invariants-check` | skill | yes | yes | **yes** (`0e766ed3`) | yes | clone-safe |
| `gis-invariants-reviewer` | agent | yes | yes | **yes** (`7adde4ea`) | yes | clone-safe |
| `token-compliance-reviewer` | agent | yes | yes | **yes** (`7adde4ea`) | yes | clone-safe |

Reproduce the tracked columns:

```bash
git ls-files docs/agent/agents/docs-writer.md              # canonical body
git ls-files .agents/skills/quality-gates/SKILL.md        # 0e766ed3
git ls-files .agents/skills/gis-invariants-check/SKILL.md # 0e766ed3
git ls-files .agents/custom-agents/                       # 2 (the reviewers)
git ls-files .claude/agents/                              # 2 — docs-writer.md is ??
```

**Four of five are clone-safe. The fifth is `docs-writer`, and its residual is
narrower than the inventory's Phase 1 wording suggested** — see §4.

## 3. Persona handles — verified empty

Phase 2 asked to resolve every requested `@persona` handle. In any tracked
CapeWise instruction surface there are **none to resolve**. Reproduce:

```bash
grep -rn '@' AGENTS.md CLAUDE.md GEMINI.md .claude/rules/ \
  .github/instructions/ .github/copilot-instructions.md | grep -oE '@[A-Za-z][A-Za-z0-9-]*'
# @google  @theme  @ts-  @vis     ← all four are package scopes, not personas
```

A wider sweep across **every tracked `.md`** for the 16 known handles
(`@courage|@batman|@lelouch|@shrek|@usopp|@homer|@ralph|@billy|@eddie|@luffy|@law|@eren|@dexter|@spongebob|@naruto|@bart`)
returns **zero files**.

Consequence: the 15 personas this session was asked to route through
(Homer, Ralph, Eddie, Lelouch, Eren, Luffy, Usopp, Billy, Law, Courage,
Dexter, Shrek, Spongebob, Batman, Naruto) live **only** in the machine-global
`~/.config/agent-personas/global-personas.md`, outside the repository. They are
not repo contract, not versioned, and **not part of this audit's scope**. A
persona is a communication lens applied by the operator, not a capability the
repo guarantees. No persona handle in this mission was fabricated.

## 4. A11 narrowed by repo state — the two-homes fact

Phase 1 recorded A11 as an open scoping decision. Disk evidence has since
**resolved most of it**:

```bash
F=.agents/custom-agents/docs-writer.md
G=docs/agent/agents/docs-writer.md
wc -c "$F" "$G"          # 3626  3626   — identical
cmp -s "$F" "$G"         # byte-identical
git ls-files "$G"        # tracked
git check-ignore -v "$F" # .gitignore:76 .agents/   — ignored
```

- The canonical, tracked body is `docs/agent/agents/docs-writer.md`. Its own
  `FILE:` header names itself canonical. The design doc's settled decision D12
  agrees: docs-writer stays versioned at `docs/agent/agents/`.
- `.agents/custom-agents/docs-writer.md` is a **byte-identical machine-local
  duplicate**, ignored by `.gitignore:76`, never tracked.
- **The defect:** `.claude/agents/docs-writer.md` currently points at the
  *untracked duplicate*, not the tracked canonical — so a clone's docs-writer
  chain terminates outside version control.

**Attempted close-out — NOT RUN, blocked by the sandbox.** Repointing the
symlink at the tracked body was attempted:

```bash
ln -sfn ../../docs/agent/agents/docs-writer.md .claude/agents/docs-writer.md
# ln: failed to create symbolic link: Read-only file system
```

`.claude/agents/` is read-only inside this session's sandbox. This is a
**capability gap, not a clean pass** — the residual A11 fix needs a shell
outside the sandbox. Committing the untargeted symlink as-is was rejected: it
would track a link to an untracked file, which is *worse* than absent (dangling
on clone). Recorded as blocked; not claimed as done.

## 5. A2c verified, with one correction to my own earlier reading

| Path | State |
|---|---|
| `/home/mr/Desktop/capewise/.claude/agents/weather-agent.md` | **ABSENT**, never tracked |
| `~/.claude/agents/weather-agent.md` (machine-global, different directory) | symlink → `../../.gemini/config/agents/weather-agent.md`, **RESOLVES** (3300 bytes) |

Mid-session I briefly read the machine-global hit as contradicting A2c. **That
was my error** — A2c names the *repo* path, and the repo path is genuinely
absent and never tracked. A2c stands; the machine-global entry resolves and is
registered in this session, so the *capability* works here while remaining
invisible to a clone. Metacognitive note kept deliberately: the correction is
recorded so the same directory confusion is not reused later.

## 6. Capability gaps that are not defects

Recorded so a later reader does not "fix" them:

- **`.claude/settings.json` is untracked by design** (`.gitignore:146-149`
  negation ladder covers rules/agents/skills, deliberately not settings).
  Machine-local hooks therefore never reach a clone. This is intended.
- **`.agents/` wholesale-exclusion is false.** `.gitignore:76` excludes
  `.agents/`, but gitignore governs only *untracked* paths — 241 skill bodies
  were force-added earlier and stay tracked. `git rm --cached` on them would
  destroy working files.
- **The untracked `weather-*` skills and 8 untracked agent bodies** are
  machine-local by design; no repo text mandates them, so their absence is not
  a mandate gap.

## 7. Phase 2 verdict

1. **All five repo-mandated assets are registered and resolvable.** Four are
   clone-safe; `docs-writer`'s residual is one untracked symlink, fixable in a
   single command *outside* this sandbox.
2. **No `@persona` handle exists in any tracked repo surface** — verified twice,
   by repo-surface scan and by repo-wide handle sweep. Nothing was fabricated
   and nothing needed resolving.
3. **A2c is confirmed correct**, and my one mis-read of it is recorded rather
   than quietly dropped.

No gate in this file was run against a wrapper that could false-green. The one
action attempted (`ln -sfn`) failed loudly and is reported as NOT RUN.