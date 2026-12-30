<!--
FILE: docs/engineering/DECISION-RECORDS.md
PURPOSE: Tracked register of Tier 2 decisions settled through the Interactive Decision Protocol (QDR- family).
CANONICAL-FOR: Interview-derived decisions and their approval state. Not an ADR substitute.
LAST-VERIFIED: 2026-11-05 (QDR-130..137 commercial fulfilment trust lifecycle and PBI-051 prerequisite)
CHANGE NOTES:
  - 2026-11-05: Appended QDR-130..QDR-137 for the feature-unblocking interview: extend-until-fulfilled on seal-registration failure, first-download entitlement start, sectional-title containment with an isolated signed-in sandbox demo (unit selection only), PBI-051's validated-archive prerequisite, private order-scoped sealed-byte storage, verified-support guest recovery, and a retention-policy gate before release. Planning decisions only — no product code, route, migration, queue promotion, commit, or deploy.
  - 2026-10-26: Appended QDR-069..QDR-076 for the /app/map architecture and GIS spatial intelligence grilling interview: eager spatial invalidation & two-tier dirty staging, hybrid Turf.js/PostGIS EPSG:32734 metric buffer execution, buffer complexity caps, POPIA role-gated owner redaction, multi-tenant local state partitioning, Gemini SACPLAN Act 36 safe-harbor seals, and mobile gesture/WebGL context loss recovery.
  - 2026-10-26: Restored `QDR-064`/`QDR-065` after finding that this branch's register copy did not contain them while `14-SPECIFICATION-UPDATE-REGISTER.md` (SPEC-UPDATE-035) and `15-NEXT-WORK-QUEUE.md` already cited them — the rows were recovered verbatim from commit `815dae7` (not reachable from this branch), so no decision text was invented. Appended `QDR-066`..`QDR-068` for the PBI-038 prerequisite-engine interview: verdict/precedence/fail-closed coverage, statutory source + checklist provenance + audit boundary, and exposure/rollout/ledger disposition. Planning only — no product code, route, test, migration or queue promotion.
  - 2026-10-17: Recorded the approved complete internal sign-in return destination and its scoped browser evidence in QDR-061; recorded project evidence and unavailable-action boundaries in QDR-062..063.
  - 2026-10-16: appended `QDR-054`, which records that a second concurrent interview answered `QDR-051`'s buyer question the opposite way. `CONFLICT-023` is therefore open with three owner positions and no document was moved toward any of them; `CONFLICT-024` is closed because both sessions independently chose the stricter 3-orders + 12-conversations continuation gate. Ratified the `docs/data/gods-eye-view-provider-registry.md` licence correction as a one-off scope exception, not a precedent. Process defect flagged: concurrent sessions interviewing one owner and editing one Markdown set.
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

## QDR-026 — Portfolio interview R1 Q1

**Question:** Round 1 · Q1 — Who should buy the first approximately R200 CapeWise deliverable, and for what immediate job? This determines the sample report, evidence requirements and sales message.

**Selected by user:** Independent estate agent preparing a listing or mandate: a concise property source snapshot (Recommended, subject to reachable prospects).

**Alternatives offered, not selected:**

- Small investor comparing a shortlisted property: constraints and explicit assumptions for an initial go/no-go review.
- Town planner or architect triaging a client enquiry: source retrieval and an advisory planning evidence pack.
- Individual buyer before making an offer: a plain-language property context and due-diligence checklist.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-027 — Portfolio interview R1 Q2

**Question:** Round 1 · Q2 — What must the first paid report actually promise? Authoritative development rights and current rates need evidence beyond the existing calculation code; choosing them makes those prerequisites mandatory before sale.

**Selected by user:** Source-dated parcel/property facts, clearly bounded calculations, missing-data disclosures and next checks; no statutory clearance or certified valuation (Recommended).

**Alternatives offered, not selected:**

- Planning feasibility is essential: verified applicable zoning rules and constraints must be prerequisites, even if the first sale takes longer.
- Location intelligence only: amenities, access and neighbourhood context, leaving rates and planning rights out of the initial offer.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-028 — Portfolio interview R1 Q3

**Question:** Round 1 · Q3 — Which delivery model should the initial customer cohort validate? The current draft describes both automatic download and founder review before delivery, but a log event alone cannot hold a report for review.

**Selected by user:** Concierge: review every report before release, agree a turnaround, and use a separately approved low-cost payment method (Recommended).

**Alternatives offered, not selected:**

- Automated purchase and delivery: prioritize payment, entitlement and artifact-integrity engineering before accepting orders.
- Assisted preview first: show a tailored sample, agree the paid scope, then fulfill manually; slower per prospect but tests the offer before automation.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-029 — Portfolio interview R1 Q4

**Question:** Round 1 · Q4 — Which customer access can you actually use in the next two weeks? Please choose the closest answer or give a segment, approximate number of reachable prospects and channel. I will not contact anyone.

**Selected by user:** Warm introductions or existing professional contacts; use these for a small paid pilot (Recommended if available).

**Alternatives offered, not selected:**

- No warm contacts; founder-led, individually targeted outreach to local firms is feasible.
- An existing community, association or audience can provide introductions or opt-in enquiries.
- Customer outreach is not currently feasible; prioritize a sample and interview recruitment plan, keeping demand unvalidated.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-030 — Portfolio interview R2 Q1

**Question:** Round 2 · Q1 — What should make an agent choose CapeWise over an existing pay-per-property report? Lightstone advertises a R138 ex-VAT property report, so the R200 pilot needs a specific advantage rather than a low-price claim.

**Selected by user:** A readable Cape Town planning/source brief: identify the parcel, organise dated municipal evidence, explain gaps and give the agent's next verification steps (Recommended; demand still unvalidated).

**Alternatives offered, not selected:**

- A listing-preparation pack: location map, amenities and reusable client-facing property context, with less planning detail.
- A bespoke research service: answer one agreed property question using lawful sources, with the report format adapting to the enquiry.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-031 — Portfolio interview R2 Q2

**Question:** Round 2 · Q2 — What evidence must exist before a property qualifies for the paid pilot? An advisory label does not make an ambiguous parcel identity or a mostly empty report useful.

**Selected by user:** Require a defensible address-to-parcel match, a source-linked map/extent and at least one useful dated municipal fact; disclose optional gaps before purchase and decline unresolved identity (Recommended).

**Alternatives offered, not selected:**

- Also require current municipal zoning evidence for every order; decline or hold properties where it cannot be obtained.
- Agree a custom research question and minimum deliverable with each agent; accept missing parcel fields only when they do not prevent answering that agreed question.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-032 — Portfolio interview R2 Q3

**Question:** Round 2 · Q3 — How should the pilot handle rates calculations? The code's canonical coctFY2025() function is a legacy fiscal-year implementation, not proof of a property's current municipal liability.

**Selected by user:** Exclude estimated current rates from the initial offer; show a dated municipal valuation only when its roll/source matches, and point to official confirmation (Recommended).

**Alternatives offered, not selected:**

- Include an explicitly labelled FY2025 historical calculation, with its assumptions and a clear warning that it is not a current bill.
- Make current rates part of the paid promise, with applicable tariff year, category, rebates and legal/source review as prerequisites before sale.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-033 — Portfolio interview R2 Q4

**Question:** Round 2 · Q4 — What happens when source checks cannot support the agreed report after an enquiry? This defines the promise the agent sees and prevents UNKNOWN fields being sold as completed research.

**Selected by user:** Check eligibility before collecting payment; decline unsupported orders and offer a refund if a paid order later cannot meet its agreed minimum (Recommended).

**Alternatives offered, not selected:**

- Sell a clearly scoped research service whose fee covers documented investigation, including an inconclusive result; agree that outcome explicitly before payment.
- Offer a free limited preview first and quote only when a useful bespoke deliverable is identifiable; accept slower sales and more unpaid preparation.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-034 — Portfolio interview R3 Q1

**Question:** Round 3 · Q1 — What freshness promise should the pilot make? A source retrieved today may contain old data; a report date cannot establish that zoning or valuation information is current.

**Selected by user:** Check sources for each order; record retrieval date plus source publication/effective date where available, expose unknown age, and hold an order if stale evidence undermines its agreed purpose (Recommended).

**Alternatives offered, not selected:**

- Require a recent official extract or customer-supplied current document whenever zoning is included; accept extra lead time and possible separately agreed document costs.
- Limit the report to explicitly dated historical/source observations and next steps; make no currency promise beyond accurately recording when each source was consulted.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-035 — Portfolio interview R3 Q2

**Question:** Round 3 · Q2 — Who should perform the concierge review, and what should that review attest? Source matching is different from a professional planning opinion.

**Selected by user:** Founder checks identity, source matching, dates, arithmetic, missing-data wording and permitted reuse against a checklist; planning interpretations are referred to a qualified professional (Recommended).

**Alternatives offered, not selected:**

- Require an appropriately registered planning professional to review every report containing zoning information; cost and availability become launch prerequisites.
- Founder prepares the source brief and the purchasing professional signs off its intended use before release; keep CapeWise's attestation limited to compilation checks.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-036 — Portfolio interview R3 Q3

**Question:** Round 3 · Q3 — How much artifact verification is required for the first manually fulfilled orders? Current code looks up a stored seal record; it does not prove that a recipient's PDF bytes are unchanged or its facts are true.

**Selected by user:** Use a report/version ID, source appendix and privately retained delivered copy; defer public cryptographic-verification claims until their full contract is implemented and tested (Recommended).

**Alternatives offered, not selected:**

- Require a hash bound to the final PDF and source manifest before launch; budget the integrity workflow as a prerequisite while keeping factual assurance separate.
- Make a private review/verification service part of the concierge offer: recipients can ask CapeWise to confirm the delivered version, without an automated public verification claim.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-037 — Portfolio interview R3 Q4

**Question:** Round 3 · Q4 — Who may receive the paid brief? Agent-to-client sharing is a likely part of the listing job and affects branding, privacy and the report's permitted-use terms.

**Selected by user:** Purchasing agent and their clients for the named property; omit unnecessary personal owner data and keep delivery private, with public samples separately redacted (Recommended).

**Alternatives offered, not selected:**

- Purchaser's internal use only during the pilot; client redistribution requires a separate agreed scope.
- Allow broad redistribution of a deliberately public, privacy-minimised property brief; every included source and data field must support that use.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-038 — Portfolio interview R4 Q1

**Question:** Round 4 · Q1 — What should an agent do first in the pilot journey? Requiring an account or self-service checkout adds friction before you know whether this brief solves the listing job.

**Selected by user:** Make a private enquiry with a property reference and intended question; receive eligibility/scope confirmation before payment, without requiring a platform account (Recommended).

**Alternatives offered, not selected:**

- Use an existing CapeWise account and map to select the property, then request a concierge report.
- Start with a short founder-led demo and sample, then agree each order personally; fewer interface requirements but more selling time.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-039 — Portfolio interview R4 Q2

**Question:** Round 4 · Q2 — What deliverable format must work for an agent forwarding it to a client, including someone using a phone or assistive technology? Existing PDF generation alone does not prove an accessible reading experience.

**Selected by user:** A concise, readable PDF plus a structured text/email summary of findings, limitations and source links; maps have explanatory text (Recommended).

**Alternatives offered, not selected:**

- A browser-based report with accessible HTML as the primary artifact and optional PDF export; more implementation before self-service launch.
- A PDF-only pilot, with a text alternative supplied on request and explicit accessibility checks before delivery.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-040 — Portfolio interview R4 Q3

**Question:** Round 4 · Q3 — What role should AI have in producing the pilot report? The audited MCP path contains default property facts, so it cannot be treated as a verified source.

**Selected by user:** Keep AI optional for drafting plain-language explanations from an approved evidence bundle; founder checks every statement and the report must work without AI (Recommended).

**Alternatives offered, not selected:**

- Use no AI in the pilot; templates and manual source summaries establish a baseline before evaluating AI cost and errors.
- Make a cited interactive assistant part of the paid value; grounded answers, tenant isolation and unavailable-data behavior become additional launch gates.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-041 — Portfolio interview R4 Q4

**Question:** Round 4 · Q4 — If the paid pilot shows repeat demand, which direction should lead the NEXT portfolio? This prioritizes the longer-term plan without authorizing implementation or changing existing approved work.

**Selected by user:** Repeat agent workflows: faster evidence reuse, report version history, saved properties and simple client handoff; grow PermitWise after its source/legal gates (Recommended).

**Alternatives offered, not selected:**

- Planner/developer feasibility: prioritize PermitWise, massing and site assembly once authoritative rules and overlays are available.
- Team operations: prioritize CRM, shared workspaces, auditability and branded reports for small agencies.
- Developer distribution: prioritize external API/MCP access and integrations once source truth, security, licensing and metering are proven.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-042 — Portfolio interview R5 Q1

**Question:** Round 5 · Q1 — What price should the first standard pilot offer test? This is a willingness-to-pay experiment, not a validated price or approval to collect money. The total payable and applicable tax treatment must be stated accurately.

**Selected by user:** R200 total payable for one agreed standard brief; no automatic subscription or upsell commitment (Recommended).

**Alternatives offered, not selected:**

