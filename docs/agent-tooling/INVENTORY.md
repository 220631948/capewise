<!--
FILE: docs/agent-tooling/INVENTORY.md
PURPOSE: Verified inventory of the local multi-agent AI tooling stack (Antigravity, Claude Code, Zed, Hermes, OpenCode) — what is installed, at which version, where it lives, and how it was installed.
LAST-VERIFIED: 2026-11-28 (post-audit corrections applied)
CHANGE NOTES:
  - 2026-11-28: Created during the multi-agent tooling audit/install task. All rows verified by direct inspection of the filesystem and CLI `--version` output on 2026-11-28.
  - 2026-11-28: Corrected the canonical-store count (113 → 114), the Hermes skill breakdown (34 native + 3 shared → 31 native + 6 shared links), and the OpenCode plugin-directory count; added the missing `UNSLOP-AUDIT.md` sibling link.
-->

# Agent Tooling Inventory

Verified state of the five local AI coding agents and their shared tooling, as observed on **2026-11-28**.
Every row below was read from disk or produced by a command in this repository or the user's home directory.

> **Scope note.** This document records *what exists on this machine*. It is not a catalogue of upstream features.
> Commands and paths are reproducible; see [`INSTALLATION.md`](INSTALLATION.md) for the install route and
> [`UPDATE.md`](UPDATE.md) / [`UNINSTALL.md`](UNINSTALL.md) for lifecycle.

---

## 1. Agent harnesses

| Agent | CLI | Version | Config root | Install method |
|---|---|---|---|---|
| Google Antigravity | `agy` | `1.5.18` | `~/.gemini/` (also `~/.antigravity/`, `~/.config/antigravity/`) | vendor install |
| Claude Code | `claude` | `2.1.332` | `~/.claude/` | vendor install |
| Zed | `zed` | `1.28.1` | `~/.config/zed/` | AppImage / `~/.local/share/zed/` |
| Hermes Agent | `hermes` | `0.23.4 (2026.9.24) stable` | `~/.hermes/`, `~/.config/Hermes/` | git → `~/.hermes/hermes-agent` |
| OpenCode | `opencode` | (running harness) | `~/.config/opencode/` | npm global + local plugins |

All five binaries resolve on `PATH`:
`/home/mr/.local/bin/{agy,claude,zed,hermes}` and the OpenCode harness itself.

---

## 2. Shared skills architecture

The shared source of truth for skills is **`~/.gemini/config/skills/`** (114 entries). The other agents read it
through symlinks, so a skill added once is visible everywhere:

| Path | Type | Notes |
|---|---|---|
| `~/.gemini/config/skills/` | real directory | **canonical store** — 114 skills |
| `~/.agents/skills/` | symlink → `~/.gemini/config/skills` | Codex / universal Agent Skills convention |
| `~/.claude/skills/` | 208 entries | mixed: symlinks into the canonical store plus Claude-only additions |
| `~/.config/opencode/skills/` | 173 entries | mixed: symlinks into the canonical store plus OpenCode-only additions |
| `~/.hermes/skills/` | 37 entries | 31 Hermes-native packs **plus 6 symlinks** into the canonical store (3 direct, 3 via `~/.agents/skills/`) |

OpenCode declares the search path explicitly in `~/.config/opencode/opencode.jsonc` → `skills.paths`:

```
~/.config/opencode/skills
~/.claude/skills
~/.agents/skills
~/AI/Skills
~/.config/opencode/egm/skills
```

**Consequence for installers:** a tool that writes a skill into `~/.agents/skills/` reaches OpenCode and Codex
automatically, and reaches Claude Code and Antigravity because those trees contain symlinks into the same store.

**During this task the store was wired explicitly** so the three priority tools reach every harness that
supports Agent Skills — 6 new symlinks, no copies of the canonical entries:

```
~/.claude/skills/agent-reach                  -> ~/.gemini/config/skills/agent-reach
~/.claude/skills/unslop                       -> ~/.gemini/config/skills/unslop
~/.claude/skills/claude-automation-recommender -> ~/.gemini/config/skills/claude-automation-recommender
~/.hermes/skills/agent-reach                  -> ~/.gemini/config/skills/agent-reach
~/.hermes/skills/unslop                       -> ~/.gemini/config/skills/unslop
~/.hermes/skills/claude-automation-recommender -> ~/.gemini/config/skills/claude-automation-recommender
```

`claude-automation-recommender` was copied (not symlinked) into the canonical store, because its source
of truth is the plugin cache at
`~/.claude/plugins/marketplaces/claude-plugins-official/plugins/claude-code-setup/skills/`.

---

## 3. MCP servers by agent

| Agent | Config file | Servers |
|---|---|---|
| Antigravity | `~/.gemini/config/mcp_config.json` | 27 |
| Claude Code | `~/.claude/settings.json` → `mcpServers` | 1 (`kali-pentest-mcp`) — the rest arrive via installed plugins |
| OpenCode | `~/.config/opencode/opencode.json` | 62, plus 2 more in `opencode.jsonc` (`rea`, `craft-anything`) |
| Zed | `~/.config/zed/settings.json` → `context_servers` | 1 (`gemini-decisions`, HTTP `127.0.0.1:8766`) |
| Hermes | `~/.hermes/config.yaml` → `mcp_servers` | 1 (`craft-anything`) |

Antigravity's 27: `ai-memory`, `chrome-devtools-mcp`, `context7`, `craft-anything`, `exa`,
`figma-dev-mode-mcp-server`, `firecrawl`, `gdal-geoprocessing`, `gemini-decisions`, `github-mcp-server`,
`google-cloud-apikeys`, `google-cloud-firestore`, `kali-pentest-mcp`, `maps-code-assist-mcp`, `notebooklm`,
`notebooks`, `notion`, `notion-api`, `openstreetmap`, `placeroot-overture`, `postgis-capewise`, `qgis`, `rea`,
`sec-audit`, `sequential-thinking`, `sonatype-guide`, `supabase`.

### 3.1 Capabilities already present (no install required)

| Capability | Provided by | State |
|---|---|---|
| Documentation lookup | `context7` MCP (all three) + `context7` skill + `context7` plugin | installed, enabled |
| Browser automation | `playwright` + `playwright-automation` + `chrome-devtools-mcp` MCP, `browse`/`browserbase` plugins | installed, enabled |
| Git / GitHub | `github-mcp-server` (Antigravity, OpenCode), `github` + `git-expert` plugins, `gh` CLI | installed |
| Reverse engineering | `rea-agents@6.10.1` → `rea` MCP + `reverse-engineer-anything` skill | installed (v6.10.1 on disk; `opencode.json` pins `6.7.0` — see [`SECURITY.md`](SECURITY.md) §4) |
| Memory | `ai-memory` MCP + 7 `ai-memory-*` skills + `supermemory` + `engraphis` | installed, enabled |
| Security scanning | `sonarqube`, `sec-audit`, `codeql`, `semgrep`, `gitleaks` (`npm run security:scan`), `security-pack` plugin | installed |
| Observability | `sentry`, `datadog`, `dynatrace` plugins; `observability-and-instrumentation` skill | installed |
| GIS | `qgis`, `postgis-capewise`, `gdal-geoprocessing`, `openstreetmap`, `placeroot-overture`, `stac-earth-observation` MCP + `gis-*` skills | installed |
| Git worktrees | `opencode.worktree_create/remove` tools, `using-git-worktrees` skill, `worktree` command in all harnesses | native |
| Code navigation | `graphify` skill + `graphify-out/`, `mcp-code-graph`, `serena` MCP, `scout` skill | installed |
| Superpowers | `superpowers@claude-plugins-official` v7.0.2 | installed, enabled |

---

## 4. Plugins, agents, commands

