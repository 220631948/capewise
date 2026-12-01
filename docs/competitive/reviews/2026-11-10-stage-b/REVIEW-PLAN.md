<!--
FILE: docs/competitive/reviews/2026-11-10-stage-b/REVIEW-PLAN.md
PURPOSE: Defines how the Stage B feature-expansion proposal is reviewed before the first slice is approved. Plans review only; authorizes no product code, schema, deployment, or pricing change.
LAST-VERIFIED: 2026-11-10
CHANGE NOTES:
  - 2026-11-10: Initial review plan. Binds review ranges, reviewer roster, context pack, convergence rules, and the 8-invocation budget.
-->

# Review Plan — Stage B Feature-Expansion Proposal

> **Status:** PROPOSED. The approval gate in the Stage B proposal stays held.
> **Scope:** review of `docs/competitive/2026-11-10-stage-b-feature-expansion-proposal.md` only.
> **Authorizes:** report files under `docs/competitive/reviews/2026-11-10-stage-b/`. Nothing else.

## 1. Purpose

The Stage B proposal recommends a first slice (`EXP-01`, Suburb Development Headroom) and asks for five decisions. Four of those decisions shape the review itself and must be fixed before reviewers are dispatched, because they change the severity bar:

| Input | Why it changes the review |
|---|---|
| Decision consequence | Internal approval tolerates open unknowns; external or partner citation does not. |
| Release posture of the first slice | A free public surface is redistribution; an internal surface is not. The review's legal finding depends on this. |
| Pilot suburb rule | Determines whether §12's definition of done is testable. |
| Exclusion policy | Determines whether the provenance footer is honest or decorative. |

This plan therefore runs in two steps: settle those inputs with the author, then dispatch.

## 2. Decisions already accepted

Accepted by the user on 2026-11-10 as agent-recommended. Recorded here so reviewers do not re-litigate them.

| ID | Decision | Status | What it does **not** authorize |
|---|---|---|---|
| D1 | Compete on *what may be built*, not on price transparency | ACCEPTED | Does not delete the price work already in the repository. |
| D2 | `EXP-01` Suburb Development Headroom is the first slice | ACCEPTED | Does not clear §7 and does not permit code before this review closes. |
| D3 | `docs/planning/08` prevails over `RES-028`; `RES-028` downgraded to "policy basis only" | ACCEPTED | Does not itself grant item-level clearance for `DATA-001`–`DATA-003`. |
| D4 | Corpus correction is a separate follow-up task | ACCEPTED | Does not make the current corpus quotable in the meantime. |
| D5 | Owner-name fields stripped at ingest, never exposed | ACCEPTED | Does not cover other personal information that may sit in the roll. |

**Reviewer instruction:** treat D1–D5 as fixed. Findings that argue for `EXP-07`, `EXP-08`, or for treating `RES-028` as closing the licensing question are out of scope and will be declined.

### 2.1 Interview outcomes (2026-11-10)

These answers bind the review. They are owner decisions, not reviewer findings.

