<!--
FILE: docs/agent-tooling/CAPABILITY-MATRIX.md
PURPOSE: Per-agent capability map — what each of the five local AI agents can actually do, which shared tools reach which harness, and where the blind spots are.
LAST-VERIFIED: 2026-11-28 (post-audit corrections applied)
CHANGE NOTES:
  - 2026-11-28: Created during the multi-agent tooling audit/install task. Capability claims marked VERIFIED were exercised by a live command; UNVERIFIED claims are configuration-only and flagged.
  - 2026-11-28: Corrected the Hermes skill breakdown (34 native + 3 shared → 31 native + 6 shared links) in the summary grid, the Hermes detail row and the blind-spots table.
-->

# Agent Capability Matrix

What each local agent can do, measured on **2026-11-28**.

**Legend**
- `VERIFIED` — exercised by a live command in this session; the command is named.
- `CONFIG` — present in configuration, not exercised live.
- `—` — no mechanism exists in that harness.

---

## 1. Summary grid

| Capability | Antigravity | Claude Code | Zed | Hermes | OpenCode |
|---|:---:|:---:|:---:|:---:|:---:|
| MCP servers | 27 | 1 + plugins | 1 | 1 | 64 |
| Agent Skills | 114 | 208 | — | 37 (31 native + 6 shared) | 173 |
| Plugin ecosystem | 52 | 67 installed (25 enabled) | — | — | 96 dirs / 3 registered |
| Slash commands | yes | 249 | palette | native | 230 |
| Subagents | yes | 66 | built-in Agent | — | built-in roster |
| Lifecycle hooks | 8 ARIS | 8 + ai-memory | — | dir empty | 2 plugins |
| Browser automation | yes | yes | built-in | bundled Chromium | yes |
| Git worktrees | yes | yes | — | yes | native tools |
| Persistent memory | yes | yes | — | yes | yes |
| Unslop skill | yes | yes | — | yes | yes |
| Agent Reach skill | yes | yes | — | yes | yes |
| Claude Code Setup skill | yes | yes | — | yes | yes |
| Agent Reach CLI | yes (shell) | yes (shell) | yes (shell) | yes (shell) | yes (shell) |

> The three priority tools were wired into **all four skill-capable harnesses** during this task via
> 6 symlinks into the canonical store. Zed is excluded because it has no Agent Skills surface.

---

## 2. How the three requested tools reach each harness

### 2.1 Unslop — audit/rewrite pass for AI-generated UI

Installed as a **Claude Code plugin** (`unslop@heydamir`, commit `620163eedb35`, status enabled) and as a
**skill** in the shared store `~/.gemini/config/skills/unslop/`.

| Harness | Mechanism | State |
|---|---|---|
| Claude Code | plugin `unslop@heydamir` **+** symlink `~/.claude/skills/unslop` | VERIFIED — `claude plugin list` → `Status: ✔ enabled`; symlink resolves on disk |
| OpenCode | `skills.paths` includes `~/.agents/skills` → `~/.gemini/config/skills` | VERIFIED — skill loaded in this session |
| Antigravity | `~/.gemini/config/skills/` is the canonical store | CONFIG — same path OpenCode resolved |
| Hermes | symlink `~/.hermes/skills/unslop` → canonical store | VERIFIED — `SKILL.md` read through the link |
| Zed | no Agent Skills surface | — no route |

Skill contents confirmed on disk: `SKILL.md`, `references/{signs,tokens,effects,visuals,rtl,refs}.md`,
`scripts/{snapshot,story,story-path}.mjs`. The story-video path needs Playwright + ffmpeg (both present).

**Usage:** prompt any agent with "audit this UI for slop" or "unslop this screen". In Claude Code the
plugin surfaces the skill; in OpenCode/Antigravity the shared skill is picked up directly.
It is a *rewrite* tool — this task used it in **audit-only** mode and changed no UI.

### 2.2 Agent Reach — read-only platform content access

Installed as a standalone CLI (`agent-reach` v1.6.1) plus a skill. The CLI is a shell-level binary, so
**all five harnesses can invoke it**; only the skill wrapper is harness-dependent.

