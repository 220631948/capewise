<!--
FILE: docs/engineering/DECISION-RECORDS.md
PURPOSE: Tracked register of Tier 2 decisions settled through the Interactive Decision Protocol (QDR- family).
CANONICAL-FOR: Interview-derived decisions and their approval state. Not an ADR substitute.
LAST-VERIFIED: 2026-10-13 (PBI-014 interview and documentation approval)
CHANGE NOTES:
  - 2026-10-13: appended QDR-019..025 for PBI-014; policy approval and 16-file documentation approval do not accept Proposed ADR-005 or authorize implementation.
  - 2026-10-09: created. QDR- chosen because DEC- is already occupied by docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md.
    Rows QDR-001..QDR-014 were captured live during the instruction-system interview; where the operator overrode the agent
    recommendation, the override is recorded as such rather than rewritten to look agreed.
-->

# Interview Decision Records (`QDR-*`)

Produced by [`INTERACTIVE_DECISION_PROTOCOL.md`](INTERACTIVE_DECISION_PROTOCOL.md) §6. One row per Tier 2
decision. `QDR-` is reserved for this register; it is **not** an ADR and does not approve architectural
change on its own. Approval state is explicit: `APPROVED` = operator selected it, `AGENT-RECOMMENDED` =
suggested by the agent and not yet independently ratified, `OVERRIDE` = operator chose against the
recommendation.

Never renumber a row. Append.

## Status legend

| Field | Meaning |
|---|---|
| Decision | The settled question, stated as an outcome |
| Alternatives | Options actually offered, not a retrospective list |
| State | APPROVED · OVERRIDE · AGENT-RECOMMENDED |
| Residual uncertainty | What remains unproven after the decision |

---

## QDR-001 — Subsystem rule ownership

**Context:** `.claude/rules/*.md` (13, `paths:` globs) already delivered per-directory rules for Claude; nested `AGENTS.md` would be a second mechanism.
**Decision:** Nested `AGENTS.md` files become the source of subsystem rules; `.claude/rules/**` become pointers to them, keeping their globs.
**Alternatives:** (a) subsystem files as source, adapters point at them; (b) keep `.claude/rules` as source, nested files thin; (c) root-only, no nested files.
**Agent recommendation:** (b) — fewer layers, glob precision preserved. **State: OVERRIDE.**
**Rationale for choice:** cross-tool discoverability matters more than minimizing layers; Copilot/Codex/OpenCode agents should not depend on a Claude-specific mechanism.
**Affected:** `AGENTS.md` §2 layer 4, §20.3 registry, all 13 adapters, `src/*/AGENTS.md`, `docs/AGENTS.md`, `functions/AGENTS.md`.
**Residual uncertainty:** whether each host actually loads nested `AGENTS.md` is unverifiable from one session; mitigated by the §20.3 root index (see QDR-008).
**Date:** 2026-10-09

## QDR-002 — Discovery gate scope

**Decision:** Directory-scoped discovery is a **pre-write** gate (create/edit/move/delete, directory-specific scripts, subagent delegation). Reading, listing and searching are not gated.
**Alternatives:** pre-write only; literal pre-read as drafted; pre-read limited to sensitive trees.
**Agent recommendation:** pre-write only. **State: APPROVED.**
**Rationale:** gating reads taxes every access in an 850-file tree and deadlocks, since reading `AGENTS.md` is itself a read.
**Affected:** `AGENTS.md` §20.1.
**Date:** 2026-10-09

## QDR-003 — Gitleaks command surface

**Decision:** `scripts/quality/security-gate.sh` uses the modern `gitleaks git` / `gitleaks dir` interface; `npm run security:scan` keeps `gitleaks detect` untouched.
**Alternatives:** new script on modern cmds only; migrate `package.json` too; migrate behind a parity check.
**Agent recommendation:** new script only. **State: APPROVED.**
**Rationale:** `detect` works and is referenced by CI and §11; changing a passing security gate on style grounds risks silent coverage loss.
**Verified:** installed binary exposes `git`/`dir` and still accepts `detect` (hidden from top-level help); `security:scan` scanned 747 commits clean.
**Date:** 2026-10-09

## QDR-004 — Compliance script scope

**Decision:** `compliance-check.sh` covers regulatory subject matter (POPIA, licensing, statutory tariffs, tenant isolation) as well as mechanical checks.
**Alternatives:** mechanical-only with a non-certification banner; broader advisory including regulatory items; no script, extend the risk register.
**Agent recommendation:** mechanical-only. **State: OVERRIDE.**
**Mitigation accepted by operator (QDR-013):** regulatory rows report `MANUAL_REQUIRED`, never `PASS`, and cannot affect the exit code.
**Date:** 2026-10-09

## QDR-005 — Nested file topology

