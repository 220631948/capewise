<!--
FILE: docs/DEPLOYMENT.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Deployment and Release Engineering

> **Edition:** 0.2 | **State:** Reported deployment shape + PROPOSED operating procedure. The October 2026 references report **Firebase Hosting** for the React SPA and **Azure App Service** for the Express API; deployment pipelines, exact project IDs and actual health endpoints are unverified. See [ARCHITECTURE](../ARCHITECTURE.md) and [OPERATIONS](OPERATIONS.md).

## Environments and trust separation

| Environment | Purpose | Required isolation |
|---|---|---|
| Local / emulators | Developer workflows; reproducible fixtures | No production credentials, production data or paid external calls by default |
| CI ephemeral | Build, policy, integration tests | Least-privilege temporary credentials, no secrets printed |
| Staging | Integrated UAT and browser smoke | Distinct Firebase/Azure/storage and non-production payment modes |
| Production | Real authorized customers | Guarded deployments, auditable release, full observability and rollback |

Exact environment names, cloud subscriptions and IaC strategy must be verified from current repository and portal configuration. Never paste `.env`, cloud tokens, app secrets, Firebase service account JSON or connection strings into project docs.

## Reported hosting diagram

```mermaid
flowchart TD
  D[Developer / CI] --> V[Lint, types, test, build, scan]
  V --> S[Staging deploy and smoke]
  S -->|approved| H[Firebase Hosting / React SPA]
  S -->|approved| A[Azure App Service / Express API]
  H -->|scoped API calls| A
  A --> I[Firebase Auth / Firestore]
  A --> P[(PostgreSQL - ownership migrating)]
  A --> B[(Private Azure Blob)]
  A --> X[Approved external GIS / AI providers]
```

**Caution:** This diagram is architectural intent reported in project history, not proof that all external calls flow through the API or that each store is fully deployed in production.

## CI and release gates (PROPOSED)

1. Validate dependency lockfiles, reproducible install and runtime engine versions.
2. Run repository-defined formatting/lint and strict TypeScript checks.
3. Run unit/integration tests, including CRS, valuation, tenancy, report integrity and entitlement tests applicable to the change.
4. Scan for hardcoded secrets, vulnerable dependencies and compromised build inputs; apply project-selected severity policy.
5. Build SPA and API in production modes; review bundle size and client-side secret exposure.
6. Test database/index/rule migrations with a plan for partial failure, backups and rollback.
7. Deploy to staging; run network/browser tests at required resolutions and theme settings.
8. Record change owner, release hash, smoke results, observed risks and rollback trigger.
9. Promote with a bounded rollout; inspect error/cost/latency dashboards and ability to revert.

**Do not invent npm commands.** Extract valid script names from the current `package.json`, CI YAML and deployment definitions, then append a verified command table to this file.

## Secret and service boundary controls

- **Browser:** Public Firebase client config and nonsecret environment hints only. No Gemini, admin, database, storage or billing private keys.
- **API:** Identity verification, data-provider access and external AI requests run with server-side secrets, rotation, scoped access and audit trails.
- **Storage:** Blob containers private; explicit object-scoped authorization before creating short-lived download handles.
- **Workers:** Report jobs must not inherit overbroad production access or leak raw credentials in logs.
- **CI:** Temporary/managed identity where viable, commit-level provenance and protected environment approvals.

## Database and storage migrations

Because Firestore ↔ PostgreSQL ownership is unresolved, each migration must document: authoritative writer today, target writer, backfill route, dual-write necessity and ordering, mismatch handling, data validation, rollback checkpoints and high-water-mark. Refuse a silent cutover based on inferred table names or assumptions that PostGIS is enabled.

## Rollback decision matrix

| Failure | Initial containment | Rollback precondition |
|---|---|---|
| SPA unavailable or unreadable after release | Restore prior Firebase Hosting release | Previously built artefact still available |
| API auth / tenant scope regression | Stop traffic to affected version / disable feature | Known-good App Service artifact + compatible schema |
| Data migration corrupts references | Stop writers / incident response | Verified backup and reconciled forward/back migration plan |
| Provider licensing or CRS change | Disable affected source/feature, mark evidence unavailable | Source regression fixtures restored before reenable |
| Payment/credit mismatch | Disable checkout/credit spend, preserve event ledger | Reconcile and compensate before opening payments |

Rollbacks are not always safe after a nonbackward-compatible schema change. Rehearse before shipping such changes.

## Required deployment evidence

- Git commit/release tag, build hash and dependency lockfile version.
- Staging/prod environment identifier (not secrets), deploy timestamp and approver.
- Automated check results, browser screenshot links and smoke findings.
- DB/rules/index/storage migration version, backup/restore and recovery references.
- Before/after error rates and target instrumentation readings, if available.
- Rollback decision and known issues with owners.

## Unknowns to inspect

Actual CI names/scripts; Firebase Hosting rewrites/routes; Azure App Service configuration, managed identities and slot strategy; Firestore rules deployment; production database extension/backups; object-storage retention; disaster recovery RTO/RPO; current payment provider status; health probes; SLOs. Until verified, do not make uptime, encryption-key custody, SSO or enterprise-SLA guarantees.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
