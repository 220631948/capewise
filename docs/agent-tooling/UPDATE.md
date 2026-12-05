<!--
FILE: docs/agent-tooling/UPDATE.md
PURPOSE: Repeatable maintenance workflow for the shared agent toolkit — a four-tier update classification, the exact commands per tier, and the post-update verification gate.
LAST-VERIFIED: 2026-11-28 (post-audit corrections applied)
CHANGE NOTES:
  - 2026-11-28: Created during the multi-agent tooling audit/install task. Tier definitions and commands were derived from the live tool surfaces on this machine.
  - 2026-11-28: Corrected the `claude-code-setup` skill-copy row (it was ported in this task, not optional), the Hermes native-pack count (34 → 31), removed the stray Agent Reach reference from the REA smoke condition, and added the `agent-reach update --check` step that `RECOMMENDATIONS.md` #4 points at.
-->

# Update & Maintenance

A repeatable workflow for keeping the shared agent toolkit current **without** letting it drift into a
pile of half-updated plugins, broken symlinks and expired credentials.

---

## 1. The four-tier classification

Every updatable item is placed in exactly one tier. The tier determines the amount of ceremony.

| Tier | Meaning | Who updates it | Gate before applying |
|---|---|---|---|
| **🟢 SAFE TO UPDATE** | Isolated, no repo impact, no config mutation beyond its own directory. Reversible by re-running the install. | agent, unattended | post-update smoke command |
| **🟡 REVIEW REQUIRED** | Touches shared config, changes a symlink target, adds a credential, or alters an agent's visible surface. Needs a human read of the diff first. | agent proposes, human approves | backup + diff review |
| **🔴 BREAKING CHANGE RISK** | Can change agent behaviour, permissions, hook execution, or the shared skills store that 4 harnesses read. | human, with a plan | backup + explicit approval + full gate run |
| **⚫ ABANDONED** | Upstream is unmaintained, incompatible, or superseded. Do not update — remove or replace. | human decision | replacement plan first |

---

## 2. Tier assignment for the current toolkit

| Item | Current | Tier | Why |
|---|---|---|---|
| Agent Reach CLI (`uv tool install`) | 1.6.1 | 🟢 SAFE TO UPDATE | Single `uv` tool directory; `agent-reach doctor` proves health; `uv tool upgrade` is reversible |
| Agent Reach skill files | 1.6.1 | 🟡 REVIEW REQUIRED | Written **into** the canonical shared store `~/.gemini/config/skills/` — a copy can shadow four harnesses at once |
| Agent Reach channel set | 5 default | 🟡 REVIEW REQUIRED | `add` writes to `~/.agent-reach/` and may pull extra tools (e.g. `bili-cli`); `remove` can delete a working backend |
| Unslop plugin (`unslop@heydamir`) | `620163eedb35` | 🟡 REVIEW REQUIRED | Marketplace plugin; version is a commit SHA, so an update replaces the skill payload in the shared store |
| Unslop skill copy (canonical store) | same | 🟡 REVIEW REQUIRED | Same copy-shadowing risk; keep the CC BY 4.0 attribution |
| Claude Code Setup plugin | 1.0.0 | 🟢 SAFE TO UPDATE | Official Anthropic plugin; read-only analysis skill; no config mutation |
| `claude-code-setup` skill copy | 1.0.0 (ported in this task) | 🟡 REVIEW REQUIRED | Written **into** the canonical shared store — a copy can shadow four harnesses at once |
| Claude Code plugins (67 installed, 25 enabled) | mixed | 🟡 REVIEW REQUIRED | Enabled plugins execute with full agent permissions |
| Broken skill symlinks (49 pre-existing) | 36 Claude + 13 OpenCode | 🟡 REVIEW REQUIRED | Re-point to an **absolute** canonical path or remove the dead link; do not guess which is right — see [`RECOMMENDATIONS.md`](RECOMMENDATIONS.md) §2 C8 |
| `rea-agents` MCP | pin `6.7.0` / installed `6.10.1` | 🔴 BREAKING CHANGE RISK | Mismatch means the running code differs from the reviewed code; aligning it changes what executes |
| `~/.config/opencode/opencode.json` | 64 MCP entries | 🔴 BREAKING CHANGE RISK | Removing an MCP breaks a harness capability; adding one can change agent routing |
| Shared skills store (`~/.gemini/config/skills/`) | 114 skills | 🔴 BREAKING CHANGE RISK | Single source read by Antigravity, Claude Code, OpenCode and Codex |
| OpenCode plugins (`sudo-gate`, `guard-and-notify`, `ponytail`) | local | 🔴 BREAKING CHANGE RISK | They gate commands and enforce notifications — a silent change alters safety behaviour |
| Antigravity ARIS hooks (`hooks.json`) | 8 hooks | 🔴 BREAKING CHANGE RISK | Hooks run automatically around every edit/test/git action |
| Claude Code `ai-memory` lifecycle hooks | 5 events | 🔴 BREAKING CHANGE RISK | Captures and persists sanitised session data |
| Hermes skill packs (31) | native | ⚫ ABANDONED (for sharing) | Not symlinked to the shared store; treat as a separate product surface — do not try to "update" them into the shared tree |
| Zed context server (`gemini-decisions`) | HTTP local | 🔴 BREAKING CHANGE RISK | The server must stay running on `127.0.0.1:8766` |
| Optional Agent Reach channels | not installed | 🟡 REVIEW REQUIRED | Each adds a browser-login surface; add one at a time |
| Experimental Agent Reach channels | not installed | ⚫ ABANDONED | Reliability unproven; no task in scope needs them |

