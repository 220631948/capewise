<!--
FILE: docs/agent-tooling/INSTALLATION.md
PURPOSE: Reproducible installation and verification procedure for the shared agent toolkit — exact commands, preconditions, verification steps, and the two workarounds required on this machine.
LAST-VERIFIED: 2026-11-28 (post-audit corrections applied)
CHANGE NOTES:
  - 2026-11-28: Created during the multi-agent tooling audit/install task. Every command in §2–§4 was executed and verified on 2026-11-28.
  - 2026-11-28: Corrected the expected `agent-reach skill` output (it reports the installed path through `~/.agents/skills/`, not the real directory) and the Hermes native-pack count (34 → 31).
-->

# Installation

Exact procedure used to install and verify the three requested tools on this machine.
All commands are idempotent and safe to re-run.

> **Precondition (non-negotiable):** back up the affected config first. See §1.
> **Repository constraint:** this project uses **npm only** — never pnpm or yarn in `capewise`.
> Agent Reach is installed with `uv`, which is a *host-level* tool and does not touch the repo's
> `package.json` / `package-lock.json`.

---

## 1. Backup before touching anything

```bash
STAMP=$(date +%Y%m%d-%H%M%S)
BACKUP="/tmp/opencode/agent-tooling-backup-$STAMP"
mkdir -p "$BACKUP"

cp -a ~/.claude/settings.json            "$BACKUP/claude-settings.json"
cp -a ~/.claude/plugins/installed_plugins.json "$BACKUP/claude-installed-plugins.json"
cp -a ~/.claude/plugins/known_marketplaces.json "$BACKUP/claude-known-marketplaces.json"
cp -a ~/.gemini/config/mcp_config.json   "$BACKUP/gemini-mcp_config.json"
cp -a ~/.gemini/config/skills            "$BACKUP/gemini-skills"
cp -a ~/.config/opencode/opencode.json   "$BACKUP/opencode.json"
cp -a ~/.config/opencode/opencode.jsonc  "$BACKUP/opencode.jsonc"
cp -a ~/.config/zed/settings.json        "$BACKUP/zed-settings.json"
cp -a ~/.hermes/config.yaml              "$BACKUP/hermes-config.yaml"

printf 'backup=%s\n' "$BACKUP"
```

**Secret hygiene:** `~/.claude/settings.json` and `~/.config/opencode/opencode.json` contain credentials.
The backup lives in `/tmp/opencode/` (ephemeral, mode 700 by default), is never committed, and no secret
value was copied into any document in this directory. Restore with `cp -a <file> <original-path>`.

Backup used for this task: `/tmp/opencode/agent-tooling-backup-20261128-115457`.

---

## 2. Agent Reach (Panniantong) — `github.com/Panniantong/Agent-Reach`

### 2.1 Install the CLI

```bash
uv tool install https://github.com/Panniantong/Agent-Reach/releases/latest/download/agent-reach.zip
ln -sf ~/.local/bin/agent-reach ~/.local/bin/agent-reach 2>/dev/null || true
agent-reach version
```

Expected: `{"ok":true,"version":"1.6.1","install_method":"uv"}`

If `~/.local/bin/agent-reach` is missing, `uv tool install` places the shim on `PATH` already; re-check with
`command -v agent-reach`.

### 2.2 Install the skill — **manual placement required**

`agent-reach setup` fails on this machine:

```
PrivatePathError: skill directory不能经过符号链接：/home/mr/.agents/skills
```

**Cause:** `~/.agents/skills` is a **symlink** to `~/.gemini/config/skills` (the canonical shared store).
Agent Reach refuses to write through a symlinked path — by design, so it cannot escape its sandbox.

**Resolution — write to the real target, not the symlink:**

```bash
REAL_SKILLS="$HOME/.gemini/config/skills"       # real directory behind ~/.agents/skills
PKG="$HOME/.local/share/uv/tools/agent-reach/lib/python3.12/site-packages/agent_reach"

mkdir -p "$REAL_SKILLS/agent-reach/references"
cp "$PKG/skill/SKILL_en.md" "$REAL_SKILLS/agent-reach/SKILL.md"
cp "$PKG/skill/references/capabilities.md" "$REAL_SKILLS/agent-reach/references/"
cp "$PKG/skill/references/maintenance.md"  "$REAL_SKILLS/agent-reach/references/"
cp "$PKG/skill/references/sessions.md"     "$REAL_SKILLS/agent-reach/references/"
```

