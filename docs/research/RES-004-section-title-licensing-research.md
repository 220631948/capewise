<!--
FILE: docs/research/RES-004-section-title-licensing-research.md
PURPOSE: Research findings for RES-004 sectional title data vendor evaluation
<<<<<<< HEAD
<<<<<<< HEAD
<<<<<<< HEAD
LAST-VERIFIED: 2026-10-31 (relative-link repair only; vendor claims and research status not revalidated)
CHANGE NOTES:
  - 2026-10-31: Corrected nine relative link targets and the RES-004 heading fragment; no vendor, licensing or readiness outcome changed.
=======
LAST-VERIFIED: 2026-10-30
CHANGE NOTES:
  - 2026-10-30: Repaired 9 gating broken links (repo-root-style targets rewritten as ../ relative paths) — verify-doc-links.mjs now EXIT=0 over this file. Content and findings unchanged.
>>>>>>> b4dd33b1 (docs(plans): PRAR-X 2026-10-30 plan/reconcile lane — verification honesty, payment single-factory, PBI-015 conditional TDD, gate census + ledger handoff)
=======
LAST-VERIFIED: 2026-10-29
CHANGE NOTES:
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
=======
LAST-VERIFIED: 2026-10-29
CHANGE NOTES:
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
  - 2026-10-29: Created as part of RES-004 research spike
-->

# RES-004: Sectional Title Schemes Data Licensing & Feed Pricing - Research

**Status:** IN_PROGRESS  
**Research ID:** RES-004  
**Priority:** P1  
**Blocks:** PBI-015 (Sectional Title Schemes Ingestion), FEAT-PROP-001  
**Date:** 2026-10-29  

## Objective
Evaluate vendors (LexisNexis WinDeed, Lightstone, SearchWorks, DALRRD Deeds Office direct) for sectional title scheme/unit data linking door numbers and participation quotas (PQ) to parent erf boundaries. Determine if viable path exists under cost/licensing constraints.

## Known Information from Repository

### Vendor Market Intelligence (from competitive analysis)
<<<<<<< HEAD
<<<<<<< HEAD
- **Lightstone Property:** Dominates retail banking AVMs and historical deeds registry lookup. Pay-per-search barriers (R95–R350) per report. Restricts API access to institutional banking partners with enterprise minimum spends (> R15,000/month). ([docs/competitive/competitive-evidence.md:266-271](../competitive/competitive-evidence.md))
- **WinDeed (LexisNexis):** Deeds office data provider. Part of LexisNexis suite. ([docs/competitive/cape-town-competitors.md:41](../competitive/cape-town-competitors.md))
- **SearchWorks:** Listed as potential vendor for sectional title data. ([docs/plans/2026-10-29-res-004-rfi-and-tracking.md](../plans/2026-10-29-res-004-rfi-and-tracking.md))

### Cost Constraints
- **Success criteria:** Per-query cost under R8.00 OR monthly flat rate under R15,000
- **Hypothesis:** Commercial API aggregators charge R15–R35 per title pull ([docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md:108](../planning/07-RESEARCH-VALIDATION-BACKLOG.md))
- **DATA-004 notes:** Batch feeds range R15,000-45,000/month; per-pull API queries cost R12–R35 ([docs/planning/08-DATA-AND-LICENSING-BACKLOG.md:73](../planning/08-DATA-AND-LICENSING-BACKLOG.md))
=======
=======
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
- **Lightstone Property:** Dominates retail banking AVMs and historical deeds registry lookup. Pay-per-search barriers (R95–R350) per report. Restricts API access to institutional banking partners with enterprise minimum spends (> R15,000/month). ([docs/competitive/competitive-evidence.md:266-271](docs/competitive/competitive-evidence.md))
- **WinDeed (LexisNexis):** Deeds office data provider. Part of LexisNexis suite. ([docs/competitive/cape-town-competitors.md:41](docs/competitive/cape-town-competitors.md))
- **SearchWorks:** Listed as potential vendor for sectional title data. ([docs/plans/2026-10-29-res-004-rfi-and-tracking.md](docs/plans/2026-10-29-res-004-rfi-and-tracking.md))

### Cost Constraints
- **Success criteria:** Per-query cost under R8.00 OR monthly flat rate under R15,000
- **Hypothesis:** Commercial API aggregators charge R15–R35 per title pull ([docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md:108](docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md))
- **DATA-004 notes:** Batch feeds range R15,000-45,000/month; per-pull API queries cost R12–R35 ([docs/planning/08-DATA-AND-LICENSING-BACKLOG.md:73](docs/planning/08-DATA-AND-LICENSING-BACKLOG.md))
<<<<<<< HEAD
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
=======
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))

