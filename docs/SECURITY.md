<!--
FILE: docs/SECURITY.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Security, Privacy and Trust Model

**Baseline:** Security requirements and reported gaps; security controls below are **targets until independently tested**. Not a security certification.

## Core assets and threats

| Asset | Principal threat | Required control |
|---|---|---|
| Tenant data / projects / deals | Cross-tenant access, insecure direct object references | Verified membership and object-level authorization on every read/write |
| User and admin roles | Self-granted privileges and forged tenant identity | Privileges issued only by trusted server/admin process; claims reconciled to records |
| Billable API and AI routes | Anonymous use, quota bypass, cost abuse | Auth + entitlement + rate budget at API boundary; tenant-scoped ledger |
| Report/parcel evidence | Synthetic statutory outputs, hash mismatch | Source manifest, computation version, explicit unknowns and verification |
| Municipal, deeds or comparable data | Unlicensed export or misuse | Source-specific rights, attribution, redaction and commercial-license review |
| Public and private documents | Exposed blob/container or overly broad SAS URL | Private storage; short-lived scoped access; object-level authorization |
| API keys / model secrets | Client exposure, logs or code leaks | Server-only secret manager/env, least privilege, rotation and audit |
| Personal information (POPIA) | Unnecessary collection, indefinite retention | Lawful basis, minimum data, limited retention, subject rights process |
| Agent/MCP tools | Prompt injection, tenant traversal, unauthorized mutation | Tool allowlists, permission boundaries, confirmations, output validation |

## Rules that must be enforced in code

1. **Deny by default.** Identify and protect all mutating, tenant, role, cost-bearing and sensitive endpoints before charging users.
2. **Tenant binding:** Resolve tenant from verified identity and membership, not from email address or untrusted request claims.
3. **Authorization is not entitlement:** verify both permission to act and purchased/remaining quota; UI hiding is insufficient.
4. **Firestore rules:** inspect read/write paths independently from Express. Do not assume API middleware protects direct SDK access.
5. **Signed downloads:** check access before generating short-lived Azure Blob SAS or equivalent; audit report access.
6. **Trusted billing:** provider-signed webhook, idempotency key, replay handling and transactional credit consumption.
7. **Model safety:** redact confidential fields where unnecessary, cap tool depth and spend, refuse unsupported authoritative claims.
8. **No secrets:** client build, repo docs, code samples, telemetry and screenshots contain no credentials.
9. **Audit:** append actor, verified tenant, operation, resource, outcome, timestamp and correlation ID for privileged/costly work.
10. **Data licensing:** commercial redistribution must be explicitly allowed by provider terms before including records in paid exports.

## Trust-sensitive workflows

- **Parcel location:** fail closed on invalid/mirrored geometry rather than return invented coordinates.
- **Zoning / valuation:** no fabricated defaults; show source and rule effective date; mark advice as non-official.
- **Paid dossier:** include caveats and source inventory; do not label a report evidence-sealed until hashes are verifiable.
- **Share links:** define permission model, expiry, revocation and downloaded-data scope before implementation.
- **Watchlist alerts:** safeguard property/contact information and provide consent/preference controls.

## Verification gates (P0 before paid launch)

- [ ] Complete route-level auth/role/tenant/entitlement matrix; deny negative tests.
- [ ] Test Firestore rules under emulator and on deployed rules; no privilege escalation.
- [ ] Confirm private Azure Blob and short-lived access, with revoked/expired URL tests.
- [ ] Scan secrets, dependencies, CI and container/deployment configuration.
- [ ] Run adversarial GIS inputs, synthetic-fallback detection and projected-coordinate fixtures.
- [ ] Validate consent/privacy, data retention, licences and source reuse for commercial reports.
- [ ] Verify report integrity and access controls end-to-end before selling as evidence-sealed.

## Unknowns requiring decision

Threat model owner, incident escalation, retention schedules, production key management, backup encryption, audit log retention, RPO/RTO, SSO support, and SOC/SLA claims are `RESEARCH_REQUIRED`.
