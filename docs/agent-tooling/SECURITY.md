<!--
FILE: docs/agent-tooling/SECURITY.md
PURPOSE: Security posture and findings for the shared agent toolkit — plaintext-credential exposure, backup handling, plugin trust boundary, Agent Reach read-only guarantee, and the remediation checklist.
LAST-VERIFIED: 2026-11-28 (post-audit corrections applied)
CHANGE NOTES:
  - 2026-11-28: Created during the multi-agent tooling audit/install task. Secret findings were enumerated by key *name* and length only; no secret value appears in this document.
  - 2026-11-28: Corrected the S1 literal-credential count (ten → eight, matching the eight-row table), removed the residual credential prefixes so the "key name and length only" claim is literally true, repointed the quarterly-cadence cross-reference to `UPDATE.md` §5, and corrected checklist items #3 and #4.
-->

# Security

Threat and hygiene notes for the agent toolkit. **No secret value is reproduced anywhere in this
directory.** Findings reference config paths and key names only.

---

## 1. Findings, ranked

### 🔴 S1 — Plaintext credentials in `~/.config/opencode/opencode.json`

**Status:** open — not fixed by this task (fix requires rotating live credentials).

Eight MCP entries carry **literal** secret values instead of environment references. Enumerated by key
name and value length only — no prefix or partial value is reproduced:

| Config path | Key | Value length |
|---|---|---|
| `mcp.servers.gemini-decision.environment` | `GEMINI_API_KEY` | 27 chars |
| `mcp.servers.stitch.headers` | `X-Goog-Api-Key` | 53 chars |
| `mcp.servers.github.environment` | `GITHUB_PERSONAL_ACCESS_TOKEN` | 40 chars |
| `mcp.servers.sonarqube.environment` | `SONARQUBE_TOKEN` | 61 chars |
| `mcp.servers.browserbase.environment` | `BROWSERBASE_API_KEY` | 35 chars |
| `mcp.servers.browserbase.environment` | `GEMINI_API_KEY` | 39 chars |
| `mcp.servers.github-mcp-server.environment` | `GITHUB_PERSONAL_ACCESS_TOKEN` | 93 chars |
| `provider.omniroute.options` | `apiKey` | 35 chars |

Two further matches are **false positives** — path values, not secrets:
`mcp.servers.engraphis.environment.ENGRAPHIS_DB_PATH` and `mcp.servers.godot.environment.GODOT_PATH`.

**Mitigating factor:** the file mode is `600` (owner-only). The exposure is to anything that can read
the user's home directory — backups, sync tools, screen shares, and any agent process running as this user.

