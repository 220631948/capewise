<!--
FILE: docs/competitive/reviews/2026-11-10-stage-b/strategy_review.md
PURPOSE: Strategy and commercial review of the Stage B proposal.
LAST-VERIFIED: 2026-11-10
CHANGE NOTES:
  - 2026-11-10: Initial strategy/commercial review.
-->

# Strategy & Commercial Review

---

### A. Strategy (Lelouch)

**Goal:** Establish a defensible, licensable commercial wedge that CapeWise can own without conceding the incumbent's strongest ground (price transparency / municipal value coverage).

**Opponent/Obstacle:** The document's **own framing is the opponent**. It presents a "clean-room competitor observation" that systematically dismantles CapeWise's prior positioning (48/48 score, "sole platform" claim, ten-competitor completeness) and concludes the only winning column is *what may be built*. But the proposal then **buries this insight under procedural gating** — licensing conflict (§7), corpus correction (§13.4), RES-028 downgrade (§13.3) — none of which the Stage B document can resolve. The real enemy is **the gap between the strategy the evidence demands and the process the document allows**. The incumbent (Cape Town Property Prices) has already trained the market to expect provenance, limitations, and error bars. CapeWise ships a provenance footer or it ships nothing credible.

**Three possible moves:**

1. **Approve EXP-01 as specified** — narrow vertical, offline build, read-only endpoint, provenance footer. Treats licensing conflict as a "record the disclaimer, ship the pilot" problem. Fastest to market, but leaves RES-028 vs Doc 08 unresolved for any paid surface.
2. **Redirect to EXP-03 (Parcel Opportunity Brief)** — higher per-user value, but depends on `CAP-005` per-zone rule coverage and `DATA-012` (scheme text, currently `BLOCKED`). Slips the pilot by months and re-introduces the licensing surface the document tried to avoid.
3. **Run a "concierge pilot" first** — hand-assemble 7 South Peninsula suburb headroom cards using existing data, deliver as sealed PDFs (R200 wedge already in motion), validate demand before writing a single line of automation. This is what the R200 wedge (PBI-R200) already authorizes.

