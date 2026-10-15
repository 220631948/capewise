<!--
FILE: docs/notebooklm/BUNDLES/README.md
PURPOSE: Exact 199-candidate theme partition and historical bundle design. No bundle content or upload-ready fallback is certified.
LAST-VERIFIED: 2026-10-15 (membership limitations revalidated)
CHANGE NOTES: 2026-10-14: created by B7 of AUDIT-2026-10 (audited revision 5eab8fc). Bundle materialization DEFERRED — user chose the direct ≤200-file upload path (Pro-tier capacity confirmed); this index keeps the fallback zero-decay.
  - 2026-10-15 (Codex continuation): preserved historical content; added current evidence, limitations and review disposition.
-->

# Bundle index (deferred materialization — spec-compliant fallback)

**2026-10-15 correction: design outline only; no upload-ready fallback exists.** The ledger records a direct-upload choice and bundle deferral. This file is preserved as the earlier design, but phrases such as `keeps`, row subsets and ADR ranges do not specify exact executable membership. No bundle source files have been created or verified.

In particular B3's `ADR-0017..0025` range exceeds the candidate manifest: only ADR-0017 and ADR-0023 from that range appear there. The other seven records must not be silently pulled into a bundle. Any future materialization needs an explicit path-and-section selection, per-section status and provenance, fresh sensitivity review, and a final word/byte count. The current [release hold](../SOURCE_MANIFEST.md) applies to every proposed theme below.

When a notebook plan limits sources to 50/100, generate one consolidated `.md` per theme below from the listed manifest rows. Rules every generated bundle must keep (audit spec §11): audited-revision stamp `5eab8fc` in the header, per-section provenance (source path), preserved status tokens, PROPOSED-vs-approved separation, no re-paraphrasing beyond the source text, sanitization re-screen after assembly, ≤200 MB/500k words per file.

| Bundle | Theme | Members (SOURCE_MANIFEST row groups) |
|---|---|---|
| B1 | Identity & current state | `AGENTS.md` §1–2 prose, `docs/audits/CURRENT_STATE_AUDIT.md`, `IMPLEMENTATION_VERIFICATION_MATRIX.md`, `DOCUMENTATION_GAP_ANALYSIS.md`, gap AUDIT-2026-10 section |
| B2 | Architecture & decisions (intent) | `ARCHITECTURE.md`, `docs/architecture/` keeps (14), canonical `docs/decisions/` 9 — with per-ADR status lines |
| B3 | PermitWise module | `docs/features/permitwise/FEAT-PERM-001..004`, `ADR-0017..0025` (Proposed), R-SEC-09/10, IVM permitwise rows, CAP-026/027, 15-queue §1.B rows |
| B4 | Tenancy, security & gates | `docs/SECURITY.md`, `docs/security/*` keeps, tenancy domain doc, `firestore.rules`-describing docs, `docs/engineering` gates (16) |
| B5 | Spatial contract & GIS data | spatial-and-projections domain doc, `docs/GIS_DATA_GOVERNANCE.md`, `docs/SOURCE_REGISTER.md`, `docs/gis/` keeps, `docs/data/gods-eye-view-provider-registry.md`, CAP-001/012/015 rows |
| B6 | Valuation & commercial | municipal-valuation domain doc, `docs/COMMERCIAL_MODEL.md`, `docs/specifications/07-*`, `docs/planning/04-*`, COM rows in IVM |
| B7 | Backend & API contracts | `docs/API_CONTRACTS.md`, `docs/DATA_MODEL.md`, IVM route rows, CURRENT_STATE findings 1–17 |
| B8 | Data layer & persistence | CURRENT_STATE #17, CONFLICT-2026-10-08, IVM PostgreSQL rows, deployment docs keeps |
| B9 | Agent-core & AI paths | AGENTS.md §13–14, `docs/ai/gemini-integration.md` (+4 ai keeps), `docs/agent/` keeps, IVM agent rows, R-OPS-02 |
| B10 | Quality gates & operations | `docs/TESTING.md`, `docs/planning/12-QUALITY-GATES.md`, `docs/OPERATIONS.md`, `docs/OBSERVABILITY.md`, `docs/DEPLOYMENT.md`, `docs/azure-storage` keeps |
| B11 | Planning, traceability & backlog | `docs/planning/00..15` (18), `docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md`, traceability matrix |
| B12 | Audit execution record & NotebookLM governance | AUDIT-2026-10 family (4), recon-matrix §5, `docs/notebooklm/*` meta (4), DOCUMENTATION_MAP |

