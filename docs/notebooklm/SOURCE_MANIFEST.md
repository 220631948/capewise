<!--
FILE: docs/notebooklm/SOURCE_MANIFEST.md
PURPOSE: Historical 199-source candidate selection and current NotebookLM release disposition. Routes byte provenance, review requirements and upload holds without certifying unreviewed source claims.
LAST-VERIFIED: 2026-10-16 (current-tree and archive comparison; release readiness suspended)
CHANGE NOTES: 2026-10-14: created by B7 of AUDIT-2026-10. Audited revision 5eab8fc. 199 sources (target <=200 met honestly; no filler). Capacity facts from official Google support pages fetched same day.
  - 2026-10-15 (Codex continuation): preserved historical content; added current evidence, limitations and review disposition.
  - 2026-10-15 (acceptance follow-up): clarified archive mismatch wording as a dated pre-continuation comparison.
  - 2026-10-16 (Codex continuation): updated tracked-source count, archive byte comparison, and current release hold; no upload or package mutation.
-->

# NotebookLM Source Manifest — CapeWise curated corpus

## Current release status — 2026-10-16

**REVIEW_REQUIRED. No upload-ready release is certified.** The 199-row table below remains a candidate list; all 199 current paths exist and are tracked in this checkout, but index state does not establish owner approval or source readiness.  All rows remain REVIEW_REQUIRED unless explicitly excluded below; sensitivity is unresolved and material-claim review is incomplete. The raw source docs/security/24-hour-architectural-security-audit.md is EXCLUDED from any external upload until a sanitized export is prepared and independently reviewed: a read-only review found a password-bearing request example and identifying email values at lines 38–40; validity is UNKNOWN and no values are repeated here. The source file remains untouched. The raw source docs/security/24-hour-architectural-security-audit.md is explicitly EXCLUDED from any external upload until a sanitized export is prepared and independently reviewed: the audit found a password-bearing request example and identifying email values at lines 38–40; validity is UNKNOWN and no values are repeated here. The source file remains untouched. The superseded report stub and proposed Firestore-rule example also require historical/proposal labels before release.

The existing Desktop archive remains **QUARANTINED**. Its SHA-256 is 4bdcbae960b04622b8420e3da7aa6155ac69acbf42d4e8b54cd75549359f2373. It contains 200 Markdown files (the 199 candidate paths plus a package README), 0 non-Markdown files, and 43 directory entries; unsafe paths found: 0. All 199 candidate members are present; 137 are byte-identical to current sources and 62 differ. The archived README is a generated handoff rather than the canonical repository README. See the current per-file table in SOURCE_PROVENANCE.md. Do not upload this archive.

The bounded local scan found zero matches for the selected private-key, Google/AWS/GitHub/Slack token, JWT and long secret-assignment patterns. Three earlier placeholder-email findings remain REVIEW_REQUIRED. This is a heuristic only; no source is promoted by this scan. Account access and upload were not performed.

Current official help confirms Markdown support, a 500,000-word / 200 MB per-source limit, and 50 sources for Free users. Paid-tier source capacity and this account's limit remain UNVERIFIED. No bundle set has been materialized; the old bundle index remains a design outline.

## Historical curation record — 2026-10-14

**Audited revision:** `5eab8fc` · **Verification date:** 2026-10-14 · **Owner:** AUDIT-2026-10 (execution records: [`../audits/AUDIT-2026-10-EXECUTION-LEDGER.md`](../audits/AUDIT-2026-10-EXECUTION-LEDGER.md))
**Screening:** zero live secret patterns across the set (AIza / BEGIN PRIVATE KEY / eyJ JWT / Password= / connectionString= / client_secret = 0 hits; `sk-` matches were word-internal false positives). 3 files carry placeholder-email tokens → `REVIEW_REQUIRED`. Full method + exclusion log: [`SOURCE_PROVENANCE.md`](SOURCE_PROVENANCE.md).
**Capacity (official):** .md direct upload supported; per-notebook source limit Free 50 / Plus 100 / **Pro 300** / Ultra 500+. 199 sources fit ONE notebook on Pro-or-above; on Free/Plus use the topic bundles fallback per [`UPLOAD_PLAYBOOK.md`](UPLOAD_PLAYBOOK.md).
**Status label key:** READY · READY (private-notebook-only, unremediated findings) · REVIEW_REQUIRED. Bundle membership: directory-grouped themes in [`BUNDLES/README.md`](BUNDLES/README.md).

