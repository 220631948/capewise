<!--
FILE: docs/agent-tooling/UNINSTALL.md
PURPOSE: Reversible removal procedures for every tool installed or wired during the multi-agent toolkit task, with verification and rollback steps.
LAST-VERIFIED: 2026-11-28 (post-audit corrections applied)
CHANGE NOTES:
  - 2026-11-28: Created during the multi-agent tooling audit/install task. The Agent Reach uninstall plan was produced by running `agent-reach uninstall --dry-run` on this machine.
  - 2026-11-28: Corrected the in-repo scope statement — the task also added the `docs/DOCUMENTATION_MAP.md` routing row.
-->

# Uninstall

Every change made in this task is listed with its exact inverse. Nothing here requires a reinstall to
recover, and nothing touches the CapeWise repository working tree.

> **Rule:** remove the *link* before removing the *target*. Deleting the canonical store entry while a
> symlink still points at it leaves a broken link in Claude Code, Hermes, OpenCode and Antigravity.

---

## 0. What was changed on this machine

| # | Change | Where | Reversible by |
|---|---|---|---|
| 1 | Agent Reach CLI installed | `~/.local/share/uv/tools/agent-reach/`, shim on `PATH` | §1 |
| 2 | Agent Reach skill placed | `~/.gemini/config/skills/agent-reach/` | §2 |
| 3 | 5 default channels added | `~/.agent-reach/` (`state.json`, `tools/bili-cli`, `sessions/`, `cache/`) | §3 |
| 4 | Unslop plugin enabled | `~/.claude/plugins/` (marketplace `heydamir`) | §4 |
| 5 | Unslop skill copied to shared store | `~/.gemini/config/skills/unslop/` | §5 |
| 6 | Claude Code Setup plugin enabled | `~/.claude/plugins/` (marketplace `claude-plugins-official`) | §6 |
| 7 | 6 skill symlinks created | `~/.claude/skills/` and `~/.hermes/skills/` → canonical store | §7 |
| 8 | `claude-automation-recommender` copied to the shared store | `~/.gemini/config/skills/claude-automation-recommender/` | §7 |
| 9 | Config backup taken | `/tmp/opencode/agent-tooling-backup-20261128-115457` | §8 |

**Nothing was changed inside `/home/mr/Desktop/capewise` except this `docs/agent-tooling/` directory and the `docs/DOCUMENTATION_MAP.md` row that routes to it.**

---

## 1. Remove the Agent Reach CLI

```bash
uv tool uninstall agent-reach
# if a manual shim was created:
rm -f ~/.local/bin/agent-reach
```

Verify: `command -v agent-reach` → no output.

Do this **after** §3 — the uninstall command itself clears the channel state.

---

## 2. Remove the Agent Reach skill

```bash
rm -rf ~/.gemini/config/skills/agent-reach
```

This is the **real directory** behind the `~/.agents/skills` symlink. Removing it removes the skill for
Antigravity, Codex and OpenCode. First remove the Claude Code and Hermes links (§7) to avoid broken links.

---

## 3. Remove the Agent Reach channels and state

Use the tool's own uninstaller — it knows which files it owns:

```bash
agent-reach uninstall --dry-run   # preview first
agent-reach uninstall             # execute
```

The dry run on this machine reported it would remove:

```
/home/mr/.agent-reach/state.json
/home/mr/.agent-reach/browser-locks/<hash>.lock
/home/mr/.agent-reach/tools/bili-cli
/home/mr/.agent-reach/cache/downloads
/home/mr/.agent-reach/sessions/bili-cli
```

and explicitly **keep** the unrecognised directories `browser-locks/`, `cache/`, `sessions/` (they are
yours to delete if you want a clean slate).

**Removing a single channel instead:**

```bash
agent-reach remove bilibili    # removes only what that channel owns
```

---

## 4. Remove the Unslop plugin (Claude Code)

```bash
claude plugin uninstall unslop
claude plugin list | grep -A3 unslop   # should be absent
```

The marketplace entry can also be dropped:

```bash
claude plugin marketplace remove heydamir
```

Only do this if `heydamir` is not hosting other plugins you use.

---

## 5. Remove the Unslop skill copy (shared store)

```bash
rm -rf ~/.gemini/config/skills/unslop
```

Again — remove the Claude/Hermes symlinks (§7) first.

---

## 6. Remove the Claude Code Setup plugin