**Excluded from every bundle (hard):** archive transcripts, `PERMITWISE_EVIDENCE_DOSSIER.md`, credentials file, adapters, `REVIEW_REQUIRED` trio until reviewed.

## 2026-10-15 exact candidate membership (not released)
This list partitions the existing 199 candidate rows into explicit theme memberships. It replaces the vague `keeps` and ADR-range selections above for future review. It adds no source, grants no upload approval, and does not certify the source claims or create bundles. Every member remains subject to the release hold. Source text and section selection must still be reviewed before materialization.

### B1 candidate members (26)
- Manifest row 1: `AGENTS.md`
- Manifest row 2: `ARCHITECTURE.md`
- Manifest row 3: `CHANGELOG.md`
- Manifest row 4: `CONTRIBUTING.md`
- Manifest row 5: `DESIGN.md`
- Manifest row 6: `HANDOVER.md`
- Manifest row 7: `PROJECT_STRUCTURE.md`
- Manifest row 8: `README.md`
- Manifest row 9: `SECURITY.md`
- Manifest row 10: `docs/AGENTS.md`
- Manifest row 11: `docs/AGENT_DOCUMENTATION_RULES.md`
- Manifest row 13: `docs/APP_FLOWS.md`
- Manifest row 17: `docs/DESIGN_SYSTEM.md`
- Manifest row 18: `docs/DOCUMENTATION_MAP.md`
- Manifest row 20: `docs/IMPLEMENTATION_HANDOFF.md`
- Manifest row 23: `docs/PRODUCT.md`
- Manifest row 24: `docs/README.md`
- Manifest row 25: `docs/REPORTING_AND_PROVENANCE.md`
- Manifest row 26: `docs/REQUIREMENTS.md`
- Manifest row 27: `docs/SECURITY.md`
- Manifest row 194: `docs/ui-ux/audit.md`
- Manifest row 195: `docs/ui-ux/geospatial-data-providers.md`
- Manifest row 196: `docs/ui-ux/landing-transformation/00-DISCOVERY.md`
- Manifest row 197: `docs/ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md`
- Manifest row 198: `docs/ui-ux/landing-transformation/02-VERIFICATION.md`
- Manifest row 199: `docs/ui-ux/roadmap.md`

### B2 candidate members (21)
- Manifest row 38: `docs/architecture/capewise-gev-integration.md`
- Manifest row 39: `docs/architecture/carto-strategy.md`
- Manifest row 40: `docs/architecture/cpto-strategic-recommendations.md`
- Manifest row 41: `docs/architecture/data-fabric.md`
- Manifest row 42: `docs/architecture/data-source-inventory.md`
- Manifest row 43: `docs/architecture/earth-engine-strategy.md`
- Manifest row 44: `docs/architecture/gods-eye-view-capability-matrix.md`
- Manifest row 45: `docs/architecture/hero-unified-canvas.md`
- Manifest row 46: `docs/architecture/mcp-spatial-tools.md`
- Manifest row 47: `docs/architecture/osint-strategy.md`
- Manifest row 48: `docs/architecture/provenance-model.md`
- Manifest row 49: `docs/architecture/service-boundaries.md`
- Manifest row 50: `docs/architecture/spatial-intelligence-architecture.md`
- Manifest row 51: `docs/architecture/system-overview.md`
- Manifest row 69: `docs/decisions/ADR-001-identity-and-tenancy.md`
- Manifest row 71: `docs/decisions/ADR-002-spatial-coordinate-contract.md`
- Manifest row 73: `docs/decisions/ADR-003-report-artifacts.md`
- Manifest row 74: `docs/decisions/ADR-004-commercial-ledger.md`
- Manifest row 75: `docs/decisions/ADR-005-deal-workflow-and-activity-atomicity.md`
- Manifest row 76: `docs/decisions/ADR-008-persistent-webgl-cinematic-landing.md`
- Manifest row 77: `docs/decisions/README.md`

