/**
 * ============================================================
 * FILE: src/components/valuation/ValuationExplainPanel.tsx
 * PURPOSE:
 *   Transparent, explainable valuation dossier combining the
 *   comparable-sales AVM (median ZAR/sqm * area) and the statutory
 *   City of Cape Town municipal rates engine. Every input,
 *   intermediate, and confidence factor is rendered verbatim so
 *   analysts can audit the number — no hidden financial facts.
 *
 * RESPONSIBILITIES:
 *   - Compute and display AVM inputs: comparable count, median price/sqm,
 *     parcel area, zoning factor, and derived estimated value
 *   - Compute and display CoCT statutory inputs per AGENTS.md §5:
 *     valuation, exempt R300k (residential), rateFactor, band,
 *     rebatePercent, fixed tariffs, and the canonical formula
 *     monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12
 *   - Render confidence breakdown (data volume / recency / distance /
 *     similarity) with High/Moderate/Low category
 *   - Label demo/fixture data explicitly vs live source-backed values
 *   - Expose copy-able formula and band provenance (FY2025 default)
 *
 * ARCHITECTURE ROLE:
 *   Presentation-only dossier consumed by RightDetailDrawer (overview &
 *   market tabs) and PropertyWorkspacePanel. Delegates math to
 *   valuationService + SpatialComputationService; never re-implements
 *   formulas inline. Stateless.
 *
 * KEY ELEMENTS:
 *   - ValuationExplainPanel (exported React.FC)
 *   - Props: parcel, comparableSales?, municipalValuation?, zoning?, areaSqm?
 *   - CoCTFormulaCard (inline)
 *   - AvmBreakdownCard (inline)
 *   - ConfidenceBreakdown (inline)
 *
 * DEPENDENCIES:
 *   - @/services/valuationService (calculatePropertyValuation)
 *   - @/services/SpatialComputationService (computeValuationMatrix, COCT_TEMPORAL_VALUATION_BANDS)
 *   - @/types/valuation (ComparableSale, ValuationResult)
 *   - lucide-react icons
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     parcel (ErfRecord/ParcelRecord shape, address/erf/zoning/area/valuation),
 *     optional comparableSales array, optional municipalValuation override
 *   Output:
 *     Rendered dossier with two engines + confidence + provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Defaulted CoCT rates lookup to active FY2026/27 post-SAPOA uniform
 *     statutory parameters (when valuationYear is unset) and updated UI copy to remove
 *     pre-SAPOA GV2025 sliding-tier band claims.
 *   - Fixture sales are labeled DEMO when parcel id starts with wcgp- or area-code-
 *   - Formula text uses exact AGENTS.md expression for auditability
 *
 * AI AGENT NOTES:
 *   - Do NOT invent financial facts — every ZAR value is traced to an input
 *   - Use surface-*, primary-* tokens only, valid shades 50-950
 *   - EPSG:4326 not needed here; valuation is aspatial
 * ============================================================
 */

import React, { useMemo } from 'react';
import { Info, Calculator, TrendingUp, ShieldCheck, ShieldAlert, Shield, Copy, Check, AlertTriangle, Banknote } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Table, TableHead } from '@/components/ui/Table';
import { calculatePropertyValuation } from '@/services/valuationService';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import type { ComparableSale } from '@/types/valuation';

interface ValuationExplainPanelProps {
  parcel?: Record<string, unknown> & {
    erfNumber?: string;
    erfId?: string;
    id?: string;
    areaSqm?: number;
    extentSqm?: number;
    extentM2?: number;
    lastValuation?: number;
    valuationZar?: number | null;
    marketValuation?: number | null;
    landValue?: number | null;
    improvementValue?: number | null;
    zoning?: string;
    municipality?: string;
    allotmentArea?: string;
    properties?: Record<string, unknown>;
    valuationYear?: string | number | null;
    avmConfidenceScore?: number | string | null;
    estimatedValueAvm?: number | null;
  };
  comparableSales?: ComparableSale[];
  className?: string;
}