- R199 total payable for the standard brief, retaining the existing draft's psychological-price hypothesis.
- Quote within R195–R250 after eligibility and scope review; more flexibility, but harder to compare willingness to pay across orders.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-043 — Portfolio interview R5 Q2

**Question:** Round 5 · Q2 — What delivery commitment can the pilot make? The clock should start only after eligibility, scope and payment are confirmed, and an unavailable source must trigger communication rather than silent delay.

**Selected by user:** Agree a deadline per order, with two business days as the proposed standard; cap accepted orders to actual founder capacity (Recommended).

**Alternatives offered, not selected:**

- Promise one business day for qualifying properties; prioritize speed and decline cases that need more research.
- Use a bespoke quoted deadline for every order, with no standard turnaround until the first cohort establishes delivery time.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-044 — Portfolio interview R5 Q3

**Question:** Round 5 · Q3 — What evidence should unlock further automation or product expansion? One payment satisfies the first-revenue milestone but does not establish repeat demand or viable economics.

**Selected by user:** First gate: independent customer, confirmed payment, promised delivery, feedback and recorded costs. Expansion also needs a repeat-use signal, stable QA and measured contribution (Recommended).

**Alternatives offered, not selected:**

- Treat the first legitimate paid and delivered order as sufficient to start automating the same workflow; continue measuring economics during development.
- Require a small repeat-paying cohort and fully costed delivery before further product engineering; slower expansion with stronger evidence.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-045 — Portfolio interview R5 Q4

**Question:** Round 5 · Q4 — How should we evaluate the real cost of the concierge offer? R0 data access excludes founder time, selling, review, retries, payment fees, refunds and support.

**Selected by user:** Record cash costs and time by activity separately, then choose a sustainable labour-cost ceiling after the first orders; do not claim profitability yet (Recommended).

**Alternatives offered, not selected:**

- Set a hard one-hour total preparation/review target per standard report; decline or re-quote work that cannot fit.
- Treat early reports as deliberately subsidised customer research with a fixed cohort cap, then stop and reprice before accepting more orders.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-046 — Portfolio interview R6 Q1

**Question:** Round 6 · Q1 — How broad should the proposed documentation upgrade be? The audit covers 27 distinct FEAT IDs, two supporting COM/REV documents and one already-superseded historical brief.

**Selected by user:** Reconcile all 27 canonical FEAT documents and COM/REV support in controlled batches: correct maturity claims, add missing acceptance/dependency controls and align priorities; preserve the superseded brief's history (Recommended).

**Alternatives offered, not selected:**

- Fully enrich the commercial/reporting foundation first; retain the complete inventory and specific proposed amendments for other domains without editing those specs yet.
- Prepare only the portfolio audit, decision record and first-customer plan now; postpone feature-spec edits until a sample has been reviewed with prospective agents.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-047 — Portfolio interview R6 Q2

**Question:** Round 6 · Q2 — Should the final approval proposal include corrections to the existing R200 plan and MCP research outside docs/features and docs/planning? The current plan falsely claims execution approval, and its research document uses the already-allocated RES-022 ID. No RES-026 reference was found in the research/planning registries checked.

**Selected by user:** Include named corrections to docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md, a preserved supersession notice in docs/research/RES-022-open-free-geo-mcp-evaluation.md, and a new RES-026-open-free-geo-mcp-evaluation.md; keep implementation unapproved (Recommended).

**Alternatives offered, not selected:**

- Keep plans/research read-only; include their exact proposed corrections in the approved planning documents for a separate later authorization.
- Limit the next write proposal strictly to docs/features and docs/planning; flag the inherited plan/research defects as unresolved.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-048 — Portfolio interview R6 Q3

**Question:** Round 6 · Q3 — How should the requested project-local agents and skills fit this pass? Three relevant skills already exist, while inherited agent drafts contain assumptions that need repair. Your master prompt prohibits automatic agent/skill authoring.

**Selected by user:** Audit and document the reuse/repair requirements, preserve existing definitions, and defer agent/skill writes to a separately named approval package after the commercial workflow is proven (Recommended).

**Alternatives offered, not selected:**

- Include an exact Markdown-only repair proposal for the existing three skills and two canonical agent drafts in the final approval request; no installation, registration, execution or settings changes.
- Leave agent/skill infrastructure out of this documentation pass entirely and record it as deferred work.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-049 — Portfolio interview R6 Q4

**Question:** Round 6 · Q4 — Who owns the existing uncommitted R200 documentation drafts? The dirty files include COMM-002, REP-001, VAL-001, planning 13/14/15, the R200 plan and MCP research. AGENTS.md §18.3–18.4 and your master prompt require preserving and coordinating existing work before overlapping edits.

**Selected by user:** Hand those documentation drafts over to you for reconciliation after I approve the exact edit plan; preserve unrelated landing changes and all history (Recommended if no other writer is active).

**Alternatives offered, not selected:**

- Another agent is editing some of those documents; prepare the proposal but wait for a file-specific handover before applying overlapping changes.
- Keep every pre-existing dirty document untouched; propose patches for those files and apply only separately approved changes to uncontested files.

**State:** APPROVED product/documentation intent, actual individual answer on 2026-10-15; not agent-delegated.
**Rationale/evidence:** the question above states the trade-off; [COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) and the [conditional R200 plan](../plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md) record the bounded consequence.
**Residual uncertainty:** demand, operating capacity, source/reuse suitability, professional interpretation and live payment remain unverified where applicable. Architecture/ADRs and implementation authority are unchanged.
**Date:** 2026-10-15

## QDR-050 — Exact portfolio documentation authorization

**Decision / actual reply:** `continue. go ggo go!` after the final exact 50-path Feature Portfolio Upgrade Proposal. APPROVED for that named Markdown package: all 30 feature documents, numbered planning 00–15, the existing R200 plan, old MCP research supersession, new RES-026 research and this append-only decision record. Round 6 Q4 explicitly handed over the existing dirty documentation drafts for reconciliation.
**Alternatives:** approve the proposed package, revise its scope, or reject/hold it. This reply approves documentation only; it does not individually ratify an ADR or architecture.
**Boundary:** no source/tests/config/settings/agent/skill writes, contact, payments, installations, provisioning, deployment or Git mutations. Preserve unrelated landing work, protected documents and history. Canonical specifications/product registry/accepted ADR amendments remain propose-only in Document 14.
**Baseline:** branch `feat/permitwise-pbi027`, HEAD `f8aba7617b02dd39573938eab4ad14bb5de2eabe`; existing target snapshots and content hashes captured before edits. Documentation plan changes remain subject to conflict detection.
**Date:** 2026-10-15


## QDR-051 — First-buyer conflict arbitration (2026-10-16)

**Question:** The two interview records name different first buyers. Which should govern the R200 pilot and its next documentation pass? The recorded offer remains source compilation, with legal and dataset permissions unresolved for either buyer.
**Selected by user:** Keep both as research candidates; select a buyer only after discovery evidence.
**Alternatives offered, not selected:** Keep independent estate agents preparing a listing or mandate, as selected in this chat; switch to SACPLAN-registered planners or small planning consultancies, as recorded in the other session.
**Consequence:** QDR-026's estate-agent selection is superseded for future work. Neither segment is selected for launch; CONFLICT-023 is arbitrated by retaining both for research. This records the owner's decision, not evidence of demand, legal clearance, outreach approval or a new documentation-write package.
**Date:** 2026-10-16

## QDR-052 — Further wedge documentation continuation gate (2026-10-16)

**Question:** Which evidence threshold should govern further wedge work? No customer payment or delivery has been demonstrated in this task.
**Selected by user:** Also require 3 paid-and-delivered orders plus 12 logged conversations before further wedge documentation; pause it if unmet.
**Alternatives offered, not selected:** Keep one genuine paid-and-delivered order as the first milestone and require repeat-use, stable QA and contribution before expansion; treat 3 orders plus 12 conversations as a proposed target and decide a stop rule after discovery.
**Consequence:** The first individual paid delivery remains a milestone, but further wedge specification/plan authoring is PAUSED until evidence of all three genuine paid-and-delivered orders and twelve logged conversations exists. That evidence is absent from this task. Existing repeat-use/QA/contribution and legal/source/privacy/payment gates remain. No customer contact, charging, operation, code or agent/skill change is authorized. CONFLICT-024 is arbitrated by this stricter continuation condition. Independent read-only validation and the non-wedge portfolio checks may finish; the wedge documents are not silently rewritten after this pause.
**Date:** 2026-10-16


## QDR-053 — Factual corrections may resume; expansion gate retained (2026-10-16)

**Question:** QDR-052 explicitly pauses further wedge documentation until three paid deliveries and twelve conversations. How should your new “go” apply to the remaining Markdown corrections?
**Selected by user:** Allow factual corrections and decision synchronization now; keep the evidence gate for new wedge features, expanded specs and automation (Recommended).
**Alternatives offered, not selected:** Keep the existing pause unchanged and finish only non-wedge corrections/read-only review; replace the pause and authorize the remaining documentation package while retaining operating/implementation gates.
**Consequence:** Existing approved Markdown paths may receive factual corrections and synchronization of actual decisions. QDR-052's three genuine paid-and-delivered orders plus twelve logged conversations still gate new wedge features, expanded specifications and automation. QDR-051 still keeps both buyer groups as research candidates. This does not authorize customer contact, charging, operation, code/configuration changes, new files outside the approved package or overlapping another writer. The separate question about nine externally changed targets is pending; those remain held until ownership is established.
**Date:** 2026-10-16

## QDR-054 — Second concurrent session answered QDR-051's buyer question differently (CONTRADICTION, unresolved)

**Question:** In a parallel interview on 2026-10-16 the same owner was again asked which segment is the R200 brief's first customer. This row exists because the answer differs from QDR-051 and **neither position may be treated as settled while both stand.**
**Selected by user:** "Estate agents (what the repo says today)" — keep `FEAT-COMM-002` §1, `PBI-039` and the conditional plan as written.
**Alternatives offered, not selected:** SACPLAN-registered planners / small planning consultancies (also selected earlier in that same session-line against `CONFLICT-023`); both segments under one offer; neither until discovery evidence arrives.
**Contradiction:** QDR-051 selected "keep both as research candidates; select a buyer only after discovery evidence" and stated that this **supersedes** the estate-agent choice for future work. QDR-054 re-selects the estate agent as the governing segment. Two mutually exclusive owner positions, taken minutes apart in sessions that could not see each other.
**Consequence:** `CONFLICT-023` remains **OPEN**. No document was rewritten toward either answer, and no offer copy, price or outreach message may be produced from either position until the owner arbitrates once, in one session, with both records visible. The disambiguating question is whether "estate agents" means *governs the documented offer now* (which contradicts QDR-051) or merely *the least-wrong default while discovery runs* (which does not).
**Corroborations from this session (no amendment implied):** the `docs/data/gods-eye-view-provider-registry.md` licence correction was ratified as an accepted scope exception under QDR-053's factual-correction allowance; the 3-paid-orders + 12-conversations continuation gate was independently chosen here too, confirming QDR-052; and the next action selected was the 12 discovery conversations with the `RES-027` legal opinion commissioned in parallel, consistent with the QDR-052/053 documentation pause.
**Process defect (owner action needed):** two concurrent sessions are interviewing the same owner and editing the same Markdown, producing contradictory QDR rows while each sees the other's edits as unexplained external changes — root `AGENTS.md` §18.4 Collision Rule and §21.5, `docs/AGENTS.md` §Forbidden. Close one session and reconcile the "externally changed targets" set against the actual dirty tree before either continues writing.
**Date:** 2026-10-16


## QDR-055 — Buyer conflict arbitration after QDR-054 (2026-10-16)

**Question:** Which buyer decision should govern the R200 documents? QDR-051 keeps both groups as research candidates. QDR-054 records estate agents as the current documented segment and says to hold buyer-specific edits until the conflict is resolved.
**Selected by user:** Keep both groups as research candidates; select after discovery (QDR-051).
**Alternative recorded in QDR-054, not selected:** Estate agents as the current documented segment, with planners as an alternative.
**Consequence:** QDR-055 resolves `CONFLICT-023` in favour of the QDR-051 research posture. No first buyer is selected before discovery. Future buyer-facing copy must preserve both candidates and must not present agents as the selected buyer. This does not authorize contact, publication, pricing to customers, charging, pilot operation, professional advice or code/agent work. QDR-052/053 continue to hold new wedge features, expanded specifications and automation until three genuine paid-and-delivered orders plus twelve logged conversations are evidenced.
**Date:** 2026-10-16

## QDR-056 — BINDING arbitration of CONFLICT-023: estate agents govern (2026-10-16)