**Best move: Move 3 → Move 1.** The R200 concierge wedge (FEAT-COMM-002, PBI-R200) is **already approved, planned, and in NOW READY** (15-NEXT-WORK-QUEUE.md §1.A #0). It delivers the EXP-01 value proposition *manually* to real buyers, generates the first paid transactions, and proves the "what may be built" narrative with actual customers. EXP-01 automation follows *after* 3 paid deliveries + 12 conversations (QDR-052/053 gate). The document's §12 "first slice" should be re-scoped as "automate what the concierge pilot proves," not "build and hope."

**Risks + Contingency:**
- **Risk:** Licensing conflict (§7.1) blocks any *paid* derived-statistics surface. **Contingency:** Keep pilot free/public with attribution (Q2), charge only for the sealed dossier artefact (CAP-010/023), not the aggregate statistics. The provenance footer is the product.
- **Risk:** Corpus correction (§13.4) never happens; 48/48 claim remains quotable. **Contingency:** Add a `governance:gate` rule that fails CI if the 48/48 string appears in any file outside `docs/archive/`.
- **Risk:** The "7 South Peninsula suburbs" pilot (Q3c) yields uninteresting distributions (e.g., all SR1, no headroom). **Contingency:** Pre-screen the 7 suburbs using existing `CAP-005` engine; if median headroom < 15%, swap suburbs before pilot launch.

**Premise challenge:** The document asks "Accept strategic posture: compete on what may be built?" The correct question: **"Has the owner already accepted this via PBI-R200?"** Yes — the R200 wedge *is* the "what may be built" wedge. Stage B is not proposing a new strategy; it is documenting the competitive rationale for a strategy already in motion. The approval gate (§13.2) should be a formality acknowledging alignment, not a new decision.

---

### B. Commercial (Eddie)

**Who pays?**  
**Not "the market."** The document omits pricing entirely (Q8: "Omit pricing entirely"). That *helps* an external reader by not anchoring to unvalidated hypotheses (R350/R450/R850/R2,450 all marked `HYPOTHESIS` in Doc 04, contradicted by three commercial mirrors). But it *hurts* by leaving the value proposition unpriced — a reader cannot evaluate "is this worth building?" without a revenue model.  
**Real answer:** The **first buyer** is the R200 concierge customer (PBI-R200) — an estate agent or registered planner who pays R200 total for a single-erf sealed snapshot. The **second buyer** is the Professional tier (R850/mo) who wants unlimited dossiers + comparable sales. The **third buyer** is Developer/Team (R2,450/mo) who needs 3D massing + site assembly. EXP-01 (Suburb Headroom) is a **lead magnet for tier 2/3**, not a direct revenue line.

**How much?**  
R200 per dossier (concierge) → R850/mo (Professional) → R2,450/mo (Developer). EXP-01 itself is **free public with attribution** (Q2). It converts by showing the "what may be built" layer that neither competitor offers, then gating the parcel-level brief (EXP-03) and sealed dossier (EXP-04) behind the Professional tier. The document's "strict 100/90 threshold" (Q4) for the pilot is a **quality bar, not a pricing signal**.

**Why now?**  
Because the **R200 wedge is live** (PBI-R200 in NOW READY, commercial payment gateway PBI-039 merged to master). The incumbent (Cape Town Property Prices) just proved the market pays R500/mo for *arithmetic on municipal numbers*. CapeWise's entitlement engine is the only product that answers "what can I build?" — a question the incumbent explicitly refuses. The pilot's **non-commercial override (Q3b)** is not a cul-de-sac; it is the **on-ramp**. Free public suburb cards build the provenance reputation the competitor established; the sealed dossier (R200) monetizes the trust. The cul-de-sac would be building EXP-01 automation *before* proving someone pays for the output.

**Relevance of R200 / Professional / Dossier hypothesis to first slice:**  
**Directly relevant.** EXP-01 is the *top-of-funnel* for the dossier products. The provenance footer (EXP-02) is the *trust signal* that justifies the R200 → R850 upsell. The document correctly identifies this but buries it in §10 UX spec instead of leading with it.

**Flat findings (severity, target line, finding, evidence):**

| Severity | Target | Finding | Evidence |
|---|---|---|---|
| 🔴 | §12–13 | First-slice approval gate (§13.2) treats EXP-01 as a new decision, but PBI-R200 (R200 concierge wedge) already authorizes the same value proposition in NOW READY. Duplicate authorization path. | 15-NEXT-WORK-QUEUE.md §1.A (PBI-R200), docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md |
| 🔴 | §7.1 | RES-028 vs Doc 08 licensing conflict blocks any *paid* derived-statistics surface. Document recommends downgrading RES-028 but provides no mechanism to clear item-level terms for `DATA-002`/`003`. | Doc 08 §Master inventory: "Source/collection-specific terms require review", "not blanket-cleared" |
| 🟡 | §12 | "Estimated shape: small" assumes `DATA-012` (scheme text) is not needed for rule claims. But §7.2 row `DATA-003` states headroom **rule claims per zone are not defensible until `DATA-012` closes**. The slice either ships counts only (no rule claims) or ships unverified claims. | §7.2: "scheme text is `DATA-012` `BLOCKED` with no gazette version" |
| 🟡 | §10 | Provenance footer specified as "never collapsed by default" but no design token or component exists. `src/index.css` has no `provenance-footer` token; `ProvenanceFooter` component does not exist in codebase. | grep -r "ProvenanceFooter" src/ → no hits; src/index.css lacks provenance tokens |
| 🟡 | §3.1 table | Competitor's AIT badge runs through *planning* layers (development focus areas, new development areas, City land sales) — not just price. EXP-01 only shows headroom counts, not the planning layers that gate development. Misses the competitor's actual paid boundary. | §3.1: "Three layers carry an AIT badge — development focus areas, new development areas, City land sales" |
| 🟢 | §8 | Offline build + read-only endpoint + reuse existing drawer is correct architecture. No new infra, no schema change, guest-readable. Aligns with `CAP-001` parity. | §8: "no new infrastructure, no schema change, no new runtime dependency" |
| 🟢 | §13.5 | Owner-name strip at ingest (D5) is correct — reduces POPIA exposure, removes field product has no use for, aligns with competitor keeping it behind paid boundary. | §7.3.1: "strip owner-name fields at ingest and record that decision" |
| 🟢 | §14 | Document honestly lists what it does NOT establish (DMS correctness, market demand, competitor accuracy, pilot interest). Prevents overclaiming. | §14 bullets 1–6 |

**What I skipped / risk you must know:**  
- Did not verify the 7 South Peninsula suburbs exist in the cadastre and have non-trivial headroom distributions. Pilot could yield "all SR1, zero additional dwellings" — making the demo unimpressive.  
- Did not check if `CAP-005` (DMS 2015 engine) actually covers the 7 pilot suburbs' zones. `CAP-026` records 11 of 12 zones on SR1 fallbacks — the engine may not differentiate.  
- The R200 concierge wedge (PBI-R200) and EXP-01 automation are **two different code paths** (manual vs automated). Conflating them in §13.2 creates a false dichotomy. They should be sequenced: concierge first, automate second.