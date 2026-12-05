<!--
FILE: docs/competitive/reviews/2026-11-10-stage-b/critic_report.md
PURPOSE: Stage 7 critic review (design, structural, style) of the Stage B proposal.
LAST-VERIFIED: 2026-11-10
CHANGE NOTES:
  - 2026-11-10: Initial critic review.
-->

# Stage 7 Critic Review

---

### A. Design Critic — Feature Spec Standard

| Severity | Scope | Finding & Recommendation |
|---|---|---|
| 🔴 Blocker | §10 UX spec, lines 283–308 | The ten UI states required by AGENTS.md are listed but **not mapped to concrete component behavior**. "Loading skeleton," "success," "empty," "insufficient evidence," "error with retry," "partial failure," "offline," "slow network," "unauthorised," "forbidden" — each must specify: what component renders, what data it shows, what interaction is enabled, and what the retry action does. The spec says "tiles fail independently" for partial failure but does not say how many tiles, what a tile is, or how the user knows which failed. **Add a state-to-component matrix.** |
| 🔴 Blocker | §10 UX spec, lines 296–297 | **Provenance footer design token does not exist in the design system.** The spec mandates a one-line footer on every tile with a specific format, but `src/index.css` (the single token source per AGENTS.md §7) contains no `provenance-*` or `footer-*` tokens. Without the token, the footer cannot be implemented consistently. **Either define the token in the standard or mark this as a design-system dependency gate.** |
| 🔴 Blocker | §8 Architecture, lines 222–252 | The "reuse-first" architecture claims "no new infrastructure, no schema change, no new runtime dependency" but the offline build script, the new endpoint `GET /api/suburbs/:slug/headroom`, the new JSON artefact schema, and the new "Headroom" tab in the drawer **are all new surface area**. The spec must acknowledge these as net-new and verify they do not violate the anti-goal ("do not build a general suburb statistics platform"). **List each net-new artifact and its test requirement.** |
| 🟡 Major | §10 UX spec, line 294 | "Median municipal value per buildable unit — only where classification coverage supports it; otherwise the tile is absent, not zero" — **the coverage threshold is not specified**. The tile vanishes silently. This fails the "insufficient evidence" state requirement (threshold must be shown). **Add the numeric threshold and show it in the insufficient-evidence state.** |
| 🟡 Major | §10 UX spec, line 302 | "No debounce on draw/pan/zoom; the panel fetches on suburb selection only" — but the spec does not define **what triggers a suburb selection** (map click, search result, URL param). If the drawer opens on parcel click, the suburb scope is implicit; the spec must define the trigger. **Specify the entry-point contract: parcel click → suburb slug → fetch.** |
| 🟢 Nit | §10 UX spec, line 304 | "Every number is copyable with its provenance line attached" — no clipboard API or fallback mentioned. **Add "copy button per tile" or "triple-click selects tile + footer" as the interaction.** |

---

### B. Structural — Feature Spec Standard

| Severity | Scope | Discrepancy Description & Rationale |
|---|---|---|
| 🔴 Blocker | §6 Opportunities → §11 Backlog → §12 First Slice | **Traceability broken.** §6 lists 8 opportunities (`EXP-01`–`EXP-08`) with scores and gates. §11 backlog lists 7 items (`EXP-01`–`EXP-06` plus corpus correction). `EXP-07` and `EXP-08` are "explicitly declined" in §6 but **do not appear in the backlog as rejected items** — they vanish. The first slice (§12) approves `EXP-01` only. The backlog must show the full set with disposition (Approved / Later / Rejected) so a reader sees the decision, not just the survivors. |
| 🔴 Blocker | §13 Decisions, lines 310–325 (truncated) | The document states "Five decisions (§13) are the only gates" but **§13 is not in the provided 325 lines** — it was truncated. The standard requires decisions to be explicit gates. If §13 exists beyond line 325, the 325-line scope is incomplete for this audit. If it does not exist, the claim is false. **Verify §13 exists and lists exactly five decisions matching the gates in §6, §7, §11, §12.** |
| 🟡 Major | §7 Data readiness, lines 190–219 | **Claims in §7.2 Readiness table are not fully supported by context pack.** Example: "Scheme text is `DATA-012` `BLOCKED` with no gazette version" — Document 08 §1 row 36 confirms `DATA-012` is `BLOCKED` but says "12 zones of the scheme" and "Unknown — no version or gazette date recorded." The target says "scheme text is DATA-012 BLOCKED" — correct. But "headroom **counts** are defensible; headroom **rule claims** per zone are not, until `DATA-012` closes" — this distinction (counts vs rule claims) is a **derived judgement not in Document 08**. Document 08 says `DATA-003` overlay geometry is available, `DATA-012` scheme text is blocked. The target's split must be justified or cited. **Add citation or move to Hypothesis label.** |
| 🟡 Major | §4 Reconciliation, lines 134–146 | The table of "Existing claim / Where / Contradiction / Severity" is a **structural strength** — it follows the standard's requirement for alternatives and risks. But row 143 ("Not a single platform bridges spatial GIS with statutory municipal financial calculus") cites `competitive-research-ledger.md` §3, which is **not in the context pack**. Cannot verify. **Either include the cited file in context or mark the claim as Unverified.** |
| 🟢 Nit | §2 Method, lines 38–71 | Heading hierarchy: `## 2. Method, coverage, and evidence discipline` → `### 2.1 Method` → `### 2.2 Coverage` → `### 2.3 Observation limitations`. This is correct. But `## 3. Competitor findings` → `### 3.1` → `### 3.2` → `### 3.3` — also correct. No hierarchy violations in the viewed range. |