## Historical candidate source table (199 rows)

| # | Relative path | Domain | Tier | Knowledge state | Readiness / sensitivity |
|---|---|---|---|---|---|
| 1 | `AGENTS.md` | root-docs | P1 | CURRENT | READY |
| 2 | `ARCHITECTURE.md` | root-docs | P1 | CURRENT | READY |
| 3 | `CHANGELOG.md` | root-docs | P2 | CURRENT (task-transcript — knowledge state HISTORICAL for pre-2026-10-14 claims) | READY |
| 4 | `CONTRIBUTING.md` | root-docs | P1 | CURRENT | READY |
| 5 | `DESIGN.md` | root-docs | P1 | CURRENT | READY |
| 6 | `HANDOVER.md` | root-docs | P2 | CURRENT (task-transcript — knowledge state HISTORICAL for pre-2026-10-14 claims) | READY |
| 7 | `PROJECT_STRUCTURE.md` | root-docs | P2 | CURRENT | READY |
| 8 | `README.md` | root-docs | P1 | CURRENT | READY |
| 9 | `SECURITY.md` | root-docs | P1 | CURRENT | READY |
| 10 | `docs/AGENTS.md` | docs-root | P2 | CURRENT | READY |
| 11 | `docs/AGENT_DOCUMENTATION_RULES.md` | docs-root | P2 | CURRENT | READY |
| 12 | `docs/API_CONTRACTS.md` | docs-root | P1 | CURRENT | READY |
| 13 | `docs/APP_FLOWS.md` | docs-root | P2 | CURRENT | READY |
| 14 | `docs/COMMERCIAL_MODEL.md` | docs-root | P1 | CURRENT | READY |
| 15 | `docs/DATA_MODEL.md` | docs-root | P1 | CURRENT | READY |
| 16 | `docs/DEPLOYMENT.md` | docs-root | P1 | CURRENT | READY |
| 17 | `docs/DESIGN_SYSTEM.md` | docs-root | P1 | CURRENT | READY |
| 18 | `docs/DOCUMENTATION_MAP.md` | docs-root | P0 | CURRENT | READY |
| 19 | `docs/GIS_DATA_GOVERNANCE.md` | docs-root | P1 | CURRENT | READY |
| 20 | `docs/IMPLEMENTATION_HANDOFF.md` | docs-root | P2 | CURRENT | READY |
| 21 | `docs/OBSERVABILITY.md` | docs-root | P1 | CURRENT | READY |
| 22 | `docs/OPERATIONS.md` | docs-root | P1 | CURRENT | READY |
| 23 | `docs/PRODUCT.md` | docs-root | P1 | CURRENT | READY |
| 24 | `docs/README.md` | docs-root | P2 | CURRENT | READY |
| 25 | `docs/REPORTING_AND_PROVENANCE.md` | docs-root | P1 | CURRENT | READY |
| 26 | `docs/REQUIREMENTS.md` | docs-root | P1 | CURRENT | READY |
| 27 | `docs/SECURITY.md` | docs-root | P1 | CURRENT | READY |
| 28 | `docs/SOURCE_REGISTER.md` | docs-root | P2 | CURRENT | READY |
| 29 | `docs/TESTING.md` | docs-root | P1 | CURRENT | READY |
| 30 | `docs/agent/agent-capability-matrix.md` | agent | P2 | CURRENT | READY |
| 31 | `docs/agent/agents/docs-writer.md` | agent | P2 | CURRENT | READY |
| 32 | `docs/agent/mcp-tool-inventory.md` | agent | P2 | CURRENT | READY |
| 33 | `docs/ai/gemini-integration.md` | ai | P1 | CURRENT | READY |
| 34 | `docs/ai/known-limitations.md` | ai | P1 | CURRENT | READY |
| 35 | `docs/ai/overlay-architecture.md` | ai | P1 | CURRENT | READY |
| 36 | `docs/ai/spatial-compliance-matrix.md` | ai | P1 | CURRENT | READY |
| 37 | `docs/ai/statutory-boundary-matrix.md` | ai | P1 | CURRENT | READY |
| 38 | `docs/architecture/capewise-gev-integration.md` | architecture | P1 | CURRENT | READY |
| 39 | `docs/architecture/carto-strategy.md` | architecture | P1 | CURRENT | READY |
| 40 | `docs/architecture/cpto-strategic-recommendations.md` | architecture | P1 | CURRENT | READY |
| 41 | `docs/architecture/data-fabric.md` | architecture | P1 | CURRENT | READY |
| 42 | `docs/architecture/data-source-inventory.md` | architecture | P1 | CURRENT | READY |
| 43 | `docs/architecture/earth-engine-strategy.md` | architecture | P1 | CURRENT | READY |
| 44 | `docs/architecture/gods-eye-view-capability-matrix.md` | architecture | P1 | CURRENT | READY |
| 45 | `docs/architecture/hero-unified-canvas.md` | architecture | P1 | CURRENT | READY |
| 46 | `docs/architecture/mcp-spatial-tools.md` | architecture | P1 | CURRENT | READY |
| 47 | `docs/architecture/osint-strategy.md` | architecture | P1 | CURRENT | READY |
| 48 | `docs/architecture/provenance-model.md` | architecture | P1 | CURRENT | READY |
| 49 | `docs/architecture/service-boundaries.md` | architecture | P1 | CURRENT | READY |
| 50 | `docs/architecture/spatial-intelligence-architecture.md` | architecture | P1 | CURRENT | READY |
| 51 | `docs/architecture/system-overview.md` | architecture | P1 | CURRENT | READY |
| 52 | `docs/audits/ARCHITECTURE_RISKS.md` | audits | P0 | CURRENT | READY (contains unremediated security findings — private notebook only) |
| 53 | `docs/audits/AUDIT-2026-10-DOCUMENT-OWNERSHIP.md` | audits | P0 | CURRENT — AUDIT-2026-10 product | READY |
| 54 | `docs/audits/AUDIT-2026-10-EXECUTION-LEDGER.md` | audits | P0 | CURRENT — AUDIT-2026-10 product | READY (contains unremediated security findings — private notebook only) |
| 55 | `docs/audits/AUDIT-2026-10-PROTECTED-CHANGE-PROPOSALS.md` | audits | P0 | CURRENT — AUDIT-2026-10 product | READY |
| 56 | `docs/audits/AUDIT-2026-10-SESSION-HANDOFF.md` | audits | P0 | CURRENT — AUDIT-2026-10 product | READY |
| 57 | `docs/audits/CURRENT_STATE_AUDIT.md` | audits | P0 | CURRENT | READY (contains unremediated security findings — private notebook only) |
| 58 | `docs/audits/DOCUMENTATION_CLEANUP_REPORT.md` | audits | P0 | CURRENT (task-transcript — knowledge state HISTORICAL for pre-2026-10-14 claims) | READY |
| 59 | `docs/audits/DOCUMENTATION_GAP_ANALYSIS.md` | audits | P0 | CURRENT (task-transcript — knowledge state HISTORICAL for pre-2026-10-14 claims) | READY |
| 60 | `docs/audits/DOCUMENTATION_INTEGRATION_REPORT.md` | audits | P0 | CURRENT (task-transcript — knowledge state HISTORICAL for pre-2026-10-14 claims) | READY |
| 61 | `docs/audits/DOCUMENTATION_RECONCILIATION_MATRIX.md` | audits | P0 | CURRENT (task-transcript — knowledge state HISTORICAL for pre-2026-10-14 claims) | READY |
| 62 | `docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md` | audits | P0 | CURRENT (task-transcript — knowledge state HISTORICAL for pre-2026-10-14 claims) | READY |
| 63 | `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md` | audits | P0 | CURRENT | READY (contains unremediated security findings — private notebook only) |
| 64 | `docs/azure-storage/architecture.md` | azure-storage | P2 | CURRENT | READY |
| 65 | `docs/azure-storage/migration.md` | azure-storage | P2 | CURRENT | REVIEW_REQUIRED (placeholder emails observed) |
| 66 | `docs/competitive/competitive-landscape.md` | competitive | P2 | CURRENT | READY |
| 67 | `docs/competitive/competitive-matrix.md` | competitive | P2 | CURRENT | READY |
| 68 | `docs/data/gods-eye-view-provider-registry.md` | data | P2 | CURRENT | READY |
| 69 | `docs/decisions/ADR-001-identity-and-tenancy.md` | decisions | P1 | CURRENT | READY |
| 70 | `docs/decisions/ADR-0017-permitwise-modular-architecture.md` | decisions | P1 | CURRENT | READY |
| 71 | `docs/decisions/ADR-002-spatial-coordinate-contract.md` | decisions | P1 | CURRENT | READY |
| 72 | `docs/decisions/ADR-0023-audit-first-documentation-governance.md` | decisions | P1 | CURRENT | READY |
| 73 | `docs/decisions/ADR-003-report-artifacts.md` | decisions | P1 | CURRENT | READY |
| 74 | `docs/decisions/ADR-004-commercial-ledger.md` | decisions | P1 | CURRENT | READY |
| 75 | `docs/decisions/ADR-005-deal-workflow-and-activity-atomicity.md` | decisions | P1 | CURRENT | READY |
| 76 | `docs/decisions/ADR-008-persistent-webgl-cinematic-landing.md` | decisions | P1 | CURRENT | READY |
| 77 | `docs/decisions/README.md` | decisions | P1 | CURRENT | READY |
| 78 | `docs/engineering/AI-AGENT-GOVERNANCE.md` | engineering | P1 | CURRENT | READY |
| 79 | `docs/engineering/AI-INSTRUCTIONS-ARCHITECTURE.md` | engineering | P1 | CURRENT | READY |
| 80 | `docs/engineering/DECISION-RECORDS.md` | engineering | P1 | CURRENT | READY |
| 81 | `docs/engineering/ENGINEERING-CHECKLIST.md` | engineering | P1 | CURRENT | READY |
| 82 | `docs/engineering/FRONTEND_APPLICATION_INTELLIGENCE.md` | engineering | P1 | CURRENT | READY |
| 83 | `docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md` | engineering | P1 | CURRENT | READY |
| 84 | `docs/engineering/SECURITY_AND_GIT_GATES.md` | engineering | P1 | CURRENT | READY |
| 85 | `docs/engineering/domains/agent-core.md` | engineering | P1 | CURRENT | READY |
| 86 | `docs/engineering/domains/cloud-and-deployment.md` | engineering | P1 | CURRENT | READY |
| 87 | `docs/engineering/domains/design-tokens.md` | engineering | P1 | CURRENT | READY |
| 88 | `docs/engineering/domains/documentation-headers.md` | engineering | P1 | CURRENT | READY |
| 89 | `docs/engineering/domains/git-and-ci.md` | engineering | P1 | CURRENT | READY |
| 90 | `docs/engineering/domains/municipal-valuation.md` | engineering | P1 | CURRENT | READY |
| 91 | `docs/engineering/domains/scripts-and-tooling.md` | engineering | P1 | CURRENT | READY |
| 92 | `docs/engineering/domains/spatial-and-projections.md` | engineering | P1 | CURRENT | READY |
| 93 | `docs/engineering/domains/tenancy-and-authorization.md` | engineering | P1 | CURRENT | READY |
| 94 | `docs/features/COM-01-billing-entitlements.md` | features | P1 | CURRENT | READY |
| 95 | `docs/features/REV-01-due-diligence-dossier.md` | features | P1 | CURRENT | READY |
| 96 | `docs/features/administration/FEAT-ADM-001-route-authorization-parity.md` | features | P1 | CURRENT | READY |
| 97 | `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md` | features | P1 | CURRENT | READY |
| 98 | `docs/features/ai-agent/FEAT-AI-001-spatial-planner-agent.md` | features | P1 | CURRENT | READY |
| 99 | `docs/features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md` | features | P1 | CURRENT | READY |
| 100 | `docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md` | features | P1 | CURRENT | READY |
| 101 | `docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md` | features | P1 | CURRENT | READY |
| 102 | `docs/features/commercial/FEAT-COMM-003-white-label-branded-reports.md` | features | P1 | CURRENT | READY |
| 103 | `docs/features/data-platform/FEAT-DATA-001-offline-cadastre-vector-pipeline.md` | features | P1 | CURRENT | READY |
| 104 | `docs/features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md` | features | P1 | CURRENT | READY |
| 105 | `docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md` | features | P1 | CURRENT | READY |
| 106 | `docs/features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md` | features | P1 | CURRENT | READY |
| 107 | `docs/features/future-research/FEAT-RES-002-deeds-office-e-lodgement-integration.md` | features | P1 | CURRENT | READY |
| 108 | `docs/features/future-research/FEAT-RES-003-synthetic-property-yield-underwriting.md` | features | P1 | CURRENT | READY |
| 109 | `docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md` | features | P1 | CURRENT | READY |
| 110 | `docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md` | features | P1 | CURRENT | READY |
| 111 | `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md` | features | P1 | CURRENT | READY |
| 112 | `docs/features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md` | features | P1 | CURRENT | READY |
| 113 | `docs/features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md` | features | P1 | CURRENT | READY |
| 114 | `docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md` | features | P1 | CURRENT | READY |
| 115 | `docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md` | features | P1 | CURRENT | READY |
| 116 | `docs/features/property-intelligence/FEAT-PROP-002-deeds-transfer-pipeline.md` | features | P1 | CURRENT | READY |
| 117 | `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md` | features | P1 | CURRENT | READY |
| 118 | `docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md` | features | P1 | CURRENT | READY |
| 119 | `docs/features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md` | features | P1 | CURRENT | READY |
| 120 | `docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md` | features | P1 | CURRENT | READY |
| 121 | `docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md` | features | P1 | CURRENT | READY |
| 122 | `docs/features/valuation/FEAT-VAL-002-automated-valuation-cma.md` | features | P1 | CURRENT | READY |
| 123 | `docs/gis/gee-architecture.md` | gis | P2 | CURRENT | READY |
| 124 | `docs/gis/map-centric-workflow-audit.md` | gis | P2 | CURRENT | READY |
| 125 | `docs/gis/postgis.md` | gis | P2 | CURRENT | READY |
| 126 | `docs/gis/vector-tiles.md` | gis | P2 | CURRENT | READY |
| 127 | `docs/notebooklm/BUNDLES/README.md` | notebooklm | P0 | CURRENT | READY |
| 128 | `docs/notebooklm/SOURCE_MANIFEST.md` | notebooklm | P0 | CURRENT | READY |
| 129 | `docs/notebooklm/SOURCE_PROVENANCE.md` | notebooklm | P0 | CURRENT | READY |
| 130 | `docs/notebooklm/UPLOAD_PLAYBOOK.md` | notebooklm | P0 | CURRENT | READY |
| 131 | `docs/notebooklm/VALIDATION_QUESTIONS.md` | notebooklm | P0 | CURRENT | READY |
| 132 | `docs/operations/diagnostic-panel.md` | operations | P2 | CURRENT | READY |
| 133 | `docs/operations/error-tracking.md` | operations | P2 | CURRENT | READY |
| 134 | `docs/operations/planning-runbook.md` | operations | P2 | CURRENT | READY |
| 135 | `docs/performance/00-EXECUTIVE-SUMMARY.md` | performance | P2 | CURRENT | READY |
| 136 | `docs/performance/01-ROUTE-INVENTORY.md` | performance | P2 | CURRENT | READY |
| 137 | `docs/performance/02-BUNDLE-ANALYSIS.md` | performance | P2 | CURRENT | READY |
| 138 | `docs/performance/03-ACCESSIBILITY-AUDIT.md` | performance | P2 | CURRENT | READY |
| 139 | `docs/performance/06-PERFORMANCE-FINDINGS.md` | performance | P2 | CURRENT | READY |
| 140 | `docs/performance/07-PERFORMANCE-BUDGET.md` | performance | P2 | CURRENT | READY |
| 141 | `docs/performance/08-LIGHTHOUSE-BASELINE.md` | performance | P2 | CURRENT | READY |
| 142 | `docs/performance/10-LIGHTHOUSE-AFTER.md` | performance | P2 | CURRENT | READY |
| 143 | `docs/performance/11-BEFORE-AFTER.md` | performance | P2 | CURRENT | READY |
| 144 | `docs/planning/00-PLANNING-INDEX.md` | planning | P0 | CURRENT | READY |
| 145 | `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md` | planning | P0 | CURRENT | READY |
| 146 | `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` | planning | P0 | CURRENT | READY |
| 147 | `docs/planning/03-FEATURE-PORTFOLIO.md` | planning | P0 | CURRENT | READY |
| 148 | `docs/planning/04-COMMERCIAL-FEATURE-PORTFOLIO.md` | planning | P0 | CURRENT | READY |
| 149 | `docs/planning/05-PRODUCT-BACKLOG.md` | planning | P0 | CURRENT | READY |
| 150 | `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md` | planning | P0 | CURRENT | READY |
| 151 | `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md` | planning | P0 | CURRENT | READY |
| 152 | `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` | planning | P0 | CURRENT | READY |
| 153 | `docs/planning/09-DEPENDENCY-MAP.md` | planning | P0 | CURRENT | READY |
| 154 | `docs/planning/10-DELIVERY-WAVES.md` | planning | P0 | CURRENT | READY |
| 155 | `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md` | planning | P0 | CURRENT | READY |
| 156 | `docs/planning/12-QUALITY-GATES.md` | planning | P0 | CURRENT | READY |
| 157 | `docs/planning/13-TRACEABILITY-MATRIX.md` | planning | P0 | CURRENT | READY |
| 158 | `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` | planning | P0 | CURRENT | READY |
| 159 | `docs/planning/15-NEXT-WORK-QUEUE.md` | planning | P0 | CURRENT | READY |
| 160 | `docs/planning/AGENTS.md` | planning | P0 | CURRENT | READY |
| 161 | `docs/planning/AGENT_TASK_PROTOCOL.md` | planning | P0 | CURRENT | READY |
| 162 | `docs/plans/DOCUMENTATION_RECONCILIATION_PLAN.md` | plans | P2 | CURRENT | READY |
| 163 | `docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md` | plans | P2 | CURRENT | READY |
| 164 | `docs/product/README.md` | product | P2 | CURRENT | READY |
| 165 | `docs/product/feature-registry.md` | product | P2 | CURRENT | READY |
| 166 | `docs/product/features/README.md` | product | P2 | CURRENT | READY |
| 167 | `docs/qa/comprehensive-webgis-qa-report.md` | qa | P2 | CURRENT | READY |
| 168 | `docs/qa/gods-eye-view-integration-qa.md` | qa | P2 | CURRENT | READY |
| 169 | `docs/security/24-hour-architectural-security-audit.md` | security | P2 | CURRENT | REVIEW_REQUIRED (placeholder emails observed) |
| 170 | `docs/security/SECRETS_MANAGEMENT.md` | security | P2 | CURRENT | READY (contains unremediated security findings — private notebook only) |
| 171 | `docs/security/auth-propagation.md` | security | P2 | CURRENT | READY (contains unremediated security findings — private notebook only) |
| 172 | `docs/security/firestore-tenant-scoping.md` | security | P2 | CURRENT | READY (contains unremediated security findings — private notebook only) |
| 173 | `docs/specifications/01-PRODUCT-REQUIREMENTS.md` | specifications | P1 | CURRENT | READY |
| 174 | `docs/specifications/02-TECHNICAL-REQUIREMENTS.md` | specifications | P1 | CURRENT | READY |
| 175 | `docs/specifications/03-APP-FLOW.md` | specifications | P1 | CURRENT | READY |
| 176 | `docs/specifications/04-DESIGN-BRIEF.md` | specifications | P1 | CURRENT | READY |
| 177 | `docs/specifications/05-BACKEND-SCHEMA.md` | specifications | P1 | CURRENT | READY |
| 178 | `docs/specifications/06-IMPLEMENTATION-PLAN.md` | specifications | P1 | CURRENT | READY |
| 179 | `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md` | specifications | P1 | CURRENT | READY |
| 180 | `docs/specifications/evidence/01-auth-roles.md` | specifications | P1 | CURRENT | REVIEW_REQUIRED (placeholder emails observed) |
| 181 | `docs/specifications/evidence/02-api-server.md` | specifications | P1 | CURRENT | READY |
| 182 | `docs/specifications/evidence/03-data-model.md` | specifications | P1 | CURRENT | READY |
| 183 | `docs/specifications/evidence/04-routes-ui.md` | specifications | P1 | CURRENT | READY |
| 184 | `docs/specifications/evidence/05-gis-map.md` | specifications | P1 | CURRENT | READY |
| 185 | `docs/specifications/evidence/06-agent-ai.md` | specifications | P1 | CURRENT | READY |
| 186 | `docs/specifications/evidence/07-sources-data.md` | specifications | P1 | CURRENT | READY |
| 187 | `docs/specifications/evidence/08-quality-ops.md` | specifications | P1 | CURRENT | READY |
| 188 | `docs/specifications/evidence/09-design-system.md` | specifications | P1 | CURRENT | READY |
| 189 | `docs/specifications/evidence/10-docs-history.md` | specifications | P1 | CURRENT | READY |
| 190 | `docs/specifications/evidence/CONTRACT.md` | specifications | P1 | CURRENT | READY |
| 191 | `docs/specifications/evidence/README.md` | specifications | P1 | CURRENT | READY |
| 192 | `docs/specifications/evidence/entity-registry.md` | specifications | P1 | CURRENT | READY |
| 193 | `docs/specifications/evidence/verified-core.md` | specifications | P1 | CURRENT | READY |
| 194 | `docs/ui-ux/audit.md` | ui-ux | P2 | CURRENT | READY |
| 195 | `docs/ui-ux/geospatial-data-providers.md` | ui-ux | P2 | CURRENT | READY |
| 196 | `docs/ui-ux/landing-transformation/00-DISCOVERY.md` | ui-ux | P2 | CURRENT | READY |
| 197 | `docs/ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md` | ui-ux | P2 | CURRENT | READY |
| 198 | `docs/ui-ux/landing-transformation/02-VERIFICATION.md` | ui-ux | P2 | CURRENT | READY |
| 199 | `docs/ui-ux/roadmap.md` | ui-ux | P2 | CURRENT | READY |

