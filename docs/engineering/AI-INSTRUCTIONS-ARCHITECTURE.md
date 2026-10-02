<!--
FILE: docs/engineering/AI-INSTRUCTIONS-ARCHITECTURE.md
PURPOSE: Canonical architecture of the repo's instruction system: which file owns which
  class of rule, how precedence resolves conflicts, and how adapters stay compress-only.
LAST-VERIFIED: 2026-10-02
CHANGE NOTES:
  - 2026-10-02: created in instruction-system refactor
-->

# AI Instructions Architecture

## 1. Purpose

Defines the layers of AI-agent instruction configuration in this repository, the
precedence order between them, the routing rules for authoring new instructions, and the
drift-control protocols. AGENTS.md §2 (Precedence & File Map) points here for the full
map; this file is the canonical deep reference. It decides nothing about product code —
only about where instructions live and how they may be copied.

## 2. Target tree

| Layer | Files | Role |
| :--- | :--- | :--- |
| Canonical policy | `AGENTS.md` (§1–§17) | Universal repo policy; single decision authority |
| Tool adapters | `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md` | Routing + tool-unique commands only; never new facts |
| Path-scoped adapters | `.claude/rules/*.md` (13 files, `paths:` frontmatter) and `.github/instructions/*.instructions.md` (`applyTo:`) | Compressed reminders loaded when the agent touches matching paths |
| Canonical deep docs | `docs/engineering/domains/*` (one file per domain), `docs/ai/gemini-integration.md` | Full rules, contracts, examples that AGENTS.md sections summarize |
| Checklists | `docs/engineering/ENGINEERING-CHECKLIST.md` | Single checklist home (AGENTS.md §9 points into it) |
| Governance | `docs/engineering/AI-AGENT-GOVERNANCE.md` | Agent behavior, proof discipline, instruction-file security |
| Archive | `docs/engineering/archive/<date>-<reason>/` | Snapshots of pre-refactor content; never a contract |

## 3. Precedence model

```
Precedence, highest first:
1. Direct, explicit user instruction in the current session.
2. AGENTS.md — universal repo policy. Decides every conflict below.
3. Canonical domain docs — docs/engineering/domains/*, docs/ai/gemini-integration.md,
   docs/engineering/ENGINEERING-CHECKLIST.md, docs/engineering/AI-AGENT-GOVERNANCE.md.
4. Path-scoped adapters (.claude/rules/*, .github/instructions/*) — COMPRESS rules 2–3;
   may NEVER extend them or introduce a new fact. An adapter line not traceable upstream
   is a defect: fix by moving the fact upstream, not by trusting the adapter.
5. Tool adapters (CLAUDE.md, GEMINI.md, copilot-instructions.md) — routing + tool-unique
   commands only.
The source code is the final arbiter of FACT-class claims.
```

## 4. Content routing decision tree

For any new rule or fact, ask in order:

1. **Universal repo policy?** (applies to every task, every tool) → `AGENTS.md`, into the
   locked section for its domain (§ numbering in AGENTS.md §2 file map). Keep it a
   summary; deep detail goes to the domain doc.
2. **Path-scoped?** (only matters when touching `src/agent-core/**`, map code, rules, etc.)
   → canonical text into the matching `docs/engineering/domains/*` file, plus ONE pointer
   line in each adapter surface (`.claude/rules/<domain>.md` and
   `.github/instructions/<domain>.instructions.md`). Both adapters get the pointer in the
   same change.
3. **A checklist?** (performance, security, review, deployment gates) →
   `docs/engineering/ENGINEERING-CHECKLIST.md` only. Never fork checklist items into
   adapters.
4. **Agent behavior / proof / governance?** (claim taxonomy, injection hygiene, editing
   instruction files) → `docs/engineering/AI-AGENT-GOVERNANCE.md`.
5. **Machine-local?** (personal MCP dirs, home paths, per-user editor prefs) → NOT
   tracked; user-global config only. See archive case: GEMINI.md old §8.
6. **Task-specific?** (one feature, one campaign) → skill or plan under
   `docs/superpowers/`, not permanent instructions.

## 5. Adapter authoring rules

- **Compress, never extend.** Every adapter line must trace to AGENTS.md or a canonical
  doc. If the upstream lacks the fact, the fix is upstream — not the adapter.
- **Budgets:** `.claude/rules/` files ≤ 20 rules each; `.github/instructions/` files
  ≤ 40 rules each. Over budget means the domain doc is bleeding into the adapter —
  replace detail with a pointer line.
- **Slim-header convention:** `.md`/`.json` governance and instruction files carry the
  slim HTML governance header (`FILE:` / `PURPOSE:` / `LAST-VERIFIED:` / `CHANGE NOTES:`)
  or YAML frontmatter (`paths:` / `applyTo:`). They NEVER carry the full AGENTS.md §8
  source-file `FILE:` skeleton (RESPONSIBILITIES/ARCHITECTURE ROLE/KEY ELEMENTS/…).
