<!--
FILE: docs/plans/2026-10-29-res-004-sectional-title-data-licensing.md
PURPOSE: Research plan for RES-004 - Sectional Title Schemes Data Licensing & Feed Pricing (unblocks PBI-015/FEAT-PROP-001)
LAST-VERIFIED: 2026-10-29
AUTHORITY: Planning (Research Spike)
CHANGE NOTES: 2026-10-29 - Initial research plan created for RES-004
-->

# RES-004: Sectional Title Schemes Data Licensing & Feed Pricing - Research Plan

**Status:** `PLAN_DRAFT`  
**Research ID:** `RES-004`  
**Priority:** `P1` (blocks PBI-015, FEAT-PROP-001)  
**Affected:** `PBI-015` (Sectional Title Schemes Data Ingestion Spike), `FEAT-PROP-001` (Sectional Title Unit Disambiguation & Scheme Register), `DATA-004`  
**Owner:** Data Acquisition Lead / Senior Geospatial Architect  
**Timeline:** Wave 2 / WAVE-3 blocker  
**Type:** Research Spike (no product code changes)

## A. Research Question

Which commercial data vendor (LexisNexis WinDeed, Lightstone, or Deeds Office direct) offers the most cost-effective bulk sectional title scheme database linking door numbers and participation quotas (PQ) to parent erf boundaries?

## B. Background & Why It Matters

- **Market size:** Sectional title property accounts for over 40% of Cape Town metropolitan sales
- **Blocker:** Without sectional title unit/scheme data, CapeWise cannot achieve mass-market residential adoption
- **Current state:** Parent erf identification works (CAP-003) but zero sectional scheme collections/unit door mapping exist (CAP-025)
- **Feature dependency:** FEAT-PROP-001 is RESEARCH FIRST; requires licensed data before implementation

## C. Hypotheses

1. **Direct deeds office:** Technically fragmented; may require aggregation/processing
2. **Commercial APIs:** LexisNexis WinDeed, Lightstone charge R15–R35 per title pull
3. **Viability:** Requires hybrid cached database model to remain profitable (need per-query cost under R8.00 or monthly flat rate under R15,000)

## D. Research Objectives

1. **Vendor landscape mapping** - Identify all viable vendors for sectional title scheme/unit data in Western Cape
2. **Pricing discovery** - Get concrete pricing for bulk access (API vs batch files vs hybrid)
3. **Technical feasibility** - Assess data structure (scheme->units mapping, door numbers, PQ, floor areas)
4. **Legal/licensing** - Understand POPIA implications, caching rights, redistribution restrictions
5. **Coverage assessment** - Verify coverage of Cape Town metro sectional schemes
6. **Integration complexity** - Estimate effort for each viable option

## E. Research Methodology

### Phase 1: Vendor Identification (Week 1)
- [ ] **Identify vendors:** LexisNexis WinDeed, Lightstone Property, SearchWorks, Deeds Office direct, others
- [ ] **Initial contact:** Reach out to each vendor with specific requirements
- [ ] **Document contacts:** Record account managers, response timelines

### Phase 2: RFI Development & Submission (Week 1-2)
Create detailed RFI covering:
- **Data scope:** All sectional schemes in Western Cape? Cape Town metro focus?
- **Fields required:** Scheme name/number, parent erf, section numbers, door/unit numbers, floor area (m²), participation quota (PQ), exclusive use areas, registration dates
- **Access model:** REST API, batch files (CSV/JSON), FTP/SFTP, frequency of updates
- **Pricing:** Per query, per record, monthly subscription, annual license, setup fees
- **Caching rights:** Can we cache in our DB? For how long? Redistribute?
- **POPIA compliance:** Data classification, lawful basis
- **Coverage:** % of Cape Town sectional schemes, completeness metrics
- **SLAs:** Uptime, update frequency (deeds office updates daily?)

### Phase 3: Vendor Responses & Analysis (Week 2-3)
- [ ] **Collect responses:** Track all vendor replies in structured format
- [ ] **Price comparison:** Normalize to comparable units (per scheme, per unit, per query)
- [ ] **Technical evaluation:** Review sample data if provided
- [ ] **Legal review:** Assess terms against POPIA and business model
- [ ] **Coverage verification:** Request sample for known schemes

### Phase 4: Recommendation & Documentation (Week 3-4)
- [ ] **Cost modeling:** Project costs at different scales (1000, 10000, 50000 queries/month)
- [ ] **Hybrid approach analysis:** API for lookup + cached DB viability
- [ ] **Recommendation:** Ranked vendors with pros/cons
- [ ] **Decision document:** Create `DEC-XXX` if needed for licensing approach

## F. Success Criteria

**Must meet (hard requirements):**
- [ ] **Signed data license** obtained OR clear path to obtaining one
- [ ] **Per-query cost under R8.00** OR **monthly flat rate under R15,000** (to maintain profitability)
- [ ] **Covers Cape Town metro** sectional schemes with >80% coverage
- [ ] **Includes required fields:** door/unit numbers, participation quotas (PQ), scheme linkage to parent erf
- [ ] **Caching rights** that allow hybrid DB model (or acceptable alternative)

**Nice to have:**
- [ ] Update frequency < 30 days (matches feature requirement)
- [ ] Historical transfer data
- [ ] API response time acceptable for autocomplete

## G. Deliverables

1. **RFI document** - Standardized questions sent to all vendors
2. **Vendor response matrix** - Structured comparison of all responses
3. **Sample data analysis** - Evaluation of provided samples
4. **Cost projection model** - Spreadsheet with scaling scenarios
5. **Legal assessment** - POPIA/caching/redistribution review notes
6. **Research report** - Summary with recommendation and unblock conditions for PBI-015
7. **Update planning docs** - Close RES-004 or mark BLOCKED with reasons

## H. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Vendors don't respond | Medium | High | Contact multiple vendors simultaneously; follow up aggressively |
| Prices exceed thresholds | Medium | High | Explore hybrid/caching aggressively; consider partial coverage first |
| No caching rights | Medium | High | Negotiate caching terms; consider API-only model if profitable |
| Direct Deeds Office not feasible | High | Medium | Focus on commercial aggregators as primary path |
| POPIA compliance issues | Low | High | Get legal review early if terms look problematic |

## I. Traceability

- **Blocks:** PBI-015 (docs/planning/15-NEXT-WORK-QUEUE.md:105, docs/planning/05-PRODUCT-BACKLOG.md:84)
- **Feature:** FEAT-PROP-001 (docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md)
- **Data:** DATA-004 (Deeds Feed Licensing)
- **Related:** RES-001, RES-011, OQ-003 (POPpIA caching)
- **Portfolio:** Listed in RESEARCH FIRST queue, WAVE-3 dependency

## J. Execution Notes

- **No code changes** - This is pure research/planning
- **Focus on Western Cape/Cape Town** - Don't need nationwide coverage initially
- **Get samples** - Request test data before committing to license
- **Document everything** - All vendor conversations, quotes, terms must be recorded
- **Be explicit about "not yet licensed"** - Valid outcome per MS-12

**Plan Status:** `PLAN_DRAFT` - Awaiting execution authorization. Research can begin upon approval.
