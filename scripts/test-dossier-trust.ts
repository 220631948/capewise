/**
 * ============================================================
 * FILE: scripts/test-dossier-trust.ts
 * PURPOSE:
 *   Deterministic tsx suite proving the client-ready PDF dossier no
 *   longer fabricates figures: unknown parcels yield explicit nulls,
 *   ERF digits never influence risk, banned fallback literals are
 *   unreachable in model output, and the flood-flag signal still works.
 *
 * RESPONSIBILITIES:
 *   - Assert empty/valueless parcels produce nulls + empty history
 *   - Assert ERF-digit independence of the risk signal
 *   - Assert banned literals (fallback value, coast distance, growth
 *     rate) never appear in model output
 *   - Assert flood-flag parcels keep a derived (non-null) risk band
 *   - Assert history is emitted only when anchored to an official value
 *
 * ARCHITECTURE ROLE:
 *   Task 1 quality gate for the dossier-trust campaign; run via
 *   `npx tsx scripts/test-dossier-trust.ts` (exit non-zero on failure).
 *
 * KEY ELEMENTS:
 *   - runDossierTrustTests(): assertion runner with summary + exit code
 *
 * DEPENDENCIES:
 *   - ../src/services/dossierModel.ts (buildDossierModel, pure logic)
 *
 * DATA FLOW:
 *   Input:
 *     Synthetic parcel prop bags (no I/O, no network)
 *   Output:
 *     Console pass/fail summary; process exit 0 (green) or 1 (red)
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for dossier de-fabrication (Task 1).
 *   - 2026-09-14 (Task 3 appendix): UDZ tax section + pdf-lib
 *     de-fabrication assertions appended; Task 1 assertions untouched.
 *   - Banned-literal needles below are test negatives by design (they
 *     assert ABSENCE from model output) and are excluded from the
 *     fabrication-grep gate per the task brief.
 *
 * AI AGENT NOTES:
 *   - Keep hermetic: no network, no Firestore, no dates except the
 *     model's own anchor year (asserted structurally, never hardcoded).
 *   - If buildDossierModel's contract changes, update these assertions
 *     in the same commit.
 * ============================================================
 */
