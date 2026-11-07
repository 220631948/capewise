<!--
FILE: docs/decisions/ADR/0004-evidence-finding-preflight-cryptographic-sealing.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# ADR 0004: Deterministic Evidence-Finding-Preflight Pipeline & Cryptographic Sealing

## Status
**ACCEPTED** (2026-08-31)

## Context
GeoVerity requires a rigorous, non-hallucinatory workflow where spatial analyses, cadastral records, and field observations are synthesized into verified findings and publication-ready reports.
Previous architectures relied on informal client-side data passing, creating the risk of orphan findings (findings without verified data provenance) or premature report delivery.

## Decision
1. **Evidence-Finding Invariant**:
   Every `SpatialFinding` MUST contain non-empty `linkedEvidenceIds` pointing to verified `VerifiedEvidenceItem` entities in EPSG:4326.
2. **Preflight Quality Gate**:
   Before any report can be published, exported to PDF, or shared with external stakeholders, `ReportPreflightService.runPreflight()` MUST evaluate cadastral identity, spatial coordinate bounds, evidence-finding linkage, and research brief resolution. Fatal errors strictly block publication (`canPublish: false`).
3. **Immutable Snapshot & Cryptographic Sealing**:
   Approved reports are sealed as `ImmutableReportSnapshot` containing a canonical SHA-256 content hash and human sign-off digital approval. Tampering with any field invalidates the cryptographic verification.

## Consequences & Tradeoffs
- **Positives**: Guarantees 100% data provenance, auditability, and tamper detection across all delivered client reports.
- **Tradeoffs**: Requires creating and linking evidence items for all findings before report preflight can pass.
