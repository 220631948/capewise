<!--
FILE: docs/integration/qfield-pilot/00-INDEX.md
PURPOSE: Index for the QField / GISCARTA / Picterra integration investigation deliverables (A-J).
LAST-VERIFIED: 2026-11-01
CHANGE NOTES:
  - 2026-11-01: Created index following 46 locked interview decisions. All deliverables marked PROPOSED pending user approval.
-->
# QField Offline Surveying Integration — Deliverable Index

This directory holds the ten deliverables (A–J) from the CapeWise Geospatial Integration Orchestrator investigation. All files are **PROPOSED** artifacts; none modify existing authoritative source code, configuration, or instruction files.

| # | Deliverable | File | Status |
|---|-------------|------|--------|
| A | Executive Architecture Recommendation | `A-executive-architecture-recommendation.md` | PROPOSED |
| B | Verified CapeWise Architecture Audit | `B-verified-architecture-audit.md` | PROPOSED |
| C | Integration Feasibility Matrix | `C-integration-feasibility-matrix.md` | PROPOSED |
| D | QGIS and QFieldSync Configuration Specification | `D-qgis-qfieldsync-configuration-spec.md` | PROPOSED |
| E | Property Observation Data Contract | `E-property-observation-data-contract.md` | PROPOSED |
| F | Synchronization and Import Design | `F-synchronization-import-design.md` | PROPOSED |
| G | Pilot Acceptance Test Plan (PF-01..09) | `G-pilot-acceptance-test-plan.md` | PROPOSED |
| H | Phased Implementation Roadmap | `H-phased-implementation-roadmap.md` | PROPOSED |
| I | Cost and Licensing Report | `I-cost-licensing-report.md` | PROPOSED |
| J | Implementation Approval Brief | `J-implementation-approval-brief.md` | PROPOSED |

## Locked decision basis

All deliverables below are derived from 46 locked interview decisions (all "Recommended" options accepted):

1. End consumer: internal data QA.
2. Field crew: 2–3 staggered testers (manual QFieldSync Option A; no QFieldCloud).
3. Parcel source: CoCT Open Data erf outlines (licence verification required in Phase 0).
4. Persistence: Firestore-first durable store + best-effort Postgres SQL mirror (existing invariant).
5. Photo storage: immutable Blob archive (package + extracted per-inspection prefix).
6. Schema relation: parallel new tables alongside the live `field_observations` stub (additive-only).
7. Unknown vs N/A: per-attribute status enum (OBSERVED/NOT_OBSERVED/NOT_APPLICABLE/UNSURE).
8. Status vocabulary: 6 states + structured reason codes + revisit flag.
9. GNSS & geometry: auto GPS stamp + accuracy; parcels strictly read-only; no drawn geometry.
10. Photo policy: ≥1 photo mandatory for COMPLETED; none for NO_ACCESS/ACCESS_DENIED/UNSAFE/DEFERRED; optional for PARTIAL.
11. EXIF & POPIA: archive full EXIF; QA view strips GPS/device EXIF.
12. Import surface: authenticated Express web upload route.
13. Import & QA roles: reuse 3 roles (tenant_admin imports + approves; no new qa_reviewer claim).
14. Rejection semantics: immutable records; correction via new inspection (resurvey) linked by supersedes_inspection_id.
15. Duplicate rule: two-level idempotency (package UUID + content hash; same UUID + different hash → quarantine).
16. QA granularity: per-inspection (IMPORTED → PENDING_QA → IN_REVIEW → APPROVED/REJECTED/NEEDS_CORRECTION).
17. Approval write-back: none in pilot (approved observations remain linked evidence only).
18. Attribute ontology: named core columns (structure_present, building_condition, roof_material, roof_condition, access_notes) each with companion status enum + JSONB extension bag.
19. Zone packaging: one QFieldSync package per tester per zone; zone = named polygon with survey_zone_id.
20. Offline basemap: bounded zone basemap, zoom 14–18, zone + 200 m buffer.
21. Lost device: assume exposure; re-issue zone under new package UUID; no remote wipe.
22. QA UI surface: dedicated `/qa/inspections` workspace (tenant_admin only).
23. Schema evolution: versioned immutable packages (manifest schema_version; v1 imports rejected until re-packaged).
24. Stable parcel identifier: internal UUID FK; erf_number and SG_21_digit_code as indexed unique reference attributes.
25. Package transfer: manual cable/local copy to Android device.
26. Version pinning: QGIS 3.40 LTR + QField current stable + matching QFieldSync (PROPOSED — verify versions).
27. Photo ingestion: whole-package atomic extract → Blob per-inspection prefix; quarantine on any failure.
28. Timestamps: UTC ISO-8601 stored; device local time + offset retained.
29. QA notification: nav badge (PENDING_QA count) + `/qa/inspections` page; no email/push.
30. Read-only enforcement: QGIS project layer read-only + QFieldSync "Copy as read-only" layer action.
31. Package attribution: manifest carries device_id, surveyor_id, package_uuid, survey_zone_id, created_at.
32. QA reviewer actions: Approve / Reject / Needs Correction; Reject/Needs Correction require structured reason code.
33. Contradictory observations: side-by-side comparison view; no latest-wins.
34. QField form UX: three tabs (Parcel & Access / Ground-truth attributes / Photos).
35. Map integration: deferred to Phase 3 (no map pins in pilot).
36. Import batch observability: full import_batches table (batch_uuid, states, counts, error_diagnostics, archive location).
37. Import retry: atomic per package; no partial import.
38. Quarantine UI: `/qa/imports` with diagnostics and Retry/Discard actions.
39. Zone↔parcel: survey_zones table + parcel survey_zone_id FK.
40. GNSS/photo limits: accuracy warn threshold >15 m; max 10 photos/inspection (soft warning at 8); package cap 500 MB.

## Governance notes

- These documents complement, and never weaken, root `AGENTS.md` §§1–21 and the nested `docs/AGENTS.md`.
- Any change to these deliverables after approval follows the §11 completion protocol (docs pass + `.ai-memory` note + quality gates).
- No production code, database, or deployment change is authorized by these documents alone; see Deliverable J for the approval checkpoint.