| ID | Answer | Consequence for this review |
|---|---|---|
| Q1 | **External citation** | An unresolved data right, an uncited claim, or a corpus contradiction repeated as current is a Blocker, not a tracked unknown. |
| Q2 | **Public free with attribution** before item-level clearance | Free is redistribution. The legal reviewer must either justify free display under the CoCT policy with the attribution block, or record an explicit accepted risk with a named owner. It cannot pass as an internal-only step. |
| Q3 | **Persona-nominated pilot** | The list is not a sample. The evidence note must say the distribution describes those suburbs only. |
| Q3a | **QDR-060 / QDR-052-053 conflict surfaced** | `QDR-060` keeps buyers as research candidates; the repeated governance block holds new wedge features until three paid-and-delivered orders plus twelve conversations. The proposal cites neither. This is a Blocker unless the override is recorded. |
| Q3b | **Override for a non-commercial pilot** | Owner decision: non-commercial internal pilot, no customer contact, no paid surface, no launch claim. Launch remains gated. Requires a dated line in the review record and an entry in the planning decision register before external citation. |
| Q3c | **Pilot list** | Retreat, Grassy Park, Muizenberg, Strandfontein, Tokai, Lakeside, Rondebosch (normalised from the owner's "Rondebosche"). |
| Q4 | **Strict threshold: ≥100 parcels and ≥90% classified** | Suppressed suburbs are reported with reasons. A suppressed suburb is evidence about the classifier, not a failure to hide. |
| Q5 | **Aggregate plus seeded audit sample** | Sample size and seed are artefact metadata. The sample is derived data and carries the same clearance note. It is not a parcel-value publication surface. |
| Q6 | **Rewrite affected corpus sections** | Three files: `competitive-research-ledger.md`, `competitive-matrix.md`, `competitor-feature-gaps.md`. Post-review action, not part of the review diff. |
| Q7 | **Review first, rewrite after** | §4 stays accurate during review. The rewrite lands with a link check, a governance gate, and a dated note in §4. |
| Q8 | **Omit pricing entirely** | The document states that monetisation is out of scope and asserts no price. Reviewers check that no CapeWise price, tier, or implied paid boundary appears. |

## 3. Review target binding

**TargetFile:** `docs/competitive/2026-11-10-stage-b-feature-expansion-proposal.md` (370 lines).

| Range | Lines | Contents | Used by |
|---|---|---|---|
| `FeatureRange` | 1–325 | Method, findings, reconciliation, opportunities, licensing, architecture, legal, UX, backlog | Stages 5–8 |
| `DetailedRange` | 326–370 | §12 first slice, §13 decisions, §14 limits | Stage 9 |

**Split rationale.** The document has no `## Implementation Plan`, `## Work Breakdown`, or `## Implementation Steps` header, so the standard automatic split does not apply. `## 12. First slice — specification for approval` is the only implementation-shaped block and is the correct Stage 9 target; §13–14 constrain it and are included so the reviewer can judge whether the slice's own approval conditions are stated. The Stage 3 ambiguous-boundary rule is satisfied by recording this choice rather than silently defaulting to full file.

Reviewers must not edit the target. Findings only.

## 4. Stage map

Goldfish personas are at `/home/mr/.config/opencode/egm/bundle/agents/`. Standards are at `/home/mr/.config/opencode/egm/bundle/resources/document_standards/`.

| Stage | Reviewers (persona files) | Range | Standard | Output |
|---|---|---|---|---|
| 5 — Initial Zoom Out | `zoom_out.md`, `inventive_catalyst.md` | full file | `zoom-out-standard.md` | `zoom_out_report.md` |
| 6 — Comprehension | `comprehension.md` | full file | none (self-containment test) | `comprehension_report.md` |
| 7 — Critic | `design_critic.md`, `structural.md`, `style.md` | 1–325 | `feature-spec-standard.md` | `critic_report.md` |
| 8 — Intermediate Zoom Out | `zoom_out.md`, with Stage 5–7 reports supplied | full file | `zoom-out-standard.md` | `intermediate_zoom_out_report.md` |
| 9 — Implementation Readiness | `implementation_readiness.md`, `codebase_details.md`, `style.md` | 326–370 | `implementation-readiness-standard.md` | `implementation_readiness_report.md` |

Stage 6 must return the paraphrase, not only findings. A comprehension report with findings and no paraphrase is incomplete.

## 5. Context pack (`GoldfishContext`)

Every reviewer except Stage 6 receives this list. Stage 6 reads the target alone, because it tests self-containment.

| File | Why it is in the pack |
|---|---|
| `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` | Source of every `CAP-*` status cited in §5 and §14 |
| `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` | Register of record for `DATA-001`–`DATA-004`, `DATA-012` |
| `docs/research/RES-028-cadastral-municipal-reuse-rights.md` | The conflicting position in §7.1 |
| `docs/competitive/competitive-research-ledger.md` | Claims contradicted in §4 |
| `docs/competitive/competitive-matrix.md` | The 48/48 instrument |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Dispatch authority; proves no work item was claimed |
| `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md` | `QDR-060` and the decision register the override must join |
| `docs/planning/04-COMMERCIAL-FEATURE-PORTFOLIO.md` | Price hypotheses that Q8 excludes; the reviewer checks none leaks into the slice |
| `docs/planning/05-PRODUCT-BACKLOG.md` | Backlog registration rules cited in §11 |
| `AGENTS.md` (root) | Constraints: tokens, ten UI states, route-auth parity, file headers, commands |
| `docs/AGENTS.md` | Documentation-source hierarchy and header rules |
| `investigation.cany/investigation/findings.md` | `fnd_1`–`fnd_9` |
| `investigation.cany/evidence/` | The 20 evidence records the proposal cites |

Stage 9 additionally reads `server.ts`, `src/pages/app/map/`, `src/components/map/`, and `src/services/SpatialComputationService.ts` to test the reuse claims in §8. No reviewer writes to those paths.

Reviewers may not open the competitor's live pages. The clean-room evidence record is fixed; a new observation would sit outside the ledger and could not be cited. Findings that depend on re-observation are recorded as **Unknown**, not asserted.

## 6. CapeWise checks injected into every reviewer prompt

These are repository rules a generic EGM reviewer will not know. Each reviewer must check them where its range touches UI, routes, or commands.

1. Every repository claim carries `file:line` or an existing evidence ID. An evidence ID that does not resolve in `investigation.cany/evidence/` is a Blocker.
2. Design tokens: `primary-*`, `surface-50–900`, `state-*`, `focus-ring`. No raw hex, no `indigo-*`, no `white`/`black`/`slate-*`/`zinc-*` for surfaces. `surface-950` only inside `.public-editorial`.
3. The ten UI states are all required. "Insufficient evidence" is a first-class state, not an error path.
4. No governance markers (`AGENTS.md §N`, `Spec §N`) in user-reachable output, including the provenance footer.
5. `npm test` does not exist. Valid commands are `npm run lint`, `npm run test:quality`, `npm run test:all`, `npm run security:scan`, `npm run governance:gate`.
6. Any new source file carries the `FILE:` header. Any new `docs/` file carries the slim header.
7. New public read route must be added to the route-auth parity test and must not return 401/403 to a guest. A test proving that is part of the slice.
8. No new runtime dependency, schema change, secret, provider, or outbound call.

## 7. Severity, convergence, and the approval rule

**Severity**
- 🔴 **Blocker** — the slice would be unlawful, unsafe, unbuildable as written, would publish a claim the data cannot support, or cites evidence that does not exist.
- 🟡 **Major** — a decision needed before coding is missing, contradictory, or untestable.
- 🟢 **Nit** — wording, ordering, formatting.

**Round rules (from the review-loop standard)**
- Settled = contested or accepted without a fix. Do not re-open a settled finding.
- A fixed finding re-opened by a fresh reviewer means the fix failed. Re-open it.
- Clean round = no un-settled Blocker or Major. A reviewer recorded as **not run** makes the round not clean.
- Converged = two consecutive clean rounds. Cap = 5 rounds.

**Approval rule for this task:** the first slice may move to implementation planning only when
1. Stage 9 has no open Blocker or Major,
2. the three domain reviews have no open Blocker or Major,
3. the licensing note named in §7 of the proposal exists as a dated artefact, including an explicit finding on free public display as redistribution,
4. the non-commercial pilot override is recorded in the review record and in the planning decision register,
5. the pilot suburb list and the strict 100/90% threshold appear in the slice's definition of done, and
6. the user has approved the reviewed first slice in chat.

Nits are recorded and do not block. The corpus rewrite is **not** an approval condition; it is the first post-approval task.

## 8. Invocation budget and batching

Root `AGENTS.md` §21 caps subagents at 3 concurrent and 8 invocations per task. This plan uses exactly 8, at depth 1.

| Batch | Concurrent jobs | Count |
|---|---|---|
| 1 | Stage 5 (zoom out + inventive catalyst) · evidence audit · legal/POPIA/security review | 3 |
| 2 | Stage 6 (comprehension) · strategy/commercial review | 2 |
| 3 | Stage 7 (critic: design, structural, style) | 1 |
| 4 | Stage 8 (intermediate zoom out) | 1 |
| 5 | Stage 9 (readiness, codebase details, style) | 1 |

Because the EGM reviewer types are not registered in this harness, each job is a `general` subagent told to read its persona file(s) first, then the standard, then the target. Multi-reviewer stages are one job with clearly separated sections per persona; the report must state `completed` or `not run` for each named reviewer. A reviewer that fails twice is recorded as not run, never as zero findings.

**Domain reviewers (Batch 1 and 2):**
- `dexter-researcher` — evidence audit: resolve every evidence ID, check every Observable/Derived/Hypothesis/Unknown label, check that no Observable claim exceeds the recorded page, check the two invalid 404 captures are not cited.
- `courage-security` — legal/POPIA/security: licensing conflict, owner-name handling, competitor-terms compliance, disclaimer adequacy, endpoint auth and rate limiting, POPIA exposure.
- `lelouche-strategist` — strategy and commercial coherence, including the Edd questions: who pays, how much, why now, and whether `EXP-01` beats spending the same effort on corpus correction.

## 9. Outputs

All under `docs/competitive/reviews/2026-11-10-stage-b/`, each with a slim header:

```
REVIEW-PLAN.md                    (this file)
zoom_out_report.md
comprehension_report.md
critic_report.md
intermediate_zoom_out_report.md
implementation_readiness_report.md
evidence_audit.md
legal_security_review.md
strategy_review.md
consolidated_review_report.md     (cross-stage dedupe + traceability matrix)
goldfish_review_report.md         (only if fixes are proposed at a resolution gate)
```

No fixes are applied to the Stage B proposal until the resolution gate. Application is a separate, explicit step.

## 10. Interview record

All planned inputs were asked and answered on 2026-11-10. Answers and consequences are in §2.1. Three follow-ups were needed on the pilot selection: the first two answers chose a nomination mode without transmitting a list, and the third surfaced the `QDR-060` / `QDR-052-053` conflict that the proposal omits.

No input remains pending. Dispatch may proceed.

## 11. Non-goals and risks

**Non-goals**
- No re-observation of either competitor.
- No rewrite of the Stage B proposal during review.
- No source, schema, route, deployment, pricing, or customer-contact change.
- No registration of `EXP-*` items in `docs/planning/05-PRODUCT-BACKLOG.md`.

**Risks to the review itself**
- Reviewers invent repository facts. Mitigation: citation requirement in §6 and a verification pass on every `file:line` before it enters the consolidated report.
- The review converges on wording while licensing stays open. Mitigation: the approval rule in §7 condition 3.
- One subagent carries three personas and produces three shallow reviews. Mitigation: the report must show a separate findings block per persona; a merged block is treated as incomplete.
- The line ranges shift if the target is edited. Mitigation: re-read and re-bind ranges before every batch, as the loop driver requires.

## 12. Execution sequence

1. ~~Ask the interview questions~~ Done 2026-11-10; outcomes in §2.1.
2. ~~Write answers into this plan~~ Done; §2.1, §5, §7 and §10 updated.
3. Confirm the non-commercial pilot override is visible to every reviewer before Batch 1; the planning decision register entry follows after approval.
4. Batch 1 (3 jobs). Verify every cited `file:line` and evidence ID.
5. Batch 2 (2 jobs). Same verification.
6. Batch 3 (1 job). Then a resolution gate: contest, propose fix, escalate, decline.
7. Batch 4 (1 job), supplying the Stage 5–7 reports.
8. Batch 5 (1 job), supplying the Stage 9 target range only.
9. Write `consolidated_review_report.md` with the traceability matrix and the open-findings list by severity.
10. Present the approval gate. Do not start implementation planning until §7's six conditions hold.
11. After approval, rewrite the three corpus documents, run `node scripts/qa/verify-doc-links.mjs` and `npm run governance:gate -- --dir .`, and add the dated note to §4.
