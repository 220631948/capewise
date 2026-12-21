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
 *   - CoCT 2025 band is default; FY year derived from valuationYear if present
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
import {
  Info,
  Calculator,
  TrendingUp,
  ShieldCheck,
  ShieldAlert,
  Shield,
  Copy,
  Check,
  AlertTriangle,
  Banknote,
} from 'lucide-react';
import { cn } from '@/lib/utils';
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

export const ValuationExplainPanel: React.FC<ValuationExplainPanelProps> = ({
  parcel,
  comparableSales,
  className,
}) => {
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
    const raw =
      parcel.lastValuation ??
      parcel.valuationZar ??
      parcel.marketValuation ??
      parcel.landValue ??
      (parcel.properties?.OFC_VAL as number | undefined) ??
      (parcel.properties?.OFFICIAL_VALUE as number | undefined) ??
      null;
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [parcel]);

  const zoningRaw: string = useMemo(() => {
    if (!parcel) return 'SR1';
    return (
      String(
        parcel.zoning ?? parcel.properties?.ZONING ?? parcel.properties?.zoning ?? 'SR1'
      ).trim() || 'SR1'
    );
  }, [parcel]);

  const isDemo = useMemo(() => {
    const id = String(parcel?.id ?? '');
    return (
      id.startsWith('wcgp-') ||
      id.startsWith('area-code-') ||
      id.startsWith('erf-direct-') ||
      id.startsWith('demo-')
    );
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
    return calculatePropertyValuation(
      areaSqm ?? undefined,
      zoning,
      municipality,
      resolvedComparableSales,
      landValue,
      undefined
    );
  }, [areaSqm, zoningRaw, parcel, resolvedComparableSales, municipalValuation]);

  const coctMatrix = useMemo(() => {
    const val = municipalValuation ?? avmResult.estimatedValue ?? 0;
    const targetYear = parcel?.valuationYear ? String(parcel.valuationYear) : '2025';
    return SpatialComputationService.computeValuationMatrix(val, zoningRaw, targetYear);
  }, [municipalValuation, avmResult.estimatedValue, zoningRaw, parcel]);

  const medianPricePerSqm: number | null = useMemo(() => {
    const valid = resolvedComparableSales
      .filter((s) => s.price > 0 && s.areaSqm > 0)
      .map((s) => s.price / s.areaSqm)
      .sort((a, b) => a - b);
    if (valid.length === 0) return null;
    return valid[Math.floor(valid.length / 2)];
  }, [resolvedComparableSales]);

  const confidenceBadge = useMemo(() => {
    const score = avmResult.confidenceScore;
    const category = avmResult.confidenceCategory;
    if (score == null || !category) return null;
    const styles: Record<string, string> = {
      High: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:text-emerald-300',
      Moderate: 'bg-amber-500/10 text-amber-700 border-amber-500/20 dark:text-amber-300',
      Low: 'bg-rose-500/10 text-rose-700 border-rose-500/20 dark:text-rose-300',
    };
    const Icon = category === 'High' ? ShieldCheck : category === 'Moderate' ? Shield : ShieldAlert;
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold',
          styles[category] ?? styles.Low
        )}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden />
        {category} · {score}/100
      </span>
    );
  }, [avmResult.confidenceScore, avmResult.confidenceCategory]);

  const handleCopyFormula = async () => {
    const text =
      'monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12  where taxableValuation = max(0, valuationZar - exemptValueZar)';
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
      <div
        className={cn(
          'rounded-xl border border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900',
          className
        )}
      >
        <p className="text-sm font-medium text-surface-700 dark:text-surface-200">
          No parcel selected
        </p>
        <p className="mt-1 text-xs text-surface-500">
          Select a parcel on the map or from the attribute table to see valuation explainability.
        </p>
      </div>
    );
  }

  const acres = areaSqm ? (areaSqm / 4046.86).toFixed(3) : null;
  const zoningUpper = zoningRaw.toUpperCase();
  const isCommercial = coctMatrix.isCommercial;

  return (
    <div
      className={cn('flex flex-col gap-4', className)}
      role="region"
      aria-label="Valuation explainability dossier"
    >
      {/* Header + provenance */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold tracking-tight text-surface-900 dark:text-surface-50">
            <Calculator className="h-4 w-4 text-primary-600 dark:text-primary-400" aria-hidden />
            Valuation Explainability
          </h3>
          <p className="mt-1 max-w-[560px] text-xs leading-relaxed text-surface-500">
            Two engines, one dossier. AVM models market value from comparables; CoCT engine computes
            statutory municipal rates per{' '}
            <span className="font-semibold">the CoCT GV2025 statutory sliding-tier bands</span>. All
            inputs shown verbatim.
          </p>
        </div>
        {isDemo && (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] font-bold uppercase tracking-widest text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-3 w-3" aria-hidden />
            Demo fixture
          </span>
        )}
      </div>

      {/* Key facts strip: address/erf/zoning/area */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Fact
          label="ERF"
          value={String(parcel.erfNumber ?? parcel.erfId ?? parcel.id ?? '—')}
          mono
        />
        <Fact
          label="Zoning"
          value={zoningRaw}
          mono
          hint={isCommercial ? 'Commercial' : 'Residential'}
        />
        <Fact
          label="Extent"
          value={areaSqm ? `${areaSqm.toLocaleString()} m²` : '—'}
          hint={acres ? `${acres} ac` : undefined}
          mono
        />
        <Fact
          label="Municipal roll"
          value={municipalValuation ? `R ${municipalValuation.toLocaleString()}` : '—'}
          mono
        />
      </div>

      {/* Engine 1: AVM comparable model */}
      <section
        aria-label="Comparable sales AVM engine"
        className="rounded-xl border border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900"
      >
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-surface-700 dark:text-surface-200">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
            AVM — Comparable Sales Model
          </h4>
          <span
            className={cn(
              'text-[11px] font-mono font-semibold',
              avmResult.valuationMethod === 'Comparable Sales Model'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            )}
          >
            {avmResult.valuationMethod}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <AvmInput
            label="Comparables"
            value={String(resolvedComparableSales.length)}
            hint={isFixtureDemoSales ? 'DEMO · deterministic' : 'Live comps'}
          />
          <AvmInput
            label="Median ZAR/sqm"
            value={
              medianPricePerSqm
                ? `R ${medianPricePerSqm.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
                : '—'
            }
            hint={medianPricePerSqm ? 'median(price/area)' : ''}
          />
          <AvmInput
            label="Parcel area"
            value={areaSqm ? `${areaSqm.toLocaleString()} m²` : '—'}
            hint={areaSqm ? `${acres} ac` : ''}
          />
          <AvmInput
            label="Est. value"
            value={
              avmResult.estimatedValue != null
                ? `R ${avmResult.estimatedValue.toLocaleString()}`
                : '—'
            }
            strong
            hint={avmResult.estimatedValue != null ? 'medianPsm × area' : ''}
          />
        </div>

        {/* Comparable mini-table */}
        <div className="mt-3 overflow-x-auto rounded-lg border border-surface-200 dark:border-surface-800">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead className="bg-surface-100 text-[10px] font-bold uppercase tracking-widest text-surface-500 dark:bg-surface-800 dark:text-surface-400">
              <tr>
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2 text-right">Price (ZAR)</th>
                <th className="px-3 py-2 text-right">Area (m²)</th>
                <th className="px-3 py-2 text-right">ZAR/sqm</th>
                <th className="px-3 py-2 text-right">Dist (m)</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Provenance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-200 dark:divide-surface-800">
              {resolvedComparableSales.slice(0, 8).map((s, idx) => (
                <tr key={s.id} className="hover:bg-surface-50 dark:hover:bg-surface-800/50">
                  <td className="px-3 py-2 font-mono text-surface-500">{idx + 1}</td>
                  <td className="px-3 py-2 font-mono text-surface-700 dark:text-surface-200">
                    {s.id}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-surface-900 dark:text-surface-100">
                    R {s.price.toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-surface-700 dark:text-surface-300">
                    {s.areaSqm.toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-primary-700 dark:text-primary-300">
                    {s.areaSqm ? Math.round(s.price / s.areaSqm).toLocaleString() : '—'}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-surface-600 dark:text-surface-400">
                    {s.distanceMeter}
                  </td>
                  <td className="px-3 py-2 font-mono text-surface-600 dark:text-surface-400">
                    {s.date}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={cn(
                        'rounded-full border px-1.5 py-0.5 text-[10px] font-bold',
                        isFixtureDemoSales
                          ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                          : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      )}
                    >
                      {isFixtureDemoSales ? 'DEMO' : 'Source-backed'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {isFixtureDemoSales && (
          <p className="mt-2 flex items-center gap-1.5 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
            <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Demo comparables are deterministic and labelled DEMO. Replace with live deeds sales for
            scored confidence.
          </p>
        )}

        {/* Confidence breakdown */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-surface-700 dark:text-surface-200">
            Confidence:
          </span>
          {confidenceBadge ?? <span className="text-xs text-surface-500">— insufficient data</span>}
          <span className="text-[11px] text-surface-500">
            Method: {avmResult.valuationMethod} · Generated{' '}
            {new Date(avmResult.valuationTimestamp).toLocaleString()}
          </span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <ScoreTile
            label="Data volume"
            value={`${Math.min((resolvedComparableSales.filter((s) => s.price > 0 && s.areaSqm > 0).length / 5) * 40, 40).toFixed(0)}/40`}
            hint={`${resolvedComparableSales.length} valid / 5 needed for max`}
          />
          <ScoreTile label="Recency" value="25/25" hint="constant proxy (dates not yet wired)" />
          <ScoreTile
            label="Proximity"
            value="20/20"
            hint="constant proxy (distance not yet wired)"
          />
          <ScoreTile label="Similarity" value="7.5/15" hint="0.5× weight" />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-surface-500">
          Flat 50 when falling back to municipal roll; ~82.5 max under current constants. Wire real
          dates/distances to replace proxies.
        </p>
      </section>

      {/* Engine 2: CoCT statutory rates */}
      <section
        aria-label="CoCT statutory rates engine"
        className="rounded-xl border border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-surface-700 dark:text-surface-200">
            <Banknote className="h-3.5 w-3.5 text-primary-600 dark:text-primary-400" aria-hidden />
            CoCT Statutory Rates — FY{coctMatrix.band.id.slice(0, 4)} · {coctMatrix.band.tier}
          </h4>
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 text-[11px] font-bold',
              isCommercial
                ? 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            )}
          >
            {isCommercial ? 'Business rate' : 'Residential rate'}
          </span>
        </div>

        {/* Canonical formula — copyable */}
        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-primary-500/20 bg-primary-500/5 px-3 py-2.5 dark:bg-primary-500/10">
          <code className="font-mono text-xs font-semibold leading-relaxed text-primary-800 dark:text-primary-200">
            monthlyPropertyRatesZar = (taxableValuation × rateFactor) / 12
          </code>
          <button
            type="button"
            onClick={handleCopyFormula}
            aria-label="Copy CoCT formula"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-primary-500/20 bg-surface-50 text-primary-700 hover:bg-surface-100 dark:bg-surface-800 dark:text-primary-300"
          >
            {copiedFormula ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden />
            )}
          </button>
        </div>
        <p className="mt-1.5 text-[11px] font-mono leading-relaxed text-surface-500">
          where{' '}
          <span className="font-semibold text-surface-700 dark:text-surface-300">
            taxableValuation = max(0, valuationZar − exemptValueZar)
          </span>{' '}
          and{' '}
          <span className="font-semibold text-surface-700 dark:text-surface-300">
            exemptValueZar = R300,000
          </span>{' '}
          for residential (R0 for commercial), then{' '}
          <span className="font-semibold text-surface-700 dark:text-surface-300">
            band rebate {coctMatrix.band.rebatePercent}%
          </span>{' '}
          applied as <span className="font-mono">monthly × (1 − rebate/100)</span>.
        </p>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <CoctInput
            label="Valuation (ZAR)"
            value={`R ${coctMatrix.valuationZar.toLocaleString()}`}
            hint="input roll / AVM fallback"
          />
          <CoctInput
            label="Exempt (ZAR)"
            value={`R ${coctMatrix.exemptValueZar.toLocaleString()}`}
            hint={isCommercial ? 'R0 — commercial' : 'R300,000 — residential'}
          />
          <CoctInput
            label="Taxable (ZAR)"
            value={`R ${coctMatrix.taxableValueZar.toLocaleString()}`}
            hint="max(0, val − exempt)"
          />
          <CoctInput
            label="Rate factor"
            value={String(
              isCommercial
                ? coctMatrix.band.commercialRateFactor
                : coctMatrix.band.residentialRateFactor
            )}
            hint={zoningUpper}
            mono
          />
          <CoctInput
            label="Band rebate"
            value={`${coctMatrix.band.rebatePercent}%`}
            hint={coctMatrix.band.name}
          />
          <CoctInput
            label="Monthly rates"
            value={`R ${coctMatrix.monthlyPropertyRatesZar.toLocaleString()} / mo`}
            strong
            hint={`(${coctMatrix.taxableValueZar.toLocaleString()} × ${isCommercial ? coctMatrix.band.commercialRateFactor : coctMatrix.band.residentialRateFactor}) / 12 × ${100 - coctMatrix.band.rebatePercent}%`}
          />
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2">
          <TariffTile label="Water base" value={`R ${coctMatrix.monthlyWaterBaseZar}`} />
          <TariffTile
            label="Electricity base"
            value={`R ${coctMatrix.monthlyElectricityBaseZar}`}
          />
          <TariffTile label="Refuse base" value={`R ${coctMatrix.monthlyRefuseBaseZar}`} />
        </div>
        <div className="mt-3 flex items-center justify-between rounded-lg border border-surface-200 bg-surface-100 px-3 py-2.5 dark:border-surface-700 dark:bg-surface-800">
          <span className="text-xs font-bold uppercase tracking-widest text-surface-600 dark:text-surface-300">
            Total monthly utility estimate
          </span>
          <span className="font-mono text-sm font-bold text-surface-900 dark:text-surface-50">
            R {coctMatrix.totalMonthlyUtilityEstimateZar.toLocaleString()} / mo
          </span>
        </div>

        <details className="mt-3 rounded-lg border border-surface-200 bg-surface-50 dark:border-surface-800 dark:bg-surface-900">
          <summary className="cursor-pointer list-none px-3 py-2 text-xs font-semibold text-surface-700 hover:text-surface-900 dark:text-surface-300 dark:hover:text-surface-100">
            Band provenance & fiscal year
          </summary>
          <div className="border-t border-surface-200 px-3 py-2.5 dark:border-surface-800">
            <p className="text-xs leading-relaxed text-surface-600 dark:text-surface-400">
              <span className="font-semibold text-surface-700 dark:text-surface-200">
                {coctMatrix.band.name}
              </span>{' '}
              — {coctMatrix.band.description}
            </p>
            <p className="mt-1 font-mono text-[11px] text-surface-500">
              FY{coctMatrix.band.id.slice(0, 4)} · min R{coctMatrix.band.minValZar.toLocaleString()}{' '}
              · max{' '}
              {coctMatrix.band.maxValZar === Infinity
                ? '∞'
                : `R${coctMatrix.band.maxValZar.toLocaleString()}`}{' '}
              · residential {coctMatrix.band.residentialRateFactor} · commercial{' '}
              {coctMatrix.band.commercialRateFactor}
            </p>
            <p className="mt-1 text-[11px] text-surface-500">
              Source:{' '}
              <span className="font-mono">
                SpatialComputationService.COCT_TEMPORAL_VALUATION_BANDS[
                {coctMatrix.band.id.slice(0, 4)}]
              </span>{' '}
              · FY cycle July 1.
            </p>
          </div>
        </details>
      </section>

      {/* Footnote */}
      <p className="flex gap-1.5 rounded-lg border border-surface-200 bg-surface-50 px-3 py-2 text-[11px] leading-relaxed text-surface-500 dark:border-surface-800 dark:bg-surface-900/50 dark:text-surface-400">
        <Info className="h-3.5 w-3.5 shrink-0 text-surface-400" aria-hidden />
        <span>
          AVM is indicative, not an official valuation. CoCT rates are statutory estimates per the
          band in force; confirm against the GV2025 roll and municipal notice.
        </span>
      </p>
    </div>
  );
};

function Fact({
  label,
  value,
  hint,
  mono,
}: {
  label: string;
  value: string;
  hint?: string;
  mono?: boolean;
}) {
  return (
    <div className="rounded-lg border border-surface-200 bg-surface-50 px-3 py-2.5 dark:border-surface-800 dark:bg-surface-800/50">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p
        className={cn(
          'mt-0.5 truncate text-sm font-bold text-surface-900 dark:text-surface-50',
          mono && 'font-mono'
        )}
      >
        {value}
      </p>
      {hint && <p className="truncate font-mono text-[11px] text-surface-500">{hint}</p>}
    </div>
  );
}

function AvmInput({
  label,
  value,
  hint,
  strong,
}: {
  label: string;
  value: string;
  hint?: string;
  strong?: boolean;
}) {
  return (
    <div className="rounded-lg border border-surface-200 bg-surface-50 px-2.5 py-2 dark:border-surface-800 dark:bg-surface-800/40">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p
        className={cn(
          'mt-0.5 font-mono text-xs text-surface-900 dark:text-surface-100',
          strong && 'text-sm font-bold'
        )}
      >
        {value}
      </p>
      {hint && <p className="truncate text-[11px] text-surface-500">{hint}</p>}
    </div>
  );
}

function CoctInput({
  label,
  value,
  hint,
  strong,
  mono,
}: {
  label: string;
  value: string;
  hint?: string;
  strong?: boolean;
  mono?: boolean;
}) {
  return (
    <div className="rounded-lg border border-surface-200 bg-surface-50 px-2.5 py-2 dark:border-surface-800 dark:bg-surface-800/40">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p
        className={cn(
          'mt-0.5 text-xs text-surface-900 dark:text-surface-100',
          mono ? 'font-mono font-semibold' : 'font-mono',
          strong && 'text-sm font-bold'
        )}
      >
        {value}
      </p>
      {hint && <p className="truncate text-[11px] text-surface-500">{hint}</p>}
    </div>
  );
}

function ScoreTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-surface-200 bg-surface-50 px-2.5 py-2 dark:border-surface-700 dark:bg-surface-800/40">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p className="mt-0.5 font-mono text-xs font-bold text-surface-900 dark:text-surface-100">
        {value}
      </p>
      {hint && <p className="text-[10px] leading-tight text-surface-500">{hint}</p>}
    </div>
  );
}

function TariffTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-surface-200 bg-surface-50 px-3 py-2 text-center dark:border-surface-700 dark:bg-surface-800/40">
      <p className="text-[10px] font-bold uppercase tracking-widest text-surface-500">{label}</p>
      <p className="mt-1 font-mono text-xs font-bold text-surface-900 dark:text-surface-100">
        {value}
      </p>
    </div>
  );
}

export default ValuationExplainPanel;