**Question:** Owner instruction in the current session: "Provide a binding decision for CONFLICT-023 regarding the estate agents," with the standing-practice clarification that "i always allows parellel different agents to tackle the same task so the smae agent can sometimes edit the same files." `QDR-055` had just resolved `CONFLICT-023` the opposite way — keep both segments, select nothing before discovery.
**Decision (binding):** **Independent Cape Town estate agents preparing a listing or mandate are the first and governing segment** for the R200 brief. `FEAT-COMM-002` §1, `PBI-039`, the `15-NEXT-WORK-QUEUE.md` row and the conditional plan's agent-anchored wording stand and are **not** neutralised into a two-audience hedge. SACPLAN-registered planners are retained as a documented **research alternative**, not a co-primary buyer.
**Precedence basis:** root `AGENTS.md` §2 layer 1 — a direct, explicit owner instruction in the current session outranks every other artifact, including a QDR written minutes earlier by a parallel session. Where two owner answers conflict, the later one governs and the earlier row is annotated as superseded **in place**, never deleted (`docs/AGENT_DOCUMENTATION_RULES.md` — preserve approved decisions and history; `docs/AGENTS.md` archive-not-delete).
**Supersession:** the "select only after discovery" posture of `QDR-051`/`QDR-055` is superseded **for the documented offer only**. Their evidence discipline survives intact: discovery still has to prove willingness to pay, and `QDR-052`'s gate of three genuine paid-and-delivered orders plus twelve logged conversations still holds new wedge features, expanded specs and automation. What changes is that documents may now name the agent as the buyer instead of hedging.
**Collision rule adopted (the durable part):** concurrent sessions editing the same files is **intended owner practice, not a defect**, so a contradictory QDR is no longer a stop condition in this repo. Operating rule for every agent here: (1) re-read the target file immediately before writing, because another session may have landed the same scope; (2) extend the newest owner answer forward and never revert or silently overwrite another session's record; (3) on conflict, the newest explicit owner decision governs and the earlier row is marked superseded with this QDR cited.
**Consequences and honest limits:** naming agents does not manufacture demand, and this segment has the cheapest incumbents found — a Lightstone single-shot at **R138 excl VAT** (`SRC-050`) and **PropStats free to IEASA members**. The brief therefore has to earn R200 on what neither delivers: defensible parcel match, source-linked map/extent, dated municipal facts with visible gaps, and wording an agent can safely repeat to a client. Because agents relay content onward, `RES-027`'s wording discipline binds **harder** here, not less — no "compliant", no "what you can build", no implied planning advice; the artifact stays a named-source compilation. `RES-027` and `RES-028` remain blockers on publishing any offer or price, regardless of segment. `CONFLICT-024` is unchanged.
**Date:** 2026-10-16


## QDR-057 — Current buyer arbitration after QDR-056 (2026-10-16)

**Question:** Which buyer decision should I treat as final across the CapeWise documents? In this conversation you twice chose both groups as research candidates; QDR-056 in another session selects estate agents as the current documented segment.
**Selected by user:** Keep both groups as research candidates; select after discovery (QDR-051/QDR-055).
**Alternative, not selected:** Estate agents as the current documented segment, with registered planners retained as an alternative (QDR-056).
**Resolution:** QDR-057 supersedes QDR-056 for the documented buyer choice. Estate agents and registered planners/small consultancies remain research candidates; neither is selected now. Preserve QDR-056 as session history. QDR-052/053's three genuine paid-and-delivered orders plus twelve logged conversations still gate new wedge features, expanded specifications and automation. This answer does not evidence demand or authorize outreach, publication, pricing to customers, charging, operation, professional advice or runtime changes.
**Date:** 2026-10-16


## QDR-058 — Final buyer arbitration after QDR-056 (2026-10-16)

**Question:** Which buyer decision should I treat as final across the CapeWise documents? In this conversation you twice chose both groups as research candidates; QDR-056 in another session selects estate agents as the current documented segment.
**Selected by user:** Keep both groups as research candidates; select after discovery (QDR-051/QDR-055).
**Alternative, not selected:** Independent Cape Town estate agents as the first and governing segment (QDR-056); retain planners only as a research alternative.
**Resolution:** QDR-058 confirms the current buyer posture from QDR-051/055: estate agents and SACPLAN-registered planners/small consultancies remain research candidates; no first buyer is selected before discovery. QDR-056 is preserved as conflicting parallel-session history and is superseded for current buyer wording. QDR-052/053 remain in force: three genuine paid-and-delivered orders plus twelve logged conversations precede new wedge features, expanded specifications and automation. This does not establish demand or authorize contact, publication, charging, operation, legal advice or runtime changes.
**Date:** 2026-10-16

## QDR-059 — TERMINAL arbitration of CONFLICT-023: estate agents govern (2026-10-16)

**Question:** Owner instruction received in the QDR-056 session, after QDR-057/058 were written: "Provide a binding decision for CONFLICT-023 regarding the estate agents," plus "remember that i always allows parellel different agents to tackle the same task so the smae agent can sometimes edit the same files."
**Decision (binding, terminal for this question):** **Independent Cape Town estate agents preparing a listing or mandate are the first and governing segment.** Registered planners and small planning consultancies remain a documented research alternative, not a co-primary audience. Segment-dependent wording in `FEAT-COMM-002` §1, `PBI-039`, `PBI-040`, the `15-NEXT-WORK-QUEUE.md` row, the conditional plan and the planning-suite reconciliation paragraphs now names agents as the buyer.
**Contradiction acknowledged, not concealed:** `QDR-057` and `QDR-058`, written in another concurrent window the same day, answered "which buyer decision is final?" with "keep both groups as research candidates; select after discovery" — and both explicitly list estate-agents-as-governing as the alternative *not selected*. `QDR-051`/`QDR-055` hold the same deferral. All four records are retained verbatim as owner decision history; nothing was deleted or rewritten to make this outcome look uncontested.
**Why this one governs:** (1) root `AGENTS.md` §2 layer 1 — a direct explicit owner instruction in the current session outranks every other artifact, including a QDR; (2) it is the newest explicit owner answer, and the collision rule the owner adopted in the same instruction (`QDR-056`) is that parallel sessions are normal practice and the newest explicit answer prevails; (3) the phrasing was imperative ("provide a binding decision"), not exploratory. **Confidence:** the instruction is the owner's and is not in question; the *reading* that it selects agents — rather than asking for a recommendation about the agent option — is an **INFERENCE**, recorded as such with a revert path below.
**Consequence:** `CONFLICT-023` is **CLOSED**. A session reading `QDR-057`/`QDR-058` must treat `QDR-059` as terminal for segment selection and must not reinstate the deferral without a fresh owner instruction. If the owner answers differently in any window from here, the newest-dated QDR governs and the earlier one is annotated, never removed.
**Revert path if the reading is wrong:** restore deferral wording in the ten places touched — `docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md` (§1 and Document Control), `docs/planning/05-PRODUCT-BACKLOG.md` (`PBI-039` Buyer line + header note), `docs/planning/15-NEXT-WORK-QUEUE.md` (`PBI-039` row title + header note), `docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md` (§2 buyer paragraph), `docs/planning/01`/`13`/`14` conflict rows, and the identical reconciliation sentence in planning `00`, `02`, `03`, `04`, `06`, `08`, `09`, `10`; then record a superseding QDR. **No code, customer contact or payment state depends on this choice** — the offer stays unpublishable behind `RES-027`/`RES-028` either way, which is why the risk of this inference is wording churn and not an irreversible action.
**What does not change:** selection creates no demand evidence. `ASM-002`/`RES-011` remain `UNVALIDATED`; the Lightstone single-shot at **R138 excl VAT** and PropStats free-to-members are the incumbents this brief must differentiate against (`SRC-050`). `RES-027` and `RES-028` still block publishing any offer, price or outreach regardless of buyer. `QDR-052`'s three-paid-orders-plus-twelve-conversations gate still holds new wedge features, expanded specifications and automation. Choosing the agent relay-audience tightens the wording boundary rather than loosening it, because the buyer passes the content on to a client.
**Date:** 2026-10-16

## QDR-060 — Current-task buyer arbitration after QDR-059 (2026-10-16)

**Question:** The owner was asked in this task whether to keep both buyer groups as research candidates or designate estate agents as the first buyer.

**Owner answer:** "Keep both groups as research candidates; select after discovery (QDR-051/QDR-055)."

**Resolution:** For the current documentation package, both independent estate agents preparing a listing/mandate and registered planners/small consultancies remain research candidates. Select a first buyer only after discovery evidence. This current-task answer supersedes QDR-059's separate-session selection for this package; QDR-059 remains preserved as concurrent-session decision history. QDR-052/053 still require three genuine paid-and-delivered orders plus twelve logged conversations before new wedge features, expanded specifications or automation. No demand, legal clearance, offer publication, contact, charge or operation is inferred or authorized.


## QDR-061 — Preserve the complete internal sign-in destination (2026-10-17)

**Question:** After sign-in, how should CapeWise recover an interrupted workflow when the saved destination includes query parameters or a hash?
**Selected by user:** Restore the full internal URL: path, query, and hash (Recommended).
**Alternatives offered, not selected:** Always open `/app/map` and restore saved map preferences; open the role dashboard and let the user resume manually.
**Rationale:** Preserve the original object, filter, and anchor context instead of discarding URL state. Existing authentication, tenancy, and operation authorization checks continue to govern the destination.
**Scope and approval:** Approved for the sign-in return-navigation behavior in `src/pages/SignInPage.tsx`; no authentication-policy, role, tenant-isolation, production-data, or Git-history change is authorized by this answer.
**Verification:** Browser sign-in from `/app/projects?view=grid#project-list` returned to that complete URL on 2026-10-17. The return-path filter rejects absolute, protocol-relative, and backslash-containing paths in source; adversarial browser state tests are still pending.
**Remaining uncertainty:** Route-specific consumption of query parameters and hashes requires the ongoing route QA; preserving URL state does not prove every destination consumes it.


## QDR-062 — New projects contain only real project evidence (2026-10-17)

**Question:** How should a new project begin when the page currently injects verified property examples?
**Selected by user:** Start empty; use only real project evidence.
**Alternative offered, not selected:** A separate, clearly labeled example workspace excluded from publishing.
**Scope and approval:** The browser-QA repair in `src/pages/app/ProjectDetailPage.tsx`; preserve actual uploaded media and existing access rules. No new persistence model or authorization policy is approved.
**Verification:** The QA-owned project shows no synthetic findings. A persisted emulator media fixture appears as uploaded and unverified after refresh. Unsupported finding/report controls are disabled and no sample parcel preview renders. Browser storage upload remains unverified.
**Remaining uncertainty:** Complete parcel-bound evidence verification and report publication require a separately designed and validated workflow.


## QDR-063 — Unsupported project verification and reports remain unavailable (2026-10-17)

**Question:** Without a real parcel and persisted verification records, should the repair block finding synthesis, report preview/sealing, and automatic verification claims?
**Selected by user:** Block unsupported verification/report actions; preserve uploads.
**Alternative offered, not selected:** Implement the complete persisted parcel/evidence/report workflow in this task.
**Scope and approval:** The browser-QA repair in `src/pages/app/ProjectDetailPage.tsx`; preserve actual uploaded media and existing access rules. No new persistence model or authorization policy is approved.
**Verification:** The QA-owned project shows no synthetic findings. A persisted emulator media fixture appears as uploaded and unverified after refresh. Unsupported finding/report controls are disabled and no sample parcel preview renders. Browser storage upload remains unverified.
**Remaining uncertainty:** Complete parcel-bound evidence verification and report publication require a separately designed and validated workflow.


## QDR-064 — PBI-029 queue/dependency readiness conflict (2026-10-19)

**Question:** How should discovery treat PBI-029's NOW READY status given its listed PBI-028 dependency and unresolved Proposed ADR-0025?
**Selected by user:** “Treat as blocked (Recommended).” Honor the explicit prerequisite and feature/ADR evidence; no eligible NOW READY task remains until reconciled.
**Alternatives offered, not selected:** Treat it as planning-eligible despite implementation prerequisites; or accept the queue promotion and report the contradictions as later risks.
**Evidence:** [Queue](../planning/15-NEXT-WORK-QUEUE.md), [task protocol §2](../planning/AGENT_TASK_PROTOCOL.md), [FEAT-PERM-002](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md), and Proposed ADR-0025. Source inspection and independent read-only review found no alternative NOW READY candidate; queue status did not establish execution approval.
**Scope:** This answer settles the blocked interpretation. It did not by itself approve file writes or implementation. P0/52 priority is retained.
**Remaining uncertainty:** PBI-028 prerequisites, authoritative evidence, legal applicability, scoring acceptance and concrete contracts remain open in conditional-plan Task 0.

## QDR-065 — Five-file PBI-029 documentation reconciliation (2026-10-19)

**Proposal:** Apply the agent-recommended documentation package, including a planning-remediation exception for blocked PBI-029, while retaining its blocked implementation status and P0 priority.
**User approval:** “proceed with agent recommended.” This followed the exact five-file approval package and authorizes that package only.
**Approved targets and changes:**

| Target | Authorized change |
|---|---|
| PBI-029 plan (`docs/plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md` — present on `feat/pbi029-massing-and-feasibility-dossier`, not on this branch) | Conditional status, Task 0 owner/evidence gates, source-backed current state, ordered future steps, acceptance/test traceability, slim header and four portable-link repairs. |
| [Product backlog](../planning/05-PRODUCT-BACKLOG.md) | BLOCKED disposition, retained P0/52, unresolved dependency and proposal boundaries. |
| [Next-work queue](../planning/15-NEXT-WORK-QUEUE.md) | Withdraw NOW READY promotion; retain the task in BLOCKED and synchronize its later-queue reference. |
| [Specification update register](../planning/14-SPECIFICATION-UPDATE-REGISTER.md) | SPEC-UPDATE-035 records the approved correction, evidence and remaining gates. |
| This decision register | Record QDR-064 and this scoped approval; preserve earlier decisions. |

