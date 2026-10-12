<!--
FILE: docs/REPORTING_AND_PROVENANCE.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Dossier Generation, Evidence Manifest and Verification

> **Edition:** 0.2 | **Status:** Proposed contract for finishing a `PARTIAL` reporting capability (REV-01, TRUST-004). No claim that cryptographic sealing, paid checkout or immutable artifacts are live. See [REQUIREMENTS](REQUIREMENTS.md), [COMMERCIAL](COMMERCIAL_MODEL.md), [SECURITY](SECURITY.md).

## Purpose

A paid CapeWise report must contain a traceable decision record, not merely a pretty PDF. Its assertions need defensible source provenance and explicit unknowns; export needs access control, repeatable generation, versioning and honest verification language.

## Lifecycle and state model

```text
DRAFT → SOURCE_COLLECTION → EVIDENCE_REVIEW → READY_FOR_GENERATION
      → QUEUED → GENERATING → VERIFYING → AVAILABLE
               ↘ FAILED / INSUFFICIENT_DATA / CANCELED
```

`READY_FOR_GENERATION` means inputs and limits have passed gates, not that every question has an official answer. Where essential required evidence is missing, block a claim or finalization rather than fabricate it. Optional missing sections may be explicitly excluded with warnings.

## Report sections (PROPOSED, subject to licensing)

1. Parcel identity: identifier, geometry validity, address/site label and source.
2. Valuation and estimated rates: authoritative/estimated distinction, roll/tariff versions, calculation method.
3. Zoning rights: official-source reference, effective DMS/MPBL rule version, permitted/consent uses and advisory limitations.
4. Spatial constraints: layer source and date, spatial operation parameters, geodesic/projected measurement method.
5. Comparable evidence: source/date, sample selection, exclusions, licensing and uncertainty.
6. Decision summary: evidence-backed key findings, conflicting information, unknowns and recommended professional verification.
7. Evidence register: claim ↔ source record ↔ retrieval date ↔ effective date ↔ computation/input version.
8. Report metadata: report ID, tenant scope, creation timestamp, generator version, artifact verification instructions and disclaimers.

**Legal boundary:** A CapeWise dossier does not constitute an Official Zoning Extract, planning approval, certified valuation, guaranteed safety finding or legal advice.

## Conceptual artifact manifest

```json
{
  "manifestVersion": "draft-1",
  "reportId": "opaque-report-id",
  "tenantId": "server-derived-tenant-id",
  "subject": {"parcelRef": "source-backed-id"},
  "generatedAt": "ISO-8601 timestamp",
  "generatorVersion": "build-or-git-revision",
  "reportType": "property_due_diligence",
  "sourceSnapshots": ["immutable-source-snapshot-id"],
  "claimRefs": ["claim-id-to-source-id"],
  "warnings": ["example: official zoning extract not provided"],
  "calculationVersions": {"rates": "tariff/rule revision"},
  "artifact": {
    "mimeType": "application/pdf",
    "sha256": "sha256-of-artifact-bytes",
    "bytes": 0
  },
  "signature": null,
  "supersedes": null
}
```

Illustration only. In actual implementation, choose a canonical manifest format, sign/verify consistently, and record a snapshot of **exact inputs** required to recompute claims. The manifest must not contain sensitive PII or proprietary raw evidence unless separately authorized.

## Integrity versus authenticity

- **SHA-256** detects changes when comparing against a trusted original digest; it does **not** by itself prove who produced the file.
- Public authenticity claims require a trusted server-side verification record, a cryptographic signature or equivalent trusted attestation, plus key management/revocation rules.
- An artifact digest stored in the same editable file provides no independent tamper resistance.
- Verification UI should say precisely what was checked: `Hash matches trusted record`, `Signature valid`, `Source claims supported`, or `Could not verify`.
- A correct signature does **not** independently make the cited municipal content true. Provenance validity and data correctness are separate tests.

## Idempotency and persistence

One authorized report order maps to one entitlement reservation and to one logical generation job; retries may produce replacement artifacts with explicit version links, never duplicate charges. Define separate IDs for payment, entitlement debit, report request, job attempt and immutable artifact. Store report objects privately with authorizer-mediated or expiring scoped access; avoid user-supplied arbitrary blob paths.

**Cancellation/refunds:** Define whether consumed report credit is restored on failed generation and how a refund affects access to an already-created artifact. Choose this policy before accepting payment; document it in [COMMERCIAL_MODEL](COMMERCIAL_MODEL.md).

## Negative testing matrix

| Scenario | Expected outcome |
|---|---|
| Missing zoning source | Report does not invent allowed height/coverage; marks section unknown or blocks required claim |
| Inverted or invalid parcel geometry | No dossier falsely assigned to valid Cape Town parcel |
| Cross-tenant report URL | Denied even when object ID is guessed or link forwarded |
| Report bytes tampered | Independent digest verification fails |
| Manifest altered | Server authenticity verification fails or emits incomplete verification state |
| Licensed source unavailable for redistribution | Excluded/redacted content and clear statement |
| Payment webhook delivered twice | Exactly one grant/consumption, with idempotent audit |
| Generator crashes midway | Failed/retriable state; no `AVAILABLE` artifact claim |
| Official source refreshes tomorrow | Existing version remains attributable to original snapshot |
| User denies analytics consent | Report functionality still works without nonessential tracking |

## Release gate

Before calling a dossier “evidence-sealed,” demonstrate: exact source snapshot + content version, independent integrity validation, tested access policy, report-version changes, malicious tamper test and an approved legal/source rights review. Until then label it **draft/preview** or another accurate term.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