---

## 3. Procedures

### 3.1 🟢 SAFE TO UPDATE — Agent Reach CLI

```bash
agent-reach version                        # record before
uv tool upgrade agent-reach
agent-reach version                        # record after
agent-reach doctor
agent-reach check --search
```

Pass condition: `doctor` → `ok:true` with 0 problems; `check --search` → every channel
`passed:true, verified:true`. If any channel regresses, stop and report — do not auto-rollback a
`uv` upgrade by guessing.

### 3.2 🟢 SAFE TO UPDATE — Claude Code Setup plugin

```bash
claude plugin update claude-code-setup     # if the CLI supports it; else:
claude plugin install claude-code-setup
claude plugin list | grep -A3 claude-code-setup
```

Pass condition: `Status: ✔ enabled`, version matches the marketplace listing.

### 3.3 🟡 REVIEW REQUIRED — Unslop plugin + skill

```bash
# 1. Back up the current shared copy
cp -a ~/.gemini/config/skills/unslop /tmp/opencode/unslop-backup-$(date +%Y%m%d-%H%M%S)

# 2. Update the plugin
claude plugin install unslop --marketplace heydamir/unslop
claude plugin list | grep -A3 unslop

# 3. Re-copy the skill into the canonical store, preserving attribution
rm -rf ~/.gemini/config/skills/unslop
cp -a ~/.claude/plugins/marketplaces/heydamir/skills/unslop ~/.gemini/config/skills/unslop

# 4. Verify
ls ~/.gemini/config/skills/unslop/references/
grep -i "CC BY" ~/.gemini/config/skills/unslop/SKILL.md
```

**Review before applying:** diff `references/signs.md` and `references/tokens.md` against the backup. A
changed signs list changes what the audit flags — that is a policy change, not a patch.

### 3.4 🟡 REVIEW REQUIRED — Agent Reach skill refresh

The skill is copied out of the installed package, so refresh it **after** the CLI upgrade:

```bash
PKG="$(python3 -c 'import agent_reach,os;print(os.path.dirname(agent_reach.__file__))' 2>/dev/null || \
      echo "$HOME/.local/share/uv/tools/agent-reach/lib/python3.12/site-packages/agent_reach")"
REAL_SKILLS="$HOME/.gemini/config/skills"

cp "$PKG/skill/SKILL_en.md" "$REAL_SKILLS/agent-reach/SKILL.md"
cp "$PKG/skill/references/"*.md "$REAL_SKILLS/agent-reach/references/"

agent-reach skill     # confirm the reported path
```

**Do not** write through `~/.agents/skills/` — it is a symlink and Agent Reach's own installer refuses
to do so for exactly this reason (§ `INSTALLATION.md` 2.2).

### 3.5 🔴 BREAKING CHANGE RISK — `rea-agents` alignment