### Critical Requirements
- Link door/unit numbers and participation quotas (PQ) to parent erf boundaries
- Caching rights for hybrid DB model (critical)
- POPIA compliance - no natural person PII in client stores
- Coverage >80% of Cape Town metro sectional schemes
- "Not yet licensed" is acceptable per MS-12 if terms cannot be met

## Vendor Profiles

| Vendor | Known Position | Likely Strengths | Likely Concerns |
|--------|----------------|------------------|-----------------|
| **LexisNexis WinDeed** | Established SA deeds data provider | Broad coverage, established legal standing, likely has sectional title data | Enterprise-focused, may have high minimums, API access possibly restricted |
| **Lightstone Property** | Dominant in banking/AVM space | Good sectional scheme coverage, strong in property analytics | Heavy focus on institutional/banking clients, enterprise minimums (>R15k/month), API access gated |
| **SearchWorks** | Mid-tier provider | Possibly more flexible on terms for smaller customers | Less well-documented in repo, coverage unknown, may need more evaluation |
| **DALRRD Deeds Office (Direct)** | Official source | Authoritative source, potentially lower cost if direct access possible | Often bureaucratic, may not have modern API, licensing terms for commercial use unclear, fragmented batch files as noted in hypothesis |

## Recommendations

### Immediate Actions (Ready for Manual Execution)
<<<<<<< HEAD
<<<<<<< HEAD
1. **Use prepared RFIs** - All vendor templates are ready in [docs/plans/2026-10-29-res-004-rfi-and-tracking.md](../plans/2026-10-29-res-004-rfi-and-tracking.md)
=======
1. **Use prepared RFIs** - All vendor templates are ready in [docs/plans/2026-10-29-res-004-rfi-and-tracking.md](docs/plans/2026-10-29-res-004-rfi-and-tracking.md)
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
=======
1. **Use prepared RFIs** - All vendor templates are ready in [docs/plans/2026-10-29-res-004-rfi-and-tracking.md](docs/plans/2026-10-29-res-004-rfi-and-tracking.md)
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
2. **Start with Lightstone and WinDeed** - They have the most established coverage based on competitive analysis
3. **Focus on caching rights** - This is critical for the hybrid DB model architecture
4. **Get sample data** - Essential for validating coverage and data quality against the test cases in the RFI doc

### Cost Expectations
Given stated constraints (under R8/query OR under R15k/month), and market intelligence showing R12-35/query or R15k+ minimums, this may be challenging. Need to negotiate carefully or consider if "not yet licensed" is the outcome.

### Next Steps
- [ ] Review and dispatch RFIs to vendors (manual - per user approval)
- [ ] Track responses in the vendor matrix
- [ ] Evaluate samples against test cases
- [ ] Build cost projections
- [ ] Make recommendation (proceed / negotiate / not yet licensed)
- [ ] Update DATA-004 and PBI-015 queue status based on outcome

## References
<<<<<<< HEAD
<<<<<<< HEAD
<<<<<<< HEAD
- [RES-004 in Research Backlog](../planning/07-RESEARCH-VALIDATION-BACKLOG.md#res-004-sectional-title-schemes-data-licensing--feed-pricing)
=======
- [RES-004 in Research Backlog](../planning/07-RESEARCH-VALIDATION-BACKLOG.md#res-004-section-title-schemes-data-licensing--feed-pricing)
>>>>>>> b4dd33b1 (docs(plans): PRAR-X 2026-10-30 plan/reconcile lane — verification honesty, payment single-factory, PBI-015 conditional TDD, gate census + ledger handoff)
- [RES-004 Execution Plan](../plans/2026-10-29-res-004-execution-plan.md)
- [RES-004 RFI & Tracking](../plans/2026-10-29-res-004-rfi-and-tracking.md)
- [PBI-015 Queue Entry](../planning/15-NEXT-WORK-QUEUE.md)
- [DATA-004 in Data Licensing Backlog](../planning/08-DATA-AND-LICENSING-BACKLOG.md#data-004-deeds-office-registered-property-transfers)
=======
=======
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
- [RES-004 in Research Backlog](docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md#res-004-section-title-schemes-data-licensing--feed-pricing)
- [RES-004 Execution Plan](docs/plans/2026-10-29-res-004-execution-plan.md)
- [RES-004 RFI & Tracking](docs/plans/2026-10-29-res-004-rfi-and-tracking.md)
- [PBI-015 Queue Entry](docs/planning/15-NEXT-WORK-QUEUE.md)
- [DATA-004 in Data Licensing Backlog](docs/planning/08-DATA-AND-LICENSING-BACKLOG.md#data-004-deeds-office-registered-property-transfers)
<<<<<<< HEAD
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
=======
>>>>>>> 0a781224 (chore(sync): merge master into main (2026-10-30) (#530))
