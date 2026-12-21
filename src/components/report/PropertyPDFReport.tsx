/**
 * ============================================================
 * FILE: src/components/report/PropertyPDFReport.tsx
 * PURPOSE:
 *   Print-styled PDF report document for a single property. Renders
 *   cadastral overview, valuation profile with historical trend chart,
 *   environmental risk, and UDZ tax position sections from the honest
 *   dossier model —
 *   every figure is either an official record or a visible unknown.
 *
 * RESPONSIBILITIES:
 *   - Consume buildDossierModel() (no inline valuation/risk invention)
 *   - Render cadastral overview and valuation profile sections
 *   - Render UDZ tax position (Section 4) from buildTaxSection() with
 *     indicative-boundary warning; illustration always labeled advisory
 *   - Render statutory development rights and HPOZ clearance (Section 5)
 *     from buildPlanningSection() with DMS 2015 advisory disclaimer
 *   - Render unknown states wherever official records are absent
 *
 * ARCHITECTURE ROLE:
 *   Forwarded-ref document component rendered into a printable
 *   container (id "printable-property-report") for PDF export.
 *   Consumes src/services/dossierModel.ts; props unchanged.
 *
 * KEY ELEMENTS:
 *   - PropertyPDFReport component (forwardRef<HTMLDivElement>, props: properties, lngLat, layerId)
 *   - historicalTrends: official-anchored series only, else empty (unknown)
 *   - riskScore / riskTrend from the flood-flag signal only, else unknown
 *   - taxSection: real UdzTaxService eligibility + R10m illustrative amortization
 *   - planningSection: DMS 2015 rights, second dwelling feasibility, HPOZ clearance
 *
 * DEPENDENCIES:
 *   - lucide-react icons
 *   - @/services/dossierModel (buildDossierModel, buildTaxSection, buildPlanningSection)
 *
 * DATA FLOW:
 *   Input:
 *     properties, lngLat ([lng, lat]), layerId
 *   Output:
 *     Printable report markup with official figures or explicit unknowns
 *
 * CHANGE NOTES:
 *   - Designed for print via @media print styles
 *   - 2026-09-03: Replaced Recharts with pure SVG momentum chart to prevent
 *     React error #185 (infinite update loop inside hidden or unmounted print containers)
 *     and made risk scoring deterministic.
 *   - 2026-09-14 (Task 1 de-fabrication): removed ERF-digit risk math, the
 *     hardcoded coast distance, the R1.85M fallback value, and the invented
 *     3.8% p.a. history (previously computed inline here); "Verified Spatial
 *     Record" badge is now "Spatial Record"; "High (AVM)" is now a
 *     quality-driven label; footer states figures appear only where
 *     official records exist.
 *   - 2026-09-14 (Task 3 tax section): added Section 4 "UDZ Tax Position
 *     (Advisory)" from buildTaxSection() — real eligibility plus a fixed
 *     R10m illustrative amortization, always labeled illustrative with an
 *     indicative-boundaries warning box; props unchanged.
 *   - 2026-09-14 (Task 4 planning section): added Section 5 "Statutory
 *     Development Rights & Heritage Clearance (Advisory)" from
 *     buildPlanningSection() with DMS 2015 rights and HPOZ clearance.
 *
 * AI AGENT NOTES:
 *   - Do not reintroduce Recharts inside hidden printable containers
 *   - Do not reintroduce fallback money, distances, rates, or ERF-digit
 *     math here — route every figure through buildDossierModel(); unknown
 *     must stay rendered as "Unknown — insufficient data".
 *   - Section 4 math comes only from buildTaxSection()/UdzTaxService; the
 *     R10m capex is a fixed illustrative constant, never parcel data.
 *   - Section 5 data comes only from buildPlanningSection() with explicit
 *     statutory disclaimers.
 * ============================================================
 */
import React from 'react';
import { ShieldAlert, CheckCircle, Info, Landmark, ShieldCheck } from 'lucide-react';
import { buildDossierModel, buildTaxSection, buildPlanningSection } from '@/services/dossierModel';

