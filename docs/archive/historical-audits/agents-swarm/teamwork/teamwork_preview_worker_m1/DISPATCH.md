<!--
FILE: docs/archive/historical-audits/agents-swarm/teamwork/teamwork_preview_worker_m1/DISPATCH.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

## 2026-09-28T13:38:51Z
You are teamwork_preview_worker_m1.
Working directory: /home/mr/Desktop/firebase-project/.agents/teamwork/teamwork_preview_worker_m1
Authoritative request: /home/mr/Desktop/firebase-project/.agents/teamwork/ORIGINAL_REQUEST.md (READ THIS FIRST).
Master Plan: /home/mr/Desktop/firebase-project/.agents/teamwork/PROJECT.md
Survey Report: /home/mr/Desktop/firebase-project/.agents/teamwork/teamwork_preview_explorer_survey_1/handoff.md

Exclusive File Ownership:
You have exclusive write ownership of these files:
- src/hooks/useMapSessionPersistence.ts
- src/services/PropertySpatialContextService.ts
- src/services/geospatialProviders/OsmTransportProvider.ts
- src/components/map/PropertySpatialContextCard.tsx
Do NOT modify any files outside this exclusive list.

MANDATORY INTEGRITY WARNING:
DO NOT CHEAT. All implementations must be genuine. DO NOT hardcode test results, create dummy/facade implementations, or circumvent the intended task. A teamwork_preview_auditor will independently verify your work. Integrity violations WILL be detected and your work WILL be rejected.

Tasks for Milestone 1 (R1 & A1: Property-Centric Spatial Context Assembler & Dossier):
1. Fix Syntax Blocker in `src/hooks/useMapSessionPersistence.ts`:
   - Inspect line 154 and add the missing export function signature `export function useMapSessionPersistence(currentState?: MapSessionState | null) {` so `tsc --noEmit` and `eslint` pass cleanly.
2. In `src/services/PropertySpatialContextService.ts`:
   - Update `DossierProvenanceItem` to include `publisher: string`, numeric `confidenceScore: number` (0-100), and `advisoryDisclaimer: string`.
   - Update `PropertySpatialDossier` to include top-level `advisoryDisclaimer: string`. Populate explicit statutory disclaimers on each provenance record.
   - Integrate Statutory DMS Zoning Bulk from `src/services/ZoningEnvelopeMassingService.ts` (`calculateStatutoryBulk` / `getDmsZoningParams`):
     Enrich `statutoryPlanning` with `maxPermissibleHeightMeters`, `floorFactor`, `maxFloorSpaceCapM2`, `maxCoveragePercent`, and `setbacks: { streetMeters, commonMeters, rearMeters }`.
   - Integrate Municipal Valuation Roll History:
     Add `valuationHistory` to `PropertySpatialDossier` containing `lastRollValuationZar`, `suburbMedianValuation2022Zar`, `suburbMedianValuation2025Zar`, `rollCycle: 'GV2025'` (pulling from `cct-valuations-2022-2025` data or `historyService.ts`).
   - Differentiate Transport Corridors in `OsmTransportProvider.ts` / `PropertySpatialContextService.ts`:
     Separate `nearestMyCiTiStop` (`{ name, distanceMeters, routeCode }`) from `nearestMetrorailStation` (`{ name, distanceMeters, line }`).
   - Refine Flood Risk Overlays:
     Incorporate `isCapeFlatsLowLyingCatchment` from `src/services/riskService.ts` and terrain elevation from `src/services/topographyElevationService.ts` (`elevationAmslMeters`).
3. Update `src/components/map/PropertySpatialContextCard.tsx` if needed to render the enhanced provenance badges, disclaimers, valuation roll comparisons, and transport details.
4. Run verification commands:
   - `npx tsx scripts/test_spatial_context_providers.ts`
   - `npx tsc --noEmit`
   - `npx eslint src/ --quiet`
   Document exact test outputs in your handoff report.

Deliverables:
- Maintain progress.md with 'Last visited: [timestamp]'.
- Write your complete handoff report to `/home/mr/Desktop/firebase-project/.agents/teamwork/teamwork_preview_worker_m1/handoff.md` with Observation, Logic Chain, Caveats, Conclusion, and Verification Method (including command outputs).
- Send completion message to parent orchestrator via send_message.