| Harness | Skill route | CLI route |
|---|---|---|
| Claude Code | VERIFIED — symlink `~/.claude/skills/agent-reach` → canonical store | VERIFIED — `agent-reach version` → `{"ok":true,"version":"1.6.1"}` |
| OpenCode | VERIFIED — skill visible via `~/.agents/skills` | VERIFIED |
| Antigravity | VERIFIED — `~/.gemini/config/skills/agent-reach/SKILL.md` present | VERIFIED |
| Hermes | VERIFIED — symlink `~/.hermes/skills/agent-reach` → canonical store | VERIFIED (shell) |
| Zed | — no route | VERIFIED (shell) |

**Live channel verification** (`agent-reach check <channel>`, 2026-11-28) — every row returned
`passed: true, verified: true`:

| Channel | Level | Action | Backend | Result |
|---|---|---|---|---|
| github | default | search | `gh` | VERIFIED — 2 items, 2357 ms |
| youtube | default | search | `yt-dlp` | VERIFIED — 2 items, 12023 ms |
| bilibili | default | search | `bili-cli` | VERIFIED — 2 items, 5540 ms |
| v2ex | default | hot / node / read / user | `v2ex-api` | VERIFIED — 4/4 actions, 520–5200 ms |
| web | default | search | `exa` | VERIFIED — 2 items, 1581 ms |
| web | default | read | `jina` + `exa` | VERIFIED — both backends passed |

`agent-reach doctor` → `ok: true`, 14 channels known, **1 tool** resolved (`bili-cli` 0.6.2; `ffmpeg` is
system-provided), **zero problems** on the five default channels.

**Not added** (deliberate — see [`RECOMMENDATIONS.md`](RECOMMENDATIONS.md) §3): `twitter`, `facebook`,
`instagram` (experimental), and `xiaohongshu`, `xueqiu`, `boss`, `xiaoyuzhou`, `linkedin`, `reddit`
(optional). Agent Reach is **read-only by design** — it never posts, comments, likes, DMs or mutates an
account, and it never logs in on the user's behalf.

### 2.3 Claude Code Setup — automation recommender

Installed as the official Anthropic plugin `claude-code-setup@claude-plugins-official` v1.0.0.

| Harness | Mechanism | State |
|---|---|---|
| Claude Code | plugin skill `claude-automation-recommender` **+** symlink `~/.claude/skills/claude-automation-recommender` | VERIFIED — `claude plugin list` → `Status: ✔ enabled`; manifest + `skills/` present on disk |
| Antigravity | symlink via the canonical store `~/.gemini/config/skills/claude-automation-recommender/` | VERIFIED — discovered by the harness after the copy |
| OpenCode | same as Antigravity (`skills.paths` → `~/.agents/skills`) | VERIFIED — discovered by the harness after the copy |
| Hermes | symlink `~/.hermes/skills/claude-automation-recommender` → canonical store | VERIFIED — `SKILL.md` read through the link |
| Zed | no skill surface | — |

**Behaviour:** a *read-only* analysis skill. It scans a codebase and recommends the top 1–2 automations per
category (MCP servers, skills, hooks, subagents, slash commands). It does not modify files and does not
install anything on its own.

**Usage (Claude Code):** `recommend automations for this project` · `help me set up Claude Code` ·
`what hooks should I use?`

---

## 3. MCP coverage by harness (detail)

### Antigravity — `~/.gemini/config/mcp_config.json` (27)

`ai-memory`, `chrome-devtools-mcp`, `context7`, `craft-anything`, `exa`, `figma-dev-mode-mcp-server`,
`firecrawl`, `gdal-geoprocessing`, `gemini-decisions`, `github-mcp-server`, `google-cloud-apikeys`,
`google-cloud-firestore`, `kali-pentest-mcp`, `maps-code-assist-mcp`, `notebooklm`, `notebooks`, `notion`,
`notion-api`, `openstreetmap`, `placeroot-overture`, `postgis-capewise`, `qgis`, `rea`, `sec-audit`,
`sequential-thinking`, `sonatype-guide`, `supabase`.

### Claude Code — `~/.claude/settings.json` → `mcpServers` (1)

`kali-pentest-mcp`. All other MCP capability arrives **indirectly** through installed plugins
(`context7`, `playwright`, `chrome-devtools-mcp`, `github`, …). This is why the raw `settings.json` count
understates Claude Code's actual reach.

### OpenCode — `~/.config/opencode/opencode.json` (62) + `opencode.jsonc` (2)