```bash
# Read the pin
python3 -c "import json;d=json.load(open('/home/mr/.config/opencode/opencode.json'));print(d['mcp']['servers']['rea'])"

# Read what is installed
cat ~/.npm-global/lib/node_modules/rea-agents/package.json | python3 -c "import json,sys;print(json.load(sys.stdin)['version'])"

# Align ONE WAY — decide which is authoritative, then make the other match
```

Pass condition: open a REA target and confirm inventory returns.
Record the decision in the commit message; a silent version change is not acceptable here.

### 3.6 🔴 BREAKING CHANGE RISK — shared skills store

Any bulk change to `~/.gemini/config/skills/` affects four harnesses. Before a bulk update:

```bash
ls ~/.gemini/config/skills > /tmp/opencode/skills-before.txt
# ... apply the update ...
ls ~/.gemini/config/skills > /tmp/opencode/skills-after.txt
diff /tmp/opencode/skills-before.txt /tmp/opencode/skills-after.txt
```

Check for **removed** entries first — a removed skill silently disappears from four agents. Added entries
are safe; removed or renamed entries are the risk.

---

## 4. Monthly maintenance checklist

```bash
# 1. Agent Reach health
agent-reach version && agent-reach doctor && agent-reach check --search
agent-reach update --check    # report pending upgrades; do not run `update` unattended

# 2. Skill store drift
ls ~/.gemini/config/skills | wc -l

# 2b. Broken skill symlinks (expect: none)
find ~/.claude/skills ~/.config/opencode/skills ~/.hermes/skills ~/.agents/skills -maxdepth 1 -xtype l -print

# 3. Plugin state
claude plugin list | grep -c "Status: ✔ enabled"

# 4. Credential hygiene (key names only — never values)
python3 - <<'PY'
import json,re
d=json.load(open('/home/mr/.config/opencode/opencode.json'))
def walk(o,path=''):
    if isinstance(o,dict):
        for k,v in o.items():
            np=f'{path}.{k}' if path else k
            if isinstance(v,str) and re.search(r'(key|token|secret|password|pat|apikey|api_key|credential)',k,re.I) \
               and len(v)>4 and not v.startswith('${'):
                print('LITERAL SECRET:',np)
            elif isinstance(v,(dict,list)): walk(v,np)
    elif isinstance(o,list):
        for i,v in enumerate(o): walk(v,f'{path}[{i}]')
walk(d)
PY

# 5. Repo gates (only needed if repo code changed)
cd /home/mr/Desktop/capewise && npm run security:scan
```

Expected: step 4 prints **nothing**. Any output is a P0 — see [`SECURITY.md`](SECURITY.md) §6.

---

## 5. Cadence

| Cadence | Task | Tier |
|---|---|---|
| Weekly | `agent-reach doctor` + `check --search` | 🟢 |
| Monthly | Full §4 checklist; review disabled Claude plugins for retirement | 🟢/🟡 |
| Quarterly | Rotate long-lived credentials; re-read enabled plugin list | 🔴 |
| On upstream release | Agent Reach + Unslop refresh (§3.3, §3.4) | 🟡 |
| On agent upgrade | Re-run the whole §4 checklist; agents may reset `skills.paths` | 🔴 |

---

## 6. Rollback

| Change | Rollback |
|---|---|
| Agent Reach CLI | `uv tool install agent-reach==<previous-version>`; reinstall the skill copy from §3.4 |
| Unslop plugin | `cp -a /tmp/opencode/unslop-backup-<stamp> ~/.gemini/config/skills/unslop` |
| Shared skills store | restore the pre-change directory listing; re-copy from the plugin cache |
| `opencode.json` | restore `~/.config/opencode/opencode.json` from the §1 backup in [`INSTALLATION.md`](INSTALLATION.md) |
| Claude Code plugins | `claude plugin uninstall <name>`; re-enable via `claude plugin enable <name>` |

**Never** force-rollback a credential rotation — a rotated credential is intentionally dead. Update the
config forward to the new value instead.

---

Related: [`INVENTORY.md`](INVENTORY.md) · [`CAPABILITY-MATRIX.md`](CAPABILITY-MATRIX.md) ·
[`INSTALLATION.md`](INSTALLATION.md) · [`SECURITY.md`](SECURITY.md) · [`UNINSTALL.md`](UNINSTALL.md) ·
[`RECOMMENDATIONS.md`](RECOMMENDATIONS.md)
