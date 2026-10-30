<!--
FILE: docs/plans/2026-10-29-res-004-rfi-and-tracking.md
PURPOSE:   RFI document and vendor tracking template for RES-004 sectional title data vendor evaluation
RESPONSIBILITIES:
  - Capture vendor RFI questions and responses
  - Track vendor outreach status and evaluation
  - Document sample test cases for Cape Town sectional schemes
  - Provide email templates for vendor outreach
  - Track evaluation matrix and POPIA/compliance requirements
ARCHITECTURE ROLE: Research artifact supporting PBI-015/FEAT-PROP-001
KEY ELEMENTS:
  - RFI template with required sections
  - Vendor tracking matrix with outreach tracking
  - Email templates per vendor
  - Sample test case list
  - Evaluation matrix tracking with scoring rubric
  - POPIA/compliance checklist
DEPENDENCIES:
  - docs/plans/2026-10-29-res-004-execution-plan.md
DATA FLOW: Input: vendor research -> Output: evaluation matrix for recommendation
CHANGE NOTES:
  - 2026-10-29: Created for RES-004
  - 2026-10-29: Enhanced with vendor outreach tracking, email templates, evaluation matrix, POPIA/compliance tracking
AI AGENT NOTES:
  - Follow POPIA requirements strictly
  - Focus on caching rights for hybrid DB model
  - "Not yet licensed" is acceptable per MS-12
  - DO NOT send emails - only prepare templates
============================================================
-->

# RES-004: Sectional Title Data RFI and Vendor Tracking

**Status:** DRAFT  
**Research ID:** RES-004  
**Blocks:** PBI-015 (Sectional Title Schemes Ingestion), FEAT-PROP-001 (Sectional Title Unit Disambiguation)  
**Priority:** P1  
**Related Plan:** [docs/plans/2026-10-29-res-004-execution-plan.md](./2026-10-29-res-004-execution-plan.md)

---

## 1. Request for Information (RFI) Template

### 1.1 Company Information
- [ ] **Company name:** _____________________________
- [ ] **Primary contact (name, title, email, phone):** _____________________________
- [ ] **Account manager (if different):** _____________________________
- [ ] **Product/service name:** _____________________________
- [ ] **Company website:** _____________________________
- [ ] **Date of response:** _____________________________

### 1.2 Data Scope
- [ ] **Geographic coverage:** ☐ Western Cape only ☐ Cape Town metro ☐ Whole of SA ☐ Other: _____
- [ ] **Sectional schemes coverage % (Cape Town metro):** _____%
- [ ] **Total sectional schemes covered (approx):** _____
- [ ] **Update frequency:** ☐ Daily ☐ Weekly ☐ Monthly ☐ Quarterly ☐ Annually ☐ Other: _____
- [ ] **Last update date:** _____________________________
- [ ] **Historical data available?** ☐ Yes ☐ No  
  If yes, from which year: _____
- [ ] **Coverage gaps known?** _____________________________

### 1.3 Required Fields
Please indicate availability (Y/N) and any notes/limitations:

| Field | Available (Y/N) | Notes/Format/Limitations |
|-------|-----------------|---------------------------|
| Scheme name | ☐ Y ☐ N | |
| Scheme number/SS number | ☐ Y ☐ N | |
| Parent erf number/linkage | ☐ Y ☐ N | |
| Section numbers/unit numbers | ☐ Y ☐ N | |
| Door/unit numbers (street address) | ☐ Y ☐ N | |
| Floor area (m²) | ☐ Y ☐ N | |
| Participation quotas (PQ) | ☐ Y ☐ N | |
| Exclusive use areas (EUA) | ☐ Y ☐ N | |
| Registration dates | ☐ Y ☐ N | |
| Extent/geometry available? | ☐ Y ☐ N | |
| Sectional plan references | ☐ Y ☐ N | |