**Decision:** Create nested files only for directories that actually exist and are substantial: `src/agent-core`, `src/backend`, `src/server`, `src/components`, `src/mcp`, `docs`, `docs/planning`, `functions`. No `src/AGENTS.md`; no invented `frontend/`, `backend/`, `services/`, `infra/`.
**Alternatives:** real dirs only; real dirs + a synthetic `backend/` scope for `server.ts`; deep tree inside `src/`.
**Agent recommendation:** real dirs only. **State: APPROVED.**
**Correction recorded:** the agent's initial premise that `src/backend`, `src/server`, `src/mcp` did not exist was **wrong** — a concurrent pass created them; verified by `ls` 2026-10-09.
**Date:** 2026-10-09

## QDR-006 — §19.14 duty 2 contradiction

**Decision:** Amend duty 2, which asserted "no separate orchestration protocol … should be invented", to name `INTERACTIVE_DECISION_PROTOCOL.md` as interview owner while keeping §11 and §18.1 as completion and plan-before-code owners.
**Agent recommendation:** amend. **State: APPROVED.**
**Date:** 2026-10-09

## QDR-007 — CI gating

**Decision:** Add `verify-doc-links.mjs` **and** `security-gate.sh` to the existing `validate` job; `compliance-check.sh` stays manual.
**Alternatives:** links only in CI; all three with compliance non-blocking; nothing in CI.
**Agent recommendation:** links only — CI already runs `gitleaks/gitleaks-action@v2`, so a second scan is redundant. **State: OVERRIDE** (belt-and-braces accepted deliberately).
**Rationale for choice:** an explicit in-repo scan exercises `.gitleaks.toml` and our own exit codes, so a misconfigured action version cannot silently stop scanning.
**Consequence recorded:** two secret gates can disagree; the workflow must say which one blocks.
**Date:** 2026-10-09

## QDR-008 — Loader-agnostic discovery

**Decision:** Root `AGENTS.md` carries the authoritative directory→file registry (§20.3), so discovery does not depend on any host auto-loading nested files.
**Alternatives:** root index + chain-walk; rely on native loading; collapse back to root-only.
**Agent recommendation:** root index. **State: APPROVED.**
**Evidence:** Codex walks `AGENTS.md` hierarchies; Claude Code auto-loads nested `CLAUDE.md`, not `AGENTS.md`; Copilot uses `applyTo` globs; other hosts unverified.
**Date:** 2026-10-09

## QDR-009 — Materiality threshold

**Decision:** The interview trigger is `AGENTS.md` §11's existing Tier 0/1/2 ladder; no second definition of "material" is introduced.
**Agent recommendation:** reuse §11. **State: APPROVED.**
**Date:** 2026-10-09

## QDR-010 — Where interview decisions are recorded

**Decision:** Create a new tracked register — this file — with a non-colliding `QDR-` family.
**Alternatives:** session note + promote to existing ADR trees; new tracked register; extend `docs/planning/13`/`14`.
**Agent recommendation:** session note + ADR promotion, to avoid opening a fourth ID-bearing register beside three colliding ADR trees. **State: OVERRIDE.**
**Mitigation:** `QDR-` avoids the occupied `DEC-` family; ownership is documented in §6 of the protocol and in `docs/DOCUMENTATION_MAP.md`.
**Residual uncertainty:** auditability improves, but register count grows — the drift this policy exists to prevent must be watched.
**Date:** 2026-10-09

## QDR-011 — Documentation exemption carve-out

**Decision:** Documentation edits stay exempt from the interview, **except** instruction files (`AGENTS.md` family, `.claude/rules/**`, `.github/instructions/**`, `.githooks/**`, CI workflows, `docs/engineering/**` governance), which are always Tier 2.
**Agent recommendation:** same carve-out. **State: APPROVED.**
**Rationale:** §17 classifies instruction files as executable governance; they have the largest blast radius and previously the weakest gate.
**Date:** 2026-10-09

## QDR-012 — Per-tool configuration disposition

**Decision:** `opencode.json` and `.codex/` are gitignored and remain machine-local; no per-tool config is committed. Question-tool names are documented, not configured.
**Alternatives:** gitignore both; delete both; commit them and amend §16.
**Agent recommendation:** gitignore. **State: APPROVED.**
**Date:** 2026-10-09

## QDR-013 — Compliance status model

**Decision:** `compliance-check.sh` emits `PASS|FAIL|SKIPPED|NOT_APPLICABLE|MANUAL_REQUIRED|BLOCKED`; only mechanical checks and missing prerequisites affect the exit code; a missing mandatory verifier is `BLOCKED` (exit 2), never a silent pass.
**Agent recommendation:** same. **State: APPROVED.**
**Verified:** clean run exits 0 with `STATUS: PASS (mechanical preconditions only; 6 item(s) still require human assessment)`; a broken verifier path yields `STATUS: BLOCKED`.
**Date:** 2026-10-09

## QDR-014 — Collision posture