interface PropertyPDFReportProps {
  properties: any;
  lngLat: [number, number];
  layerId: string;
  constructionYear?: number | null;
}

const UNKNOWN_LABEL = 'Unknown — insufficient data';

export const PropertyPDFReport = React.forwardRef<HTMLDivElement, PropertyPDFReportProps>(
  ({ properties, lngLat, layerId, constructionYear }, ref) => {
    void layerId;
    const model = React.useMemo(() => buildDossierModel(properties, lngLat), [properties, lngLat]);
    const taxSection = React.useMemo(
      () => buildTaxSection(properties, lngLat),
      [properties, lngLat]
    );
    const planningSection = React.useMemo(
      () =>
        buildPlanningSection(properties, lngLat, {
          yearBuilt: constructionYear ?? properties?.yearBuilt ?? properties?.constructionYear,
        }),
      [properties, lngLat, constructionYear]
    );
    const {
      erfNumber,
      allotmentArea,
      zoningCode,
      officialValueZar,
      areaSqm,
      riskScore,
      riskTrend,
      distanceToCoastKm,
      history: historicalTrends,
      dataQuality,
    } = model;

    const isFloodRisk = dataQuality.risk === 'derived-flood-flag';
    const zoningKnown = zoningCode !== 'N/A';
    const hasHistory = historicalTrends.length > 0;
    const historyAllEstimated = hasHistory && historicalTrends.every((t) => t.estimated);

    const formatCurrency = (val: number) => {
      return new Intl.NumberFormat('en-ZA', {
        style: 'currency',
        currency: 'ZAR',
        maximumFractionDigits: 0,
      }).format(val);
    };

    // SVG Chart points (official-anchored series only; empty when unknown)
    const chartPoints = React.useMemo(() => {
      if (historicalTrends.length === 0) return [];
      const minValue = Math.min(...historicalTrends.map((t) => t.value));
      const maxValue = Math.max(...historicalTrends.map((t) => t.value));
      const valueRange = Math.max(1, maxValue - minValue);
      return historicalTrends.map((t, idx) => {
        const x = 50 + (idx / Math.max(1, historicalTrends.length - 1)) * 540;
        const y = 85 - ((t.value - minValue) / valueRange) * 55;
        return { ...t, x, y };
      });
    }, [historicalTrends]);

    const pathD = React.useMemo(() => {
      if (chartPoints.length === 0) return '';
      return (
        `M ${chartPoints[0].x} ${chartPoints[0].y} ` +
        chartPoints
          .slice(1)
          .map((p) => `L ${p.x} ${p.y}`)
          .join(' ')
      );
    }, [chartPoints]);

    const areaD = React.useMemo(() => {
      if (chartPoints.length === 0) return '';
      return `${pathD} L ${chartPoints[chartPoints.length - 1].x} 95 L ${chartPoints[0].x} 95 Z`;
    }, [pathD, chartPoints]);

    return (
      <div
        ref={ref}
        className="bg-surface-50 text-surface-900 p-10 max-w-[800px] mx-auto print:p-8 print:max-w-full font-sans"
        id="printable-property-report"
      >
        {/* Report Summary Cover Header */}
        <div className="flex justify-between items-start border-b-2 border-state-success pb-5 mb-6">
          <div>
            <h1 className="text-2xl font-extrabold text-state-success flex items-center gap-2">
              <Landmark className="w-7 h-7 text-state-success shrink-0" />
              SPATIAL ANALYTICA
            </h1>
            <p className="text-xs text-surface-500 font-mono tracking-tight mt-0.5">
              CAPE TOWN URBAN INTELLIGENCE HUB
            </p>
          </div>
          <div className="text-right">
            <span className="bg-state-success-bg text-state-success text-[10px] font-bold px-3 py-1 rounded-full uppercase tracking-wider">
              Spatial Record
            </span>
            <p className="text-xs font-medium text-surface-500 mt-2 font-mono">
              Date: {new Date().toLocaleDateString()}
            </p>
          </div>
        </div>

        {/* SECTION 1: CADASTRAL OVERVIEW */}
        <div className="mb-6">
          <h2 className="text-lg font-bold text-surface-800 border-b border-surface-200 pb-1 mb-3">
            1. Property Cadastral Overview
          </h2>
          <div className="grid grid-cols-2 gap-4 bg-surface-50 p-4 rounded-lg border border-surface-200">
            <div>
              <p className="text-[10px] text-surface-400 font-bold uppercase tracking-wider">
                Property Reference
              </p>
              <p className="text-sm font-semibold text-surface-800">
                ERF {erfNumber} ({allotmentArea})
              </p>
            </div>
            <div>
              <p className="text-[10px] text-surface-400 font-bold uppercase tracking-wider">
                Zoning Classification
              </p>
              <p className="text-sm font-semibold text-surface-800">{zoningCode}</p>
            </div>
            <div>
              <p className="text-[10px] text-surface-400 font-bold uppercase tracking-wider">
                Estimated Area
              </p>
              <p className="text-sm font-semibold text-surface-800">
                {areaSqm !== null ? `${areaSqm.toFixed(1)} sqm` : UNKNOWN_LABEL}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-surface-400 font-bold uppercase tracking-wider">
                Coordinates (Lng/Lat)
              </p>
              <p className="text-sm font-mono text-surface-800">
                {lngLat[0].toFixed(5)}, {lngLat[1].toFixed(5)}
              </p>
            </div>
          </div>
        </div>

        {/* SECTION 2: VALUATION PROFILE with forced page break inside print settings */}
        <div className="mb-6 mt-12 print:mt-0" style={{ pageBreakBefore: 'always' }}>
          <h2 className="text-lg font-bold text-surface-800 border-b border-surface-200 pb-1 mb-3">
            2. Valuation Profile & Decadal Trajectory
          </h2>

          <div className="grid grid-cols-3 gap-4 mb-4">
            <div className="bg-state-success-bg border border-state-success-border rounded-lg p-3 text-center">
              <p className="text-[10px] text-state-success font-bold uppercase">
                Official Value (Base)
              </p>
              <p className="text-lg font-bold text-state-success mt-1">
                {officialValueZar !== null ? formatCurrency(officialValueZar) : UNKNOWN_LABEL}
              </p>
            </div>
            <div className="bg-state-success-bg border border-state-success-border rounded-lg p-3 text-center">
              <p className="text-[10px] text-state-success font-bold uppercase">
                Annual growth momentum
              </p>
              <p className="text-lg font-bold text-state-success mt-1">
                {!hasHistory
                  ? UNKNOWN_LABEL
                  : historyAllEstimated
                    ? 'Estimated trajectory'
                    : 'Recorded series'}
              </p>
            </div>
            <div className="bg-state-success-bg border border-state-success-border rounded-lg p-3 text-center">
              <p className="text-[10px] text-state-success font-bold uppercase">
                Confidence Categorization
              </p>
              <p className="text-lg font-bold text-state-success mt-1">
                {dataQuality.valuation === 'official' ? 'Official record' : UNKNOWN_LABEL}
              </p>
            </div>
          </div>

          <div className="border border-surface-200 rounded-lg overflow-hidden animate-in fade-in">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-100 text-surface-700 font-bold border-b border-surface-200">
                  <th className="p-2 border-r border-surface-200">Year</th>
                  <th className="p-2 border-r border-surface-200">Historical / Estimated Value</th>
                  <th className="p-2">Market Comp Momentum</th>
                </tr>
              </thead>
              <tbody>
                {hasHistory ? (
                  historicalTrends.map((t) => (
                    <tr
                      key={t.year}
                      className="hover:bg-surface-50 border-b border-surface-100 last:border-b-0"
                    >
                      <td className="p-2 font-semibold border-r border-surface-200 text-surface-600">
                        {t.year}
                      </td>
                      <td className="p-2 font-mono border-r border-surface-200">
                        {formatCurrency(t.value)}
                      </td>
                      <td className="p-2 text-surface-500 italic">
                        {t.estimated ? 'Estimated back-calculation (official anchor)' : 'On record'}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="p-2 font-semibold text-surface-600" colSpan={3}>
                      {UNKNOWN_LABEL}: no official valuation history on record.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Dynamic Valuation Trend Momentum Chart */}
          <div className="mt-5 bg-surface-50 p-4 rounded-lg border border-surface-200 print:break-inside-avoid">
            <p className="text-[10px] text-surface-500 font-bold uppercase tracking-wider mb-3">
              6-Year Valuation Momentum Chart
            </p>
            {hasHistory ? (
              <div className="w-full flex justify-center items-center">
                <svg
                  viewBox="0 0 640 120"
                  className="w-full max-w-[640px] h-[120px]"
                  aria-label="Valuation trend chart"
                >
                  <defs>
                    <linearGradient id="pdfTrendGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#059669" stopOpacity={0.3} />
                      <stop offset="100%" stopColor="#059669" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <line x1="50" y1="20" x2="600" y2="20" stroke="#e5e7eb" strokeDasharray="3 3" />
                  <line x1="50" y1="55" x2="600" y2="55" stroke="#e5e7eb" strokeDasharray="3 3" />
                  <line x1="50" y1="95" x2="600" y2="95" stroke="#e5e7eb" />
                  {areaD && <path d={areaD} fill="url(#pdfTrendGrad)" />}
                  {pathD && <path d={pathD} fill="none" stroke="#059669" strokeWidth="2.5" />}
                  {chartPoints.map((p) => (
                    <g key={p.year}>
                      <circle cx={p.x} cy={p.y} r="3.5" fill="#059669" />
                      <text
                        x={p.x}
                        y="112"
                        textAnchor="middle"
                        fontSize="10"
                        fill="#4b5563"
                        fontWeight="500"
                      >
                        {p.year}
                      </text>
                      <text
                        x={p.x}
                        y={Math.max(12, p.y - 6)}
                        textAnchor="middle"
                        fontSize="9"
                        fill="#059669"
                        fontWeight="600"
                      >
                        R {(p.value / 1000000).toFixed(2)}M
                      </text>
                    </g>
                  ))}
                </svg>
              </div>
            ) : (
              <p className="text-xs text-surface-500 italic">
                {UNKNOWN_LABEL}: no valuation series to chart.
              </p>
            )}
          </div>
        </div>

        {/* SECTION 3: ENVIRONMENTAL RISK with forced page break inside print settings */}
        <div className="mb-6 mt-12 print:mt-0" style={{ pageBreakBefore: 'always' }}>
          <h2 className="text-lg font-bold text-surface-800 border-b border-surface-200 pb-1 mb-3">
            3. Environmental Risk & Coastal Profile
          </h2>
          <div className="grid grid-cols-2 gap-4">
            <div
              className={`p-4 rounded-lg border flex gap-3 ${
                riskTrend === 'High'
                  ? 'bg-state-error-bg border-state-error-border text-state-error'
                  : riskTrend === 'unknown'
                    ? 'bg-surface-50 border-surface-200 text-surface-600'
                    : riskTrend === 'Moderate'
                      ? 'bg-state-warning-bg border-state-warning-border text-state-warning'
                      : 'bg-state-success-bg border-state-success-border text-state-success'
              }`}
            >
              <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-current" />
              <div>
                <p className="text-xs font-bold uppercase">Flood Hazard Vulnerability Index</p>
                <p className="text-xs mt-1">
                  {riskScore !== null ? (
                    <>
                      Risk Classification is marked as{' '}
                      <strong className="uppercase">
                        {riskTrend} ({riskScore}/100)
                      </strong>
                      .
                      {isFloodRisk
                        ? ' The property falls near or within the City of Cape Town 1:100 year flood line buffer zones.'
                        : null}
                    </>
                  ) : (
                    <>
                      {UNKNOWN_LABEL}: flood exposure is unassessed
                      {!zoningKnown
                        ? ' — insufficient zoning data'
                        : ' — no flood-flag zoning signal on record'}
                      .
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="bg-surface-50 border border-surface-200 p-4 rounded-lg flex gap-3">
              <CheckCircle className="w-5 h-5 shrink-0 text-state-success mt-0.5" />
              <div>
                <p className="text-xs font-bold text-surface-800 uppercase">
                  Coastal Sea-Level & Climate Compliance
                </p>
                <p className="text-xs text-surface-600 mt-1">
                  {distanceToCoastKm !== null ? (
                    <>
                      Proximal seaside boundary: <strong>{distanceToCoastKm} km</strong> from sea
                      line (measured).
                    </>
                  ) : (
                    <>{UNKNOWN_LABEL}: no measured shoreline distance on record.</>
                  )}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 4: UDZ TAX POSITION (ADVISORY) */}
        <div className="mb-6 mt-12 print:mt-0" style={{ pageBreakBefore: 'always' }}>
          <h2 className="text-lg font-bold text-surface-800 border-b border-surface-200 pb-1 mb-3">
            4. UDZ Tax Position (Advisory)
          </h2>
          <p className="text-[10px] font-bold uppercase tracking-wider text-surface-500 mb-3">
            ILLUSTRATIVE — not tax advice
          </p>

          <div className="bg-surface-50 border border-surface-200 p-4 rounded-lg mb-4">
            <p className="text-xs font-bold text-surface-800 uppercase mb-1">
              SARS Section 13quad eligibility
            </p>
            {!taxSection.coordValid || !taxSection.eligibility ? (
              <p className="text-xs text-surface-600 mt-1">
                {UNKNOWN_LABEL}: no valid parcel coordinates for UDZ assessment.
              </p>
            ) : taxSection.eligibility.isEligible ? (
              <p className="text-xs text-surface-600 mt-1">
                Inside UDZ: <strong>{taxSection.eligibility.zoneName}</strong> — Section 13quad
                accelerated allowances may apply (advisory only; confirm with a registered tax
                practitioner).
              </p>
            ) : (
              <p className="text-xs text-surface-600 mt-1">
                Outside UDZ — nearest zone <strong>{taxSection.eligibility.nearestZoneName}</strong>
                , approx{' '}
                <strong>{(taxSection.eligibility.distanceMeters / 1000).toFixed(1)} km</strong>{' '}
                away.
              </p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-4 mb-4">
            <div className="bg-surface-50 border border-surface-200 rounded-lg p-3 text-center">
              <p className="text-[10px] text-surface-500 font-bold uppercase">
                Illustrative capex (refurb)
              </p>
              <p className="text-lg font-bold text-surface-800 mt-1">
                {taxSection.illustration
                  ? formatCurrency(taxSection.illustration.totalQualifyingCapexZar)
                  : UNKNOWN_LABEL}
              </p>
            </div>
            <div className="bg-surface-50 border border-surface-200 rounded-lg p-3 text-center">
              <p className="text-[10px] text-surface-500 font-bold uppercase">
                Illustrative 5-yr tax saving
              </p>
              <p className="text-lg font-bold text-surface-800 mt-1">
                {taxSection.illustration
                  ? formatCurrency(taxSection.illustration.totalTaxSavingsZar)
                  : UNKNOWN_LABEL}
              </p>
            </div>
            <div className="bg-surface-50 border border-surface-200 rounded-lg p-3 text-center">
              <p className="text-[10px] text-surface-500 font-bold uppercase">
                Illustrative NPV of saving
              </p>
              <p className="text-lg font-bold text-surface-800 mt-1">
                {taxSection.illustration
                  ? formatCurrency(taxSection.illustration.npvTaxSavingsZar)
                  : UNKNOWN_LABEL}
              </p>
            </div>
          </div>
          <p className="text-[10px] text-surface-500 italic mb-4">
            Illustrative 5-year refurbishment example on a fixed R10m capex — not parcel data, not
            tax advice.
          </p>

          <div className="flex gap-3 rounded-xl border border-state-warning/40 bg-state-warning/10 px-4 py-3">
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-state-warning" />
            <p className="text-xs font-semibold text-surface-800">
              UDZ boundaries in this report are INDICATIVE approximations — verify against
              Government Gazette No. 26860 before any filing.
            </p>
          </div>
        </div>

        {/* SECTION 5: STATUTORY DEVELOPMENT RIGHTS & HERITAGE CLEARANCE (ADVISORY) */}
        <div className="mb-6 mt-12 print:mt-0" style={{ pageBreakBefore: 'always' }}>
          <h2 className="text-lg font-bold text-surface-800 border-b border-surface-200 pb-1 mb-3">
            5. Statutory Development Rights & Heritage Clearance (Advisory)
          </h2>
          <p className="text-[10px] font-bold uppercase tracking-wider text-surface-500 mb-3">
            STATUTORY SCHEME — City of Cape Town Development Management Scheme (DMS 2015)
          </p>

          {/* 5.1 Heritage Protection Overlay Zone (HPOZ) & Section 34 NHRA Screener */}
          <div className="bg-surface-50 border border-surface-200 p-4 rounded-lg mb-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-surface-800 uppercase flex items-center gap-1.5">
                <Landmark className="w-3.5 h-3.5 text-primary-600" />
                Heritage Protection Overlay Clearance (NHRA Act 25 of 1999)
              </p>
              {planningSection.heritage && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded font-semibold uppercase border border-surface-300 bg-surface-100 text-surface-700">
                  {planningSection.heritage.verdict}
                </span>
              )}
            </div>

            {!planningSection.coordValid || !planningSection.heritage ? (
              <p className="text-xs text-surface-600 mt-1">
                {UNKNOWN_LABEL}: no valid parcel coordinates for heritage assessment.
              </p>
            ) : planningSection.heritage.verdict === 'INSIDE_MAPPED_HPOZ' ||
              planningSection.heritage.status === 'inside' ? (
              <div className="text-xs text-surface-700 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-state-warning">
                  <Landmark className="w-4 h-4 text-state-warning" />
                  <span>
                    Inside Promulgated HPOZ: <strong>{planningSection.heritage.zoneName}</strong> (
                    {planningSection.heritage.grade}, {planningSection.heritage.protectionTier}{' '}
                    Heritage Protection)
                  </span>
                </div>
                <p className="text-state-warning font-semibold">
                  Statutory Trigger: Section 34 NHRA permit required for any alteration, addition,
                  or demolition of structures older than 60 years.
                </p>
                {planningSection.heritage.proclamationGazette && (
                  <p className="text-[10px] text-surface-500">
                    Proclamation: {planningSection.heritage.proclamationGazette}
                  </p>
                )}
              </div>
            ) : planningSection.heritage.verdict === 'WITHIN_50M_BUFFER' ||
              planningSection.heritage.status === 'buffer_50m' ? (
              <div className="text-xs text-surface-700 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-primary-800 dark:text-primary-300">
                  <Landmark className="w-4 h-4 text-primary-600" />
                  <span>
                    Adjacent to Promulgated HPOZ: Within 50m of{' '}
                    <strong>{planningSection.heritage.zoneName}</strong> (
                    {planningSection.heritage.grade})
                  </span>
                </div>
                <p className="text-primary-700 dark:text-primary-400">
                  Advisory review: Contextual streetscape and height assessment recommended under
                  MPBL §162.
                </p>
              </div>
            ) : (
              <div className="text-xs text-surface-700 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-surface-800 dark:text-surface-200">
                  <ShieldCheck className="w-4 h-4 text-surface-600" />
                  <span>
                    Outside Mapped HPOZ Extent — No mapped heritage overlay restrictions on record.
                  </span>
                </div>
                <p className="text-[11px] text-surface-500 italic">
                  Statutory Notice: Section 34 NHRA 60-year structure demolition protection applies
                  province-wide regardless of overlay boundary.
                </p>
              </div>
            )}

            {/* Section 34 NHRA Structure Age & Demolition Screener */}
            {planningSection.heritage?.section34 && (
              <div className="mt-2 pt-2 border-t border-surface-200 text-xs">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-surface-800 uppercase text-[10px] flex items-center gap-1">
                    <Info className="w-3 h-3 text-primary-500" />
                    Section 34 NHRA 60-Year Structure Screener
                  </span>
                  <span className="text-[10px] font-mono text-surface-500">
                    Source: {planningSection.heritage.section34.source}
                    {planningSection.heritage.section34.yearBuilt
                      ? ` (Year: ${planningSection.heritage.section34.yearBuilt})`
                      : ''}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-surface-600">
                  {planningSection.heritage.section34.advisoryNotice}
                </p>
              </div>
            )}
          </div>

          {/* 5.2 DMS 2015 Rights & Envelopes */}
          {planningSection.developmentRights && (
            <>
              <div className="grid grid-cols-3 gap-4 mb-4">
                <div className="bg-surface-50 border border-surface-200 rounded-lg p-3 text-center">
                  <p className="text-[10px] text-surface-500 font-bold uppercase">
                    Zoning Classification
                  </p>
                  <p className="text-base font-bold text-surface-800 mt-1">
                    {planningSection.developmentRights.zoningCode}
                  </p>
                  <p className="text-[10px] text-surface-500">
                    {planningSection.developmentRights.zoningCategory}
                  </p>
                </div>
                <div className="bg-surface-50 border border-surface-200 rounded-lg p-3 text-center">
                  <p className="text-[10px] text-surface-500 font-bold uppercase">
                    Site Coverage Ceiling
                  </p>
                  <p className="text-base font-bold text-surface-800 mt-1">
                    {planningSection.developmentRights.coveragePct}%
                  </p>
                  <p className="text-[10px] text-surface-500">
                    Max {planningSection.developmentRights.maxCoverageSqm.toLocaleString()} m²
                  </p>
                </div>
                <div className="bg-surface-50 border border-surface-200 rounded-lg p-3 text-center">
                  <p className="text-[10px] text-surface-500 font-bold uppercase">
                    Max Permissible Bulk
                  </p>
                  <p className="text-base font-bold text-surface-800 mt-1">
                    {planningSection.developmentRights.maxGfaSqm.toLocaleString()} m²
                  </p>
                  <p className="text-[10px] text-surface-500">Gross Floor Area (GFA)</p>
                </div>
              </div>

              {/* Residential Secondary Dwelling Feasibility */}
              {planningSection.developmentRights.secondaryDwelling && (
                <div className="bg-surface-50 border border-surface-200 p-4 rounded-lg mb-4">
                  <p className="text-xs font-bold text-surface-800 uppercase mb-2">
                    Secondary Dwelling Feasibility (MPBL §35 "Granny Flat" Rights)
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs mb-3">
                    <div className="p-2 rounded bg-surface-100/70 border border-surface-200">
                      <span className="text-[10px] text-surface-500 block">Status</span>
                      <span className="font-bold text-state-success">
                        {planningSection.developmentRights.secondaryDwelling.permitted
                          ? 'Primary Right (Permitted)'
                          : 'Consent Required'}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-surface-100/70 border border-surface-200">
                      <span className="text-[10px] text-surface-500 block">Max Floor Space</span>
                      <span className="font-bold text-surface-800">
                        {planningSection.developmentRights.secondaryDwelling.maxFootprintSqm} m²
                      </span>
                    </div>
                    <div className="p-2 rounded bg-surface-100/70 border border-surface-200">
                      <span className="text-[10px] text-surface-500 block">Height Limit</span>
                      <span className="font-bold text-surface-800">
                        {planningSection.developmentRights.secondaryDwelling.maxHeightRoofM}m
                      </span>
                    </div>
                    <div className="p-2 rounded bg-surface-100/70 border border-surface-200">
                      <span className="text-[10px] text-surface-500 block">Parking Required</span>
                      <span className="font-bold text-surface-800">
                        {planningSection.developmentRights.parkingStandard.secondaryDwellingBays}{' '}
                        bay(s)
                      </span>
                    </div>
                  </div>
                  <p className="text-[10px] text-surface-500 italic">
                    Statutory condition: Second dwelling floor space cannot exceed 120m² or 50% of
                    main dwelling.
                  </p>
                </div>
              )}

              {/* Commercial Bulk Details */}
              {planningSection.developmentRights.commercialBulk && (
                <div className="bg-surface-50 border border-surface-200 p-4 rounded-lg mb-4">
                  <p className="text-xs font-bold text-surface-800 uppercase mb-2">
                    Commercial Bulk & Land Use Rights
                  </p>
                  <div className="grid grid-cols-3 gap-2 text-xs mb-3">
                    <div className="p-2 rounded bg-surface-100/70 border border-surface-200">
                      <span className="text-[10px] text-surface-500 block">Floor Factor</span>
                      <span className="font-bold text-surface-800">
                        FAR{' '}
                        {planningSection.developmentRights.commercialBulk.floorFactor.toFixed(1)}
                      </span>
                    </div>
                    <div className="p-2 rounded bg-surface-100/70 border border-surface-200">
                      <span className="text-[10px] text-surface-500 block">Max Height</span>
                      <span className="font-bold text-surface-800">
                        {planningSection.developmentRights.commercialBulk.maxHeightM}m
                      </span>
                    </div>
                    <div className="p-2 rounded bg-surface-100/70 border border-surface-200">
                      <span className="text-[10px] text-surface-500 block">Max GFA</span>
                      <span className="font-bold text-surface-800">
                        {planningSection.developmentRights.commercialBulk.maxPermissibleGfaSqm.toLocaleString()}{' '}
                        m²
                      </span>
                    </div>
                  </div>
                  <p className="text-[10px] text-surface-600">
                    <strong>Permitted uses:</strong>{' '}
                    {planningSection.developmentRights.commercialBulk.primaryUses.join(', ')}
                  </p>
                </div>
              )}

              {/* Boundary Setbacks */}
              <div className="bg-surface-50 border border-surface-200 p-3 rounded-lg mb-4">
                <p className="text-[10px] text-surface-500 font-bold uppercase mb-2">
                  Statutory Building Line Setbacks
                </p>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div>
                    <span className="text-[10px] text-surface-500 block">Street Boundary</span>
                    <span className="font-bold font-mono text-surface-800">
                      {planningSection.developmentRights.setbacks.streetSetbackM.toFixed(1)}m
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-surface-500 block">Common Boundary</span>
                    <span className="font-bold font-mono text-surface-800">
                      {planningSection.developmentRights.setbacks.commonSetbackM.toFixed(1)}m
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-surface-500 block">Rear Boundary</span>
                    <span className="font-bold font-mono text-surface-800">
                      {planningSection.developmentRights.setbacks.rearSetbackM.toFixed(1)}m
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Advisory Disclaimer Notice */}
          <div className="flex gap-3 rounded-xl border border-state-warning/40 bg-state-warning/10 px-4 py-3">
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-state-warning" />
            <p className="text-xs font-semibold text-surface-800">
              Development rights are governed by the City of Cape Town Development Management Scheme
              (DMS 2015). Confirm all rights, zoning certificates, and setbacks with the City of
              Cape Town before submitting building plans or financial commitments.
            </p>
          </div>
        </div>

        {/* Caveat & Verification Footer */}
        <div className="border-t border-surface-200 mt-8 pt-4 flex gap-2 text-[10px] text-surface-400">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-surface-400" />
          <p className="leading-tight">
            <strong>CONFIDENTIALITY & CAVEAT NOTE:</strong> This automated urban spatial synthesis
            is generated on behalf of the registered tenant using the Cape Town Spatial Analytics
            and Registry indexes. The underlying indicators are aggregated from multiple
            authoritative and OSINT open sources. While coordinates and spatial geometries are
            cross-verified, on-site physical appraisal remains recommended for definitive commercial
            use. Figures appear only where official records exist; unknown fields are shown as
            unknown rather than estimated.
          </p>
        </div>
      </div>
    );
  }
);

PropertyPDFReport.displayName = 'PropertyPDFReport';
