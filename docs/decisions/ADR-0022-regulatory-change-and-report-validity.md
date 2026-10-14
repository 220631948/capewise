<!--
FILE: docs/decisions/ADR-0022-regulatory-change-and-report-validity.md
PURPOSE: Candidate ADR defining regulatory change detection and historical report validity.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Candidate Architecture Decision Record)
-->

# ADR-0022: Regulatory Change Detection & Historical Report Validity

- **Status:** Proposed (Gate 2 Pending)
- **Decision date:** 2026-10-14
- **Owners:** Compliance Lead, Town Planning Specialist
- **Related issues/specs:** `ADR-003`, `FEAT-PERM-002`, `PBI-031`, `RISK_ENGINE.md`
- **Evidence:** DMS 2015 amendments, Seed Briefs 10, 35

## Context

Municipal land use regulations and statutory planning frameworks are dynamic. The City of Cape Town Development Management Scheme (DMS 2015) undergoes periodic statutory amendments (e.g. 2016, 2019, and 2024 revisions affecting height calculations, parking minimum exemptions under PT1/PT2 zones, and inclusionary housing requirements). Furthermore, municipal floodline contours, coastal setback lines, and cadastral boundaries are updated over time.

This introduces a critical legal liability and data integrity dilemma:
1. If a developer commissions a PermitWise Due Diligence Dossier on an erf in October 2026, and the City Council amends the by-law in December 2026 altering permissible building height from 15m to 12m, what happens to the October dossier?
2. If the platform automatically recomputes the historical dossier in-place, the developer's original investment decision memorandum is corrupted, destroying the historical record of what was legally true when the acquisition offer was made.
3. Conversely, if the platform claims the October dossier remains currently valid in 2027 without disclosing the intervening by-law amendment, the customer could submit non-compliant building plans, exposing CapeWise to severe professional liability claims.

Confirmed Decision #10 mandates: **"Regulatory change / report validity ADR pending: evaluate rules and spatial dataset changes, effective dates, detection, notifications and reassessment."**

## Decision drivers

1. **Legal Defensibility & Evidence Integrity:** Historical reports must remain immutable proof of evidence at a specific point in time (the "As-Of" date).
2. **Proactive Change Notification:** Alert customers when an erf they previously evaluated or bookmarked is affected by an enacted municipal planning by-law amendment.
3. **Explicit Effective Date Scoping:** All statutory rules must store exact legal effective date ranges (`valid_from`, `valid_to`).
4. **Disclaimers & Limitation of Liability:** Explicitly state that reports represent planning intelligence at the stated seal timestamp and do not constitute a municipal Section 137 clearance certificate.

## Considered options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A: In-Place Mutation on By-Law Updates** | Every view shows the latest rules. | Completely destroys historical audit records; invalidates past investment decisions; breaks cryptographic SHA-256 report seals. | REJECTED: Catastrophic audit and legal failure. |
| **B: Arbitrary Expiration Date (e.g. "Valid for 30 Days")** | Forces customers to buy new reports frequently. | Artificial and untruthful; if by-laws have not changed in 3 years, an arbitrary 30-day expiration is user-hostile and scientifically baseless. | REJECTED: Poor customer trust. |
| **C: Immutable Historical Dossiers + Versioned Rules Engine + Change Detection Alerts (Recommended)** | Preserves immutable historical truth; tracks exact statutory effective dates; proactively alerts users to by-law changes on saved erven; provides discounted one-click reassessment. | Requires temporal versioning in `dms_by_law_rules` and change-detection worker (`PBI-031`). | **PROPOSED**: Meets all legal, historical, and customer relationship goals. |

## Decision

Adopt **Option C**: Implement a temporal regulatory versioning and change notification architecture:

### 1. Temporal Versioning of Statutory Rules
- The statutory rules engine in `src/services/permitwise/` does not use hardcoded constants. Rules are stored with legal effective dates:
  ```typescript
  interface StatutoryZoningRule {
    ruleId: string;
    zoneCode: string; // e.g. "GB1", "GR2", "SR1"
    byLawName: string; // "City of Cape Town Municipal Planning By-Law (DMS 2015)"
    gazetteReference: string; // "Provincial Gazette Extraordinary 7414"
    effectiveFrom: string; // ISO 8601 "2015-07-01"
    effectiveTo: string | null; // null if currently active
    parameters: {
      maxHeightMeters: number;
      floorFactor: number;
      coveragePercent: number;
      streetSetbackMeters: number;
      commonSetbackMeters: number;
    };
  }
  ```

### 2. Immutable Historical Sealed Reports
- Every generated dossier is stamped with:
  - `as_of_date`: The exact date of assessment generation.
  - `statutory_rules_version`: The specific gazetted by-law version evaluated.
  - `dataset_epoch`: Snapshot timestamps of intersecting GIS layers.
- The compiled PDF and JSON data records are permanent and immutable.

### 3. Change Detection & Invalidation Flags
- When a new by-law amendment is gazetted or a cadastral layer updates, a background worker (`PBI-031`) evaluates affected zones and parcels.
- Past reports covering affected erven are marked with an advisory banner in the user dashboard:
  - *"Advisory Notice: The City of Cape Town gazetted an amendment to General Business 1 zoning regulations on 2026-11-15. This historical assessment reflects the statutory status as of 2026-10-14. Commission a live reassessment to review updated height and parking parameters."*

### 4. Discounted Reassessment Workflow
- Customers can commission a live reassessment of an erf they previously purchased with a single click, linking the new sealed assessment to the predecessor record (`supersedes_assessment_id`).

## Invariants / security implications

- **Non-Statutory Advisory Invariant:** In accordance with `AGENTS.md` §14, all PermitWise reports and UI views must display the mandatory advisory label: *"Advisory land use screening based on gazetted municipal planning by-laws. Not a formal municipal zoning certificate or statutory land use approval."*

## Rollout and rollback

- **Rollout:** Deploy rule versioning schema in Wave 3; activate change monitor worker in Wave 4 (`PBI-031`).
- **Rollback:** In case of worker errors, notifications can be paused without affecting report reading.

## Verification

- Automated test simulates a rule change: creates an assessment under Rule V1, updates rule to Rule V2, verifies that reading historical report returns V1 values, while new assessment returns V2 values with change notice.

## Consequences and follow-up

- **Positive:** Full compliance with legal liability standards, proactive value delivery to subscribers, long-term customer retention.
- **Follow-up:** Update `docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md` and implement `PBI-031`.
