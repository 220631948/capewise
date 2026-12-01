<!--
FILE: docs/competitive/reviews/2026-11-10-stage-b/zoom_out_report.md
PURPOSE: Stage 5 initial zoom-out and inventive-catalyst review of the Stage B proposal.
LAST-VERIFIED: 2026-11-10
CHANGE NOTES:
  - 2026-11-10: Initial Stage 5 review.
-->

# Stage 5 Zoom Out & Inventive Catalyst Review

## A. Zoom Out

| Sev | Line | Finding |
|---|---|---|
| 🔴 | 31, 194–202, 326–340 | **Licensing conflict unresolved; first slice proposes a public endpoint serving derived statistics that inherit the `RES-028` vs Document 08 contradiction.** The document recommends Document 08 as controlling authority but does not gate the slice on that resolution. External citation bar requires the DAR artefact before deployment (§7.1, §12 DoD). |
| 🔴 | 156–158, 210, 361 | **Capability matrix self-contradiction: proposal treats DMS 2015 rights engine (`CAP-005`) as `CURRENT` differentiator; Document 02 records `CAP-026`/`027` as `PARTIAL` with 11/12 zones on SR1 fallbacks and scheme text (`DATA-012`) `BLOCKED`.** The headroom classification depends on rule coverage the codebase lacks. The DoD (§12) does not carry the L316 gate. |
| 🟡 | 287–296 | **Provenance footer design assumes equal rigour for roll-derived and rule-derived tiles, but Document 02 shows rule provenance is 92% fallback.** Users will see the same footer on "share with additional dwelling" as on "median municipal value" — a trust-surface regression vs the competitor's FAQ discipline. |
| 🟡 | 24, 130 | **Executive summary makes a market conclusion ("CapeWise cannot win") that the document concedes no observation supports (L70).** Derived, not Observable; under external citation it is a reputational exposure. |
| 🟡 | 330 | **"Cannot be copied" overreaches.** Neither competitor currently computes entitlement; both could. Defensible claim is "neither does". |
| 🟡 | 298 | **Strict 100/90 threshold (owner decision) appears nowhere in the document.** The insufficient-evidence trigger is "suburb has no parcels" (L298), so a suburb with 101 parcels and 12 classified renders a distribution. §12 DoD contains no threshold. |
| 🟡 | 224, 232, 334 | **"No schema change" contradicts "persists an aggregate plus a seeded audit sample" (§8).** The audit sample is not mentioned anywhere — no keying, no store, no retention. A retained per-parcel sample is a PI store even without owner names. |
| 🟢 | 17, 345 | **§14 honestly lists what the document does not establish, but the first slice's approval gate (§12) does not require any of them to close.** The gate is smaller than the disclaimer implies. |
| 🟢 | 89, 330 | **The differentiator is framed as "what the competitor explicitly declines", but the competitor could enter entitlement tomorrow.** The moat is first-mover plus provenance discipline, not structural exclusion. |
| 🟢 | 247 | **"Guest-readable to match `CAP-001`" cites an auth-gated precedent.** The map's data routes are now auth-gated; the justification must stand on its own. |

## B. Inventive Catalyst

The document accepts a trade-off: **rule coverage is incomplete (SR1 fallbacks in 11/12 zones, `DATA-012` blocked), but the slice ships anyway with a provenance footer that presents the output as equally trustworthy as roll-derived numbers.**

**Transform candidate:** Invert the tile contract — every rule-derived tile carries a badge "rule coverage: SR1 fallback / gazette not verified" and is gated on `DATA-012`; roll-derived tiles carry the DAR footer. The trade-off (incomplete rules) becomes a visible design constraint rather than a hidden one. This removes scope (no new data) and adds only a label and a gate that §11 already names.

---

**Counts:** 🔴 2, 🟡 5, 🟢 3. Both reviewer sections complete.