import { buildDossierModel } from '../src/services/dossierModel.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, name: string, detail?: string): void {
  if (condition) {
    passed += 1;
    console.log(`  PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const LNG_LAT: [number, number] = [18.4721, -33.9249];

function riskView(model: ReturnType<typeof buildDossierModel>): string {
  return JSON.stringify({
    riskScore: model.riskScore,
    riskTrend: model.riskTrend,
    riskQuality: model.dataQuality.risk,
  });
}

function runDossierTrustTests(): void {
  console.log('\nDossier trust suite (Task 1 de-fabrication)\n');

  // 1. Empty / valueless parcel → explicit nulls, empty history.
  const empty = buildDossierModel({}, LNG_LAT);
  assert(empty.officialValueZar === null, 'empty props: officialValueZar is null');
  assert(empty.areaSqm === null, 'empty props: areaSqm is null');
  assert(empty.riskScore === null, 'empty props: riskScore is null');
  assert(empty.riskTrend === 'unknown', 'empty props: riskTrend is unknown');
  assert(empty.distanceToCoastKm === null, 'empty props: distanceToCoastKm is null');
  assert(Array.isArray(empty.history) && empty.history.length === 0, 'empty props: history is []');
  assert(
    empty.dataQuality.valuation === 'unknown' &&
      empty.dataQuality.risk === 'environmental-hazard-screened' &&
      empty.environmentalHazard.verdict === 'NO_MAPPED_INTERSECTION' &&
      empty.dataQuality.coast === 'unknown' &&
      empty.dataQuality.history === 'unavailable',
    'empty props: dataQuality reflects screened hazard and unknown valuation/coast/history',
  );

  const nilProps = buildDossierModel(null, LNG_LAT);
  assert(
    nilProps.riskScore === null && nilProps.history.length === 0,
    'null props: degrades to nulls without throwing',
  );

  // 2. ERF-digit independence: different ERFs, same inputs → identical risk.
  const erfA = buildDossierModel({ erfNumber: '12345', zoning: 'SR1' }, LNG_LAT);
  const erfB = buildDossierModel({ erfNumber: '98765', zoning: 'SR1' }, LNG_LAT);
  assert(
    erfA.riskScore === null && erfB.riskScore === null,
    'non-flag parcels: ERF digits yield no risk score',
  );
  assert(
    riskView(erfA) === riskView(erfB),
    'non-flag parcels: risk output identical across ERFs',
    `${riskView(erfA)} vs ${riskView(erfB)}`,
  );

  // 3. Banned fabrication literals unreachable in model output.
  const variedCases = [
    {},
    { erfNumber: '12345', zoning: 'SR1' },
    { erfNumber: '98765', zoning: 'SR1', SHAPE_Area: 450 },
    { zoning: 'OS3', OFFICIAL_VALUE: 2500000, distanceToCoastKm: 2.5 },
    { floodRisk: 'High', official_value: 2500000, annualGrowthRatePa: 0.04 },
    {
      OFFICIAL_VALUE: 2500000,
      valuationHistory: [
        { year: 2023, value: 2400000 },
        { year: 2025, value: 2500000 },
      ],
    },
  ];
  const dumped = variedCases.map((props) =>
    JSON.stringify(buildDossierModel(props, LNG_LAT)),
  );
  assert(
    !dumped.some((json) => json.includes('1850000')),
    'model output: no R1.85M fallback literal reachable',
  );
  assert(
    !dumped.some((json) => json.includes('1.038')),
    'model output: no invented growth-rate literal reachable',
  );
  assert(
    !dumped.some((json) => json.includes('1.8')),
    'model output: no hardcoded coast-distance literal reachable',
  );

  // 4. Spatial hazard screening path: flood risk comes from EnvironmentalHazardService, not OS zoning strings.
  const osParcel = buildDossierModel({ zoning: 'OS3 Open Space', erfNumber: '111' }, LNG_LAT);
  assert(
    osParcel.riskScore === null && osParcel.riskTrend === 'unknown',
    'OS zoning outside flood polygons: does not fabricate High risk from OS string',
    JSON.stringify({ score: osParcel.riskScore, trend: osParcel.riskTrend }),
  );
  const diepRiverFloodParcel = buildDossierModel(
    { zoning: 'SR1', erfNumber: '222' },
    [18.4912, -33.9249],
  );
  assert(
    diepRiverFloodParcel.riskScore !== null &&
      diepRiverFloodParcel.riskTrend === 'High' &&
      diepRiverFloodParcel.environmentalHazard.verdict === 'HAZARD_INTERSECTS',
    'Diep River 1:100yr flood coordinate: derived High risk from EnvironmentalHazardService',
    JSON.stringify({
      score: diepRiverFloodParcel.riskScore,
      trend: diepRiverFloodParcel.riskTrend,
      verdict: diepRiverFloodParcel.environmentalHazard.verdict,
    }),
  );
  const nullIslandParcel = buildDossierModel({ zoning: 'SR1', erfNumber: '333' }, [0, 0]);
  assert(
    nullIslandParcel.environmentalHazard.verdict === 'UNKNOWN' &&
      nullIslandParcel.dataQuality.risk === 'unknown',
    'Null Island [0,0]: resolves to UNKNOWN without throwing',
  );
  const highFlag = buildDossierModel({ zoning: 'SR1', floodRisk: 'High' }, LNG_LAT);
  assert(
    highFlag.riskScore !== null && highFlag.riskTrend === 'High',
    'floodRisk High: derived non-null High risk band',
  );
  const plainParcel = buildDossierModel({ zoning: 'SR1', erfNumber: '99999' }, LNG_LAT);
  assert(
    plainParcel.riskScore === null && plainParcel.riskTrend === 'unknown',
    'non-flag parcel with digit-heavy ERF: risk stays unknown',
  );

  // 5. History emitted ONLY when anchored to an official value.
  const anchoredSeries = buildDossierModel(
    {
      OFFICIAL_VALUE: 2500000,
      valuationHistory: [
        { year: 2025, value: 2500000 },
        { year: 2023, value: 2400000 },
      ],
    },
    LNG_LAT,
  );
  assert(
    anchoredSeries.history.length === 2 &&
      anchoredSeries.history[0].year === 2023 &&
      anchoredSeries.dataQuality.history === 'official-anchored',
    'official value + explicit series: history emitted, sorted, anchored',
  );
  assert(
    anchoredSeries.history.every((point) => point.estimated === false),
    'explicit caller series: rendered as given (not estimated)',
  );

  const backCalculated = buildDossierModel(
    { OFFICIAL_VALUE: 2500000, annualGrowthRatePa: 0.04 },
    LNG_LAT,
  );
  const anchorYear = new Date().getFullYear();
  const anchorPoint = backCalculated.history.find((point) => point.year === anchorYear);
  assert(
    backCalculated.history.length === 6 &&
      anchorPoint?.value === 2500000 &&
      anchorPoint.estimated === false,
    'official value + caller rate: 6-point series anchored at current value',
  );
  assert(
    backCalculated.history
      .filter((point) => point.year !== anchorYear)
      .every((point) => point.estimated === true),
    'back-calculated points: every non-anchor point labeled estimated',
  );

  const unanchored = buildDossierModel(
    {
      valuationHistory: [{ year: 2025, value: 2500000 }],
      annualGrowthRatePa: 0.04,
    },
    LNG_LAT,
  );
  assert(
    unanchored.history.length === 0 && unanchored.dataQuality.history === 'unavailable',
    'no official value: history stays empty even with series/rate inputs',
  );

  const valueOnly = buildDossierModel({ OFFICIAL_VALUE: 2500000 }, LNG_LAT);
  assert(
    valueOnly.officialValueZar === 2500000 &&
      valueOnly.history.length === 0 &&
      valueOnly.dataQuality.valuation === 'official' &&
      valueOnly.dataQuality.history === 'unavailable',
    'official value without series/rate: value shown, history unavailable',
  );

  console.log('\n------------------------------------------------------');
  console.log(`  TEST RESULTS: ${passed} Passed, ${failed} Failed`);
  console.log('------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

try {
  runDossierTrustTests();
} catch (err) {
  console.error('Test execution exception:', err);
  process.exit(1);
}

// ============================================================================
// Task 3 appendix (append-only): UDZ tax section + pdf-lib de-fabrication.
// Task 1 assertions above are untouched.
// ============================================================================
import {
  buildTaxSection,
  DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR,
} from '../src/services/dossierModel.ts';
import { UdzTaxService } from '../src/services/tax/UdzTaxService.ts';
import {
  buildIllustrativeTrajectory,
  resolvePdfValuation,
} from '../src/utils/pdfGenerator.ts';
import { readFileSync } from 'node:fs';

function runTaxSectionTests(): void {
  console.log('\nDossier tax section suite (Task 3: UDZ advisory + export warning)\n');

  const CBD: [number, number] = [18.4241, -33.9249];
  const RETREAT: [number, number] = [18.472, -34.058];

  // 1. CBD coord → eligible section with real zone name + exact engine math.
  const cbd = buildTaxSection({}, CBD);
  assert(cbd.coordValid === true, 'CBD: coordValid true');
  assert(
    cbd.eligibility !== null && cbd.eligibility.isEligible === true,
    'CBD: eligible inside UDZ',
  );
  assert(
    cbd.eligibility?.zoneName === 'Cape Town Inner City & Foreshore UDZ',
    'CBD: real zone name from engine',
    String(cbd.eligibility?.zoneName),
  );
  const expectedIllustration = UdzTaxService.calculateAmortization({
    capexZar: DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR,
    projectType: 'refurbishment',
    marginalTaxRatePercent: 27,
    discountRatePercent: 10,
  });
  assert(
    JSON.stringify(cbd.illustration) === JSON.stringify(expectedIllustration),
    'CBD: R10m illustration matches UdzTaxService output exactly',
  );
  assert(
    cbd.illustration !== null &&
      cbd.illustration.totalQualifyingCapexZar === 10000000 &&
      cbd.illustration.annualSchedule.length === 5 &&
      cbd.illustration.totalTaxSavingsZar === 2700000,
    'CBD: 5-year R10m refurbishment totals (R10m write-off, R2.7m saving)',
  );

  // 2. Retreat coord → outside + distance > 0 + nearest zone.
  const retreat = buildTaxSection({}, RETREAT);
  assert(retreat.coordValid === true, 'Retreat: coordValid true');
  assert(
    retreat.eligibility !== null && retreat.eligibility.isEligible === false,
    'Retreat: outside UDZ',
  );
  assert(
    (retreat.eligibility?.distanceMeters ?? 0) > 0,
    'Retreat: distanceMeters > 0',
    String(retreat.eligibility?.distanceMeters),
  );
  assert(
    typeof retreat.eligibility?.nearestZoneName === 'string' &&
      (retreat.eligibility?.nearestZoneName.length ?? 0) > 0,
    'Retreat: nearest zone named',
  );

  // 3. Bad coords degrade cleanly, never throw.
  const badCoords: [string, unknown][] = [
    ['Null-Island [0,0]', [0, 0]],
    ['missing (undefined)', undefined],
    ['null coord', null],
    ['out-of-bounds lng', [200, -33.92]],
  ];
  for (const [label, coord] of badCoords) {
    let threw = false;
    let section: ReturnType<typeof buildTaxSection> | null = null;
    try {
      section = buildTaxSection({}, coord as [number, number]);
    } catch {
      threw = true;
    }
    assert(!threw, `${label}: buildTaxSection never throws`);
    assert(
      section !== null &&
        section.coordValid === false &&
        section.eligibility === null &&
        section.illustration === null,
      `${label}: coordValid false with nulls`,
    );
  }

  // 4. Honesty labeling present in model + rendered report.
  assert(
    cbd.boundaryQuality === 'indicative-approximate',
    'model: boundaryQuality indicative-approximate',
  );
  assert(
    typeof cbd.provenanceNote === 'string' &&
      cbd.provenanceNote.includes('26860'),
    'model: provenanceNote points at Gazette No. 26860',
  );
  assert(
    typeof cbd.illustration?.disclaimer === 'string' &&
      cbd.illustration.disclaimer.length > 0,
    'model: illustration carries advisory disclaimer',
  );
  const reportSource = readFileSync(
    new URL('../src/components/report/PropertyPDFReport.tsx', import.meta.url),
    'utf8',
  );
  assert(
    reportSource.includes('INDICATIVE approximations') &&
      reportSource.includes('Government Gazette No. 26860 before any filing'),
    'report: indicative-boundaries warning box present',
  );
  assert(
    reportSource.includes('ILLUSTRATIVE — not tax advice'),
    'report: illustrative advisory label present',
  );

  // 5. pdf-lib path de-fabrication via pure helpers + file content.
  assert(
    resolvePdfValuation(undefined).kind === 'unknown' &&
      resolvePdfValuation(null).kind === 'unknown' &&
      resolvePdfValuation(NaN).kind === 'unknown',
    'pdf helper: absent/NaN officialValue resolves unknown',
  );
  const official = resolvePdfValuation(3000000);
  assert(
    official.kind === 'official' && official.value === 3000000,
    'pdf helper: supplied value resolves official with exact figure',
  );
  const trajectory = buildIllustrativeTrajectory(3000000);
  assert(
    trajectory.length === 6 &&
      trajectory[0].year === 2020 &&
      trajectory[5].year === 2025 &&
      trajectory[5].value === 3000000,
    'pdf helper: trajectory retained, anchored at official base value',
  );
  const pdfSource = readFileSync(
    new URL('../src/utils/pdfGenerator.ts', import.meta.url),
    'utf8',
  );
  assert(
    !pdfSource.includes('|| 2500000'),
    'pdf source: R2.5M fallback literal gone',
  );
  assert(
    pdfSource.includes('Unknown — insufficient data') &&
      pdfSource.includes('illustrative only; base value'),
    'pdf source: unknown branch + illustrative label present',
  );
}

try {
  const task1Passed = passed;
  const task1Failed = failed;
  runTaxSectionTests();
  console.log('\n------------------------------------------------------');
  console.log(
    `  TASK 3 APPENDIX: ${passed - task1Passed} Passed, ${failed - task1Failed} Failed`,
  );
  console.log('------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
} catch (err) {
  console.error('Test execution exception:', err);
  process.exit(1);
}