| Agent | Plugins | Agents / subagents | Commands |
|---|---|---|---|
| Antigravity | 52 in `~/.gemini/config/plugins/` | 49 in `~/.gemini/config/agents/` | 229 in `~/.gemini/config/commands/` |
| Claude Code | 108 dirs in `~/.claude/plugins/`; **67 installed** via marketplace (`claude plugin list`) — **25 enabled, 42 disabled** | 66 in `~/.claude/agents/` | 249 in `~/.claude/commands/` |
| OpenCode | 96 dirs in `~/.config/opencode/plugins/`, 3 registered (`sudo-gate.ts`, `guard-and-notify.ts`, `@dietrichgebert/ponytail`) | built-in subagent roster | 230 in `~/.config/opencode/commands/` |
| Hermes | n/a (skill packs instead) | 37 packs in `~/.hermes/skills/` (31 native + 6 shared links) | native `/`-style commands |
| Zed | 0 agent extensions installed | built-in Agent panel | native command palette |

### 4.1 Hooks

| Agent | Location | What is wired |
|---|---|---|
| Antigravity | `~/.gemini/config/hooks.json` (ARIS registry) | `pre_edit_validation`, `post_edit_formatting`, `type_checking`, `test_gates`, `security_gates`, `git_safety`, `graphify-guard`, `final_verification` |
| Claude Code | `~/.claude/hooks/` (8 scripts) + `~/.claude/settings.json` | `ai-memory` lifecycle hooks on SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / Stop |
| OpenCode | `~/.config/opencode/plugins/sudo-gate.ts`, `guard-and-notify.ts` | sudo gate + command notification |
| Hermes | `~/.hermes/hooks/` | directory present, currently empty |
| Zed | n/a | no agent hook surface |

### 4.2 Rule / instruction files

| Agent | Global instructions | Project instructions |
|---|---|---|
| Antigravity | `~/.gemini/AGENTS.md` (ARIS v6.1-Unified), `~/.gemini/GEMINI.md`, `~/.gemini/CLAUDE.md`, `~/.agents/AGENTS.md` (8-colour security suite) | repo `AGENTS.md` |
| Claude Code | `~/.claude/CLAUDE.md`, `~/.claude/AGENTS.md` | repo `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` |
| OpenCode | `~/.config/opencode/AGENTS.md` (549 lines) | repo `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` |
| Hermes | `~/.hermes/SOUL.md` | repo `AGENTS.md` |
| Zed | none by default | repo `AGENTS.md` |

The repo also ships eight scoped `AGENTS.md` files that govern `src/components/`, `src/server/`, `src/backend/`,
`src/agent-core/`, `src/mcp/`, `src/db/`, `docs/` and `functions/`.

---

## 5. Tooling installed or confirmed during this task

| Tool | Version | Source | Install location | Install method |
|---|---|---|---|---|
| Agent Reach | `1.6.1` | `github.com/Panniantong/Agent-Reach` (MIT) | `~/.local/share/uv/tools/agent-reach/` | `uv tool install <github release zip>` |
| Agent Reach skill | 1.6.1 (rendered from package) | same | `~/.gemini/config/skills/agent-reach/` | manual placement (see [`INSTALLATION.md`](INSTALLATION.md) §3) |
| Unslop | `620163eedb35` (plugin commit) | `github.com/heydamir/unslop` (CC BY 4.0) | `~/.claude/plugins/` (marketplace `heydamir`) | `claude plugin install unslop --marketplace heydamir/unslop` |
| Unslop skill | same | same | `~/.gemini/config/skills/unslop/`, `~/.agents/skills/unslop/` | copied into the shared skills store |
| Claude Code Setup | `1.0.0` | `github.com/anthropics/claude-plugins-official` | `~/.claude/plugins/` (marketplace `claude-plugins-official`) | `claude plugin install claude-code-setup` |
| Claude Code Setup skill | 1.0.0 | same | `~/.gemini/config/skills/claude-automation-recommender/` | copied into the shared skills store |
| REA | `6.10.1` | `github.com/morluto/rea` (MIT) | `~/.npm-global/lib/node_modules/rea-agents/` | npm global (pre-existing) |

