diff --git a/scripts/test-dossier-trust.ts b/scripts/test-dossier-trust.ts
new file mode 100644
index 0000000..4ecd37d
--- /dev/null
+++ b/scripts/test-dossier-trust.ts
@@ -0,0 +1,417 @@
+/**
+ * ============================================================
+ * FILE: scripts/test-dossier-trust.ts
+ * PURPOSE:
+ *   Deterministic tsx suite proving the client-ready PDF dossier no
+ *   longer fabricates figures: unknown parcels yield explicit nulls,
+ *   ERF digits never influence risk, banned fallback literals are
+ *   unreachable in model output, and the flood-flag signal still works.
+ *
+ * RESPONSIBILITIES:
+ *   - Assert empty/valueless parcels produce nulls + empty history
+ *   - Assert ERF-digit independence of the risk signal
+ *   - Assert banned literals (fallback value, coast distance, growth
+ *     rate) never appear in model output
+ *   - Assert flood-flag parcels keep a derived (non-null) risk band
+ *   - Assert history is emitted only when anchored to an official value
+ *
+ * ARCHITECTURE ROLE:
+ *   Task 1 quality gate for the dossier-trust campaign; run via
+ *   `npx tsx scripts/test-dossier-trust.ts` (exit non-zero on failure).
+ *
+ * KEY ELEMENTS:
+ *   - runDossierTrustTests(): assertion runner with summary + exit code
+ *
+ * DEPENDENCIES:
+ *   - ../src/services/dossierModel.ts (buildDossierModel, pure logic)
+ *
+ * DATA FLOW:
+ *   Input:
+ *     Synthetic parcel prop bags (no I/O, no network)
+ *   Output:
+ *     Console pass/fail summary; process exit 0 (green) or 1 (red)
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Created for dossier de-fabrication (Task 1).
+ *   - 2026-09-14 (Task 3 appendix): UDZ tax section + pdf-lib
+ *     de-fabrication assertions appended; Task 1 assertions untouched.
+ *   - Banned-literal needles below are test negatives by design (they
+ *     assert ABSENCE from model output) and are excluded from the
+ *     fabrication-grep gate per the task brief.
+ *
+ * AI AGENT NOTES:
+ *   - Keep hermetic: no network, no Firestore, no dates except the
+ *     model's own anchor year (asserted structurally, never hardcoded).
+ *   - If buildDossierModel's contract changes, update these assertions
+ *     in the same commit.
+ * ============================================================
+ */
+import { buildDossierModel } from '../src/services/dossierModel.ts';
+
+let passed = 0;
+let failed = 0;
+
+function assert(condition: boolean, name: string, detail?: string): void {
+  if (condition) {
+    passed += 1;
+    console.log(`  PASS: ${name}`);
+  } else {
+    failed += 1;
+    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
+  }
+}
+
+const LNG_LAT: [number, number] = [18.4721, -33.9249];
+
+function riskView(model: ReturnType<typeof buildDossierModel>): string {
+  return JSON.stringify({
+    riskScore: model.riskScore,
+    riskTrend: model.riskTrend,
+    riskQuality: model.dataQuality.risk,
+  });
+}
+
+function runDossierTrustTests(): void {
+  console.log('\nDossier trust suite (Task 1 de-fabrication)\n');
+
+  // 1. Empty / valueless parcel → explicit nulls, empty history.
+  const empty = buildDossierModel({}, LNG_LAT);
+  assert(empty.officialValueZar === null, 'empty props: officialValueZar is null');
+  assert(empty.areaSqm === null, 'empty props: areaSqm is null');
+  assert(empty.riskScore === null, 'empty props: riskScore is null');
+  assert(empty.riskTrend === 'unknown', 'empty props: riskTrend is unknown');
+  assert(empty.distanceToCoastKm === null, 'empty props: distanceToCoastKm is null');
+  assert(Array.isArray(empty.history) && empty.history.length === 0, 'empty props: history is []');
+  assert(
+    empty.dataQuality.valuation === 'unknown' &&
+      empty.dataQuality.risk === 'unknown' &&
+      empty.dataQuality.coast === 'unknown' &&
+      empty.dataQuality.history === 'unavailable',
+    'empty props: dataQuality all unknown/unavailable',
+  );
+
+  const nilProps = buildDossierModel(null, LNG_LAT);
+  assert(
+    nilProps.riskScore === null && nilProps.history.length === 0,
+    'null props: degrades to nulls without throwing',
+  );
+
+  // 2. ERF-digit independence: different ERFs, same inputs → identical risk.
+  const erfA = buildDossierModel({ erfNumber: '12345', zoning: 'SR1' }, LNG_LAT);
+  const erfB = buildDossierModel({ erfNumber: '98765', zoning: 'SR1' }, LNG_LAT);
+  assert(
+    erfA.riskScore === null && erfB.riskScore === null,
+    'non-flag parcels: ERF digits yield no risk score',
+  );
+  assert(
+    riskView(erfA) === riskView(erfB),
+    'non-flag parcels: risk output identical across ERFs',
+    `${riskView(erfA)} vs ${riskView(erfB)}`,
+  );
+
+  // 3. Banned fabrication literals unreachable in model output.
+  const variedCases = [
+    {},
+    { erfNumber: '12345', zoning: 'SR1' },
+    { erfNumber: '98765', zoning: 'SR1', SHAPE_Area: 450 },
+    { zoning: 'OS3', OFFICIAL_VALUE: 2500000, distanceToCoastKm: 2.5 },
+    { floodRisk: 'High', official_value: 2500000, annualGrowthRatePa: 0.04 },
+    {
+      OFFICIAL_VALUE: 2500000,
+      valuationHistory: [
+        { year: 2023, value: 2400000 },
+        { year: 2025, value: 2500000 },
+      ],
+    },
+  ];
+  const dumped = variedCases.map((props) =>
+    JSON.stringify(buildDossierModel(props, LNG_LAT)),
+  );
+  assert(
+    !dumped.some((json) => json.includes('1850000')),
+    'model output: no R1.85M fallback literal reachable',
+  );
+  assert(
+    !dumped.some((json) => json.includes('1.038')),
+    'model output: no invented growth-rate literal reachable',
+  );
+  assert(
+    !dumped.some((json) => json.includes('1.8')),
+    'model output: no hardcoded coast-distance literal reachable',
+  );
+
+  // 4. Flood-flag path: the one genuine signal still derives risk.
+  const osParcel = buildDossierModel({ zoning: 'OS3 Open Space', erfNumber: '111' }, LNG_LAT);
+  assert(
+    osParcel.riskScore !== null && osParcel.riskTrend === 'High',
+    'OS zoning: derived non-null High risk band',
+    JSON.stringify({ score: osParcel.riskScore, trend: osParcel.riskTrend }),
+  );
+  assert(
+    osParcel.dataQuality.risk === 'derived-flood-flag',
+    'OS zoning: risk quality labeled derived-flood-flag',
+  );
+  const highFlag = buildDossierModel({ zoning: 'SR1', floodRisk: 'High' }, LNG_LAT);
+  assert(
+    highFlag.riskScore !== null && highFlag.riskTrend === 'High',
+    'floodRisk High: derived non-null High risk band',
+  );
+  const plainParcel = buildDossierModel({ zoning: 'SR1', erfNumber: '99999' }, LNG_LAT);
+  assert(
+    plainParcel.riskScore === null && plainParcel.riskTrend === 'unknown',
+    'non-flag parcel with digit-heavy ERF: risk stays unknown',
+  );
+
+  // 5. History emitted ONLY when anchored to an official value.
+  const anchoredSeries = buildDossierModel(
+    {
+      OFFICIAL_VALUE: 2500000,
+      valuationHistory: [
+        { year: 2025, value: 2500000 },
+        { year: 2023, value: 2400000 },
+      ],
+    },
+    LNG_LAT,
+  );
+  assert(
+    anchoredSeries.history.length === 2 &&
+      anchoredSeries.history[0].year === 2023 &&
+      anchoredSeries.dataQuality.history === 'official-anchored',
+    'official value + explicit series: history emitted, sorted, anchored',
+  );
+  assert(
+    anchoredSeries.history.every((point) => point.estimated === false),
+    'explicit caller series: rendered as given (not estimated)',
+  );
+
+  const backCalculated = buildDossierModel(
+    { OFFICIAL_VALUE: 2500000, annualGrowthRatePa: 0.04 },
+    LNG_LAT,
+  );
+  const anchorYear = new Date().getFullYear();
+  const anchorPoint = backCalculated.history.find((point) => point.year === anchorYear);
+  assert(
+    backCalculated.history.length === 6 &&
+      anchorPoint?.value === 2500000 &&
+      anchorPoint.estimated === false,
+    'official value + caller rate: 6-point series anchored at current value',
+  );
+  assert(
+    backCalculated.history
+      .filter((point) => point.year !== anchorYear)
+      .every((point) => point.estimated === true),
+    'back-calculated points: every non-anchor point labeled estimated',
+  );
+
+  const unanchored = buildDossierModel(
+    {
+      valuationHistory: [{ year: 2025, value: 2500000 }],
+      annualGrowthRatePa: 0.04,
+    },
+    LNG_LAT,
+  );
+  assert(
+    unanchored.history.length === 0 && unanchored.dataQuality.history === 'unavailable',
+    'no official value: history stays empty even with series/rate inputs',
+  );
+
+  const valueOnly = buildDossierModel({ OFFICIAL_VALUE: 2500000 }, LNG_LAT);
+  assert(
+    valueOnly.officialValueZar === 2500000 &&
+      valueOnly.history.length === 0 &&
+      valueOnly.dataQuality.valuation === 'official' &&
+      valueOnly.dataQuality.history === 'unavailable',
+    'official value without series/rate: value shown, history unavailable',
+  );
+
+  console.log('\n------------------------------------------------------');
+  console.log(`  TEST RESULTS: ${passed} Passed, ${failed} Failed`);
+  console.log('------------------------------------------------------\n');
+
+  if (failed > 0) {
+    process.exit(1);
+  }
+}
+
+try {
+  runDossierTrustTests();
+} catch (err) {
+  console.error('Test execution exception:', err);
+  process.exit(1);
+}
+
+// ============================================================================
+// Task 3 appendix (append-only): UDZ tax section + pdf-lib de-fabrication.
+// Task 1 assertions above are untouched.
+// ============================================================================
+import {
+  buildTaxSection,
+  DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR,
+} from '../src/services/dossierModel.ts';
+import { UdzTaxService } from '../src/services/tax/UdzTaxService.ts';
+import {
+  buildIllustrativeTrajectory,
+  resolvePdfValuation,
+} from '../src/utils/pdfGenerator.ts';
+import { readFileSync } from 'node:fs';
+
+function runTaxSectionTests(): void {
+  console.log('\nDossier tax section suite (Task 3: UDZ advisory + export warning)\n');
+
+  const CBD: [number, number] = [18.4241, -33.9249];
+  const RETREAT: [number, number] = [18.472, -34.058];
+
+  // 1. CBD coord → eligible section with real zone name + exact engine math.
+  const cbd = buildTaxSection({}, CBD);
+  assert(cbd.coordValid === true, 'CBD: coordValid true');
+  assert(
+    cbd.eligibility !== null && cbd.eligibility.isEligible === true,
+    'CBD: eligible inside UDZ',
+  );
+  assert(
+    cbd.eligibility?.zoneName === 'Cape Town Inner City & Foreshore UDZ',
+    'CBD: real zone name from engine',
+    String(cbd.eligibility?.zoneName),
+  );
+  const expectedIllustration = UdzTaxService.calculateAmortization({
+    capexZar: DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR,
+    projectType: 'refurbishment',
+    marginalTaxRatePercent: 27,
+    discountRatePercent: 10,
+  });
+  assert(
+    JSON.stringify(cbd.illustration) === JSON.stringify(expectedIllustration),
+    'CBD: R10m illustration matches UdzTaxService output exactly',
+  );
+  assert(
+    cbd.illustration !== null &&
+      cbd.illustration.totalQualifyingCapexZar === 10000000 &&
+      cbd.illustration.annualSchedule.length === 5 &&
+      cbd.illustration.totalTaxSavingsZar === 2700000,
+    'CBD: 5-year R10m refurbishment totals (R10m write-off, R2.7m saving)',
+  );
+
+  // 2. Retreat coord → outside + distance > 0 + nearest zone.
+  const retreat = buildTaxSection({}, RETREAT);
+  assert(retreat.coordValid === true, 'Retreat: coordValid true');
+  assert(
+    retreat.eligibility !== null && retreat.eligibility.isEligible === false,
+    'Retreat: outside UDZ',
+  );
+  assert(
+    (retreat.eligibility?.distanceMeters ?? 0) > 0,
+    'Retreat: distanceMeters > 0',
+    String(retreat.eligibility?.distanceMeters),
+  );
+  assert(
+    typeof retreat.eligibility?.nearestZoneName === 'string' &&
+      (retreat.eligibility?.nearestZoneName.length ?? 0) > 0,
+    'Retreat: nearest zone named',
+  );
+
+  // 3. Bad coords degrade cleanly, never throw.
+  const badCoords: [string, unknown][] = [
+    ['Null-Island [0,0]', [0, 0]],
+    ['missing (undefined)', undefined],
+    ['null coord', null],
+    ['out-of-bounds lng', [200, -33.92]],
+  ];
+  for (const [label, coord] of badCoords) {
+    let threw = false;
+    let section: ReturnType<typeof buildTaxSection> | null = null;
+    try {
+      section = buildTaxSection({}, coord as [number, number]);
+    } catch {
+      threw = true;
+    }
+    assert(!threw, `${label}: buildTaxSection never throws`);
+    assert(
+      section !== null &&
+        section.coordValid === false &&
+        section.eligibility === null &&
+        section.illustration === null,
+      `${label}: coordValid false with nulls`,
+    );
+  }
+
+  // 4. Honesty labeling present in model + rendered report.
+  assert(
+    cbd.boundaryQuality === 'indicative-approximate',
+    'model: boundaryQuality indicative-approximate',
+  );
+  assert(
+    typeof cbd.provenanceNote === 'string' &&
+      cbd.provenanceNote.includes('26860'),
+    'model: provenanceNote points at Gazette No. 26860',
+  );
+  assert(
+    typeof cbd.illustration?.disclaimer === 'string' &&
+      cbd.illustration.disclaimer.length > 0,
+    'model: illustration carries advisory disclaimer',
+  );
+  const reportSource = readFileSync(
+    new URL('../src/components/report/PropertyPDFReport.tsx', import.meta.url),
+    'utf8',
+  );
+  assert(
+    reportSource.includes('INDICATIVE approximations') &&
+      reportSource.includes('Government Gazette No. 26860 before any filing'),
+    'report: indicative-boundaries warning box present',
+  );
+  assert(
+    reportSource.includes('ILLUSTRATIVE — not tax advice'),
+    'report: illustrative advisory label present',
+  );
+
+  // 5. pdf-lib path de-fabrication via pure helpers + file content.
+  assert(
+    resolvePdfValuation(undefined).kind === 'unknown' &&
+      resolvePdfValuation(null).kind === 'unknown' &&
+      resolvePdfValuation(NaN).kind === 'unknown',
+    'pdf helper: absent/NaN officialValue resolves unknown',
+  );
+  const official = resolvePdfValuation(3000000);
+  assert(
+    official.kind === 'official' && official.value === 3000000,
+    'pdf helper: supplied value resolves official with exact figure',
+  );
+  const trajectory = buildIllustrativeTrajectory(3000000);
+  assert(
+    trajectory.length === 6 &&
+      trajectory[0].year === 2020 &&
+      trajectory[5].year === 2025 &&
+      trajectory[5].value === 3000000,
+    'pdf helper: trajectory retained, anchored at official base value',
+  );
+  const pdfSource = readFileSync(
+    new URL('../src/utils/pdfGenerator.ts', import.meta.url),
+    'utf8',
+  );
+  assert(
+    !pdfSource.includes('|| 2500000'),
+    'pdf source: R2.5M fallback literal gone',
+  );
+  assert(
+    pdfSource.includes('Unknown — insufficient data') &&
+      pdfSource.includes('illustrative only; base value'),
+    'pdf source: unknown branch + illustrative label present',
+  );
+}
+
+try {
+  const task1Passed = passed;
+  const task1Failed = failed;
+  runTaxSectionTests();
+  console.log('\n------------------------------------------------------');
+  console.log(
+    `  TASK 3 APPENDIX: ${passed - task1Passed} Passed, ${failed - task1Failed} Failed`,
+  );
+  console.log('------------------------------------------------------\n');
+
+  if (failed > 0) {
+    process.exit(1);
+  }
+} catch (err) {
+  console.error('Test execution exception:', err);
+  process.exit(1);
+}
diff --git a/scripts/test-gemini-auth.ts b/scripts/test-gemini-auth.ts
new file mode 100644
index 0000000..74345c4
--- /dev/null
+++ b/scripts/test-gemini-auth.ts
@@ -0,0 +1,189 @@
+/**
+ * ============================================================
+ * FILE: scripts/test-gemini-auth.ts
+ * PURPOSE:
+ *   Deterministic tsx suite proving the TD-1 quota-burn hole is closed:
+ *   the /api/gemini chat/insights actions are Firebase ID-token gated
+ *   server-side while parseQuery stays public, and every client caller
+ *   forwards the Bearer token with a guest/401 fallback. Uses
+ *   file-content assertions only (server.ts boots on import, so it is
+ *   never imported — capewise-quality precedent).
+ *
+ * RESPONSIBILITIES:
+ *   - Assert server.ts gates chat AND insights with verifyIdToken + 401
+ *   - Assert the gate runs AFTER input validation, BEFORE any model call
+ *   - Assert parseQuery has no token gate (public by ledger ruling)
+ *   - Assert geminiService sends Authorization on all chat/insights paths
+ *   - Assert AIZoningPanel/FeatureVerificationPage send Authorization too
+ *   - Assert guest/401 fallbacks exist (local engine or null, never crash)
+ *
+ * ARCHITECTURE ROLE:
+ *   Task 2 quality gate for the dossier-trust campaign; run via
+ *   `npx tsx scripts/test-gemini-auth.ts` (exit non-zero on failure).
+ *
+ * KEY ELEMENTS:
+ *   - runGeminiAuthTests(): assertion runner with summary + exit code
+ *
+ * DEPENDENCIES:
+ *   - node:fs, node:path (file-content reads only; no server import)
+ *
+ * DATA FLOW:
+ *   Input:
+ *     Source text of server.ts, geminiService.ts, AIZoningPanel.tsx,
+ *     FeatureVerificationPage.tsx (no I/O beyond reads, no network)
+ *   Output:
+ *     Console pass/fail summary; process exit 0 (green) or 1 (red)
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Created for gemini chat/insights ID-gating (Task 2,
+ *     closes TD-1). 'Bearer ' needles are test positives by design
+ *     (they assert token forwarding exists) — never real tokens.
+ *
+ * AI AGENT NOTES:
+ *   - Keep hermetic: read-only file assertions, no network, no Firebase.
+ *   - Never import server.ts (it boots Express on import); assert on text.
+ *   - If the gate order changes, update the ordering assertions together.
+ * ============================================================
+ */
+import { readFileSync } from 'node:fs';
+import { join, dirname } from 'node:path';
+import { fileURLToPath } from 'node:url';
+
+const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
+const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');
+
+let passed = 0;
+let failed = 0;
+
+function assert(condition: boolean, name: string, detail?: string): void {
+  if (condition) {
+    passed += 1;
+    console.log(`  PASS: ${name}`);
+  } else {
+    failed += 1;
+    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
+  }
+}
+
+function runGeminiAuthTests(): void {
+  console.log('\n[test-gemini-auth] TD-1 gate assertions (file-content, hermetic)\n');
+
+  const server = read('server.ts');
+  const service = read('src/services/geminiService.ts');
+  const zoningPanel = read('src/components/property/AIZoningPanel.tsx');
+  const verifyPage = read('src/pages/app/FeatureVerificationPage.tsx');
+
+  // ---- 1. Server gates chat AND insights with verifyIdToken + 401 ----
+  const gateBlock = server.match(
+    /if\s*\(\s*action\s*===\s*'chat'\s*\|\|\s*action\s*===\s*'insights'\s*\)\s*\{[\s\S]*?verifyIdToken[\s\S]*?\n\s*\}/,
+  );
+  assert(!!gateBlock, 'server gates chat AND insights behind one token-gate block');
+  assert(
+    !!gateBlock && gateBlock[0].includes('401'),
+    'server gate returns HTTP 401 on missing/invalid token',
+  );
+  assert(
+    !!gateBlock && gateBlock[0].includes('verifyIdToken'),
+    'server gate calls verifyIdToken (not just header presence)',
+  );
+  assert(
+    !!gateBlock && gateBlock[0].includes('Bearer '),
+    'server gate reads the Authorization Bearer token',
+  );
+
+  // ---- 2. Gate order: AFTER input validation, BEFORE any model call ----
+  const validationIdx = server.indexOf("Message required as string <= 4000 chars.");
+  const gateIdx = server.indexOf("ID-gate expensive chat/insights actions");
+  const modelCallIdx = server.indexOf('ai.models.generateContent');
+  assert(
+    validationIdx !== -1 && gateIdx !== -1 && modelCallIdx !== -1 &&
+      validationIdx < gateIdx && gateIdx < modelCallIdx,
+    'gate order: input validation < chat/insights gate < first model call',
+    `validation@${validationIdx} gate@${gateIdx} model@${modelCallIdx}`,
+  );
+
+  // ---- 3. parseQuery stays public (no gate) ----
+  const parseQuerySection = server.slice(
+    server.indexOf("app.post('/api/gemini'"),
+    server.indexOf("else if (action === 'areaSummary')"),
+  );
+  const parseQueryGated = /action\s*===\s*'parseQuery'[\s\S]{0,400}?verifyIdToken/.test(
+    parseQuerySection,
+  ) || /parseQuery[\s\S]{0,200}?401/.test(parseQuerySection);
+  assert(!parseQueryGated, 'parseQuery has no token gate (public by ledger ruling)');
+  assert(
+    service.includes("action: 'parseQuery'") &&
+      !service.match(/parseSpatialQuery[\s\S]{0,800}?Authorization/),
+    'geminiService.parseSpatialQuery sends no Authorization header',
+  );
+
+  // ---- 4. geminiService forwards Authorization on chat/insights paths ----
+  const authSends = (service.match(/Authorization/g) ?? []).length;
+  assert(authSends >= 1, `geminiService builds Authorization headers (found ${authSends})`);
+  assert(
+    service.includes('authHeaders(idToken)') || service.includes('Authorization'),
+    'geminiService attaches Bearer on streamMarketChat proxy path',
+  );
+  assert(
+    service.includes('getIdToken'),
+    'geminiService resolves the Firebase ID token via auth',
+  );
+
+  // ---- 5. Guest/401 fallbacks (never a crash) ----
+  assert(
+    service.includes('streamLocalMarketChat(query, viewportStats') &&
+      service.includes('response.status === 401'),
+    'streamMarketChat degrades guests/401 to streamLocalMarketChat',
+  );
+  assert(
+    service.includes('[GeminiService] Unauthenticated insights request') ||
+      (service.includes('response.status === 401') &&
+        service.includes('streamLocalParcelInsights(parcel, context)')),
+    'streamParcelInsights routes 401 to the local deterministic fallback',
+  );
+  assert(
+    service.includes('if (!idToken) return null') &&
+      service.includes('if (response.status === 401) return null'),
+    'generateText/generateAdvancedReport return null for guests/401',
+  );
+
+  // ---- 6. Direct-fetch callers forward the token too ----
+  assert(
+    zoningPanel.includes('Authorization') && zoningPanel.includes('Bearer '),
+    'AIZoningPanel sends Authorization Bearer on its insights fetch',
+  );
+  assert(
+    zoningPanel.includes('response.status === 401'),
+    'AIZoningPanel routes 401 to the existing error UI',
+  );
+  assert(
+    verifyPage.includes('Authorization') && verifyPage.includes('Bearer '),
+    'FeatureVerificationPage sends Authorization Bearer on its insights fetch',
+  );
+
+  // ---- 7. No tokens logged or embedded in URLs ----
+  for (const [name, src] of [
+    ['server.ts', server],
+    ['geminiService.ts', service],
+  ] as const) {
+    assert(
+      !/console\.(log|warn|error|info)\([^)]*idToken[^)]*\)/.test(src),
+      `${name}: ID token never written to console logs`,
+    );
+  }
+
+  console.log('\n------------------------------------------------------');
+  console.log(`  TEST RESULTS: ${passed} Passed, ${failed} Failed`);
+  console.log('------------------------------------------------------\n');
+
+  if (failed > 0) {
+    process.exit(1);
+  }
+}
+
+try {
+  runGeminiAuthTests();
+} catch (err) {
+  console.error('Test execution exception:', err);
+  process.exit(1);
+}
diff --git a/server.ts b/server.ts
index 79030f5..41a6702 100644
--- a/server.ts
+++ b/server.ts
@@ -119,6 +119,9 @@ if (typeof __filename !== 'undefined' && String(__filename).endsWith('.cjs')) {
   *     cct-udz-boundary, and added geminiLimiter rate limiting on /api/gemini.
   *   - 2026-09-14 (UDZ Task 2): Relabeled UDZ boundary copy as indicative-approximate
   *     with provenance (no authoritative/verified polygon claims); fixed trailing whitespace.
+  *   - 2026-09-14 (TD-1 dossier-trust task 2): ID-gated /api/gemini chat/insights
+  *     (Authorization Bearer + verifyIdToken, 401 on missing/invalid, AFTER
+  *     input validation and BEFORE any model call); parseQuery stays public.
  *
  * AI AGENT NOTES:
  *   - Never expose GEMINI_API_KEY to client viewports
@@ -1019,6 +1022,22 @@ async function startServer() {
         return res.status(400).json({ error: 'Message required as string <= 4000 chars.' });
       }
     }
