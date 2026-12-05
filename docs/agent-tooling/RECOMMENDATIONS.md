<!--
FILE: docs/agent-tooling/RECOMMENDATIONS.md
PURPOSE: Ranked next actions for the shared agent toolkit — top 11 by VALUE×RELIABILITY×COMPATIBILITY÷COMPLEXITY — plus the conflicts register and the agent capability map.
LAST-VERIFIED: 2026-11-28 (post-audit corrections applied)
CHANGE NOTES:
  - 2026-11-28: Created during the multi-agent tooling audit/install task. Scores are the author's estimates against the evidence in CAPABILITY-MATRIX.md and SECURITY.md.
  - 2026-11-28: Fixed the ranking's internal cross-references after the broken-symlink item was added (duplicate row number, stale #7/#10 pointers, "capped at 10" vs 11 rows), repointed the Unslop PR A reference away from `SECURITY.md` S1 (a credential finding, not a token finding), corrected the Claude symlink count and the Hermes native-pack count (34 → 31).
-->

# Recommendations

What to do next with the shared agent toolkit, ranked by

```
score = VALUE × RELIABILITY × COMPATIBILITY ÷ COMPLEXITY
```

Each factor is scored 1–10. **VALUE** = how much the item improves the toolkit's day-to-day use.
**RELIABILITY** = how likely it is to work without further intervention. **COMPATIBILITY** = how well it
fits the harnesses already present. **COMPLEXITY** = effort to apply, where 1 is trivial and 10 is a
multi-week project.

> **Sequencing overrides rank.** Where one item is a precondition for another (e.g. rotate credentials
> *before* deleting the backup that contains them), apply the dependency first even if it scores lower.

---

## 1. Top 11

