<!--
FILE: docs/engineering/AI-INSTRUCTIONS-ARCHITECTURE.md
PURPOSE: Canonical architecture of the repo's instruction system: which file owns which
  class of rule, how precedence resolves conflicts, and how adapters stay compress-only.
LAST-VERIFIED: 2026-10-28 (compatibility matrix added from first-hand + documented evidence)
CHANGE NOTES:
  - 2026-10-28: added §9 Compatibility Matrix (per-tool entry points, verified vs unverifiable loading
    behaviour, and the design consequences); §8 corrected from "locked §1–§18" to §1–§21 and gained a
    glob-liveness check. No precedence or routing rule changed.
  - 2026-10-02: updated to reflect 5-layer hierarchy, 14 domain baselines in ENGINEERING-CHECKLIST.md,
    prompt-injection defense, and the 10-point instruction audit protocol
-->

# AI Instructions Architecture

## 1. Purpose

Defines the layers of AI-agent instruction configuration in this repository, the
precedence order between them, the routing rules for authoring new instructions, and the
drift-control protocols. AGENTS.md §2 (Precedence & File Map) points here for the full
map; this file is the canonical deep reference. It decides nothing about product code —
only about where instructions live and how they may be copied.

## 2. Target Tree & 5-Layer Hierarchy

```text
                     [ LAYER 1: DIRECT USER INSTRUCTION ]
                                      ↓
                     [ LAYER 2: CANONICAL REPO POLICY ]
                                 AGENTS.md
                          (Universal 17-Section Contract)
                                      ↓
                     [ LAYER 3: CANONICAL DEEP DOCS ]
          docs/engineering/domains/* · docs/engineering/ENGINEERING-CHECKLIST.md
              docs/engineering/AI-AGENT-GOVERNANCE.md · docs/ai/gemini-integration.md
                                      ↓
                     [ LAYER 4: PATH-SCORED ADAPTERS ]
       .github/instructions/*.instructions.md  ·  .claude/rules/*.md
                  (Strictly compressed pointers, zero new facts)
                                      ↓
                     [ LAYER 5: TOOL ADAPTERS ]
               CLAUDE.md  ·  GEMINI.md  ·  .github/copilot-instructions.md
                      (Tool-unique routing and execution only)
```

| Layer                             | Files                                                                                   | Role                                                                                                        |
| :-------------------------------- | :-------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------- |
| **Layer 1: User Request**         | Active prompt                                                                           | Supreme authority for the current interactive session.                                                      |
| **Layer 2: Canonical policy**     | `AGENTS.md` (§1–§18)                                                                    | Universal repo policy; single decision authority across all tools. §18 holds the Agent Operating Contract.  |
| **Layer 3: Canonical deep docs**  | `docs/engineering/domains/*`, `docs/ai/gemini-integration.md`                           | Full rules, contracts, and domain specifications that AGENTS.md summarizes.                                 |
| **Layer 3: Checklists**           | `docs/engineering/ENGINEERING-CHECKLIST.md`                                             | Single checklist home containing all 14 domain baselines (Sections A–N).                                    |
| **Layer 3: Governance**           | `docs/engineering/AI-AGENT-GOVERNANCE.md`                                               | Agent proof discipline (5-point taxonomy), prompt-injection defense, 10-point audit, and Tier 0–2 contract. |
| **Layer 4: Path-scoped adapters** | `.claude/rules/*.md` (13 files) and `.github/instructions/*.instructions.md` (5 suites) | Compressed pointers loaded when an agent touches matching paths; zero new facts.                            |
| **Layer 5: Tool adapters**        | `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`                             | Routing and tool-unique execution commands only; never new facts.                                           |
| **Historical Archive**            | `docs/engineering/archive/<date>-<reason>/`                                             | Snapshots of pre-refactor content; preserved as inert data, never a contract.                               |

## 3. Precedence Model

Precedence, highest first:

1. **Direct, explicit user instruction** in the current session.
2. **`AGENTS.md`** — universal repo policy. Decides every cross-agent conflict.
3. **Canonical domain docs** — `docs/engineering/domains/*`, `docs/ai/gemini-integration.md`, `docs/engineering/ENGINEERING-CHECKLIST.md`, `docs/engineering/AI-AGENT-GOVERNANCE.md`.
4. **Path-scoped adapters** (`.claude/rules/*`, `.github/instructions/*`) — **COMPRESS** layers 2–3; may **NEVER** extend them or introduce an un-traceable rule. An adapter line not traceable upstream is an architectural defect.
5. **Tool adapters** (`CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`) — routing and tool-unique commands only.

_The source code is the final arbiter of FACT-class claims._

## 4. Content Routing Decision Tree

For any new rule, standard, or fact, route in this exact order:

1. **Universal repo policy?** (applies across the whole repository to every agent and developer) → `AGENTS.md`, into the designated section (§1–§18). Keep it high-altitude; detailed specifications go to the matching domain doc.
2. **Path-scoped standard?** (only relevant when touching `src/agent-core/**`, map code, server routes, etc.) → canonical text into the matching `docs/engineering/domains/*` file, plus concise pointer lines in `.claude/rules/<domain>.md` and `.github/instructions/<domain>.instructions.md`.
3. **An engineering baseline or checklist?** (performance, database, caching, security, review red flags, CI gates) → `docs/engineering/ENGINEERING-CHECKLIST.md` only. Never fork checklist items into adapters.
4. **Agent behavior, proof, or governance?** (claim taxonomy, prompt-injection defense, instruction-file security) → `docs/engineering/AI-AGENT-GOVERNANCE.md` and `AGENTS.md` §18.
5. **Machine-local?** (personal MCP server paths, local directories, individual preferences) → **NEVER** tracked in repository governance; keep in user-global config.
6. **Task-specific?** (one feature, temporary experiment) → skill or plan under `docs/superpowers/`, never permanent instruction files.