### B3 candidate members (6)
- Manifest row 70: `docs/decisions/ADR-0017-permitwise-modular-architecture.md`
- Manifest row 72: `docs/decisions/ADR-0023-audit-first-documentation-governance.md`
- Manifest row 109: `docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md`
- Manifest row 110: `docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md`
- Manifest row 111: `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md`
- Manifest row 112: `docs/features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md`

### B4 candidate members (16)
- Manifest row 78: `docs/engineering/AI-AGENT-GOVERNANCE.md`
- Manifest row 79: `docs/engineering/AI-INSTRUCTIONS-ARCHITECTURE.md`
- Manifest row 80: `docs/engineering/DECISION-RECORDS.md`
- Manifest row 81: `docs/engineering/ENGINEERING-CHECKLIST.md`
- Manifest row 82: `docs/engineering/FRONTEND_APPLICATION_INTELLIGENCE.md`
- Manifest row 83: `docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md`
- Manifest row 84: `docs/engineering/SECURITY_AND_GIT_GATES.md`
- Manifest row 87: `docs/engineering/domains/design-tokens.md`
- Manifest row 88: `docs/engineering/domains/documentation-headers.md`
- Manifest row 89: `docs/engineering/domains/git-and-ci.md`
- Manifest row 91: `docs/engineering/domains/scripts-and-tooling.md`
- Manifest row 93: `docs/engineering/domains/tenancy-and-authorization.md`
- Manifest row 169: `docs/security/24-hour-architectural-security-audit.md`
- Manifest row 170: `docs/security/SECRETS_MANAGEMENT.md`
- Manifest row 171: `docs/security/auth-propagation.md`
- Manifest row 172: `docs/security/firestore-tenant-scoping.md`

### B5 candidate members (8)
- Manifest row 19: `docs/GIS_DATA_GOVERNANCE.md`
- Manifest row 28: `docs/SOURCE_REGISTER.md`
- Manifest row 68: `docs/data/gods-eye-view-provider-registry.md`
- Manifest row 92: `docs/engineering/domains/spatial-and-projections.md`
- Manifest row 123: `docs/gis/gee-architecture.md`
- Manifest row 124: `docs/gis/map-centric-workflow-audit.md`
- Manifest row 125: `docs/gis/postgis.md`
- Manifest row 126: `docs/gis/vector-tiles.md`

### B6 candidate members (4)
- Manifest row 14: `docs/COMMERCIAL_MODEL.md`
- Manifest row 66: `docs/competitive/competitive-landscape.md`
- Manifest row 67: `docs/competitive/competitive-matrix.md`
- Manifest row 90: `docs/engineering/domains/municipal-valuation.md`

### B7 candidate members (1)
- Manifest row 12: `docs/API_CONTRACTS.md`

### B8 candidate members (1)
- Manifest row 15: `docs/DATA_MODEL.md`

### B9 candidate members (9)
- Manifest row 30: `docs/agent/agent-capability-matrix.md`
- Manifest row 31: `docs/agent/agents/docs-writer.md`
- Manifest row 32: `docs/agent/mcp-tool-inventory.md`
- Manifest row 33: `docs/ai/gemini-integration.md`
- Manifest row 34: `docs/ai/known-limitations.md`
- Manifest row 35: `docs/ai/overlay-architecture.md`
- Manifest row 36: `docs/ai/spatial-compliance-matrix.md`
- Manifest row 37: `docs/ai/statutory-boundary-matrix.md`
- Manifest row 85: `docs/engineering/domains/agent-core.md`