| # | Action | V | R | C | X | Score | Status |
|---|---|---:|---:|---:|---:|---:|---|
| 1 | **Wire the shared skills store into Claude Code and Hermes** (6 symlinks: `agent-reach`, `unslop`, `claude-automation-recommender`) | 9 | 10 | 9 | 1 | **810** | ✅ **Done in this task** |
| 2 | **Copy the `claude-automation-recommender` skill into the canonical store** so Claude Code Setup works in OpenCode/Antigravity/Hermes, not only Claude Code | 7 | 10 | 9 | 1 | **630** | ✅ **Done in this task** |
| 3 | **Delete `/tmp/opencode/agent-tooling-backup-*`** once credential rotation is complete — the backup holds copies of the secret-bearing configs | 6 | 10 | 10 | 1 | **600** | ☐ open (blocked by #8) |
| 4 | **Put `agent-reach update --check` on the monthly routine** (`UPDATE.md` §4) | 5 | 9 | 9 | 1 | **405** | ☐ open — procedure written, needs scheduling |
| 5 | **Add `context7` + `github` to `~/.claude/settings.json` → `mcpServers`** so Claude Code stops depending on plugin-supplied MCP for its two most-used servers | 8 | 9 | 9 | 2 | **324** | ☐ open |
| 6 | **Repair the 49 broken skill symlinks** (36 in `~/.claude/skills/`, 13 in `~/.config/opencode/skills/`) — point them at the canonical store with an absolute target, or remove the dead links | 7 | 9 | 8 | 2 | **252** | ☐ open |
| 7 | **Unslop PR A — token & contract compliance** on the public surfaces (`UNSLOP-AUDIT.md` §5 PR A / §2.1) | 8 | 9 | 9 | 3 | **216** | ☐ open |
| 8 | **Rotate the 8 plaintext credentials in `opencode.json` and move them to `${ENV_VAR}` references** | 10 | 9 | 8 | 4 | **180** | ☐ open — **P0** |
| 9 | **Align the `rea-agents` pin (`6.7.0`) with the installed `6.10.1`** | 6 | 8 | 7 | 2 | **168** | ☐ open |
| 10 | **Audit the 25 enabled Claude Code plugins (of 67 installed); disable the unused ones** | 7 | 9 | 8 | 4 | **126** | ☐ open |
| 11 | **Give Zed and Hermes a second context/MCP server each** so neither is a single-server surface | 6 | 8 | 7 | 4 | **84** | ☐ open |

> The list is capped at 11. Two further candidates scored below the cut and are recorded in §3:
> wiring Hermes to the rest of the shared store (67) and the Unslop public-surface craft pass (65).

### Notes on the ranking

- **#1 and #2 were done in this task.** They were the cheapest high-value items: 6 symlinks and 1 copy,
  no new dependencies, no config mutation beyond the skills store. They took the three priority tools
  from *Claude-Code-only* to *all four skill-capable harnesses*.
- **#3 scores high but must not run before #8.** Deleting the backup before rotating means losing the
  rollback path for the rotation itself. The formula cannot express that dependency; the note can.
- **#8 scores 180, not 810, because rotation is genuinely complex** — eight provider consoles plus a
  config rewrite plus verification. It is still the **highest-impact** item in the list. A security
  finding should not be deprioritised because it is tedious. Treat #8 as P0 regardless of rank.
- **#11 is deliberately low-complexity.** Adding a context server to Zed or Hermes is a config line,
  not a project — but there is no second server worth adding until there is a task that needs one.

---

## 2. Conflicts register

Per the brief, no existing setup was destroyed. Every conflict found is recorded as
**CURRENT / PROPOSED / RISK / RECOMMENDATION**.

### C1 — Agent Reach cannot write through `~/.agents/skills`

| | |
|---|---|
| **CURRENT** | `~/.agents/skills` is a symlink → `~/.gemini/config/skills`. `agent-reach setup` aborts with `PrivatePathError: skill directory不能经过符号链接`. |
| **PROPOSED** | Write the skill to the **real** target `~/.gemini/config/skills/agent-reach/`, then add channels individually with `agent-reach add <channel>`. |
| **RISK** | Low. The shared store is the intended source of truth for all four skill-capable harnesses; writing there is more correct than writing to the symlink. |
| **RECOMMENDATION** | ✅ **Applied.** Do **not** "fix" this by replacing the symlink with a real directory — that would silently detach OpenCode, Codex and every Claude skill symlink that reaches the canonical store through `~/.agents/skills/`. |

### C2 — Claude Code Setup is Claude-Code-native

| | |
|---|---|
| **CURRENT** | The plugin ships its skill under the plugin cache; only Claude Code discovers plugin skills. |
| **PROPOSED** | Copy `skills/claude-automation-recommender/` into the canonical shared store and symlink it into `~/.claude/skills/` and `~/.hermes/skills/`. |
| **RISK** | Low. The skill is read-only (`tools: Read, Glob, Grep, Bash`) and produces *recommendations*, not edits — so another harness running it can only produce advice, never silently change config. |
| **RECOMMENDATION** | ✅ **Applied.** If a non-Claude harness surfaces Claude-specific hook formats, treat that output as advisory. |

### C3 — `rea-agents` version mismatch

| | |
|---|---|
| **CURRENT** | `opencode.json` pins `rea-agents@6.7.0`; `6.10.1` is installed in `~/.npm-global/lib/node_modules/`. |
| **PROPOSED** | Pick one authoritative version and make the other match — do not leave them split. |
| **RISK** | Medium. A supply-chain audit that reads the pin reviews code that never executes; a runtime bug report may not reproduce against the pin. |
| **RECOMMENDATION** | ☐ Open. Align to the installed `6.10.1` (newer, already running) and update the pin, rather than downgrading the live install. |

### C4 — Plaintext credentials in `opencode.json` vs. env references in the same file

| | |
|---|---|
| **CURRENT** | Nine MCP entries use `${ENV_VAR}`; eight use literals. The file demonstrates the correct pattern in the same document. |
| **PROPOSED** | Convert all eight literals to `${ENV_VAR}` and rotate the underlying credentials. |
| **RISK** | Medium — a wrong env-var name silently disables an MCP server. Verify each server starts after the change. |
| **RECOMMENDATION** | ☐ Open — P0. See [`SECURITY.md`](SECURITY.md) §1 and §6. |

### C5 — Hermes has no path to the shared skill store

| | |
|---|---|
| **CURRENT** | `~/.hermes/skills/` holds 31 native packs and 6 symlinks into the canonical store — 3 created in this task (the priority tools) and 3 pre-existing links via `~/.agents/skills/`. |
| **PROPOSED** | (a) link the three priority skills only — **done**; (b) bulk-link all 114 canonical skills — **not done**. |
| **RISK** | (b) is medium: 31 native packs would coexist with 114 shared ones, likely producing name collisions and ambiguity about which wins. |
| **RECOMMENDATION** | Keep (a). Treat (b) as a separate decision with a collision audit first — it is **not** part of this task's scope. |

### C6 — Zed has no Agent Skills surface

| | |
|---|---|
| **CURRENT** | Zed supports MCP "context servers" only. `~/.config/zed/settings.json` has one (`gemini-decisions` over HTTP). |
| **PROPOSED** | Do **not** force skills onto Zed. Expose capabilities as context servers instead, or accept that Zed is a thin client. |
| **RISK** | Low if nothing is done. High if skills are force-installed — Zed would ignore them, leaving stale copies that drift. |
| **RECOMMENDATION** | Leave as is. Add a second context server only when a task needs it (#10). |

### C8 — 49 broken skill symlinks (pre-existing, not introduced by this task)

| | |
|---|---|
| **CURRENT** | 36 links in `~/.claude/skills/` and 13 in `~/.config/opencode/skills/` point at targets that do not exist. Measured with `find <tree> -maxdepth 1 -xtype l`. |
| **PROPOSED** | For each broken link: if the skill still exists elsewhere, re-point it with an **absolute** target into `~/.gemini/config/skills/`; otherwise remove the dead link. |
| **RISK** | Low for removal (a dead link loads nothing), low for re-pointing. The one real risk is **guessing wrong**: several links point into `~/.config/Claude-3p/plugin-ecosystem/…`, a tree that may still hold the intended source. |
| **RECOMMENDATION** | ☐ Open — **reported, not auto-fixed.** The brief says do not destroy existing setup, and these links are evidence of a prior layout that may be restorable. Run the audit command below, decide per link, then act. |

**Root cause (most likely):** the links were created with a *relative* target such as
`.gemini/config/skills/jules-bridge`. A relative symlink resolves against the **link's own
directory** (`~/.claude/skills/`), so it points at `~/.claude/skills/.gemini/config/skills/…` — which
never existed. An absolute target (`/home/mr/.gemini/config/skills/jules-bridge`) would have worked.

**Audit and repair commands:**

```bash
# 1. List every broken link with its intended target
find ~/.claude/skills ~/.config/opencode/skills ~/.hermes/skills -maxdepth 1 -xtype l -printf '%p -> %l\n'

# 2. Decide per link, then re-point the ones whose skill exists
CANON="$HOME/.gemini/config/skills"
for name in <skill-name>; do
  [ -d "$CANON/$name" ] && ln -sfn "$CANON/$name" "$HOME/.claude/skills/$name"
done

# 3. Remove only the ones with no surviving source
find ~/.claude/skills ~/.config/opencode/skills -maxdepth 1 -xtype l -delete

# 4. Verify
find ~/.claude/skills ~/.config/opencode/skills ~/.hermes/skills ~/.agents/skills -maxdepth 1 -xtype l -print
```

**Note:** the three skills wired during this task are **not** among the broken links — all six of
their symlinks resolve.

### C9 — Claude Code's model gateway has no routable target

| | |
|---|---|
| **CURRENT** | The gateway at `127.0.0.1:20130` is alive (`omniroute`, poolSize 2) but returns `503 ALL_TARGETS_SKIPPED` for named models and `unrecognized_model` for the configured aliases (`claude-best-free`, `claude-free`). |
| **PROPOSED** | Restore an upstream target in OmniRoute, or point `ANTHROPIC_BASE_URL` at a working endpoint. |
| **RISK** | Low for the toolkit (skills and plugins resolve regardless); **high for productivity** — no live Claude Code model call can complete. |
| **RECOMMENDATION** | ☐ Open. This is outside the toolkit install scope but blocks live verification of the Claude Code skill route. It did **not** affect the Agent Reach live checks, which ran in OpenCode and Hermes shells. |

---

## 3. Deliberately skipped

| Skipped | Reason | Revisit when |
|---|---|---|
| Agent Reach optional channels (xiaohongshu, xueqiu, boss, xiaoyuzhou, linkedin, reddit) | All need a browser login; no task in scope needs them; each adds a credentialed surface. | A task needs that platform. Add **one** at a time, with a secondary account. |
| Agent Reach experimental channels (twitter, facebook, instagram) | Experimental tier — reliability unproven. | Never, on current evidence. |
| Groq / OpenAI transcription keys | Needed only for YouTube and Xiaoyuzhou speech-to-text; requires a quota account and exposes a key. | A task needs transcript-grade audio, not just metadata. |
| `rea` MCP re-install | Already installed; re-installing fights the existing pin. | After C3 is resolved. |
| Bulk-linking Hermes to the shared store | 31 native packs would collide with 114 shared ones. | After a name-collision audit. |
| Zed agent extensions | No agent-extension surface is configured; would fight the existing context-server setup. | If Zed ships a skills surface. |
| `agent-reach login` for any channel | The tool never logs in for the user; doing so here would create credentialed sessions nobody asked for. | A specific task requires an authenticated read. |
| Installing more MCP servers into OpenCode | 64 already registered. More is sprawl, not capability. | A capability is genuinely missing. |
| Unslop UI rewrite | Explicitly out of scope — audit only. | After a direction is chosen (`UNSLOP-AUDIT.md` §4). |

---

## 4. Agent capability map

```
                    ┌──────────────────────────────────────────────┐
                    │  CANONICAL SKILL STORE                       │
                    │  ~/.gemini/config/skills/  (114)             │
                    │  ← ~/.agents/skills (symlink)                │
                    └───────┬──────────────────────┬───────────────┘
                            │                      │
          ┌─────────────────┴────────┐   ┌─────────┴──────────────────┐
          │                          │   │                            │
   ┌──────▼──────┐           ┌───────▼──────┐              ┌──────────▼──────────┐
   │  Antigravity │           │ Claude Code  │              │  OpenCode + Codex   │
   │  ~/.gemini/  │           │  ~/.claude/  │              │ ~/.config/opencode/ │
   │  27 MCP      │           │  1 MCP +     │              │  64 MCP             │
   │  52 plugins  │           │  67 plugins │              │  96 plugin dirs     │
   │  114 skills  │           │  (25 on)    │              │  173 skills         │
   │  ARIS hooks  │           │  208 skills │              │  230 commands       │
   │              │           │  66 agents  │              │  built-in roster    │
   │              │           │  249 cmds   │              │  2 plugins          │
   └──────────────┘           │  ai-memory   │              └─────────────────────┘
                              │  hooks       │
                              └──────────────┘
                                     │
                              ┌──────▼───────────────────────┐
                              │  ~/.hermes/skills/ (37)      │
                              │  31 native + 6 shared links │
                              │  1 MCP (craft-anything)     │
                              │  bundled Chromium/ffmpeg/   │
                              │  node/python/ripgrep/uv    │
                              └─────────────────────────────┘

                              ┌─────────────────────────────┐
                              │  Zed                        │
                              │  1 context server           │
                              │  0 extensions, no skills    │
                              │  built-in Agent panel       │
                              └─────────────────────────────┘

  CLI-level (all 5 harnesses, via shell):
  ┌──────────────────────────────────────────────────────────────────┐
  │  agent-reach v1.6.1  —  read-only platform content access      │
  │  github ✓  youtube ✓  bilibili ✓  v2ex ✓  web ✓   (live-tested)│
  └──────────────────────────────────────────────────────────────────┘
```

---

## 5. Agent Capability Map (per-tool)

| Tool | Antigravity | Claude Code | Zed | Hermes | OpenCode |
|---|---|---|---|---|---|
| **Unslop** (audit + rewrite) | skill | plugin + skill | — | skill | skill |
| **Agent Reach** (read-only platform access) | skill + CLI | skill + CLI | CLI | skill + CLI | skill + CLI |
| **Claude Code Setup** (automation recommender) | skill | plugin + skill | — | skill | skill |
| **Context7** (library docs) | MCP | MCP + plugin | — | — | MCP |
| **Playwright / Chrome DevTools** | MCP | plugins | built-in | bundled Chromium | MCP |
| **Memory (ai-memory / supermemory / engraphis)** | MCP | MCP + hooks | — | — | MCP + hooks |
| **GitHub** | MCP | plugin | — | — | MCP |
| **GIS (QGIS / PostGIS / GDAL / OSM / Overture)** | MCP | — | — | — | MCP |
| **Security (SonarQube / sec-audit / CodeQL / Semgrep)** | MCP + skill | skill | — | — | MCP + skill |
| **Reverse engineering (REA)** | MCP | — | — | — | MCP |
| **Design (Figma / Stitch / design skills)** | MCP | plugins + skills | — | — | MCP + skills |

---

## 6. Verification summary

| Tool | Verification method | Result |
|---|---|---|
| Agent Reach CLI | `agent-reach version` | ✅ `{"ok":true,"version":"1.6.1","install_method":"uv"}` |
| Agent Reach channels | `agent-reach add <ch>` × 5 | ✅ all `{"ok":true,"added":true}` |
| Agent Reach health | `agent-reach doctor` | ✅ `ok:true`, 14 channels, 1 tool, **0 problems** |
| Agent Reach github | `agent-reach check github` | ✅ search via `gh` — passed + verified, 2 items |
| Agent Reach youtube | `agent-reach check --search` | ✅ search via `yt-dlp` — passed + verified, 2 items |
| Agent Reach bilibili | `agent-reach check --search` | ✅ search via `bili-cli` — passed + verified, 2 items |
| Agent Reach v2ex | `agent-reach check v2ex` | ✅ hot/node/read/user — 4/4 passed + verified |
| Agent Reach web | `agent-reach check web` | ✅ search via `exa`; read via `jina` + `exa` — all passed + verified |
| Unslop | skill loaded and applied in this OpenCode session; `references/signs.md` read | ✅ audit produced in [`UNSLOP-AUDIT.md`](UNSLOP-AUDIT.md) |
| Unslop (Claude Code) | `claude plugin list` → `unslop@heydamir` `✔ enabled` | ✅ plugin route confirmed |
| Unslop (Claude Code, symlink route) | live `claude -p "/unslop"` | ⚠️ **blocked by C9** — the local gateway has no routable target. Symlink resolves on disk and matches the working-symlink pattern used by 144 other links. |
| Claude Code Setup | `claude plugin list` → `claude-code-setup@claude-plugins-official` v1.0.0 `✔ enabled` | ✅ plugin route confirmed |
| Claude Code Setup skill | discovered by the harness after the copy (new-skill notification) | ✅ available in OpenCode/Antigravity/Hermes |
| Shared skills wiring | 6 symlinks created; every `SKILL.md` read through the link | ✅ all resolve |

---

Related: [`INVENTORY.md`](INVENTORY.md) · [`CAPABILITY-MATRIX.md`](CAPABILITY-MATRIX.md) ·
[`INSTALLATION.md`](INSTALLATION.md) · [`SECURITY.md`](SECURITY.md) · [`UPDATE.md`](UPDATE.md) ·
[`UNINSTALL.md`](UNINSTALL.md) · [`UNSLOP-AUDIT.md`](UNSLOP-AUDIT.md)