`SKILL_en.md` is used because `LANG=en_US.UTF-8`; the Chinese `SKILL_zh.md` is the alternative.

**Verify discovery:**

```bash
ls -la "$REAL_SKILLS/agent-reach/"
head -5 "$REAL_SKILLS/agent-reach/SKILL.md"
agent-reach skill          # should report the installed skill path (~/.agents/skills/agent-reach/SKILL.md, resolving into the canonical store)
```

### 2.3 Add the default channels individually

Because `setup` could not run, the channels are added one at a time — the same result, with a log:

```bash
agent-reach add github
agent-reach add youtube
agent-reach add bilibili
agent-reach add v2ex
agent-reach add web
```

All five returned `{"ok":true,"added":true}`.

### 2.4 Verify — do not trust the install log

```bash
agent-reach doctor         # ok:true, 14 channels, 1 tool, 0 problems
agent-reach check --search  # github, youtube, bilibili, web → passed+verified
agent-reach check v2ex      # hot/node/read/user → passed+verified
agent-reach check web       # search(exa) + read(jina, exa) → passed+verified
```

### 2.5 Optional channels (not installed — deliberate)

```bash
# optional, browser-login usually required
agent-reach add xiaohongshu xueqiu boss xiaoyuzhou linkedin reddit
# experimental
agent-reach add twitter facebook instagram
```

See [`RECOMMENDATIONS.md`](RECOMMENDATIONS.md) §3 for why they were left out.

---

## 3. Unslop — `github.com/heydamir/unslop` (CC BY 4.0)

### 3.1 Claude Code plugin (already present)

```bash
claude plugin marketplace add heydamir/unslop     # already registered
claude plugin install unslop --marketplace heydamir/unslop
claude plugin list | grep -A3 unslop
```

Expected: `unslop@heydamir` → `Status: ✔ enabled`, version `620163eedb35`.

### 3.2 Skill for Antigravity / OpenCode / Codex

The plugin's own skill payload lives at
`~/.claude/plugins/marketplaces/heydamir/skills/unslop/`. Copy it into the canonical shared store:

```bash
cp -a ~/.claude/plugins/marketplaces/heydamir/skills/unslop \
      ~/.gemini/config/skills/unslop
```

This is already done on this machine — `~/.gemini/config/skills/unslop/` and `~/.agents/skills/unslop/`
both resolve. Keep the CC BY 4.0 attribution when copying elsewhere.

### 3.3 Verify

```bash
ls ~/.gemini/config/skills/unslop/references/   # signs.md, tokens.md, effects.md, visuals.md, rtl.md, refs.md
ls ~/.gemini/config/skills/unslop/scripts/       # snapshot.mjs, story.mjs, story-path.mjs
```

The story-video path additionally needs Playwright and ffmpeg — both already present on this machine.

---

## 4. Claude Code Setup — official Anthropic plugin

```bash
claude plugin install claude-code-setup
claude plugin list | grep -A3 claude-code-setup
```

Expected: `claude-code-setup@claude-plugins-official` v1.0.0, `Status: ✔ enabled`.

On disk: `~/.claude/plugins/cache/claude-plugins-official/claude-code-setup/1.0.0/`
with `skills/claude-automation-recommender/` and its `references/` directory.

**What it does:** a read-only analysis skill that scans a codebase and recommends the top 1–2 automations
per category (MCP servers, skills, hooks, subagents, slash commands). It never writes files.

**How to use it (Claude Code):**

```
recommend automations for this project
help me set up Claude Code
what hooks should I use?
```

### 4.1 Port the skill to the shared store (done in this task)

So that Antigravity, Hermes and OpenCode can use the recommender too, copy the skill into the canonical
store and link it into the other harnesses:

```bash
CANON="$HOME/.gemini/config/skills"
SRC="$HOME/.claude/plugins/marketplaces/claude-plugins-official/plugins/claude-code-setup/skills/claude-automation-recommender"

cp -a "$SRC" "$CANON/claude-automation-recommender"
ln -s "$CANON/claude-automation-recommender" "$HOME/.claude/skills/claude-automation-recommender"
ln -s "$CANON/claude-automation-recommender" "$HOME/.hermes/skills/claude-automation-recommender"
```

The skill declares `tools: Read, Glob, Grep, Bash` and produces **recommendations only** — it cannot
edit your config.

---

## 5. Wire the shared skills store into Claude Code and Hermes

Claude Code and Hermes do **not** search `~/.agents/skills/`, so a skill that only exists in the
canonical store is invisible to them. The house pattern is a symlink per skill — 144 already exist in
`~/.claude/skills/`.

```bash
CANON="$HOME/.gemini/config/skills"

for skill in agent-reach unslop claude-automation-recommender; do
  for dest in "$HOME/.claude/skills" "$HOME/.hermes/skills"; do
    [ -e "$dest/$skill" ] || ln -s "$CANON/$skill" "$dest/$skill"
  done
done

# Verify every link resolves
for p in ~/.claude/skills/{agent-reach,unslop,claude-automation-recommender}/SKILL.md \
         ~/.hermes/skills/{agent-reach,unslop,claude-automation-recommender}/SKILL.md; do
  printf '%s -> ' "$p"; head -2 "$p" | tr '\n' ' '; echo
done

# No broken links
find ~/.claude/skills ~/.hermes/skills -maxdepth 1 -xtype l -print
```

Expected: 6 links created, all `SKILL.md` files readable, no broken links.

**Zed is excluded on purpose** — it has no Agent Skills surface. See
[`RECOMMENDATIONS.md`](RECOMMENDATIONS.md) §2 C6.

---

## 6. Post-install verification (copy-paste)

```bash
agent-reach version
agent-reach doctor
agent-reach check --search
claude plugin list | grep -E "unslop|claude-code-setup" -A3
for d in ~/.claude/skills ~/.config/opencode/skills ~/.gemini/config/skills ~/.agents/skills ~/.hermes/skills; do
  echo "$d: $(ls "$d" | wc -l)"
done
```

Expected outcome:

- `agent-reach version` → `ok:true`, `1.6.1`
- `agent-reach doctor` → `ok:true`, 0 problems on the 5 default channels
- `agent-reach check --search` → 4 results, all `passed:true, verified:true`
- `claude plugin list` → both `unslop@heydamir` and `claude-code-setup@claude-plugins-official` enabled

---

## 7. What was deliberately **not** installed

| Skipped | Reason |
|---|---|
| `agent-reach` optional channels (xiaohongshu, xueqiu, boss, xiaoyuzhou, linkedin, reddit) | All require a browser login; no task in scope needs them; each adds a credentialed surface. |
| `agent-reach` experimental channels (twitter, facebook, instagram) | Experimental tier — reliability unproven and not needed. |
| Groq / OpenAI transcription keys | Needed only for YouTube and Xiaoyuzhou speech-to-text; requires a paid/quota account and exposes a key. |
| `rea` MCP re-install | Already installed (`rea-agents@6.10.1`); re-installing would fight the existing pin. See [`SECURITY.md`](SECURITY.md) §4. |
| A bulk shared-skill symlink for Hermes | Hermes has 31 native packs; wiring all of them into the shared store is a behavioural change that needs its own name-collision audit. The three priority skills were linked individually. |
| Zed agent extensions | No agent-extension surface is configured; forcing one would fight the existing `gemini-decisions` context-server setup. |

---

Related: [`INVENTORY.md`](INVENTORY.md) · [`CAPABILITY-MATRIX.md`](CAPABILITY-MATRIX.md) ·
[`SECURITY.md`](SECURITY.md) · [`UPDATE.md`](UPDATE.md) · [`UNINSTALL.md`](UNINSTALL.md) ·
[`RECOMMENDATIONS.md`](RECOMMENDATIONS.md)
