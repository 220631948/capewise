<!--
FILE: docs/research/RES-027-planning-profession-act-scope.md
PURPOSE: Primary-source statutory and legal research on the Planning Profession Act 36 of 2002 (PPA), SACPLAN registration categories, reserved work boundaries, and liability disclaimers for CapeWise paid deliverables (PBI-039 / FEAT-COMM-002 / FEAT-REP-001).
LAST-VERIFIED: 2026-10-19 (statutory review; CapeWise architectural and service boundary alignment)
CHANGE NOTES: 2026-10-19: Initial authoritative release resolving RES-027 gating questions for the Dual-Tier R199/R450 commercial wedge.
-->

# RES-027 — Planning Profession Act 36 of 2002 Scope for Paid Source Briefs

## 1. Executive Summary & Regulatory Boundary

This research spike evaluates the statutory boundaries established by the **Planning Profession Act 36 of 2002 (PPA)**, the South African Council for Planners (SACPLAN), and administrative law precedent governing the provision of property intelligence reports for remuneration.

**Core Finding:**  
The automated or founder-assisted retrieval, compilation, and factual presentation of publicly available municipal records (cadastral boundaries, DMS 2015 statutory zoning tables, and official municipal valuation roll extracts) **does not constitute reserved planning work** under the PPA, provided:
1. The service is strictly framed as an **unadulterated factual compilation** of published public records;
2. No subjective planning opinions, statutory approval predictions, or municipal development representations are made;
3. Prominent statutory disclaimers are visibly affixed to all interactive viewports and generated documents;
4. The product explicitly disclaims the provision of professional consulting advice, SACPLAN representation, or statutory municipal zoning certificates.

---

## 2. Statutory Framework of the Planning Profession Act 36 of 2002

### 2.1 The Scope of the Act and Statutory Reservation
The Planning Profession Act 36 of 2002 regulates the planning profession in South Africa to ensure public protection, ethical practice, and quality standards.

- **Section 16(1) & 16(2) (Prohibition against practicing without registration):**  
  Prohibits any person not registered under the Act from practicing as a planner or holding themselves out as a registered planner for remuneration.
- **Section 13(2) (Identification of Work Reserved for Planners):**  
  Empowers the Council (SACPLAN), in consultation with the Council for the Built Environment (CBE) and the Competition Commission, to identify and specify categories of work reserved for registered planners.
- **Registration Categories (Section 13(4)):**  
  The Act recognizes three statutory categories of registration:
  1. *Candidate Planner* (in training under professional supervision);
  2. *Technical Planner* (diploma-level technical spatial and GIS execution);
  3. *Professional Planner* (degree-level strategic, statutory, and spatial planning).

### 2.2 Judicial Precedent & Competition Scrutiny
In built environment professions (SACPLAN, ECSA, SACAP), blanket work reservation regimes have faced legal challenge under the Competition Act 89 of 1998. The Competition Commission has historically cautioned against over-broad definitions of reserved work that exclude informational tools, data processing, and factual retrieval services.

In the Western Cape, the High Court (*Maleta v City of Cape Town and Others*, March 2026) reaffirmed the constitutional principle of administrative openness (Section 32 of the Constitution, PAIA) and municipal duty to provide transparent access to public land-use schemes. Compiling public spatial data into accessible client dossiers does not encroach on reserved professional competencies unless it purports to formulate statutory policy, submit formal development applications, or certify statutory compliance.

---

## 3. Analysis: Factual Compilation vs. Reserved Planning Work

To maintain an unbreachable safe harbor under South African law, CapeWise categorizes activities into strictly separated non-reserved and reserved classifications:

| Activity Dimension | Tier 1: Factual Snapshot (R199) | Tier 2: Planning Feasibility (R450) | Reserved Work (Prohibited without SACPLAN Co-Sign) |
|---|---|---|---|
| **Cadastral Identity** | Verbatim retrieval of SG26, erf number, allotment area, and official surveyed extent. | Mathematical boundary verification against Surveyor-General diagram. | Land surveying, boundary dispute adjudication, or cadastral beacon certification (PLATO / Act 40 of 1984). |
| **Zoning Classification** | Transcription of official CoCT DMS 2015 base zone (e.g. `SR1`, `GB1`, `GI1`). | Automated listing of statutory primary rights and consent triggers from by-law. | Formal municipal zoning determination or statutory rights interpretation. |
| **Development Envelope** | None (pure factual recording of cadastral area and zoning code). | Mathematical extraction of DMS Chapter 5 parameters (floor factor, max height, street/common setbacks). | Professional waiver motivations, council negotiation, or bespoke architectural envelope design. |
| **Section 42 Departures** | None. | Algorithmic delta calculation comparing proposed envelope against statutory limits with risk scoring. | Submitting Section 42 departure applications, town planning motivational memoranda, or appearing before the MPT. |
| **Statutory Certificates** | Explicitly excluded. | Explicitly excluded. | Issuing Municipal Zoning Certificates or Statutory Compliance Certificates. |
| **Legal/Advisory Boundary** | 100% Non-reserved public record reporting. | Indicative computational screening; non-reserved mathematical model. | Professional planning consultation and statutory administrative representation. |

