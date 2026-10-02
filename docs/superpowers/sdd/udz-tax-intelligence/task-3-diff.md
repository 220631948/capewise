diff --git a/scripts/test-udz-tax.ts b/scripts/test-udz-tax.ts
index 2b0223b..aa4dece 100644
--- a/scripts/test-udz-tax.ts
+++ b/scripts/test-udz-tax.ts
@@ -19,7 +19,8 @@
  *     npx tsx scripts/test-udz-tax.ts
  *
  * KEY ELEMENTS:
- *   - 7 test suites covering spatial, financial, statutory, GIS, provenance, and agent contracts
+ *   - 8 test suites covering spatial, financial, statutory, GIS, provenance,
+ *     agent contracts, and planner NL extraction
  *
  * DEPENDENCIES:
  *   - ../src/services/tax/UdzTaxService
@@ -35,6 +36,8 @@
  *   - 2026-09-14 (UDZ Task 2): Appended section 7 — every zone carries
  *     boundaryQuality 'indicative-approximate' + non-empty provenanceNote;
  *     checkEligibility propagates both fields on inside + outside paths.
+ *   - 2026-09-14 (UDZ Task 3): Appended section 8 — extractTaxInputs capex /
+ *     project-type extraction cases + plan() end-to-end tax input wiring.
  *
  * AI AGENT NOTES:
  *   - EPSG:4326 [longitude, latitude] coordinate convention enforced.
@@ -43,7 +46,7 @@
 
 import { UdzTaxService } from '../src/services/tax/UdzTaxService';
 import { createTaxUdzSimulatorTool } from '../src/agent-core/tools/taxUdzSimulator';
-import { classifyIntent, plan } from '../src/agent-core/planner/deterministicPlanner';
+import { classifyIntent, extractTaxInputs, plan } from '../src/agent-core/planner/deterministicPlanner';
 
 let passed = 0;
 let failed = 0;
