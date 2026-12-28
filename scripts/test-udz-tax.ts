/**
 * ============================================================
 * FILE: scripts/test-udz-tax.ts
 * PURPOSE:
 *   Comprehensive test suite validating SARS Section 13quad UDZ
 *   spatial demarcations, tax amortization calculations, NPV math,
 *   coordinate boundary assertions, compliance requirements, and
 *   agent-core tool and deterministic planner intent resolution.
 *
 * RESPONSIBILITIES:
 *   - Validate Null-Island [0,0] and coordinate bounding assertions
 *   - Test point-in-polygon resolution for CoCT UDZ nodes (CBD, Woodstock, Retreat)
 *   - Verify SARS Section 13quad multi-year amortization schedules and NPV
 *   - Verify statutory compliance requirement checklists
 *   - Test agent-core tool execution and deterministic planner intent classification
 *
 * ARCHITECTURE ROLE:
 *   Regression test script executed via tsx:
 *     npx tsx scripts/test-udz-tax.ts
 *
 * KEY ELEMENTS:
 *   - 8 test suites covering spatial, financial, statutory, GIS, provenance,
 *     agent contracts, and planner NL extraction
 *
 * DEPENDENCIES:
 *   - ../src/services/tax/UdzTaxService
 *   - ../src/agent-core/tools/taxUdzSimulator
 *   - ../src/agent-core/planner/deterministicPlanner
 *
 * DATA FLOW:
 *   Input: Test coordinates, capital expenditure amounts, project types, NL queries
 *   Output: Console assertions and exit code (0 on pass, 1 on failure)
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created and expanded for Antigravity Boost Product Evolution.
 *   - 2026-09-14 (UDZ Task 2): Appended section 7 — every zone carries
 *     boundaryQuality 'indicative-approximate' + non-empty provenanceNote;
 *     checkEligibility propagates both fields on inside + outside paths.
 *   - 2026-11-11 (S13quat Schedule Correction): Rewrote Case B assertions to the
 *     s13quat(3)(a) new-erection schedule (20% + 8% x 10 = 11 years; previously
 *     asserted 20% + 5% x 16 = 17) and Case C assertions to the s13quat(3A)(a)
 *     low-cost residential schedule (25% + 13% x 5 + 10% = 7 years; previously
 *     asserted 25% + 5% x 15 = 16).
 *   - 2026-09-14 (UDZ Task 3): Appended section 8 — extractTaxInputs capex /
 *     project-type extraction cases + plan() end-to-end tax input wiring.
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 [longitude, latitude] coordinate convention enforced.
 * ============================================================
 */