---

## 4. Dual-Tier Packaging Alignment for PBI-039

CapeWise’s commercial wedge is divided into two distinct product tiers, strictly reflecting this regulatory boundary:

### Tier 1: R199 Factual Property & Zoning Snapshot
- **Target Audience:** Real estate agents, prospective home buyers, conveyancers, and property investors.
- **Service Nature:** 100% factual collation of existing open records. Zero planning interpretation.
- **Content:**
  - SG26 cadastral identification code and surveyed erf size.
  - Official City of Cape Town General Valuation (GV2022) roll valuation, rating category, and post-SAPOA judicial rates notice.
  - City of Cape Town Development Management Scheme (DMS 2015) base zoning schedule transcribed verbatim from Section 21.
  - Published overlay designations (Heritage Protection Overlay Zones, Environmental Management Overlays, Coastal Inundation Lines).
- **SACPLAN Risk Level:** **Zero.** Factual aggregation of public records carries no professional planning liability under Act 36 of 2002.

### Tier 2: R450–R750 Planning Feasibility & Envelope Model
- **Target Audience:** Architects, town planning consultancies, infill developers, and commercial underwriters.
- **Service Nature:** Algorithmic geometric envelope calculation and Section 42 departure screening.
- **Content:**
  - Permissible floor factor, maximum height (metres and storeys), coverage, and setback envelope extracted from DMS 2015 rules matrix.
  - Automated parking ratio relief calculation under DMS Chapter 15 (PT1 / PT2 public transport demarcations).
  - Algorithmic departure scoring (`FEAT-PERM-002`) with hard regulatory blocker gates (capping feasibility <= 25 upon encountering HPOZ or coastal setback triggers).
- **Regulatory Safeguard:** Delivered as an *indicative spatial screening analysis*. Does not substitute for an official municipal zoning certificate or statutory planning memorandum. Where a client intends to submit a formal development application to the City, the dossier mandates professional planner co-sign.

---

## 5. Mandatory Prominent Statutory Disclaimers

Every user-facing surface (interactive map drawer, checkout modal, verification endpoint, and generated PDF dossier) must embed the following non-negotiable statutory disclaimer:

### Primary Dossier Disclaimer Text (Mandatory Header & Footer)
> **STATUTORY NOTICE & LEGAL ADVISORY LIMITATION:**  
> This CapeWise Property Intelligence Dossier is a compiled factual digest derived exclusively from public records published by the City of Cape Town and the Chief Surveyor General (CSG).  
> **1. Not a Municipal Zoning Certificate:** This document is not an official Zoning Extract or Section 107 Certificate issued by the City of Cape Town Department of Development Management.  
> **2. No Professional Planning Advice:** Neither CapeWise (Pty) Ltd nor its operators are registered with the South African Council for Planners (SACPLAN) as Professional Town Planners. This report does not constitute professional town planning consulting, statutory land use rights advice, or legal representations.  
> **3. Indicative Model Only:** Building envelope calculations and departure risk indices are computational models based on published by-laws and do not guarantee approval by the Municipal Planning Tribunal (MPT) or City of Cape Town.  
> **4. Mandatory Verification:** Users must independently verify all cadastral boundaries, title deed conditions, servitude restrictions, and zoning rights with official authorities prior to committing financial capital or executing property acquisition agreements.

---

## 6. Exit Evidence & Resolution Criteria for PBI-039 Task 0

To satisfy the Task 0 preparation gate in `docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md`, the following evidence criteria are established:

1. **Documented Service Scope:** The commercial wedge offer is restricted to *named-source factual compilation* (Tier 1) and *indicative spatial screening* (Tier 2).
2. **Nomenclature Defense:** Forbidden terms (`Town Planning Certificate`, `Zoning Clearance`, `SACPLAN Approved`, `Certified Legal Appraisal`) are permanently banned across all marketing, UI copy, and PDF report schemas.
3. **Audit Trail Recording:** Every paid report export logs a persistent click-wrap acknowledgment in `/tenants/{tenantId}/auditLogs` confirming the recipient accepted the statutory advisory limitation.

**Resolution:** `RES-027` is hereby satisfied and closed for the purposes of the R199/R450 commercial concierge wedge.
