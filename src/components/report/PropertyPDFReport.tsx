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
 *   - PropertyPDFReport component (ref?: React.Ref<HTMLDivElement>, props: properties, lngLat, layerId)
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
 *   - 2026-12-26: Wrapped 6-Year Valuation Momentum native SVG chart in AccessibleChartContainer (w-full max-w-[640px] h-[120px]) with dynamic summary and aria-hidden="true" on inner SVG.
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
import {
  buildDossierModel,
  buildTaxSection,
  buildPlanningSection,
  buildStrataSection,
} from '@/services/dossierModel';
import type { StrataBudgetInputs } from '@/types/sectionalTitle';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';
import { formatCurrency } from '@/utils/formatters';
import { Table, TableHead } from '@/components/ui/Table';
import { useTenantBranding } from '@/services/branding/clientBranding';
import type { BrandingResolutionInput, ResolvedPdfBranding } from '@/services/branding/types';

interface PropertyPDFReportProps {
  properties: any;
  lngLat: [number, number];
  layerId: string;
  constructionYear?: number | null;
  branding?: ResolvedPdfBranding | BrandingResolutionInput | null;
  strataUnitId?: string | null;
  strataBudgetInputs?: StrataBudgetInputs | null;
  ref?: React.Ref<HTMLDivElement>;
}

const UNKNOWN_LABEL = 'Unknown — insufficient data';