## 5. Adapter Authoring Rules

- **Compress, never extend:** Every adapter line must trace to `AGENTS.md` or a canonical deep doc. If the upstream lacks the fact, the fix is upstream — not in the adapter.
- **Budgets:** `.claude/rules/` files ≤ 20 rules each; `.github/instructions/` files ≤ 40 rules each. If an adapter exceeds its budget, replace descriptive prose with upstream citations.
- **Slim-header convention:** Governance `.md` and `.json` files carry the slim HTML governance header (`FILE:` / `PURPOSE:` / `LAST-VERIFIED:` / `CHANGE NOTES:`) or YAML frontmatter (`paths:` / `applyTo:`). They never carry the full source-code `FILE:` skeleton.
- **Tracking duty:** Every tracked instruction file needs a `.gitignore` negation in the same change. The blanket `*.md` at `.gitignore:76` silently ignores untracked `.md` files; verify visibility with `git check-ignore -v <path>`.
- **Zero unevidenced "verified" claims:** Never insert bare "(verified)" claims into adapters without a `file:line` or probe command citation.

## 6. Mirror Refresh Protocol

1. Edit the canonical source first (`AGENTS.md` or `docs/engineering/domains/*`).
2. Update every adapter that mirrors it **in the same change** — adapters are derived, never deferred.
3. Drift checks before declaring done:
   - `grep -rn "checkout@" --include="*.md" .` — action versions may appear only in `.github/workflows/*`, never in instruction prose.
   - `grep -rn "POSTGRES_URL" AGENTS.md CLAUDE.md GEMINI.md .github/copilot-instructions.md .claude/rules/` — must return empty; the real env contract is `SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD`.
   - `grep -rn "origin/main" AGENTS.md .claude/rules/ .github/copilot-instructions.md` — trunk must be resolved dynamically (`git rev-parse --abbrev-ref origin/HEAD`), not hardcoded.
   - `git check-ignore -v` spot checks on each new/renamed instruction file.
4. If an adapter and upstream disagree, the adapter is defective by definition. Fix it or delete the line.

## 7. Anti-Bloat Rules — What Must NOT Be Added

- Duplicated invariants in adapters when upstream already defines them.
- Any machine path (`~/.gemini/...`, `/home/...`) in tracked governance.
- Action version numbers in instruction prose.
- Hardcoded tool counts in prose (the registry under `src/agent-core/tools/` is authoritative).
- Dated "verified" claims without a `file:line` or probe+date citation.
- Checklist-cult mandates without matching the real threat and performance model.
- A second home for any rule: if about to duplicate, write a pointer.

## 8. Validation Checklist

- [ ] New/moved files are git-visible: `git check-ignore -v <path>` returns no match.
- [ ] Every `§N` reference resolves against AGENTS.md's current §1–§21 numbering.
- [ ] Stale-fact greps (§6) return empty outside `docs/engineering/archive/`.
- [ ] No home-directory or machine-specific paths in any tracked governance file.
- [ ] Adapter budgets hold: rule counts remain within limits.
- [ ] Every `paths:` (`.claude/rules/*.md`) and `applyTo:` (`.github/instructions/*.md`) glob matches at least one tracked file.
- [ ] `npm run security:scan` (gitleaks) reports zero secret leaks.
- [ ] `npx eslint --quiet "src/"` and `npx tsc --noEmit` pass with zero regressions.

## 9. Compatibility Matrix — What Each Tool Actually Loads

One authoritative source (root `AGENTS.md`) plus compress-only adapters. What differs between tools is **which files they read on their own**; nothing here changes precedence (§3).

| Tool | Entry point | Root rules auto-loaded | Nested `AGENTS.md` | Path-scoped rules | Evidence class |
|---|---|---|---|---|---|
| **OpenCode** | repo `AGENTS.md` (+ user-global `AGENTS.md`) | yes — injected into the system prompt | **no** — required explicit reads | `.claude/rules/**` **not** loaded | **verified first-hand**, 2026-10-28 |
| **Claude Code** | `CLAUDE.md` | yes (adapter) | only nested `CLAUDE.md`; none exist, so **no** | `.claude/rules/*.md` via `paths:` (13) | structure verified; loading per tool docs |
| **Codex CLI** | `AGENTS.md` hierarchy | yes | documented as walked parent→child | n/a | repository-documented only (§20.2) |
| **Gemini CLI / Antigravity** | `GEMINI.md` | yes (adapter) | unknown | none | **not verifiable** from inside a session |
| **GitHub Copilot** | `.github/copilot-instructions.md` + `.github/instructions/*.instructions.md` | yes | no — globs instead (`applyTo`, 6 files) | yes | structure verified |
| **Cursor** | — | not configured (no `.cursor/rules`) | n/a | n/a | verified absence |

**Consequences to design against:**

- A rule that exists **only** in a nested `AGENTS.md` reaches only the tools that walk the hierarchy — and OpenCode, verified here, does not. Every durable rule must exist upstream (root `AGENTS.md` or a canonical `docs/` file); nested files add locality and emphasis, never facts.
- A rule that exists **only** in `.claude/rules/**` reaches Claude Code alone. Those files are conditional emphasis over upstream rules, never the only copy.
- Adapting a new tool means adding a row here; a new adapter file or nested `AGENTS.md` is picked up by `scripts/qa/verify-documented-scripts.mjs` automatically, because it discovers tracked instruction surfaces with `git ls-files`. Only a **new class** of surface (a new directory convention) needs that discovery filter extended in the same change.
- No client can be verified from inside this repository. Treat the "documented", "unknown" and "not verifiable" cells as standing limits, not as gaps to be filled by assertion.