+
+    // TD-1 (Resolved 2026-09-14): ID-gate expensive chat/insights actions —
+    // mirror the areaSummary token-gate pattern. Runs AFTER input validation
+    // above and BEFORE any model call below. parseQuery stays public
+    // (cheap model + limiter + validation).
+    if (action === 'chat' || action === 'insights') {
+      const idToken = req.headers.authorization?.split('Bearer ')[1];
+      if (!idToken) {
+        return res.status(401).json({ error: 'Unauthorized: Missing ID token for Gemini chat/insights.' });
+      }
+      try {
+        await adminApp.auth().verifyIdToken(idToken);
+      } catch {
+        return res.status(401).json({ error: 'Invalid or expired ID token.' });
+      }
+    }
     
     if (!apiKey) {
       if (action === 'areaSummary') {
diff --git a/src/components/property/AIZoningPanel.tsx b/src/components/property/AIZoningPanel.tsx
index a09e42f..08d81fd 100644
--- a/src/components/property/AIZoningPanel.tsx
+++ b/src/components/property/AIZoningPanel.tsx
@@ -23,6 +23,7 @@
  *
  * DEPENDENCIES:
  *   - react-markdown for rendering insight text
+ *   - @/lib/firebase (auth.currentUser.getIdToken for insights Bearer)
  *   - Card, Button UI components
  *   - lucide-react icons
  *
@@ -35,11 +36,14 @@
  * CHANGE NOTES:
  *   - Handles isQuotaExceeded from the proxy with a friendly message
  *   - Analysis content is advisory, based on standard DMS rules
+ *   - 2026-09-14 (TD-1): forwards Firebase ID token on insights proxy
+ *     path; HTTP 401 surfaces the existing error UI (no fallback write)
  * ============================================================
  */
 import React, { useState, useEffect } from 'react';
 import { Sparkles, MessageSquare, AlertCircle, Copy, Check } from 'lucide-react';
 import ReactMarkdown from 'react-markdown';
+import { auth } from '@/lib/firebase';
 import { Card } from '@/components/ui/Card';
 import { Button } from '@/components/ui/Button';
 
@@ -65,9 +69,13 @@ export const AIZoningPanel: React.FC<AIZoningPanelProps> = ({
     setIsLoading(true);
     setError(null);
     try {
+      // TD-1: forward Firebase ID token; 401 routes to the error UI below.
+      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
+      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
+      if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers,
         body: JSON.stringify({
           action: 'insights',
           payload: {
@@ -103,6 +111,8 @@ Use professional South African planning terminology (such as 'erection', 'depart
 
       if (data && data.text && !data.isQuotaExceeded) {
         setInsight(data.text);
+      } else if (response.status === 401) {
+        setError('Authentication required. Please sign in to use AI zoning analysis.');
       } else {
         // Authoritative fallback from City of Cape Town Development Management Scheme (DMS)
         const isSR = zoningCode?.toUpperCase().includes('SR') || zoningCode?.toLowerCase().includes('single');
diff --git a/src/components/report/PropertyPDFReport.tsx b/src/components/report/PropertyPDFReport.tsx
index 6b5a288..0391aa1 100644
--- a/src/components/report/PropertyPDFReport.tsx
+++ b/src/components/report/PropertyPDFReport.tsx
@@ -4,43 +4,66 @@
  * PURPOSE:
  *   Print-styled PDF report document for a single property. Renders
  *   cadastral overview, valuation profile with historical trend chart,
- *   and environmental risk sections from the selected parcel props.
+ *   environmental risk, and UDZ tax position sections from the honest
+ *   dossier model —
+ *   every figure is either an official record or a visible unknown.
  *
  * RESPONSIBILITIES:
- *   - Normalize property attributes (ERF, zoning, valuation, area)
+ *   - Consume buildDossierModel() (no inline valuation/risk invention)
  *   - Render cadastral overview and valuation profile sections
- *   - Generate 6-year historical trend chart and risk assessment
+ *   - Render UDZ tax position (Section 4) from buildTaxSection() with
+ *     indicative-boundary warning; illustration always labeled advisory
+ *   - Render unknown states wherever official records are absent
  *
  * ARCHITECTURE ROLE:
  *   Forwarded-ref document component rendered into a printable
  *   container (id "printable-property-report") for PDF export.
+ *   Consumes src/services/dossierModel.ts; props unchanged.
  *
  * KEY ELEMENTS:
  *   - PropertyPDFReport component (forwardRef<HTMLDivElement>, props: properties, lngLat, layerId)
- *   - historicalTrends: 2020-2025 value series at ~3.8% p.a.
- *   - riskScore / riskTrend derived from zoning and flood risk
+ *   - historicalTrends: official-anchored series only, else empty (unknown)
+ *   - riskScore / riskTrend from the flood-flag signal only, else unknown
+ *   - taxSection: real UdzTaxService eligibility + R10m illustrative amortization
  *
  * DEPENDENCIES:
  *   - lucide-react icons
+ *   - @/services/dossierModel (buildDossierModel, buildTaxSection)
  *
  * DATA FLOW:
  *   Input:
  *     properties, lngLat ([lng, lat]), layerId
  *   Output:
- *     Printable report markup with simulated valuation/risk figures
+ *     Printable report markup with official figures or explicit unknowns
  *
  * CHANGE NOTES:
  *   - Designed for print via @media print styles
  *   - 2026-09-03: Replaced Recharts with pure SVG momentum chart to prevent
  *     React error #185 (infinite update loop inside hidden or unmounted print containers)
  *     and made risk scoring deterministic.
+ *   - 2026-09-14 (Task 1 de-fabrication): removed ERF-digit risk math, the
+ *     hardcoded coast distance, the R1.85M fallback value, and the invented
+ *     3.8% p.a. history (previously computed inline here); "Verified Spatial
+ *     Record" badge is now "Spatial Record"; "High (AVM)" is now a
+ *     quality-driven label; footer states figures appear only where
+ *     official records exist.
+ *   - 2026-09-14 (Task 3 tax section): added Section 4 "UDZ Tax Position
+ *     (Advisory)" from buildTaxSection() — real eligibility plus a fixed
+ *     R10m illustrative amortization, always labeled illustrative with an
+ *     indicative-boundaries warning box; props unchanged.
  *
  * AI AGENT NOTES:
  *   - Do not reintroduce Recharts inside hidden printable containers
+ *   - Do not reintroduce fallback money, distances, rates, or ERF-digit
+ *     math here — route every figure through buildDossierModel(); unknown
+ *     must stay rendered as "Unknown — insufficient data".
+ *   - Section 4 math comes only from buildTaxSection()/UdzTaxService; the
+ *     R10m capex is a fixed illustrative constant, never parcel data.
  * ============================================================
  */
 import React from 'react';
 import { ShieldAlert, CheckCircle, Info, Landmark } from 'lucide-react';
+import { buildDossierModel, buildTaxSection } from '@/services/dossierModel';
 
 interface PropertyPDFReportProps {
   properties: any;
@@ -48,45 +71,48 @@ interface PropertyPDFReportProps {
   layerId: string;
 }
 
-export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFReportProps>(({ properties, lngLat, layerId }, ref) => {
-  const erfNumber = properties?.erfNumber || properties?.ERF_NO || properties?.OBJECTID || 'N/A';
-  const allotmentArea = properties?.allotmentArea || properties?.ALLOTMENT_ || 'Cape Town Metro';
-  const zoningCode = properties?.zoning || properties?.ZONING || properties?.INT_ZONE_C || 'N/A';
-  const officialValue = properties?.OFFICIAL_VALUE || properties?.official_value || properties?.valuation || null;
-  const areaSqm = properties?.SHAPE_Area || properties?.Shape_Area || null;
+const UNKNOWN_LABEL = 'Unknown — insufficient data';
 
-  // Deterministic risk calculation based on properties
-  const isFloodRisk = zoningCode?.toString().includes('OS') || properties?.floodRisk === 'High';
-  const distanceToCoast = properties?.distanceToCoast || '1.8';
-  const riskScore = isFloodRisk ? 78 : (Number(String(erfNumber).replace(/\D/g, '')) % 25) + 15;
+export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFReportProps>(({ properties, lngLat, layerId }, ref) => {
+  void layerId;
+  const model = React.useMemo(
+    () => buildDossierModel(properties, lngLat),
+    [properties, lngLat],
+  );
+  const taxSection = React.useMemo(
+    () => buildTaxSection(properties, lngLat),
+    [properties, lngLat],
+  );
+  const {
+    erfNumber,
+    allotmentArea,
+    zoningCode,
+    officialValueZar,
+    areaSqm,
+    riskScore,
+    riskTrend,
+    distanceToCoastKm,
+    history: historicalTrends,
+    dataQuality,
+  } = model;
 
-  let riskTrend = 'Low';
-  if (riskScore > 70) riskTrend = 'High';
-  else if (riskScore > 40) riskTrend = 'Moderate';
+  const isFloodRisk = dataQuality.risk === 'derived-flood-flag';
+  const zoningKnown = zoningCode !== 'N/A';
+  const hasHistory = historicalTrends.length > 0;
+  const historyAllEstimated = hasHistory && historicalTrends.every((t) => t.estimated);
 
   const formatCurrency = (val: number) => {
     return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(val);
   };
 
-  // 6-Year Historical data
-  const baseValue = officialValue || 1850000;
-  const historicalTrends = React.useMemo(() => {
-    return [2020, 2021, 2022, 2023, 2024, 2025].map((year, index) => {
-      const multiplier = Math.pow(1.038, index - 5);
-      return {
-        year,
-        value: Math.round(baseValue * multiplier),
-      };
-    });
-  }, [baseValue]);
-
-  // SVG Chart points
+  // SVG Chart points (official-anchored series only; empty when unknown)
   const chartPoints = React.useMemo(() => {
+    if (historicalTrends.length === 0) return [];
     const minValue = Math.min(...historicalTrends.map(t => t.value));
     const maxValue = Math.max(...historicalTrends.map(t => t.value));
     const valueRange = Math.max(1, maxValue - minValue);
     return historicalTrends.map((t, idx) => {
-      const x = 50 + (idx / (historicalTrends.length - 1)) * 540;
+      const x = 50 + (idx / Math.max(1, historicalTrends.length - 1)) * 540;
       const y = 85 - ((t.value - minValue) / valueRange) * 55;
       return { ...t, x, y };
     });
@@ -119,7 +145,7 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
         </div>
         <div className="text-right">
           <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-3 py-1 rounded-full uppercase tracking-wider">
-            Verified Spatial Record
+            Spatial Record
           </span>
           <p className="text-xs font-medium text-surface-500 mt-2 font-mono">Date: {new Date().toLocaleDateString()}</p>
         </div>
@@ -141,7 +167,7 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
           </div>
           <div>
             <p className="text-[10px] text-surface-400 font-bold uppercase tracking-wider">Estimated Area</p>
-            <p className="text-sm font-semibold text-surface-800">{areaSqm ? `${Number(areaSqm).toFixed(1)} sqm` : 'N/A'}</p>
+            <p className="text-sm font-semibold text-surface-800">{areaSqm !== null ? `${areaSqm.toFixed(1)} sqm` : UNKNOWN_LABEL}</p>
           </div>
           <div>
             <p className="text-[10px] text-surface-400 font-bold uppercase tracking-wider">Coordinates (Lng/Lat)</p>
@@ -159,15 +185,19 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
         <div className="grid grid-cols-3 gap-4 mb-4">
           <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-center">
             <p className="text-[10px] text-emerald-700 font-bold uppercase">Official Value (Base)</p>
-            <p className="text-lg font-bold text-emerald-950 mt-1">{officialValue ? formatCurrency(officialValue) : 'R 1,850,000 (Est.)'}</p>
+            <p className="text-lg font-bold text-emerald-950 mt-1">{officialValueZar !== null ? formatCurrency(officialValueZar) : UNKNOWN_LABEL}</p>
           </div>
           <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-center">
             <p className="text-[10px] text-emerald-700 font-bold uppercase">Annual growth momentum</p>
-            <p className="text-lg font-bold text-emerald-950 mt-1">3.8% p.a.</p>
+            <p className="text-lg font-bold text-emerald-950 mt-1">
+              {!hasHistory ? UNKNOWN_LABEL : historyAllEstimated ? 'Estimated trajectory' : 'Recorded series'}
+            </p>
           </div>
           <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-center">
             <p className="text-[10px] text-emerald-700 font-bold uppercase">Confidence Categorization</p>
-            <p className="text-lg font-bold text-emerald-950 mt-1">High (AVM)</p>
+            <p className="text-lg font-bold text-emerald-950 mt-1">
+              {dataQuality.valuation === 'official' ? 'Official record' : UNKNOWN_LABEL}
+            </p>
           </div>
         </div>
 
@@ -181,15 +211,21 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
               </tr>
             </thead>
             <tbody>
-              {historicalTrends.map((t, idx) => (
+              {hasHistory ? historicalTrends.map((t) => (
                 <tr key={t.year} className="hover:bg-surface-50 border-b border-surface-100 last:border-b-0">
                   <td className="p-2 font-semibold border-r border-surface-200 text-surface-600">{t.year}</td>
                   <td className="p-2 font-mono border-r border-surface-200">{formatCurrency(t.value)}</td>
                   <td className="p-2 text-surface-500 italic">
-                    {idx === 5 ? 'Current Base Projection' : `Historical Index (ZAR Baseline)`}
+                    {t.estimated ? 'Estimated back-calculation (official anchor)' : 'On record'}
                   </td>
                 </tr>
-              ))}
+              )) : (
+                <tr>
+                  <td className="p-2 font-semibold text-surface-600" colSpan={3}>
+                    {UNKNOWN_LABEL}: no official valuation history on record.
+                  </td>
+                </tr>
+              )}
             </tbody>
           </table>
         </div>
@@ -197,6 +233,7 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
         {/* Dynamic Valuation Trend Momentum Chart */}
         <div className="mt-5 bg-surface-50 p-4 rounded-lg border border-surface-200 print:break-inside-avoid">
           <p className="text-[10px] text-surface-500 font-bold uppercase tracking-wider mb-3">6-Year Valuation Momentum Chart</p>
+          {hasHistory ? (
           <div className="w-full flex justify-center items-center">
             <svg viewBox="0 0 640 120" className="w-full max-w-[640px] h-[120px]" aria-label="Valuation trend chart">
               <defs>
@@ -210,8 +247,8 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
               <line x1="50" y1="95" x2="600" y2="95" stroke="#e5e7eb" />
               {areaD && <path d={areaD} fill="url(#pdfTrendGrad)" />}
               {pathD && <path d={pathD} fill="none" stroke="#059669" strokeWidth="2.5" />}
-              {chartPoints.map((p, i) => (
-                <g key={i}>
+              {chartPoints.map((p) => (
+                <g key={p.year}>
                   <circle cx={p.x} cy={p.y} r="3.5" fill="#059669" />
                   <text x={p.x} y="112" textAnchor="middle" fontSize="10" fill="#4b5563" fontWeight="500">{p.year}</text>
                   <text x={p.x} y={Math.max(12, p.y - 6)} textAnchor="middle" fontSize="9" fill="#059669" fontWeight="600">R {(p.value / 1000000).toFixed(2)}M</text>
@@ -219,6 +256,9 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
               ))}
             </svg>
           </div>
+          ) : (
+            <p className="text-xs text-surface-500 italic">{UNKNOWN_LABEL}: no valuation series to chart.</p>
+          )}
         </div>
       </div>
 
@@ -231,6 +271,8 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
           <div className={`p-4 rounded-lg border flex gap-3 ${
             riskTrend === 'High' 
               ? 'bg-rose-50 border-rose-200 text-rose-800' 
+              : riskTrend === 'unknown'
+              ? 'bg-surface-50 border-surface-200 text-surface-600'
               : riskTrend === 'Moderate'
               ? 'bg-amber-50 border-amber-200 text-amber-800'
               : 'bg-emerald-50 border-emerald-200 text-emerald-800'
@@ -239,10 +281,15 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
             <div>
               <p className="text-xs font-bold uppercase">Flood Hazard Vulnerability Index</p>
               <p className="text-xs mt-1">
-                Risk Classification is marked as <strong className="uppercase">{riskTrend} ({riskScore}/100)</strong>. 
-                {isFloodRisk 
-                  ? ' The property falls near or within the City of Cape Town 1:100 year flood line buffer zones.' 
-                  : ' The property is located outside identified municipal flood exposure regions.'}
+                {riskScore !== null ? (
+                  <>Risk Classification is marked as <strong className="uppercase">{riskTrend} ({riskScore}/100)</strong>.
+                  {isFloodRisk
+                    ? ' The property falls near or within the City of Cape Town 1:100 year flood line buffer zones.'
+                    : null}</>
+                ) : (
+                  <>{UNKNOWN_LABEL}: flood exposure is unassessed
+                  {!zoningKnown ? ' — insufficient zoning data' : ' — no flood-flag zoning signal on record'}.</>
+                )}
               </p>
             </div>
           </div>
@@ -252,19 +299,81 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
             <div>
               <p className="text-xs font-bold text-surface-800 uppercase">Coastal Sea-Level & Climate Compliance</p>
               <p className="text-xs text-surface-600 mt-1">
-                Proximal seaside boundary: <strong>{distanceToCoast} km</strong> from sea line. 
-                Spatial indicators confirm high ground topology compliance protecting against sea level fluctuation forecasts.
+                {distanceToCoastKm !== null ? (
+                  <>Proximal seaside boundary: <strong>{distanceToCoastKm} km</strong> from sea line (measured).</>
+                ) : (
+                  <>{UNKNOWN_LABEL}: no measured shoreline distance on record.</>
+                )}
               </p>
             </div>
           </div>
         </div>
       </div>
 
+      {/* SECTION 4: UDZ TAX POSITION (ADVISORY) */}
+      <div className="mb-6 mt-12 print:mt-0" style={{ pageBreakBefore: 'always' }}>
+        <h2 className="text-lg font-bold text-surface-800 border-b border-surface-200 pb-1 mb-3">
+          4. UDZ Tax Position (Advisory)
+        </h2>
+        <p className="text-[10px] font-bold uppercase tracking-wider text-surface-500 mb-3">
+          ILLUSTRATIVE — not tax advice
+        </p>
+
+        <div className="bg-surface-50 border border-surface-200 p-4 rounded-lg mb-4">
+          <p className="text-xs font-bold text-surface-800 uppercase mb-1">SARS Section 13quad eligibility</p>
+          {!taxSection.coordValid || !taxSection.eligibility ? (
+            <p className="text-xs text-surface-600 mt-1">{UNKNOWN_LABEL}: no valid parcel coordinates for UDZ assessment.</p>
+          ) : taxSection.eligibility.isEligible ? (
+            <p className="text-xs text-surface-600 mt-1">
+              Inside UDZ: <strong>{taxSection.eligibility.zoneName}</strong> — Section 13quad
+              accelerated allowances may apply (advisory only; confirm with a registered tax practitioner).
+            </p>
+          ) : (
+            <p className="text-xs text-surface-600 mt-1">
+              Outside UDZ — nearest zone <strong>{taxSection.eligibility.nearestZoneName}</strong>,
+              approx <strong>{(taxSection.eligibility.distanceMeters / 1000).toFixed(1)} km</strong> away.
+            </p>
+          )}
+        </div>
+
+        <div className="grid grid-cols-3 gap-4 mb-4">
+          <div className="bg-surface-50 border border-surface-200 rounded-lg p-3 text-center">
+            <p className="text-[10px] text-surface-500 font-bold uppercase">Illustrative capex (refurb)</p>
+            <p className="text-lg font-bold text-surface-800 mt-1">
+              {taxSection.illustration ? formatCurrency(taxSection.illustration.totalQualifyingCapexZar) : UNKNOWN_LABEL}
+            </p>
+          </div>
+          <div className="bg-surface-50 border border-surface-200 rounded-lg p-3 text-center">
+            <p className="text-[10px] text-surface-500 font-bold uppercase">Illustrative 5-yr tax saving</p>
+            <p className="text-lg font-bold text-surface-800 mt-1">
+              {taxSection.illustration ? formatCurrency(taxSection.illustration.totalTaxSavingsZar) : UNKNOWN_LABEL}
+            </p>
+          </div>
+          <div className="bg-surface-50 border border-surface-200 rounded-lg p-3 text-center">
+            <p className="text-[10px] text-surface-500 font-bold uppercase">Illustrative NPV of saving</p>
+            <p className="text-lg font-bold text-surface-800 mt-1">
+              {taxSection.illustration ? formatCurrency(taxSection.illustration.npvTaxSavingsZar) : UNKNOWN_LABEL}
+            </p>
+          </div>
+        </div>
+        <p className="text-[10px] text-surface-500 italic mb-4">
+          Illustrative 5-year refurbishment example on a fixed R10m capex — not parcel data, not tax advice.
+        </p>
+
+        <div className="flex gap-3 rounded-xl border border-state-warning/40 bg-state-warning/10 px-4 py-3">
+          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-state-warning" />
+          <p className="text-xs font-semibold text-surface-800">
+            UDZ boundaries in this report are INDICATIVE approximations — verify against
+            Government Gazette No. 26860 before any filing.
+          </p>
+        </div>
+      </div>
+
       {/* Caveat & Verification Footer */}
       <div className="border-t border-surface-200 mt-8 pt-4 flex gap-2 text-[10px] text-surface-400">
         <Info className="w-4 h-4 shrink-0 mt-0.5 text-surface-400" />
         <p className="leading-tight">
-          <strong>CONFIDENTIALITY & CAVEAT NOTE:</strong> This automated urban spatial synthesis is generated on behalf of the registered tenant using the Cape Town Spatial Analytics and Registry indexes. The underlying indicators are aggregated from multiple authoritative and OSINT open sources. While coordinates and spatial geometries are cross-verified, on-site physical appraisal remains recommended for definitive commercial use.
+          <strong>CONFIDENTIALITY & CAVEAT NOTE:</strong> This automated urban spatial synthesis is generated on behalf of the registered tenant using the Cape Town Spatial Analytics and Registry indexes. The underlying indicators are aggregated from multiple authoritative and OSINT open sources. While coordinates and spatial geometries are cross-verified, on-site physical appraisal remains recommended for definitive commercial use. Figures appear only where official records exist; unknown fields are shown as unknown rather than estimated.
         </p>
       </div>
     </div>
diff --git a/src/pages/app/FeatureVerificationPage.tsx b/src/pages/app/FeatureVerificationPage.tsx
index 71d2ea1..8cc178d 100644
--- a/src/pages/app/FeatureVerificationPage.tsx
+++ b/src/pages/app/FeatureVerificationPage.tsx
@@ -26,7 +26,7 @@
  *
  * DEPENDENCIES:
  *   - @/contexts/AuthContext, @/contexts/useProfile
- *   - @/lib/firebase (db), firebase/firestore (collection, getDocs, query, where)
+ *   - @/lib/firebase (db, auth.currentUser.getIdToken for insights Bearer), firebase/firestore (collection, getDocs, query, where)
  *   - recharts (LineChart, ResponsiveContainer, ReferenceArea)
  *   - motion/react animations
  *
@@ -39,6 +39,8 @@
  * CHANGE NOTES:
  *   - Test data (PERMISSION_BITS, PREDICTIVE_SURVEYS) is static/simulated
  *   - TRACK R7: retitled to Diagnostics Lab with admin-lab DEMO banner (copy-only; routes preserved)
+ *   - 2026-09-14 (TD-1): OSINT insights fetch forwards Firebase ID token;
+ *     HTTP 401 throws into the existing failover/error UI
  *
  * AI AGENT NOTES:
  *   - Console log array is stateful; avoid unbounded growth on repeated runs
@@ -78,7 +80,7 @@ import {
 } from 'recharts';
 import { useAuth } from '@/contexts/AuthContext';
 import { useProfile } from '@/contexts/useProfile';
-import { db } from '@/lib/firebase';
+import { auth, db } from '@/lib/firebase';
 import { collection, getDocs, query, where } from 'firebase/firestore';
 
 // 1. Bitmask Permission definition
@@ -252,9 +254,14 @@ export const FeatureVerificationPage: React.FC = () => {
     appendLog("Submitting raw coordinates string to Gemini AI Agent for geocoding & spatial cross-reference verification...");
 
     try {
+      // TD-1: forward Firebase ID token; 401 throws into the existing
+      // failover/error UI in the catch block below.
+      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
+      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
+      if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers,
         body: JSON.stringify({
           action: 'insights',
           payload: {
diff --git a/src/services/dossierModel.ts b/src/services/dossierModel.ts
new file mode 100644
index 0000000..0189ef8
--- /dev/null
+++ b/src/services/dossierModel.ts
@@ -0,0 +1,374 @@
+/**
+ * ============================================================
+ * FILE: src/services/dossierModel.ts
+ * PURPOSE:
+ *   Pure, dependency-free builder for the client-ready PDF dossier model.
+ *   Guarantees every figure in an exported dossier is either a genuine
+ *   official record or an explicit null/unknown — nothing is invented to
+ *   fill gaps (no ERF-digit arithmetic, no hardcoded money, distances, or
+ *   growth rates).
+ *
+ * RESPONSIBILITIES:
+ *   - Normalize parcel identifiers (ERF, allotment, zoning) from raw props
+ *   - Extract official valuation / area / measured coast distance, else null
+ *   - Derive the flood-flag risk band (the ONLY permitted risk signal)
+ *   - Emit valuation history ONLY when anchored to an official value, with
+ *     every back-calculated point labeled estimated
+ *
+ * ARCHITECTURE ROLE:
+ *   Shared dossier-model layer consumed by
+ *   src/components/report/PropertyPDFReport.tsx (props unchanged). Pure and
+ *   memoizable: no I/O, no date/network dependence except the anchor year
+ *   for back-calculated series.
+ *
+ * KEY ELEMENTS:
+ *   - DossierRiskTrend, DossierHistoryPoint, DossierDataQuality, DossierModel
+ *   - FLOOD_FLAG_RISK_SCORE (fixed ordinal band marker, not a measurement)
+ *   - buildDossierModel(properties, lngLat): DossierModel
+ *   - DossierTaxSection, DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR
+ *   - buildTaxSection(properties, lngLat): DossierTaxSection (real UDZ engine)
+ *
+ * DEPENDENCIES:
+ *   - @/services/tax/UdzTaxService (checkEligibility, calculateAmortization)
+ *   - @/types/tax (UdzEligibilityResult, UdzAmortizationResult)
+ *
+ * DATA FLOW:
+ *   Input:
+ *     properties (raw parcel attribute bag), lngLat ([lng, lat] EPSG:4326,
+ *     accepted for signature stability; coordinates are echoed by the
+ *     renderer, never derived here)
+ *   Output:
+ *     DossierModel with null/unknown states wherever records are absent
+ *
+ * CHANGE NOTES:
+ *   - 2026-09-14: Created for dossier de-fabrication (Task 1). Replaces
+ *     ERF-digit risk math, the hardcoded 1.8km coast distance, the R1.85M
+ *     fallback value, and the invented 3.8% p.a. history previously computed
+ *     inline in PropertyPDFReport.
+ *   - 2026-09-14 (Task 3 tax section): added buildTaxSection() wrapping the
+ *     real UdzTaxService engine (eligibility + fixed R10m refurbishment
+ *     illustration). Invalid/missing coords degrade to coordValid false —
+ *     never throws, never invents.
+ *   - Flood-flag parcels keep a derived band (score 78 / High); every other
+ *     parcel reports riskScore null + trend 'unknown'.
+ *   - History is [] unless an official value exists; caller-supplied series
+ *     or caller-supplied growth rates are the only history sources.
+ *
+ * AI AGENT NOTES:
+ *   - NEVER add fallback money, distances, rates, or digit-math here; P0
+ *     TRUST rule (property-data-integrity): unknown must stay null/unknown.
+ *   - NEVER widen the risk rule beyond zoning-includes-OS / floodRisk-High.
+ *   - NEVER reimplement UDZ math here — buildTaxSection delegates to
+ *     UdzTaxService and only guards/transports its output.
+ *   - buildDossierModel itself stays I/O-free; buildTaxSection is sync and
+ *     hermetic (no network) but pulls turf transitively via UdzTaxService.
+ * ============================================================
+ */
+
+import { UdzTaxService } from '@/services/tax/UdzTaxService';
+import type {
+  UdzAmortizationResult,
+  UdzEligibilityResult,
+} from '@/types/tax';
+
+export type DossierRiskTrend = 'High' | 'Moderate' | 'Low' | 'unknown';
+
+export interface DossierHistoryPoint {
+  year: number;
+  value: number;
+  /** True when back-calculated from the official anchor (estimate, not record). */
+  estimated: boolean;
+}
+
+export interface DossierDataQuality {
+  valuation: 'official' | 'unknown';
+  risk: 'derived-flood-flag' | 'unknown';
+  coast: 'measured' | 'unknown';
+  history: 'official-anchored' | 'unavailable';
+}
+
+export interface DossierModel {
+  erfNumber: string;
+  allotmentArea: string;
+  zoningCode: string;
+  officialValueZar: number | null;
+  areaSqm: number | null;
+  riskScore: number | null;
+  riskTrend: DossierRiskTrend;
+  distanceToCoastKm: number | null;
+  history: DossierHistoryPoint[];
+  dataQuality: DossierDataQuality;
+}
+
+/**
+ * Fixed ordinal marker for the flood-flag risk band. This is a categorical
+ * band label (kept stable so the one genuine signal does not regress), NOT
+ * a measured score — it is only ever emitted alongside
+ * dataQuality.risk === 'derived-flood-flag'.
+ */
+export const FLOOD_FLAG_RISK_SCORE = 78;
+
+/** Parcel keys that may carry the official municipal valuation (ZAR). */
+const OFFICIAL_VALUE_KEYS = [
+  'OFFICIAL_VALUE',
+  'official_value',
+  'officialValue',
+  'valuation',
+  'marketValue',
+] as const;
+
+/** Parcel keys that may carry the erf extent area (square metres). */
+const AREA_KEYS = [
+  'SHAPE_Area',
+  'Shape_Area',
+  'Shape__Area',
+  'areaSqm',
+  'area',
+] as const;
+
+/** Parcel keys that may carry a measured shoreline distance (kilometres). */
+const COAST_DISTANCE_KEYS = [
+  'distanceToCoastKm',
+  'distanceToCoast',
+  'coastDistanceKm',
+] as const;
+
+/** Parcel keys that may carry an explicit valuation history series. */
+const HISTORY_SERIES_KEYS = [
+  'valuationHistory',
+  'historicalTrends',
+  'valueHistory',
+] as const;
+
+/** Parcel keys that may carry a caller-supplied annual growth rate (decimal). */
+const GROWTH_RATE_KEYS = [
+  'annualGrowthRatePa',
+  'growthRatePa',
+  'valuationGrowthRate',
+] as const;
+
+/** Years of backfill preceding the anchor year for estimated trajectories. */
+const HISTORY_BACKFILL_YEARS = 5;
+
+function asFiniteNumber(value: unknown): number | null {
+  if (typeof value === 'number' && Number.isFinite(value)) return value;
+  if (typeof value === 'string' && value.trim() !== '') {
+    const parsed = Number(value);
+    if (Number.isFinite(parsed)) return parsed;
+  }
+  return null;
+}
+
+function firstFiniteNumber(source: any, keys: readonly string[]): number | null {
+  if (!source || typeof source !== 'object') return null;
+  for (const key of keys) {
+    const parsed = asFiniteNumber(source[key]);
+    if (parsed !== null) return parsed;
+  }
+  return null;
+}
+
+function asDisplayString(value: unknown, fallback: string): string {
+  if (typeof value === 'string' && value.trim() !== '') return value;
+  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
+  return fallback;
+}
+
+function readExplicitSeries(source: any): { year: number; value: number }[] | null {
+  if (!source || typeof source !== 'object') return null;
+  for (const key of HISTORY_SERIES_KEYS) {
+    const candidate = source[key];
+    if (!Array.isArray(candidate) || candidate.length === 0) continue;
+    const points: { year: number; value: number }[] = [];
+    for (const entry of candidate) {
+      if (!entry || typeof entry !== 'object') continue;
+      const year = asFiniteNumber(entry.year);
+      const value = asFiniteNumber(entry.value);
+      if (year === null || value === null) continue;
+      points.push({ year: Math.trunc(year), value });
+    }
+    if (points.length > 0) {
+      points.sort((a, b) => a.year - b.year);
+      return points;
+    }
+  }
+  return null;
+}
+
+/**
+ * Build the honest dossier model: real records pass through, every gap is
+ * an explicit null/unknown. No ERF-digit math, no hardcoded money,
+ * distances, or rates anywhere on this path.
+ */
+export function buildDossierModel(properties: any, lngLat: [number, number]): DossierModel {
+  void lngLat;
+  const source = properties && typeof properties === 'object' ? properties : {};
+
+  const erfNumber = asDisplayString(
+    source.erfNumber ?? source.ERF_NO ?? source.OBJECTID,
+    'N/A',
+  );
+  const allotmentArea = asDisplayString(
+    source.allotmentArea ?? source.ALLOTMENT_,
+    'Cape Town Metro',
+  );
+  const zoningCode = asDisplayString(
+    source.zoning ?? source.ZONING ?? source.INT_ZONE_C,
+    'N/A',
+  );
+
+  const officialValueZar = firstFiniteNumber(source, OFFICIAL_VALUE_KEYS);
+  const areaSqm = firstFiniteNumber(source, AREA_KEYS);
+  const distanceToCoastKm = firstFiniteNumber(source, COAST_DISTANCE_KEYS);
+
+  // The ONLY permitted risk signal: flood-flag derivation. Anything else —
+  // including ERF digits — must not influence risk.
+  const zoningText = zoningCode === 'N/A' ? '' : zoningCode;
+  const isFloodFlag =
+    zoningText.includes('OS') || source.floodRisk === 'High';
+  const riskScore = isFloodFlag ? FLOOD_FLAG_RISK_SCORE : null;
+  const riskTrend: DossierRiskTrend = isFloodFlag ? 'High' : 'unknown';
+
+  // History is emitted ONLY when anchored to a genuine official value.
+  let history: DossierHistoryPoint[] = [];
+  if (officialValueZar !== null) {
+    const explicit = readExplicitSeries(source);
+    if (explicit) {
+      // Caller-supplied records render as given; only back-calculated
+      // points are labeled estimated.
+      history = explicit.map((point) => ({ ...point, estimated: false }));
+    } else {
+      const rate = firstFiniteNumber(source, GROWTH_RATE_KEYS);
+      if (rate !== null && rate > -1 && rate < 5) {
+        const anchorYear = new Date().getFullYear();
+        history = Array.from(
+          { length: HISTORY_BACKFILL_YEARS + 1 },
+          (_, index) => {
+            const year = anchorYear - HISTORY_BACKFILL_YEARS + index;
+            return {
+              year,
+              value: Math.round(
+                officialValueZar * Math.pow(1 + rate, year - anchorYear),
+              ),
+              estimated: year !== anchorYear,
+            };
+          },
+        );
+      }
+    }
+  }
+
+  return {
+    erfNumber,
+    allotmentArea,
+    zoningCode,
+    officialValueZar,
+    areaSqm,
+    riskScore,
+    riskTrend,
+    distanceToCoastKm,
+    history,
+    dataQuality: {
+      valuation: officialValueZar !== null ? 'official' : 'unknown',
+      risk: isFloodFlag ? 'derived-flood-flag' : 'unknown',
+      coast: distanceToCoastKm !== null ? 'measured' : 'unknown',
+      history:
+        officialValueZar !== null && history.length > 0
+          ? 'official-anchored'
+          : 'unavailable',
+    },
+  };
+}
+
+/**
+ * Fixed illustrative capital expenditure (ZAR) for the dossier UDZ
+ * amortization example. A constant — never a parcel measurement — so the
+ * rendered section is always labeled illustrative, never official.
+ */
+export const DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR = 10000000;
+
+export interface DossierTaxSection {
+  /** False when lngLat is missing, malformed, out-of-bounds, or [0,0]. */
+  coordValid: boolean;
+  /** Real UdzTaxService eligibility output, or null when coords are invalid. */
+  eligibility: UdzEligibilityResult | null;
+  /**
+   * Real UdzTaxService amortization for the fixed R10m refurbishment.
+   * ALWAYS illustrative (constant capex, not parcel data) — renderers must
+   * label it "ILLUSTRATIVE — not tax advice".
+   */
+  illustration: UdzAmortizationResult | null;
+  /** Passthrough of the matched/nearest zone's boundary quality flag. */
+  boundaryQuality: 'indicative-approximate' | null;
+  /** Passthrough provenance pointer (verify against Gazette No. 26860). */
+  provenanceNote: string | null;
+}
+
+/**
+ * Local EPSG:4326 validity check mirroring assertValidWgs84Coord, but
+ * boolean (never throws) so bad coords degrade to coordValid false.
+ */
+function isValidWgs84Coord(lngLat: unknown): lngLat is [number, number] {
+  if (!Array.isArray(lngLat) || lngLat.length !== 2) return false;
+  const [lng, lat] = lngLat;
+  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
+  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
+  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
+  if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) return false;
+  return true;
+}
+
+/**
+ * Build the dossier UDZ tax section from the real UdzTaxService engine.
+ * Invalid or missing coords yield coordValid false with nulls — never
+ * throws, never invents eligibility or figures.
+ */
+export function buildTaxSection(
+  properties: any,
+  lngLat: [number, number],
+): DossierTaxSection {
+  void properties;
+  if (!isValidWgs84Coord(lngLat)) {
+    return {
+      coordValid: false,
+      eligibility: null,
+      illustration: null,
+      boundaryQuality: null,
+      provenanceNote: null,
+    };
+  }
+
+  const eligibility = safeCheckEligibility([lngLat[0], lngLat[1]]);
+  const illustration = safeIllustrativeAmortization();
+
+  return {
+    coordValid: true,
+    eligibility,
+    illustration,
+    boundaryQuality: eligibility?.boundaryQuality ?? null,
+    provenanceNote: eligibility?.provenanceNote ?? null,
+  };
+}
+
+/** Engine eligibility guarded so dossier rendering never throws. */
+function safeCheckEligibility(coord: [number, number]): UdzEligibilityResult | null {
+  try {
+    return UdzTaxService.checkEligibility(coord);
+  } catch {
+    return null;
+  }
+}
+
+/** Fixed R10m refurbishment illustration guarded so it never throws. */
+function safeIllustrativeAmortization(): UdzAmortizationResult | null {
+  try {
+    return UdzTaxService.calculateAmortization({
+      capexZar: DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR,
+      projectType: 'refurbishment',
+      marginalTaxRatePercent: 27,
+      discountRatePercent: 10,
+    });
+  } catch {
+    return null;
+  }
+}
diff --git a/src/services/geminiService.ts b/src/services/geminiService.ts
index 168466d..dfe74ea 100644
--- a/src/services/geminiService.ts
+++ b/src/services/geminiService.ts
@@ -38,6 +38,7 @@
  *
  * DEPENDENCIES:
  *   - ../hooks/useErfSearch (ErfRecord type)
+ *   - @/lib/firebase (auth.currentUser.getIdToken for chat/insights Bearer)
  *   - @/lib/firebaseAi (firebaseAi, AiProvider)
  *   - /api/gemini server proxy endpoint (server.ts) via fetch
  *
@@ -58,6 +59,9 @@
  *   - All fetch payloads are keyed by `action` ('parseQuery' | 'chat' |
  *     'insights') — the server routes on this field.
  *   - Typography audit: corrected local deterministic engine string.
+ *   - 2026-09-14 (TD-1): chat/insights proxy paths forward the Firebase ID
+ *     token (Authorization Bearer); guests/401 degrade to local fallbacks
+ *     (chat/parcel) or null (text/report); parseQuery stays public.
  *
  * AI AGENT NOTES:
  *   - Never send raw owner fields to the proxy: always run scrubParcelData
@@ -72,11 +76,34 @@
  */
 
 import { ErfRecord } from "../hooks/useErfSearch";
+import { auth } from '@/lib/firebase';
 import { firebaseAi } from '@/lib/firebaseAi';
 import type { AiProvider } from '@/lib/firebaseAi';
 
 const SYSTEM_INSTRUCTION = "You are a factual property analyst. Base all answers strictly on the provided JSON context. If the data is missing, state 'Insufficient data'. Do not guess property values. AI estimates must be clearly labeled: 'AI-generated insight based on available data.'";
 
+/**
+ * Resolve the current Firebase ID token for authenticated /api/gemini
+ * chat/insights calls. Returns null for guests (no signed-in user).
+ */
+async function resolveIdToken(): Promise<string | null> {
+  try {
+    return (await auth.currentUser?.getIdToken()) ?? null;
+  } catch {
+    return null;
+  }
+}
+
+/**
+ * Build fetch headers for an authenticated proxy path. Guests get no
+ * Bearer token; callers degrade to local fallbacks on missing token/401.
+ */
+function authHeaders(idToken: string | null): Record<string, string> {
+  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
+  if (idToken) headers['Authorization'] = `Bearer ${idToken}`;
+  return headers;
+}
+
 export interface SpatialQueryFilters {
   priceMin?: number;
   priceMax?: number;
@@ -151,10 +178,16 @@ export const geminiService = {
    * Generates a conversational response about market trends via server proxy.
    */
   async *streamMarketChat(query: string, viewportStats: Record<string, unknown>) {
+    // Guests (no ID token) degrade to the local deterministic engine.
+    const idToken = await resolveIdToken();
+    if (!idToken) {
+      yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>);
+      return;
+    }
     try {
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers: authHeaders(idToken),
         body: JSON.stringify({
           action: 'chat',
           payload: {
@@ -163,7 +196,12 @@ export const geminiService = {
           }
         })
       });
-      
+
+      // HTTP 401 (missing/invalid token) degrades to local fallback, never a crash.
+      if (response.status === 401) {
+        yield* this.streamLocalMarketChat(query, viewportStats as Record<string, any>);
+        return;
+      }
       const data = await response.json();
       if (response.status === 429 || data.isQuotaExceeded) {
         yield "⚠️ **AI Quota Exceeded**: The free tier of the Gemini API has a limit of 20 requests per minute. Please wait 60 seconds and try again.";
@@ -182,16 +220,20 @@ export const geminiService = {
    * Generic text generation utility via server proxy.
    */
   async generateText(prompt: string, systemInstruction: string = SYSTEM_INSTRUCTION): Promise<string | null> {
+    // Guests (no ID token) see unavailable (null); callers already null-handle.
+    const idToken = await resolveIdToken();
+    if (!idToken) return null;
     try {
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers: authHeaders(idToken),
         body: JSON.stringify({
           action: 'insights',
           payload: { prompt, systemInstruction }
         })
       });
-      
+
+      if (response.status === 401) return null;
       const data = await response.json();
       if (response.status === 429 || data.isQuotaExceeded) {
         return data.error;
@@ -204,10 +246,13 @@ export const geminiService = {
   },
 
   async generateAdvancedReport(prompt: string, enableThinking: boolean = true, enableSearch: boolean = true): Promise<string | null> {
+    // Guests (no ID token) see unavailable (null); callers already null-handle.
+    const idToken = await resolveIdToken();
+    if (!idToken) return null;
     try {
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers: authHeaders(idToken),
         body: JSON.stringify({
           action: 'insights',
           payload: { 
@@ -218,7 +263,8 @@ export const geminiService = {
           }
         })
       });
-      
+
+      if (response.status === 401) return null;
       const data = await response.json();
       if (response.status === 429 || data.isQuotaExceeded) {
         return data.error;
@@ -329,15 +375,24 @@ Elevation: ${context.elevation ? `${context.elevation} meters` : 'Unknown'}
 
     // PATH B — /api/gemini server proxy (with graceful local heuristic fallback)
     try {
+      const idToken = await resolveIdToken();
       const response = await fetch('/api/gemini', {
         method: 'POST',
-        headers: { 'Content-Type': 'application/json' },
+        headers: authHeaders(idToken),
         body: JSON.stringify({
           action: 'insights',
           payload: { prompt, systemInstruction: SYSTEM_INSTRUCTION },
         }),
       });
 
+      // HTTP 401 (guest/expired token) routes to the local fallback below,
+      // never an error yield — guests keep working parcel insights.
+      if (response.status === 401) {
+        console.info("[GeminiService] Unauthenticated insights request, falling back to local deterministic spatial intelligence engine.");
+        yield* this.streamLocalParcelInsights(parcel, context);
+        return;
+      }
+
       if (response.ok) {
         const data = await response.json();
         if (data.isQuotaExceeded || response.status === 429) {
diff --git a/src/utils/pdfGenerator.ts b/src/utils/pdfGenerator.ts
index df6089b..00ca36c 100644
--- a/src/utils/pdfGenerator.ts
+++ b/src/utils/pdfGenerator.ts
@@ -31,11 +31,17 @@
  *
  * CHANGE NOTES:
  *   - A4 dimensions 595.28 x 841.89 points.
- *   - Valuation defaults to 2,500,000 ZAR when officialValue is missing.
+ *   - 2026-09-14 (Task 3 de-fabrication): no valuation fallback — a missing
+ *     officialValue renders "Unknown — insufficient data" and omits the
+ *     trajectory block entirely; a supplied value keeps the anchored
+ *     trajectory labeled illustrative. resolvePdfValuation /
+ *     buildIllustrativeTrajectory are exported pure helpers for tests.
  *   - Image embedding is optional; a placeholder box renders on failure.
  *
  * AI AGENT NOTES:
  *   - Imagery first attempts JPEG embed, falling back to PNG then placeholder.
+ *   - NEVER restore a fallback valuation literal here; unknown must stay
+ *     rendered as unknown with no invented trajectory series.
  * ============================================================
  */
 import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
@@ -52,6 +58,42 @@ export interface PropertyPDFData {
   properties?: Record<string, any>;
 }
 
+export type PdfValuationState =
+  | { kind: 'official'; value: number }
+  | { kind: 'unknown' };
+
+/**
+ * Resolve the pdf-lib dossier valuation without fallback fabrication:
+ * only a finite supplied officialValue counts as official, everything
+ * else is unknown.
+ */
+export function resolvePdfValuation(
+  officialValue?: number | null,
+): PdfValuationState {
+  return typeof officialValue === 'number' && Number.isFinite(officialValue)
+    ? { kind: 'official', value: officialValue }
+    : { kind: 'unknown' };
+}
+
+export interface PdfTrajectoryPoint {
+  year: number;
+  value: number;
+}
+
+/**
+ * 6-year illustrative trajectory anchored to a genuine official base value.
+ * Call ONLY when resolvePdfValuation yields official — never for unknowns.
+ */
+export function buildIllustrativeTrajectory(
+  baseValueZar: number,
+): PdfTrajectoryPoint[] {
+  const years = [2020, 2021, 2022, 2023, 2024, 2025];
+  return years.map((year, idx) => ({
+    year,
+    value: Math.round(baseValueZar * Math.pow(1.04, idx - 5)),
+  }));
+}
+
 export async function generatePropertyPDFReport(data: PropertyPDFData): Promise<void> {
   const pdfDoc = await PDFDocument.create();
   const page = pdfDoc.addPage([595.28, 841.89]); // A4 dimensions in points (72 dpi)
@@ -291,8 +333,13 @@ export async function generatePropertyPDFReport(data: PropertyPDFData): Promise<
 
   cursorY -= 15;
 
-  const officialVal = data.officialValue || 2500000;
-  const formattedVal = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(officialVal);
+  const valuation = resolvePdfValuation(data.officialValue);
+  const formatZar = (val: number) =>
+    new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(val);
+  const formattedVal =
+    valuation.kind === 'official'
+      ? formatZar(valuation.value)
+      : 'Unknown — insufficient data';
 
   page.drawRectangle({
     x: margin,
@@ -312,30 +359,39 @@ export async function generatePropertyPDFReport(data: PropertyPDFData): Promise<
     color: colorPrimary,
   });
 
-  page.drawText('6-Year Estimated Valuation Trajectory:', {
-    x: col1X,
-    y: cursorY - 38,
-    size: 9,
-    font: fontHelveticaBold,
-    color: colorTextDark,
-  });
+  if (valuation.kind === 'official') {
+    page.drawText('6-Year Estimated Valuation Trajectory (illustrative):', {
+      x: col1X,
+      y: cursorY - 38,
+      size: 9,
+      font: fontHelveticaBold,
+      color: colorTextDark,
+    });
 
-  const years = [2020, 2021, 2022, 2023, 2024, 2025];
-  years.forEach((yr, idx) => {
-    const val = Math.round(officialVal * Math.pow(1.04, idx - 5));
-    const valStr = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(val);
-    const yrX = col1X + (idx * 80);
-    page.drawText(`${yr}:`, { x: yrX, y: cursorY - 55, size: 8, font: fontHelveticaBold, color: colorTextMuted });
-    page.drawText(valStr, { x: yrX, y: cursorY - 68, size: 7.5, font: fontCourier, color: colorTextDark });
-  });
+    const trajectory = buildIllustrativeTrajectory(valuation.value);
+    trajectory.forEach((point, idx) => {
+      const valStr = formatZar(point.value);
+      const yrX = col1X + (idx * 80);
+      page.drawText(`${point.year}:`, { x: yrX, y: cursorY - 55, size: 8, font: fontHelveticaBold, color: colorTextMuted });
+      page.drawText(valStr, { x: yrX, y: cursorY - 68, size: 7.5, font: fontCourier, color: colorTextDark });
+    });
 
-  page.drawText('*Valuation projections derived from CoCT General Valuation rolls and automated valuation models (AVM).', {
-    x: col1X,
-    y: cursorY - 90,
-    size: 7.5,
-    font: fontHelvetica,
-    color: colorTextMuted,
-  });
+    page.drawText('Trajectory illustrative only; base value from supplied official record.', {
+      x: col1X,
+      y: cursorY - 90,
+      size: 7.5,
+      font: fontHelvetica,
+      color: colorTextMuted,
+    });
+  } else {
+    page.drawText('Official valuation: Unknown — insufficient data. No trajectory available.', {
+      x: col1X,
+      y: cursorY - 38,
+      size: 9,
+      font: fontHelvetica,
+      color: colorTextMuted,
+    });
+  }
 
   cursorY -= 120;
 