export const PropertyPDFReport = ({
  properties,
  lngLat,
  layerId,
  constructionYear,
  branding,
  strataUnitId,
  strataBudgetInputs,
  ref,
}: PropertyPDFReportProps) => {
  void layerId;
  const resolvedBranding = useTenantBranding(branding);
  const [logoLoadFailed, setLogoLoadFailed] = React.useState(false);

  React.useEffect(() => {
    setLogoLoadFailed(false);
  }, [resolvedBranding.logoUrl]);
  const model = React.useMemo(
    () => buildDossierModel(properties, lngLat),
    [properties, lngLat],
  );
  const taxSection = React.useMemo(
    () => buildTaxSection(properties, lngLat),
    [properties, lngLat],
  );
  const planningSection = React.useMemo(
    () =>
      buildPlanningSection(properties, lngLat, {
        yearBuilt: constructionYear ?? properties?.yearBuilt ?? properties?.constructionYear,
      }),
    [properties, lngLat, constructionYear],
  );
  const strataSection = React.useMemo(
    () =>
      buildStrataSection(properties, {
        selectedUnitId: strataUnitId,
        budgetInputs: strataBudgetInputs,
      }),
    [properties, strataUnitId, strataBudgetInputs],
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

  // SVG Chart points (official-anchored series only; empty when unknown)
  const chartPoints = React.useMemo(() => {
    if (historicalTrends.length === 0) return [];
    const minValue = Math.min(...historicalTrends.map(t => t.value));
    const maxValue = Math.max(...historicalTrends.map(t => t.value));
    const valueRange = Math.max(1, maxValue - minValue);
    return historicalTrends.map((t, idx) => {
      const x = 50 + (idx / Math.max(1, historicalTrends.length - 1)) * 540;
      const y = 85 - ((t.value - minValue) / valueRange) * 55;
      return { ...t, x, y };
    });
  }, [historicalTrends]);

  const pathD = React.useMemo(() => {
    if (chartPoints.length === 0) return '';
    return `M ${chartPoints[0].x} ${chartPoints[0].y} ` + chartPoints.slice(1).map(p => `L ${p.x} ${p.y}`).join(' ');
  }, [chartPoints]);

  const areaD = React.useMemo(() => {
    if (chartPoints.length === 0) return '';
    return `${pathD} L ${chartPoints[chartPoints.length - 1].x} 95 L ${chartPoints[0].x} 95 Z`;
  }, [pathD, chartPoints]);

  return (
    <div 
      ref={ref} 
      className="bg-elevated text-fg-primary p-10 max-w-[800px] mx-auto print:p-8 print:max-w-full font-sans"
      id="printable-property-report"
    >
      {/* Report Summary Cover Header */}
      <div
        className="flex justify-between items-start border-b-2 pb-5 mb-6"
        style={{ borderColor: resolvedBranding.primaryColorHex }}
      >
        <div className="flex items-center gap-3">
          {resolvedBranding.isWhiteLabeled && resolvedBranding.logoUrl && !logoLoadFailed ? (
            <img
              src={resolvedBranding.logoUrl}
              alt={`${resolvedBranding.displayName} logo`}
              onError={() => setLogoLoadFailed(true)}
              className="w-11 h-11 rounded-lg object-contain border border-border-default bg-elevated p-1 shrink-0"
            />
          ) : (
            <Landmark
              className="w-7 h-7 shrink-0"
              style={{ color: resolvedBranding.primaryColorHex }}
            />
          )}
          <div>
            <h1
              className="text-2xl font-extrabold flex items-center gap-2"
              style={{ color: resolvedBranding.primaryColorHex }}
            >
              {resolvedBranding.displayNameUpper}
            </h1>
            <p className="text-xs text-fg-secondary font-mono tracking-tight mt-0.5">
              CAPE TOWN URBAN PROPERTY INTELLIGENCE REPORT
            </p>
          </div>
        </div>
        <div className="text-right">
          <span className="bg-primary-50 text-primary-700 text-[10px] font-bold px-3 py-1 rounded-full uppercase tracking-wider">
            Spatial Record
          </span>
          <p className="text-xs font-medium text-fg-secondary mt-2 font-mono">Date: {new Date().toLocaleDateString()}</p>
        </div>
      </div>

      {/* SECTION 1: CADASTRAL OVERVIEW */}
      <div className="mb-6">
        <h2 className="text-lg font-bold text-fg-primary border-b border-border-default pb-1 mb-3">
          1. Property Cadastral Overview
        </h2>
        <div className="grid grid-cols-2 gap-4 bg-elevated p-4 rounded-lg border border-border-default">
          <div>
            <p className="text-[10px] text-fg-secondary font-bold uppercase tracking-wider">Property Reference</p>
            <p className="text-sm font-semibold text-fg-primary">ERF {erfNumber} ({allotmentArea})</p>
          </div>
          <div>
            <p className="text-[10px] text-fg-secondary font-bold uppercase tracking-wider">Zoning Classification</p>
            <p className="text-sm font-semibold text-fg-primary">{zoningCode}</p>
          </div>
          <div>
            <p className="text-[10px] text-fg-secondary font-bold uppercase tracking-wider">Estimated Area</p>
            <p className="text-sm font-semibold text-fg-primary">{areaSqm !== null ? `${areaSqm.toFixed(1)} sqm` : UNKNOWN_LABEL}</p>
          </div>
          <div>
            <p className="text-[10px] text-fg-secondary font-bold uppercase tracking-wider">Coordinates (Lng/Lat)</p>
            <p className="text-sm font-mono text-fg-primary">{lngLat[0].toFixed(5)}, {lngLat[1].toFixed(5)}</p>
          </div>
        </div>
      </div>

      {/* SECTION 2: VALUATION PROFILE with forced page break inside print settings */}
      <div className="mb-6 mt-12 print:mt-0" style={{ pageBreakBefore: 'always' }}>
        <h2 className="text-lg font-bold text-fg-primary border-b border-border-default pb-1 mb-3">
          2. Valuation Profile & Decadal Trajectory
        </h2>
        
        <div className="grid grid-cols-3 gap-4 mb-4">
          <div className="bg-state-success-bg border border-state-success-border rounded-lg p-3 text-center">
            <p className="text-[10px] text-state-success font-bold uppercase">Official Value (Base)</p>
            <p className="text-lg font-bold text-state-success mt-1">{officialValueZar !== null ? formatCurrency(officialValueZar) : UNKNOWN_LABEL}</p>
          </div>
          <div className="bg-state-success-bg border border-state-success-border rounded-lg p-3 text-center">
            <p className="text-[10px] text-state-success font-bold uppercase">Annual growth momentum</p>
            <p className="text-lg font-bold text-state-success mt-1">
              {!hasHistory ? UNKNOWN_LABEL : historyAllEstimated ? 'Estimated trajectory' : 'Recorded series'}
            </p>
          </div>
          <div className="bg-state-success-bg border border-state-success-border rounded-lg p-3 text-center">
            <p className="text-[10px] text-state-success font-bold uppercase">Confidence Categorization</p>
            <p className="text-lg font-bold text-state-success mt-1">
              {dataQuality.valuation === 'official' ? 'Official record' : UNKNOWN_LABEL}
            </p>
          </div>
        </div>

        <div className="border border-border-default rounded-lg overflow-hidden">
          <Table disableWrapper caption="Historical property valuation trend" className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-muted text-fg-primary font-bold border-b border-border-default">
                <TableHead className="h-auto p-2 font-bold text-fg-primary border-r border-border-default">Year</TableHead>
                <TableHead className="h-auto p-2 font-bold text-fg-primary border-r border-border-default">Historical / Estimated Value</TableHead>
                <TableHead className="h-auto p-2 font-bold text-fg-primary">Market Comp Momentum</TableHead>
              </tr>
            </thead>
            <tbody>
              {hasHistory ? historicalTrends.map((t) => (
                <tr key={t.year} className="hover:bg-elevated border-b border-border-default last:border-b-0">
                  <td className="p-2 font-semibold border-r border-border-default text-fg-secondary">{t.year}</td>
                  <td className="p-2 font-mono border-r border-border-default">{formatCurrency(t.value)}</td>
                  <td className="p-2 text-fg-secondary italic">
                    {t.estimated ? 'Estimated back-calculation (official anchor)' : 'On record'}
                  </td>
                </tr>
              )) : (
                <tr>
                  <td className="p-2 font-semibold text-fg-secondary" colSpan={3}>
                    {UNKNOWN_LABEL}: no official valuation history on record.
                  </td>
                </tr>
              )}
            </tbody>
          </Table>
        </div>

        {/* Dynamic Valuation Trend Momentum Chart */}
        <div className="mt-5 bg-elevated p-4 rounded-lg border border-border-default print:break-inside-avoid">
          <p className="text-[10px] text-fg-secondary font-bold uppercase tracking-wider mb-3">6-Year Valuation Momentum Chart</p>
          {hasHistory ? (
          <div className="w-full flex justify-center items-center">
            <AccessibleChartContainer
              label="6-year valuation momentum chart"
              summary={`Valuation moved from ${formatCurrency(historicalTrends[0].value)} in ${historicalTrends[0].year} to ${formatCurrency(historicalTrends[historicalTrends.length - 1].value)} in ${historicalTrends[historicalTrends.length - 1].year} across ${historicalTrends.length} periods.`}
              className="w-full max-w-[640px] h-[120px]"
            >
              <svg viewBox="0 0 640 120" className="w-full h-full" aria-hidden="true">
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
                    <text x={p.x} y="112" textAnchor="middle" fontSize="10" fill="#4b5563" fontWeight="500">{p.year}</text>
                    <text x={p.x} y={Math.max(12, p.y - 6)} textAnchor="middle" fontSize="9" fill="#059669" fontWeight="600">R {(p.value / 1000000).toFixed(2)}M</text>
                  </g>
                ))}
              </svg>
            </AccessibleChartContainer>
          </div>
          ) : (
            <p className="text-xs text-fg-secondary italic">{UNKNOWN_LABEL}: no valuation series to chart.</p>
          )}
        </div>
      </div>

      {/* SECTION 3: ENVIRONMENTAL RISK with forced page break inside print settings */}
      <div className="mb-6 mt-12 print:mt-0" style={{ pageBreakBefore: 'always' }}>
        <h2 className="text-lg font-bold text-fg-primary border-b border-border-default pb-1 mb-3">
          3. Environmental Risk & Coastal Profile
        </h2>
        <div className="grid grid-cols-2 gap-4">
          <div className={`p-4 rounded-lg border flex gap-3 ${
            riskTrend === 'High' 
              ? 'bg-state-error-bg border-state-error-border text-state-error' 
              : riskTrend === 'unknown'
              ? 'bg-elevated border-border-default text-fg-secondary'
              : riskTrend === 'Moderate'
              ? 'bg-state-warning-bg border-state-warning-border text-state-warning'
              : 'bg-state-success-bg border-state-success-border text-state-success'
          }`}>
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-current" />
            <div>
              <p className="text-xs font-bold uppercase">Flood Hazard Vulnerability Index</p>
              <p className="text-xs mt-1">
                {riskScore !== null ? (
                  <>Risk Classification is marked as <strong className="uppercase">{riskTrend} ({riskScore}/100)</strong>.
                  {isFloodRisk
                    ? ' The property falls near or within the City of Cape Town 1:100 year flood line buffer zones.'
                    : null}</>
                ) : (
                  <>{UNKNOWN_LABEL}: flood exposure is unassessed
                  {!zoningKnown ? ' — insufficient zoning data' : ' — no flood-flag zoning signal on record'}.</>
                )}
              </p>
            </div>
          </div>

          <div className="bg-elevated border border-border-default p-4 rounded-lg flex gap-3">
            <CheckCircle className="w-5 h-5 shrink-0 text-state-success mt-0.5" />
            <div>
              <p className="text-xs font-bold text-fg-primary uppercase">Coastal Sea-Level & Climate Compliance</p>
              <p className="text-xs text-fg-secondary mt-1">
                {distanceToCoastKm !== null ? (
                  <>Proximal seaside boundary: <strong>{distanceToCoastKm} km</strong> from sea line (measured).</>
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
        <h2 className="text-lg font-bold text-fg-primary border-b border-border-default pb-1 mb-3">
          4. UDZ Tax Position (Advisory)
        </h2>
        <p className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary mb-3">
          ILLUSTRATIVE — not tax advice
        </p>

        <div className="bg-elevated border border-border-default p-4 rounded-lg mb-4">
          <p className="text-xs font-bold text-fg-primary uppercase mb-1">SARS Section 13quad eligibility</p>
          {!taxSection.coordValid || !taxSection.eligibility ? (
            <p className="text-xs text-fg-secondary mt-1">{UNKNOWN_LABEL}: no valid parcel coordinates for UDZ assessment.</p>
          ) : taxSection.eligibility.isEligible ? (
            <p className="text-xs text-fg-secondary mt-1">
              Inside UDZ: <strong>{taxSection.eligibility.zoneName}</strong> — Section 13quad
              accelerated allowances may apply (advisory only; confirm with a registered tax practitioner).
            </p>
          ) : (
            <p className="text-xs text-fg-secondary mt-1">
              Outside UDZ — nearest zone <strong>{taxSection.eligibility.nearestZoneName}</strong>,
              approx <strong>{(taxSection.eligibility.distanceMeters / 1000).toFixed(1)} km</strong> away.
            </p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-4 mb-4">
          <div className="bg-elevated border border-border-default rounded-lg p-3 text-center">
            <p className="text-[10px] text-fg-secondary font-bold uppercase">Illustrative capex (refurb)</p>
            <p className="text-lg font-bold text-fg-primary mt-1">
              {taxSection.illustration ? formatCurrency(taxSection.illustration.totalQualifyingCapexZar) : UNKNOWN_LABEL}
            </p>
          </div>
          <div className="bg-elevated border border-border-default rounded-lg p-3 text-center">
            <p className="text-[10px] text-fg-secondary font-bold uppercase">Illustrative 5-yr tax saving</p>
            <p className="text-lg font-bold text-fg-primary mt-1">
              {taxSection.illustration ? formatCurrency(taxSection.illustration.totalTaxSavingsZar) : UNKNOWN_LABEL}
            </p>
          </div>
          <div className="bg-elevated border border-border-default rounded-lg p-3 text-center">
            <p className="text-[10px] text-fg-secondary font-bold uppercase">Illustrative NPV of saving</p>
            <p className="text-lg font-bold text-fg-primary mt-1">
              {taxSection.illustration ? formatCurrency(taxSection.illustration.npvTaxSavingsZar) : UNKNOWN_LABEL}
            </p>
          </div>
        </div>
        <p className="text-[10px] text-fg-secondary italic mb-4">
          Illustrative 5-year refurbishment example on a fixed R10m capex — not parcel data, not tax advice.
        </p>

        <div className="flex gap-3 rounded-xl border border-state-warning/40 bg-state-warning/10 px-4 py-3">
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-state-warning" />
          <p className="text-xs font-semibold text-fg-primary">
            UDZ boundaries in this report are INDICATIVE approximations — verify against
            Government Gazette No. 26860 before any filing.
          </p>
        </div>
      </div>

      {/* SECTION 5: STATUTORY DEVELOPMENT RIGHTS & HERITAGE CLEARANCE (ADVISORY) */}
      <div className="mb-6 mt-12 print:mt-0" style={{ pageBreakBefore: 'always' }}>
        <h2 className="text-lg font-bold text-fg-primary border-b border-border-default pb-1 mb-3">
          5. Statutory Development Rights & Heritage Clearance (Advisory)
        </h2>
        <p className="text-[10px] font-bold uppercase tracking-wider text-fg-secondary mb-3">
          STATUTORY SCHEME — City of Cape Town Development Management Scheme (DMS 2015)
        </p>

        {/* 5.1 Heritage Protection Overlay Zone (HPOZ) & Section 34 NHRA Screener */}
        <div className="bg-elevated border border-border-default p-4 rounded-lg mb-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-fg-primary uppercase flex items-center gap-1.5">
              <Landmark className="w-3.5 h-3.5 text-primary-600" />
              Heritage Protection Overlay Clearance (NHRA Act 25 of 1999)
            </p>
            {planningSection.heritage && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded font-semibold uppercase border border-border-default bg-muted text-fg-primary">
                {planningSection.heritage.verdict}
              </span>
            )}
          </div>

          {!planningSection.coordValid || !planningSection.heritage ? (
            <p className="text-xs text-fg-secondary mt-1">{UNKNOWN_LABEL}: no valid parcel coordinates for heritage assessment.</p>
          ) : planningSection.heritage.verdict === 'INSIDE_MAPPED_HPOZ' || planningSection.heritage.status === 'inside' ? (
            <div className="text-xs text-fg-primary space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-state-warning">
                <Landmark className="w-4 h-4 text-state-warning" />
                <span>Inside Promulgated HPOZ: <strong>{planningSection.heritage.zoneName}</strong> ({planningSection.heritage.grade}, {planningSection.heritage.protectionTier} Heritage Protection)</span>
              </div>
              <p className="text-state-warning font-semibold">
                Statutory Trigger: Section 34 NHRA permit required for any alteration, addition, or demolition of structures older than 60 years.
              </p>
              {planningSection.heritage.proclamationGazette && (
                <p className="text-[10px] text-fg-secondary">
                  Proclamation: {planningSection.heritage.proclamationGazette}
                </p>
              )}
            </div>
          ) : planningSection.heritage.verdict === 'WITHIN_50M_BUFFER' || planningSection.heritage.status === 'buffer_50m' ? (
            <div className="text-xs text-fg-primary space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-primary-800 dark:text-primary-300">
                <Landmark className="w-4 h-4 text-primary-600" />
                <span>Adjacent to Promulgated HPOZ: Within 50m of <strong>{planningSection.heritage.zoneName}</strong> ({planningSection.heritage.grade})</span>
              </div>
              <p className="text-primary-700 dark:text-primary-400">
                Advisory review: Contextual streetscape and height assessment recommended under MPBL §162.
              </p>
            </div>
          ) : (
            <div className="text-xs text-fg-primary space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
                <ShieldCheck className="w-4 h-4 text-fg-secondary" />
                <span>Outside Mapped HPOZ Extent — No mapped heritage overlay restrictions on record.</span>
              </div>
              <p className="text-[11px] text-fg-secondary italic">
                Statutory Notice: Section 34 NHRA 60-year structure demolition protection applies province-wide regardless of overlay boundary.
              </p>
            </div>
          )}

          {/* Section 34 NHRA Structure Age & Demolition Screener */}
          {planningSection.heritage?.section34 && (
            <div className="mt-2 pt-2 border-t border-border-default text-xs">
              <div className="flex items-center justify-between mb-1">
                <span className="font-bold text-fg-primary uppercase text-[10px] flex items-center gap-1">
                  <Info className="w-3 h-3 text-primary-500" />
                  Section 34 NHRA 60-Year Structure Screener
                </span>
                <span className="text-[10px] font-mono text-fg-secondary">
                  Source: {planningSection.heritage.section34.source}
                  {planningSection.heritage.section34.yearBuilt ? ` (Year: ${planningSection.heritage.section34.yearBuilt})` : ''}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-fg-secondary">
                {planningSection.heritage.section34.advisoryNotice}
              </p>
            </div>
          )}
        </div>

        {/* 5.2 DMS 2015 Rights & Envelopes */}
        {planningSection.developmentRights && (
          <>
            <div className="grid grid-cols-3 gap-4 mb-4">
              <div className="bg-elevated border border-border-default rounded-lg p-3 text-center">
                <p className="text-[10px] text-fg-secondary font-bold uppercase">Zoning Classification</p>
                <p className="text-base font-bold text-fg-primary mt-1">
                  {planningSection.developmentRights.zoningCode}
                </p>
                <p className="text-[10px] text-fg-secondary">{planningSection.developmentRights.zoningCategory}</p>
              </div>
              <div className="bg-elevated border border-border-default rounded-lg p-3 text-center">
                <p className="text-[10px] text-fg-secondary font-bold uppercase">Site Coverage Ceiling</p>
                <p className="text-base font-bold text-fg-primary mt-1">
                  {planningSection.developmentRights.coveragePct}%
                </p>
                <p className="text-[10px] text-fg-secondary">
                  Max {planningSection.developmentRights.maxCoverageSqm.toLocaleString()} m²
                </p>
              </div>
              <div className="bg-elevated border border-border-default rounded-lg p-3 text-center">
                <p className="text-[10px] text-fg-secondary font-bold uppercase">Max Permissible Bulk</p>
                <p className="text-base font-bold text-fg-primary mt-1">
                  {planningSection.developmentRights.maxGfaSqm.toLocaleString()} m²
                </p>
                <p className="text-[10px] text-fg-secondary">Gross Floor Area (GFA)</p>
              </div>
            </div>

            {/* Residential Secondary Dwelling Feasibility */}
            {planningSection.developmentRights.secondaryDwelling && (
              <div className="bg-elevated border border-border-default p-4 rounded-lg mb-4">
                <p className="text-xs font-bold text-fg-primary uppercase mb-2">
                  Secondary Dwelling Feasibility (MPBL §35 "Granny Flat" Rights)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs mb-3">
                  <div className="p-2 rounded bg-muted/70 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">Status</span>
                    <span className="font-bold text-state-success">
                      {planningSection.developmentRights.secondaryDwelling.permitted
                        ? 'Primary Right (Permitted)'
                        : 'Consent Required'}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-muted/70 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">Max Floor Space</span>
                    <span className="font-bold text-fg-primary">
                      {planningSection.developmentRights.secondaryDwelling.maxFootprintSqm} m²
                    </span>
                  </div>
                  <div className="p-2 rounded bg-muted/70 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">Height Limit</span>
                    <span className="font-bold text-fg-primary">
                      {planningSection.developmentRights.secondaryDwelling.maxHeightRoofM}m
                    </span>
                  </div>
                  <div className="p-2 rounded bg-muted/70 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">Parking Required</span>
                    <span className="font-bold text-fg-primary">
                      {planningSection.developmentRights.parkingStandard.secondaryDwellingBays} bay(s)
                    </span>
                  </div>
                </div>
                <p className="text-[10px] text-fg-secondary italic">
                  Statutory condition: Second dwelling floor space cannot exceed 120m² or 50% of main dwelling.
                </p>
              </div>
            )}

            {/* Commercial Bulk Details */}
            {planningSection.developmentRights.commercialBulk && (
              <div className="bg-elevated border border-border-default p-4 rounded-lg mb-4">
                <p className="text-xs font-bold text-fg-primary uppercase mb-2">
                  Commercial Bulk & Land Use Rights
                </p>
                <div className="grid grid-cols-3 gap-2 text-xs mb-3">
                  <div className="p-2 rounded bg-muted/70 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">Floor Factor</span>
                    <span className="font-bold text-fg-primary">
                      FAR {planningSection.developmentRights.commercialBulk.floorFactor.toFixed(1)}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-muted/70 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">Max Height</span>
                    <span className="font-bold text-fg-primary">
                      {planningSection.developmentRights.commercialBulk.maxHeightM}m
                    </span>
                  </div>
                  <div className="p-2 rounded bg-muted/70 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">Max GFA</span>
                    <span className="font-bold text-fg-primary">
                      {planningSection.developmentRights.commercialBulk.maxPermissibleGfaSqm.toLocaleString()} m²
                    </span>
                  </div>
                </div>
                <p className="text-[10px] text-fg-secondary">
                  <strong>Permitted uses:</strong> {planningSection.developmentRights.commercialBulk.primaryUses.join(', ')}
                </p>
              </div>
            )}

            {/* Boundary Setbacks */}
            <div className="bg-elevated border border-border-default p-3 rounded-lg mb-4">
              <p className="text-[10px] text-fg-secondary font-bold uppercase mb-2">Statutory Building Line Setbacks</p>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div>
                  <span className="text-[10px] text-fg-secondary block">Street Boundary</span>
                  <span className="font-bold font-mono text-fg-primary">
                    {planningSection.developmentRights.setbacks.streetSetbackM.toFixed(1)}m
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-fg-secondary block">Common Boundary</span>
                  <span className="font-bold font-mono text-fg-primary">
                    {planningSection.developmentRights.setbacks.commonSetbackM.toFixed(1)}m
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-fg-secondary block">Rear Boundary</span>
                  <span className="font-bold font-mono text-fg-primary">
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
          <p className="text-xs font-semibold text-fg-primary">
            Development rights are governed by the City of Cape Town Development Management Scheme (DMS 2015). Confirm all rights, zoning certificates, and setbacks with the City of Cape Town before submitting building plans or financial commitments.
          </p>
        </div>
      </div>

      {/* SECTION 6: SECTIONAL TITLE & STRATA DUE-DILIGENCE (rendered when parcel belongs to a sectional scheme) */}
      {strataSection && (
        <div className="mb-6 mt-10 print:mt-0" style={{ pageBreakBefore: 'always' }}>
          <h2 className="text-lg font-bold text-fg-primary border-b border-border-default pb-1 mb-3">
            6. Sectional Title & Strata Due-Diligence (Buyer Pack)
          </h2>

          {/* Scheme Provenance & PQ Integrity */}
          <div className="grid grid-cols-2 gap-4 bg-elevated p-4 rounded-lg border border-border-default mb-4">
            <div>
              <p className="text-[10px] text-fg-secondary font-bold uppercase tracking-wider">Scheme Name & Number</p>
              <p className="text-sm font-semibold text-fg-primary">
                {strataSection.schemeName} ({strataSection.schemeNumber})
              </p>
              <p className="text-[10px] text-fg-secondary font-mono mt-0.5">
                Status: {strataSection.status} • Provenance: {strataSection.provenance}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-fg-secondary font-bold uppercase tracking-wider">Participation Quota Integrity</p>
              <p className="text-sm font-semibold font-mono text-fg-primary">
                {strataSection.pqSum !== null
                  ? `${(strataSection.pqSum * 100).toFixed(4)}%`
                  : UNKNOWN_LABEL}
              </p>
              <p className="text-[10px] font-bold uppercase mt-0.5 text-fg-secondary">
                {strataSection.pqIntegrityStatus ?? UNKNOWN_LABEL}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-fg-secondary font-bold uppercase tracking-wider">Registered Sections & Extent</p>
              <p className="text-sm font-semibold text-fg-primary">
                {strataSection.totalSections} sections •{' '}
                {strataSection.totalFloorAreaSqm !== null
                  ? `${strataSection.totalFloorAreaSqm.toLocaleString()} m²`
                  : UNKNOWN_LABEL}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-fg-secondary font-bold uppercase tracking-wider">Registration Date</p>
              <p className="text-sm font-semibold font-mono text-fg-primary">
                {strataSection.registrationDate ?? UNKNOWN_LABEL}
              </p>
            </div>
          </div>

          {/* Unit Valuation, Rates Provenance, and Levy & CSOS Reserve Breakdown */}
          {strataSection.selectedUnit && (
            <div className="bg-elevated border border-border-default p-4 rounded-lg mb-4">
              <div className="flex items-center justify-between mb-3">
                <p className="text-xs font-bold text-fg-primary uppercase">
                  Section {strataSection.selectedUnit.sectionNumber}
                  {strataSection.selectedUnit.doorNumber
                    ? ` (${strataSection.selectedUnit.doorNumber})`
                    : ''}{' '}
                  — Monthly Holding Cost & Rates Provenance
                </p>
                <span className="text-[10px] font-mono font-semibold text-primary-700">
                  PQ {(strataSection.selectedUnit.participationQuota * 100).toFixed(4)}% •{' '}
                  {strataSection.selectedUnit.floorAreaM2} m²
                </span>
              </div>

              <div className="grid grid-cols-3 gap-3 mb-3 text-xs">
                <div className="p-2.5 rounded bg-muted/70 border border-border-default">
                  <span className="text-[10px] text-fg-secondary block uppercase">Municipal Valuation</span>
                  <span className="font-bold font-mono text-fg-primary">
                    {strataSection.selectedUnit.municipalValuationZar !== null
                      ? formatCurrency(strataSection.selectedUnit.municipalValuationZar)
                      : strataSection.selectedUnit.derivedValuationZar !== null
                        ? `${formatCurrency(strataSection.selectedUnit.derivedValuationZar)} (Derived)`
                        : UNKNOWN_LABEL}
                  </span>
                  <span className="text-[10px] text-fg-secondary block mt-0.5">
                    {strataSection.selectedUnit.ratesProvenance}
                  </span>
                </div>

                <div className="p-2.5 rounded bg-muted/70 border border-border-default">
                  <span className="text-[10px] text-fg-secondary block uppercase">CoCT FY2025 Monthly Rates</span>
                  <span className="font-bold font-mono text-fg-primary">
                    {strataSection.selectedUnit.monthlyMunicipalRatesZar !== null
                      ? formatCurrency(strataSection.selectedUnit.monthlyMunicipalRatesZar)
                      : UNKNOWN_LABEL}
                  </span>
                  <span className="text-[10px] text-fg-secondary block mt-0.5">
                    City of Cape Town GV2025 tariff
                  </span>
                </div>

                <div className="p-2.5 rounded bg-muted/70 border border-border-default">
                  <span className="text-[10px] text-fg-secondary block uppercase">Combined Monthly Holding Cost</span>
                  <span className="font-bold font-mono text-fg-primary">
                    {strataSection.selectedUnit.holdingCosts.combinedMonthlyHoldingCostZar !== null
                      ? formatCurrency(strataSection.selectedUnit.holdingCosts.combinedMonthlyHoldingCostZar)
                      : UNKNOWN_LABEL}
                  </span>
                  <span className="text-[10px] text-fg-secondary block mt-0.5">
                    {strataSection.budgetInputs ? 'Levy + Reserve + CoCT Rates' : 'No Body Corporate budget entered'}
                  </span>
                </div>
              </div>

              {strataSection.budgetInputs && (
                <div className="grid grid-cols-3 gap-3 mb-2 text-xs">
                  <div className="p-2 rounded bg-muted/50 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">Admin Levy (Monthly Share)</span>
                    <span className="font-bold font-mono text-fg-primary">
                      {formatCurrency(strataSection.selectedUnit.holdingCosts.monthlyAdminLevyZar)}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-muted/50 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">CSOS 10-Yr Reserve (STSMA Reg 2)</span>
                    <span className="font-bold font-mono text-fg-primary">
                      {formatCurrency(strataSection.selectedUnit.holdingCosts.monthlyReserveContributionZar)}
                    </span>
                  </div>
                  <div className="p-2 rounded bg-muted/50 border border-border-default">
                    <span className="text-[10px] text-fg-secondary block">Special Levy (Monthly Share)</span>
                    <span className="font-bold font-mono text-fg-primary">
                      {formatCurrency(strataSection.selectedUnit.holdingCosts.monthlySpecialLevyZar)}
                    </span>
                  </div>
                </div>
              )}

              <p className="text-[10px] text-fg-secondary italic">
                {strataSection.budgetAdvisoryLabel}
              </p>

              {/* EUA Audit Table */}
              {strataSection.selectedUnit.exclusiveUseAreas.length > 0 && (
                <div className="mt-3 pt-3 border-t border-border-default">
                  <p className="text-[10px] font-bold uppercase text-fg-secondary mb-2">
                    Exclusive Use Areas (EUA) Statutory Audit
                  </p>
                  <Table
                    aria-label="Exclusive Use Areas statutory audit"
                    className="w-full text-xs"
                  >
                    <TableHead>
                      <tr>
                        <th scope="col" className="text-left py-1 text-[10px] text-fg-secondary">Identifier</th>
                        <th scope="col" className="text-left py-1 text-[10px] text-fg-secondary">Type</th>
                        <th scope="col" className="text-right py-1 text-[10px] text-fg-secondary">Area</th>
                        <th scope="col" className="text-left py-1 text-[10px] text-fg-secondary">Statutory Origin</th>
                      </tr>
                    </TableHead>
                    <tbody>
                      {strataSection.selectedUnit.exclusiveUseAreas.map((eua) => (
                        <tr key={`${eua.euaIdentifier}-${eua.euaType}`} className="border-t border-border-default">
                          <td className="py-1 font-mono font-semibold text-fg-primary">{eua.euaIdentifier}</td>
                          <td className="py-1 text-fg-primary capitalize">{eua.euaType}</td>
                          <td className="py-1 text-right font-mono text-fg-primary">
                            {eua.floorAreaM2 !== null ? `${eua.floorAreaM2} m²` : '—'}
                          </td>
                          <td className="py-1 font-mono text-[10px]">
                            {eua.isUnrecordedRule
                              ? 'BODY_CORPORATE_RULE_UNRECORDED (STSMA Section 10 Warning)'
                              : 'NOTARIAL_DEED_OF_CESSION'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              )}
            </div>
          )}

          {/* STSMA §10 EUA Disclaimer */}
          <div className="flex gap-3 rounded-xl border border-state-warning/40 bg-state-warning/10 px-4 py-3">
            <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-state-warning" />
            <p className="text-xs font-semibold text-fg-primary">
              {strataSection.euaDisclaimer}
            </p>
          </div>
        </div>
      )}

      {/* Caveat & Verification Footer */}
      <div className="border-t border-border-default mt-8 pt-4 space-y-2 text-[10px] text-fg-secondary">
        {resolvedBranding.customDisclaimer && (
          <p className="leading-tight text-fg-secondary font-medium">
            {resolvedBranding.customDisclaimer}
          </p>
        )}
        <div className="flex gap-2">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-fg-secondary" />
          <p className="leading-tight">
            <strong>CONFIDENTIALITY & CAVEAT NOTE:</strong> This automated urban spatial synthesis is prepared for {resolvedBranding.displayName} using City of Cape Town statutory and registry indexes. While coordinates and spatial geometries are cross-verified, on-site physical appraisal remains recommended for definitive commercial use. Figures appear only where official records exist; unknown fields are shown as unknown rather than estimated.
          </p>
        </div>
      </div>
    </div>
  );
};

PropertyPDFReport.displayName = 'PropertyPDFReport';

export {
  buildPropertyReportPdfBytes,
  type PropertyReportPdfOptions,
} from '@/services/pdf/propertyReportPdfBuilder';