---

## 6. Runtimes and package managers

| Tool | Version | Path |
|---|---|---|
| Node.js | `v24.22.2` | system |
| npm | `12.2.0` | system |
| Python | `3.14.8` | system |
| uv | `0.11.32` | system |
| pipx | `1.15.0` | system |
| git | `2.53.0` | system |
| ffmpeg | present (system) | resolved by Agent Reach for the `youtube` channel |

Repository constraint: **npm + `package-lock.json` only.** Never pnpm or yarn in this project (`AGENTS.md`).

---

## 7. Known gaps (measured, not assumed)

| Gap | Evidence |
|---|---|
| **49 broken skill symlinks** | 36 in `~/.claude/skills/`, 13 in `~/.config/opencode/skills/`. Each points at a canonical-store entry that no longer exists, so the skill silently fails to load. **Root cause:** most were created with a *relative* target (e.g. `.gemini/config/skills/jules-bridge`), which resolves relative to the link's own directory (`~/.claude/skills/`) and therefore never exists — instead of relative to `~` or an absolute path. See [`RECOMMENDATIONS.md`](RECOMMENDATIONS.md) §2 C8. |
| Zed has no Agent Skills surface | `~/.config/zed/` contains only `settings.json`, `sapper-v2.md`, `themes/`; no extensions installed |
| Zed MCP coverage is 1 server | `settings.json` → `context_servers` holds only `gemini-decisions` |
| Hermes sees only 6 of the 114 shared skills | `~/.hermes/skills/` holds 31 native packs + 6 shared links; the other 108 canonical skills are invisible to it |
| Hermes MCP coverage is 1 server | `~/.hermes/config.yaml` → `mcp_servers` holds only `craft-anything` |
| Hermes hooks directory is empty | `~/.hermes/hooks/` exists with no files |
| Claude Code `mcpServers` is nearly empty | 1 entry in `settings.json`; the other MCP servers come from plugins |
| `opencode.json` pins `rea-agents@6.7.0` but `6.10.1` is installed | config vs. on-disk mismatch, see [`SECURITY.md`](SECURITY.md) §4 |
| Claude Code's model gateway has no routable target | `~/.claude/settings.json` sets `model: claude-best-free`; the gateway at `127.0.0.1:20130` answers `[claude-code:unrecognized_model]` for the aliases and `503 ALL_TARGETS_SKIPPED` for named models. The gateway process is alive (`omniroute`, poolSize 2) but has no upstream target. This blocks **live model calls** in Claude Code, not skill discovery. | `claude -p` → `unrecognized_model` / `503` |

---

## 8. Evidence commands

Every claim above is reproducible:

```bash
agy --version; claude --version; zed --version; hermes --version
claude plugin list
ls ~/.claude/skills ~/.config/opencode/skills ~/.gemini/config/skills ~/.agents/skills ~/.hermes/skills
python3 -c "import json;print(len(json.load(open('/home/mr/.gemini/config/mcp_config.json'))['mcpServers']))"
python3 -c "import json;print(len(json.load(open('/home/mr/.config/opencode/opencode.json'))['mcp']['servers']))"
agent-reach version; agent-reach doctor
```

Related documents: [`CAPABILITY-MATRIX.md`](CAPABILITY-MATRIX.md) · [`INSTALLATION.md`](INSTALLATION.md) ·
[`SECURITY.md`](SECURITY.md) · [`UPDATE.md`](UPDATE.md) · [`UNINSTALL.md`](UNINSTALL.md) ·
[`RECOMMENDATIONS.md`](RECOMMENDATIONS.md) · [`UNSLOP-AUDIT.md`](UNSLOP-AUDIT.md)