### B10 candidate members (21)
- Manifest row 16: `docs/DEPLOYMENT.md`
- Manifest row 21: `docs/OBSERVABILITY.md`
- Manifest row 22: `docs/OPERATIONS.md`
- Manifest row 29: `docs/TESTING.md`
- Manifest row 64: `docs/azure-storage/architecture.md`
- Manifest row 65: `docs/azure-storage/migration.md`
- Manifest row 86: `docs/engineering/domains/cloud-and-deployment.md`
- Manifest row 132: `docs/operations/diagnostic-panel.md`
- Manifest row 133: `docs/operations/error-tracking.md`
- Manifest row 134: `docs/operations/planning-runbook.md`
- Manifest row 135: `docs/performance/00-EXECUTIVE-SUMMARY.md`
- Manifest row 136: `docs/performance/01-ROUTE-INVENTORY.md`
- Manifest row 137: `docs/performance/02-BUNDLE-ANALYSIS.md`
- Manifest row 138: `docs/performance/03-ACCESSIBILITY-AUDIT.md`
- Manifest row 139: `docs/performance/06-PERFORMANCE-FINDINGS.md`
- Manifest row 140: `docs/performance/07-PERFORMANCE-BUDGET.md`
- Manifest row 141: `docs/performance/08-LIGHTHOUSE-BASELINE.md`
- Manifest row 142: `docs/performance/10-LIGHTHOUSE-AFTER.md`
- Manifest row 143: `docs/performance/11-BEFORE-AFTER.md`
- Manifest row 167: `docs/qa/comprehensive-webgis-qa-report.md`
- Manifest row 168: `docs/qa/gods-eye-view-integration-qa.md`

### B11 candidate members (69)
- Manifest row 94: `docs/features/COM-01-billing-entitlements.md`
- Manifest row 95: `docs/features/REV-01-due-diligence-dossier.md`
- Manifest row 96: `docs/features/administration/FEAT-ADM-001-route-authorization-parity.md`
- Manifest row 97: `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md`
- Manifest row 98: `docs/features/ai-agent/FEAT-AI-001-spatial-planner-agent.md`
- Manifest row 99: `docs/features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md`
- Manifest row 100: `docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md`
- Manifest row 101: `docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md`
- Manifest row 102: `docs/features/commercial/FEAT-COMM-003-white-label-branded-reports.md`
- Manifest row 103: `docs/features/data-platform/FEAT-DATA-001-offline-cadastre-vector-pipeline.md`
- Manifest row 104: `docs/features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md`
- Manifest row 105: `docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md`
- Manifest row 106: `docs/features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md`
- Manifest row 107: `docs/features/future-research/FEAT-RES-002-deeds-office-e-lodgement-integration.md`
- Manifest row 108: `docs/features/future-research/FEAT-RES-003-synthetic-property-yield-underwriting.md`
- Manifest row 113: `docs/features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md`
- Manifest row 114: `docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md`
- Manifest row 115: `docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md`
- Manifest row 116: `docs/features/property-intelligence/FEAT-PROP-002-deeds-transfer-pipeline.md`
- Manifest row 117: `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md`
- Manifest row 118: `docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md`
- Manifest row 119: `docs/features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md`
- Manifest row 120: `docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md`
- Manifest row 121: `docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md`
- Manifest row 122: `docs/features/valuation/FEAT-VAL-002-automated-valuation-cma.md`
- Manifest row 144: `docs/planning/00-PLANNING-INDEX.md`
- Manifest row 145: `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md`
- Manifest row 146: `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md`
- Manifest row 147: `docs/planning/03-FEATURE-PORTFOLIO.md`
- Manifest row 148: `docs/planning/04-COMMERCIAL-FEATURE-PORTFOLIO.md`
- Manifest row 149: `docs/planning/05-PRODUCT-BACKLOG.md`
- Manifest row 150: `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md`
- Manifest row 151: `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md`
- Manifest row 152: `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md`
- Manifest row 153: `docs/planning/09-DEPENDENCY-MAP.md`
- Manifest row 154: `docs/planning/10-DELIVERY-WAVES.md`
- Manifest row 155: `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md`
- Manifest row 156: `docs/planning/12-QUALITY-GATES.md`
- Manifest row 157: `docs/planning/13-TRACEABILITY-MATRIX.md`
- Manifest row 158: `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md`
- Manifest row 159: `docs/planning/15-NEXT-WORK-QUEUE.md`
- Manifest row 160: `docs/planning/AGENTS.md`
- Manifest row 161: `docs/planning/AGENT_TASK_PROTOCOL.md`
- Manifest row 162: `docs/plans/DOCUMENTATION_RECONCILIATION_PLAN.md`
- Manifest row 163: `docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md`
- Manifest row 164: `docs/product/README.md`
- Manifest row 165: `docs/product/feature-registry.md`
- Manifest row 166: `docs/product/features/README.md`
- Manifest row 173: `docs/specifications/01-PRODUCT-REQUIREMENTS.md`
- Manifest row 174: `docs/specifications/02-TECHNICAL-REQUIREMENTS.md`
- Manifest row 175: `docs/specifications/03-APP-FLOW.md`
- Manifest row 176: `docs/specifications/04-DESIGN-BRIEF.md`
- Manifest row 177: `docs/specifications/05-BACKEND-SCHEMA.md`
- Manifest row 178: `docs/specifications/06-IMPLEMENTATION-PLAN.md`
- Manifest row 179: `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md`
- Manifest row 180: `docs/specifications/evidence/01-auth-roles.md`
- Manifest row 181: `docs/specifications/evidence/02-api-server.md`
- Manifest row 182: `docs/specifications/evidence/03-data-model.md`
- Manifest row 183: `docs/specifications/evidence/04-routes-ui.md`
- Manifest row 184: `docs/specifications/evidence/05-gis-map.md`
- Manifest row 185: `docs/specifications/evidence/06-agent-ai.md`
- Manifest row 186: `docs/specifications/evidence/07-sources-data.md`
- Manifest row 187: `docs/specifications/evidence/08-quality-ops.md`
- Manifest row 188: `docs/specifications/evidence/09-design-system.md`
- Manifest row 189: `docs/specifications/evidence/10-docs-history.md`
- Manifest row 190: `docs/specifications/evidence/CONTRACT.md`
- Manifest row 191: `docs/specifications/evidence/README.md`
- Manifest row 192: `docs/specifications/evidence/entity-registry.md`
- Manifest row 193: `docs/specifications/evidence/verified-core.md`

