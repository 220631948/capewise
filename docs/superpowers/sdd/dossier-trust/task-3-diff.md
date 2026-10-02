diff --git a/scripts/test-dossier-trust.ts b/scripts/test-dossier-trust.ts
index d962072..4ecd37d 100644
--- a/scripts/test-dossier-trust.ts
+++ b/scripts/test-dossier-trust.ts
@@ -33,6 +33,8 @@
  *
  * CHANGE NOTES:
  *   - 2026-09-14: Created for dossier de-fabrication (Task 1).
+ *   - 2026-09-14 (Task 3 appendix): UDZ tax section + pdf-lib
+ *     de-fabrication assertions appended; Task 1 assertions untouched.
  *   - Banned-literal needles below are test negatives by design (they
  *     assert ABSENCE from model output) and are excluded from the
  *     fabrication-grep gate per the task brief.
@@ -237,3 +239,179 @@ try {
   console.error('Test execution exception:', err);
   process.exit(1);
 }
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
diff --git a/src/components/report/PropertyPDFReport.tsx b/src/components/report/PropertyPDFReport.tsx
index 8787329..0391aa1 100644
--- a/src/components/report/PropertyPDFReport.tsx
+++ b/src/components/report/PropertyPDFReport.tsx
@@ -4,12 +4,15 @@
  * PURPOSE:
  *   Print-styled PDF report document for a single property. Renders
  *   cadastral overview, valuation profile with historical trend chart,
- *   and environmental risk sections from the honest dossier model —
+ *   environmental risk, and UDZ tax position sections from the honest
+ *   dossier model —
  *   every figure is either an official record or a visible unknown.
  *
  * RESPONSIBILITIES:
  *   - Consume buildDossierModel() (no inline valuation/risk invention)
  *   - Render cadastral overview and valuation profile sections
+ *   - Render UDZ tax position (Section 4) from buildTaxSection() with
+ *     indicative-boundary warning; illustration always labeled advisory
  *   - Render unknown states wherever official records are absent
  *
  * ARCHITECTURE ROLE:
@@ -21,10 +24,11 @@
  *   - PropertyPDFReport component (forwardRef<HTMLDivElement>, props: properties, lngLat, layerId)
  *   - historicalTrends: official-anchored series only, else empty (unknown)
  *   - riskScore / riskTrend from the flood-flag signal only, else unknown
+ *   - taxSection: real UdzTaxService eligibility + R10m illustrative amortization
  *
  * DEPENDENCIES:
  *   - lucide-react icons
- *   - @/services/dossierModel (buildDossierModel)
+ *   - @/services/dossierModel (buildDossierModel, buildTaxSection)
  *
  * DATA FLOW:
  *   Input:
@@ -43,17 +47,23 @@
  *     Record" badge is now "Spatial Record"; "High (AVM)" is now a
  *     quality-driven label; footer states figures appear only where
  *     official records exist.
+ *   - 2026-09-14 (Task 3 tax section): added Section 4 "UDZ Tax Position
+ *     (Advisory)" from buildTaxSection() — real eligibility plus a fixed
+ *     R10m illustrative amortization, always labeled illustrative with an
+ *     indicative-boundaries warning box; props unchanged.
  *
  * AI AGENT NOTES:
  *   - Do not reintroduce Recharts inside hidden printable containers
  *   - Do not reintroduce fallback money, distances, rates, or ERF-digit
  *     math here — route every figure through buildDossierModel(); unknown
  *     must stay rendered as "Unknown — insufficient data".
+ *   - Section 4 math comes only from buildTaxSection()/UdzTaxService; the
+ *     R10m capex is a fixed illustrative constant, never parcel data.
  * ============================================================
  */
 import React from 'react';
 import { ShieldAlert, CheckCircle, Info, Landmark } from 'lucide-react';
-import { buildDossierModel } from '@/services/dossierModel';
+import { buildDossierModel, buildTaxSection } from '@/services/dossierModel';
 
 interface PropertyPDFReportProps {
   properties: any;
@@ -69,6 +79,10 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
     () => buildDossierModel(properties, lngLat),
     [properties, lngLat],
   );
+  const taxSection = React.useMemo(
+    () => buildTaxSection(properties, lngLat),
+    [properties, lngLat],
+  );
   const {
     erfNumber,
     allotmentArea,
@@ -296,6 +310,65 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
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
diff --git a/src/services/dossierModel.ts b/src/services/dossierModel.ts
index cc2c258..0189ef8 100644
--- a/src/services/dossierModel.ts
+++ b/src/services/dossierModel.ts
@@ -25,9 +25,12 @@
  *   - DossierRiskTrend, DossierHistoryPoint, DossierDataQuality, DossierModel
  *   - FLOOD_FLAG_RISK_SCORE (fixed ordinal band marker, not a measurement)
  *   - buildDossierModel(properties, lngLat): DossierModel
+ *   - DossierTaxSection, DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR
+ *   - buildTaxSection(properties, lngLat): DossierTaxSection (real UDZ engine)
  *
  * DEPENDENCIES:
- *   - None (pure TypeScript, no imports)
+ *   - @/services/tax/UdzTaxService (checkEligibility, calculateAmortization)
+ *   - @/types/tax (UdzEligibilityResult, UdzAmortizationResult)
  *
  * DATA FLOW:
  *   Input:
@@ -42,6 +45,10 @@
  *     ERF-digit risk math, the hardcoded 1.8km coast distance, the R1.85M
  *     fallback value, and the invented 3.8% p.a. history previously computed
  *     inline in PropertyPDFReport.
+ *   - 2026-09-14 (Task 3 tax section): added buildTaxSection() wrapping the
+ *     real UdzTaxService engine (eligibility + fixed R10m refurbishment
+ *     illustration). Invalid/missing coords degrade to coordValid false —
+ *     never throws, never invents.
  *   - Flood-flag parcels keep a derived band (score 78 / High); every other
  *     parcel reports riskScore null + trend 'unknown'.
  *   - History is [] unless an official value exists; caller-supplied series
@@ -51,10 +58,19 @@
  *   - NEVER add fallback money, distances, rates, or digit-math here; P0
  *     TRUST rule (property-data-integrity): unknown must stay null/unknown.
  *   - NEVER widen the risk rule beyond zoning-includes-OS / floodRisk-High.
- *   - Keep this module import-free so tsx suites and tests stay hermetic.
+ *   - NEVER reimplement UDZ math here — buildTaxSection delegates to
+ *     UdzTaxService and only guards/transports its output.
+ *   - buildDossierModel itself stays I/O-free; buildTaxSection is sync and
+ *     hermetic (no network) but pulls turf transitively via UdzTaxService.
  * ============================================================
  */
 
+import { UdzTaxService } from '@/services/tax/UdzTaxService';
+import type {
+  UdzAmortizationResult,
+  UdzEligibilityResult,
+} from '@/types/tax';
+
 export type DossierRiskTrend = 'High' | 'Moderate' | 'Low' | 'unknown';
 
 export interface DossierHistoryPoint {
@@ -263,3 +279,96 @@ export function buildDossierModel(properties: any, lngLat: [number, number]): Do
     },
   };
 }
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
 