### 1.4 Access Model & Pricing
- [ ] **Access method:** ☐ REST API ☐ Batch/FTP ☐ Bulk download ☐ Web portal ☐ Other: _____
- [ ] **API documentation available?** ☐ Yes ☐ No (If yes, URL: _____)
- [ ] **Sample data available for testing?** ☐ Yes ☐ No
- [ ] **Pricing model:** ☐ Per query ☐ Per record ☐ Per scheme ☐ Subscription (monthly/annual) ☐ Other: _____
- [ ] **Setup/implementation fee:** R _____ (one-time)
- [ ] **Per-query cost:** R _____
- [ ] **Per-record cost:** R _____
- [ ] **Monthly subscription:** R _____
- [ ] **Annual subscription:** R _____
- [ ] **Volume discounts available?** ☐ Yes ☐ No  
  Details: _____________________________
- [ ] **Rate limits (requests/min or per day):** _____
- [ ] **Caching rights:** ☐ Allowed indefinitely ☐ Time-limited (____ months) ☐ Not allowed ☐ Conditional: _____  
  *Critical for hybrid DB model - please specify exact terms*
- [ ] **Redistribution rights:** ☐ Allowed ☐ Not allowed ☐ Conditional: _____
- [ ] **Offline/local storage allowed:** ☐ Yes ☐ No ☐ Conditional: _____

### 1.5 POPIA Compliance
- [ ] **POPIA compliant terms provided?** ☐ Yes ☐ No (attach/document)
- [ ] **Lawful basis for commercial use in SA:** _____________________________
- [ ] **Data classification:** ☐ Public ☐ Personal information ☐ Special personal information ☐ Other: _____
- [ ] **Cross-border data transfer?** ☐ Yes ☐ No (If yes, details: _____)
- [ ] **Data retention/deletion policy:** _____________________________
- [ ] **Sub-processors disclosed?** ☐ Yes ☐ No
- [ ] **Breach notification terms:** _____________________________
- [ ] **Will natural person PII be exposed?** ☐ Yes ☐ No ☐ Unclear  
  *CapeWise policy: no natural person PII in client stores*

### 1.6 Technical Requirements
- [ ] **SLA (uptime guarantee):** _____% (target: >99.5%)
- [ ] **Support:** ☐ Email ☐ Phone ☐ Ticket system ☐ Business hours only ☐ 24/7
- [ ] **Response time SLA:** _____
- [ ] **Authentication method:** ☐ API key ☐ OAuth ☐ IP whitelisting ☐ Other: _____
- [ ] **Data format:** ☐ JSON ☐ XML ☐ CSV ☐ Other: _____
- [ ] **Webhook/support for updates:** ☐ Yes ☐ No
- [ ] **Terms of Service / Data License Agreement available?** ☐ Yes ☐ No (attach link/doc)

---

## 2. Vendor Tracking Matrix

| Vendor | Status | Contact Name/Email | Date Contacted | Response Date | Has Sample Data | Caching Rights OK | POPIA OK | Est. Cost (monthly) | Coverage (CT metro) | Meets Requirements | Notes/Follow-ups |
|--------|--------|-------------------|----------------|---------------|-----------------|-------------------|----------|---------------------|--------------------|--------------------|-----------------|
| **LexisNexis WinDeed** | ☒ Prep complete - ready for manual dispatch | TBD | TBD | TBD | ☐ Y ☐ N | ☐ Y ☐ N ☐ TBD | ☐ Y ☐ N ☐ TBD | R _____ | _____% | ☐ Y ☐ N ☐ TBD | Email template ready (6.1). Requires account manager/contact research + manual dispatch. |
| **Lightstone Property** | ☒ Prep complete - ready for manual dispatch | TBD | TBD | TBD | ☐ Y ☐ N | ☐ Y ☐ N ☐ TBD | ☐ Y ☐ N ☐ TBD | R _____ | _____% | ☐ Y ☐ N ☐ TBD | Email template ready (6.2). Requires contact research + manual dispatch. |
| **SearchWorks** | ☒ Prep complete - ready for manual dispatch | TBD | TBD | TBD | ☐ Y ☐ N | ☐ Y ☐ N ☐ TBD | ☐ Y ☐ N ☐ TBD | R _____ | _____% | ☐ Y ☐ N ☐ TBD | Email template ready (6.3). Requires contact research + manual dispatch. |
| **DALRRD Deeds Office (Direct)** | ☒ Prep complete - ready for manual dispatch | TBD | TBD | TBD | ☐ Y ☐ N | ☐ Y ☐ N ☐ TBD | ☐ Y ☐ N ☐ TBD | R _____ | _____% | ☐ Y ☐ N ☐ TBD | Email template ready (6.4). Requires appropriate department/contact research + manual dispatch. |

