diff --git a/scripts/test-dossier-trust.ts b/scripts/test-dossier-trust.ts
new file mode 100644
index 0000000..d962072
--- /dev/null
+++ b/scripts/test-dossier-trust.ts
@@ -0,0 +1,239 @@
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
diff --git a/src/components/report/PropertyPDFReport.tsx b/src/components/report/PropertyPDFReport.tsx
index 6b5a288..8787329 100644
--- a/src/components/report/PropertyPDFReport.tsx
+++ b/src/components/report/PropertyPDFReport.tsx
@@ -4,43 +4,56 @@
  * PURPOSE:
  *   Print-styled PDF report document for a single property. Renders
  *   cadastral overview, valuation profile with historical trend chart,
- *   and environmental risk sections from the selected parcel props.
+ *   and environmental risk sections from the honest dossier model —
+ *   every figure is either an official record or a visible unknown.
  *
  * RESPONSIBILITIES:
- *   - Normalize property attributes (ERF, zoning, valuation, area)
+ *   - Consume buildDossierModel() (no inline valuation/risk invention)
  *   - Render cadastral overview and valuation profile sections
- *   - Generate 6-year historical trend chart and risk assessment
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
  *
  * DEPENDENCIES:
  *   - lucide-react icons
+ *   - @/services/dossierModel (buildDossierModel)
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
  *
  * AI AGENT NOTES:
  *   - Do not reintroduce Recharts inside hidden printable containers
+ *   - Do not reintroduce fallback money, distances, rates, or ERF-digit
+ *     math here — route every figure through buildDossierModel(); unknown
+ *     must stay rendered as "Unknown — insufficient data".
  * ============================================================
  */
 import React from 'react';
 import { ShieldAlert, CheckCircle, Info, Landmark } from 'lucide-react';
+import { buildDossierModel } from '@/services/dossierModel';
 
 interface PropertyPDFReportProps {
   properties: any;
@@ -48,45 +61,44 @@ interface PropertyPDFReportProps {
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
@@ -119,7 +131,7 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
         </div>
         <div className="text-right">
           <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-3 py-1 rounded-full uppercase tracking-wider">
-            Verified Spatial Record
+            Spatial Record
           </span>
           <p className="text-xs font-medium text-surface-500 mt-2 font-mono">Date: {new Date().toLocaleDateString()}</p>
         </div>
@@ -141,7 +153,7 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
           </div>
           <div>
             <p className="text-[10px] text-surface-400 font-bold uppercase tracking-wider">Estimated Area</p>
-            <p className="text-sm font-semibold text-surface-800">{areaSqm ? `${Number(areaSqm).toFixed(1)} sqm` : 'N/A'}</p>
+            <p className="text-sm font-semibold text-surface-800">{areaSqm !== null ? `${areaSqm.toFixed(1)} sqm` : UNKNOWN_LABEL}</p>
           </div>
           <div>
             <p className="text-[10px] text-surface-400 font-bold uppercase tracking-wider">Coordinates (Lng/Lat)</p>
@@ -159,15 +171,19 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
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
 
@@ -181,15 +197,21 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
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
@@ -197,6 +219,7 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
         {/* Dynamic Valuation Trend Momentum Chart */}
         <div className="mt-5 bg-surface-50 p-4 rounded-lg border border-surface-200 print:break-inside-avoid">
           <p className="text-[10px] text-surface-500 font-bold uppercase tracking-wider mb-3">6-Year Valuation Momentum Chart</p>
+          {hasHistory ? (
           <div className="w-full flex justify-center items-center">
             <svg viewBox="0 0 640 120" className="w-full max-w-[640px] h-[120px]" aria-label="Valuation trend chart">
               <defs>
@@ -210,8 +233,8 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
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
@@ -219,6 +242,9 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
               ))}
             </svg>
           </div>
+          ) : (
+            <p className="text-xs text-surface-500 italic">{UNKNOWN_LABEL}: no valuation series to chart.</p>
+          )}
         </div>
       </div>
 
@@ -231,6 +257,8 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
           <div className={`p-4 rounded-lg border flex gap-3 ${
             riskTrend === 'High' 
               ? 'bg-rose-50 border-rose-200 text-rose-800' 
+              : riskTrend === 'unknown'
+              ? 'bg-surface-50 border-surface-200 text-surface-600'
               : riskTrend === 'Moderate'
               ? 'bg-amber-50 border-amber-200 text-amber-800'
               : 'bg-emerald-50 border-emerald-200 text-emerald-800'
@@ -239,10 +267,15 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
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
@@ -252,8 +285,11 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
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
@@ -264,7 +300,7 @@ export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFRep
       <div className="border-t border-surface-200 mt-8 pt-4 flex gap-2 text-[10px] text-surface-400">
         <Info className="w-4 h-4 shrink-0 mt-0.5 text-surface-400" />
         <p className="leading-tight">
-          <strong>CONFIDENTIALITY & CAVEAT NOTE:</strong> This automated urban spatial synthesis is generated on behalf of the registered tenant using the Cape Town Spatial Analytics and Registry indexes. The underlying indicators are aggregated from multiple authoritative and OSINT open sources. While coordinates and spatial geometries are cross-verified, on-site physical appraisal remains recommended for definitive commercial use.
+          <strong>CONFIDENTIALITY & CAVEAT NOTE:</strong> This automated urban spatial synthesis is generated on behalf of the registered tenant using the Cape Town Spatial Analytics and Registry indexes. The underlying indicators are aggregated from multiple authoritative and OSINT open sources. While coordinates and spatial geometries are cross-verified, on-site physical appraisal remains recommended for definitive commercial use. Figures appear only where official records exist; unknown fields are shown as unknown rather than estimated.
         </p>
       </div>
     </div>
diff --git a/src/services/dossierModel.ts b/src/services/dossierModel.ts
new file mode 100644
index 0000000..cc2c258
--- /dev/null
+++ b/src/services/dossierModel.ts
@@ -0,0 +1,265 @@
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
+ *
+ * DEPENDENCIES:
+ *   - None (pure TypeScript, no imports)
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
+ *   - Flood-flag parcels keep a derived band (score 78 / High); every other
+ *     parcel reports riskScore null + trend 'unknown'.
+ *   - History is [] unless an official value exists; caller-supplied series
+ *     or caller-supplied growth rates are the only history sources.
+ *
+ * AI AGENT NOTES:
+ *   - NEVER add fallback money, distances, rates, or digit-math here; P0
+ *     TRUST rule (property-data-integrity): unknown must stay null/unknown.
+ *   - NEVER widen the risk rule beyond zoning-includes-OS / floodRisk-High.
+ *   - Keep this module import-free so tsx suites and tests stay hermetic.
+ * ============================================================
+ */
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