### B12 candidate members (17)
- Manifest row 52: `docs/audits/ARCHITECTURE_RISKS.md`
- Manifest row 53: `docs/audits/AUDIT-2026-10-DOCUMENT-OWNERSHIP.md`
- Manifest row 54: `docs/audits/AUDIT-2026-10-EXECUTION-LEDGER.md`
- Manifest row 55: `docs/audits/AUDIT-2026-10-PROTECTED-CHANGE-PROPOSALS.md`
- Manifest row 56: `docs/audits/AUDIT-2026-10-SESSION-HANDOFF.md`
- Manifest row 57: `docs/audits/CURRENT_STATE_AUDIT.md`
- Manifest row 58: `docs/audits/DOCUMENTATION_CLEANUP_REPORT.md`
- Manifest row 59: `docs/audits/DOCUMENTATION_GAP_ANALYSIS.md`
- Manifest row 60: `docs/audits/DOCUMENTATION_INTEGRATION_REPORT.md`
- Manifest row 61: `docs/audits/DOCUMENTATION_RECONCILIATION_MATRIX.md`
- Manifest row 62: `docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md`
- Manifest row 63: `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md`
- Manifest row 127: `docs/notebooklm/BUNDLES/README.md`
- Manifest row 128: `docs/notebooklm/SOURCE_MANIFEST.md`
- Manifest row 129: `docs/notebooklm/SOURCE_PROVENANCE.md`
- Manifest row 130: `docs/notebooklm/UPLOAD_PLAYBOOK.md`
- Manifest row 131: `docs/notebooklm/VALIDATION_QUESTIONS.md`