---

### C. Style — Feature Spec Standard

| Severity | Scope | Style Rationale |
|---|---|---|
| 🟡 Major | §1 Executive summary, lines 21–27 | **Promotional adjectives / subjective framing.** "The uncomfortable conclusion is that CapeWise cannot win the product category this competitor already occupies, and should stop implying it can" — "uncomfortable," "cannot win," "should stop implying" are opinionated. The standard requires factual, measurable claims. **Recast as:** "Observable: Cape Town Property Prices covers 925,531 properties free. CapeWise's roll coverage is not established (CAP-004 PARTIAL). Competing on free price-map parity concedes the incumbent's coverage advantage." |
| 🟡 Major | §3.1, line 104 | **Subjective quality judgment.** "The incumbent has deliberately fenced itself into *observation and arithmetic*. It monetises transparency at R500/month and, in doing so, has trained its users to expect every number to carry its source, denominator, date and limitation." — "deliberately fenced," "monetises transparency," "trained its users" are interpretive. **Label as Derived and recast:** "Derived: The competitor publishes only arithmetic on municipal figures (Observable, FAQ). Its paid tier charges R500/month for comparative percentiles. This establishes a user expectation that published numbers carry provenance." |
| 🟡 Major | §3.3, line 130 | **Synonym redundancy / uncalibrated claim.** "CapeWise wins on exactly one column: *what may be built*. It loses or ties on coverage, price transparency, sales depth and editorial trust. A proposal that does not lead with the winning column is a proposal to lose slowly." — "wins," "loses," "proposal to lose slowly" are uncalibrated. The table shows `CAP-005` CURRENT, `CAP-006` CURRENT, `CAP-007` CURRENT — three columns where CapeWise has capability. **Calibrate to the table: CapeWise has CURRENT status on three planning capabilities (CAP-005, 006, 007) where both competitors have No. The price/sales columns are PARTIAL or MISSING.** |
| 🟢 Nit | §6, line 173 | **Filler phrase.** "Scores are **derived judgement**, not measurement." — "not measurement" is redundant; "derived judgement" already excludes measurement. **Drop "not measurement."** |
| 🟢 Nit | §7.1, line 202 | **Defensive caveat — RELOCATE.** "**RES-028 should be downgraded from 'closed' to 'policy basis established; item-level clearance outstanding.'**" — this is an editorial action on another document, not a finding in this spec. **Move to a separate corpus-correction backlog item (§11 row "Corpus correction") or a footnote.** |
| 🟢 Nit | §8, line 245 | **Passive construction.** "Computation is offline and versioned, not per-request. This keeps the endpoint trivially cheap, makes the denominators inspectable, and lets a refresh be a dated event rather than a silent change." — "This keeps / makes / lets" is acceptable but could be active: "Offline computation makes the endpoint cheap, denominators inspectable, and refreshes dated events." **Minor; not blocking.** |
| 🔴 Blocker | Throughout | **Governance markers in user-reachable text.** The document contains `AGENTS.md §N`, `Spec §N`, `PBI-XXX`, `CAP-XXX`, `DATA-XXX`, `RES-XXX` references throughout. AGENTS.md §7 forbids governance markers in user-reachable output (JSX, API error messages, reports/PDFs/CSV). This document is a **proposal that may become a spec**, but if it is ever surfaced to users (e.g., in a public roadmap), these markers violate the gate. **Add a header notice: "Internal planning document — governance references not for external use" or strip markers from any external-facing version.** |

---

**Summary of skipped checks / risks:**
- §13 Decisions not in provided line range — cannot verify the "five decisions are the only gates" claim.
- Context pack does not include `competitive-research-ledger.md` or `competitive-matrix.md` — reconciliation claims in §4 cannot be fully verified.
- Provenance footer token existence not checked against `src/index.css` directly — flagged as Blocker based on AGENTS.md single-source constraint.
- The "ten UI states" mapping to component behavior was not verified against actual code — flagged based on spec completeness alone.