## Deliberately excluded (rationale)

| Excluded | Count-class | Rationale |
|---|---|---|
| `docs/archive/**`, `docs/engineering/archive/**` | 116+ | Evidence-not-instruction (DOCUMENTATION_MAP §4.5); historical transcripts pollute retrieval |
| `docs/product/features/CW-*.md` + product matrices | ~70 | Thin one-pagers subsumed by `product/feature-registry.md` + `FEAT-*` specs (MAP §4.1) |
| `docs/decisions/ADR/**`, `docs/product/decisions/**` minus index | ~15 | Colliding ADR sequences (§4.2) — canonical `docs/decisions/` 9 kept; others = near-duplicate numbering noise |
| `docs/superpowers/**` | 11 | Dated campaign/live state, superseded |
| `docs/plans/2026-*` | 10 | Realized TDD transcripts; the FEAT specs they cite are kept |
| `docs/qa/**` minus 2, `docs/ai/**` minus 5, dupes in architecture/competitive/performance/ui-ux | ~30 | Redundancy trims per curation judgment (ledger B7) |
| `docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md` | 1 | **Untracked + INTERNAL raw-finding dump**; sanctioned summary is `ARCHITECTURE_RISKS.md` R-SEC-09/10 |
| `CLAUDE.md`, `GEMINI.md` | 2 | Thin adapters compress AGENTS.md (kept) — duplicate claims would dilute grounding |
| `credentials_export.md` and all ignored/untracked files | — | Never opened; forbidden by audit policy §11 sensitivity rules |