- **Tracking duty:** every tracked instruction file needs a `.gitignore` negation in the
  SAME change. The blanket `*.md` at `.gitignore:76` silently untracks new `.md` files;
  `docs/**/*.md` is already negated, but new paths outside it (e.g.
  `.github/instructions/*.instructions.md`) need their own `!` line. Verify with
  `git check-ignore -v <path>` (no match = visible to git).
- **No dated "verified" claims without a file:line** — a bare "(verified)" in an adapter
  is how stale facts survive (see AI-AGENT-GOVERNANCE.md §A cautionary case).

## 6. Mirror refresh protocol

1. Edit the canonical source first (AGENTS.md or `docs/engineering/domains/*`).
2. Update every adapter that mirrors it **in the same change** — adapters are derived,
   never deferred.
3. Drift checks before declaring done:
   - `grep -rn "checkout@" --include="*.md" .` — action versions may appear only in
     `.github/workflows/*`, never in instruction prose.
   - `grep -rn "POSTGRES_URL" AGENTS.md CLAUDE.md GEMINI.md .github/copilot-instructions.md .claude/rules/`
     — must return empty; the real env contract is `SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD`.
   - `grep -rn "origin/main" AGENTS.md .claude/rules/ .github/copilot-instructions.md` —
     trunk must be resolved via command, not hardcoded (see §H of ENGINEERING-CHECKLIST.md).
   - `git check-ignore -v` spot checks on each new/renamed instruction file.
4. If an adapter and upstream disagree, the adapter is wrong by definition. Fix it or
   delete the line.

## 7. Old-section → new-home map (2026-10-02 refactor)

| Old | New home |
| :--- | :--- |
| AGENTS old §1 Vision | AGENTS new §1 |
| AGENTS old §2 Spatial data | AGENTS new §3 + `domains/spatial` |
| AGENTS old §3 Roles | AGENTS new §6 + `domains/tenancy` |
| AGENTS old §4 Map state | AGENTS new §4 + `domains/tenancy` |
| AGENTS old §5 Valuation | AGENTS new §5 + `domains/municipal-valuation` |
| AGENTS old §6/§7 Code quality/debt | AGENTS new §9 + §11 (tech-debt items folded into disclosed-debt notes) |
| AGENTS old §8 Cloud services | AGENTS new §12 + `domains/cloud-and-deployment` |
| AGENTS old §9 Design system | AGENTS new §7 + `domains/design-tokens` |
| AGENTS old §10 Headers | AGENTS new §8 + `domains/documentation-headers` |
| AGENTS old §11 Freshness | AGENTS new §15 |
| AGENTS old §12 Agent core | AGENTS new §13 + `domains/agent-core` |
| AGENTS old §13 GEV expansion | AGENTS new §13 (decision pointers kept) |
| AGENTS old §14 Git protocol | AGENTS new §11 + `domains/git-and-ci` |
| AGENTS old §15 Agent config | AGENTS new §16 |
| GEMINI old §1–6 | `docs/ai/gemini-integration.md` |
| GEMINI old §7 (grilling + git) | AGENTS new §11 (single home) |
| GEMINI old §8 (machine MCP/skills dir) | ARCHIVED: `docs/engineering/archive/2026-10-02-instruction-refactor/GEMINI-v1-section8-mcp-skills.directory.md` — machine-local inventory, not a repo contract |
| copilot "Tools & skills" | ARCHIVED: `archive/2026-10-02-instruction-refactor/copilot-tools-skills-section.pre-refactor.md` |

## 8. Anti-bloat rules — what must NOT be added

- A duplicated invariant in an adapter when the canonical already states it.
- Any machine path (`~/.gemini/…`, home directories) in tracked governance.
- An action version number outside `.github/workflows/*`.
- A tool count in prose (the registry under `src/agent-core/tools/` is the count).
- A dated "verified" claim without a `file:line` or probe+date citation.
- Checklist-cult mandates ("cache everything", "add Redis", "token-bucket everywhere")
  that do not match this repo's threat/perf model — see the anti-cult notes in
  ENGINEERING-CHECKLIST.md.
- A second home for any rule: if you are about to copy a rule to another file, write a
  pointer instead.

## 9. Validation checklist (run before declaring an instruction change done)

- [ ] New/moved files are git-visible: `git check-ignore -v <path>` returns no match;
      `.gitignore` negation added in the same change if outside `docs/**`.
- [ ] Every `§N` reference resolves against AGENTS.md's locked §1–§17 numbering.
- [ ] Stale-fact greps (§6) return empty outside `docs/engineering/archive/`.
- [ ] No home-directory or machine-specific paths in any tracked governance file.
- [ ] Adapter budgets hold: `wc -l` / rule-count per `.claude/rules/*.md` and
      `.github/instructions/*.instructions.md`.
- [ ] `npm run security:scan` (gitleaks) clean — instruction edits must never smuggle
      secrets.
- [ ] `npx eslint --quiet "src/"` and `npx tsc --noEmit` unchanged vs baseline (no source
      was touched, so any new failure means scope leaked).