**Status definitions:** Not contacted → Contacted → Responded → Evaluating → Approved/Rejected

---

## 3. Sample Test Case List for Cape Town Sectional Schemes

Use these known sectional schemes for testing vendor data quality, completeness, and accuracy.

| Test Case ID | Scheme Name | Scheme Number (if known) | Parent Erf Number | Suburb/District | Expected Units (approx) | Fields to Validate | Test Priority | Result (Pass/Fail/Partial) | Notes |
|--------------|-------------|--------------------------|-------------------|-----------------|--------------------------|-------------------|---------------|---------------------------|-------|
| CT-ST-001 | De Waterkant Village | SS ___ | Various/CBD | De Waterkant, Cape Town | 50-100 | door numbers, PQ, parent erf linkage | P0 | ☐ | Mixed use sectional scheme |
| CT-ST-002 | V&A Waterfront Residential | SS ___ | Various | V&A Waterfront | 100+ | door numbers, PQ, EUA | P0 | ☐ | High-value, complex scheme |
| CT-ST-003 | Century City Residential | SS ___ | Various | Century City | 200+ | door numbers, PQ, parent linkage | P0 | ☐ | Large scheme, good test for scale |
| CT-ST-004 | Sea Point Apartments (typical) | SS ___ | Various | Sea Point | 30-80 | door/unit numbers, PQ | P0 | ☐ | Common coastal scheme type |
| CT-ST-005 | Claremont/Constantia Village style | SS ___ | Various | Claremont/Constantia | 10-40 | door numbers, PQ | P1 | ☐ | Smaller suburban scheme |
| CT-ST-006 | Green Point sectional scheme | SS ___ | Various | Green Point | 20-60 | door numbers, PQ, parent erf | P1 | ☐ | Older scheme, test historical data |
| CT-ST-007 | Camps Bay sectional scheme | SS ___ | Various | Camps Bay | 10-30 | door numbers, PQ | P1 | ☐ | Coastal, potentially complex boundaries |

**Validation checklist per test case:**
- [ ] Scheme correctly identified and linked to parent erf(s)
- [ ] All/majority of units have door/unit numbers
- [ ] Participation quotas (PQ) present and sum to reasonable total (typically 1000 or 10000)
- [ ] Parent erf linkage is correct (can be mapped to GIS)
- [ ] No obvious data quality issues (duplicates, missing critical fields)

---

## 4. Evaluation Scoring (for final recommendation)

| Criteria | Weight | Scoring (1-5) | Notes |
|----------|--------|----------------|-------|
| Coverage (Cape Town metro) | 25% | ___ | Target: >80% |
| Data completeness (required fields) | 20% | ___ | Must have door numbers, PQ, parent erf linkage |
| Cost (per query/monthly) | 20% | ___ | Target: < R8/query OR < R15k/month |
| Caching rights (hybrid DB) | 15% | ___ | Critical for model |
| POPIA/compliance | 10% | ___ | Must be acceptable |
| API quality/SLA/support | 10% | ___ | Technical viability |
| **Total weighted score** | 100% | ___ | |

**Recommendation:** ☐ Proceed with vendor (name: _____) ☐ Not yet licensed - need further negotiation ☐ No viable option at this time

---

## 5. Action Log

| Date | Action | Vendor | Person | Outcome/Next Steps |
|------|--------|--------|--------|-------------------|
| 2026-10-29 | RFI document created and enhanced with templates/tracking | All | Agent | Prepared templates and tracking structures (DO NOT SEND) |
| 2026-10-29 | Email templates prepared for all vendors | LexisNexis WinDeed, Lightstone, SearchWorks, DALRRD | Agent | Templates ready in section 6 - requires manual review and dispatch |
| 2026-10-29 | Evaluation matrix and POPIA/compliance tracking set up | All | Agent | Scoring rubric and compliance checklist ready |
| 2026-10-29 | Outreach prep status updated (tracking + checklists) | All | Agent | Templates/tracking/checklists ready; vendor matrix updated to "Prep complete - ready for manual dispatch"; action log updated |

---