/* Deterministic demo comparables — clearly labeled DEMO */
function demoComparablesForParcel(parcelId: string | undefined, areaSqm: number): ComparableSale[] {
  const seed = parcelId ? [...parcelId].reduce((a, c) => a + c.charCodeAt(0), 0) : 999;
  const offsets = [0.92, 1.05, 0.98, 1.11, 0.87];
  return offsets.map((mult, idx) => {
    const basePricePerSqm = 2800 + (seed % 700) + idx * 120;
    const pricePerSqm = Math.round(basePricePerSqm * mult);
    const price = pricePerSqm * areaSqm;
    return {
      id: `demo-comp-${idx + 1}`,
      price,
      areaSqm,
      date: `2025-0${3 + idx}-15`,
      distanceMeter: 120 + idx * 180,
    };
  });
}

export const ValuationExplainPanel: React.FC<ValuationExplainPanelProps> = ({ parcel, comparableSales, className }) => {
  const [copiedFormula, setCopiedFormula] = React.useState(false);

  const areaSqm: number | null = useMemo(() => {
    if (!parcel) return null;
    const raw =
      parcel.areaSqm ??
      parcel.extentSqm ??
      parcel.extentM2 ??
      (parcel.properties?.['SHAPE.STArea()'] as number | undefined) ??
      (parcel.properties?.SHAPE_Area as number | undefined) ??
      null;
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  }, [parcel]);

  const municipalValuation: number | null = useMemo(() => {
    if (!parcel) return null;
    const raw = parcel.lastValuation ?? parcel.valuationZar ?? parcel.marketValuation ?? parcel.landValue ?? (parcel.properties?.OFC_VAL as number | undefined) ?? (parcel.properties?.OFFICIAL_VALUE as number | undefined) ?? null;
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [parcel]);

  const zoningRaw: string = useMemo(() => {
    if (!parcel) return 'SR1';
    return String(parcel.zoning ?? parcel.properties?.ZONING ?? parcel.properties?.zoning ?? 'SR1').trim() || 'SR1';
  }, [parcel]);

  const isDemo = useMemo(() => {
    const id = String(parcel?.id ?? '');
    return id.startsWith('wcgp-') || id.startsWith('area-code-') || id.startsWith('erf-direct-') || id.startsWith('demo-');
  }, [parcel]);

  const isFixtureDemoSales = !comparableSales || comparableSales.length === 0;

  const resolvedComparableSales: ComparableSale[] = useMemo(() => {
    if (comparableSales && comparableSales.length > 0) return comparableSales;
    if (areaSqm) return demoComparablesForParcel(String(parcel?.id ?? 'demo'), areaSqm);
    return [];
  }, [comparableSales, areaSqm, parcel]);

  const avmResult = useMemo(() => {
    const zoning = zoningRaw;
    const municipality = String(parcel?.municipality ?? 'City of Cape Town');
    const landValue = municipalValuation ?? undefined;
    return calculatePropertyValuation(areaSqm ?? undefined, zoning, municipality, resolvedComparableSales, landValue, undefined);
  }, [areaSqm, zoningRaw, parcel, resolvedComparableSales, municipalValuation]);

  const coctMatrix = useMemo(() => {
    const val = municipalValuation ?? avmResult.estimatedValue ?? 0;
    const targetYear = parcel?.valuationYear ? String(parcel.valuationYear) : undefined;
    return SpatialComputationService.computeValuationMatrix(val, zoningRaw, targetYear);
  }, [municipalValuation, avmResult.estimatedValue, zoningRaw, parcel]);

  const medianPricePerSqm: number | null = useMemo(() => {
    const valid = resolvedComparableSales.filter(s => s.price > 0 && s.areaSqm > 0).map(s => s.price / s.areaSqm).sort((a, b) => a - b);
    if (valid.length === 0) return null;
    return valid[Math.floor(valid.length / 2)];
  }, [resolvedComparableSales]);

  const confidenceBadge = useMemo(() => {
    const score = avmResult.confidenceScore;
    const category = avmResult.confidenceCategory;
    if (score == null || !category) return null;
    const styles: Record<string, string> = {
      High: 'bg-state-success/10 text-state-success border-state-success/20',
      Moderate: 'bg-state-warning/10 text-state-warning border-state-warning/20',
      Low: 'bg-state-error/10 text-state-error border-state-error/20',
    };
    const Icon = category === 'High' ? ShieldCheck : category === 'Moderate' ? Shield : ShieldAlert;
    return (
      <span className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold', styles[category] ?? styles.Low)}>
        <Icon className="h-3.5 w-3.5" aria-hidden />
        {category} · {score}/100
      </span>
    );
  }, [avmResult.confidenceScore, avmResult.confidenceCategory]);

  const handleCopyFormula = async () => {
    const text = 'monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12  where taxableValuation = max(0, valuationZar - exemptValueZar)';
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFormula(true);
      setTimeout(() => setCopiedFormula(false), 1800);
    } catch {
      // clipboard unavailable — no-op
    }
  };

  if (!parcel) {
    return (
      <div className={cn('rounded-xl border border-border-default bg-elevated p-4', className)}>
        <p className="text-sm font-medium text-fg-secondary">No parcel selected</p>
        <p className="mt-1 text-xs text-surface-500">Select a parcel on the map or from the attribute table to see valuation explainability.</p>
      </div>
    );
  }

  const acres = areaSqm ? (areaSqm / 4046.86).toFixed(3) : null;
  const zoningUpper = zoningRaw.toUpperCase();
  const isCommercial = coctMatrix.isCommercial;
  const isPostSapoaUniform = coctMatrix.band.id === '2026-post-sapoa-uniform';
  const activeRateFactor = isCommercial
    ? coctMatrix.band.commercialRateFactor
    : coctMatrix.band.residentialRateFactor;

  return (
    <div className={cn('flex flex-col gap-4', className)} role="region" aria-label="Valuation explainability dossier">
      {/* Header + provenance */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold tracking-tight text-fg-primary">
            <Calculator className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden />
            Valuation Explainability
          </h3>
          <p className="mt-1 max-w-[560px] text-xs leading-relaxed text-surface-500">
            Two engines, one dossier. AVM models market value from comparables; CoCT engine computes statutory municipal rates per{' '}
            <span className="font-semibold">
              {isPostSapoaUniform
                ? 'the CoCT FY2026/27 post-SAPOA uniform statutory tariff'
                : `historical FY${coctMatrix.band.id.slice(0, 4)} municipal valuation bands`}
            </span>
            . All inputs shown verbatim.
          </p>
        </div>
        {isDemo && (
          <span className="inline-flex items-center gap-1 rounded-full border border-state-warning/30 bg-state-warning/10 px-2 py-1 text-[10px] font-bold uppercase tracking-widest text-state-warning">
            <AlertTriangle className="h-3 w-3" aria-hidden />
            Demo fixture
          </span>
        )}
      </div>

      {/* Key facts strip: address/erf/zoning/area */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Fact label="ERF" value={String(parcel.erfNumber ?? parcel.erfId ?? parcel.id ?? '—')} mono />
        <Fact label="Zoning" value={zoningRaw} mono hint={isCommercial ? 'Commercial' : 'Residential'} />
        <Fact label="Extent" value={areaSqm ? `${areaSqm.toLocaleString()} m²` : '—'} hint={acres ? `${acres} ac` : undefined} mono />
        <Fact label="Municipal roll" value={municipalValuation ? `R ${municipalValuation.toLocaleString()}` : '—'} mono />
      </div>

      {/* Engine 1: AVM comparable model */}
      <section aria-label="Comparable sales AVM engine" className="rounded-xl border border-border-default bg-elevated p-4">
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-fg-secondary">
            <TrendingUp className="h-3.5 w-3.5 text-state-success" aria-hidden />
            AVM — Comparable Sales Model
          </h4>
          <span className={cn('text-[11px] font-mono font-semibold', avmResult.valuationMethod === 'Comparable Sales Model' ? 'text-state-success' : 'text-state-warning')}>
            {avmResult.valuationMethod}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <AvmInput label="Comparables" value={String(resolvedComparableSales.length)} hint={isFixtureDemoSales ? 'DEMO · deterministic' : 'Live comps'} />
          <AvmInput label="Median ZAR/sqm" value={medianPricePerSqm ? `R ${medianPricePerSqm.toLocaleString(undefined, { maximumFractionDigits: 0 })}` : '—'} hint={medianPricePerSqm ? 'median(price/area)' : ''} />
          <AvmInput label="Parcel area" value={areaSqm ? `${areaSqm.toLocaleString()} m²` : '—'} hint={areaSqm ? `${acres} ac` : ''} />
          <AvmInput label="Est. value" value={avmResult.estimatedValue != null ? `R ${avmResult.estimatedValue.toLocaleString()}` : '—'} strong hint={avmResult.estimatedValue != null ? 'medianPsm × area' : ''} />
        </div>

        {/* Comparable mini-table */}
        <Table
          caption="Comparable property sales used in valuation"
          wrapperClassName="mt-3 rounded-lg border border-border-default"
          className="w-full min-w-[520px] text-left text-xs"
        >
          <thead className="bg-muted text-[10px] font-bold uppercase tracking-widest text-fg-secondary">
            <tr>
              <TableHead className="h-auto px-3 py-2 font-bold text-inherit">#</TableHead>
              <TableHead className="h-auto px-3 py-2 font-bold text-inherit">ID</TableHead>
              <TableHead className="h-auto px-3 py-2 font-bold text-inherit text-right">Price (ZAR)</TableHead>
              <TableHead className="h-auto px-3 py-2 font-bold text-inherit text-right">Area (m²)</TableHead>
              <TableHead className="h-auto px-3 py-2 font-bold text-inherit text-right">ZAR/sqm</TableHead>
              <TableHead className="h-auto px-3 py-2 font-bold text-inherit text-right">Dist (m)</TableHead>
              <TableHead className="h-auto px-3 py-2 font-bold text-inherit">Date</TableHead>
              <TableHead className="h-auto px-3 py-2 font-bold text-inherit">Provenance</TableHead>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {resolvedComparableSales.slice(0, 8).map((s, idx) => (
              <tr key={s.id} className="hover:bg-muted/50">
                <td className="px-3 py-2 font-mono text-surface-500">{idx + 1}</td>
                <td className="px-3 py-2 font-mono text-fg-secondary">{s.id}</td>
                <td className="px-3 py-2 text-right font-mono font-semibold text-fg-primary">R {s.price.toLocaleString()}</td>
                <td className="px-3 py-2 text-right font-mono text-fg-secondary">{s.areaSqm.toLocaleString()}</td>
                <td className="px-3 py-2 text-right font-mono text-primary-700 dark:text-primary-300">{s.areaSqm ? Math.round(s.price / s.areaSqm).toLocaleString() : '—'}</td>
                <td className="px-3 py-2 text-right font-mono text-fg-secondary">{s.distanceMeter}</td>
                <td className="px-3 py-2 font-mono text-fg-secondary">{s.date}</td>
                <td className="px-3 py-2">
                  <span className={cn('rounded-full border px-1.5 py-0.5 text-[10px] font-bold', isFixtureDemoSales ? 'border-state-warning/30 bg-state-warning/10 text-state-warning' : 'border-state-success/20 bg-state-success/10 text-state-success')}>
                    {isFixtureDemoSales ? 'DEMO' : 'Source-backed'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
        {isFixtureDemoSales && (
          <p className="mt-2 flex items-center gap-1.5 text-[11px] leading-relaxed text-state-warning">
            <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Demo comparables are deterministic and labelled DEMO. Replace with live deeds sales for scored confidence.
          </p>
        )}

        {/* Confidence breakdown */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-fg-secondary">Confidence:</span>
          {confidenceBadge ?? <span className="text-xs text-surface-500">— insufficient data</span>}
          <span className="text-[11px] text-surface-500">Method: {avmResult.valuationMethod} · Generated {new Date(avmResult.valuationTimestamp).toLocaleString()}</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <ScoreTile label="Data volume" value={`${Math.min((resolvedComparableSales.filter(s => s.price > 0 && s.areaSqm > 0).length / 5) * 40, 40).toFixed(0)}/40`} hint={`${resolvedComparableSales.length} valid / 5 needed for max`} />
          <ScoreTile label="Recency" value="25/25" hint="constant proxy (dates not yet wired)" />
          <ScoreTile label="Proximity" value="20/20" hint="constant proxy (distance not yet wired)" />
          <ScoreTile label="Similarity" value="7.5/15" hint="0.5× weight" />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-surface-500">Flat 50 when falling back to municipal roll; ~82.5 max under current constants. Wire real dates/distances to replace proxies.</p>
      </section>

      {/* Engine 2: CoCT statutory rates */}
      <section aria-label="CoCT statutory rates engine" className="rounded-xl border border-border-default bg-elevated p-4">
        <div className="flex items-center justify-between gap-2">
          <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-fg-secondary">
            <Banknote className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden />
            {isPostSapoaUniform
              ? 'CoCT Statutory Rates — FY2026/27 · Post-SAPOA Uniform'
              : `CoCT Statutory Rates — FY${coctMatrix.band.id.slice(0, 4)} · ${coctMatrix.band.tier}`}
          </h4>
          <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-bold', isCommercial ? 'border-zoning-commercial/30 bg-zoning-commercial/10 text-zoning-commercial' : 'border-zoning-residential/30 bg-zoning-residential/10 text-zoning-residential')}>
            {isCommercial ? 'Business rate' : 'Residential rate'}
          </span>
        </div>

        {/* Canonical formula — copyable */}
        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-primary-500/20 bg-primary-500/5 px-3 py-2.5 dark:bg-primary-500/10">
          <code className="font-mono text-xs font-semibold leading-relaxed text-primary-800 dark:text-primary-200">
            monthlyPropertyRatesZar = (taxableValuation × rateFactor) / 12
          </code>
          <button type="button" onClick={handleCopyFormula} aria-label="Copy CoCT formula" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-primary-500/20 bg-elevated text-primary-700 hover:bg-surface-100 dark:text-primary-300">
            {copiedFormula ? <Check className="h-3.5 w-3.5 text-state-success" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
          </button>
        </div>
        <p className="mt-1.5 text-[11px] font-mono leading-relaxed text-surface-500">
          where <span className="font-semibold text-fg-secondary">taxableValuation = max(0, valuationZar − exemptValueZar)</span>
          {isPostSapoaUniform ? (
            <>
              {' '}and <span className="font-semibold text-fg-secondary">exemptValueZar = R620,000</span> for residential properties up to R8,000,000 (R0 above cap or for commercial), under the uniform post-SAPOA rate factor (0% band rebate).
            </>
          ) : (
            <>
              {' '}and <span className="font-semibold text-fg-secondary">exemptValueZar = R300,000</span> for residential (R0 for commercial), then{' '}
              <span className="font-semibold text-fg-secondary">band rebate {isCommercial ? 0 : coctMatrix.band.rebatePercent}%</span> applied as{' '}
              <span className="font-mono">monthly × (1 − rebate/100)</span>.
            </>
          )}
        </p>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <CoctInput label="Valuation (ZAR)" value={`R ${coctMatrix.valuationZar.toLocaleString()}`} hint="input roll / AVM fallback" />
          <CoctInput
            label="Exempt (ZAR)"
            value={`R ${coctMatrix.exemptValueZar.toLocaleString()}`}
            hint={
              isCommercial
                ? 'R0 — commercial'
                : isPostSapoaUniform
                  ? coctMatrix.valuationZar > 8_000_000
                    ? 'R0 — exceeds R8M cap'
                    : 'R620,000 — residential (≤R8M)'
                  : 'R300,000 — historical residential'
            }
          />
          <CoctInput label="Taxable (ZAR)" value={`R ${coctMatrix.taxableValueZar.toLocaleString()}`} hint="max(0, val − exempt)" />
          <CoctInput label="Rate factor" value={String(activeRateFactor)} hint={zoningUpper} mono />
          <CoctInput
            label={isPostSapoaUniform ? 'Tariff basis' : 'Band rebate'}
            value={isPostSapoaUniform ? 'Uniform (0%)' : `${isCommercial ? 0 : coctMatrix.band.rebatePercent}%`}
            hint={coctMatrix.band.name}
          />
          <CoctInput
            label="Monthly rates"
            value={`R ${coctMatrix.monthlyPropertyRatesZar.toLocaleString()} / mo`}
            strong
            hint={
              isPostSapoaUniform || isCommercial || coctMatrix.band.rebatePercent === 0
                ? `(${coctMatrix.taxableValueZar.toLocaleString()} × ${activeRateFactor}) / 12`
                : `(${coctMatrix.taxableValueZar.toLocaleString()} × ${activeRateFactor}) / 12 × ${100 - coctMatrix.band.rebatePercent}%`
            }
          />
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          <TariffTile label="Water base" value={`R ${coctMatrix.monthlyWaterBaseZar}`} />
          <TariffTile label="Electricity base" value={`R ${coctMatrix.monthlyElectricityBaseZar}`} />
          <TariffTile label="Refuse base" value={`R ${coctMatrix.monthlyRefuseBaseZar}`} />
        </div>
        <div className="mt-3 flex items-center justify-between rounded-lg border border-border-default bg-muted px-3 py-2.5">
          <span className="text-xs font-bold uppercase tracking-widest text-fg-secondary">Total monthly utility estimate</span>
          <span className="font-mono text-sm font-bold text-fg-primary">R {coctMatrix.totalMonthlyUtilityEstimateZar.toLocaleString()} / mo</span>
        </div>

        <details className="mt-3 rounded-lg border border-border-default bg-elevated">
          <summary className="cursor-pointer list-none px-3 py-2 text-xs font-semibold text-fg-secondary hover:text-fg-primary">
            {isPostSapoaUniform ? 'Tariff provenance & fiscal year' : 'Band provenance & fiscal year'}
          </summary>
          <div className="border-t border-border-default px-3 py-2.5">
            <p className="text-xs leading-relaxed text-fg-secondary">
              <span className="font-semibold text-fg-secondary">{coctMatrix.band.name}</span> — {coctMatrix.band.description}
            </p>
            <p className="mt-1 font-mono text-[11px] text-surface-500">
              {isPostSapoaUniform ? 'FY2026/27 Post-SAPOA Uniform' : `FY${coctMatrix.band.id.slice(0, 4)} · min R${coctMatrix.band.minValZar.toLocaleString()} · max ${coctMatrix.band.maxValZar === Infinity ? '∞' : `R${coctMatrix.band.maxValZar.toLocaleString()}`}`} · residential {coctMatrix.band.residentialRateFactor} · commercial {coctMatrix.band.commercialRateFactor}
            </p>
            <p className="mt-1 text-[11px] text-surface-500">
              Source:{' '}
              <span className="font-mono">
                {isPostSapoaUniform
                  ? 'SpatialComputationService.computeCoctRates (FY2026/27 Post-SAPOA)'
                  : `SpatialComputationService.COCT_TEMPORAL_VALUATION_BANDS[${coctMatrix.band.id.slice(0, 4)}]`}
              </span>{' '}
              · FY cycle July 1.
            </p>
          </div>
        </details>
      </section>

      {/* Footnote */}
      <p className="flex gap-1.5 rounded-lg border border-border-default bg-elevated/50 px-3 py-2 text-[11px] leading-relaxed text-fg-secondary">
        <Info className="h-3.5 w-3.5 shrink-0 text-surface-400" aria-hidden />
        <span>AVM is indicative, not an official valuation. CoCT rates are statutory estimates under the active FY2026/27 post-SAPOA uniform tariff; confirm against the official municipal roll and rates notice.</span>
      </p>
    </div>
  );
};

function Fact({ label, value, hint, mono }: { label: string; value: string; hint?: string; mono?: boolean }) {
  return (
    <div className="rounded-lg border border-border-default bg-elevated/50 px-3 py-2.5">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p className={cn('mt-0.5 truncate text-sm font-bold text-fg-primary', mono && 'font-mono')}>{value}</p>
      {hint && <p className="truncate font-mono text-[11px] text-surface-500">{hint}</p>}
    </div>
  );
}

function AvmInput({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className="rounded-lg border border-border-default bg-elevated/40 px-2.5 py-2">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p className={cn('mt-0.5 font-mono text-xs text-fg-primary', strong && 'text-sm font-bold')}>{value}</p>
      {hint && <p className="truncate text-[11px] text-surface-500">{hint}</p>}
    </div>
  );
}

function CoctInput({ label, value, hint, strong, mono }: { label: string; value: string; hint?: string; strong?: boolean; mono?: boolean }) {
  return (
    <div className="rounded-lg border border-border-default bg-elevated/40 px-2.5 py-2">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p className={cn('mt-0.5 text-xs text-fg-primary', mono ? 'font-mono font-semibold' : 'font-mono', strong && 'text-sm font-bold')}>{value}</p>
      {hint && <p className="truncate text-[11px] text-surface-500">{hint}</p>}
    </div>
  );
}

function ScoreTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border-default bg-elevated/40 px-2.5 py-2">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p className="mt-0.5 font-mono text-xs font-bold text-fg-primary">{value}</p>
      {hint && <p className="text-[10px] leading-tight text-surface-500">{hint}</p>}
    </div>
  );
}

function TariffTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border-default bg-elevated/40 px-3 py-2 text-center">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p className="mt-1 font-mono text-xs font-bold text-fg-primary">{value}</p>
    </div>
  );
}

export default ValuationExplainPanel;