@@ -307,3 +310,45 @@ assert(cbdResult.boundaryQuality === 'indicative-approximate', 'Eligible checkEl
 assert(typeof cbdResult.provenanceNote === 'string' && cbdResult.provenanceNote.length > 0, 'Eligible checkEligibility result propagates provenanceNote');
 assert(retreatResult.boundaryQuality === 'indicative-approximate', 'Outside checkEligibility result propagates boundaryQuality');
 assert(typeof retreatResult.provenanceNote === 'string' && retreatResult.provenanceNote.length > 0, 'Outside checkEligibility result propagates provenanceNote');
+
+// 8. Planner NL Extraction — capex + project type (append-only, UDZ Task 3)
+console.log('\n--- 8. Planner NL Extraction (capex + project type) ---');
+const taxExtract1 = extractTaxInputs('What tax break for a R50m new building in the CBD?');
+assert(taxExtract1.capexZar === 50000000, `R50m new building extracts capex 50,000,000 (got ${taxExtract1.capexZar})`);
+assert(taxExtract1.projectType === 'new_erection', `R50m new building extracts project type new_erection (got ${taxExtract1.projectType})`);
+
+const taxExtract2 = extractTaxInputs('Calculate UDZ depreciation to refurbish offices for R2.5 million');
+assert(taxExtract2.capexZar === 2500000, `refurbish R2.5 million extracts capex 2,500,000 (got ${taxExtract2.capexZar})`);
+assert(taxExtract2.projectType === 'refurbishment', `refurbish query extracts project type refurbishment (got ${taxExtract2.projectType})`);
+
+const taxExtract3 = extractTaxInputs('low-cost housing UDZ incentive for R20m development');
+assert(taxExtract3.capexZar === 20000000, `low-cost housing R20m extracts capex 20,000,000 (got ${taxExtract3.capexZar})`);
+assert(taxExtract3.projectType === 'low_cost_residential', `low-cost housing extracts project type low_cost_residential (got ${taxExtract3.projectType})`);
+
+const taxExtractDefault = extractTaxInputs('What is the UDZ tax incentive?');
+assert(taxExtractDefault.capexZar === 10000000, `Amount-less query keeps default capex 10,000,000 (got ${taxExtractDefault.capexZar})`);
+assert(taxExtractDefault.projectType === 'refurbishment', `Amount-less query keeps default project type refurbishment (got ${taxExtractDefault.projectType})`);
+
+const taxExtractNeg = extractTaxInputs('UDZ tax on R-5m refurbishment');
+assert(taxExtractNeg.capexZar === 10000000, `Negative R-5m falls back to default capex (got ${taxExtractNeg.capexZar})`);
+
+const taxExtractZero = extractTaxInputs('UDZ tax on R0 new erection');
+assert(taxExtractZero.capexZar === 10000000, `Zero R0 falls back to default capex (got ${taxExtractZero.capexZar})`);
+assert(taxExtractZero.projectType === 'new_erection', `R0 new erection still extracts project type new_erection (got ${taxExtractZero.projectType})`);
+
+const taxExtractNoise = extractTaxInputs('');
+assert(taxExtractNoise.capexZar === 10000000 && taxExtractNoise.projectType === 'refurbishment', 'Empty string yields validated defaults');
+const taxExtractBareR = extractTaxInputs('R tax incentive?');
+assert(taxExtractBareR.capexZar === 10000000, 'Bare R with no digits yields default capex');
+const taxExtractHuge = extractTaxInputs('UDZ tax on R999 billion new erection');
+assert(taxExtractHuge.capexZar === 10000000, `Over-cap R999 billion falls back to default capex (got ${taxExtractHuge.capexZar})`);
+const taxExtractQuad = extractTaxInputs('What is the SARS Section 13quad tax incentive for Cape Town CBD?');
+assert(taxExtractQuad.capexZar === 10000000, `Section 13quad digits never parse as capex (got ${taxExtractQuad.capexZar})`);
+
+const taxPlanE2E = plan({
+  query: 'Calculate UDZ depreciation for a R50m new erection',
+  center: [18.4241, -33.9249],
+});
+assert(taxPlanE2E.intent === 'tax_udz_inquiry', 'E2E plan keeps intent tax_udz_inquiry');
+assert((taxPlanE2E.steps[0].input as { capexZar: number }).capexZar === 50000000, `E2E plan step-1 input carries capex 50,000,000 (got ${(taxPlanE2E.steps[0].input as { capexZar: number }).capexZar})`);
+assert((taxPlanE2E.steps[0].input as { projectType: string }).projectType === 'new_erection', `E2E plan step-1 input carries new_erection (got ${(taxPlanE2E.steps[0].input as { projectType: string }).projectType})`);
diff --git a/src/agent-core/planner/deterministicPlanner.ts b/src/agent-core/planner/deterministicPlanner.ts
index cf440de..4e55ac9 100644
--- a/src/agent-core/planner/deterministicPlanner.ts
+++ b/src/agent-core/planner/deterministicPlanner.ts
@@ -5,8 +5,8 @@
  *   Deterministic, rule-based intent planner for the CapeWise agent. It maps
  *   a natural-language query (English only) plus structured hints (center,
  *   radiusMeters, erfNo) to an AgentPlan of tool steps. V0 is intentionally
- *   small: three intents (parcels_in_buffer, zoning_at_point,
- *   valuation_lookup) and an explicit fallback (unknown).
+ *   small: four intents (parcels_in_buffer, zoning_at_point,
+ *   valuation_lookup, tax_udz_inquiry) and an explicit fallback (unknown).
  *
  * RESPONSIBILITIES:
  *   - Normalize the query and classify intent by keyword rules.
@@ -16,6 +16,8 @@
  *       parcels_in_buffer -> [spatial_buffer, cct_parcels(buffer), spatial_intersection, evidence_compile]
  *       zoning_at_point   -> [cct_zoning, evidence_compile]
  *       valuation_lookup  -> [cct_valuations, evidence_compile]
+ *       tax_udz_inquiry   -> [tax_udz_simulator, evidence_compile]
+ *     (tax step input comes from extractTaxInputs with validated defaults).
  *   - Return a drop-through plan for 'unknown' with a single text evidence_carry
  *     step so the loop can still answer with a general-knowledge badge (D14).
  *
@@ -28,9 +30,11 @@
  *   - plan(query, hints): (RunRequest) => AgentPlan
  *   - classifyIntent(query): AgentIntent
  *   - extractRadiusMeters(query): number | undefined
+ *   - extractTaxInputs(query): { capexZar, projectType }
  *
  * DEPENDENCIES:
  *   - ../types (AgentPlan, AgentIntent, AgentPlanStep, RunRequest, LngLat)
+ *   - ../../types/tax (UdzProjectType, type-only)
  *
  * DATA FLOW:
  *   Input:
@@ -42,6 +46,9 @@
  *   - 2026-09-06: V0 rules cover the POC 6 demo query only; keyword lists are
  *     conservative so the fallback path remains reachable.
  *   - 2026-09-14: Added tax_udz_inquiry intent mapping to tax_udz_simulator tool.
+ *   - 2026-09-14 (UDZ Task 3): extractTaxInputs parses capex/projectType from
+ *     the NL query (validated defaults R10m/refurbishment); plan() tax branch
+ *     consumes it instead of hardcoded inputs.
  *
  * AI AGENT NOTES:
  *   - Do not invent intents or tools here that the registry does not expose;
@@ -56,6 +63,7 @@ import type {
   AgentPlanStep,
   RunRequest,
 } from '../types';
+import type { UdzProjectType } from '../../types/tax';
 
 const INTENT_KEYWORDS: Record<Exclude<AgentIntent, 'unknown'>, string[]> = {
   parcels_in_buffer: [
@@ -109,6 +117,93 @@ export function extractRadiusMeters(query: string): number | undefined {
   return Number.isFinite(value) && value > 0 ? value : undefined;
 }
 
+export const DEFAULT_TAX_CAPEX_ZAR = 10_000_000;
+export const MAX_TAX_CAPEX_ZAR = 10_000_000_000;
+
+// Simple bounded amount pattern (no nested quantifiers): optional `R`
+// prefix, digits with optional commas/decimals and optional sign (so
+// `R-5m` is seen and rejected, not silently re-read as `5m`), optional
+// k/m/b or thousand/million/billion multiplier, word boundary so
+// `13quad` never parses as an amount.
+const TAX_AMOUNT_PATTERN =
+  /(?:R\s?)?(-?\d[\d,]*\.?\d*)\s*(billion|million|thousand|[kmb])?\b/gi;
+
+const TAX_AMOUNT_MULTIPLIERS: Record<string, number> = {
+  k: 1_000,
+  thousand: 1_000,
+  m: 1_000_000,
+  million: 1_000_000,
+  b: 1_000_000_000,
+  billion: 1_000_000_000,
+};
+
+const TAX_REFURB_KEYWORDS = [
+  'refurbish',
+  'renovat',
+  'convert',
+  'upgrade',
+  'fit-out',
+  'fit out',
+];
+
+const TAX_NEW_BUILD_KEYWORDS = [
+  'new build',
+  'new erection',
+  'erect',
+  'construct',
+  'develop',
+];
+
+const TAX_LOW_COST_KEYWORDS = [
+  'low-cost',
+  'low cost',
+  'affordable',
+  'rdp',
+  'low-income',
+  'low income',
+];
+
+function extractTaxCapexZar(query: string): number {
+  for (const match of query.matchAll(TAX_AMOUNT_PATTERN)) {
+    const raw = match[1].replace(/,/g, '');
+    if (raw === '' || raw === '.' || raw === '-' || raw === '-.') continue;
+    const amount = Number(raw);
+    if (!Number.isFinite(amount)) continue;
+    const suffix = (match[2] ?? '').toLowerCase();
+    const multiplier = suffix === '' ? 1 : TAX_AMOUNT_MULTIPLIERS[suffix];
+    if (multiplier === undefined || !Number.isFinite(multiplier)) continue;
+    const value = Math.round(amount * multiplier);
+    if (Number.isFinite(value) && value > 0 && value <= MAX_TAX_CAPEX_ZAR) {
+      return value;
+    }
+  }
+  return DEFAULT_TAX_CAPEX_ZAR;
+}
+
+function extractTaxProjectType(query: string): UdzProjectType {
+  const norm = query.toLowerCase();
+  if (TAX_LOW_COST_KEYWORDS.some((k) => norm.includes(k))) {
+    return 'low_cost_residential';
+  }
+  if (TAX_REFURB_KEYWORDS.some((k) => norm.includes(k))) {
+    return 'refurbishment';
+  }
+  if (TAX_NEW_BUILD_KEYWORDS.some((k) => norm.includes(k))) {
+    return 'new_erection';
+  }
+  return 'refurbishment';
+}
+
+export function extractTaxInputs(query: string): {
+  capexZar: number;
+  projectType: UdzProjectType;
+} {
+  return {
+    capexZar: extractTaxCapexZar(query),
+    projectType: extractTaxProjectType(query),
+  };
+}
+
 export function plan(request: RunRequest): AgentPlan {
   const query = request.query.trim();
   const intent = classifyIntent(query);
@@ -161,12 +256,13 @@ export function plan(request: RunRequest): AgentPlan {
       rationale: 'Fetch parcel valuation attributes near the queried point.',
     });
   } else if (intent === 'tax_udz_inquiry') {
+    const { capexZar, projectType } = extractTaxInputs(query);
     steps.push({
       stepId: '1',
       toolName: 'tax_udz_simulator',
       input: {
-        capexZar: 10000000,
-        projectType: 'refurbishment',
+        capexZar,
+        projectType,
         coord: center,
       },
       rationale: 'Simulate SARS Section 13quad tax depreciation and assess CoCT UDZ spatial eligibility.',