**Remediation (P0, requires the owner's action):**

1. Rotate every credential listed above at its provider — a plaintext copy has existed in backups and
   in any process that read the file.
2. Replace each literal with an environment reference. Nine entries already use the correct pattern:
   `${GEMINI_API_KEY}`, `${CLOUDFLARE_API_KEY}`, `${EXA_API_KEY:-}`, `${FIRECRAWL_API_KEY:-}`,
   `${LINEAR_PERSONAL_ACCESS_TOKEN}`, `${SUPABASE_ACCESS_TOKEN:-}`, `${FIGMA_ACCESS_TOKEN}`,
   `${MARKITDOWN_API_KEY:-}`, `${NOTION_API_KEY:-}`. Follow that pattern exactly.
3. Verify each MCP server still starts after the substitution.
4. Confirm the rotated values are **not** written back into the file by any setup script.

**Do not** `git add` this file, and do not paste it into an issue tracker, chat, or another document.

### 🟡 S2 — Duplicate credentials across MCP entries

`GITHUB_PERSONAL_ACCESS_TOKEN` appears twice (two different values, 40 and 93 chars) and
`GEMINI_API_KEY` appears twice with two different values (27 and 39 chars). Rotation must cover **every** occurrence —
rotating only one leaves the other working.

### 🟡 S3 — `~/.claude/settings.json` holds a gateway token and five third-party keys

**Status:** open — same remediation as S1, same rotation requirement.

The `env` block carries these keys as **literal** values (names only — no value is reproduced here):

| Key | Purpose |
|---|---|
| `ANTHROPIC_AUTH_TOKEN` | model-gateway bearer token |
| `MARKITDOWN_MARKITDOWN_API_KEY` | MarkItDown service |
| `EXA_EXA_API_KEY` | Exa search |
| `FIRECRAWL_FIRECRAWLL_API_KEY` | Firecrawl |
| `NOTION_NOTION_API_KEY` | Notion |
| `SUPABASE_SUPABASE_ACCESS_TOKEN` | Supabase — **a database access token**, the highest-impact of the six |

`ANTHROPIC_BASE_URL` points at a local gateway (`http://127.0.0.1:20130`); it is a URL, not a secret.

**Mitigating factor:** file mode is `600`. The same `env` → external-environment treatment as S1 applies.

**Remediation (P1):** move each value into the shell environment (or a `.env` that is never committed)
and reference it as `ANTHROPIC_AUTH_TOKEN`, `MARKITDOWN_API_KEY`, `EXA_API_KEY`, `FIRECRAWL_API_KEY`,
`NOTION_API_KEY`, `SUPABASE_ACCESS_TOKEN`. Then rotate all six at their providers.

### 🟢 S4 — `rea-agents` version mismatch

`~/.config/opencode/opencode.json` pins `rea-agents@6.7.0`; `6.10.1` is installed on disk. Not a
credential issue, but a supply-chain drift issue: the running binary is **not** the pinned version, so a
lockfile-based audit would review code that never executes. Align the pin or the install.

### 🟢 S5 — `~/.hermes/.env` present

Mode `600`. Contains browser/tuning keys (`TERMINAL_*`, `BROWSERBASE_*`, `*_TOOLS_DEBUG`). Values were
not read or copied.

---

## 2. Backup handling

| Property | Status |
|---|---|
| Location | `/tmp/opencode/agent-tooling-backup-20261128-115457` (local temp, not in the repo) |
| Contains secret-bearing files | Yes — `claude-settings.json`, `opencode.json` |
| Committed to git | No — `/tmp/` is outside the working tree |
| Restorable | Yes — `cp -a <file> <original-path>` |
| Expiry | `/tmp` is cleared on reboot on most systems; the backup is **not** durable storage |

**Rule:** a backup of a secret-bearing file is itself a secret-bearing file. Do not move it into the repo,
a cloud drive, a shared `/tmp`, or an issue.

---

## 3. Agent Reach — the read-only guarantee

Agent Reach is **read-only by design**. This is the operative security boundary for the whole toolkit:

| Property | Guarantee |
|---|---|
| Posting / commenting / liking / DMing | **Not possible.** No write actions are exposed. |
| Account mutation | **Not possible.** |
| Logging in for the user | **Never.** `agent-reach login` opens a browser for the *user* to complete; the tool never authenticates autonomously. |
| Credential storage | Browser session profiles only, under `~/.agent-reach/`; never written into a repo. |
| Browser profile | A shared dedicated profile is used. If a login is ever required, use a **secondary account**, not a primary one. |
| Shell command surface | `agent-reach` is a normal CLI. It is invoked by the agent, so the same tool-permission rules apply as for any shell command. |

**Operational rule for this repo:** Agent Reach is allowed for **reading** platform content. Any
request that would post, comment, like, DM, follow, or edit a profile is **out of scope** — the agent
should decline and say why, not escalate privileges.

### 3.1 Backends that make outbound requests

| Backend | Used for | Data leaving the machine |
|---|---|---|
| `gh` | GitHub search | Query terms |
| `yt-dlp` | YouTube search | Query terms |
| `bili-cli` | Bilibili search | Query terms |
| `v2ex-api` | V2EX hot/node/read/user | Query terms |
| `exa` | Web search | Query terms |
| `jina` | Web page read | Target URL |

Search queries are disclosed to the respective provider. Do not put parcel identifiers, PII, or secrets
into an Agent Reach query. (The repo's own `scrubParcelData` rule — `AGENTS.md` §5 — is scoped to parcel
payloads reaching an LLM; the same treatment should be applied to every other outbound payload.)

---

## 4. Plugin trust boundary

Both plugins installed in this task come from registered marketplaces and were verified on disk:

| Plugin | Marketplace | Trust check |
|---|---|---|
| `unslop@heydamir` | `heydamir` (already registered before this task) | CC BY 4.0; attribution retained in the skill copy |
| `claude-code-setup@claude-plugins-official` | `claude-plugins-official` (Anthropic official) | Read-only analysis skill; manifest declares no write hooks |

`claude plugin list` reports **67 installed plugins — 25 enabled, 42 disabled**. Enabled plugins execute
with the agent's full permissions — that is the real attack surface, not the skills. A disabled plugin is
inert and is a reasonable way to reduce exposure.

**Recommendation:** audit the 25 enabled ones quarterly (§5 of [`UPDATE.md`](UPDATE.md)) and disable
anything not in active use. 42 were already disabled before this task.

---

## 5. Agent-side guardrails already in force

| Guardrail | Where | Effect |
|---|---|---|
| `sudo-gate.ts` | `~/.config/opencode/plugins/` | Blocks/asks on privileged commands |
| `guard-and-notify.ts` | `~/.config/opencode/plugins/` | Notifies on risky actions |
| `pre_edit_validation`, `post_edit_formatting`, `type_checking`, `test_gates`, `security_gates`, `git_safety`, `graphify-guard`, `final_verification` | Antigravity `~/.gemini/config/hooks.json` (ARIS) | Enforced lifecycle gates |
| `ai-memory` lifecycle hooks | `~/.claude/hooks/` + `~/.claude/settings.json` | Sanitised capture on SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / Stop |
| `npm run security:scan` | repo | gitleaks across **whole git history** |

---

## 6. Remediation checklist

| # | Action | Priority | Owner | Status |
|---|---|---|---|---|
| 1 | Rotate the 8 literal credentials in `opencode.json` | **P0** | user | ☐ open |
| 2 | Replace each literal with `${ENV_VAR}` | **P0** | user | ☐ open |
| 3 | Rotate the second GitHub PAT and the second Gemini key (both already counted in #1) | **P0** | user | ☐ open |
| 4 | Rotate the 6 literal credentials in `~/.claude/settings.json` | **P1** | user | ☐ open |
| 5 | Align `rea-agents` pin (`6.7.0`) with the installed `6.10.1` | **P1** | user | ☐ open |
| 6 | Confirm no secret-bearing file is inside the repo working tree | **P1** | — | ☑ verified clean |
| 7 | Prune the `/tmp/opencode/agent-tooling-backup-*` directory once rotation is done | **P1** | user | ☐ open |
| 8 | Review the 25 enabled Claude Code plugins (of 67 installed); disable unused ones | **P2** | user | ☐ open |
| 9 | Run `npm run security:scan` (gitleaks, full history) before any push | standing | agent | ☐ recurring |

**Verification command for #6:**

```bash
cd /home/mr/Desktop/capewise && git ls-files | xargs -r grep -lE 'gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9]{30,}|AQ\.[A-Za-z0-9_-]{30,}|bb_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,}' 2>/dev/null || echo "no literal secrets in tracked files"
```

---

Related: [`INVENTORY.md`](INVENTORY.md) · [`CAPABILITY-MATRIX.md`](CAPABILITY-MATRIX.md) ·
[`INSTALLATION.md`](INSTALLATION.md) · [`UPDATE.md`](UPDATE.md) · [`UNINSTALL.md`](UNINSTALL.md) ·
[`RECOMMENDATIONS.md`](RECOMMENDATIONS.md)
