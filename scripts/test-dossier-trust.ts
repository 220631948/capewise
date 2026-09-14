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
      empty.dataQuality.risk === 'unknown' &&
      empty.dataQuality.coast === 'unknown' &&
      empty.dataQuality.history === 'unavailable',
    'empty props: dataQuality all unknown/unavailable',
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

  // 4. Flood-flag path: the one genuine signal still derives risk.
  const osParcel = buildDossierModel({ zoning: 'OS3 Open Space', erfNumber: '111' }, LNG_LAT);
  assert(
    osParcel.riskScore !== null && osParcel.riskTrend === 'High',
    'OS zoning: derived non-null High risk band',
    JSON.stringify({ score: osParcel.riskScore, trend: osParcel.riskTrend }),
  );
  assert(
    osParcel.dataQuality.risk === 'derived-flood-flag',
    'OS zoning: risk quality labeled derived-flood-flag',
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