The 62 entries cover the full catalogue listed in the harness prompt (GitHub, Linear, Notion, Figma,
Playwright, Chrome DevTools, Firecrawl, Cloudflare, Supabase, Postgres, Redis, Docker, QGIS, PostGIS,
SonarQube, REA, Craft Anything, Token Savior, …). `opencode.jsonc` adds `rea` and `craft-anything`.

### Zed — `~/.config/zed/settings.json` → `context_servers` (1)

`gemini-decisions` over HTTP `127.0.0.1:8766/mcp`. Zed's agent model is `gemini-4-argon` via `zed.dev`.
No agent extensions installed (`~/.local/share/zed/extensions/installed.json` empty).

### Hermes — `~/.hermes/config.yaml` → `mcp_servers` (1)

`craft-anything` (`/home/mr/.cargo/bin/craft-anything-cli mcp`).
Hermes ships its own bundled tools instead: Chromium 1248, `cua-driver` 0.52.0, ffmpeg 9.0.1, Node
26.12.1, npm 12.2.2, pnpm 12.15.0, Python 3.14.9, ripgrep 15.2.0, uv 0.13.5 — plus 31 native skill packs.

---

## 4. Blind spots (the gaps worth planning around)

| Gap | Impact | Evidence |
|---|---|---|
| **Zed is the weakest surface** | 1 context server, 0 extensions, no skills, no hooks. Treat Zed as a single-server MCP client with a built-in Agent panel. | `~/.config/zed/` = `settings.json`, `sapper-v2.md`, `themes/`; `extensions/installed.json` empty |
| **Hermes cannot see most of the shared skill store** | 6 of its 37 entries are linked to the canonical store (3 direct, 3 via `~/.agents/skills/`). The other 31 are Hermes-native packs — a bulk link is blocked on a name-collision audit. | `~/.hermes/skills/` vs `~/.gemini/config/skills/` |
| **Hermes hooks are empty** | `~/.hermes/hooks/` exists with no files — no lifecycle automation. | directory listing |
| **Claude Code has only 1 MCP in `settings.json`** | The rest arrive via plugins, so the raw count understates real reach. | `~/.claude/settings.json` → `mcpServers` |
| **OpenCode holds plaintext credentials** | See [`SECURITY.md`](SECURITY.md) §4 — highest-priority finding. | `~/.config/opencode/opencode.json` |
| **`rea-agents` version mismatch** | Config pins `6.7.0`; `6.10.1` is installed on disk. | `opencode.json` vs `~/.npm-global/lib/node_modules/rea-agents/` |
| **Claude Code's gateway has no routable target** | `127.0.0.1:20130` answers `503 ALL_TARGETS_SKIPPED` for named models and `unrecognized_model` for the configured aliases. Live model calls fail; skill/plugin resolution does not. | `claude -p` → 503; `curl` → `{"error":{"code":"ALL_TARGETS_SKIPPED"}}` |

---

## 5. Reproducing this matrix

```bash
# MCP counts
python3 -c "import json;print(len(json.load(open('/home/mr/.gemini/config/mcp_config.json'))['mcpServers']))"
python3 -c "import json;print(len(json.load(open('/home/mr/.claude/settings.json'))['mcpServers']))"
python3 -c "import json;print(len(json.load(open('/home/mr/.config/opencode/opencode.json'))['mcp']['servers']))"
python3 -c "import json;print(len(json.load(open('/home/mr/.config/zed/settings.json'))['context_servers']))"
grep -A3 'mcp_servers' ~/.hermes/config.yaml

# Skill counts
for d in ~/.claude/skills ~/.config/opencode/skills ~/.gemini/config/skills ~/.agents/skills ~/.hermes/skills; do echo "$d: $(ls $d | wc -l)"; done

# Live capability proof
agent-reach version
agent-reach doctor
agent-reach check --search
agent-reach check v2ex
agent-reach check web
claude plugin list
```

Related: [`INVENTORY.md`](INVENTORY.md) · [`INSTALLATION.md`](INSTALLATION.md) · [`SECURITY.md`](SECURITY.md) ·
[`UPDATE.md`](UPDATE.md) · [`UNINSTALL.md`](UNINSTALL.md) · [`RECOMMENDATIONS.md`](RECOMMENDATIONS.md) ·
[`UNSLOP-AUDIT.md`](UNSLOP-AUDIT.md)