**Notes:**
- Follow up on all vendors within 48 hours of initial contact
- Keep all correspondence (emails, calls) logged in Action Log
- Legal review required before signing any data license
- "Not yet licensed" is an acceptable outcome per MS-12 if terms cannot be met
- Focus on explicit caching rights - this is essential for the hybrid DB model
- Ensure no natural person PII is exposed in any cached/stored data


---

## 6. Vendor Email Templates (For Preparation Only - DO NOT SEND)

*These templates are prepared for outreach but should NOT be sent automatically. They require review and manual dispatch.*


### 6.1 LexisNexis WinDeed

**Subject:** CapeWise - Sectional Title Data Enquiry (RES-004)

**To:** [Account Manager Name/General Enquiries - enquiries@lexisnexis.co.za or appropriate contact]
**CC:** [Internal team]

```
Subject: CapeWise - Request for Information: Sectional Title Scheme Data

Dear [Contact First Name/Title],

CapeWise (Pty) Ltd is evaluating data sources for sectional title scheme and unit information 
to support property intelligence services in the Western Cape, with initial focus on Cape Town.

We would appreciate your assistance in completing the attached RFI to help us evaluate 
your WinDeed sectional title data offering. Specifically, we are interested in:

- Sectional scheme details linked to parent erven
- Unit/door numbers
- Participation quotas (PQ)
- Exclusive use areas (if available)
- Update frequency and coverage for Cape Town metro

Critical to our evaluation:
- Caching rights for a hybrid database model
- POPIA-compliant licensing terms
- Pricing (per-query or subscription options)

If possible, could you provide a small sample dataset (5-10 known Cape Town sectional schemes) 
for evaluation purposes under NDA if required?

Please find attached the RFI document. We would aim to review responses within [timeframe] 
and would be happy to discuss requirements in more detail.

Kind regards,
[Your Name]
[Your Title]
CapeWise (Pty) Ltd
[Email]
[Phone]
```


### 6.2 Lightstone Property

**Subject:** CapeWise - Sectional Title Data RFI - RES-004

**To:** [Lightstone Contact]
**CC:** [Internal team]

```
Subject: Request for Information: Sectional Title Unit Data

Dear [Contact Name],

CapeWise is developing property intelligence capabilities focused on Cape Town and the 
Western Cape. We are assessing the feasibility of integrating sectional title scheme data, 
including unit-level information and parent erf linkages.

Could you please review and complete our attached RFI regarding your Lightstone Property 
data offering's sectional title coverage?

Key evaluation criteria:
1. Coverage of Cape Town metro sectional schemes (%)
2. Unit/section numbers and door numbers
3. Participation quotas and scheme-to-erven linkages
4. API access vs bulk data options
5. Caching/redistribution rights (critical for our architecture)
6. Pricing structure
7. POPIA compliance

We would be grateful for sample data for testing against known schemes. Please indicate 
if NDA signature is required before sharing samples.

Thank you in advance.

Best regards,
[Your Name]
[Your Title]
CapeWise (Pty) Ltd
[Email]
[Phone]
```


### 6.3 SearchWorks

**Subject:** CapeWise - Sectional Title Data Evaluation

**To:** [SearchWorks Contact]
**CC:** [Internal team]

```
Subject: RFI: Sectional Title Scheme & Unit Data for Cape Town

Dear [Contact Name],

CapeWise (Pty) Ltd is researching sectional title data sources to enhance property 
identification and disambiguation capabilities in our platform.

We'd like to evaluate whether your SearchWorks data product can meet our requirements. 
Attached please find a detailed RFI. Of particular interest:

- Comprehensive sectional scheme data for Cape Town metropolitan area
- Unit numbering (section/unit/door numbers) 
- Parent erf/parcel linkage
- Participation quotas
- Data freshness/update cadence
- Commercial terms including caching rights

Could you please indicate:
- Availability of Cape Town sectional title data
- Sample data availability (5-10 test schemes)
- Preliminary pricing indication
- Whether terms would accommodate caching in a hybrid database model

Many thanks for your time.

Kind regards,
[Your Name]
[Your Title]
CapeWise (Pty) Ltd
[Email]
[Phone]
```


### 6.4 DALRRD / Deeds Office (Direct Enquiry)

