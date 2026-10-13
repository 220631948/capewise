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

## QDR-019 — PBI-014 planning selection

**Decision:** select PBI-014 for read-only planning remediation; use queue §1.A as current priority and treat intake/alignment references to completed PBI-001/018/019 as stale. Queue listing is not implementation authorization.
**Alternatives offered:** use PBI-014 under this explicit planning exception; follow older intake entries instead.
**State: APPROVED.**
**Evidence:** queue #1 had no linked plan despite its NOW READY heading; user selected the planning interpretation on 2026-10-13.
**Residual uncertainty:** DoR and implementation dependencies remain unproven.
**Date:** 2026-10-13

## QDR-020 — PBI-014 tenant visibility and stage authority

**Decision:** preserve same-tenant deal reads and team activity; ordinary stage moves belong to the owner; tenant admins may reopen any terminal deal in their tenant; platform-admin actions are explicit and audited.
**Alternatives offered:** retain tenant visibility and scoped command authority; use the brief's owner-private model.
**State: APPROVED.**
**Evidence:** `firestore.rules:337-342` versus the historical stage brief §5/§3. Assignment alone is not stage authority. Field-level value/assignee/checklist and lifecycle design is Proposed in ADR-005, not approved by this answer.
**Date:** 2026-10-13

## QDR-021 — PBI-014 transition graph

**Decision:** adjacent forward/backward moves across active stages, explicit mark-lost from any active stage, `under_contract → closed`; closed/lost reject ordinary moves. Tenant/platform admin reopen targets negotiation with a trimmed reason of at least 10 characters.
**Alternatives offered:** explicit lost/reopen actions with active adjacency; rely on ordered-stage adjacency alone.
**State: APPROVED.**
**Evidence:** canonical ten stages and ordered helpers in `src/types/domain.ts:346-357,488-500`; the helpers are not the complete graph.
**Residual uncertainty:** command transaction/permission mechanics await architectural acceptance; checklist exceptions are governed by QDR-023/024.
**Date:** 2026-10-13

## QDR-022 — PBI-014 checklist and activity scope

**Decision:** include checklist gating and immutable activity for stage, value and assignee changes in PBI-014.
**Alternatives offered:** retain both tracked requirements; adopt the historical brief's stage-only scope.
**State: APPROVED.**
**Evidence:** canonical FEAT-COLL-001 FR-003/FR-005 versus historical brief §5.
**Implication:** generic client value/assignee writes cannot bypass activity; pricing, comments and PDF changes are separate scope.
**Date:** 2026-10-13

## QDR-023 — PBI-014 mandatory checklist attestations

**Decision:** require stable codes for zoning confirmed, rates evaluated and title deed inspected; all three must be verified, no waivers, missing items block. Applicable additional required items also block. Verification means analyst attestation, not automatic proof of statutory correctness.
**Alternatives offered:** all three verified/no waivers/missing blocks; tenant-admin waivers with audit reason; gate only existing generated gap items.
**State: APPROVED.**
**Evidence:** canonical FR-003, timestamp-ID gap generation in AddDealDialog and pending/verified/waived type in domain.ts.
**Residual uncertainty:** legacy records cannot be auto-attested or mapped from display titles; their treatment remains a review gate.
**Date:** 2026-10-13

## QDR-024 — PBI-014 gate coverage including reopen

**Decision:** the approved checklist gate applies to entry into due diligence or any later pipeline stage, including privileged reopen to negotiation. Targets below due diligence and marking lost remain allowed without that gate.
**Alternatives offered:** gate later stages/reopening too; gate only due-diligence entry and exempt reopening.
**State: APPROVED.**
**Rationale:** entry-only checking permits an incomplete terminal legacy deal to reopen beyond the gate. Missing/duplicate/waived requirements remain blocking.
**Date:** 2026-10-13

## QDR-025 — PBI-014 scoped documentation authorization

**Decision:** authorize the presented 16-document package: two feature specs; dated plan; Proposed ADR-005 and ADR index; this QDR register; specification 03/05/06 amendments; planning 03/05/09/11/13/14/15. Preserve PARTIAL maturity, expose implementation blockers and align queue complexity to the backlog's M.
**Alternatives offered:** APPROVE; REVISE; REJECT; STOP. **State: APPROVED.**
**Boundary:** no product source/test/dependency/schema/migration/infrastructure/deployment edits, live access, Git mutations or other file writes. ADR-005 is not accepted. Existing accepted records and unrelated concurrent work must be preserved.
**Approval baseline:** branch `feat/jules-automation-pipeline`, HEAD `39a78784dc6d084fe2626151cd7eb8345f840c2a`; target hashes matched before edits. Concurrent TenantInviteService work is outside this package.
**Residual uncertainty:** documentation approval permits conditional planning, not implementation or a declaration that dependencies are cleared.
**Date:** 2026-10-13