```bash
claude plugin uninstall claude-code-setup
claude plugin list | grep -A3 claude-code-setup   # should be absent
```

Optional — remove the official marketplace if it is not hosting anything else you use:

```bash
claude plugin marketplace remove claude-plugins-official
```

> **Careful:** `claude-plugins-official` hosts many plugins (`context7`, `playwright`, `superpowers`, …).
> Removing the marketplace is likely to be wrong. Remove the plugin only.

---

## 7. Remove the skill symlinks and the copied recommender skill

```bash
rm -f ~/.claude/skills/agent-reach ~/.claude/skills/unslop ~/.claude/skills/claude-automation-recommender
rm -f ~/.hermes/skills/agent-reach ~/.hermes/skills/unslop ~/.hermes/skills/claude-automation-recommender
rm -rf ~/.gemini/config/skills/claude-automation-recommender
```

The first two lines remove **symlinks** — `rm` removes the link only. The third line removes the
copied `claude-automation-recommender` directory from the canonical store (it was a copy, not a
symlink, so it must be removed explicitly).

If you also want the canonical copies of `agent-reach` and `unslop` gone, remove them via §2 and §5.

### 7.1 Optional — clear the 49 pre-existing broken skill symlinks

These are **not** part of this task's changes; they were already broken. If you want a clean store:

```bash
# Audit first
find ~/.claude/skills ~/.config/opencode/skills -maxdepth 1 -xtype l -printf '%p -> %l\n'

# Then remove only the ones with no surviving source
find ~/.claude/skills ~/.config/opencode/skills -maxdepth 1 -xtype l -delete
```

See [`RECOMMENDATIONS.md`](RECOMMENDATIONS.md) §2 C8 for the repair (re-point) alternative.

Verify no broken links remain:

```bash
find ~/.claude/skills ~/.hermes/skills ~/.config/opencode/skills ~/.agents/skills -maxdepth 1 -xtype l -print
```

Expected: no output.

---

## 8. Remove the config backup

```bash
rm -rf /tmp/opencode/agent-tooling-backup-20261128-115457
```

Do this **after** the credential rotation in [`SECURITY.md`](SECURITY.md) §6 — the backup contains
copies of secret-bearing config files.

---

## 9. Restore from the backup (if a config was damaged)

```bash
BACKUP=/tmp/opencode/agent-tooling-backup-20261128-115457

cp -a "$BACKUP/claude-settings.json"        ~/.claude/settings.json
cp -a "$BACKUP/claude-installed-plugins.json" ~/.claude/plugins/installed_plugins.json
cp -a "$BACKUP/claude-known-marketplaces.json" ~/.claude/plugins/known_marketplaces.json
cp -a "$BACKUP/gemini-mcp_config.json"      ~/.gemini/config/mcp_config.json
cp -a "$BACKUP/opencode.json"               ~/.config/opencode/opencode.json
cp -a "$BACKUP/opencode.jsonc"              ~/.config/opencode/opencode.jsonc
cp -a "$BACKUP/zed-settings.json"           ~/.config/zed/settings.json
cp -a "$BACKUP/hermes-config.yaml"          ~/.hermes/config.yaml
```

Restoring `gemini-skills` (`cp -a "$BACKUP/gemini-skills" ~/.gemini/config/`) would revert **all**
shared-skill changes, including ones made by other tools since the backup. Prefer targeted removal
(§2, §5, §7) over a wholesale restore.

---

## 10. Verification after any uninstall

```bash
command -v agent-reach || echo "agent-reach CLI removed"
ls ~/.gemini/config/skills | grep -E "agent-reach|unslop" || echo "shared skills removed"
find ~/.claude/skills ~/.hermes/skills -maxdepth 1 -xtype l -print | grep . || echo "no broken symlinks"
claude plugin list | grep -E "unslop|claude-code-setup" || echo "plugins removed"
ls ~/.agent-reach 2>/dev/null || echo "agent-reach state removed"
```

Then, if the repo was touched at any point:

```bash
cd /home/mr/Desktop/capewise && git status --short
```

---

Related: [`INVENTORY.md`](INVENTORY.md) · [`CAPABILITY-MATRIX.md`](CAPABILITY-MATRIX.md) ·
[`INSTALLATION.md`](INSTALLATION.md) · [`SECURITY.md`](SECURITY.md) · [`UPDATE.md`](UPDATE.md) ·
[`RECOMMENDATIONS.md`](RECOMMENDATIONS.md)
