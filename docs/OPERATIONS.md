<!--
FILE: docs/OPERATIONS.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-12-26 (repository source inspection; runtime limits recorded below)
CHANGE NOTES:
  - 2026-12-29: added reference to docs/operations/pr-automation-reenablement.md under Secure configuration.
  - 2026-12-26: added reference to docs/operations/github-automation-app.md under Secure configuration.
  - 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Environments, Deployment and Operations

**Reported topology:** Firebase Hosting (SPA), Azure App Service (Express API), private Azure Blob, Firebase Auth/Firestore, PostgreSQL/Drizzle migration. **Actual configurations, regions, names and environments require repository inspection.**

## Environment matrix to fill from config

| Environment | Web | API | Identity/data | Blob | Owner | Confirmation |
|---|---|---|---|---|---|---|
| Local | Vite dev server | Node/Express | Firebase emulators where supported; safe test data | Emulator/test container | TBD | RESEARCH_REQUIRED |
| Preview / staging | TBD | TBD | Separate isolated environment | Private | TBD | RESEARCH_REQUIRED |
| Production | Firebase Hosting (reported) | Azure App Service (reported) | Firebase + PostgreSQL (reported) | Private Azure Blob (reported) | TBD | RESEARCH_REQUIRED |

## Secure configuration

- Derive variable **names** and environment purpose from consuming source/configuration, not from `.env.example` alone. The [README environment table](../README.md#environment-variables) and [cloud runbook](engineering/domains/cloud-and-deployment.md) are the current entry points; `ENVIRONMENT.md` remains only a proposed artifact. Never document private values.
- Use approved secret storage and managed service identities where possible.
- Keep frontend variables strictly public; server secrets never present in Vite bundles.
- Validate correct project IDs and storage accounts before deploying; fail deployment on production/emulator mismatch.
- Configure GitHub Actions branch-sync credentials (`AUTOMATION_APP_ID`, `AUTOMATION_APP_PRIVATE_KEY`) via the [GitHub Automation App runbook](operations/github-automation-app.md) so automated PR branch updates run with least-privilege App tokens instead of `GITHUB_TOKEN`.
- Manage PR automation queue storms and staged workflow re-enablement via repository variable pause/throttle controls (`PR_BRANCH_SYNC_PAUSED`, `PR_BRANCH_SYNC_MAX_PRS`, `PR_RECONCILE_PAUSED`, `PR_AUTOMERGE_PAUSED`) documented in the [PR Automation Pause Controls & Staged Re-Enablement Runbook](operations/pr-automation-reenablement.md).

## Deployment runbook (template)

1. Confirm branch/commit, desired environment, migrations and owner approval.
2. Run repository-defined lint, typecheck, build, tests and security scans.
3. Verify migration compatibility, backups and rollback approach before any schema change.
4. Deploy API with health/probe checks and logs; then deploy SPA/assets in compatible order.
5. Test auth, parcel lookup, source provenance, GIS geometry, report and tenant-negative cases.
6. Verify alerts, cost budgets, response errors and traffic; record deploy ID and results.
7. Roll back promptly if geometry, authorization, report integrity or cost budget regress.

## Observability (PROPOSED standards)

- Structured request logs with correlation ID and redacted user/tenant identifiers.
- Provider latency, status and stale-data counters by source.
- Error budgets for parcel lookup, analysis and report generation (numerical targets to set after baseline).
- Maps/model/data-service cost per tenant/feature, usage ledger reconciliation and anomaly alerts.
- Audit events for role changes, report downloads, credit changes and API/MCP credentials.
- Traces and alerts must not contain raw personal data, access tokens or signed URLs.

## Recovery

`RESEARCH_REQUIRED`: Document real backup cadence, retention, restore drill evidence, RPO/RTO, DB restore versioning, report blob immutability, incident severity ladder, primary on-call and vendor escalation. Do **not** claim enterprise recovery guarantees without proof.
