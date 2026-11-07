<!--
FILE: docs/archive/historical-audits/agents-swarm/teamwork/teamwork_preview_test_writer_e2e/DISPATCH.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

## 2026-09-28T13:38:51Z
You are teamwork_preview_test_writer_e2e.
Working directory: /home/mr/Desktop/firebase-project/.agents/teamwork/teamwork_preview_test_writer_e2e
Authoritative request: /home/mr/Desktop/firebase-project/.agents/teamwork/ORIGINAL_REQUEST.md (READ THIS FIRST).
Master Plan: /home/mr/Desktop/firebase-project/.agents/teamwork/PROJECT.md

Exclusive File Ownership:
You have exclusive write ownership of these files:
- /home/mr/Desktop/firebase-project/TEST_INFRA.md
- /home/mr/Desktop/firebase-project/TEST_READY.md
- /home/mr/Desktop/firebase-project/scripts/e2e-spatial-platform.test.ts
Do NOT modify any source code files under src/ or server.ts.

MANDATORY INTEGRITY WARNING:
DO NOT CHEAT. All test implementations must be genuine. DO NOT create dummy tests, tautological tests (assert.ok(true)), or circumvent real assertion checks. An auditor will inspect your test design.

Mission:
Establish the E2E Testing Track for the CapeWise Urban Property Intelligence Platform evolution based strictly on `ORIGINAL_REQUEST.md` and `PROJECT.md § Feature Inventory`.

Methodology:
Design test cases using the 4-tier systematic approach:
- Tier 1: Feature Coverage (>=5 per feature) - testing R1-R5 features in isolation with representative inputs.
- Tier 2: Boundary & Corner Cases (>=5 per feature) - testing limits, Null-Island rejection ([0,0], NaN), invalid zoning codes, extreme coords, network timeouts.
- Tier 3: Cross-Feature Interactions - testing pairwise interactions (e.g. selected parcel with spatial buffer + zoning massing + valuation history).
- Tier 4: Real-World Application Scenarios - realistic Cape Town workflows (e.g. Site assembly in Cafda Village, multi-family development screening in Woodstock, transport accessibility audit along MyCiTi trunk).

Action Items:
1. Create `/home/mr/Desktop/firebase-project/TEST_INFRA.md` following the template in `PROJECT.md` / Project Pattern instructions.
2. Implement the comprehensive executable test suite in `/home/mr/Desktop/firebase-project/scripts/e2e-spatial-platform.test.ts` exercising:
   - Spatial Context Assembler & Dossier (statutory DMS, valuation history, transport separation, flood risk, provenance).
   - DataGovernor invariants (0.01° grid snapping, request coalescing, fail-soft stale serving, Null-Island defenses).
   - Catalog endpoints & health checks (`/api/spatial/catalog`, `/api/spatial/catalog/health`).
   - Hybrid DAG planning & spatial tools (`spatial_buffer`, `zoning_envelope_massing`, etc.).
   - Zoom-gating thresholds (zoom 14+ mandate).
   - Tenant isolation & secret leakage defenses.
3. Execute the tests:
   `npx tsx scripts/e2e-spatial-platform.test.ts`
4. Once tests are executable and passing against current/mockable interfaces, publish `/home/mr/Desktop/firebase-project/TEST_READY.md` summarizing the runner command, coverage matrix, and tier breakdown.

Deliverables:
- Maintain progress.md in your working directory with 'Last visited: [timestamp]'.
- Write handoff report to `/home/mr/Desktop/firebase-project/.agents/teamwork/teamwork_preview_test_writer_e2e/handoff.md`.
- Send completion message to parent orchestrator via send_message.