import { UdzTaxService } from '../src/services/tax/UdzTaxService';
import { createTaxUdzSimulatorTool } from '../src/agent-core/tools/taxUdzSimulator';
import { classifyIntent, extractTaxInputs, plan } from '../src/agent-core/planner/deterministicPlanner';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✓ [PASS] ${message}`);
    passed++;
  } else {
    console.error(`  ✗ [FAIL] ${message}`);
    failed++;
  }
}

console.log('====================================================');
console.log('🧪 RUNNING SARS SECTION 13QUAD UDZ TAX TEST SUITE');
console.log('====================================================\n');

// 1. Coordinate Invariants & Null-Island [0,0] Guards
console.log('--- 1. Spatial Invariants & Coordinate Guardrails ---');
try {
  UdzTaxService.checkEligibility([0, 0]);
  assert(false, 'Expected Null-Island [0,0] to be rejected');
} catch (err: any) {
  assert(err.message.includes('Null-Island'), 'Strictly rejects Null-Island [0,0] coordinates');
}

try {
  UdzTaxService.checkEligibility([200, -33.92]);
  assert(false, 'Expected out-of-bounds longitude to be rejected');
} catch (err: any) {
  assert(err.message.includes('out of EPSG:4326 bounds'), 'Rejects out-of-bounds longitude');
}

// 2. CoCT UDZ Point-in-Polygon Tests
console.log('\n--- 2. CoCT UDZ Spatial Demarcation & Eligibility ---');
// Cape Town CBD (Adderley St / Strand St area)
const cbdResult = UdzTaxService.checkEligibility([18.4241, -33.9249]);
assert(cbdResult.isEligible === true, 'Cape Town CBD [18.4241, -33.9249] is inside UDZ');
assert(cbdResult.zoneName === 'Cape Town Inner City & Foreshore UDZ', 'CBD matches Inner City & Foreshore zone');
assert(cbdResult.distanceMeters === 0, 'CBD distance to boundary is 0 meters');

// Woodstock / Albert Road corridor
const woodstockResult = UdzTaxService.checkEligibility([18.4500, -33.9300]);
assert(woodstockResult.isEligible === true, 'Woodstock [18.4500, -33.9300] is inside UDZ');
assert(woodstockResult.zoneName === 'Woodstock & Salt River Corridor UDZ', 'Woodstock matches Woodstock & Salt River zone');

// Retreat / Cafda Village (5 Retreat Road) - Must be outside
const retreatResult = UdzTaxService.checkEligibility([18.4720, -34.0580]);
assert(retreatResult.isEligible === false, '5 Retreat Road [18.4720, -34.0580] is outside UDZ');
assert(retreatResult.distanceMeters > 10000, `Retreat distance to nearest UDZ is >10km (got ${retreatResult.distanceMeters}m)`);
assert(retreatResult.nearestZoneName.length > 0, 'Identifies nearest UDZ zone for outside properties');

// 3. SARS Section 13quad Amortization Calculations
console.log('\n--- 3. SARS Section 13quad Amortization Calculations ---');

// Case A: Building Refurbishment (R10,000,000 Capex, Corporate 27%, 10% discount)
const refurbCalc = UdzTaxService.calculateAmortization({
  capexZar: 10000000,
  projectType: 'refurbishment',
  marginalTaxRatePercent: 27,
  discountRatePercent: 10
});

assert(refurbCalc.projectType === 'refurbishment', 'Refurbishment project type preserved');
assert(refurbCalc.annualSchedule.length === 5, 'Refurbishment schedule has exactly 5 annual tranches');
assert(refurbCalc.totalWriteOffZar === 10000000, 'Total write-off equals 100% of Capex (R10,000,000)');
assert(refurbCalc.totalTaxSavingsZar === 2700000, 'Total tax cash savings is R2,700,000 (27% of R10m)');
assert(refurbCalc.annualSchedule[0].ratePercent === 20, 'Year 1 write-off rate is 20%');
assert(refurbCalc.annualSchedule[0].writeOffZar === 2000000, 'Year 1 write-off is R2,000,000');
assert(refurbCalc.annualSchedule[0].taxSavingsZar === 540000, 'Year 1 tax savings is R540,000 (27% of R2m)');
assert(refurbCalc.annualSchedule[4].cumulativeWriteOffZar === 10000000, 'Year 5 cumulative write-off is R10,000,000');
assert(refurbCalc.npvTaxSavingsZar > 0 && refurbCalc.npvTaxSavingsZar < refurbCalc.totalTaxSavingsZar, `NPV of tax savings discounted properly (got R${refurbCalc.npvTaxSavingsZar.toLocaleString()})`);

// Case B: New Building Erection (R50,000,000 Capex, Corporate 27%)
const newErectionCalc = UdzTaxService.calculateAmortization({
  capexZar: 50000000,
  projectType: 'new_erection',
  marginalTaxRatePercent: 27,
  discountRatePercent: 10
});

// Income Tax Act s13quat(3)(a): new erection — 20% in the year brought into use, then 8% in each of the 10 succeeding years (11-year schedule).
assert(newErectionCalc.annualSchedule.length === 11, 'New erection schedule has exactly 11 annual tranches');
assert(newErectionCalc.annualSchedule[0].ratePercent === 20, 'Year 1 write-off rate is 20% (R10,000,000)');
assert(newErectionCalc.annualSchedule[1].ratePercent === 8, 'Year 2 write-off rate is 8% (R4,000,000)');
assert(newErectionCalc.annualSchedule[10].ratePercent === 8, 'Year 11 (final) write-off rate is 8%');
assert(newErectionCalc.totalWriteOffZar === 50000000, 'Total write-off equals 100% of Capex (R50,000,000)');
assert(newErectionCalc.totalTaxSavingsZar === 13500000, 'Total tax savings equals R13,500,000 (27% of R50m)');

// Case C: Low-Cost Residential Units (R20,000,000 Capex, 45% Individual Trust)
const lowCostCalc = UdzTaxService.calculateAmortization({
  capexZar: 20000000,
  projectType: 'low_cost_residential',
  marginalTaxRatePercent: 45,
  discountRatePercent: 10
});

// Income Tax Act s13quat(3A)(a): low-cost residential — 25% in year 1, then 13% in each of the 5 succeeding years, then 10% in the following year (7-year schedule).
assert(lowCostCalc.annualSchedule.length === 7, 'Low-cost residential schedule has exactly 7 annual tranches');
assert(lowCostCalc.annualSchedule[0].ratePercent === 25, 'Year 1 write-off rate is 25% (R5,000,000)');
assert(lowCostCalc.annualSchedule[1].ratePercent === 13, 'Year 2 write-off rate is 13% (R2,600,000)');
assert(lowCostCalc.annualSchedule[5].ratePercent === 13, 'Year 6 (final 13% year) write-off rate is 13%');
assert(lowCostCalc.annualSchedule[6].ratePercent === 10, 'Year 7 (final) write-off rate is 10% (R2,000,000)');
assert(lowCostCalc.totalWriteOffZar === 20000000, 'Total write-off equals R20,000,000');
assert(lowCostCalc.totalTaxSavingsZar === 9000000, 'Total tax savings equals R9,000,000 (45% of R20m)');

// Case D: Developer Purchase New Erection (§13quad(3)(a) - 55% deemed capex)
const devNewCalc = UdzTaxService.calculateAmortization({
  capexZar: 100000000, // R100m purchase price
  projectType: 'new_erection',
  acquisitionMode: 'developer_new',
  marginalTaxRatePercent: 27,
  discountRatePercent: 10
});
assert(devNewCalc.acquisitionMode === 'developer_new', 'Developer new acquisition mode preserved');
assert(devNewCalc.deemedQualifyingPercent === 55, 'Deemed qualifying ratio is 55%');
assert(devNewCalc.rawExpenditureZar === 100000000, 'Raw expenditure recorded as R100,000,000');
assert(devNewCalc.totalQualifyingCapexZar === 55000000, 'Qualifying capex is R55,000,000 (55% of R100m)');
assert(devNewCalc.totalTaxSavingsZar === 14850000, 'Total tax savings is R14,850,000 (27% of R55m)');

// Case E: Developer Purchase Refurbished Unit (§13quad(3)(b) - 30% deemed capex)
const devRefurbCalc = UdzTaxService.calculateAmortization({
  capexZar: 10000000, // R10m purchase price
  projectType: 'refurbishment',
  acquisitionMode: 'developer_refurb',
  marginalTaxRatePercent: 27,
  discountRatePercent: 10
});
assert(devRefurbCalc.acquisitionMode === 'developer_refurb', 'Developer refurb acquisition mode preserved');
assert(devRefurbCalc.deemedQualifyingPercent === 30, 'Deemed qualifying ratio is 30%');
assert(devRefurbCalc.totalQualifyingCapexZar === 3000000, 'Qualifying capex is R3,000,000 (30% of R10m)');

// Case F: Robustness & Edge Inputs
const zeroCalc = UdzTaxService.calculateAmortization({
  capexZar: 0,
  projectType: 'refurbishment'
});
assert(zeroCalc.totalQualifyingCapexZar === 0, 'Zero capex yields 0 qualifying capex');
assert(zeroCalc.totalTaxSavingsZar === 0, 'Zero capex yields 0 tax savings');

const negativeCalc = UdzTaxService.calculateAmortization({
  capexZar: -5000000,
  projectType: 'refurbishment'
});
assert(negativeCalc.totalQualifyingCapexZar === 0, 'Negative capex safely clamped to 0');

const zeroTaxCalc = UdzTaxService.calculateAmortization({
  capexZar: 10000000,
  projectType: 'refurbishment',
  marginalTaxRatePercent: 0
});
assert(zeroTaxCalc.marginalTaxRatePercent === 0, 'Zero tax rate preserved without fallback to 27%');
assert(zeroTaxCalc.totalTaxSavingsZar === 0, 'Zero tax rate yields 0 cash tax savings');

// Spatial Point-to-Polygon Distance Accuracy Check
const voortrekkerPointResult = UdzTaxService.checkEligibility([18.5500, -33.9000]);
assert(voortrekkerPointResult.isEligible === false, 'Point north of Voortrekker Road is outside zone');
assert(
  voortrekkerPointResult.distanceMeters > 500 && voortrekkerPointResult.distanceMeters < 650,
  `Accurate geodesic pointToPolygon distance to Voortrekker Road edge (~568m, got ${voortrekkerPointResult.distanceMeters}m)`
);

// Polygon Parcel Geometry Intersection Check
const overlappingParcel: GeoJSON.Feature<GeoJSON.Polygon> = {
  type: 'Feature',
  properties: { erfNumber: '99999' },
  geometry: {
    type: 'Polygon',
    coordinates: [[
      [18.4200, -33.9200],
      [18.4300, -33.9200],
      [18.4300, -33.9300],
      [18.4200, -33.9300],
      [18.4200, -33.9200]
    ]]
  }
};
const polygonEligibility = UdzTaxService.checkEligibility(overlappingParcel);
assert(polygonEligibility.isEligible === true, 'Polygon parcel overlapping UDZ evaluates as eligible via booleanIntersects');
assert(polygonEligibility.distanceMeters === 0, 'Eligible polygon distance is 0');

// 4. Compliance Checklist Verification
console.log('\n--- 4. Statutory SARS Requirements & Disclaimers ---');
assert(refurbCalc.sarsRequirements.length >= 4, 'Emits SARS statutory compliance requirements');
assert(refurbCalc.sarsRequirements.some(r => r.code === 'UDZ-LOC-CERT'), 'Requires the municipal UDZ location certificate');
assert(refurbCalc.sarsRequirements.some(r => r.code === 'TAX-PRAC'), 'Requires registered tax practitioner verification');
assert(refurbCalc.sarsRequirements.some(r => r.code === 'LAND-EXCL'), 'Requires Statutory Exclusion of Land Cost (§13quat(1))');
assert(refurbCalc.sarsRequirements.some(r => r.code === 'LAND-EXCL' && r.title.includes('§13quat(1)')), 'LAND-EXCL title cites §13quat(1)');
assert(refurbCalc.disclaimer.includes('Section 13quat'), 'Includes advisory statutory disclaimer citing Section 13quat');

// 5. GeoJSON Boundary Integrity
console.log('\n--- 5. GeoJSON Boundaries & GIS Layer ---');
const geojson = UdzTaxService.getBoundariesGeoJson();
assert(geojson.type === 'FeatureCollection', 'Exports valid GeoJSON FeatureCollection');
assert(geojson.features.length === 3, 'Contains all 3 promulgated CoCT UDZ nodes');
assert(geojson.features[0].geometry.type === 'Polygon', 'Features have Polygon geometry');

// 6. Agent Core Tool & Planner Intent Resolution
console.log('\n--- 6. Agent Core Tool & Deterministic Planner ---');
const mockDeps: any = {
  fetch: async () => new Response('{}'),
  now: () => new Date(),
  newId: () => 'test-id',
};
const taxTool = createTaxUdzSimulatorTool(mockDeps);
assert(taxTool.name === 'tax_udz_simulator', 'Tool name is tax_udz_simulator');
assert(taxTool.tier === 'spatial', 'Tool tier is spatial');
assert(taxTool.costEstimateCent === 0, 'Tool cost estimate is 0 cents');

// Intent classification (primary Section 13quat + backward-compatible 13quad alias)
const intentQuat = classifyIntent('Calculate Section 13quat allowance for R10m');
assert(intentQuat === 'tax_udz_inquiry', 'Classifies Section 13quat query as tax_udz_inquiry');

const intent1 = classifyIntent('What is the SARS Section 13quad tax incentive for Cape Town CBD?');
assert(intent1 === 'tax_udz_inquiry', 'Classifies legacy Section 13quad alias query as tax_udz_inquiry');

const intent2 = classifyIntent('Calculate UDZ depreciation for building refurbishment');
assert(intent2 === 'tax_udz_inquiry', 'Classifies UDZ depreciation query as tax_udz_inquiry');

// Plan generation
const plannedRun = plan({
  query: 'Calculate UDZ depreciation for building refurbishment',
  center: [18.4241, -33.9249],
});
assert(plannedRun.intent === 'tax_udz_inquiry', 'Planner sets intent to tax_udz_inquiry');
assert(plannedRun.steps.length === 2, 'Planner generates 2 steps (tool + evidence_compile)');
assert(plannedRun.steps[0].toolName === 'tax_udz_simulator', 'First plan step invokes tax_udz_simulator');
assert(plannedRun.steps[1].toolName === 'evidence_compile', 'Second plan step is evidence_compile');

// Tool execution
async function runToolAsync() {
  const result = await taxTool.handler(
    {
      capexZar: 15000000,
      projectType: 'refurbishment',
      coord: [18.4241, -33.9249],
    },
    { traceId: 'test-trace', userId: 'u1', tenantId: 't1', sessionId: 's1', budgetRemainingCent: 100 }
  );
  assert(result.evidence.length === 1, 'Tool produces 1 evidence item');
  assert(result.evidence[0].tier === 0, 'Evidence item is Tier-0 computed');
  assert(result.evidence[0].toolName === 'tax_udz_simulator', 'Evidence item tags tax_udz_simulator');
  assert(result.evidence[0].confidence === 'indicative', 'Evidence item emits confidence indicative when coordinates are evaluated');
  assert(
    result.evidence[0].sourceUrl === 'https://www.sars.gov.za/businesses-and-employers/my-business-and-tax/tax-and-urban-development-zones/udz-requirements/',
    'Evidence item emits verified HTTP 200 SARS UDZ Requirements URL'
  );
  assert(
    result.evidence[0].assertions.some(a => a.includes('indicative-approximate')),
    'Evidence assertions include boundaryQuality'
  );
  assert(
    result.evidence[0].assertions.some(a => a.includes('26866') && a.includes('36195')),
    'Evidence assertions include provenanceNote citing Gazettes 26866 and 36195'
  );
  assert(result.content.length === 2, 'Tool produces JSON and text content');
  const textContent = result.content.find(c => c.type === 'text');
  assert(
    textContent?.type === 'text' &&
      textContent.text.includes('Section 13quat') &&
      textContent.text.includes('indicative-approximate') &&
      textContent.text.includes('26866') &&
      textContent.text.includes('36195'),
    'Tool textSummary cites Section 13quat, boundaryQuality, and Gazette 26866/36195 provenanceNote'
  );
}

runToolAsync().then(() => {
  console.log(`\n====================================================`);
  console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log(`====================================================\n`);

  if (failed > 0) {
    process.exit(1);
  }
}).catch((err) => {
  console.error('Fatal error in async tool test:', err);
  process.exit(1);
});

// 7. UDZ Boundary Provenance & Indicative Labeling (append-only, UDZ Task 2)
console.log('\n--- 7. UDZ Boundary Provenance & Indicative Labeling ---');
const allUdzZones = UdzTaxService.getAllBoundaries();
assert(allUdzZones.length === 3, 'All 3 UDZ zones expose provenance metadata');
for (const zone of allUdzZones) {
  assert(zone.boundaryQuality === 'indicative-approximate', `Zone ${zone.id} carries boundaryQuality 'indicative-approximate'`);
  assert(typeof zone.provenanceNote === 'string' && zone.provenanceNote.length > 0, `Zone ${zone.id} carries a non-empty provenance note`);
}
assert(cbdResult.boundaryQuality === 'indicative-approximate', 'Eligible checkEligibility result propagates boundaryQuality');
assert(typeof cbdResult.provenanceNote === 'string' && cbdResult.provenanceNote.length > 0, 'Eligible checkEligibility result propagates provenanceNote');
assert(retreatResult.boundaryQuality === 'indicative-approximate', 'Outside checkEligibility result propagates boundaryQuality');
assert(typeof retreatResult.provenanceNote === 'string' && retreatResult.provenanceNote.length > 0, 'Outside checkEligibility result propagates provenanceNote');

// 8. Planner NL Extraction — capex + project type (append-only, UDZ Task 3)
console.log('\n--- 8. Planner NL Extraction (capex + project type) ---');
const taxExtract1 = extractTaxInputs('What tax break for a R50m new building in the CBD?');
assert(taxExtract1.capexZar === 50000000, `R50m new building extracts capex 50,000,000 (got ${taxExtract1.capexZar})`);
assert(taxExtract1.projectType === 'new_erection', `R50m new building extracts project type new_erection (got ${taxExtract1.projectType})`);

const taxExtract2 = extractTaxInputs('Calculate UDZ depreciation to refurbish offices for R2.5 million');
assert(taxExtract2.capexZar === 2500000, `refurbish R2.5 million extracts capex 2,500,000 (got ${taxExtract2.capexZar})`);
assert(taxExtract2.projectType === 'refurbishment', `refurbish query extracts project type refurbishment (got ${taxExtract2.projectType})`);

const taxExtract3 = extractTaxInputs('low-cost housing UDZ incentive for R20m development');
assert(taxExtract3.capexZar === 20000000, `low-cost housing R20m extracts capex 20,000,000 (got ${taxExtract3.capexZar})`);
assert(taxExtract3.projectType === 'low_cost_residential', `low-cost housing extracts project type low_cost_residential (got ${taxExtract3.projectType})`);

const taxExtractDefault = extractTaxInputs('What is the UDZ tax incentive?');
assert(taxExtractDefault.capexZar === 10000000, `Amount-less query keeps default capex 10,000,000 (got ${taxExtractDefault.capexZar})`);
assert(taxExtractDefault.projectType === 'refurbishment', `Amount-less query keeps default project type refurbishment (got ${taxExtractDefault.projectType})`);

const taxExtractNeg = extractTaxInputs('UDZ tax on R-5m refurbishment');
assert(taxExtractNeg.capexZar === 10000000, `Negative R-5m falls back to default capex (got ${taxExtractNeg.capexZar})`);

const taxExtractZero = extractTaxInputs('UDZ tax on R0 new erection');
assert(taxExtractZero.capexZar === 10000000, `Zero R0 falls back to default capex (got ${taxExtractZero.capexZar})`);
assert(taxExtractZero.projectType === 'new_erection', `R0 new erection still extracts project type new_erection (got ${taxExtractZero.projectType})`);

const taxExtractNoise = extractTaxInputs('');
assert(taxExtractNoise.capexZar === 10000000 && taxExtractNoise.projectType === 'refurbishment', 'Empty string yields validated defaults');
const taxExtractBareR = extractTaxInputs('R tax incentive?');
assert(taxExtractBareR.capexZar === 10000000, 'Bare R with no digits yields default capex');
const taxExtractHuge = extractTaxInputs('UDZ tax on R999 billion new erection');
assert(taxExtractHuge.capexZar === 10000000, `Over-cap R999 billion falls back to default capex (got ${taxExtractHuge.capexZar})`);
const taxExtractQuat = extractTaxInputs('What is the SARS Section 13quat tax incentive?');
assert(taxExtractQuat.capexZar === 10000000, `Section 13quat digits never parse as capex (got ${taxExtractQuat.capexZar})`);
const taxExtractQuad = extractTaxInputs('What is the SARS Section 13quad tax incentive for Cape Town CBD?');
assert(taxExtractQuad.capexZar === 10000000, `Legacy Section 13quad digits never parse as capex (got ${taxExtractQuad.capexZar})`);

const redosStart = performance.now();
const taxExtractRedos = extractTaxInputs(`${'0'.repeat(50_000)}a`);
const redosElapsedMs = performance.now() - redosStart;
assert(taxExtractRedos.capexZar === 10000000, `Repeated-zeros adversarial input falls back to default capex (got ${taxExtractRedos.capexZar})`);
assert(redosElapsedMs < 250, `extractTaxInputs stays linear-time on 50k repeated zeros (took ${redosElapsedMs.toFixed(2)}ms)`);

const taxPlanE2E = plan({
  query: 'Calculate UDZ depreciation for a R50m new erection',
  center: [18.4241, -33.9249],
});
assert(taxPlanE2E.intent === 'tax_udz_inquiry', 'E2E plan keeps intent tax_udz_inquiry');
assert((taxPlanE2E.steps[0].input as { capexZar: number }).capexZar === 50000000, `E2E plan step-1 input carries capex 50,000,000 (got ${(taxPlanE2E.steps[0].input as { capexZar: number }).capexZar})`);
assert((taxPlanE2E.steps[0].input as { projectType: string }).projectType === 'new_erection', `E2E plan step-1 input carries new_erection (got ${(taxPlanE2E.steps[0].input as { projectType: string }).projectType})`);