**Excluded:** Product code/tests/configuration/infrastructure, migrations, deployment, Git mutations, feature-specification edits, ADR edits/acceptance, numeric caps, statutory classifications, evidence wire labels and a new API route. The existing traceability matrix remains unchanged because the feature-to-PBI mapping already exists; requirements-to-future-proof mapping lives in the conditional plan.
**Validation boundary:** Compare the five targets with the approval baseline and preserve unrelated dirty/untracked source. Re-run documentation links and independently review consistency/coverage; actual results belong to SPEC-UPDATE-035. No product runtime, legal or deployed acceptance follows from documentation approval.


## QDR-066 — PBI-038 verdict model, precedence and fail-closed coverage (2026-10-26)

**Question:** For the Consent Use & Rezoning Prerequisite Engine, what may the engine assert when classification is contested, scale is unknown, or the zone is outside the schedule it holds?
**Selected by user:** One `primaryVerdict` (most onerous applicable pathway) plus `pathways[]`; precedence `REZONING_REQUIRED` > `CONSENT_REQUIRED` > `DEPARTURE_REQUIRED` > `ADDITIONAL_USE` > `PRIMARY_RIGHT`; unsupported zones and unresolvable intents return `INSUFFICIENT_EVIDENCE`; a required-but-missing scale returns `AMBIGUOUS` with `CONDITION_ASSESSMENT_REQUIRED`; §42(b) stays use-level only and numeric deltas remain `PBI-027`.
**Alternatives offered, not selected:** A single flat verdict with no pathway list; falling through to `REZONING_REQUIRED` for unknown zones or uses (the current `matchLandUseIntent` behaviour at `dms2015RulesMatrix.ts:842-910`); computing numeric departures inside this engine.
**Rationale:** A flat verdict hides a second required approval, and the current rezoning fallthrough turns "unknown" into a false finding. Coverage is 12 zones (`DMS_2015_RULES_MATRIX`), so anything outside them must be visibly unsupported.
**Scope and approval:** Planning decisions recorded in `PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE` only. No product code, route, test, configuration, migration or queue promotion is authorized. Canonical machine value stays `CONSENT_REQUIRED`; `CONSENT_USE_REQUIRED` is a display synonym.
**Remaining uncertainty:** Whether any covered row survives the 2026 amendment diff (G-0.1) and the per-zone schedule review (G-0.2); the current matrix is unreviewed against the gazetted scheme.

## QDR-067 — PBI-038 statutory source, checklist provenance and audit boundary (2026-10-26)