**Subject:** Enquiry regarding Sectional Title Data Access - CapeWise

**To:** [DALRRD Deeds Registries Contact / Appropriate Department]
**CC:** [Legal/Compliance if needed]

```
Subject: Formal Enquiry: Access to Sectional Title Register Data

Dear [Department/Contact Name],

CapeWise (Pty) Ltd is conducting research into property data access for legitimate 
commercial purposes in line with applicable South African legislation.

We wish to enquire about the possibility of accessing sectional title scheme data 
from the Deeds Office / DALRRD, specifically:

- Extracts of sectional title registers
- Scheme diagrams/plan references
- Unit information linked to parent erven
- Available access methods (direct, via service provider, or other)
- Applicable fees and licensing conditions
- Any restrictions on commercial use, caching, or redistribution
- POPIA considerations

Our use case is property intelligence and due diligence services. We require clarity on 
whether direct access is possible or if data must be obtained via licensed resellers.

Could you please advise on the correct process and applicable terms?

Thank you in advance.

Yours sincerely,
[Your Name]
[Your Title]
CapeWise (Pty) Ltd
[Email]
[Phone]
```


---


## 7. Enhanced Evaluation Matrix Tracking

### 7.1 Detailed Vendor Evaluation Scorecard

Track ongoing evaluation with weighted scoring as defined in section 4. Update regularly.

| Criteria | Weight | Target | LexisNexis WinDeed (Score 1-5) | Lightstone (Score 1-5) | SearchWorks (Score 1-5) | DALRRD Direct (Score 1-5) | Notes |
|----------|--------|--------|--------------------------------|------------------------|------------------------|--------------------------|-------|
| **Coverage (Cape Town metro)** | 25% | >80% | ___ (x0.25) | ___ (x0.25) | ___ (x0.25) | ___ (x0.25) | Verified against test cases |
| **Data completeness** | 20% | Must have door nos, PQ, parent erf | ___ (x0.20) | ___ (x0.20) | ___ (x0.20) | ___ (x0.20) | See field matrix |
| **Cost** | 20% | <R8/query OR <R15k/month | ___ (x0.20) | ___ (x0.20) | ___ (x0.20) | ___ (x0.20) | Include setup fees |
| **Caching rights (hybrid DB)** | 15% | Allowed / acceptable terms | ___ (x0.15) | ___ (x0.15) | ___ (x0.15) | ___ (x0.15) | CRITICAL - rate strictly |
| **POPIA/Compliance** | 10% | Acceptable | ___ (x0.10) | ___ (x0.10) | ___ (x0.10) | ___ (x0.10) | Legal review required |
| **API quality/SLA/Support** | 10% | >99.5% uptime, responsive | ___ (x0.10) | ___ (x0.10) | ___ (x0.10) | ___ (x0.10) | Technical viability |
| **WEIGHTED TOTAL** | 100% | Target: >4.0/5.0 | _____ | _____ | _____ | _____ | Minimum threshold 4.0 |

*Scoring: 1=Poor, 5=Excellent. Weighted calculation: sum of (score x weight)*


### 7.2 POPIA & Compliance Tracking Checklist

For each vendor, track compliance requirements systematically.

| Compliance Item | LexisNexis | Lightstone | SearchWorks | DALRRD Direct | Notes/Action Required |
|-----------------|-------------|------------|-------------|---------------|------------------------|
| **POPIA-compliant terms provided** | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | Request written terms |
| **Lawful basis confirmed** | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | Commercial use in SA |
| **Data classification reviewed** | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | Ensure no natural person PII |
| **Cross-border transfers assessed** | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | If applicable |
| **Sub-processors disclosed** | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | Review list |
| **Breach notification terms** | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | Adequate protection |
| **Data retention/deletion** | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | Match policy requirements |
| **Terms of Service/Data License received** | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | Legal review queue |
| **Legal review completed** | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | ☐ Yes ☐ No ☐ TBD | Must have before signing |
| **POPIA COMPLIANCE STATUS** | ☐ OK ☐ Issues ☐ TBD | ☐ OK ☐ Issues ☐ TBD | ☐ OK ☐ Issues ☐ TBD | ☐ OK ☐ Issues ☐ TBD | Overall rating |
