<!--
FILE: docs/decisions/ADR-003-report-artifacts.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# ADR-003: Report Evidence Manifest and Verification Scheme

- **Status:** Proposed (NOT ACCEPTED)
- **Date drafted:** 2026-10-08
- **Owners/approval:** TBD

## Problem

CapeWise dossier/reporting is partially scaffolded but not proven to supply independently checkable evidence snapshots. A PDF digest alone does not authenticate CapeWise or ensure the cited municipal content is correct.

## Alternatives

| Option | Upside | Downside |
|---|---|---|
| A. Unversioned PDF | Minimal effort | No reproducibility or verifiable provenance |
| B. SHA-256 digest and independently stored trusted record/manifest | Simple byte-integrity check | Depends on trusted service and immutability policy |
| C. Sign canonical manifest/artifact with managed signing keys | Stronger issuer authenticity | Key custody, rotation/revocation and canonicalization complexity |

## Proposed evaluation

Document exact promises and choose B or C after security review. UI must accurately distinguish hash match, source linkage, issuer signature and official regulatory status. No option alone proves municipal accuracy.

## Open questions

How are bytes canonicalized/versioned? Who can access the verifier? Which metadata may be public under licensing/POPIA? Who can revoke a report version and for what reason? How is an official correction reflected?

## Acceptance tests

Alter artifact/manifest; replay generation; replace source snapshot; revoke report access; expire blob access; simulate verifier outage. No paid 'evidence-sealed' release until verification guarantees are demonstrated.
