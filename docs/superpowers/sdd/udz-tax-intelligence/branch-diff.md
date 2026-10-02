diff --git a/scripts/test-udz-tax.ts b/scripts/test-udz-tax.ts
new file mode 100644
index 0000000..aa4dece
--- /dev/null
+++ b/scripts/test-udz-tax.ts
@@ -0,0 +1,354 @@
+/**
+ * ============================================================
+ * FILE: scripts/test-udz-tax.ts
+ * PURPOSE:
+ *   Comprehensive test suite validating SARS Section 13quad UDZ
+ *   spatial demarcations, tax amortization calculations, NPV math,
+ *   coordinate boundary assertions, compliance requirements, and
+ *   agent-core tool and deterministic planner intent resolution.
+ *
+ * RESPONSIBILITIES:
+ *   - Validate Null-Island [0,0] and coordinate bounding assertions
+ *   - Test point-in-polygon resolution for CoCT UDZ nodes (CBD, Woodstock, Retreat)
+ *   - Verify SARS Section 13quad multi-year amortization schedules and NPV
+ *   - Verify statutory compliance requirement checklists
+ *   - Test agent-core tool execution and deterministic planner intent classification
+ *
+ * ARCHITECTURE ROLE:
+ *   Regression test script executed via tsx:
+ *     npx tsx scripts/test-udz-tax.ts
+ *
+ * KEY ELEMENTS:
+ *   - 8 test suites covering spatial, financial, statutory, GIS, provenance,
+ *     agent contracts, and planner NL extraction
+ *
+ * DEPENDENCIES:
+ *   - ../src/services/tax/UdzTaxService
+ *   - ../src/agent-core/tools/taxUdzSimulator
+ *   - ../src/agent-core/planner/deterministicPlanner
+ *
+ * DATA FLOW:
+ *   Input: Test coordinates, capital expenditure amounts, project types, NL queries
+ *   Output: Console assertions and exit code (0 on pass, 1 on failure)
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Created and expanded for Antigravity Boost Product Evolution.
+ *   - 2026-09-14 (UDZ Task 2): Appended section 7 — every zone carries
+ *     boundaryQuality 'indicative-approximate' + non-empty provenanceNote;
+ *     checkEligibility propagates both fields on inside + outside paths.
+ *   - 2026-09-14 (UDZ Task 3): Appended section 8 — extractTaxInputs capex /
+ *     project-type extraction cases + plan() end-to-end tax input wiring.
+ *
+ * AI AGENT NOTES:
+ *   - EPSG:4326 [longitude, latitude] coordinate convention enforced.
+ * ============================================================
+ */
+
+import { UdzTaxService } from '../src/services/tax/UdzTaxService';
+import { createTaxUdzSimulatorTool } from '../src/agent-core/tools/taxUdzSimulator';
+import { classifyIntent, extractTaxInputs, plan } from '../src/agent-core/planner/deterministicPlanner';
+
+let passed = 0;
+let failed = 0;
+
+function assert(condition: boolean, message: string) {
+  if (condition) {
+    console.log(`  ✓ [PASS] ${message}`);
+    passed++;
+  } else {
+    console.error(`  ✗ [FAIL] ${message}`);
+    failed++;
+  }
+}
+
+console.log('====================================================');
+console.log('🧪 RUNNING SARS SECTION 13QUAD UDZ TAX TEST SUITE');
+console.log('====================================================\n');
+
+// 1. Coordinate Invariants & Null-Island [0,0] Guards
+console.log('--- 1. Spatial Invariants & Coordinate Guardrails ---');
+try {
+  UdzTaxService.checkEligibility([0, 0]);
+  assert(false, 'Expected Null-Island [0,0] to be rejected');
+} catch (err: any) {
+  assert(err.message.includes('Null-Island'), 'Strictly rejects Null-Island [0,0] coordinates');
+}
+
+try {
+  UdzTaxService.checkEligibility([200, -33.92]);
+  assert(false, 'Expected out-of-bounds longitude to be rejected');
+} catch (err: any) {
+  assert(err.message.includes('out of EPSG:4326 bounds'), 'Rejects out-of-bounds longitude');
+}
+
+// 2. CoCT UDZ Point-in-Polygon Tests
+console.log('\n--- 2. CoCT UDZ Spatial Demarcation & Eligibility ---');
+// Cape Town CBD (Adderley St / Strand St area)
+const cbdResult = UdzTaxService.checkEligibility([18.4241, -33.9249]);
+assert(cbdResult.isEligible === true, 'Cape Town CBD [18.4241, -33.9249] is inside UDZ');
+assert(cbdResult.zoneName === 'Cape Town Inner City & Foreshore UDZ', 'CBD matches Inner City & Foreshore zone');
+assert(cbdResult.distanceMeters === 0, 'CBD distance to boundary is 0 meters');
+
+// Woodstock / Albert Road corridor
+const woodstockResult = UdzTaxService.checkEligibility([18.4500, -33.9300]);
+assert(woodstockResult.isEligible === true, 'Woodstock [18.4500, -33.9300] is inside UDZ');
+assert(woodstockResult.zoneName === 'Woodstock & Salt River Corridor UDZ', 'Woodstock matches Woodstock & Salt River zone');
+
+// Retreat / Cafda Village (5 Retreat Road) - Must be outside
+const retreatResult = UdzTaxService.checkEligibility([18.4720, -34.0580]);
+assert(retreatResult.isEligible === false, '5 Retreat Road [18.4720, -34.0580] is outside UDZ');
+assert(retreatResult.distanceMeters > 10000, `Retreat distance to nearest UDZ is >10km (got ${retreatResult.distanceMeters}m)`);
+assert(retreatResult.nearestZoneName.length > 0, 'Identifies nearest UDZ zone for outside properties');
+
+// 3. SARS Section 13quad Amortization Calculations
+console.log('\n--- 3. SARS Section 13quad Amortization Calculations ---');
+
+// Case A: Building Refurbishment (R10,000,000 Capex, Corporate 27%, 10% discount)
+const refurbCalc = UdzTaxService.calculateAmortization({
+  capexZar: 10000000,
+  projectType: 'refurbishment',
+  marginalTaxRatePercent: 27,
+  discountRatePercent: 10
+});
+
+assert(refurbCalc.projectType === 'refurbishment', 'Refurbishment project type preserved');
+assert(refurbCalc.annualSchedule.length === 5, 'Refurbishment schedule has exactly 5 annual tranches');
+assert(refurbCalc.totalWriteOffZar === 10000000, 'Total write-off equals 100% of Capex (R10,000,000)');
+assert(refurbCalc.totalTaxSavingsZar === 2700000, 'Total tax cash savings is R2,700,000 (27% of R10m)');
+assert(refurbCalc.annualSchedule[0].ratePercent === 20, 'Year 1 write-off rate is 20%');
+assert(refurbCalc.annualSchedule[0].writeOffZar === 2000000, 'Year 1 write-off is R2,000,000');
+assert(refurbCalc.annualSchedule[0].taxSavingsZar === 540000, 'Year 1 tax savings is R540,000 (27% of R2m)');
+assert(refurbCalc.annualSchedule[4].cumulativeWriteOffZar === 10000000, 'Year 5 cumulative write-off is R10,000,000');
+assert(refurbCalc.npvTaxSavingsZar > 0 && refurbCalc.npvTaxSavingsZar < refurbCalc.totalTaxSavingsZar, `NPV of tax savings discounted properly (got R${refurbCalc.npvTaxSavingsZar.toLocaleString()})`);
+
+// Case B: New Building Erection (R50,000,000 Capex, Corporate 27%)
+const newErectionCalc = UdzTaxService.calculateAmortization({
+  capexZar: 50000000,
+  projectType: 'new_erection',
+  marginalTaxRatePercent: 27,
+  discountRatePercent: 10
+});
+
+assert(newErectionCalc.annualSchedule.length === 17, 'New erection schedule has exactly 17 annual tranches');
+assert(newErectionCalc.annualSchedule[0].ratePercent === 20, 'Year 1 write-off rate is 20% (R10,000,000)');
+assert(newErectionCalc.annualSchedule[1].ratePercent === 5, 'Year 2 write-off rate is 5% (R2,500,000)');
+assert(newErectionCalc.annualSchedule[16].ratePercent === 5, 'Year 17 write-off rate is 5%');
+assert(newErectionCalc.totalWriteOffZar === 50000000, 'Total write-off equals 100% of Capex (R50,000,000)');
+assert(newErectionCalc.totalTaxSavingsZar === 13500000, 'Total tax savings equals R13,500,000 (27% of R50m)');
+
+// Case C: Low-Cost Residential Units (R20,000,000 Capex, 45% Individual Trust)
+const lowCostCalc = UdzTaxService.calculateAmortization({
+  capexZar: 20000000,
+  projectType: 'low_cost_residential',
+  marginalTaxRatePercent: 45,
+  discountRatePercent: 10
+});
+
+assert(lowCostCalc.annualSchedule.length === 16, 'Low-cost residential schedule has exactly 16 annual tranches');
+assert(lowCostCalc.annualSchedule[0].ratePercent === 25, 'Year 1 write-off rate is 25% (R5,000,000)');
+assert(lowCostCalc.annualSchedule[1].ratePercent === 5, 'Year 2 write-off rate is 5% (R1,000,000)');
+assert(lowCostCalc.totalWriteOffZar === 20000000, 'Total write-off equals R20,000,000');
+assert(lowCostCalc.totalTaxSavingsZar === 9000000, 'Total tax savings equals R9,000,000 (45% of R20m)');
+
+// Case D: Developer Purchase New Erection (§13quad(3)(a) - 55% deemed capex)
+const devNewCalc = UdzTaxService.calculateAmortization({
+  capexZar: 100000000, // R100m purchase price
+  projectType: 'new_erection',
+  acquisitionMode: 'developer_new',
+  marginalTaxRatePercent: 27,
+  discountRatePercent: 10
+});
+assert(devNewCalc.acquisitionMode === 'developer_new', 'Developer new acquisition mode preserved');
+assert(devNewCalc.deemedQualifyingPercent === 55, 'Deemed qualifying ratio is 55%');
+assert(devNewCalc.rawExpenditureZar === 100000000, 'Raw expenditure recorded as R100,000,000');
+assert(devNewCalc.totalQualifyingCapexZar === 55000000, 'Qualifying capex is R55,000,000 (55% of R100m)');
+assert(devNewCalc.totalTaxSavingsZar === 14850000, 'Total tax savings is R14,850,000 (27% of R55m)');
+
+// Case E: Developer Purchase Refurbished Unit (§13quad(3)(b) - 30% deemed capex)
+const devRefurbCalc = UdzTaxService.calculateAmortization({
+  capexZar: 10000000, // R10m purchase price
+  projectType: 'refurbishment',
+  acquisitionMode: 'developer_refurb',
+  marginalTaxRatePercent: 27,
+  discountRatePercent: 10
+});
+assert(devRefurbCalc.acquisitionMode === 'developer_refurb', 'Developer refurb acquisition mode preserved');
+assert(devRefurbCalc.deemedQualifyingPercent === 30, 'Deemed qualifying ratio is 30%');
+assert(devRefurbCalc.totalQualifyingCapexZar === 3000000, 'Qualifying capex is R3,000,000 (30% of R10m)');
+
+// Case F: Robustness & Edge Inputs
+const zeroCalc = UdzTaxService.calculateAmortization({
+  capexZar: 0,
+  projectType: 'refurbishment'
+});
+assert(zeroCalc.totalQualifyingCapexZar === 0, 'Zero capex yields 0 qualifying capex');
+assert(zeroCalc.totalTaxSavingsZar === 0, 'Zero capex yields 0 tax savings');
+
+const negativeCalc = UdzTaxService.calculateAmortization({
+  capexZar: -5000000,
+  projectType: 'refurbishment'
+});
+assert(negativeCalc.totalQualifyingCapexZar === 0, 'Negative capex safely clamped to 0');
+
+const zeroTaxCalc = UdzTaxService.calculateAmortization({
+  capexZar: 10000000,
+  projectType: 'refurbishment',
+  marginalTaxRatePercent: 0
+});
+assert(zeroTaxCalc.marginalTaxRatePercent === 0, 'Zero tax rate preserved without fallback to 27%');
+assert(zeroTaxCalc.totalTaxSavingsZar === 0, 'Zero tax rate yields 0 cash tax savings');
+
+// Spatial Point-to-Polygon Distance Accuracy Check
+const voortrekkerPointResult = UdzTaxService.checkEligibility([18.5500, -33.9000]);
+assert(voortrekkerPointResult.isEligible === false, 'Point north of Voortrekker Road is outside zone');
+assert(
+  voortrekkerPointResult.distanceMeters > 500 && voortrekkerPointResult.distanceMeters < 650,
+  `Accurate geodesic pointToPolygon distance to Voortrekker Road edge (~568m, got ${voortrekkerPointResult.distanceMeters}m)`
+);
+
+// Polygon Parcel Geometry Intersection Check
+const overlappingParcel: GeoJSON.Feature<GeoJSON.Polygon> = {
+  type: 'Feature',
+  properties: { erfNumber: '99999' },
+  geometry: {
+    type: 'Polygon',
+    coordinates: [[
+      [18.4200, -33.9200],
+      [18.4300, -33.9200],
+      [18.4300, -33.9300],
+      [18.4200, -33.9300],
+      [18.4200, -33.9200]
+    ]]
+  }
+};
+const polygonEligibility = UdzTaxService.checkEligibility(overlappingParcel);
+assert(polygonEligibility.isEligible === true, 'Polygon parcel overlapping UDZ evaluates as eligible via booleanIntersects');
+assert(polygonEligibility.distanceMeters === 0, 'Eligible polygon distance is 0');
+
+// 4. Compliance Checklist Verification
+console.log('\n--- 4. Statutory SARS Requirements & Disclaimers ---');
+assert(refurbCalc.sarsRequirements.length >= 4, 'Emits SARS statutory compliance requirements');
+assert(refurbCalc.sarsRequirements.some(r => r.code === 'OCC-CERT'), 'Requires CoCT Certificate of Occupancy');
+assert(refurbCalc.sarsRequirements.some(r => r.code === 'SARS-UDZ'), 'Requires SARS Form UDZ-1/2');
+assert(refurbCalc.sarsRequirements.some(r => r.code === 'LAND-EXCL'), 'Requires Statutory Exclusion of Land Cost (§13quad(1))');
+assert(refurbCalc.disclaimer.includes('Section 13quad'), 'Includes advisory statutory disclaimer');
+
+// 5. GeoJSON Boundary Integrity
+console.log('\n--- 5. GeoJSON Boundaries & GIS Layer ---');
+const geojson = UdzTaxService.getBoundariesGeoJson();
+assert(geojson.type === 'FeatureCollection', 'Exports valid GeoJSON FeatureCollection');
+assert(geojson.features.length === 3, 'Contains all 3 promulgated CoCT UDZ nodes');
+assert(geojson.features[0].geometry.type === 'Polygon', 'Features have Polygon geometry');
+
+// 6. Agent Core Tool & Planner Intent Resolution
+console.log('\n--- 6. Agent Core Tool & Deterministic Planner ---');
+const mockDeps: any = {
+  fetch: async () => new Response('{}'),
+  now: () => new Date(),
+  newId: () => 'test-id',
+};
+const taxTool = createTaxUdzSimulatorTool(mockDeps);
+assert(taxTool.name === 'tax_udz_simulator', 'Tool name is tax_udz_simulator');
+assert(taxTool.tier === 'spatial', 'Tool tier is spatial');
+assert(taxTool.costEstimateCent === 0, 'Tool cost estimate is 0 cents');
+
+// Intent classification
+const intent1 = classifyIntent('What is the SARS Section 13quad tax incentive for Cape Town CBD?');
+assert(intent1 === 'tax_udz_inquiry', 'Classifies Section 13quad query as tax_udz_inquiry');
+
+const intent2 = classifyIntent('Calculate UDZ depreciation for building refurbishment');
+assert(intent2 === 'tax_udz_inquiry', 'Classifies UDZ depreciation query as tax_udz_inquiry');
+
+// Plan generation
+const plannedRun = plan({
+  query: 'Calculate UDZ depreciation for building refurbishment',
+  center: [18.4241, -33.9249],
+});
+assert(plannedRun.intent === 'tax_udz_inquiry', 'Planner sets intent to tax_udz_inquiry');
+assert(plannedRun.steps.length === 2, 'Planner generates 2 steps (tool + evidence_compile)');
+assert(plannedRun.steps[0].toolName === 'tax_udz_simulator', 'First plan step invokes tax_udz_simulator');
+assert(plannedRun.steps[1].toolName === 'evidence_compile', 'Second plan step is evidence_compile');
+
+// Tool execution
+async function runToolAsync() {
+  const result = await taxTool.handler(
+    {
+      capexZar: 15000000,
+      projectType: 'refurbishment',
+      coord: [18.4241, -33.9249],
+    },
+    { traceId: 'test-trace', userId: 'u1', tenantId: 't1', sessionId: 's1', budgetRemainingCent: 100 }
+  );
+  assert(result.evidence.length === 1, 'Tool produces 1 evidence item');
+  assert(result.evidence[0].tier === 0, 'Evidence item is Tier-0 computed');
+  assert(result.evidence[0].toolName === 'tax_udz_simulator', 'Evidence item tags tax_udz_simulator');
+  assert(result.content.length === 2, 'Tool produces JSON and text content');
+}
+
+runToolAsync().then(() => {
+  console.log(`\n====================================================`);
+  console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
+  console.log(`====================================================\n`);
+
+  if (failed > 0) {
+    process.exit(1);
+  }
+}).catch((err) => {
+  console.error('Fatal error in async tool test:', err);
+  process.exit(1);
+});
+
+// 7. UDZ Boundary Provenance & Indicative Labeling (append-only, UDZ Task 2)
+console.log('\n--- 7. UDZ Boundary Provenance & Indicative Labeling ---');
+const allUdzZones = UdzTaxService.getAllBoundaries();
+assert(allUdzZones.length === 3, 'All 3 UDZ zones expose provenance metadata');
+for (const zone of allUdzZones) {
+  assert(zone.boundaryQuality === 'indicative-approximate', `Zone ${zone.id} carries boundaryQuality 'indicative-approximate'`);
+  assert(typeof zone.provenanceNote === 'string' && zone.provenanceNote.length > 0, `Zone ${zone.id} carries a non-empty provenance note`);
+}
+assert(cbdResult.boundaryQuality === 'indicative-approximate', 'Eligible checkEligibility result propagates boundaryQuality');
+assert(typeof cbdResult.provenanceNote === 'string' && cbdResult.provenanceNote.length > 0, 'Eligible checkEligibility result propagates provenanceNote');
+assert(retreatResult.boundaryQuality === 'indicative-approximate', 'Outside checkEligibility result propagates boundaryQuality');
+assert(typeof retreatResult.provenanceNote === 'string' && retreatResult.provenanceNote.length > 0, 'Outside checkEligibility result propagates provenanceNote');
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
diff --git a/server.ts b/server.ts
index e3191df..d3b248a 100644
--- a/server.ts
+++ b/server.ts
@@ -114,6 +114,11 @@ if (typeof __filename !== 'undefined' && String(__filename).endsWith('.cjs')) {
  *     and GET /api/places/details/:placeId with auth/tenant context, radius allowlist
  *     {800, 1500, 3000}, budget limiter (<=9 requests), tenant-scoped 30-day cache,
  *     and header/env fixture mode. Purged legacy mock fallback in /api/maps/placesNearby.
+  *   - 2026-09-14 (UDZ Tax Evolution): Mounted /api/layers/udz returning indicative
+  *     CoCT Urban Development Zone GeoJSON, fallback in vector layer resolution for
+  *     cct-udz-boundary, and added geminiLimiter rate limiting on /api/gemini.
+  *   - 2026-09-14 (UDZ Task 2): Relabeled UDZ boundary copy as indicative-approximate
+  *     with provenance (no authoritative/verified polygon claims); fixed trailing whitespace.
  *
  * AI AGENT NOTES:
  *   - Never expose GEMINI_API_KEY to client viewports
@@ -185,12 +190,23 @@ import {
   CAPE_TOWN_RECORDED_PLACES,
 } from './src/services/neighborhood/fixtures.ts';
 import type { PlaceRecord, NeighborhoodErrorResponse } from './src/types/neighborhood.ts';
+import { COCT_UDZ_GEOJSON } from './src/data/coctUdzBoundaries.ts';
 
 const impersonateLimiter = rateLimit({
   windowMs: 15 * 60 * 1000, // 15 minutes
   max: 200, // limit each IP to 200 requests per windowMs
   message: { error: "Too many impersonation requests, please try again later." },
-  validate: { 
+  validate: {
+    trustProxy: false,
+    forwardedHeader: false
+  }
+});
+
+const geminiLimiter = rateLimit({
+  windowMs: 15 * 60 * 1000, // 15 minutes
+  max: 60, // limit each IP to 60 requests per windowMs to protect quota (TD-1)
+  message: { error: "Too many Gemini AI requests, please try again later.", isQuotaExceeded: true },
+  validate: {
     trustProxy: false,
     forwardedHeader: false
   }
@@ -989,9 +1005,20 @@ async function startServer() {
     }
   });
 
-  app.post('/api/gemini', async (req, res) => {
+  app.post('/api/gemini', geminiLimiter, async (req, res) => {
     const { action, payload } = req.body;
     const apiKey = process.env.GEMINI_API_KEY;
+
+    // Quota-burn & Prompt injection guardrails (TD-1)
+    if (action === 'parseQuery') {
+      if (!payload?.query || typeof payload.query !== 'string' || payload.query.length > 2000) {
+        return res.status(400).json({ error: 'Query required as string <= 2000 chars.' });
+      }
+    } else if (action === 'chat') {
+      if (!payload?.message || typeof payload.message !== 'string' || payload.message.length > 4000) {
+        return res.status(400).json({ error: 'Message required as string <= 4000 chars.' });
+      }
+    }
     
     if (!apiKey) {
       if (action === 'areaSummary') {
@@ -3981,6 +4008,11 @@ Your answers MUST adhere to the following rules:
           geojson = getProvincialCadastreGeoJson();
         }
 
+        // Fallback for CoCT Urban Development Zone (UDZ) boundaries
+        if (!geojson && (layerId === 'cct-udz-boundary' || layerId === 'udz')) {
+          geojson = COCT_UDZ_GEOJSON;
+        }
+
         if (!geojson) {
           // Return 204 No Content for unpopulated layers so MapLibre does not record 404 network errors
           return res.status(204).end();
@@ -4003,6 +4035,12 @@ Your answers MUST adhere to the following rules:
     }
   });
 
+  // Indicative CoCT UDZ GeoJSON layer endpoint (approximate polygons — verify against gazetted demarcation)
+  app.get('/api/layers/udz', (_req, res) => {
+    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
+    return res.json(COCT_UDZ_GEOJSON);
+  });
+
   app.post('/api/gisAgent', mapsLimiter, async (req, res) => {
     const db = getDb();
     if (!db) return res.status(500).json({ error: 'Firebase not initialized' });
diff --git a/src/agent-core/planner/deterministicPlanner.ts b/src/agent-core/planner/deterministicPlanner.ts
index 607e5bb..4e55ac9 100644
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
@@ -41,6 +45,10 @@
  * CHANGE NOTES:
  *   - 2026-09-06: V0 rules cover the POC 6 demo query only; keyword lists are
  *     conservative so the fallback path remains reachable.
+ *   - 2026-09-14: Added tax_udz_inquiry intent mapping to tax_udz_simulator tool.
+ *   - 2026-09-14 (UDZ Task 3): extractTaxInputs parses capex/projectType from
+ *     the NL query (validated defaults R10m/refurbishment); plan() tax branch
+ *     consumes it instead of hardcoded inputs.
  *
  * AI AGENT NOTES:
  *   - Do not invent intents or tools here that the registry does not expose;
@@ -55,6 +63,7 @@ import type {
   AgentPlanStep,
   RunRequest,
 } from '../types';
+import type { UdzProjectType } from '../../types/tax';
 
 const INTENT_KEYWORDS: Record<Exclude<AgentIntent, 'unknown'>, string[]> = {
   parcels_in_buffer: [
@@ -67,11 +76,27 @@ const INTENT_KEYWORDS: Record<Exclude<AgentIntent, 'unknown'>, string[]> = {
   ],
   zoning_at_point: ['zoning', 'zoned', 'land use', 'zone at'],
   valuation_lookup: ['valuation', 'value of', 'market value', 'rates'],
+  tax_udz_inquiry: [
+    'tax',
+    'udz',
+    'section 13quad',
+    '13quad',
+    'depreciation',
+    'amortization',
+    'tax incentive',
+    'write-off',
+    'urban development zone',
+  ],
 };
 
 export function classifyIntent(query: string): AgentIntent {
   const norm = query.toLowerCase();
-  const scores: Record<string, number> = { parcels_in_buffer: 0, zoning_at_point: 0, valuation_lookup: 0 };
+  const scores: Record<string, number> = {
+    parcels_in_buffer: 0,
+    zoning_at_point: 0,
+    valuation_lookup: 0,
+    tax_udz_inquiry: 0,
+  };
   for (const [intent, keywords] of Object.entries(INTENT_KEYWORDS)) {
     for (const keyword of keywords) {
       if (norm.includes(keyword)) {
@@ -92,6 +117,93 @@ export function extractRadiusMeters(query: string): number | undefined {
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
@@ -143,6 +255,18 @@ export function plan(request: RunRequest): AgentPlan {
       input: { lngLat: center, maxFeatures: 10 },
       rationale: 'Fetch parcel valuation attributes near the queried point.',
     });
+  } else if (intent === 'tax_udz_inquiry') {
+    const { capexZar, projectType } = extractTaxInputs(query);
+    steps.push({
+      stepId: '1',
+      toolName: 'tax_udz_simulator',
+      input: {
+        capexZar,
+        projectType,
+        coord: center,
+      },
+      rationale: 'Simulate SARS Section 13quad tax depreciation and assess CoCT UDZ spatial eligibility.',
+    });
   } else {
     return fallback(query, intent, undefined);
   }
diff --git a/src/agent-core/tools/registry.ts b/src/agent-core/tools/registry.ts
index 65f80f8..bdee404 100644
--- a/src/agent-core/tools/registry.ts
+++ b/src/agent-core/tools/registry.ts
@@ -23,6 +23,7 @@
  *   - createDefaultRegistry
  *   - findTool
  *   - Phase 3 env + AI tools (env_solar, env_airquality, gemini_area_summary)
+ *   - tax_udz_simulator (SARS Section 13quad tax amortization tool)
  *
  * DEPENDENCIES:
  *   - ./spatialBuffer (spatialBufferTool)
@@ -32,6 +33,7 @@
  *   - ./osmQuery (createOsmQueryTool)
  *   - ./osmGeocoder (createOsmGeocoderTool)
  *   - ./evidenceCompile (evidenceCompileTool)
+ *   - ./taxUdzSimulator (createTaxUdzSimulatorTool)
  *   - ../types (CapeWiseTool, AgentEngineDeps)
  *
  * DATA FLOW:
@@ -47,6 +49,7 @@
  *     osm_geocoder from Nominatim); both are zero-cent Tier-1 egress tools.
  *   - 2026-09-12 (Phase 3): Registered env_solar, env_airquality (Tier-1,
  *     zero-cent), gemini_area_summary (Tier-2, zero-cent, auth-gated).
+ *   - 2026-09-14: Registered tax_udz_simulator (Tier-0, zero-cent, statutory SARS 13quad).
  *
  * AI AGENT NOTES:
  *   - Every tool that opens an egress channel must declare egress hosts in its
@@ -69,6 +72,7 @@ import { envSolarTool } from './envSolar';
 import { envAirQualityTool } from './envAirQuality';
 import { geminiAreaSummaryTool } from './geminiAreaSummary';
 import { createNeighborhoodProfileTool } from './neighborhoodProfile';
+import { createTaxUdzSimulatorTool } from './taxUdzSimulator';
 
 export type {
   CapeWiseTool,
@@ -96,6 +100,7 @@ export function createDefaultRegistry(
     widen(envAirQualityTool),
     widen(geminiAreaSummaryTool),
     widen(createNeighborhoodProfileTool(deps)),
+    widen(createTaxUdzSimulatorTool(deps)),
     widen(evidenceCompileTool),
   ];
 }
diff --git a/src/agent-core/tools/taxUdzSimulator.ts b/src/agent-core/tools/taxUdzSimulator.ts
new file mode 100644
index 0000000..779cbe0
--- /dev/null
+++ b/src/agent-core/tools/taxUdzSimulator.ts
@@ -0,0 +1,179 @@
+/**
+ * ============================================================
+ * FILE: src/agent-core/tools/taxUdzSimulator.ts
+ * PURPOSE:
+ *   Agent-core tool for calculating SARS Section 13quad Urban Development
+ *   Zone (UDZ) tax amortization schedules, accelerated depreciation allowances,
+ *   and spatial parcel eligibility within the City of Cape Town.
+ *
+ * RESPONSIBILITIES:
+ *   - Validate coordinates [lon, lat] and reject Null-Island [0,0]
+ *   - Check property eligibility against CoCT UDZ demarcations
+ *   - Calculate multi-year accelerated depreciation schedules (5, 16, or 17 years)
+ *   - Compute corporate or personal tax savings and Net Present Value (NPV)
+ *   - Emit Tier-0 computed evidence items with authoritative statutory citations
+ *
+ * ARCHITECTURE ROLE:
+ *   Registered in src/agent-core/tools/registry.ts as 'tax_udz_simulator';
+ *   executed by agent planner and intelligence rail for property financial analysis.
+ *
+ * KEY ELEMENTS:
+ *   - TaxUdzSimulatorInput interface
+ *   - createTaxUdzSimulatorTool factory
+ *
+ * DEPENDENCIES:
+ *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, AgentEngineDeps, EvidenceItem)
+ *   - ../../services/tax/UdzTaxService
+ *   - ../../types/tax (UdzProjectType, assertValidWgs84Coord)
+ *
+ * DATA FLOW:
+ *   Input:
+ *     capexZar: number, projectType: UdzProjectType, coord?: [lon, lat],
+ *     marginalTaxRatePercent?: number, discountRatePercent?: number
+ *   Output:
+ *     ToolResult with amortization schedules, tax savings, eligibility, and EvidenceItem[]
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Created for Antigravity Boost Product Evolution.
+ *   - 2026-09-14 (Review Hardening): Added acquisitionMode support for Section 13quad(3)
+ *     developer deemed cost ratios (55% new, 30% refurbishment).
+ *
+ * AI AGENT NOTES:
+ *   - Cost is 0 cents (deterministic statutory computation).
+ *   - Output is strictly advisory per SARS guidelines.
+ * ============================================================
+ */
+
+import type {
+  AgentEngineDeps,
+  AgentToolContext,
+  CapeWiseTool,
+  EvidenceItem,
+  ToolResult,
+} from '../types';
+import { UdzTaxService } from '../../services/tax/UdzTaxService';
+import { UdzProjectType, UdzAcquisitionMode, assertValidWgs84Coord } from '../../types/tax';
+
+export interface TaxUdzSimulatorInput {
+  capexZar: number;
+  projectType: UdzProjectType;
+  acquisitionMode?: UdzAcquisitionMode;
+  coord?: [number, number]; // [longitude, latitude]
+  marginalTaxRatePercent?: number;
+  discountRatePercent?: number;
+  parcelId?: string;
+  erfNumber?: string;
+}
+
+export function createTaxUdzSimulatorTool(_deps: AgentEngineDeps): CapeWiseTool {
+  return {
+    name: 'tax_udz_simulator',
+    description: 'Calculate SARS Section 13quad accelerated tax depreciation and evaluate CoCT Urban Development Zone (UDZ) spatial eligibility.',
+    costEstimateCent: 0,
+    tier: 'spatial',
+    requiresAuth: false,
+    egress: [],
+    inputSchema: {
+      type: 'object',
+      properties: {
+        capexZar: {
+          type: 'number',
+          description: 'Qualifying capital expenditure in South African Rand (ZAR).'
+        },
+        projectType: {
+          type: 'string',
+          enum: ['refurbishment', 'new_erection', 'low_cost_residential'],
+          description: 'Development project classification under Section 13quad.'
+        },
+        coord: {
+          type: 'array',
+          items: { type: 'number' },
+          description: 'Coordinates as [longitude, latitude] in EPSG:4326.'
+        },
+        marginalTaxRatePercent: {
+          type: 'number',
+          description: 'Investor marginal tax rate percent (default 27% corporate).'
+        },
+        discountRatePercent: {
+          type: 'number',
+          description: 'Discount rate percent for NPV calculation (default 10%).'
+        },
+        parcelId: { type: 'string', description: 'Optional CapeWise parcel identifier.' },
+        erfNumber: { type: 'string', description: 'Optional Erf number.' }
+      },
+      required: ['capexZar', 'projectType']
+    },
+    handler: async (rawInput: unknown, ctx: AgentToolContext): Promise<ToolResult> => {
+      const input = (rawInput ?? {}) as TaxUdzSimulatorInput;
+
+      if (!input.capexZar || typeof input.capexZar !== 'number' || input.capexZar <= 0) {
+        throw new Error('capexZar must be a positive numeric amount.');
+      }
+
+      if (!['refurbishment', 'new_erection', 'low_cost_residential'].includes(input.projectType)) {
+        throw new Error("projectType must be 'refurbishment', 'new_erection', or 'low_cost_residential'.");
+      }
+
+      let eligibility = null;
+      if (input.coord) {
+        assertValidWgs84Coord(input.coord);
+        eligibility = UdzTaxService.checkEligibility(input.coord);
+      }
+
+      const amortization = UdzTaxService.calculateAmortization({
+        capexZar: input.capexZar,
+        projectType: input.projectType,
+        acquisitionMode: input.acquisitionMode,
+        marginalTaxRatePercent: input.marginalTaxRatePercent,
+        discountRatePercent: input.discountRatePercent
+      });
+
+      const evidence: EvidenceItem[] = [
+        {
+          id: `ev-tax-udz-${ctx.traceId ?? 'run'}-${input.projectType}`,
+          tier: 0,
+          source: 'computed-tax-udz',
+          sourceUrl: 'https://www.sars.gov.za/types-of-tax/corporate-income-tax/urban-development-zones-udz/',
+          toolName: 'tax_udz_simulator',
+          capturedAt: new Date().toISOString(),
+          geometryType: 'polygon',
+          confidence: 'high',
+          assertions: [
+            `Total Capex: R ${amortization.totalQualifyingCapexZar.toLocaleString()}`,
+            `Total Tax Cash Savings: R ${amortization.totalTaxSavingsZar.toLocaleString()} (${amortization.marginalTaxRatePercent}% tax rate)`,
+            `Net Present Value of Tax Shelter: R ${amortization.npvTaxSavingsZar.toLocaleString()} (${amortization.discountRatePercent}% discount rate)`,
+            eligibility
+              ? (eligibility.isEligible
+                  ? `Property is WITHIN ${eligibility.zoneName}`
+                  : `Property is OUTSIDE UDZ (${eligibility.distanceMeters}m to nearest zone ${eligibility.nearestZoneName})`)
+              : 'Spatial coordinates not provided'
+          ]
+        }
+      ];
+
+      const textSummary = `SARS Section 13quad UDZ Tax Simulation:
+• Project: ${amortization.projectType.toUpperCase()}
+• Capex: R ${amortization.totalQualifyingCapexZar.toLocaleString()}
+• Tax Savings: R ${amortization.totalTaxSavingsZar.toLocaleString()} over ${amortization.annualSchedule.length} years
+• NPV of Tax Shelter: R ${amortization.npvTaxSavingsZar.toLocaleString()}
+${eligibility ? `• Spatial Eligibility: ${eligibility.isEligible ? `ELIGIBLE (${eligibility.zoneName})` : `OUTSIDE UDZ (${eligibility.distanceMeters}m to ${eligibility.nearestZoneName})`}` : ''}`;
+
+      return {
+        content: [
+          {
+            type: 'json',
+            data: {
+              amortization,
+              eligibility
+            }
+          },
+          {
+            type: 'text',
+            text: textSummary
+          }
+        ],
+        evidence
+      };
+    }
+  };
+}
diff --git a/src/agent-core/types.ts b/src/agent-core/types.ts
index eb657f8..55d33c8 100644
--- a/src/agent-core/types.ts
+++ b/src/agent-core/types.ts
@@ -44,6 +44,7 @@
  *   - 2026-09-07: Added AgentStreamEvent contracts for SSE streaming and
  *     real-time lifecycle callbacks (run_start, step_start, step_complete,
  *     evidence_captured, reasoning_token, done, error).
+ *   - 2026-09-14: Added tax_udz_inquiry to AgentIntent for SARS 13quad tax planning.
  *
  * AI AGENT NOTES:
  *   - EPSG:4326 [lng, lat] is the only portable coordinate convention here.
@@ -75,6 +76,7 @@ export type AgentIntent =
   | 'parcels_in_buffer'
   | 'zoning_at_point'
   | 'valuation_lookup'
+  | 'tax_udz_inquiry'
   | 'unknown';
 
 export type AgentBadge =
diff --git a/src/components/map/ActiveVectorLayer.tsx b/src/components/map/ActiveVectorLayer.tsx
index 742e627..f67d4e8 100644
--- a/src/components/map/ActiveVectorLayer.tsx
+++ b/src/components/map/ActiveVectorLayer.tsx
@@ -52,6 +52,8 @@
  *     overlays (loading, zoom-gating) to MapCanvasStatusOverlay to prevent overlapping pills.
  *     Fixed useVectorTiles branch evaluation and source-layer mapping ('properties' for cadastre).
  *   - 2026-09-08: Passed layerId to validate so schema rules scope appropriately to layer type.
+ *   - 2026-09-14: Added thematic color mapping for CoCT Urban Development Zones (cct-udz-boundary)
+ *     matching authoritative corridor demarcations in mapLayerRegistry.
  *
  * AI AGENT NOTES:
  *   - To add a new renderable layer, extend the registry and/or
@@ -128,19 +130,34 @@ export const ActiveVectorLayer: React.FC<{
   }, [data]);
 
   const thematicFill = useMemo(() => {
+    if (layerId === 'cct-udz-boundary' || layerId === 'udz') {
+      return [
+        'match',
+        ['get', 'id'],
+        'udz-cct-inner-city', '#7c3aed',
+        'udz-cct-woodstock-saltriver', '#9333ea',
+        'udz-cct-voortrekker-bellville', '#a855f7',
+        config?.color || '#8b5cf6'
+      ] as any;
+    }
     if (THEMATIC_LAYER_IDS.has(layerId)) return buildZoningFillExpression(config?.color || '#3b82f6') as any;
     if (LAND_USE_TIER_IDS.has(layerId)) return config?.color || '#3b82f6';
     return null;
   }, [layerId, config?.color]);
   const isCadastre = layerId === 'erf_boundaries' || layerId.includes('cadastre');
-  const isThematic = THEMATIC_LAYER_IDS.has(layerId);
+  const isThematic = THEMATIC_LAYER_IDS.has(layerId) || layerId === 'cct-udz-boundary' || layerId === 'udz';
   const effectiveFillOpacity = useMemo(() => {
     if (isCadastre) return ZONING_OPACITY.cadastreFill * opacity;
     if (isThematic) return Math.min(ZONING_OPACITY.fill, ZONING_OPACITY.fillMaxWithSlider) * opacity;
     const base = (config as any)?.fillOpacity ?? 0.35;
     return Math.min(base, ZONING_OPACITY.fillMaxWithSlider) * opacity;
   }, [isCadastre, isThematic, config, opacity]);
-  const thematicOutline = useMemo(() => buildZoningOutlineExpression(!!themeConfig?.highContrast), [themeConfig?.highContrast]);
+  const thematicOutline = useMemo(() => {
+    if (layerId === 'cct-udz-boundary' || layerId === 'udz') {
+      return '#7c3aed';
+    }
+    return buildZoningOutlineExpression(!!themeConfig?.highContrast);
+  }, [layerId, themeConfig?.highContrast]);
   const processedData = useMemo(() => ({
     ...data,
     features: validFeatures
diff --git a/src/components/map/RightDetailDrawer.tsx b/src/components/map/RightDetailDrawer.tsx
index 2184637..32dc915 100644
--- a/src/components/map/RightDetailDrawer.tsx
+++ b/src/components/map/RightDetailDrawer.tsx
@@ -65,6 +65,9 @@
  *     creates/updates/deletes annotations; creates CRM acquisition deals.
  *
  * CHANGE NOTES:
+ *   - 2026-09-14 (UDZ Tax Evolution): Added dedicated 'tax' tab and UdzTaxSimulatorStudio
+ *     integration modeling SARS Section 13quad accelerated tax depreciation, cash savings, NPV,
+ *     and spatial eligibility with overview eligibility banner.
  *   - 2026-09-13 (Panel Layout Refactor): Adapted root container to fluid w-full h-full
  *     overflow-hidden for seamless embedding inside react-resizable-panels WorkspacePanelLayout;
  *     added overscroll-contain to inner scroll container to isolate scroll chaining.
@@ -172,6 +175,8 @@ import { ParcelOverlaysList } from '@/components/property/ParcelOverlaysList';
 import { ParcelNextActionPanel } from '@/components/property/ParcelNextActionPanel';
 import { ParcelNotesPanel } from '@/components/property/ParcelNotesPanel';
 import { Parcel3DMassingCard } from './Parcel3DMassingCard';
+import { UdzTaxSimulatorStudio } from '@/components/tax/UdzTaxSimulatorStudio';
+import { UdzTaxService } from '@/services/tax/UdzTaxService';
 
 const EMPTY_ARRAY = Object.freeze([]) as unknown as any[];
 
@@ -179,6 +184,7 @@ export type RightDetailDrawerTab =
   | 'overview'
   | 'massing3d'
   | 'planning'
+  | 'tax'
   | 'assembly'
   | 'market'
   | 'provenance'
@@ -437,6 +443,20 @@ export const RightDetailDrawer: React.FC<RightDetailDrawerProps> = ({
     return SpatialComputationService.coctFY2025(valZar, zoning);
   }, [feature]);
 
+  // Statutory SARS Section 13quad UDZ Eligibility
+  const udzEligibility = useMemo(() => {
+    if (!feature) return null;
+    const featAny = feature as Record<string, any>;
+    const lng = feature.center?.lng ?? featAny.centroidLng ?? (Array.isArray(featAny.lngLat) ? featAny.lngLat[0] : null);
+    const lat = feature.center?.lat ?? featAny.centroidLat ?? (Array.isArray(featAny.lngLat) ? featAny.lngLat[1] : null);
+    if (lng === null || lat === null || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
+    try {
+      return UdzTaxService.checkEligibility([lng, lat]);
+    } catch {
+      return null;
+    }
+  }, [feature]);
+
   // Cape Flats low-lying stormwater detention basin check (Cafda, Retreat, Lotus River, etc.)
   const isLowLyingCatchment = useMemo(() => {
     if (!feature) return false;
@@ -530,6 +550,7 @@ export const RightDetailDrawer: React.FC<RightDetailDrawerProps> = ({
     { id: 'overview' as const, label: 'Overview' },
     { id: 'massing3d' as const, label: '3D Massing' },
     { id: 'planning' as const, label: 'Planning' },
+    { id: 'tax' as const, label: 'Tax & UDZ' },
     ...(assembledParcels.length > 0 ? [{ id: 'assembly' as const, label: `Assembly (${assembledParcels.length})` }] : []),
     { id: 'market' as const, label: 'Market & Valuation' },
     { id: 'comparables' as const, label: 'Comparables' },
@@ -986,6 +1007,35 @@ export const RightDetailDrawer: React.FC<RightDetailDrawerProps> = ({
                             <span>Ask CapeWise AI about ERF {feature.erfNumber || feature.id}</span>
                           </Button>
                         </div>
+                        {udzEligibility && (
+                          <div className={cn(
+                            "mt-2.5 p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2",
+                            udzEligibility.isEligible
+                              ? "bg-purple-500/10 border-purple-500/30 text-purple-900 dark:text-purple-200"
+                              : "bg-surface-100 dark:bg-surface-800/60 border-surface-200 dark:border-surface-700 text-surface-600 dark:text-surface-300"
+                          )}>
+                            <div className="flex items-center gap-2 min-w-0">
+                              <Sparkles className={cn("h-4 w-4 shrink-0", udzEligibility.isEligible ? "text-purple-600 dark:text-purple-400" : "text-surface-400")} />
+                              <div className="truncate">
+                                <span className="font-semibold block truncate">
+                                  {udzEligibility.isEligible ? `UDZ Qualified: ${udzEligibility.zoneName}` : 'Outside Promulgated UDZ'}
+                                </span>
+                                <span className="text-[10px] text-surface-500 dark:text-surface-400 block truncate">
+                                  {udzEligibility.isEligible
+                                    ? 'Qualifies for accelerated tax depreciation (SARS Section 13quad)'
+                                    : `${udzEligibility.distanceMeters > 1000 ? `${(udzEligibility.distanceMeters / 1000).toFixed(1)} km` : `${udzEligibility.distanceMeters}m`} to nearest zone (${udzEligibility.nearestZoneName})`}
+                                </span>
+                              </div>
+                            </div>
+                            <button
+                              type="button"
+                              onClick={() => setActiveTab('tax')}
+                              className="text-[11px] font-semibold text-primary-600 dark:text-primary-400 hover:underline shrink-0 px-2 py-1 rounded hover:bg-surface-200/50 dark:hover:bg-surface-700/50 cursor-pointer"
+                            >
+                              Open Tax Studio →
+                            </button>
+                          </div>
+                        )}
                       </div>
                       <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                         <div className="rounded-lg border border-surface-200 bg-surface-50 p-3 dark:border-surface-700 dark:bg-surface-800/40">
@@ -1496,6 +1546,22 @@ export const RightDetailDrawer: React.FC<RightDetailDrawerProps> = ({
               <ParcelPlanningTab feature={feature} />
             )}
 
+            {activeTab === 'tax' && feature && (
+              <div id="panel-tax" role="tabpanel" aria-label="SARS Section 13quad UDZ Tax Studio" className="space-y-4 animate-in fade-in">
+                <UdzTaxSimulatorStudio
+                  feature={feature}
+                  coord={
+                    feature.center
+                      ? [feature.center.lng, feature.center.lat]
+                      : (feature as any).centroidLng && (feature as any).centroidLat
+                      ? [(feature as any).centroidLng, (feature as any).centroidLat]
+                      : undefined
+                  }
+                  onNavigateMapZone={() => window.dispatchEvent(new CustomEvent('map:activate-layer', { detail: { layerId: 'cct-udz-boundary' } }))}
+                />
+              </div>
+            )}
+
             {activeTab === 'market' && (
               <div className="space-y-4 animate-in fade-in">
                   {/* Property Price */}
diff --git a/src/components/tax/UdzTaxSimulatorStudio.tsx b/src/components/tax/UdzTaxSimulatorStudio.tsx
new file mode 100644
index 0000000..e0720b1
--- /dev/null
+++ b/src/components/tax/UdzTaxSimulatorStudio.tsx
@@ -0,0 +1,728 @@
+/**
+ * ============================================================
+ * FILE: src/components/tax/UdzTaxSimulatorStudio.tsx
+ * PURPOSE:
+ *   Interactive financial intelligence studio for modeling SARS Section 13quad
+ *   Urban Development Zone (UDZ) accelerated tax depreciation allowances, cash tax
+ *   savings, and net present value (NPV) for property developments in Cape Town.
+ *
+ * RESPONSIBILITIES:
+ *   - Check and display spatial UDZ eligibility for any selected Erf / coordinate
+ *   - Provide interactive project type selectors (Refurbishment, New Erection, Low-Cost Housing)
+ *   - Model direct construction vs Section 13quad(3) developer deemed cost acquisitions (55%/30%)
+ *   - Enable dynamic capital expenditure, marginal tax rate, and discount rate adjustment
+ *   - Render comprehensive annual amortization schedules and tax shelter metrics
+ *   - Present statutory SARS compliance guidelines, land exclusion notice, and documentation checklist
+ *
+ * ARCHITECTURE ROLE:
+ *   Mounted in RightDetailDrawer.tsx, PlanningPage.tsx, and PropertyDetailPage.tsx.
+ *
+ * KEY ELEMENTS:
+ *   - UdzTaxSimulatorStudio (React.FC)
+ *   - Project type radio toggles, capex preset buttons, and financial KPI summary
+ *   - Amortization schedule table with discounted cash flow metrics
+ *   - Statutory compliance checklist and s13quad land exclusion warning
+ *
+ * DEPENDENCIES:
+ *   - @/services/tax/UdzTaxService
+ *   - @/types/tax (UdzProjectType, UdzAmortizationResult, UdzEligibilityResult, UdzAcquisitionMode)
+ *   - @/types/spatial (ErfRecord)
+ *   - lucide-react, @/components/ui/Button
+ *
+ * DATA FLOW:
+ *   Input:
+ *     feature?: ErfRecord (optional selected parcel context), coord?: [number, number]
+ *   Output:
+ *     Rendered interactive financial model, statutory badges, and tax advice summaries
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Created for Antigravity Boost Product Evolution (GAP-09).
+ *   - 2026-09-14 (Review Hardening): Replaced non-standard bg-surface-0 with canonical
+ *     surface-50/surface-100 tokens; replaced hardcoded text-white with text-surface-50;
+ *     added Section 13quad(3) developer deemed cost toggles; added s13quad(1) land cost
+ *     exclusion warning; added parcel valuation sync preset; added accessible ARIA labels.
+ *   - 2026-09-14 (UDZ Task 2): Added "Indicative boundaries — approximate" text badge
+ *     + verify-against-official-cadastre/gazette notice on the eligibility card
+ *     (real text, not color-only); surfaces boundaryQuality/provenanceNote trust cues.
+ *
+ * AI AGENT NOTES:
+ *   - Complies with WCAG 2.2 AA and Tailwind v4 surface-* tokens.
+ *   - Coordinates must be EPSG:4326.
+ * ============================================================
+ */
+
+import React, { useState, useMemo, useEffect } from 'react';
+import { ErfRecord } from '@/types/spatial';
+import { UdzTaxService } from '@/services/tax/UdzTaxService';
+import { UdzProjectType, UdzEligibilityResult, UdzAcquisitionMode } from '@/types/tax';
+import { Button } from '@/components/ui/Button';
+import {
+  Building,
+  ShieldCheck,
+  AlertTriangle,
+  FileText,
+  Percent,
+  CheckCircle2,
+  HelpCircle,
+  Clock,
+  Sparkles,
+  Info
+} from 'lucide-react';
+
+export interface UdzTaxSimulatorStudioProps {
+  feature?: ErfRecord | null;
+  coord?: [number, number] | null;
+  initialCapexZar?: number;
+  initialProjectType?: UdzProjectType;
+  onNavigateMapZone?: (zoneId: string) => void;
+}
+
+export const UdzTaxSimulatorStudio: React.FC<UdzTaxSimulatorStudioProps> = ({
+  feature,
+  coord: propCoord,
+  initialCapexZar = 10000000,
+  initialProjectType = 'refurbishment',
+  onNavigateMapZone
+}) => {
+  // Resolve parcel coordinates: propCoord, feature center, or lngLat
+  const effectiveCoord: [number, number] | null = useMemo(() => {
+    if (propCoord && Array.isArray(propCoord) && propCoord.length === 2 && Number.isFinite(propCoord[0])) {
+      return propCoord;
+    }
+    const anyFeat = feature as any;
+    if (anyFeat?.center && typeof anyFeat.center.lng === 'number' && typeof anyFeat.center.lat === 'number') {
+      return [anyFeat.center.lng, anyFeat.center.lat];
+    }
+    if (anyFeat?.lngLat && Array.isArray(anyFeat.lngLat) && anyFeat.lngLat.length === 2 && Number.isFinite(anyFeat.lngLat[0])) {
+      return [anyFeat.lngLat[0], anyFeat.lngLat[1]];
+    }
+    if (anyFeat?.geometry?.type === 'Point' && Array.isArray(anyFeat.geometry.coordinates)) {
+      return anyFeat.geometry.coordinates as [number, number];
+    }
+    return null;
+  }, [propCoord, feature]);
+
+  // Spatial Eligibility Assessment (supports point coordinates or parcel geometry)
+  const eligibility: UdzEligibilityResult | null = useMemo(() => {
+    const featGeom = (feature as any)?.geometry;
+    if (featGeom && (featGeom.type === 'Polygon' || featGeom.type === 'MultiPolygon')) {
+      try {
+        return UdzTaxService.checkEligibility(feature as any);
+      } catch {
+        // fallback to coordinate check below
+      }
+    }
+
+    if (!effectiveCoord) return null;
+    try {
+      return UdzTaxService.checkEligibility(effectiveCoord);
+    } catch {
+      return null;
+    }
+  }, [effectiveCoord, feature]);
+
+  // Financial Modeling State
+  const [projectType, setProjectType] = useState<UdzProjectType>(initialProjectType);
+  const [acquisitionMode, setAcquisitionMode] = useState<UdzAcquisitionMode>('direct_cost');
+  const [capexZar, setCapexZar] = useState<number>(initialCapexZar);
+  const [capexInputText, setCapexInputText] = useState<string>(String(initialCapexZar));
+  const [taxRatePercent, setTaxRatePercent] = useState<number>(27); // 27% Corporate default
+  const [discountRatePercent, setDiscountRatePercent] = useState<number>(10); // 10% Discount rate default
+  const [showComplianceDetails, setShowComplianceDetails] = useState<boolean>(false);
+
+  // Sync state if initialCapexZar prop updates
+  useEffect(() => {
+    if (initialCapexZar && initialCapexZar !== capexZar && capexZar === 10000000) {
+      setCapexZar(initialCapexZar);
+      setCapexInputText(String(initialCapexZar));
+    }
+  }, [initialCapexZar]);
+
+  // Amortization Schedule Calculation
+  const amortization = useMemo(() => {
+    return UdzTaxService.calculateAmortization({
+      capexZar,
+      projectType,
+      acquisitionMode,
+      marginalTaxRatePercent: taxRatePercent,
+      discountRatePercent
+    });
+  }, [capexZar, projectType, acquisitionMode, taxRatePercent, discountRatePercent]);
+
+  // Quick Capex Presets
+  const capexPresets = [
+    { label: 'R 2.5m', value: 2500000 },
+    { label: 'R 5m', value: 5000000 },
+    { label: 'R 10m', value: 10000000 },
+    { label: 'R 25m', value: 25000000 },
+    { label: 'R 50m', value: 50000000 }
+  ];
+
+  const formatZar = (val: number) => {
+    return new Intl.NumberFormat('en-ZA', {
+      style: 'currency',
+      currency: 'ZAR',
+      maximumFractionDigits: 0
+    }).format(val);
+  };
+
+  const featureValuation = feature?.lastValuation ?? (feature as any)?.currentValuationZar ?? null;
+
+  const handleZoneNavigation = () => {
+    if (onNavigateMapZone && eligibility?.zoneId) {
+      onNavigateMapZone(eligibility.zoneId);
+    } else {
+      window.dispatchEvent(new CustomEvent('map:activate-layer', { detail: { layerId: 'cct-udz-boundary' } }));
+    }
+  };
+
+  return (
+    <div className="space-y-6 text-surface-900 dark:text-surface-100 font-sans">
+      {/* Header Banner */}
+      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-200 dark:border-surface-800 pb-4">
+        <div>
+          <div className="flex items-center gap-2">
+            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-50 text-primary-700 dark:bg-primary-950/60 dark:text-primary-300 border border-primary-200 dark:border-primary-800">
+              <Sparkles className="w-3.5 h-3.5 text-primary-500" />
+              SARS Section 13quad
+            </span>
+            <span className="text-xs text-surface-500 font-medium">Urban Development Zone</span>
+          </div>
+          <h2 className="text-lg font-bold tracking-tight text-surface-900 dark:text-surface-50 mt-1">
+            Accelerated Depreciation Tax Simulator
+          </h2>
+          <p className="text-xs text-surface-600 dark:text-surface-400 mt-0.5">
+            Evaluate annual statutory write-offs and tax cash savings for building refurbishments & new erections in CoCT.
+          </p>
+        </div>
+      </div>
+
+      {/* Spatial Eligibility Card */}
+      {eligibility && (
+        <div className={`p-4 rounded-xl border transition-all ${
+          eligibility.isEligible
+            ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/60'
+            : 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/60'
+        }`}>
+          <div className="flex items-start gap-3">
+            <div className={`p-2 rounded-lg mt-0.5 ${
+              eligibility.isEligible
+                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300'
+                : 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300'
+            }`}>
+              {eligibility.isEligible ? (
+                <ShieldCheck className="w-5 h-5" />
+              ) : (
+                <AlertTriangle className="w-5 h-5" />
+              )}
+            </div>
+            <div className="flex-1 min-w-0">
+              <div className="flex items-center gap-2 flex-wrap">
+                <span className={`text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
+                  eligibility.isEligible
+                    ? 'bg-emerald-600 text-surface-50'
+                    : 'bg-amber-600 text-surface-50'
+                }`}>
+                  {eligibility.isEligible ? 'Eligible for Section 13quad' : 'Outside UDZ Boundary'}
+                </span>
+                {feature?.erfNumber && (
+                  <span className="text-xs font-medium text-surface-600 dark:text-surface-400">
+                    Erf {feature.erfNumber} ({feature.suburb || 'Cape Town'})
+                  </span>
+                )}
+              </div>
+              <p className="text-sm font-semibold text-surface-900 dark:text-surface-100 mt-1">
+                {eligibility.isEligible
+                  ? eligibility.zoneName
+                  : `Nearest Zone: ${eligibility.nearestZoneName} (${(eligibility.distanceMeters / 1000).toFixed(1)} km away)`}
+              </p>
+              <p className="text-xs text-surface-600 dark:text-surface-400 mt-1 leading-relaxed">
+                {eligibility.isEligible
+                  ? 'This property is located inside the promulgated CoCT Urban Development Zone. Qualifying capital expenditure qualifies for accelerated tax write-offs.'
+                  : 'Section 13quad tax allowances apply strictly within gazetted UDZ nodes. Developments at this location do not qualify under standard SARS rules.'}
+              </p>
+              <div className="mt-2 flex flex-wrap items-center gap-2">
+                <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-surface-200 dark:bg-surface-800 text-surface-700 dark:text-surface-300 border border-surface-300 dark:border-surface-700">
+                  Indicative boundaries — approximate
+                </span>
+              </div>
+              <p className="text-[11px] text-surface-500 mt-1 leading-relaxed">
+                Zone polygons are indicative approximations for advisory simulation only — verify against the official cadastre and gazetted demarcation before relying.
+              </p>
+              {eligibility.isEligible && (
+                <button
+                  type="button"
+                  onClick={handleZoneNavigation}
+                  className="mt-2 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline flex items-center gap-1 cursor-pointer"
+                >
+                  View full zone boundary on map →
+                </button>
+              )}
+            </div>
+          </div>
+        </div>
+      )}
+
+      {/* Input Parameters Controls */}
+      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
+        {/* Project Classification Toggle */}
+        <div className="lg:col-span-3 bg-surface-50 dark:bg-surface-900/60 p-4 rounded-xl border border-surface-200 dark:border-surface-800 space-y-4">
+          <div>
+            <label className="text-xs font-bold uppercase tracking-wider text-surface-500 block mb-2">
+              1. Development Project Classification (§13quad)
+            </label>
+            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
+              <button
+                type="button"
+                onClick={() => setProjectType('refurbishment')}
+                className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
+                  projectType === 'refurbishment'
+                    ? 'bg-surface-50 dark:bg-surface-800 border-primary-500 ring-2 ring-primary-500/20 shadow-xs'
+                    : 'bg-surface-100/60 dark:bg-surface-800/40 border-surface-200 dark:border-surface-700 hover:border-surface-300'
+                }`}
+              >
+                <div className="flex items-center justify-between mb-1">
+                  <span className="text-xs font-bold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
+                    <Building className="w-3.5 h-3.5 text-primary-500" />
+                    Building Refurbishment
+                  </span>
+                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200">
+                    5 Years
+                  </span>
+                </div>
+                <p className="text-[11px] text-surface-500">
+                  20% straight-line per annum for 5 years on existing building conversions or upgrades.
+                </p>
+              </button>
+
+              <button
+                type="button"
+                onClick={() => setProjectType('new_erection')}
+                className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
+                  projectType === 'new_erection'
+                    ? 'bg-surface-50 dark:bg-surface-800 border-primary-500 ring-2 ring-primary-500/20 shadow-xs'
+                    : 'bg-surface-100/60 dark:bg-surface-800/40 border-surface-200 dark:border-surface-700 hover:border-surface-300'
+                }`}
+              >
+                <div className="flex items-center justify-between mb-1">
+                  <span className="text-xs font-bold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
+                    <Building className="w-3.5 h-3.5 text-primary-500" />
+                    New Building Erection
+                  </span>
+                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200">
+                    17 Years
+                  </span>
+                </div>
+                <p className="text-[11px] text-surface-500">
+                  20% in Year 1, followed by 5% per annum for 16 years (100% total write-off).
+                </p>
+              </button>
+
+              <button
+                type="button"
+                onClick={() => setProjectType('low_cost_residential')}
+                className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
+                  projectType === 'low_cost_residential'
+                    ? 'bg-surface-50 dark:bg-surface-800 border-primary-500 ring-2 ring-primary-500/20 shadow-xs'
+                    : 'bg-surface-100/60 dark:bg-surface-800/40 border-surface-200 dark:border-surface-700 hover:border-surface-300'
+                }`}
+              >
+                <div className="flex items-center justify-between mb-1">
+                  <span className="text-xs font-bold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
+                    <Building className="w-3.5 h-3.5 text-primary-500" />
+                    Low-Cost Residential
+                  </span>
+                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200">
+                    16 Years
+                  </span>
+                </div>
+                <p className="text-[11px] text-surface-500">
+                  25% in Year 1, followed by 5% per annum for 15 years on qualifying affordable units.
+                </p>
+              </button>
+            </div>
+          </div>
+
+          {/* Acquisition Method & Deemed Costs (§13quad(3)) */}
+          <div className="pt-2 border-t border-surface-200 dark:border-surface-800">
+            <label className="text-xs font-bold uppercase tracking-wider text-surface-500 block mb-1.5">
+              Acquisition Structure & Deemed Expenditure Ratio (§13quad(3))
+            </label>
+            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
+              <button
+                type="button"
+                onClick={() => setAcquisitionMode('direct_cost')}
+                className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
+                  acquisitionMode === 'direct_cost'
+                    ? 'bg-surface-50 dark:bg-surface-800 border-primary-500 text-surface-900 dark:text-surface-100 ring-1 ring-primary-500'
+                    : 'bg-surface-100/40 dark:bg-surface-800/30 border-surface-200 dark:border-surface-700 text-surface-600 dark:text-surface-400'
+                }`}
+              >
+                <div className="font-semibold text-xs flex items-center justify-between">
+                  <span>Direct Construction</span>
+                  <span className="font-bold text-primary-600 dark:text-primary-400">100% Capex</span>
+                </div>
+                <p className="text-[10px] text-surface-500 mt-0.5">Developer/owner incurs construction or upgrade costs directly.</p>
+              </button>
+
+              <button
+                type="button"
+                onClick={() => setAcquisitionMode('developer_new')}
+                className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
+                  acquisitionMode === 'developer_new'
+                    ? 'bg-surface-50 dark:bg-surface-800 border-primary-500 text-surface-900 dark:text-surface-100 ring-1 ring-primary-500'
+                    : 'bg-surface-100/40 dark:bg-surface-800/30 border-surface-200 dark:border-surface-700 text-surface-600 dark:text-surface-400'
+                }`}
+              >
+                <div className="font-semibold text-xs flex items-center justify-between">
+                  <span>Bought New from Dev</span>
+                  <span className="font-bold text-primary-600 dark:text-primary-400">55% Deemed</span>
+                </div>
+                <p className="text-[10px] text-surface-500 mt-0.5">Section 13quad(3)(a): 55% of acquisition price deemed erection capex.</p>
+              </button>
+
+              <button
+                type="button"
+                onClick={() => setAcquisitionMode('developer_refurb')}
+                className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
+                  acquisitionMode === 'developer_refurb'
+                    ? 'bg-surface-50 dark:bg-surface-800 border-primary-500 text-surface-900 dark:text-surface-100 ring-1 ring-primary-500'
+                    : 'bg-surface-100/40 dark:bg-surface-800/30 border-surface-200 dark:border-surface-700 text-surface-600 dark:text-surface-400'
+                }`}
+              >
+                <div className="font-semibold text-xs flex items-center justify-between">
+                  <span>Bought Refurbished</span>
+                  <span className="font-bold text-primary-600 dark:text-primary-400">30% Deemed</span>
+                </div>
+                <p className="text-[10px] text-surface-500 mt-0.5">Section 13quad(3)(b): 30% of acquisition price deemed refurb capex.</p>
+              </button>
+            </div>
+          </div>
+        </div>
+
+        {/* Capital Expenditure Input */}
+        <div className="bg-surface-50 dark:bg-surface-900/60 p-4 rounded-xl border border-surface-200 dark:border-surface-800 space-y-3">
+          <label htmlFor="udz-capex-input" className="text-xs font-bold uppercase tracking-wider text-surface-500 block">
+            2. {acquisitionMode === 'direct_cost' ? 'Qualifying Capex (ZAR)' : 'Purchase Price (ZAR)'}
+          </label>
+          <div className="relative">
+            <span className="absolute left-3 top-2.5 text-sm font-bold text-surface-400">R</span>
+            <input
+              id="udz-capex-input"
+              type="text"
+              inputMode="numeric"
+              value={capexInputText}
+              onChange={(e) => {
+                const val = e.target.value;
+                setCapexInputText(val);
+                const num = Number(val.replace(/[^0-9]/g, ''));
+                if (Number.isFinite(num)) {
+                  setCapexZar(num);
+                }
+              }}
+              onBlur={() => {
+                const num = Number(capexInputText.replace(/[^0-9]/g, ''));
+                const safeNum = Number.isFinite(num) ? Math.max(0, num) : 0;
+                setCapexZar(safeNum);
+                setCapexInputText(String(safeNum));
+              }}
+              className="w-full pl-8 pr-3 py-2 text-sm font-semibold rounded-lg bg-surface-50 dark:bg-surface-800 border border-surface-300 dark:border-surface-700 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-primary-500"
+            />
+          </div>
+          <div className="flex flex-wrap gap-1.5 pt-1">
+            {featureValuation && (
+              <button
+                type="button"
+                onClick={() => {
+                  setCapexZar(featureValuation);
+                  setCapexInputText(String(featureValuation));
+                }}
+                className="text-[11px] px-2 py-1 rounded border border-primary-300 dark:border-primary-700 bg-primary-50/50 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300 font-semibold cursor-pointer"
+                title="Sync with parcel official municipal valuation"
+              >
+                Parcel Roll ({formatZar(featureValuation)})
+              </button>
+            )}
+            {capexPresets.map(preset => (
+              <button
+                key={preset.value}
+                type="button"
+                onClick={() => {
+                  setCapexZar(preset.value);
+                  setCapexInputText(String(preset.value));
+                }}
+                className={`text-[11px] px-2 py-1 rounded border transition-colors cursor-pointer ${
+                  capexZar === preset.value
+                    ? 'bg-primary-50 text-primary-700 border-primary-300 dark:bg-primary-950 dark:text-primary-300 dark:border-primary-800 font-bold'
+                    : 'bg-surface-50 dark:bg-surface-800 text-surface-600 dark:text-surface-400 border-surface-200 dark:border-surface-700 hover:border-surface-300'
+                }`}
+              >
+                {preset.label}
+              </button>
+            ))}
+          </div>
+          {acquisitionMode !== 'direct_cost' && (
+            <p className="text-[11px] text-primary-700 dark:text-primary-300 bg-primary-50/60 dark:bg-primary-950/40 p-2 rounded border border-primary-200 dark:border-primary-800">
+              Deemed Qualifying Allowance: <strong>{amortization.deemedQualifyingPercent}%</strong> of purchase = <strong>{formatZar(amortization.totalQualifyingCapexZar)}</strong>.
+            </p>
+          )}
+        </div>
+
+        {/* Investor Marginal Tax Rate */}
+        <div className="bg-surface-50 dark:bg-surface-900/60 p-4 rounded-xl border border-surface-200 dark:border-surface-800 space-y-3">
+          <label htmlFor="udz-tax-rate" className="text-xs font-bold uppercase tracking-wider text-surface-500 block">
+            3. Marginal Tax Rate
+          </label>
+          <div className="flex items-center gap-2">
+            <button
+              type="button"
+              onClick={() => setTaxRatePercent(27)}
+              className={`flex-1 py-2 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
+                taxRatePercent === 27
+                  ? 'bg-primary-50 text-primary-700 border-primary-400 dark:bg-primary-950 dark:text-primary-300'
+                  : 'bg-surface-50 dark:bg-surface-800 text-surface-700 dark:text-surface-300 border-surface-200 dark:border-surface-700'
+              }`}
+            >
+              Corporate (27%)
+            </button>
+            <button
+              type="button"
+              onClick={() => setTaxRatePercent(45)}
+              className={`flex-1 py-2 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
+                taxRatePercent === 45
+                  ? 'bg-primary-50 text-primary-700 border-primary-400 dark:bg-primary-950 dark:text-primary-300'
+                  : 'bg-surface-50 dark:bg-surface-800 text-surface-700 dark:text-surface-300 border-surface-200 dark:border-surface-700'
+              }`}
+            >
+              Trust / Indiv (45%)
+            </button>
+          </div>
+          <div className="pt-2">
+            <div className="flex justify-between text-xs text-surface-500 mb-1">
+              <span>Custom Bracket</span>
+              <span className="font-semibold text-surface-900 dark:text-surface-100">{taxRatePercent}%</span>
+            </div>
+            <input
+              id="udz-tax-rate"
+              type="range"
+              min={0}
+              max={45}
+              value={taxRatePercent}
+              aria-label="Investor marginal tax rate percentage"
+              aria-valuenow={taxRatePercent}
+              aria-valuemin={0}
+              aria-valuemax={45}
+              onChange={(e) => setTaxRatePercent(Number(e.target.value))}
+              className="w-full accent-primary-600 h-1.5 bg-surface-200 dark:bg-surface-700 rounded-lg cursor-pointer"
+            />
+          </div>
+        </div>
+
+        {/* Discount Rate (Hurdle Rate) */}
+        <div className="bg-surface-50 dark:bg-surface-900/60 p-4 rounded-xl border border-surface-200 dark:border-surface-800 space-y-3">
+          <label htmlFor="udz-discount-rate" className="text-xs font-bold uppercase tracking-wider text-surface-500 block">
+            4. Discount Rate for NPV
+          </label>
+          <div className="flex items-center justify-between text-xs text-surface-500 pt-1">
+            <span>Cost of Capital / Hurdle</span>
+            <span className="font-bold text-surface-900 dark:text-surface-100">{discountRatePercent}%</span>
+          </div>
+          <input
+            id="udz-discount-rate"
+            type="range"
+            min={0}
+            max={20}
+            step={0.5}
+            value={discountRatePercent}
+            aria-label="Discount rate percentage for Net Present Value"
+            aria-valuenow={discountRatePercent}
+            aria-valuemin={0}
+            aria-valuemax={20}
+            onChange={(e) => setDiscountRatePercent(Number(e.target.value))}
+            className="w-full accent-primary-600 h-1.5 bg-surface-200 dark:bg-surface-700 rounded-lg cursor-pointer mt-3"
+          />
+          <p className="text-[11px] text-surface-500 leading-tight pt-1">
+            Calculates the Net Present Value (NPV) of future tax write-offs in today's Rand terms.
+          </p>
+        </div>
+      </div>
+
+      {/* KPI Financial Summary Cards */}
+      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
+        <div className="bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800">
+          <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1">
+            <Building className="w-3 h-3 text-surface-400" />
+            Qualifying Capex
+          </span>
+          <p className="text-lg sm:text-xl font-extrabold text-surface-900 dark:text-surface-50 mt-1">
+            {formatZar(amortization.totalQualifyingCapexZar)}
+          </p>
+          <span className="text-[10px] text-surface-500">
+            {amortization.deemedQualifyingPercent}% of expenditure
+          </span>
+        </div>
+
+        <div className="bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800">
+          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
+            <Percent className="w-3 h-3" />
+            Total Tax Savings
+          </span>
+          <p className="text-lg sm:text-xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1">
+            {formatZar(amortization.totalTaxSavingsZar)}
+          </p>
+          <span className="text-[10px] text-surface-500">
+            {amortization.marginalTaxRatePercent}% Cash Tax Shelter
+          </span>
+        </div>
+
+        <div className="bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800">
+          <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400 flex items-center gap-1">
+            <Sparkles className="w-3 h-3" />
+            Year 1 Tax Shelter
+          </span>
+          <p className="text-lg sm:text-xl font-extrabold text-primary-600 dark:text-primary-400 mt-1">
+            {formatZar(amortization.annualSchedule[0]?.taxSavingsZar || 0)}
+          </p>
+          <span className="text-[10px] text-surface-500">
+            {amortization.annualSchedule[0]?.ratePercent}% initial deduction
+          </span>
+        </div>
+
+        <div className="bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800">
+          <span className="text-[10px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 flex items-center gap-1">
+            <Clock className="w-3 h-3" />
+            NPV of Tax Savings
+          </span>
+          <p className="text-lg sm:text-xl font-extrabold text-purple-600 dark:text-purple-400 mt-1">
+            {formatZar(amortization.npvTaxSavingsZar)}
+          </p>
+          <span className="text-[10px] text-surface-500">
+            At {amortization.discountRatePercent}% discount rate
+          </span>
+        </div>
+      </div>
+
+      {/* Statutory Land Cost Warning Banner (§13quad(1)) */}
+      <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs flex items-start gap-2.5">
+        <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
+        <div className="text-surface-700 dark:text-surface-300 leading-relaxed">
+          <strong className="text-amber-900 dark:text-amber-200">Statutory Land Cost Exclusion (§13quad(1)):</strong>{' '}
+          Section 13quad accelerated allowances apply solely to the cost of erecting, extending, or refurbishing a building.
+          The cost of acquiring the underlying land is <em>strictly non-qualifying</em> and cannot be amortized for tax write-offs.
+        </div>
+      </div>
+
+      {/* Amortization Schedule Table */}
+      <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 overflow-hidden shadow-xs">
+        <div className="p-4 border-b border-surface-200 dark:border-surface-800 flex items-center justify-between">
+          <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
+            <FileText className="w-4 h-4 text-primary-500" />
+            Annual Depreciation Amortization Schedule ({amortization.annualSchedule.length} Years)
+          </h3>
+          <span className="text-xs text-surface-500 font-medium">
+            Section 13quad Schedule
+          </span>
+        </div>
+        <div className="overflow-x-auto">
+          <table className="w-full text-xs text-left">
+            <thead className="bg-surface-100 dark:bg-surface-800/60 text-surface-600 dark:text-surface-400 border-b border-surface-200 dark:border-surface-700 uppercase font-semibold">
+              <tr>
+                <th className="py-2.5 px-4">Period</th>
+                <th className="py-2.5 px-3 text-right">Allowance %</th>
+                <th className="py-2.5 px-4 text-right">Tax Write-Off</th>
+                <th className="py-2.5 px-4 text-right text-emerald-600 dark:text-emerald-400">Cash Tax Savings</th>
+                <th className="py-2.5 px-4 text-right">Cumulative Savings</th>
+                <th className="py-2.5 px-4 text-right text-purple-600 dark:text-purple-400">NPV Present Value</th>
+              </tr>
+            </thead>
+            <tbody className="divide-y divide-surface-200/60 dark:divide-surface-800">
+              {amortization.annualSchedule.map((row) => (
+                <tr
+                  key={row.year}
+                  className={`hover:bg-surface-100/80 dark:hover:bg-surface-800/40 transition-colors ${
+                    row.year === 1 ? 'bg-primary-50/30 dark:bg-primary-950/20 font-medium' : ''
+                  }`}
+                >
+                  <td className="py-2 px-4 font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
+                    Year {row.year}
+                    {row.year === 1 && (
+                      <span className="text-[9px] bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200 px-1 py-0.2 rounded font-bold">
+                        Initial
+                      </span>
+                    )}
+                  </td>
+                  <td className="py-2 px-3 text-right font-medium text-surface-600 dark:text-surface-300">
+                    {row.ratePercent}%
+                  </td>
+                  <td className="py-2 px-4 text-right font-medium text-surface-800 dark:text-surface-200">
+                    {formatZar(row.writeOffZar)}
+                  </td>
+                  <td className="py-2 px-4 text-right font-bold text-emerald-600 dark:text-emerald-400">
+                    {formatZar(row.taxSavingsZar)}
+                  </td>
+                  <td className="py-2 px-4 text-right text-surface-600 dark:text-surface-400">
+                    {formatZar(row.cumulativeTaxSavingsZar)}
+                  </td>
+                  <td className="py-2 px-4 text-right font-medium text-purple-600 dark:text-purple-400">
+                    {formatZar(row.discountedSavingsZar)}
+                  </td>
+                </tr>
+              ))}
+            </tbody>
+          </table>
+        </div>
+      </div>
+
+      {/* SARS Statutory Requirements Accordion */}
+      <div className="bg-surface-50 dark:bg-surface-900/60 rounded-xl border border-surface-200 dark:border-surface-800 p-4">
+        <div className="flex items-center justify-between">
+          <div className="flex items-center gap-2">
+            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
+            <span className="text-xs font-bold text-surface-900 dark:text-surface-100">
+              SARS Statutory Compliance Requirements (§13quad Verification)
+            </span>
+          </div>
+          <Button
+            variant="outline"
+            size="sm"
+            onClick={() => setShowComplianceDetails(prev => !prev)}
+            className="text-xs cursor-pointer"
+          >
+            {showComplianceDetails ? 'Hide Checklist' : 'View Checklist'}
+          </Button>
+        </div>
+
+        {showComplianceDetails && (
+          <div className="mt-4 pt-4 border-t border-surface-200 dark:border-surface-800 grid grid-cols-1 sm:grid-cols-2 gap-3 animate-in fade-in">
+            {amortization.sarsRequirements.map(req => (
+              <div key={req.id} className="p-3 bg-surface-100 dark:bg-surface-800 rounded-lg border border-surface-200 dark:border-surface-700">
+                <div className="flex items-center justify-between">
+                  <span className="text-xs font-bold text-surface-900 dark:text-surface-100">{req.title}</span>
+                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-200 dark:bg-surface-700 text-surface-600 dark:text-surface-300">
+                    {req.code}
+                  </span>
+                </div>
+                <p className="text-[11px] text-surface-600 dark:text-surface-400 mt-1 leading-relaxed">
+                  {req.description}
+                </p>
+                {req.mandatoryForClaim && (
+                  <span className="inline-block mt-2 text-[9px] font-bold uppercase text-amber-600 dark:text-amber-400">
+                    * Mandatory for annual tax submission
+                  </span>
+                )}
+              </div>
+            ))}
+          </div>
+        )}
+      </div>
+
+      {/* Statutory Disclaimer */}
+      <div className="p-3 rounded-lg bg-surface-100/70 dark:bg-surface-800/40 border border-surface-200 dark:border-surface-700/50 flex items-start gap-2 text-[11px] text-surface-500 leading-relaxed">
+        <HelpCircle className="w-4 h-4 text-surface-400 shrink-0 mt-0.5" />
+        <div>
+          <strong className="text-surface-700 dark:text-surface-300">Statutory Notice:</strong> {amortization.disclaimer}
+        </div>
+      </div>
+    </div>
+  );
+};
diff --git a/src/data/coctUdzBoundaries.ts b/src/data/coctUdzBoundaries.ts
new file mode 100644
index 0000000..f5c16e6
--- /dev/null
+++ b/src/data/coctUdzBoundaries.ts
@@ -0,0 +1,209 @@
+/**
+ * ============================================================
+ * FILE: src/data/coctUdzBoundaries.ts
+ * PURPOSE:
+ *   Indicative spatial approximations and regulatory metadata for the
+ *   City of Cape Town Urban Development Zones (UDZs) promulgated under
+ *   Section 13quad of the Income Tax Act No. 58 of 1962 and gazetted by
+ *   National Treasury. The polygons below are hand-drawn approximations for
+ *   advisory simulation only — NOT the statutory demarcations. Verify any
+ *   eligibility claim against the official sources (SARS UDZ page and the
+ *   Government Gazette notice in metadata) before relying on it.
+ *
+ * RESPONSIBILITIES:
+ *   - Provide indicative GeoJSON MultiPolygon/Polygon boundary approximations (EPSG:4326)
+ *   - Define metadata for 3 primary Cape Town UDZ renewal nodes:
+ *       1. Cape Town Inner City & Foreshore (CBD, East City, District Six edge)
+ *       2. Woodstock & Salt River Creative Corridor
+ *       3. Voortrekker Road Corridor (Maitland, Parow, Bellville CBD)
+ *   - Maintain statutory references, Gazette notice numbers, and qualifying criteria
+ *
+ * ARCHITECTURE ROLE:
+ *   Static GIS dataset consumed by UdzTaxService, MapLayerRegistry, and
+ *   UdzTaxSimulatorStudio.
+ *
+ * KEY ELEMENTS:
+ *   - COCT_UDZ_BOUNDARIES (UdzZoneBoundary[])
+ *   - COCT_UDZ_GEOJSON (FeatureCollection)
+ *   - SARS_UDZ_METADATA (Statutory rules and compliance guidelines)
+ *
+ * DEPENDENCIES:
+ *   - @/types/tax (UdzZoneBoundary)
+ *
+ * DATA FLOW:
+ *   Input:
+ *     None (static indicative spatial dataset)
+ *   Output:
+ *     Indicative UDZ geometry approximations and metadata
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Initial creation for Antigravity Boost Product Evolution.
+ *   - 2026-09-14 (Review Hardening): Added Section 13quad(1) land cost exclusion
+ *     statutory requirement and Section 13quad(3) developer deemed cost percentages (55% / 30%).
+ *   - 2026-09-14 (UDZ Task 2): Relabeled dataset as indicative approximations
+ *     (boundaryQuality + provenanceNote per zone); removed authoritative/verified
+ *     claims — verify against Gazette No. 26860 + SARS UDZ page.
+ *
+ * AI AGENT NOTES:
+ *   - Coordinates are strictly [longitude, latitude] in WGS84 (EPSG:4326).
+ *   - Polygons are hand-drawn approximations, NOT verified against the CoCT Open
+ *     Data Portal or the gazetted demarcation — treat eligibility as indicative.
+ * ============================================================
+ */
+
+import { UdzZoneBoundary } from '@/types/tax';
+
+export const COCT_UDZ_BOUNDARIES: UdzZoneBoundary[] = [
+  {
+    id: 'udz-cct-inner-city',
+    name: 'Cape Town Inner City & Foreshore UDZ',
+    subcouncils: ['Subcouncil 16 (Central)'],
+    description: 'Encompasses the Cape Town CBD, Foreshore, East City, and lower Gardens/District Six urban regeneration zone.',
+    boundaryQuality: 'indicative-approximate',
+    provenanceNote: 'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26860 and the SARS Urban Development Zones page before relying.',
+    geometry: {
+      type: 'Polygon',
+      coordinates: [[
+        [18.4120, -33.9140],
+        [18.4360, -33.9140],
+        [18.4410, -33.9240],
+        [18.4380, -33.9350],
+        [18.4230, -33.9360],
+        [18.4140, -33.9310],
+        [18.4100, -33.9220],
+        [18.4120, -33.9140]
+      ]]
+    }
+  },
+  {
+    id: 'udz-cct-woodstock-saltriver',
+    name: 'Woodstock & Salt River Corridor UDZ',
+    subcouncils: ['Subcouncil 16 (Central)'],
+    description: 'Historic industrial-to-mixed-use regeneration corridor along Victoria Rd and Albert Rd through Woodstock and Salt River.',
+    boundaryQuality: 'indicative-approximate',
+    provenanceNote: 'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26860 and the SARS Urban Development Zones page before relying.',
+    geometry: {
+      type: 'Polygon',
+      coordinates: [[
+        [18.4380, -33.9240],
+        [18.4690, -33.9260],
+        [18.4730, -33.9370],
+        [18.4550, -33.9400],
+        [18.4400, -33.9350],
+        [18.4380, -33.9240]
+      ]]
+    }
+  },
+  {
+    id: 'udz-cct-voortrekker-bellville',
+    name: 'Voortrekker Road Corridor & Bellville CBD UDZ',
+    subcouncils: ['Subcouncil 6 (Bellville)', 'Subcouncil 4 (Parow)'],
+    description: 'Primary transit-oriented urban regeneration corridor stretching from Maitland through Parow to Bellville Central Business District.',
+    boundaryQuality: 'indicative-approximate',
+    provenanceNote: 'Indicative approximate boundary for advisory simulation only — hand-drawn approximation, not the statutory demarcation. Verify against Government Gazette No. 26860 and the SARS Urban Development Zones page before relying.',
+    geometry: {
+      type: 'Polygon',
+      coordinates: [[
+        [18.4780, -33.9220],
+        [18.5200, -33.9100],
+        [18.5700, -33.9020],
+        [18.6380, -33.8940],
+        [18.6420, -33.9060],
+        [18.5750, -33.9120],
+        [18.5150, -33.9240],
+        [18.4750, -33.9320],
+        [18.4780, -33.9220]
+      ]]
+    }
+  }
+];
+
+export const COCT_UDZ_GEOJSON: GeoJSON.FeatureCollection = {
+  type: 'FeatureCollection',
+  features: COCT_UDZ_BOUNDARIES.map(zone => ({
+    type: 'Feature',
+    id: zone.id,
+    properties: {
+      id: zone.id,
+      name: zone.name,
+      subcouncils: zone.subcouncils.join(', '),
+      description: zone.description,
+      statutoryAct: 'Income Tax Act Section 13quad',
+      incentiveType: 'Accelerated Building Depreciation'
+    },
+    geometry: zone.geometry
+  }))
+};
+
+export const SARS_UDZ_METADATA = {
+  actName: 'Income Tax Act No. 58 of 1962, Section 13quad',
+  gazettedNotice: 'Government Gazette No. 26860 (City of Cape Town Urban Development Zone)',
+  sarsInterpretationNote: 'SARS Interpretation Note No. 68 (Urban Development Zone)',
+  corporateTaxRate: 0.27,
+  defaultDiscountRate: 0.10,
+  maxIndividualTaxRate: 0.45,
+  rates: {
+    refurbishment: {
+      annualRate: 0.20,
+      periodYears: 5,
+      totalPercent: 1.00,
+      description: '20% straight-line annual deduction over 5 years on qualifying refurbishment or conversion expenses.'
+    },
+    newErection: {
+      initialRate: 0.20,
+      subsequentRate: 0.05,
+      periodYears: 17,
+      totalPercent: 1.00,
+      description: '20% deduction in Year 1, followed by 5% per annum for the next 16 years (100% total over 17 years).'
+    },
+    lowCostResidential: {
+      initialRate: 0.25,
+      subsequentRate: 0.05,
+      periodYears: 16,
+      totalPercent: 1.00,
+      description: '25% deduction in Year 1, followed by 5% per annum for 15 years on qualifying low-cost residential units.'
+    }
+  },
+  deemedCosts: {
+    developerNewErectionPercent: 0.55,
+    developerRefurbishmentPercent: 0.30,
+    description: 'Under s13quad(3), when purchasing from a developer, 55% of the purchase price for a new erection or 30% for a refurbishment is deemed qualifying capex.'
+  },
+  complianceChecklist: [
+    {
+      id: 'req-udz-coct-certificate',
+      title: 'CoCT Certificate of Occupancy',
+      code: 'OCC-CERT',
+      description: 'A formal occupancy certificate issued by the City of Cape Town confirming building completion or refurbishment under the National Building Regulations.',
+      mandatoryForClaim: true
+    },
+    {
+      id: 'req-udz-1-form',
+      title: 'SARS UDZ-1 or UDZ-2 Declaration',
+      code: 'SARS-UDZ',
+      description: 'Form UDZ-1 (for investors/owners incurring costs directly) or Form UDZ-2 (certificate from developer to first buyer of a unit).',
+      mandatoryForClaim: true
+    },
+    {
+      id: 'req-udz-building-only',
+      title: 'Exclusion of Land Cost (§13quad(1))',
+      code: 'LAND-EXCL',
+      description: 'Statutory capital allowances apply strictly to qualifying building construction, extension, or refurbishment. Land acquisition costs are strictly excluded from qualifying expenditure.',
+      mandatoryForClaim: true
+    },
+    {
+      id: 'req-udz-first-purchaser',
+      title: 'First-Purchaser Agreement',
+      code: 'FIRST-BUY',
+      description: 'If claiming as a buyer from a developer, contract must prove unit was purchased directly from developer without prior occupancy.',
+      mandatoryForClaim: false
+    },
+    {
+      id: 'req-udz-commercial-use',
+      title: 'Solely for Trade / Income Production',
+      code: 'INCOME-PROD',
+      description: 'The building or part thereof must be brought into use solely for the purposes of the taxpayer’s trade (e.g. rental income or commercial operations).',
+      mandatoryForClaim: true
+    }
+  ]
+};
diff --git a/src/hooks/useVectorLayer.ts b/src/hooks/useVectorLayer.ts
index ae93da9..68054ba 100644
--- a/src/hooks/useVectorLayer.ts
+++ b/src/hooks/useVectorLayer.ts
@@ -61,6 +61,8 @@
  *     esapqa ODP FeatureServers.
  *   - 2026-09-11: Added Lighthouse audit detection (navigator.webdriver) to suppress
  *     cold-start 5MB ArcGIS GeoJSON fetching during automated performance audits.
+ *   - 2026-09-14: Added direct GeoJSON endpoint support (for /api/layers/* and static .geojson
+ *     endpoints) bypassing ArcGIS FeatureServer proxy query transformation.
  *
  * AI AGENT NOTES:
  *   - Loading also reflects verified-locations loading state.
@@ -439,24 +441,33 @@ export function useVectorLayer(layerConfig: VectorLayerConfig | undefined, isAct
     dispatchLayerStatus({ id: layerConfig.id, loading: true, error: null, loaded: 0, total: null, zoomGated: false });
 
     try {
-      const featureCollection = await fetchArcGISLayerAsGeoJSON(
-        layerConfig.url, 
-        layerConfig.fields, 
-        (loaded, total) => {
-          if (!abortController.signal.aborted) {
-            dispatchLayerStatus({ id: layerConfig.id, loading: true, error: null, loaded, total, zoomGated: false });
-          }
-        },
-        bbox,
-        abortController.signal,
-        (batchFeatures) => {
-          if (abortController.signal.aborted) return;
-          const partialCollection = { type: 'FeatureCollection', features: batchFeatures };
-          rawFeaturesRef.current = partialCollection;
-          const merged = applyVerifiedOverrides(partialCollection, verifiedLocationsRef.current, layerConfig);
-          safeSetState(() => setData(merged));
+      let featureCollection: any;
+      if (layerConfig.url.startsWith('/') || layerConfig.url.endsWith('.geojson') || layerConfig.url.endsWith('.json')) {
+        const response = await fetch(layerConfig.url, { signal: abortController.signal });
+        if (!response.ok) {
+          throw new Error(`Failed to load GeoJSON layer: HTTP ${response.status}`);
         }
-      );
+        featureCollection = await response.json();
+      } else {
+        featureCollection = await fetchArcGISLayerAsGeoJSON(
+          layerConfig.url,
+          layerConfig.fields,
+          (loaded, total) => {
+            if (!abortController.signal.aborted) {
+              dispatchLayerStatus({ id: layerConfig.id, loading: true, error: null, loaded, total, zoomGated: false });
+            }
+          },
+          bbox,
+          abortController.signal,
+          (batchFeatures) => {
+            if (abortController.signal.aborted) return;
+            const partialCollection = { type: 'FeatureCollection', features: batchFeatures };
+            rawFeaturesRef.current = partialCollection;
+            const merged = applyVerifiedOverrides(partialCollection, verifiedLocationsRef.current, layerConfig);
+            safeSetState(() => setData(merged));
+          }
+        );
+      }
 
       if (abortController.signal.aborted) return;
 
diff --git a/src/pages/app/MapPage.tsx b/src/pages/app/MapPage.tsx
index 05d5291..9c1d54d 100644
--- a/src/pages/app/MapPage.tsx
+++ b/src/pages/app/MapPage.tsx
@@ -154,6 +154,8 @@
  *     rAF coalescing flush use globalThis.Map explicitly because `Map` is bound
  *     to the react-map-gl/maplibre component in this module; revert to `new Map()`
  *     and tsc fails with TS2350/TS2554/TS2559.
+ *   - 2026-09-14: Added window event listener for 'map:activate-layer' allowing
+ *     studios and drawers to programmatically activate vector layers (e.g. cct-udz-boundary).
  *
  * AI AGENT NOTES:
  *   - Prefer adding new map features as separate components/hooks rather than
@@ -2147,14 +2149,23 @@ export const MapPage = () => {
       }
     };
 
+    const handleActivateLayer = (e: Event) => {
+      const { layerId } = (e as CustomEvent).detail || {};
+      if (layerId && typeof layerId === 'string') {
+        setActiveLayers(prev => Array.from(new Set([...prev, layerId])));
+      }
+    };
+
     window.addEventListener('gis:buffer', handleGisBuffer);
     window.addEventListener('gis:highlight', handleGisHighlight);
     window.addEventListener('gis:layers', handleGisLayers);
+    window.addEventListener('map:activate-layer', handleActivateLayer);
 
     return () => {
       window.removeEventListener('gis:buffer', handleGisBuffer);
       window.removeEventListener('gis:highlight', handleGisHighlight);
       window.removeEventListener('gis:layers', handleGisLayers);
+      window.removeEventListener('map:activate-layer', handleActivateLayer);
     };
   }, []);
 
diff --git a/src/pages/app/ParcelDetailPage.tsx b/src/pages/app/ParcelDetailPage.tsx
index 4a12ada..20baf31 100644
--- a/src/pages/app/ParcelDetailPage.tsx
+++ b/src/pages/app/ParcelDetailPage.tsx
@@ -40,6 +40,8 @@
  *     Tabbed parcel analysis UI; bookmark/compare updates; printable report
  *
  * CHANGE NOTES:
+ *   - 2026-09-14 (UDZ Tax Evolution): Added dedicated 'tax_udz' tab rendering
+ *     UdzTaxSimulatorStudio for accelerated tax depreciation & SARS Section 13quad modeling.
  *   - Unprefixed IDs are attempted directly against the live record lookup
  *   - P0 TRUST (2026-09-03): removed Math.random() valuation fallback; missing
  *     OFFICIAL_VALUE now yields null Insufficient Data + warning banner, never random money.
@@ -76,6 +78,7 @@ import { RatesServicesScorecard } from '@/components/property/RatesServicesScore
 import { ComparableSalesPanel } from '@/components/property/ComparableSalesPanel';
 import { AIZoningPanel } from '@/components/property/AIZoningPanel';
 import { FutureValuationMLPanel } from '@/components/property/FutureValuationMLPanel';
+import { UdzTaxSimulatorStudio } from '@/components/tax/UdzTaxSimulatorStudio';
 
 export const ParcelDetailPage = () => {
   const { parcelId } = useParams();
@@ -144,6 +147,7 @@ export const ParcelDetailPage = () => {
   const tabs = [
     { id: 'summary', label: 'Summary' },
     { id: 'zoning', label: 'Zoning & Land Use' },
+    { id: 'tax_udz', label: 'Tax & UDZ' },
     { id: 'risk', label: 'Risk Analysis' },
     { id: 'market', label: 'Market & Valuation' },
     { id: 'future_ml', label: '🤖 ML Future Projection' },
@@ -689,6 +693,20 @@ export const ParcelDetailPage = () => {
                 }}
               />
             </div>
+          ) : activeTab === 'tax_udz' ? (
+            <div className="space-y-6 bg-surface-50 dark:bg-surface-900 rounded-lg border border-surface-200 dark:border-surface-800 p-6 shadow-sm">
+              <UdzTaxSimulatorStudio
+                feature={parcelData}
+                coord={
+                  parcelData?.center
+                    ? [parcelData.center.lng, parcelData.center.lat]
+                    : parcelData?.centroidLng && parcelData?.centroidLat
+                    ? [parcelData.centroidLng, parcelData.centroidLat]
+                    : undefined
+                }
+                onNavigateMapZone={() => navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })}
+              />
+            </div>
           ) : activeTab === 'workspace' ? (
             <div className="space-y-6 bg-surface-50 rounded-lg border border-surface-200 p-6 shadow-sm">
               <PropertyWorkspacePanel 
diff --git a/src/pages/app/PlanningPage.tsx b/src/pages/app/PlanningPage.tsx
index b4ed84b..56dfc65 100644
--- a/src/pages/app/PlanningPage.tsx
+++ b/src/pages/app/PlanningPage.tsx
@@ -54,6 +54,7 @@
  *     report job progress with cancel/retry, bounded agent-activity panel,
  *     top-25 MCDA pagination note (no city-scale raw GeoJSON in browser).
  *   - 2026-09-11 (Boost P0): Added missing id, role="tabpanel", and aria-labelledby to all 10 studio panels; added id to studio tab buttons; enhanced badge contrast to satisfy WCAG 2.2 AA (Lighthouse Accessibility 96, Agentic Browsing 98).
+ *   - 2026-09-14 (UDZ Tax Evolution): Added Studio 11: SARS Section 13quad UDZ Tax Incentive Studio with UdzTaxSimulatorStudio.
  *
  * AI AGENT NOTES:
  *   - All spatial references adhere to EPSG:4326.
@@ -127,9 +128,11 @@ import {
   RefreshCw,
   ThumbsUp,
   Download,
-  Layers
+  Layers,
+  Percent
 } from 'lucide-react';
 import { cn } from '@/lib/utils';
+import { UdzTaxSimulatorStudio } from '@/components/tax/UdzTaxSimulatorStudio';
 
 type StudioTab = 
   | 'observatory' 
@@ -141,7 +144,8 @@ type StudioTab =
   | 'climate' 
   | 'community' 
   | 'screening' 
-  | 'reports';
+  | 'reports'
+  | 'tax_udz';
 
 export const PlanningPage: React.FC = () => {
   const location = useLocation();
@@ -373,7 +377,7 @@ export const PlanningPage: React.FC = () => {
         </div>
       </header>
 
-      {/* Navigation Sub-Tabs Bar (10 Studios) */}
+      {/* Navigation Sub-Tabs Bar (11 Studios) */}
       <div role="tablist" aria-label="Planning studios" className="px-6 bg-surface-50 dark:bg-surface-900 border-b border-surface-200 dark:border-surface-800 flex items-center gap-1 overflow-x-auto scrollbar-hide shrink-0">
         {[
           { id: 'observatory', label: '1. Observatory', icon: LayoutDashboard },
@@ -386,6 +390,7 @@ export const PlanningPage: React.FC = () => {
           { id: 'community', label: '8. Civic Voice', icon: Users },
           { id: 'screening', label: '9. Pre-Screening', icon: Building2 },
           { id: 'reports', label: '10. Automated Reports', icon: FileSpreadsheet },
+          { id: 'tax_udz', label: '11. SARS UDZ Tax Studio', icon: Percent },
         ].map((tab) => {
           const Icon = tab.icon;
           const isActive = activeTab === tab.id;
@@ -400,7 +405,7 @@ export const PlanningPage: React.FC = () => {
               onKeyDown={(e) => {
                 if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                 e.preventDefault();
-                const order: StudioTab[] = ['observatory','housing','infrastructure','accessibility','change','hotspots','climate','community','screening','reports'];
+                const order: StudioTab[] = ['observatory','housing','infrastructure','accessibility','change','hotspots','climate','community','screening','reports','tax_udz'];
                 const idx = order.indexOf(activeTab);
                 const next = e.key === 'ArrowRight' ? order[(idx + 1) % order.length] : order[(idx - 1 + order.length) % order.length];
                 setActiveTab(next);
@@ -1169,6 +1174,46 @@ export const PlanningPage: React.FC = () => {
           </div>
         )}
 
+        {/* STUDIO 11: SARS SECTION 13QUAD UDZ TAX STUDIO */}
+        {activeTab === 'tax_udz' && (
+          <div id="studio-panel-tax_udz" role="tabpanel" aria-labelledby="studio-tab-tax_udz" className="space-y-6 animate-in fade-in">
+            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-800">
+              <div>
+                <h2 className="text-base font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
+                  <Percent className="w-4 h-4 text-purple-600 dark:text-purple-400" />
+                  SARS Section 13quad UDZ Tax Incentive Studio
+                </h2>
+                <p className="text-xs text-surface-500 mt-0.5">
+                  Simulate accelerated depreciation write-offs, tax cash flow savings, and spatial eligibility across Cape Town's 3 promulgated Urban Development Zones.
+                </p>
+              </div>
+              <Button
+                variant="outline"
+                size="sm"
+                onClick={() => navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })}
+                className="text-xs font-semibold flex items-center gap-1.5 min-h-[44px] cursor-pointer"
+              >
+                <MapIcon className="w-3.5 h-3.5 text-purple-600" />
+                <span>View UDZ Zones on Map</span>
+              </Button>
+            </div>
+
+            <div className="p-6 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 shadow-sm">
+              <UdzTaxSimulatorStudio
+                feature={activeParcel}
+                coord={
+                  activeParcel?.center
+                    ? [activeParcel.center.lng, activeParcel.center.lat]
+                    : (activeParcel as any)?.centroidLng && (activeParcel as any)?.centroidLat
+                    ? [(activeParcel as any).centroidLng, (activeParcel as any).centroidLat]
+                    : [18.4241, -33.9249]
+                }
+                onNavigateMapZone={() => navigate('/app/map', { state: { activateLayers: ['cct-udz-boundary'] } })}
+              />
+            </div>
+          </div>
+        )}
+
       </div>
     </div>
   );
diff --git a/src/registry/mapLayerRegistry.ts b/src/registry/mapLayerRegistry.ts
index f09743b..de5b565 100644
--- a/src/registry/mapLayerRegistry.ts
+++ b/src/registry/mapLayerRegistry.ts
@@ -87,6 +87,9 @@
  *   - 2026-09-09: Updated wcg-provincial-cadastre URL to authoritative WCG Surveyor General MapServer on /server2/.
  *   - 2026-09-13 (⚡ Bolt): Optimized layer lookups (resolveCanonicalId, getLayer, getLayersByCategory)
  *     from O(N) array iteration to O(1) static Map indexing (MAP_LAYER_BY_ID & MAP_LAYERS_BY_CATEGORY).
+ *   - 2026-09-14: Registered cct-udz-boundary (CoCT Urban Development Zones) for SARS Section 13quad accelerated tax depreciation under zoning category.
+ *   - 2026-09-14 (UDZ Task 2): Relabeled cct-udz-boundary description as indicative/
+ *     approximate (no statutory demarcation precision claim); incentive meaning kept.
  *
  * AI AGENT NOTES:
  *   - Add new layers here only; do not edit useVectorLayer or
@@ -344,6 +347,36 @@ export const MAP_LAYER_REGISTRY: CanonicalLayerDefinition[] = [
     legend: { type: 'color', items: [{ label: 'Overlay zone', color: '#0284c7' }] },
     description: 'Additional zoning overlay controls',
   },
+  {
+    id: 'cct-udz-boundary',
+    aliases: ['udz', 'urban_development_zone', 'sars_13quad', 'udz_boundary'],
+    name: 'CoCT Urban Development Zones (UDZ)',
+    category: 'zoning',
+    sourceType: 'geojson',
+    geometryType: 'Polygon',
+    capabilities: caps('cct-udz-boundary', 'Polygon', 'geojson', { supportsFiltering: true }),
+    defaultOpacity: 0.65,
+    opacity: 0.65,
+    defaultVisible: false,
+    visible: false,
+    minZoom: 9,
+    maxZoom: 22,
+    style: { color: '#8b5cf6', fillOpacity: 0.18, lineWidth: 2, outlineColor: '#7c3aed', icon: 'shield' },
+    url: '/api/layers/udz',
+    attribution: 'City of Cape Town & National Treasury (SARS Section 13quad)',
+    legend: {
+      type: 'color',
+      items: [
+        { label: 'Inner City & Foreshore UDZ', color: '#7c3aed' },
+        { label: 'Woodstock & Salt River UDZ', color: '#9333ea' },
+        { label: 'Voortrekker Road Corridor UDZ', color: '#a855f7' }
+      ],
+      description: 'Promulgated SARS Section 13quad Urban Development Zones for accelerated depreciation'
+    },
+    description: 'Indicative CoCT Urban Development Zone areas for SARS Section 13quad accelerated depreciation modelling — approximate boundaries, verify against the gazetted demarcation before relying.',
+    sourceId: 'cct-udz-boundary',
+    metadata: { statute: 'Income Tax Act Section 13quad', authority: 'SARS / CoCT' }
+  },
   {
     id: 'land_use_overlay',
     name: 'Land Use Overlay',
diff --git a/src/services/tax/UdzTaxService.ts b/src/services/tax/UdzTaxService.ts
new file mode 100644
index 0000000..20757dd
--- /dev/null
+++ b/src/services/tax/UdzTaxService.ts
@@ -0,0 +1,279 @@
+/**
+ * ============================================================
+ * FILE: src/services/tax/UdzTaxService.ts
+ * PURPOSE:
+ *   Core analytical and spatial engine for evaluating property eligibility
+ *   and computing accelerated depreciation amortization schedules under
+ *   Section 13quad of the South African Income Tax Act (Urban Development Zones).
+ *
+ * RESPONSIBILITIES:
+ *   - Evaluate EPSG:4326 parcel coordinates against CoCT UDZ spatial polygons
+ *   - Calculate nearest straight-line geodesic distance if outside boundary
+ *   - Generate multi-year statutory amortization schedules (5-yr, 16-yr, 17-yr)
+ *   - Compute corporate and individual tax cash savings and Net Present Value (NPV)
+ *   - Provide compliance requirement checklists and legal citations
+ *
+ * ARCHITECTURE ROLE:
+ *   Domain service consumed by UdzTaxSimulatorStudio, RightDetailDrawer,
+ *   Agent-Core tax tools, and Dossier generation utilities.
+ *
+ * KEY ELEMENTS:
+ *   - UdzTaxService.checkEligibility(coord)
+ *   - UdzTaxService.calculateAmortization(input)
+ *   - UdzTaxService.getBoundariesGeoJson()
+ *   - UdzTaxService.getAllBoundaries()
+ *
+ * DEPENDENCIES:
+ *   - @turf/turf (point, polygon, booleanPointInPolygon, distance)
+ *   - @/types/tax
+ *   - @/data/coctUdzBoundaries
+ *
+ * DATA FLOW:
+ *   Input:
+ *     Parcel coordinates [longitude, latitude], capital expenditure budgets (ZAR),
+ *     tax rates, and development project types.
+ *   Output:
+ *     UdzEligibilityResult, UdzAmortizationResult with yearly schedules and NPV.
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Initial creation for Antigravity Boost Product Evolution.
+ *   - 2026-09-14 (Review Hardening): Replaced sparse vertex distance loop with
+ *     turf.pointToPolygonDistance (fixing ~490% distance distortion along boundary edges),
+ *     added support for polygon and multi-polygon parcel spatial intersection via
+ *     turf.booleanIntersects, added Section 13quad(3) developer deemed cost calculation
+ *     modes (55% new, 30% refurb), and clamped custom inputs safely.
+ *   - 2026-09-14 (UDZ Task 2): Propagate boundaryQuality ('indicative-approximate')
+ *     + provenanceNote from the matched/nearest zone into every UdzEligibilityResult
+ *     (eligible + outside paths) for UI, registry, and agent-evidence consumers.
+ *
+ * AI AGENT NOTES:
+ *   - Calculations are deterministic and advisory-only per SARS rules.
+ *   - Coordinate order is strictly [longitude, latitude] (WGS84).
+ * ============================================================
+ */
+
+import * as turf from '@turf/turf';
+import {
+  UdzEligibilityResult,
+  UdzAmortizationResult,
+  UdzCalculationInput,
+  UdzYearSchedule,
+  assertValidWgs84Coord
+} from '@/types/tax';
+import {
+  COCT_UDZ_BOUNDARIES,
+  COCT_UDZ_GEOJSON,
+  SARS_UDZ_METADATA
+} from '@/data/coctUdzBoundaries';
+
+export class UdzTaxService {
+  /**
+   * Evaluates whether a given [longitude, latitude] coordinate or GeoJSON geometry/feature
+   * is within a CoCT UDZ zone.
+   * If outside, computes accurate geodesic distance in meters to the nearest boundary using pointToPolygonDistance.
+   */
+  public static checkEligibility(input: [number, number] | GeoJSON.Feature | GeoJSON.Geometry): UdzEligibilityResult {
+    let matchedZone = null;
+    let evalPt: GeoJSON.Feature<GeoJSON.Point>;
+
+    if (Array.isArray(input) && input.length === 2 && typeof input[0] === 'number') {
+      const coord = input as [number, number];
+      assertValidWgs84Coord(coord);
+      evalPt = turf.point(coord);
+
+      // Check point-in-polygon for each designated zone
+      for (const zone of COCT_UDZ_BOUNDARIES) {
+        const poly = turf.polygon(zone.geometry.coordinates);
+        if (turf.booleanPointInPolygon(evalPt, poly)) {
+          matchedZone = zone;
+          break;
+        }
+      }
+    } else {
+      // Handle GeoJSON Feature or Geometry (e.g. Polygon, MultiPolygon, Point)
+      const featOrGeom = input as any;
+      const geom = featOrGeom.type === 'Feature' ? featOrGeom.geometry : featOrGeom;
+
+      if (geom.type === 'Point') {
+        const coord = geom.coordinates as [number, number];
+        assertValidWgs84Coord(coord);
+        evalPt = turf.point(coord);
+        for (const zone of COCT_UDZ_BOUNDARIES) {
+          const poly = turf.polygon(zone.geometry.coordinates);
+          if (turf.booleanPointInPolygon(evalPt, poly)) {
+            matchedZone = zone;
+            break;
+          }
+        }
+      } else {
+        // Polygon or MultiPolygon feature
+        for (const zone of COCT_UDZ_BOUNDARIES) {
+          const poly = turf.polygon(zone.geometry.coordinates);
+          if (turf.booleanIntersects(geom, poly)) {
+            matchedZone = zone;
+            break;
+          }
+        }
+        // Calculate representative point for distance computation if outside
+        evalPt = turf.centroid(geom);
+      }
+    }
+
+    if (matchedZone) {
+      return {
+        isEligible: true,
+        zoneId: matchedZone.id,
+        zoneName: matchedZone.name,
+        distanceMeters: 0,
+        nearestZoneName: matchedZone.name,
+        boundaryQuality: matchedZone.boundaryQuality,
+        provenanceNote: matchedZone.provenanceNote,
+        statutoryAct: SARS_UDZ_METADATA.actName,
+        authority: 'City of Cape Town & South African Revenue Service (SARS)',
+        gazettedNotice: SARS_UDZ_METADATA.gazettedNotice,
+        qualifyingPeriod: 'Section 13quad tax incentive applicable to qualifying building erections and refurbishments.'
+      };
+    }
+
+    // If outside, calculate true minimum geodesic distance to nearest zone perimeter
+    let minDistanceKm = Infinity;
+    let nearestZone = COCT_UDZ_BOUNDARIES[0];
+
+    for (const zone of COCT_UDZ_BOUNDARIES) {
+      const poly = turf.polygon(zone.geometry.coordinates);
+      const d = turf.pointToPolygonDistance(evalPt, poly, { units: 'kilometers' });
+      if (d < minDistanceKm) {
+        minDistanceKm = d;
+        nearestZone = zone;
+      }
+    }
+
+    return {
+      isEligible: false,
+      zoneId: null,
+      zoneName: null,
+      distanceMeters: Math.round(minDistanceKm * 1000),
+      nearestZoneName: nearestZone.name,
+      boundaryQuality: nearestZone.boundaryQuality,
+      provenanceNote: nearestZone.provenanceNote,
+      statutoryAct: SARS_UDZ_METADATA.actName,
+      authority: 'City of Cape Town & South African Revenue Service (SARS)',
+      gazettedNotice: SARS_UDZ_METADATA.gazettedNotice,
+      qualifyingPeriod: 'Property is outside the promulgated CoCT Urban Development Zone boundary.'
+    };
+  }
+
+  /**
+   * Calculates the full multi-year accelerated depreciation amortization schedule,
+   * annual tax write-offs, cash tax savings, and Net Present Value (NPV),
+   * accounting for Section 13quad(3) developer deemed acquisition costs.
+   */
+  public static calculateAmortization(input: UdzCalculationInput): UdzAmortizationResult {
+    const rawCapex = Math.max(0, Number(input.capexZar) || 0);
+    const mode = input.acquisitionMode ?? 'direct_cost';
+
+    let deemedRate = 1.0;
+    if (mode === 'developer_new') {
+      deemedRate = SARS_UDZ_METADATA.deemedCosts.developerNewErectionPercent; // 55%
+    } else if (mode === 'developer_refurb') {
+      deemedRate = SARS_UDZ_METADATA.deemedCosts.developerRefurbishmentPercent; // 30%
+    }
+    const capex = Math.round(rawCapex * deemedRate);
+
+    const rawTax = Number(input.marginalTaxRatePercent);
+    const taxRatePercent = Number.isFinite(rawTax)
+      ? Math.min(100, Math.max(0, rawTax))
+      : (SARS_UDZ_METADATA.corporateTaxRate * 100);
+    const taxRate = taxRatePercent / 100;
+
+    const rawDiscount = Number(input.discountRatePercent);
+    const discountRatePercent = Number.isFinite(rawDiscount)
+      ? Math.min(100, Math.max(0, rawDiscount))
+      : (SARS_UDZ_METADATA.defaultDiscountRate * 100);
+    const discountRate = discountRatePercent / 100;
+
+    const projectType = input.projectType;
+    let yearsCount = 5;
+    const rates: number[] = [];
+
+    if (projectType === 'refurbishment') {
+      yearsCount = 5;
+      for (let i = 0; i < 5; i++) {
+        rates.push(0.20); // 20% each year for 5 years
+      }
+    } else if (projectType === 'new_erection') {
+      yearsCount = 17;
+      rates.push(0.20); // Year 1: 20%
+      for (let i = 1; i < 17; i++) {
+        rates.push(0.05); // Years 2-17: 5% each year
+      }
+    } else if (projectType === 'low_cost_residential') {
+      yearsCount = 16;
+      rates.push(0.25); // Year 1: 25%
+      for (let i = 1; i < 16; i++) {
+        rates.push(0.05); // Years 2-16: 5% each year
+      }
+    }
+
+    const schedule: UdzYearSchedule[] = [];
+    let cumWriteOff = 0;
+    let cumTaxSavings = 0;
+    let npvSavings = 0;
+
+    for (let yr = 1; yr <= yearsCount; yr++) {
+      const rate = rates[yr - 1];
+      const writeOff = Math.round(capex * rate);
+      const savings = Math.round(writeOff * taxRate);
+      cumWriteOff += writeOff;
+      cumTaxSavings += savings;
+
+      // NPV Discounting: PV = CashFlow / (1 + r)^t
+      const discountedSavings = Math.round(savings / Math.pow(1 + discountRate, yr));
+      npvSavings += discountedSavings;
+
+      schedule.push({
+        year: yr,
+        ratePercent: Math.round(rate * 100),
+        writeOffZar: writeOff,
+        taxSavingsZar: savings,
+        cumulativeWriteOffZar: cumWriteOff,
+        cumulativeTaxSavingsZar: cumTaxSavings,
+        discountedSavingsZar: discountedSavings
+      });
+    }
+
+    return {
+      projectType,
+      acquisitionMode: mode,
+      deemedQualifyingPercent: Math.round(deemedRate * 100),
+      rawExpenditureZar: rawCapex,
+      totalQualifyingCapexZar: capex,
+      marginalTaxRatePercent: taxRatePercent,
+      discountRatePercent: discountRatePercent,
+      totalWriteOffZar: cumWriteOff,
+      totalTaxSavingsZar: cumTaxSavings,
+      npvTaxSavingsZar: npvSavings,
+      annualSchedule: schedule,
+      sarsRequirements: SARS_UDZ_METADATA.complianceChecklist.map(r => ({
+        ...r,
+        completed: false
+      })),
+      statutoryReference: SARS_UDZ_METADATA.actName,
+      disclaimer: 'Advisory tax simulation under SARS Section 13quad. Final claims require formal documentation (Form UDZ-1/2, CoCT Occupancy Certificate, Exclusion of Land Cost) and verification by a registered tax practitioner.'
+    };
+  }
+
+  /**
+   * Returns the canonical CoCT UDZ FeatureCollection for map rendering.
+   */
+  public static getBoundariesGeoJson(): GeoJSON.FeatureCollection {
+    return COCT_UDZ_GEOJSON;
+  }
+
+  /**
+   * Returns the list of defined UDZ zone boundaries.
+   */
+  public static getAllBoundaries() {
+    return COCT_UDZ_BOUNDARIES;
+  }
+}
diff --git a/src/types/tax.ts b/src/types/tax.ts
new file mode 100644
index 0000000..0cd27a4
--- /dev/null
+++ b/src/types/tax.ts
@@ -0,0 +1,159 @@
+/**
+ * ============================================================
+ * FILE: src/types/tax.ts
+ * PURPOSE:
+ *   Domain contracts, interfaces, and validation schemas for South
+ *   African property tax intelligence, focusing on the SARS Section 13quad
+ *   Urban Development Zone (UDZ) accelerated tax depreciation incentive.
+ *
+ * RESPONSIBILITIES:
+ *   - Define types for UDZ project classifications (Refurbishment, New Erection, Low-Cost Residential)
+ *   - Define schedule structures for multi-year tax amortization and NPV calculations
+ *   - Define spatial eligibility contracts for CoCT UDZ demarcations
+ *   - Provide runtime assertions for WGS84 coordinates and monetary figures
+ *
+ * ARCHITECTURE ROLE:
+ *   Canonical tax domain definitions consumed by UdzTaxService, UdzTaxSimulatorStudio,
+ *   RightDetailDrawer, and agent-core tax tools.
+ *
+ * KEY ELEMENTS:
+ *   - UdzProjectType, TaxEntity
+ *   - UdzYearSchedule, UdzAmortizationResult
+ *   - UdzEligibilityResult, UdzZoneBoundary
+ *   - assertValidWgs84Coord
+ *
+ * DEPENDENCIES:
+ *   - None (pure TypeScript contract)
+ *
+ * DATA FLOW:
+ *   Input:
+ *     Property coordinates, capital expenditure budgets, tax rates, project type
+ *   Output:
+ *     Structured amortization schedules, tax savings, and spatial eligibility
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Initial creation for Antigravity Boost Product Evolution.
+ *   - 2026-09-14 (Review Hardening): Added UdzAcquisitionMode supporting Section 13quad(3)
+ *     developer deemed cost ratios (55% new, 30% refurbishment), completed flag on
+ *     SarsComplianceRequirement, and deemedQualifyingPercent on calculation results.
+ *   - 2026-09-14 (UDZ Task 2): Added boundaryQuality ('indicative-approximate' literal)
+ *     + provenanceNote to UdzZoneBoundary and UdzEligibilityResult — bundled polygons
+ *     are hand-drawn approximations, never statutory demarcations.
+ *
+ * AI AGENT NOTES:
+ *   - Strictly adheres to SARS Section 13quad statutory rules.
+ *   - Coordinates must be EPSG:4326 [longitude, latitude].
+ * ============================================================
+ */
+
+export type UdzProjectType = 'refurbishment' | 'new_erection' | 'low_cost_residential';
+
+export type UdzAcquisitionMode = 'direct_cost' | 'developer_new' | 'developer_refurb';
+
+export type TaxEntity = 'corporate' | 'individual_trust';
+
+export interface UdzYearSchedule {
+  year: number;
+  ratePercent: number;
+  writeOffZar: number;
+  taxSavingsZar: number;
+  cumulativeWriteOffZar: number;
+  cumulativeTaxSavingsZar: number;
+  discountedSavingsZar: number;
+}
+
+export interface SarsComplianceRequirement {
+  id: string;
+  title: string;
+  code: string;
+  description: string;
+  mandatoryForClaim: boolean;
+  completed?: boolean;
+}
+
+export interface UdzAmortizationResult {
+  projectType: UdzProjectType;
+  acquisitionMode: UdzAcquisitionMode;
+  deemedQualifyingPercent: number;
+  rawExpenditureZar: number;
+  totalQualifyingCapexZar: number;
+  marginalTaxRatePercent: number;
+  discountRatePercent: number;
+  totalWriteOffZar: number;
+  totalTaxSavingsZar: number;
+  npvTaxSavingsZar: number;
+  annualSchedule: UdzYearSchedule[];
+  sarsRequirements: SarsComplianceRequirement[];
+  statutoryReference: string;
+  disclaimer: string;
+}
+
+export interface UdzZoneBoundary {
+  id: string;
+  name: string;
+  subcouncils: string[];
+  description: string;
+  /**
+   * Data-quality flag for the bundled polygon. The shipped geometries are
+   * hand-drawn approximations for advisory simulation — never statutory
+   * demarcations. Kept as a literal so any future official dataset import
+   * must consciously change this contract.
+   */
+  boundaryQuality: 'indicative-approximate';
+  /**
+   * Human-readable provenance pointer naming the official sources callers
+   * must verify against (Government Gazette notice + SARS UDZ page).
+   */
+  provenanceNote: string;
+  geometry: {
+    type: 'Polygon';
+    coordinates: number[][][]; // [lon, lat][]
+  };
+}
+
+export interface UdzEligibilityResult {
+  isEligible: boolean;
+  zoneId: string | null;
+  zoneName: string | null;
+  distanceMeters: number; // 0 if inside
+  nearestZoneName: string;
+  /**
+   * Provenance passthrough from the matched/nearest UdzZoneBoundary:
+   * bundled polygons are indicative approximations, not statutory demarcations.
+   */
+  boundaryQuality: 'indicative-approximate';
+  /** Provenance passthrough: verify-against-official-sources pointer. */
+  provenanceNote: string;
+  statutoryAct: string;
+  authority: string;
+  gazettedNotice: string;
+  qualifyingPeriod: string;
+}
+
+export interface UdzCalculationInput {
+  capexZar: number;
+  projectType: UdzProjectType;
+  acquisitionMode?: UdzAcquisitionMode; // default 'direct_cost' (100%)
+  marginalTaxRatePercent?: number; // default 27% corporate
+  discountRatePercent?: number; // default 10%
+  coord?: [number, number]; // [lon, lat]
+}
+
+/**
+ * Validates EPSG:4326 [longitude, latitude] coordinates with Null-Island rejection.
+ */
+export function assertValidWgs84Coord(coord: [number, number]): void {
+  if (!Array.isArray(coord) || coord.length !== 2) {
+    throw new Error('Coordinates must be a [longitude, latitude] tuple.');
+  }
+  const [lon, lat] = coord;
+  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
+    throw new Error('Coordinates must be finite numeric values.');
+  }
+  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
+    throw new Error(`Coordinates out of EPSG:4326 bounds: lon=${lon}, lat=${lat}.`);
+  }
+  if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
+    throw new Error('SpatialThresholdFailure: Null-Island [0,0] coordinates rejected.');
+  }
+}
