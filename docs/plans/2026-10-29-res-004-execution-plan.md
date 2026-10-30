<!--
FILE: docs/plans/2026-10-29-res-004-execution-plan.md
PURPOSE: Execution plan for RES-004 sectional title data vendor evaluation (research spike to unblock PBI-015)
LAST-VERIFIED: 2026-10-29
CHANGE NOTES:
  - 2026-10-29: Created for RES-004 execution
-->

# Execution Plan — RES-004: Sectional Title Data Vendor Evaluation

> **Status:** PLAN_DRAFT  
> **Research ID:** RES-004  
> **Blocks:** PBI-015 (Sectional Title Schemes Ingestion), FEAT-PROP-001 (Sectional Title Unit Disambiguation)  
> **Priority:** P1  

## Objective
Evaluate vendors (LexisNexis WinDeed, Lightstone, SearchWorks, Deeds Office direct) for sectional title scheme/unit data linking door numbers and participation quotas (PQ) to parent erf boundaries. Determine if viable path exists under cost/licensing constraints.

## Success Criteria
- [ ] Signed data license obtained OR clear path to obtaining one
- [ ] Per-query cost under R8.00 OR monthly flat rate under R15,000
- [ ] Covers Cape Town metro sectional schemes with >80% coverage
- [ ] Includes door/unit numbers, participation quotas (PQ), scheme linkage to parent erf
- [ ] Caching rights acceptable for hybrid DB model (or acceptable API-only alternative)
- [ ] POPIA compliant terms

## Phase 1: RFI Preparation (Week 1)
**Tasks:**
1. Draft RFI document with all required questions
2. Identify vendor contacts (account managers)
3. Prepare sample test cases (known Cape Town sectional schemes)
4. Review legal requirements with compliance team

**Deliverable:** RFI document ready for submission

## Phase 2: Vendor Outreach (Week 1-2)
**Tasks:**
1. Submit RFI to LexisNexis WinDeed, Lightstone, SearchWorks
2. Inquire about Deeds Office direct access (DALRRD)
3. Request sample data for test cases
4. Track responses in vendor matrix

**Deliverable:** All vendors contacted, tracking spreadsheet created

## Phase 3: Evaluation (Week 2-3)
**Tasks:**
1. Normalize vendor responses into comparison matrix
2. Test sample data quality/completeness
3. Build cost projection model (1000/10000/50000 queries/month)
4. Legal/compliance review of terms
5. Coverage verification against known schemes

**Deliverable:** Completed vendor comparison matrix with cost models

## Phase 4: Recommendation (Week 3-4)
**Tasks:**
1. Rank vendors with pros/cons
2. Recommend viable path(s) or recommend "not yet licensed"
3. Update 08-DATA-AND-LICENSING-BACKLOG.md (DATA-004)
4. Update 15-NEXT-WORK-QUEUE.md if PBI-015 becomes unblocked
5. Document all vendor conversations and terms

**Deliverable:** Research report with recommendation

## RFI Template
```markdown
# Sectional Title Data Request for Information

## Company Info
- Company name, contact details
- Product/service description

## Data Scope
- Geographic coverage (Western Cape/Cape Town metro)
- Sectional schemes coverage %
- Update frequency
- Historical data available?

## Required Fields
- Scheme name/number
- Parent erf linkage
- Section numbers
- Door/unit numbers
- Floor area (m²)
- Participation quotas (PQ)
- Exclusive use areas
- Registration dates

## Access Model & Pricing
- Access method (API, batch, FTP)
- Pricing model (per query/record/subscription)
- Setup fees
- Volume discounts
- Caching rights (can cache in DB? duration? redistribution?)
- Rate limits

## Compliance
- POPIA compliance approach
- Data classification
- Lawful basis for commercial use
- Terms of service/license agreement

## Technical
- API docs/sample available?
- SLA (uptime)
- Support
```

## Vendor Contacts (to research)
- LexisNexis WinDeed: https://www.windeed.co.za/
- Lightstone Property: https://www.lightstone.co.za/
- SearchWorks: https://www.searchworks.co.za/
- DALRRD Deeds Registries: https://www.dalrrd.gov.za/

## Notes
- "Not yet licensed" is acceptable per MS-12
- Must get explicit caching rights for hybrid model
- POPIA is critical - no natural person PII in client stores
- Focus on Cape Town metro first for initial evaluation
