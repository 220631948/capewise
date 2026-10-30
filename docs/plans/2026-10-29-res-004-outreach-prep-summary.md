<!--
FILE: docs/plans/2026-10-29-res-004-outreach-prep-summary.md
PURPOSE:   Summary report for RES-004 outreach prep status and findings
RESPONSIBILITIES:
  - Summarize outreach preparation completion
  - Document vendor tracking status
  - Record key findings and next steps
ARCHITECTURE ROLE: Research artifact supporting RES-004/PBI-015
KEY ELEMENTS:
  - Outreach prep status
  - Vendor readiness
  - Key findings
  - Next steps
DEPENDENCIES:
  - docs/plans/2026-10-29-res-004-rfi-and-tracking.md
  - docs/plans/2026-10-29-blocker-clearing-checklists.md
DATA FLOW: Input: prep work -> Output: summary report
CHANGE NOTES:
  - 2026-10-29: Created
AI AGENT NOTES:
  - No automated emails sent
  - Manual dispatch required with legal review
============================================================
-->

# RES-004 Outreach Prep Summary (2026-10-29)

**Research ID:** RES-004  
**Blocks:** PBI-015 (Sectional Title Schemes Ingestion), FEAT-PROP-001 (Sectional Title Unit Disambiguation)  
**Status:** Outreach Prep Complete - Ready for Manual Dispatch

## Outreach Prep Status

### Completed
- [x] **RFI Document** - Comprehensive RFI template with all required sections (company info, data scope, required fields, access/pricing, POPIA compliance, technical requirements)
- [x] **Vendor Tracking Matrix** - All 4 vendors tracked with status, contacts (TBD), sample data, caching rights, POPIA, costs, coverage
- [x] **Email Templates** - Prepared for all vendors (LexisNexis WinDeed, Lightstone Property, SearchWorks, DALRRD Deeds Office) - **DO NOT SEND automatically**
- [x] **Test Cases** - 7 Cape Town sectional scheme test cases defined with validation checklist
- [x] **Evaluation Scoring** - Weighted rubric (coverage 25%, completeness 20%, cost 20%, caching rights 15%, POPIA 10%, API/SLA 10%)
- [x] **POPIA/Compliance Tracking** - Comprehensive checklist for all vendors
- [x] **Action Log** - Updated with outreach prep completion

### Vendor Readiness
| Vendor | Status | Templates | Notes |
|--------|--------|-----------|-------|
| LexisNexis WinDeed | Prep complete - ready for manual dispatch | Ready (6.1) | Requires account manager/contact research |
| Lightstone Property | Prep complete - ready for manual dispatch | Ready (6.2) | Requires contact research |
| SearchWorks | Prep complete - ready for manual dispatch | Ready (6.3) | Requires contact research |
| DALRRD Deeds Office (Direct) | Prep complete - ready for manual dispatch | Ready (6.4) | Requires appropriate department/contact research |

## Key Findings

- **No automated outreach**: All email templates prepared for manual review and dispatch only (per instructions)
- **Critical requirements identified**: Explicit caching rights for hybrid DB model are essential; POPIA compliance mandatory; no natural person PII in client stores
- **Acceptable fallback**: "Not yet licensed" is an acceptable outcome per MS-12 if terms cannot be met
- **Legal review required**: All data license agreements must undergo legal review before signing
- **Coverage focus**: Initial evaluation focuses on Cape Town metro with target >80% coverage
- **Cost targets**: < R8/query OR < R15k/month

## Next Steps

1. **Research contacts** - Identify account managers/appropriate contacts for each vendor
2. **Manual dispatch** - Review and send emails using prepared templates (with legal/compliance review)
3. **Track responses** - Log all correspondence in Action Log, update vendor statuses
4. **Evaluate responses** - Use test cases, scoring rubric, and compliance checklist
5. **Legal review** - Review all terms before signing any data license
6. **Recommendation** - Rank vendors and recommend path forward or "not yet licensed"

## Files Updated
- `docs/plans/2026-10-29-res-004-rfi-and-tracking.md` - Updated vendor matrix and action log
- `docs/plans/2026-10-29-blocker-clearing-checklists.md` - Added findings section
- `docs/plans/2026-10-29-res-004-outreach-prep-summary.md` - Created (this report)