**Question:** Where should the engine read its statutory rules from, how should the submission checklist be governed, and where should use be audited?
**Selected by user:** Versioned in-memory `DMS_2015_RULES_MATRIX` behind a `DmsScheduleRepository` adapter (a documented deviation from `FEAT-PERM-001` §8.2's `dms_zoning_schedules`, which exists in no code or migration); a curated citation-backed checklist marked `CURATED_UNVERIFIED` until Task 0 legal review, with no dossier export consuming it before then; dual structured citations (`applicationType` + `schemeReference`) each carrying `statutoryVersion`, `sourceRef`, `retrievedAt`; independent curated fixtures plus a drift check against the matrix; the route stays stateless with a `correlationId`, and audit happens at the dossier/export boundary through the existing `AuditLogService`.
**Alternatives offered, not selected:** Writing a Drizzle migration for `dms_zoning_schedules` now; returning checklist items without provenance; writing an audit row on every classification read; reusing the client's badge text as the test oracle.
**Rationale:** No `dms_zoning_schedules` table exists in `src/db` or Drizzle configuration (verified by search, 2026-10-26), so the documented deviation is honest rather than a silent inconsistency. `RISK-019` means the schedule generation must be visible to callers, and `RISK-012` means divergent schedules are already a live hazard.
**Scope and approval:** Same planning artifact only. `RES-022` remains `RESEARCH_REQUIRED`; `ADR-0017` remains Proposed and is not ratified by this decision. No statutory text, checklist content or schedule row is certified by this answer.
**Remaining uncertainty:** Legal adequacy of the checklist (G-0.3), and whether the 2026 amendment changes the version tag the citations carry (G-0.1, re-verification trigger 2026-12-01).

## QDR-068 — PBI-038 exposure, rollout and ledger disposition (2026-10-26)

**Question:** Who may call the prerequisite engine, how does the drawer use it, and what happens to the queue row now that a plan exists?
**Selected by user:** Authenticated-only route (`planningLimiter` + `requireAuth({ structuredErrors: true })`), with the existing guest `GET zoning-feasibility` surface untouched; `PermitRightsMatrixView` calls the route for authenticated users with a ≥300 ms debounce and explicit handling of the ten UI states, while guests keep the local matrix; server flag `PERMITWISE_PREREQUISITE_ENGINE_ENABLED` defaults off and returns `503 FEATURE_DISABLED`; no Drizzle migration, no by-law watcher (`PBI-035`), no numeric departure engine (`PBI-027`), no paid entitlement integration; `PBI-038` stays `BLOCKED` with the plan linked and the Task 0 gates listed.
**Alternatives offered, not selected:** Exposing the engine on the existing guest route; promoting `PBI-038` to `NOW READY` because a plan now exists; leaving the drawer on the client-side matcher after the route lands.
**Rationale:** Consent/additional schedules are already behind auth (`FEAT-PERM-001` §9), and a newly authored plan is not an approved implementation (`AGENTS.md` §21.1). The flag keeps an unverified statutory surface out of production while the gates close.
**Scope and approval:** Plan-only disposition. No implementation authorization, no environment change, no deployment, no queue promotion. Promotion requires closed gates plus an explicit owner instruction naming the Plan ID.
**Remaining uncertainty:** Whether the flag-off path leaves a dead route in production for long enough to drift from the contract; the plan pins it with a `503` contract test. Client-side and server-side verdicts will diverge for guests by design until the guest surface is separately reviewed.

## QDR-069 — Spatial Data Caching, Reconnect and Invalidation Strategy (2026-10-26)

**Question:** When the GIS map client reconnects after a network drop or CoCT portal outage, how should cached cadastre geometries and statutory valuation data in IndexedDB be reconciled to prevent canvas redraw interruptions while avoiding stale decision-making?
**Selected by user:** Eager Purge & Re-fetch: Flush expired cadastre/valuation entries from IndexedDB immediately on reconnect and display localized skeleton spinners over the viewport bounding box until official statutory data is verified.
**Alternatives offered, not selected:** Snapshot-locked state with non-blocking Freshness Pill; Optimistic SWR (Stale-While-Revalidate).
**Rationale:** In property intelligence and municipal valuation, stale data introduces legal and investment liabilities. Eager invalidation ensures that the moment a live connection is re-established, unverified records are never presented as authoritative.
**Scope and approval:** Architectural policy for client-side spatial persistence.

## QDR-070 — Upstream CoCT Gateway Outage & Error Recovery (2026-10-26)

**Question:** Under the Eager Purge strategy, how should the application handle a scenario where the network reconnects, IndexedDB entries are purged, but the upstream CoCT/ESRI service immediately returns a 503 Gateway Timeout or 429 Rate Limit?
**Selected by user:** Dual-phase soft purge (Two-Tier Staging): Mark cached cadastre entries as `EXPIRED_DIRTY` immediately; display localized skeleton spinner while initiating the fresh fetch. If the fresh fetch succeeds, commit the new geometries and drop dirty cache; if the fresh fetch fails with 503/429/timeout, retain dirty geometries with an explicit statutory warning badge ('Offline Fallback Data — Unverified').
**Alternatives offered, not selected:** Destructive Hard Purge; Ephemeral Session Memory Cache.
**Rationale:** Prevents dead-end black screens if upstream municipal gateways are rate-limiting or experiencing transient recovery hiccups, while maintaining clear visual disclaimers.
**Scope and approval:** Spatial layer error boundary and offline recovery standard.

## QDR-071 — Metric Projection Accuracy in Client-Side Spatial Buffers (2026-10-26)

**Question:** Cape Town sits at latitude ~33.9°S where standard WGS84 geodesic calculations introduce up to 18% longitudinal distortion unless projected into South African cadastral grids (EPSG:32734 / Lo29). How should CapeWise architect spatial buffer calculations?
**Selected by user:** Hybrid Two-Tier Execution: Render an instant approximate geodesic buffer in Turf.js on the client with a 'Preview' label during drag/slider adjustments, then debounced (500ms) or on mouse-up, dispatch the parcel geometry to PostGIS `ST_Transform(geom, 32734)` to calculate the statutory-grade boundary and intersecting erf set.
**Alternatives offered, not selected:** Pure PostGIS Server-Side Architecture; Client-Side Custom Proj4js Reprojection.
**Rationale:** Preserves 60fps tactile UI responsiveness during manual slider interaction while guaranteeing surveyor-grade cadastral intersection accuracy via South African UTM Zone 34S on the backend.
**Scope and approval:** Spatial computation standard across UI tools and Express/PostGIS services.

## QDR-072 — Spatial Complexity Boundaries & Buffer Throttling (2026-10-26)

**Question:** In dense urban areas of Cape Town, expanding a spatial buffer beyond 1,500m can capture tens of thousands of parcels, creating heavy PostGIS load and client-side GeoJSON serialization bottlenecks. How should the spatial engine cap and throttle large buffer queries?
**Selected by user:** Tiered Guardrails with Hard Cap: Limit instant interactive buffers to maximum 1,500m (returning up to 500 parcels inline). For radii between 1,500m and 5,000m, return an aggregated density/zoning histogram rather than individual parcel geometries; reject radii > 5,000m with an actionable error.
**Alternatives offered, not selected:** Asynchronous Job Queue with Notification; Bounding Box Spatial Sampling.
**Rationale:** Prevents DoS on the spatial database and protects browser memory from thousands of GeoJSON geometries while still delivering meaningful spatial density insights at suburb scale.
**Scope and approval:** API and client spatial constraint matrix.

## QDR-073 — POPIA Privacy & Ownership Identity Redaction (2026-10-26)

**Question:** Under South Africa's POPIA legislation, natural person property ownership records on the municipal valuation roll require strict data privacy safeguards. How should CapeWise govern owner identity disclosure across user roles and shared exports?
**Selected by user:** Role-Gated Redaction with Purpose Logging: Redact natural person owner names by default for all standard users and public shares (displaying 'Private Individual [POPIA Protected]'). Only reveal full registered owner details to authenticated tenant administrators with an audit-logged reason ('Conveyancing / Legal Due Diligence').
**Alternatives offered, not selected:** Total Platform Redaction; Tenant Workspace Opt-In.
**Rationale:** Complies with Section 11/14 of POPIA while providing professional conveyancers and corporate tenants lawful, traceable access when performing formal due diligence.
**Scope and approval:** Tenancy domain and audit logging contract (`docs/engineering/domains/tenancy-and-authorization.md`).

## QDR-074 — Multi-Tenant State Isolation during SuperAdmin Impersonation (2026-10-26)

**Question:** When a SuperAdmin triggers an impersonation session or switches between tenant accounts on /app/map, how should client-side spatial state (recent searches, drawn polygons, bookmarks) be isolated to prevent cross-tenant data leakage?
**Selected by user:** Tenant-Scoped Storage Keys + Clean Slate Switch: Prefix all local persistence keys with `${tenantId}_` (e.g. `cw_${tenantId}_bookmarks`, `cw_${tenantId}_drawings`). On every impersonation or tenant switch, trigger an atomic in-memory state reset and teardown of active map vector sources before mounting the new tenant workspace.
**Alternatives offered, not selected:** Session-Only Volatile State during Impersonation; Server-Side Synchronized Workspaces.
**Rationale:** Guarantees zero cross-tenant contamination in browser storage (`localStorage`, IndexedDB) while maintaining persistence when re-entering the tenant's context.
**Scope and approval:** Workspace context and multi-tenant security architecture.

## QDR-075 — Statutory Town Planning & SACPLAN Safe-Harbor in Gemini AI Copilot (2026-10-26)

**Question:** Under the South African Planning Profession Act (Act 36 of 2002), providing certified land-use and town-planning development opinions is restricted to SACPLAN-registered professionals. How should the Gemini Spatial AI Copilot deliver zoning and development rights insights?
**Selected by user:** Citation-Gated Structured Synthesis with SACPLAN Safe-Harbor: Every AI planning answer must cite the exact DMS 2015 section number (e.g. 'DMS §22 Table B'), display an interactive 'Verify in DMS Rules Matrix' link, and affix a mandatory statutory safe-harbor seal: 'Advisory Preliminary Intelligence — Requires SACPLAN Professional Town Planner Certification prior to submission'.
**Alternatives offered, not selected:** Restricted Question Scope (Query Filtering); Two-Step Human-in-the-Loop Sign-off.
**Rationale:** Protects the platform from legal liability under Act 36 of 2002 while maximizing the analyst's productivity by grounding every claim in cited municipal zoning schemes.
**Scope and approval:** AI copilot architecture and Gemini system prompt schemas (`docs/ai/gemini-integration.md`).

## QDR-076 — Mobile Viewport Gestures, Touch Disambiguation & WebGL Recovery (2026-10-26)

**Question:** On touchscreens and mobile devices, small parcels in dense suburbs suffer from finger targeting ambiguity, drawer scrolling can bleed into map panning gestures, and GPU contexts can be lost during sleep/wake cycles. How should mobile interactions and GPU recovery on /app/map be architected?
**Selected by user:** Touch Disambiguation Radial Picker + Bottom Sheet Drawer + Automatic Context Re-instantiation: When a tap falls on overlapping boundaries or clustered erven on mobile (<768px), display a radial/sheet disambiguation list ('3 erven nearby: Erf 12, Erf 13, Erf 14 — Tap to select'). On drawer expand, lock canvas gestures via CSS `touch-action: none`. On `webglcontextlost`, intercept event, show a non-destructive restoration badge, and re-mount vector layers on `webglcontextrestored` without resetting user state.
**Alternatives offered, not selected:** Single-Erf Snapping with Magnifier Lens; Simplified Mobile Viewport Mode; User-Triggered Fast Reload.
**Rationale:** Eliminates touch gesture conflicts, prevents frustrating page reloads on device sleep, and delivers an intuitive mobile field experience.
**Scope and approval:** Mobile UX standards and MapLibre canvas lifecycle.

## QDR-077 — Bounded planning batch (2026-10-31)

**Question:** Which three candidates should form the planning-only batch, preserving all four historical candidates?
**Alternatives offered:** PBI-015/028/013 (recommended); PBI-015/013/016; PBI-028/013/016.
**Selected by user:** PBI-015, PBI-028, PBI-013. **State: APPROVED (planning selection only).**
**Agent recommendation and rationale:** Retain NEXT #1 sectional title, the existing scoring implementation and heritage; reconcile existing work before creating alternatives.
**Affected:** FEAT-PROP-001 / PBI-015, FEAT-PERM-003 / PBI-028, FEAT-PLAN-002 / PBI-013. PBI-016 remains preserved outside this batch, not cancelled or promoted.
**Residual uncertainty:** Existing owner plans for PBI-015/PBI-013 are on `19cd853`, not this baseline; their recovery and interview-delta reconciliation remain pending. All source/legal/architectural and implementation-approval gates remain open. No exclusive product-task ownership is claimed.

## QDR-078 — Isolated documentation reconciliation (2026-10-31)

**Question:** May the agent create an isolated docs-only worktree from the fetched default branch for canonical amendments?
**Alternatives offered:** Isolated docs (recommended); audit and checkpoint only.
**Selected by user:** Isolated docs. **State: APPROVED (scoped documentation edits only).**
**Agent recommendation and rationale:** Preserve both existing checkouts and the three untracked competing drafts; use existing owner records instead of another ledger or plan.
**Affected scope:** Correct the existing PBI-028 qualification; record this batch and the median-89 criterion in existing owners; repair related RES-004 link paths; synchronize traceability/amendment records and validate the documentation. Broader owner-plan recovery remains the next planning unit.
**Explicit exclusions:** Product code, approval of Proposed ADRs, queue promotion, commit, push, merge and deployment. No role, tenancy, data-access or agent-policy boundary changes.
**Residual uncertainty:** Shared Git activity requires another state/ID-collision check before later integration; this approval does not establish exclusive ownership of other agents' tasks or authorize their work.

## QDR-079 — `/app/map` performance acceptance criterion (2026-10-31)

**Direct owner instruction:** “Accept median 89” for `/app/map`.
**Alternatives:** No new options offered for this reconfirmation; the earlier ≥90 target is not retained for the scoped desktop Task 1 criterion.
**Decision:** Desktop Lighthouse Performance median **≥89**, using three comparable runs as in the existing Task 1 record. **State: APPROVED (criterion only).**
**Agent recommendation and rationale:** Record the owner's threshold without altering historical measurements or treating the decision as proof of success.
**Affected:** [PERF-005 Task 1 acceptance record](../performance/06-PERFORMANCE-FINDINGS.md#2026-10-31-acceptance-criterion-continuation).
**Residual uncertainty:** Latest retained local median is 46; its temporary raw reports are unavailable. No new benchmark, mobile acceptance, interactive-map acceptance or deployed result is established. The exhausted optimization-attempt budget is not renewed, and no implementation or publication is authorized.

## QDR-080 — Bounded Feature Batch & Mode Selection (2026-10-31)

**Question:** Which feature batch composition and execution boundary do you authorize for this CapeWise PRAR-X session?
**Selected by user:** Option A: Planning & Reconciliation Triad (PBI-015, PBI-028, PBI-013) — Reconcile all three plans to audit-verified PLAN_DRAFT status with cross-cutting patterns 1–6, repair RES-004 links, and maintain zero-product-code safety while external data/legal blockers remain open. **State: APPROVED.**
**Rationale:** Prioritizes risk-controlled planning and architecture alignment without making unapproved code changes while external data and research blockers (RES-004, DATA-006, RES-007, ADR-0025) remain unresolved.

## QDR-081 — PBI-015 Target Persistence Architecture (2026-10-31)

**Question:** For PBI-015 (Sectional Title Schemes), which target persistence architecture should the reconciled implementation plan specify for scheme registers, unit rosters, and Participation Quotas (PQs)?
**Selected by user:** Dedicated PostgreSQL Schema (`sectional_title`) — Relational tables for schemes, sections, and exclusive use areas with strict decimal PQ integrity constraints (sum to 1.0000) and parent erf foreign keys, following the PBI-043 isolated `energy_schema` precedent. **State: APPROVED.**
**Rationale:** Preserves strict mathematical and statutory invariants required by the Sectional Titles Act 95 of 1986. Prevents NoSQL data drift and ensures foreign key integrity to the parent cadastral cadastre.

## QDR-082 — PBI-028 Missing MCDA Dimension Scoring Handling (2026-10-31)

**Question:** For PBI-028 (Opportunity Scoring Engine), how should the scoring algorithm handle parcels where one or more MCDA dimensions (e.g. municipal infrastructure capacity or PT parking overlay) lack verified authoritative data?
**Selected by user:** Dynamic Re-normalization with Explicit Confidence Rating — Rescale weights across verified dimensions only, emit an overall confidence rating (e.g. 60% confidence when 2 dimensions missing), and list missing dimensions as DATA_UNAVAILABLE with no imputed data. **State: APPROVED.**
**Rationale:** Provides actionable opportunity insights to developers while maintaining strict mathematical honesty and compliance with Pattern 2 (Advisory-only; no manufactured certainty).

## QDR-083 — PBI-013 Section 34 NHRA & Heritage Screener Representation (2026-10-31)

**Question:** For PBI-013 (Heritage Overlay & Section 34 Screener), how should the screener represent Section 34 (60-year structure demolition permit) when municipal structure age data is unverified/unknown?
**Selected by user:** Tri-State Verdict with Explicit Section 34 Caveat — Return TRIGGERED (inside HPOZ), BUFFER_PROXIMITY (within 50m), or OUTSIDE_MAPPED_HPOZ with a mandatory "Age Unverified — Section 34 NHRA (60-year rule) applies province-wide" warning. Never issue a "Clear" badge. **State: APPROVED.**
**Rationale:** Prevents catastrophic conveyancing liability by never issuing an erroneous "heritage-clear" certificate when the NHRA Act 25 of 1999 Section 34 60-year structure demolition rule applies province-wide regardless of overlay boundary membership.

## QDR-084 — Planning Artifact Git Consolidation Strategy (2026-10-31)

**Question:** For the Git integration of the reconciled planning artifacts, which consolidation approach do you prefer?
**Selected by user:** Unified Integration into Current Branch — Integrate the reconciled owner plans (PBI-015, PBI-013), PBI-028 qualifications, and the RES-004 link fix directly into this working tree, ensuring all 5 quality gates (including docs:links) pass in one place. **State: APPROVED.**
**Rationale:** Resolves fragmented cross-branch state, repairs all documentation link integrity failures, and establishes a single coherent verified checkpoint for the batch.

## QDR-085 — Planning Task Selection: PBI-029 Statutory Hard Blocker Gate (2026-10-31)

**Question:** Following the CapeWise agent task protocol and backlog scoring, which planning task should we select to create or improve its implementation plan?
**Selected by user:** PBI-029: Statutory Hard Blocker Gate (P0, Score 52/60, FEAT-PERM-002) — Single highest-priority uncompleted PBI in the product backlog. Modernize its legacy conditional plan into an authoritative, complete PRAR-X TDD implementation plan. **State: APPROVED.**
**Rationale:** Prioritizes CapeWise's highest-priority trust and foundation blocker (P0), ensuring attractive numerical feasibility scores cannot mask fatal statutory prohibitions such as HPOZ demolition bans, 1:100yr floodlines, or coastal erosion setbacks.

## QDR-086 — Statutory Blocker Evaluator Architecture Unification (2026-10-31)

**Question:** How should the statutory hard blocker gate evaluator be unified across the PermitWise service architecture?
**Selected by user:** Unified Delegation: Solidify StatutoryHardBlockerService as the single canonical evaluator. Deprecate DepartureDeltaService.evaluateHardBlockers() and delegate both DepartureDeltaService and OpportunityScoringService to StatutoryHardBlockerService.evaluate() to eliminate duplicate logic and guarantee consistent verdicts. **State: APPROVED.**
**Rationale:** Eliminates logic duplication and divergent blocker rules across PermitWise services, ensuring deterministic evaluation from a single source of truth.

## QDR-087 — Statutory Blocker Verdict Taxonomy & Pattern 2 Compliance (2026-10-31)

**Question:** How should the statutory blocker assessment verdicts be structured to satisfy Pattern 2 (Advisory-only, no clearance badges) and ADR-0025?
**Selected by user:** Tri-Tier Advisory Taxonomy: Strictly enforce Pattern 2 by retiring 'CLEAR_OF_IDENTIFIED_BLOCKERS' in favor of 'NO_IDENTIFIED_BLOCKERS_ADVISORY' (with mandatory unmapped-hazard caveats). For blockers, distinguish 'AUTHORITATIVE_FATAL_BLOCKER' (server-verified spatial) from 'PROVISIONAL_SCENARIO_CAP' (unverified/demo fixtures), and retain 'CONDITIONAL_CLEARANCE_REQUIRED' with specialist study citations. **State: APPROVED.**
**Rationale:** Prevents conveyancing and developer liability by ensuring no "clear" badge is ever issued for unmapped servitudes or off-cadastre restrictions, while strictly maintaining the <= 25 score cap for fatal impediments.

## QDR-088 — Domain Sub-Screener Adapter Interface Integration (2026-10-31)

**Question:** How should StatutoryHardBlockerService integrate with the domain sub-screeners (PBI-013 Heritage, PBI-016 Flood/Coastal, PBI-038 Consent)?
**Selected by user:** Normalized Adapter Interface: StatutoryHardBlockerService accepts either raw SpatialBlockerContext flags or structured sub-screener inputs (PBI-013 Heritage, PBI-016 Flood/Coastal, PBI-038 Consent). This decouples the gate engine from backend database pipelines (DATA-006, DATA-007) while guaranteeing seamless integration once those layers are ingested. **State: APPROVED.**
**Rationale:** Enables immediate autonomous domain evaluation without blocking on long-running external GIS ETL ingestions, while guaranteeing clean type-safe integration as domain packs mature.

## QDR-089 — Blocker Route Contract & Standalone TDD Test Suite (2026-10-31)

**Question:** How should the HTTP API route and test suite for PBI-029 be structured in the implementation plan?
**Selected by user:** Dedicated Route + Standalone TDD Suite: Mount POST /api/permitwise/parcels/:sg26/blockers with planningLimiter and requireAuth(standard_user minimum). Pair with a dedicated TDD test suite scripts/pbi029.statutory_hard_blocker_gate.test.ts (covering all fatal/conditional triggers, evidence-level capping, SG26 validation, and 401/403 auth guards) wired into test:quality. **State: APPROVED.**
**Rationale:** Provides an authenticated, rate-limited public screening contract for clients while ensuring automated quality gate enforcement on every commit.

## QDR-090 — Frontend Blocker Presentation & Token Compliance (2026-10-31)

**Question:** How should the frontend presentation of statutory blocker alerts be architected across the PermitWise UI?
**Selected by user:** Shared Reusable Component (StatutoryBlockerAlertCard.tsx): Extract a shared, WCAG AA contrast-compliant alert component using semantic design tokens. It visually distinguishes AUTHORITATIVE_FATAL_BLOCKER (red alert), PROVISIONAL_SCENARIO_CAP (amber advisory), and CONDITIONAL_CLEARANCE_REQUIRED (blue notice), embeddable in OpportunityScoreCard, DepartureDeltaSimulator, and Dossier export views. **State: APPROVED.**
**Rationale:** Ensures consistent visual language and WCAG AA accessibility across all PermitWise user touchpoints without repeating presentation logic.

## QDR-091 — Restrictive Title Deed Covenants Advisory & Simulation Policy (2026-10-31)

**Question:** How should PermitWise handle private restrictive title deed covenants (which legally supersede municipal zoning rights until removed under MPBL §42(g)) in the feasibility scoring UI?
**Selected by user:** Maintain strict advisory boundary — retain disclaimers in UI/PDF and provide an interactive 'Known Restrictive Covenant' toggle in the scenario simulator that caps feasibility to <=25 when checked. **State: APPROVED.**
**Rationale:** Preserves legal fidelity by distinguishing automated cadastral screening from private deed conveyancing, while giving town planners an explicit what-if toggle to simulate known restrictive conditions without claiming automated title deed search completion.

## QDR-092 — Multi-Parcel Site Assembly Blocker Contagion (2026-10-31)

**Question:** When evaluating multi-parcel site assemblies (PBI-038 / site assembly), how should a fatal blocker traversing only one constituent erf affect the composite assembly score?
**Selected by user:** Worst-case parcel contagion — if any constituent erf in an assembly has a fatal blocker (e.g., floodline or road reserve), cap the entire consolidated feasibility at <=25 until footprint spatial segregation is verified. **State: APPROVED.**
**Rationale:** Prevents developers from masking a fatal statutory hazard on one portion of a consolidated site with high bulk on an adjacent erf, upholding safety-first conservative planning screening.

## QDR-093 — Prior Ministerial/MPT Statutory Consent on Record (2026-10-31)

**Question:** If a developer has already secured prior ministerial consent or an MPT approval (e.g., Heritage Western Cape Section 27 permit), how should the blocker gate reflect this?
**Selected by user:** Immutable statutory screener — the engine strictly evaluates statutory baseline risk and never clears fatal blockers, but displays a 'Prior Ministerial/MPT Consent on Record' advisory note when user enters a case reference. **State: APPROVED.**
**Rationale:** Ensures the engine never certifies an unverified third-party consent or invalidates statutory hazard screening, maintaining strict advisory boundaries while providing professional context.

## QDR-094 — Planning Task Selection: PBI-033 Cryptographic Feasibility Seal & Verification Endpoint (2026-10-31)

**Question:** Following the CapeWise agent task protocol and product backlog ranking (Document 05), which highest-priority eligible planning task should we select to examine and create/improve its PRAR-X implementation plan?
**Selected by user:** PBI-033: Cryptographic Feasibility Seal & Verification Endpoint (P1, Score 48/60, FEAT-PERM-004) — Highest-priority uncompleted PBI; author comprehensive PRAR-X Level A TDD plan for public /verify/:sealId, byte-level PDF artifact verification, QR code verification, and zero-PII attestation. **State: APPROVED.**
**Rationale:** Resolves the critical trust anchor for CapeWise feasibility dossiers, establishing an immutable tamper-evident public verification surface for institutional lenders, banks, and planning authorities without requiring user authentication.

## QDR-095 — Dual Verification Architecture (Metadata Lookup + Artifact Byte Verification) (2026-10-31)

**Question:** How should PBI-033 implement tamper-evident artifact verification for reviewers and institutional lenders who hold a physical or downloaded PDF?
**Selected by user:** Dual Verification (Metadata + Artifact Hash) — GET /api/reports/verify/:sealId returns sealed metadata; POST /api/reports/verify/:sealId/artifact (or ?artifactSha256=...) verifies PDF bytes against stored pdfBinarySha256 using ReportSealStore.verifyArtifactIntegrity(); pair with a public /verify/:sealId client page supporting drag-and-drop file verification. **State: APPROVED.**
**Rationale:** Ensures both quick metadata lookups via QR code scan and rigorous byte-level file integrity audits are supported, preventing undetected post-export PDF tampering.

## QDR-096 — Public Verification Data Disclosure & Statutory Claims Separation (2026-10-31)

**Question:** How should the public verification endpoint (/api/reports/verify/:sealId) classify the report type and communicate statutory safe-harbor boundaries (Planning Profession Act §41) to reviewing banks and planning officers?
**Selected by user:** Explicit Profile Classification with Statutory Claims — Disclose profileType ('TIER_1_FACTUAL' vs 'TIER_2_FEASIBILITY') along with independent claims (integrity, authenticity, source truth, SACPLAN disclaimer) per PBI-042, preventing third parties from confusing factual property extracts with pre-feasibility planning scenarios. **State: APPROVED.**
**Rationale:** Complies strictly with POPIA privacy rules by omitting private owner names and tenant billing IDs, while preventing conveyancing confusion between factual extracts (§41 safe harbor) and planning departure scenarios.

## QDR-097 — Identifier Resolution Strategy & Structured 404 Behavior (2026-10-31)

**Question:** How should the public verification endpoint and UI handle identifier resolution for shortcodes versus full SHA-256 hex digests, and what should be displayed when a seal is unregistered or invalid?
**Selected by user:** Case-Insensitive Prefix Lookup with Instant Feedback — Normalize input to uppercase/lowercase hex; support both 8-char shortcodes (CW-XXXXXXXX) and full 64-char SHA-256 digests; if unregistered, return structured 404 with search input and guidance on contacting issuer. **State: APPROVED.**
**Rationale:** Optimizes user convenience for short mobile QR URLs (`CW-4B2110C8`) while guaranteeing cryptographic precision for programmatic 64-character SHA-256 audits.

## QDR-098 — ADR-0022 Scheme Amendment Currency Advisory Policy (2026-10-31)

**Question:** Under ADR-0022 (Regulatory Change and Report Validity), how should the verification certificate handle historical feasibility dossiers when the City of Cape Town amends the statutory planning scheme after the report was sealed?
**Selected by user:** Dual Status (Cryptographically Intact + Statutory Currency Advisory) — Preserve immutable cryptographic verification of document bytes, while displaying an advisory banner if the municipal planning by-law schedule has been amended since the report was issued (ADR-0022). **State: APPROVED.**
**Rationale:** Distinguishes technical document authenticity (which never expires) from statutory legal currency, protecting developers from acting on superseded zoning by-law provisions without invalidating authentic historical documents.

## QDR-099 — Public Verification Client Page & Route Architecture (2026-10-31)

**Question:** Where should the public report verification interface be hosted in the frontend architecture?
**Selected by user:** Public Route Under PublicLayout (/verify/:sealId) — Mount lazy-loaded VerifyReportPage.tsx under PublicLayout in src/App.tsx; render official trust certificate using semantic surface-50..900 design tokens with zero authenticated dependencies and a client-side WebCrypto drag-and-drop hash verifier. **State: APPROVED.**
**Rationale:** Guarantees zero friction for external bank reviewers, planning officers, and mobile users scanning physical QR codes without requiring sign-in or downloading authenticated workspace bundles.

## QDR-100 — Anti-Abuse Rate Limiting & Shortcode Enumeration Defense (2026-10-31)

**Question:** How should CapeWise protect the public verification endpoint from automated shortcode enumeration, brute-force scraping, and denial-of-service traffic?
**Selected by user:** Dedicated Verification Limiter with Exponential Shortcode Backoff — Apply dedicated IP-based rate limiting (e.g. 60 requests/min per IP, standard planningLimiter) plus fail-closed caching for hot seals in memory, and block sequential enumeration of shortcodes. **State: APPROVED.**
**Rationale:** Prevents automated scrapers from guessing 8-character shortcodes while ensuring legitimate property verification requests resolve rapidly under heavy traffic.

## QDR-101 — Planning Target Selection: PBI-034 Asynchronous Feasibility Assessment Job Queue (2026-10-31)

**Question:** Which backlog item should we prioritize for formal PRAR-X Level A TDD implementation planning?
**Selected by user:** PBI-034: Feasibility Assessment Job Queue & Status Polling (P1, 45/60, FEAT-PERM-001, ADR-0018) — Solve HTTP gateway timeouts by wiring async 202 Accepted job execution, polling, and version-pinned execution into PermitWise. **State: APPROVED.**
**Rationale:** Heavy multi-layer spatial joins and zoning evaluations risk HTTP 504 gateway timeouts on complex parcels and mobile connections. Delivering PBI-034 provides an asynchronous job queue backbone supporting all downstream PermitWise spatial evaluators.

## QDR-102 — Job Queue Backend & Worker Execution Topology (2026-10-31)

**Question:** How should the asynchronous job queue backend and execution worker be structured for PermitWise?
**Selected by user:** Firestore `jobs/{jobId}` Ledger with In-Process Async Dispatcher — Reuse `src/jobs/job-system.ts`, persisting version-pinned job specs in Firestore with tenant isolation, executing via a controlled in-process async worker (concurrency limit = 4) and returning `202 Accepted` with `/api/permitwise/jobs/:jobId`. **State: APPROVED.**
**Rationale:** Avoids introducing external Redis infrastructure dependencies while providing persistent, tenant-isolated job state backed by Firestore security rules and controlled in-process concurrency.

## QDR-103 — Polling Protocol & Delivery Transport (2026-10-31)

**Question:** How should client progress updates and final feasibility assessment results be delivered across the polling lifecycle?
**Selected by user:** Hybrid HTTP Polling + Optional Webhook — `GET /api/permitwise/jobs/:jobId` returns `status: 'PENDING' | 'RUNNING'` with `Retry-After: 2` header, returning the full assessment payload inline upon `COMPLETED`; fires an HMAC-signed POST webhook if `webhookUrl` was supplied. **State: APPROVED.**
**Rationale:** Provides seamless, proxy-safe polling for web clients without requiring persistent WebSockets, while enabling enterprise automated pipelines via webhooks.

## QDR-104 — Authorization & Tenant Confinement Boundaries (2026-10-31)

**Question:** What authorization rules and tenant confinement boundaries should govern job creation and status polling?
**Selected by user:** Strict Authentication & Tenant Confinement — `POST /api/permitwise/feasibility/assess` requires `requireAuth({ structuredErrors: true })` with rate limiting (`planningLimiter`); `GET /api/permitwise/jobs/:jobId` validates caller `tenantId === job.tenantId`, returning `404 Not Found` on cross-tenant attempts to prevent ID enumeration. **State: APPROVED.**
**Rationale:** Prevents unauthenticated denial-of-wallet / denial-of-service queue flooding and enforces AGENTS.md §3 strict cross-tenant isolation.

## QDR-105 — In-Flight De-duplication Strategy (2026-10-31)

**Question:** How should the job queue handle duplicate or concurrent assessment requests for the same parcel and scenario?
**Selected by user:** Active In-Flight De-duplication with Deterministic Key — If a job for the same `(tenantId, sg26, scenarioHash)` is already `PENDING` or `RUNNING`, return the existing active `jobId` with `202 Accepted` to eliminate redundant geoprocessing; allow force-reassessment via `?force=true`. **State: APPROVED.**
**Rationale:** Eliminates duplicate execution load when users double-click or multiple team members trigger assessment on the same property simultaneously.

## QDR-106 — Pipeline Stages, Retry Strategy & Stalled Job Recovery (2026-10-31)

**Question:** How should the job pipeline track intermediate geoprocessing stages and handle transient or fatal execution failures?
**Selected by user:** Multi-Stage Progress Tracking with 30s Timeout & Transient Retries — Track stage progression (`CADASTRE_LOOKUP` -> `ZONING_RULES` -> `STATUTORY_BLOCKERS` -> `DEPARTURE_EVAL` -> `SYNTHESIS`); retry transient errors up to 2 times with exponential backoff; mark fatal errors immediately as `FAILED`; recover stalled `RUNNING` jobs after 60s timeout. **State: APPROVED.**
**Rationale:** Provides users with transparent progress telemetry during multi-second geoprocessing runs while gracefully recovering from transient database or network interruptions.

## QDR-107 — Client UI Integration & Hook Abstraction (2026-10-31)

**Question:** How should the client UI and React state layer integrate with the asynchronous assessment job lifecycle?
**Selected by user:** Dedicated `usePermitwiseJob` Hook + `AssessmentJobProgressCard` — Provide an idiomatic React hook managing the async lifecycle (dispatch, polling, exponential backoff, cancellation) and a reusable WCAG AA progress card component with a 5-stage progress indicator. **State: APPROVED.**
**Rationale:** Clean separation of concerns between stateful async polling and declarative UI rendering, enabling reuse across the Planning Drawer, Property Detail Page, and site assembly tools.

## QDR-108 — PBI-035 Regulatory Scheme Amendment Scoping (2026-10-31)

**Question:** When an amendment to the Cape Town Municipal Planning By-Law or Development Management Scheme is ingested, how should the platform determine which historical dossiers are flagged as 'Outdated By-Law'?
**Selected by user:** Erf-Zoning Scoped Hashing — Track rule-table version hashes per zoning category (e.g., hash(SR1_rules), hash(GB1_rules)) so an amendment to General Business does not falsely flag residential dossiers. **State: APPROVED.**
**Rationale:** Eliminates false-positive outdated notices for zoning classifications unaffected by a specific statutory amendment, preserving confidence in existing historical dossiers.

## QDR-109 — Engineering Execution Sequencing (2026-10-31)

**Question:** PBI-034's PRAR-X Level A implementation plan is verified and ready. How should we sequence the next operational step?
**Selected by user:** Authorization to Implement PBI-034 — Proceed immediately into implementation of PBI-034 (Feasibility Assessment Job Queue & Status Polling) across its 4 planned TDD phases. **State: APPROVED.**
**Rationale:** Unblocks the multi-second spatial processing infrastructure required for high-volume permitting and eliminates HTTP 504 gateway timeouts.

## QDR-110 — PBI-035 Reassessment & Commercial Lifecycle (2026-10-31)

**Question:** When an erf's statutory scheme changes and an owner triggers a reassessment, how should the artifact and commercial flow behave?
**Selected by user:** Superseding Dossier with Archival Link — Generate a new dossier with fresh cryptographic seal, embedding a bidirectional immutable link (supersedesSealId / supersededBySealId) and offering a discounted reassessment price (e.g. R99 vs R450). **State: APPROVED.**
**Rationale:** Preserves historical immutability of previously purchased dossiers while providing a seamless, discounted upgrade path to statutory currency under ADR-0022 and FEAT-COMM-002.

## QDR-111 — Topological Cadastral Adjacency Standard (2026-10-31)

**Question:** How should the spatial contiguity engine define and evaluate topological adjacency between cadastral parcels?
**Selected by user:** Edge-touch only (Rook's contiguity: shared 1D boundary line) with a 50mm metric snap-grid to heal CoCT cadastral polygon micro-slivers, strictly rejecting diagonal point-only corner touches. **State: APPROVED.**
**Rationale:** In statutory planning and conveyancing, parcels meeting only at a zero-dimensional corner vertex cannot legally consolidate or share an internal building envelope without creating an illegal pinched land parcel. A 50mm snap-grid bridges digital surveyor GIS micro-slivers while preserving topological rigor.

## QDR-112 — Partial Contiguity & Graph Cluster Partitioning (2026-10-31)

**Question:** When evaluating an assemblage where only a subset of parcels touch (e.g. Erven A and B touch, but C is separated), how should the evaluation response handle partial contiguity?
**Selected by user:** Graph cluster partitioning: return `is_contiguous: false`, partition parcels into connected component subgraphs (e.g. Cluster 1: [A, B], Cluster 2: [C]), and compute union geometries for each connected cluster. **State: APPROVED.**
**Rationale:** Binary fail-closed rejection discards valuable spatial unions of contiguous sub-assemblies. Partitioning into connected components provides immediate utility while clearly isolating separated erven.

## QDR-113 — Split-Zoning Synthesis for Multi-Parcel Assembly (2026-10-31)

**Question:** When assembled parcels possess differing base zoning classifications (e.g. SR1 Single Residential adjacent to GB1 General Business), how should PBI-030 handle zoning synthesis?
**Selected by user:** Geometric union with split-zoning partition: compute the unified physical polygon while maintaining sub-polygon zoning boundaries and flagging a `SPLIT_ZONING_APPLICATION_REQUIRED` notice. **State: APPROVED.**
**Rationale:** Under Cape Town DMS Chapter 3, consolidated erven cannot exploit unified zoning rights across differing base classifications without an approved rezoning application. Preserving sub-zoning polygons prevents false entitlement claims.

## QDR-114 — Runtime Spatial Execution Architecture (2026-10-31)

**Question:** What runtime execution architecture should power the spatial contiguity and union pipeline for POST /api/permitwise/assembly/evaluate?
**Selected by user:** In-memory Node/TypeScript spatial engine with Turf.js & DFS graph clustering: zero external DB socket required for unit/contract tests, projecting to EPSG:32734 / LO19 for millimeter snapping. **State: APPROVED.**
**Rationale:** Ensures deterministic, sub-second execution without external PostgreSQL database socket dependencies during unit and contract tests, while guaranteeing millimeter snapping precision.

## QDR-115 — Internal Common Boundary & Servitude Analysis (2026-10-31)

**Question:** How should PBI-030 handle the dissolved internal common boundaries between contiguous assembled parcels?
**Selected by user:** Calculate dissolved common boundary metrics: compute `internalCommonBoundaryLengthMeters` and flag `SERVITUDE_INVESTIGATION_ADVISORY` (internal setbacks extinguish, but registered servitudes persist). **State: APPROVED.**
**Rationale:** Under DMS Section 22(d), internal common boundary setbacks fall away upon consolidation proclamation, but municipal/conveyancing servitudes running along that former boundary line persist. Quantifying dissolved line length and attaching an advisory prevents costly buildability errors.

## QDR-116 — MapLibre Visual Feedback & Cluster Color-Coding (2026-10-31)

**Question:** What UI/UX visualization pattern should be specified in the implementation plan for multi-parcel selection and contiguity feedback on MapLibre?
**Selected by user:** Interactive MapLibre multi-selection with cluster color-coding: primary contiguous cluster highlighted in primary teal (#0D9488), disconnected parcels in amber outline (#D97706), with a one-click 'Find Connector Erven' suggestion. **State: APPROVED.**
**Rationale:** Immediately communicates contiguous vs disconnected site topology to the user without overwhelming them with textual error messages, adhering to CapeWise design tokens and WCAG AA contrast.

## QDR-117 — Assembly Parcel Limit & Complexity Guard (2026-10-31)

**Question:** What parcel count limit and complexity guard should be enforced on POST /api/permitwise/assembly/evaluate?
**Selected by user:** Strict 20-parcel cap per request with O(N²) pair-wise spatial index bounding-box pre-filtering, guarded by requireAuth() and planningLimiter (30 req/min). **State: APPROVED.**
**Rationale:** Prevents denial-of-service / event loop starvation from excessive polygon intersections while comfortably supporting standard commercial urban assemblages (typically 2 to 6 erven).

## QDR-118 — Two-Stage Stateless Evaluate vs Persistence (2026-10-31)

**Question:** How should site assemblies be persisted and integrated with ADR-0019 / ENAB-020 development sites?
**Selected by user:** Two-stage stateless evaluate + explicit save: `POST /api/permitwise/assembly/evaluate` is pure stateless compute; saved assemblies persist to Firestore `/tenants/:tenantId/development_sites` under ENAB-020. **State: APPROVED.**
**Rationale:** Maintains clean architectural separation between fast, exploratory spatial evaluation and durable tenant portfolio persistence.

## QDR-119 — Connector Erven Corridor Identification (2026-10-31)

**Question:** How should the 'Find Connector Erven' capability identify parcels to bridge disconnected clusters?
**Selected by user:** Convex-hull bounding corridor candidate search: return bounding corridor and minimum spatial gap (in meters) between disconnected clusters in Phase 1, with topological graph pathfinding in Phase 2. **State: APPROVED.**
**Rationale:** Provides instant spatial corridor geometry and distance metrics without requiring complex cadastral network graph queries in Phase 1.

## QDR-120 — Multi-Dimensional Consolidation Lift Calculation (2026-10-31)

**Question:** What development dimensions should the Consolidation Yield Engine include when calculating assembly lift in PBI-031?
**Selected by user:** Multi-dimensional lift: compute GFA bulk delta (+sqm, +%), buildable footprint expansion (eliminating internal setbacks), and maximum dwelling unit yield (MPBL primary + secondary dwellings). **State: APPROVED.**
**Rationale:** Provides a holistic planning view beyond raw floor area, reflecting the real statutory value drivers (contiguous building footprint and dwelling yield) of municipal erf consolidation.

## QDR-121 — Built Bulk & Zoning Headroom Data Sources (2026-10-31)

**Question:** How should PBI-031 determine 'Current Built Bulk' to calculate Unutilized Bulk Delta ('Zoning Headroom') across assembled erven?
**Selected by user:** Dual-source calculation: utilize GIS building footprints × estimated storeys as baseline with explicit PROVENANCE_ESTIMATED badge, while supporting user-supplied actual floor area overrides. **State: APPROVED.**
**Rationale:** Balances zero-friction automated calculation from municipal GIS layers with absolute data precision when actual surveyed architectural figures are provided by the user.

## QDR-122 — 1,000m² Rezoning Opportunity Ladder (2026-10-31)

**Question:** When an assembled parcel crosses statutory planning thresholds (e.g. 1,000m²), how should potential rezoning uplift scenarios be presented?
**Selected by user:** Context-aware zoning ladder: automatically benchmark consolidated yield against General Residential (GR2, GR4) and Mixed Use (MU1, GB1) when crossing the 1,000m² threshold, displaying required rezoning application types. **State: APPROVED.**
**Rationale:** Highlighting higher-density development paths unlocked by site assembly provides direct strategic value to urban developers evaluating land syndications.

## QDR-123 — Consolidation Yield API Contract (2026-10-31)

**Question:** What input contract and invocation pattern should POST /api/permitwise/assembly/consolidation-yield support?
**Selected by user:** Flexible hybrid payload: accept either an inline array of parcel objects, an AssemblyEvaluationResult from PBI-030, or a saved assemblyId, enabling both real-time map calculation and persisted site evaluation. **State: APPROVED.**
**Rationale:** Ensures tight composability between PBI-030 spatial evaluation and PBI-031 mathematical yield analysis while supporting stateless client queries and stored tenant assemblies.

## QDR-124 — Statutory Development Charges (DC) Handling (2026-10-31)

**Question:** How should PBI-031 handle City of Cape Town statutory Development Charges (DCs) triggered by consolidation bulk uplift?
**Selected by user:** Qualitative statutory advisory with unit basis: flag DEVELOPMENT_CHARGES_APPLICABLE with required engineering service categories (water, sewer, transport, stormwater) and estimated net additional unit/GFA basis. **State: APPROVED.**
**Rationale:** Alerts developers to municipal capital contribution liabilities under MPBL Item 139 without legally binding CapeWise to specific monetary tariffs subject to municipal discretion.

## QDR-125 — Consolidation Yield UI Telemetry Card (2026-10-31)

**Question:** What UI/UX visualization component should present the consolidation yield delta in the CapeWise web client?
**Selected by user:** Comparative As-Is vs Assembled telemetry card: side-by-side metric tiles with percentage lift pills (+33% GFA, +45% Footprint), visual progress gauge, and expandable rezoning opportunity ladder. **State: APPROVED.**
**Rationale:** Provides instant visual comprehension of statutory assembly bonuses, adhering to CapeWise semantic tokens and WCAG AA contrast standards.

## QDR-126 — Sectional Title Search & Cadastral Disambiguation Flow (2026-10-31)

**Question:** When a user searches for an apartment or office address with a unit indicator (e.g. 'Unit 402, The Verge, 12 Kloof Rd'), what should be the primary cadastral disambiguation and UI interaction flow?
**Selected by user:** Two-stage progressive disclosure: Autocomplete resolves and zooms to parent erf cadastre first, displaying scheme overview badge; user selects their specific unit/section from a responsive Unit Directory drawer/modal (`SectionalUnitsTab.tsx`). **State: APPROVED.**
**Rationale:** In South African land registration, parent cadastre owns the spatial polygon and municipal zoning parcel. Isolating unit disambiguation to a dedicated progressive drawer avoids polluting global spatial autocomplete while giving users immediate access to scheme rosters, Participation Quotas (PQ), and unit-specific rates.

## QDR-127 — Statutory Participation Quota (PQ) Sum Integrity & Ingestion Failure Mode (2026-10-31)

**Question:** Under the Sectional Titles Act 95/1986 §32, total Participation Quota (PQ) must equal 1.0000, but real deeds feeds often carry rounding anomalies (0.9998 or 1.0002). How should CapeWise enforce PQ sum integrity during ingestion?
**Selected by user:** Bounded tolerance window (0.9990 to 1.0010): Allow ingest with mandatory `PQ_ROUNDING_DISCREPANCY` advisory flag; hard-reject batches outside this window with `PQ_SUM_INTEGRITY_VIOLATION`. **State: APPROVED.**
**Rationale:** Preserves ingestion pipeline robustness against Deeds Office mathematical rounding anomalies in legacy schemes while strictly preventing corrupt or partially ingested sectional scheme records from contaminating downstream rates calculation.

## QDR-128 — Sectional Title Monthly Rates & Municipal Valuation Hierarchy (2026-10-31)

**Question:** For sectional title monthly rates calculation, how should CapeWise arbitrate between direct municipal unit roll records vs derived calculations (Parent Erf Valuation * PQ)?
**Selected by user:** Tiered precedence with audit badge: Use direct municipal GV2025 unit roll valuation where present; fall back to Parent Erf Valuation * PQ badged with `PROVENANCE_DERIVED_ESTIMATE` and rates disclaimer. **State: APPROVED.**
**Rationale:** The City of Cape Town values established sectional units independently on the General Valuation Roll, but lags on newly registered schemes or amendments. Tiered fallback ensures coverage without masquerading derived mathematical approximations as certified municipal roll entries.

## QDR-129 — Exclusive Use Areas (EUAs) Attribution Scope (2026-10-31)

**Question:** Sectional title parking bays and storerooms (Exclusive Use Areas) can be registered as Deeds Notarial Real Rights or allocated via private Body Corporate Rules (STSMA Act 8/2011). How should CapeWise present EUA entitlements?
**Selected by user:** Explicit Notarial Rights with STSMA Rule Disclaimer: Render registered notarial EUAs (e.g. 'P12, B4'); when none exist, display 'No Notarial Deeds EUA — bays may be allocated under private Body Corporate Conduct Rules'. **State: APPROVED.**
**Rationale:** Deeds Office feeds only record notarial real rights of exclusive use; unrecorded allocations created under Body Corporate management rules remain private. Transparent disclaimer avoids misleading buyers or valuators into assuming parking is absent when held under rules.

## QDR-130 — Seal Registration Failure Disposition (2026-11-05)

**Question:** When a paid dossier fails server-side seal registration, should the client still download the PDF, fail closed, or retry?
**Selected by user:** **Extend until fulfilled** — block the sealed download until registration succeeds, do not consume the entitlement on failure, and extend access until successful delivery. **State: APPROVED.**
**Alternatives offered:** (a) download anyway with an "unsealed" label; (b) fail closed and refund; (c) extend until fulfilled.
**Rationale:** An unregistered artifact cannot be verified and would ship a paid deliverable whose trust claim is false. Extending until fulfilled keeps the buyer whole without inventing a refund path, and it is the only option consistent with accepting only sealed output. The current client flow calls `handleRegisterSeal()` and then downloads regardless because the handler swallows its own error (`FeasibilityDossierExportModal.tsx:239-247`; the catch is inside the register handler); the current 24 h token is minted at payment (`PaymentGatewayService.ts:492,509,580`), so "extend" requires a reviewed entitlement-duration and failure-recovery change, not a client-only guard.
**Affected:** `src/components/planning/permitwise/FeasibilityDossierExportModal.tsx`, `src/services/commercial/PaymentGatewayService.ts`, `server.ts` commercial download route, PBI-033 and PBI-042 plan amendments.
**Residual uncertainty:** no durable fulfilment-failure ledger or upper bound on the extension exists yet; support reconciliation owns the outer limit.
**Date:** 2026-11-05

## QDR-131 — Entitlement Window Start (2026-11-05)

**Question:** Does the 24-hour download window begin at payment, at report creation, or at first successful delivery?
**Selected by user:** **First download** — the 24 hours begins at the first server-confirmed authorised delivery of the sealed artifact. **State: APPROVED.**
**Alternatives offered:** at payment; at report creation; at first download.
**Rationale:** A buyer who pays but cannot collect immediately loses paid access through no fault of their own. Anchoring to delivery measures the entitlement from the moment it can actually be used. It is also necessary for QDR-130: a registration failure must not start the clock.
**Affected:** webhook token minting (`PaymentGatewayService.ts:492,509`), order record, commercial download route (`server.ts:8080`), support runbook.
**Residual uncertainty:** re-download after the window closes is not decided here; it falls under QDR-136 support recovery.
**Date:** 2026-11-05

## QDR-132 — Sectional-Title Containment (2026-11-05)

**Question:** How should the sectional-title surface be contained while `RES-004` licensing and cross-tenant isolation remain unresolved?
**Selected by user:** **Separate demo** — suspend real reads and ingestion, and keep an explicitly synthetic, isolated demo instead of the current global fixture path. **State: APPROVED.**
**Alternatives offered:** quarantine the whole surface; retain with tenant fixes; separate synthetic demo.
**Rationale:** Real ingestion has no licensed feed and the store's tenant handling is incomplete: `SectionalTitleIngestService.ts:103` resolves an existing scheme by number without a tenant argument, `SectionalTitleStore.ts:136` lets any tenant read `system` rows, and the demo seed is `tenantId: 'system'` (`:65`), so demo data is visible to every tenant and a same-number scheme can collide across tenants. Suspending real reads removes the trust exposure without deleting working code.
**Affected:** `src/services/property/SectionalTitleStore.ts`, `SectionalTitleIngestService.ts`, sectional-title routes in `server.ts`, queue §1.C row.
**Residual uncertainty:** the containment mechanism (route flag, separate mount, or removal pending re-intake) and the suspended surface's disposition need implementation approval; the demo must never be reachable as a real coordinate resolution.
**Date:** 2026-11-05

## QDR-133 — Sandbox Demo Exposure (2026-11-05)

**Question:** If a synthetic sectional-title demo is kept, how may it be reached in production?
**Selected by user:** **Opt-in production demo** through a **separate sandbox** (fictional scheme, no real parcel lookup, persistence, payment, or report export), for **signed-in users**, showing **unit selection only** — no valuations or rates. **State: APPROVED.**
**Alternatives offered:** remove entirely; keep behind an environment flag in the existing surface; separate sandbox.
**Rationale:** A labelled, isolated sandbox preserves the disambiguation UX work for review without presenting synthetic schemes or derived valuations as property facts. Limiting it to unit selection keeps the highest-risk outputs (rates, valuations, reports) out of the demo.
**Affected:** demo route/UI, `server.ts`, seed data, queue §1.C row.
**Residual uncertainty:** the sandbox's route name, flag name, and seed-fixture ownership are not fixed; persistence must stay in-memory or explicitly namespaced.
**Date:** 2026-11-05

## QDR-134 — PBI-051 Cadastre Prerequisite Acceptance (2026-11-05)

**Question:** Does querying the live CoCT ArcGIS layer satisfy PBI-051's declared "CoCT Cadastre Ingestion" prerequisite?
**Selected by user:** **Validated archive** — the prerequisite is satisfied only by a complete, reproducible archive with documented source rights, a provenance manifest, and all acceptance checks evidenced. **State: APPROVED.**
**Alternatives offered:** accept the live ArcGIS integration as sufficient; defer PBI-051.
**Rationale:** The archive is the deliverable that replaces the hot path; a live query proves reachability, not that the archive is complete, reproducible, or lawfully reusable. `tippecanoe` and `pmtiles` are absent locally and no `.pmtiles` archive is tracked, so the prerequisite is currently unproven.
**Affected:** PBI-051 plan §2, §8 Phase 0/5, §14; queue §1.B #9 row; acceptance evidence folder.
**Residual uncertainty:** archive-size/zoom budget, rebuild ownership, and CDN need remain open owner questions in the plan.
**Date:** 2026-11-05

## QDR-135 — Sealed PDF Recovery Storage (2026-11-05)

**Question:** How should a buyer recover the exact sealed PDF when the client no longer holds it?
**Selected by user:** **Private artifact storage** of the exact sealed bytes, scoped to the order. **State: APPROVED.**
**Alternatives offered:** regenerate from the canonical payload; rely on client-held bytes; public artifact bucket.
**Rationale:** Byte-bound verification is only meaningful if the delivered bytes are the sealed bytes. Regeneration can differ and would silently break the digest. The current download route sets PDF headers but returns JSON and explicitly says the PDF is not stored server-side (`server.ts:8080-8140`), so recovery is impossible today.
**Affected:** `server.ts` commercial download route, `ReportSealStore`, storage configuration and runbook.
**Residual uncertainty:** storage location, encryption/key custody, and the exact order-to-artifact key are unset; all are security-boundary decisions requiring separate approval.
**Date:** 2026-11-05

## QDR-136 — Guest Buyer Recovery Path (2026-11-05)

**Question:** How may a guest buyer recover access without an account?
**Selected by user:** **Verified support** — an operator verifies the purchase out of band and reissues a short-lived, order-scoped link. **State: APPROVED.**
**Alternatives offered:** self-service email lookup; permanent order link; verified support reissue.
**Rationale:** Email-only lookup is an enumeration and account-takeover surface, and a permanent link defeats the paid window. Out-of-band verification keeps recovery human-controlled while limiting the reissued link to one order and a short lifetime.
**Affected:** support runbook, commercial download route, `PaymentGatewayService` token issuance.
**Residual uncertainty:** verification evidence standard and reissue lifetime are operator policy, not yet written.
**Date:** 2026-11-05

## QDR-137 — Sealed Artifact Retention (2026-11-05)

**Question:** Should sealed artifacts be deleted automatically after a fixed period?
**Selected by user:** **Decide before release** — no automated deletion until a retention and legal-hold policy is approved. **State: APPROVED.**
**Alternatives offered:** fixed TTL deletion; indefinite retention; decide before release.
**Rationale:** Deleting the only copy of a sealed artifact destroys the recovery path QDR-135 creates, and a paid verification claim may outlive the commercial window. Retention also interacts with legal hold and POPIA minimisation, so it needs a written policy rather than an inferred default.
**Affected:** artifact storage lifecycle policy, support runbook, PBI-033/042 plan amendments.
**Residual uncertainty:** retention period, legal-hold trigger, and deletion authority are all open; no deletion may be automated until they are recorded.
**Date:** 2026-11-05

## QDR-138 — Beyond Limits Cycle 3 Mission Thrust (2026-12-25)

**Question:** What scope should Beyond Limits Cycle 3 execute?
**Selected by user:** Full Cycle 3: targeted research + updated evolution blueprint + 2 end-to-end verticals on an isolated feature branch. **State: APPROVED & IMPLEMENTED.**
**Rationale:** Delivers verifiable capability expansion without disturbing the concurrent dirty root checkout or stalling in planning-only documentation.

## QDR-139 — Cycle 3 Flagship Verticals (2026-12-25)

**Question:** Which two capability verticals should anchor Cycle 3?
**Selected by user:** Vertical 1 (Live CoCT BDM/LUM Development Pipeline + Electrical Grid Capacity, `DATA-031`/`DATA-032`) + Vertical 2 (Real Zero-Cost Sentinel-2 COG Spectral Engine — NDVI/NDWI/NBR + SCL cloud masking). **State: APPROVED & IMPLEMENTED.**
**Rationale:** Directly resolves the largest verified product differentiation gaps (unifying pending municipal pipeline, substation MVA capacity, and real satellite pixels on one parcel) with zero paid infrastructure.

## QDR-140 — Zero-Cost Sentinel-2 COG Backend (2026-12-25)

**Question:** How should CapeWise sample real Sentinel-2 pixels without paid TiTiler/container hosting?
**Selected by user:** Pure-Node HTTP Range COG sampler via `geotiff` (MIT) + pure-TS WGS84 → UTM 34S math (`utmProjection.ts`), strictly server-only (zero client-bundle leakage, no `geotiff Pool` workers), keeping the optional `TITILER_URL` proxy route intact. **State: APPROVED & IMPLEMENTED.**
**Rationale:** Verified live against Element84 Earth Search STAC COGs (`S2B_34HBH_20261225_0_L2A`, `S2C_34HBH_20261210_0_L2A`) and compiled cleanly into monolithic CJS `dist/server.cjs`.

## QDR-141 — Full-Stack Integration & Data-Rights Scope (2026-12-25)

**Question:** How deep should each Cycle 3 vertical integrate across layers?
**Selected by user:** Full vertical stack: pure-TS domain services, Express routes, `agent-core` tools (19 → 21, `parcel_due_diligence` ≤ 8 steps within `MAX_STEPS = 8`, `LLM_PLANNER_SYSTEM_PROMPT` 1:1 sync), Drawer cards, `08-licence-registry.json` (`DATA-031`/`DATA-032`, `DATA-030` kept `REVIEW`), and `mapLayerRegistry.ts` (`rights: 'approved'`, default-off). **State: APPROVED & IMPLEMENTED.**

## QDR-142 — Research & Release-Exposure Audit Scope (2026-12-25)

**Question:** What research and binary/bundle auditing tools should Cycle 3 run?
**Selected by user:** Targeted clean-room research + live CoCT/Element84 probes + `rea audit-release-exposure` and `craft-anything-cli` checks on `dist/index.html` and `dist/server.cjs`. **State: APPROVED & IMPLEMENTED.**

## QDR-143 — Isolated Worktree & Tracking Boundary (2026-12-25)

**Question:** Where should Cycle 3 edits live and should external trackers be mutated?
**Selected by user:** Isolated git worktree `.worktrees/beyond-limits-v3` on `feat/beyond-limits-v3-grid-pipeline-cog` off `origin/master` (`c5777571`); root `main` untouched; in-repo tracking only (no push, merge, deploy, or external GitHub/Notion issue creation). **State: APPROVED & IMPLEMENTED.**

## QDR-144 — Plan-First Execution Gate (2026-12-25)

**Question:** How should Cycle 3 transition from planning to code?
**Selected by user:** Write the Implementation Plan artifact + repo TDD plan (`docs/plans/2026-12-25-beyond-limits-v3-tdd-plan.md`), audit with EGM Goldfish reviewers, and pause for approval before editing app code. **State: APPROVED & IMPLEMENTED.**

## QDR-145 — Spectral Sample Auth & Legacy Heuristic Replacement (2026-12-25)

**Question:** Should `GET /api/raster/stac/sample` be authenticated or public, and should `/api/context/earth-observation` adopt the COG sampler?
**Selected by user:** Public rate-limited `GET /api/raster/stac/sample` under `mapsLimiter`, and inject server-only `createCogReflectanceSampler()` with `failClosedOnUnavailable: true` into `contextRouteDeps.stacProvider` in `server.ts` so `/api/context/earth-observation` never uses the legacy `s2:vegetation_percentage` heuristic. **State: APPROVED & IMPLEMENTED.**

## QDR-146 — Parcel Drawer Placement & Pipeline Radius Control (2026-12-25)

**Question:** Where should the Cycle 3 planning/infrastructure cards mount and what radius options should be exposed?
**Selected by user:** Mount both `DevelopmentPipelineSection` (interactive `100m` / `250m` default / `500m` radius selector) and `GridCapacitySection` inside `ParcelPlanningTab.tsx` beneath `DevelopmentPrecedentSection`. **State: APPROVED & IMPLEMENTED.**