**Decision:** Proceed and rewrite the whole instruction surface even though a concurrent agent was actively editing the same files (last write 14:25).
**Alternatives:** defects only; rewrite everything; hold and report.
**Agent recommendation:** defects only, with pre-edit copies preserved. **State: OVERRIDE.**
**Safety applied:** 13 untracked artifacts copied to `.ai-memory/evidence/2026-10-09-instruction-upgrade/` before rewriting; tracked files recoverable via git.
**Residual uncertainty:** a still-running concurrent pass can overwrite these edits; re-verify `AGENTS.md` §20 and the nested files before relying on them.
**Date:** 2026-10-09

---

## QDR-015 — SEO-005 rendering strategy

**Context:** every route is client-rendered (`index.html:116`, no SSR/prerender), so a non-JS crawler sees one homepage title and no body content on all 10 sitemap URLs.
**Decision:** Close it with **build-time prerender of the public routes** — a Vite build step rendering each public route to static HTML, leaving `/app/*` client-rendered.
**Alternatives:** build-time prerender; adopt Next.js/Angular SSR on App Hosting; selective crawler-only prerender; accept and document as risk.
**Agent recommendation:** build-time prerender. **State: APPROVED.**
**Why the others were rejected:** SSR/App Hosting reverses two documented decisions — root §12 (no Blaze upgrade, so no Cloud Run/App Hosting) and §19.5 (do not introduce Next.js from historical prose). Serving different HTML to Google than to users is a cloaking risk.
**Affected:** `vite.config.ts`, the build pipeline, CI. **This row records the strategy choice; it does not authorise the build change** — implementation is tracked separately and needs explicit approval.
**Date:** 2026-10-09

## QDR-016 — SEO-013 canonical host

**Decision:** `capewise.co.za` **is** the canonical origin. Keep all 10 `<loc>` values; do not rewrite the sitemap to `capewise-fd-dev.web.app`.
**Alternatives:** keep + probe + track; rewrite the 10 locs to web.app; park until host + TLS + redirect direction are decided together; fix only the tracking risk.
**Agent recommendation:** keep + probe. **State: APPROVED.**
**Probe result 2026-10-09 15:04 SAST — the finding is materially different from what was recorded:**
`dig +short capewise.co.za` → `41.185.8.50`; `http://` → `301` to `https://` (`nginx/1.20.1`);
`https://` → **`200`, 5436 bytes, `<title>Domain Hosted by 1-grid</title>`**, certificate
`CN=10-1.co.za`, SAN `DNS:10-1.co.za, DNS:www.10-1.co.za`, issuer Let's Encrypt `E8`.
So the domain is **not** "returning no response" — it resolves, answers, and serves a **parking page on a foreign TLS identity**. Positive control: `https://capewise-fd-dev.web.app/sitemap.xml` → `200 application/xml`, so the probe method is sound.
**Consequence:** the shipped sitemap currently advertises 10 URLs that return a third-party parking page behind a mismatched certificate. The remaining work is **Firebase Hosting custom-domain provisioning** (an infrastructure action requiring explicit authorization), not a sitemap edit.
**Date:** 2026-10-09

## QDR-017 — Stage the shipped SEO deliverables

**Decision:** Stage `public/sitemap.xml` and `robots.txt` without committing.
**Outcome: no action taken — the premise was stale.** Both files are already tracked and byte-identical to `HEAD`, committed in `8644beb` (2026-10-08, *"perf(a11y): land campaign wave…"*). Verified with `git ls-files -s`, `git cat-file -e HEAD:<path>` and `git diff HEAD --stat` (empty).
**Recorded deliberately:** the audit's "untracked deliverable, a clean-checkout rebuild silently reverts the fix" wording — and the "third instance of the pattern" framing built on it — is **withdrawn in place**, original evidence dated, not deleted (§19.14 duty 7).
**Lesson:** re-verify a finding's premise before spending an authorized action on it. The instruction was correctly given against a true-at-the-time record.
**Date:** 2026-10-09

## QDR-018 — OPT-003 / OPT-004 disposition

**OPT-003 (authenticated coverage):** operator supplies `QA_AUTH_EMAIL` / `QA_AUTH_PASSWORD` in the gitignored environment and runs `node scripts/qa/auth-session.mjs --login` locally. Credentials are **never** pasted into chat or committed; the harness is credential-blind by design (prints only paths and the landed pathname, exits 3 without them, refuses to sign up because that writes a real profile). Task stays open until a real session exists.
**OPT-004 (quiet-host re-baseline):** launch the gated baseline in the background rather than close it as host-limited — `perf-matrix.mjs --routes docs/performance/artifacts/routes-deployed.json --tag baseline-v2 --repeats 3 --require-landed 1 --quiet-timeout-ms 900000`. The OPT-001 quiet gate waits for load to drop and **aborts rather than publishing contended numbers**; load at launch was `8.22` on 12 cores.
**Alternatives considered:** close OPT-004 as NOT ACHIEVABLE on a shared host; defer to a scheduled idle window; unblock OPT-003 with an Auth-emulator fixture (rejected — emulator tokens, claims and rules differ, so it would measure a different system).
**State: APPROVED** (both halves).
**Date:** 2026-10-09
