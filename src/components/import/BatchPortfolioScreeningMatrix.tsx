/**
 * ============================================================
 * FILE: src/components/import/BatchPortfolioScreeningMatrix.tsx
 * PURPOSE:
 *   Renders the Batch Portfolio Screening Matrix tab inside ImportPage.
 *   Aggregates total portfolio valuation, annual promulgated vs interim
 *   uniform municipal rates delta, MPRA Section 49 objection flags,
 *   five-year potential savings, and fail-closed flood, coastal, and
 *   NASA FIRMS wildfire peril tier distribution across 20-500 parcels.
 *
 * RESPONSIBILITIES:
 *   - Compute and display portfolio KPI rollups via computePortfolioScreeningSummary.
 *   - Invoke ValuationAppealService.scanSuburbAnomalies against caller-supplied
 *     enriched portfolio parcels with configurable threshold percent.
 *   - Display fail-closed peril tier distribution separating verified safe-tier
 *     totals from Unknown / unavailable parcels.
 *   - Provide one-click zero-PII underwriting bordereau exports in CSV, GeoJSON,
 *     and PDF formats via cadastreExportService.
 *   - Display mandatory SAPOA v City of Cape Town judicial notice and
 *     commercial clearance notice when applicable.
 *
 * ARCHITECTURE ROLE:
 *   Modular UI tab component mounted inside src/pages/app/ImportPage.tsx.
 *
 * KEY ELEMENTS:
 *   - BatchPortfolioScreeningMatrixProps
 *   - BatchPortfolioScreeningMatrix component
 *
 * DEPENDENCIES:
 *   - @/services/cadastreExportService
 *   - @/services/valuationAppealService
 *   - @/components/ui (Button, Badge, DataStatusBanner, Table, TableHead, useToast)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: enrichedRows, fileName, optional anomalyResult + scan callbacks
 *   Output: Interactive screening matrix + CSV/GeoJSON/PDF bordereau downloads
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for batch CSV rates shock and peril bordereau.
 *
 * AI AGENT NOTES:
 *   - Use design tokens (surface-50–900, primary-*, state-*, focus-ring) only.
 *   - Never classify Unknown or unavailable peril rows into safe-tier totals.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Flame,
  Loader2,
  Scale,
  ShieldAlert,
  Waves,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { Table, TableHead } from '@/components/ui/Table';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import { formatZar } from '@/utils/formatters';
import {
  computePortfolioScreeningSummary,
  exportPortfolioBordereauCsv,
  exportPortfolioBordereauGeoJson,
  exportPortfolioBordereauPdf,
  type EnrichedImportExportRow,
} from '@/services/cadastreExportService';
import type {
  SuburbAnomalyScanItem,
  SuburbAnomalyScanResult,
} from '@/types/valuationAppeal';

export interface BatchPortfolioScreeningMatrixProps {
  enrichedRows: EnrichedImportExportRow[];
  fileName?: string | null;
  anomalyResult: SuburbAnomalyScanResult | null;
  anomalyLoading: boolean;
  anomalyError: string | null;
  thresholdPercent: number;
  onThresholdPercentChange: (value: number) => void;
  onRunAnomalyScan: () => void;
}

function perilBadgeClass(tier: string): string {
  const norm = tier.toLowerCase();
  if (norm === 'unknown' || norm === 'unavailable') {
    return 'border-surface-400 text-surface-600 bg-surface-100';
  }
  if (norm === 'critical' || norm === 'extreme') {
    return 'border-state-error text-state-error bg-state-error/10';
  }
  if (norm === 'high') {
    return 'border-state-warning text-state-warning bg-state-warning/10';
  }
  if (norm === 'moderate') {
    return 'border-state-info text-state-info bg-state-info/10';
  }
  return 'border-state-success text-state-success bg-state-success/10';
}

export const BatchPortfolioScreeningMatrix: React.FC<BatchPortfolioScreeningMatrixProps> = ({
  enrichedRows,
  fileName,
  anomalyResult,
  anomalyLoading,
  anomalyError,
  thresholdPercent,
  onThresholdPercentChange,
  onRunAnomalyScan,
}) => {
  const { toast } = useToast();
  const [exportingPdf, setExportingPdf] = useState(false);

  const matchedRows = useMemo(
    () => enrichedRows.filter((r) => r.status === 'matched'),
    [enrichedRows],
  );

  const summary = useMemo(
    () => computePortfolioScreeningSummary(enrichedRows, anomalyResult),
    [enrichedRows, anomalyResult],
  );

  const anomalyByErf = useMemo(() => {
    const map = new Map<string, SuburbAnomalyScanItem>();
    if (!anomalyResult?.anomalies) return map;
    for (const item of anomalyResult.anomalies) {
      map.set(`${item.erfNumber.trim().toUpperCase()}|${(item.suburb || '').trim().toUpperCase()}`, item);
      map.set(item.erfNumber.trim().toUpperCase(), item);
    }
    return map;
  }, [anomalyResult]);

  const comparableCount = useMemo(
    () =>
      matchedRows.filter(
        (r) =>
          typeof r.valuationZar === 'number' &&
          r.valuationZar > 0 &&
          typeof r.gv2022ValuationZar === 'number' &&
          r.gv2022ValuationZar > 0,
      ).length,
    [matchedRows],
  );

  const handleExportCsv = () => {
    try {
      const filename = exportPortfolioBordereauCsv(enrichedRows, {
        anomalyResult,
        fileName,
      });
      toast({
        title: 'CSV bordereau exported',
        description: `Downloaded ${filename} with zero owner personal data.`,
      });
    } catch (err: unknown) {
      toast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Unable to export CSV bordereau.',
        variant: 'destructive',
      });
    }
  };

  const handleExportGeoJson = () => {
    try {
      const filename = exportPortfolioBordereauGeoJson(enrichedRows, {
        anomalyResult,
        fileName,
      });
      toast({
        title: 'GeoJSON bordereau exported',
        description: `Downloaded ${filename} (WGS84 / EPSG:4326).`,
      });
    } catch (err: unknown) {
      toast({
        title: 'Export failed',
        description: err instanceof Error ? err.message : 'Unable to export GeoJSON bordereau.',
        variant: 'destructive',
      });
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const filename = await exportPortfolioBordereauPdf(enrichedRows, {
        anomalyResult,
        fileName,
      });
      toast({
        title: 'PDF underwriting bordereau exported',
        description: `Downloaded ${filename} with provenance and judicial notices.`,
      });
    } catch (err: unknown) {
      toast({
        title: 'PDF export failed',
        description: err instanceof Error ? err.message : 'Unable to generate PDF bordereau.',
        variant: 'destructive',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  if (matchedRows.length === 0) {
    return (
      <DataStatusBanner
        variant="info"
        title="No matched parcels available for portfolio screening"
        description="Resolve at least one parcel row to compute dual-model municipal rates shock, objection flags, and multi-peril underwriting tiers."
      />
    );
  }

  const pd = summary.perilDistribution;

  return (
    <div className="space-y-5">
      {/* Header Controls & Bordereau Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="portfolio-screening-matrix-heading" className="text-sm font-semibold text-surface-900">
            Batch Portfolio Screening Matrix ({matchedRows.length} Matched Parcels)
          </h3>
          <p className="text-xs text-surface-500 mt-0.5">
            Dual-model municipal rates shock, MPRA Section 49 objection screening, and fail-closed multi-peril underwriting rollups.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs">
            <label htmlFor="objection-threshold-input" className="text-surface-600 font-medium">
              Objection Threshold (%)
            </label>
            <input
              id="objection-threshold-input"
              type="number"
              min={5}
              max={150}
              value={thresholdPercent}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                if (Number.isFinite(parsed)) {
                  onThresholdPercentChange(Math.max(5, Math.min(150, Math.round(parsed))));
                }
              }}
              className="w-16 rounded border border-border-control bg-surface-50 px-2 py-1 text-xs font-mono text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
            />
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={anomalyLoading || matchedRows.length === 0}
            onClick={onRunAnomalyScan}
            className="text-xs h-8 px-2.5 flex items-center gap-1.5"
          >
            {anomalyLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-500" />
            ) : (
              <Scale className="h-3.5 w-3.5 text-primary-600" />
            )}
            {anomalyLoading ? 'Scanning Objections...' : 'Scan Objection Candidates'}
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleExportCsv}
            className="text-xs h-8 px-2.5 flex items-center gap-1.5"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-primary-600" /> CSV Bordereau
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleExportGeoJson}
            className="text-xs h-8 px-2.5 flex items-center gap-1.5"
          >
            <FileJson className="h-3.5 w-3.5 text-primary-600" /> GeoJSON Bordereau
          </Button>

          <Button
            type="button"
            size="sm"
            disabled={exportingPdf}
            onClick={() => void handleExportPdf()}
            className="bg-primary-500 hover:bg-primary-600 text-xs h-8 px-2.5 flex items-center gap-1.5"
          >
            {exportingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileText className="h-3.5 w-3.5" />
            )}
            PDF Bordereau
          </Button>
        </div>
      </div>

      {anomalyError && (
        <DataStatusBanner
          variant="error"
          title="Objection anomaly scan unavailable"
          description={anomalyError}
        />
      )}

      {/* Portfolio KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-surface-50 p-4 rounded border border-surface-200 space-y-1">
          <div className="text-surface-500 text-xs uppercase font-semibold">Total Portfolio Valuation</div>
          <div className="text-xl font-mono font-semibold text-surface-900">
            {formatZar(summary.totalPortfolioValuationZar)}
          </div>
          <div className="text-xs text-surface-500">
            {summary.valuedCount} valued · {summary.unvaluedCount} unvalued
          </div>
        </div>

        <div className="bg-surface-50 p-4 rounded border border-surface-200 space-y-1">
          <div className="text-surface-500 text-xs uppercase font-semibold">Annual Rates Delta</div>
          <div className="text-xl font-mono font-semibold text-primary-600">
            {summary.annualRatesDeltaZar >= 0 ? '+' : ''}
            {formatZar(summary.annualRatesDeltaZar)}/yr
          </div>
          <div className="text-xs text-surface-500 font-mono">
            Promulgated {formatZar(summary.totalPromulgatedAnnualRatesZar)} vs Interim {formatZar(summary.totalInterimUniformAnnualRatesZar)}
          </div>
        </div>

        <div className="bg-surface-50 p-4 rounded border border-surface-200 space-y-1">
          <div className="text-surface-500 text-xs uppercase font-semibold">Flagged Objections</div>
          <div className="text-xl font-mono font-semibold text-state-warning">
            {summary.flaggedObjectionCount}
          </div>
          <div className="text-xs text-surface-500">
            {anomalyResult
              ? `Median growth ${anomalyResult.medianSuburbGrowthPercent}% across ${comparableCount} paired roll(s)`
              : comparableCount > 0
                ? `${comparableCount} parcel(s) ready for GV2022 vs GV2025 scan`
                : 'Map GV2022 & GV2025 columns to scan objections'}
          </div>
        </div>

        <div className="bg-surface-50 p-4 rounded border border-surface-200 space-y-1">
          <div className="text-surface-500 text-xs uppercase font-semibold">5-Year Potential Savings</div>
          <div className="text-xl font-mono font-semibold text-state-success">
            {formatZar(summary.totalPotentialFiveYearSavingsZar)}
          </div>
          <div className="text-xs text-surface-500">
            MPRA Section 49 benchmarked savings
          </div>
        </div>
      </div>

      {/* Peril Tier Distribution Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="bg-surface-50 p-3.5 rounded border border-surface-200 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-surface-800">
            <span className="flex items-center gap-1.5">
              <Waves className="h-3.5 w-3.5 text-primary-600" /> Flood Hazard Tiers
            </span>
            <Badge variant="outline" className="text-[11px] border-surface-300 text-surface-600">
              {pd.flood.Unknown} Unknown
            </Badge>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
            <span className="px-1.5 py-0.5 rounded bg-state-error/10 text-state-error">Crit: {pd.flood.Critical}</span>
            <span className="px-1.5 py-0.5 rounded bg-state-warning/10 text-state-warning">High: {pd.flood.High}</span>
            <span className="px-1.5 py-0.5 rounded bg-state-info/10 text-state-info">Mod: {pd.flood.Moderate}</span>
            <span className="px-1.5 py-0.5 rounded bg-state-success/10 text-state-success">Low: {pd.flood.Low}</span>
          </div>
        </div>

        <div className="bg-surface-50 p-3.5 rounded border border-surface-200 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-surface-800">
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 text-primary-600" /> Coastal Setback Tiers
            </span>
            <Badge variant="outline" className="text-[11px] border-surface-300 text-surface-600">
              {pd.coastal.Unknown} Unknown
            </Badge>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
            <span className="px-1.5 py-0.5 rounded bg-state-error/10 text-state-error">Crit: {pd.coastal.Critical}</span>
            <span className="px-1.5 py-0.5 rounded bg-state-warning/10 text-state-warning">High: {pd.coastal.High}</span>
            <span className="px-1.5 py-0.5 rounded bg-state-info/10 text-state-info">Mod: {pd.coastal.Moderate}</span>
            <span className="px-1.5 py-0.5 rounded bg-state-success/10 text-state-success">Low: {pd.coastal.Low}</span>
          </div>
        </div>

        <div className="bg-surface-50 p-3.5 rounded border border-surface-200 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-surface-800">
            <span className="flex items-center gap-1.5">
              <Flame className="h-3.5 w-3.5 text-state-warning" /> Wildfire (NASA FIRMS)
            </span>
            <Badge variant="outline" className="text-[11px] border-surface-300 text-surface-600">
              {pd.wildfire.unavailable} Unavailable
            </Badge>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
            <span className="px-1.5 py-0.5 rounded bg-state-error/10 text-state-error">Ext: {pd.wildfire.EXTREME}</span>
            <span className="px-1.5 py-0.5 rounded bg-state-warning/10 text-state-warning">High: {pd.wildfire.HIGH}</span>
            <span className="px-1.5 py-0.5 rounded bg-state-info/10 text-state-info">Mod: {pd.wildfire.MODERATE}</span>
            <span className="px-1.5 py-0.5 rounded bg-state-success/10 text-state-success">Low: {pd.wildfire.LOW}</span>
          </div>
        </div>
      </div>

      {/* Fail-Closed Verification & Statutory Notice */}
      <div className="rounded border border-surface-200 bg-surface-100/70 p-3 text-xs text-surface-700 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-surface-900 flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-state-warning shrink-0" />
            Verified Safe-Tier Parcels: {pd.safeTierVerifiedCount} of {summary.matchedCount}
            <span className="font-normal text-surface-600">
              ({pd.partialPerilsCount + pd.unverifiedPerilsCount} unverified/partial parcel(s) excluded from safe-tier totals)
            </span>
          </span>
          <span className="text-[11px] text-surface-500 flex items-center gap-1">
            <Download className="h-3 w-3" /> All bordereau exports scrub owner personal data
          </span>
        </div>
        <p className="text-[11px] text-surface-600 leading-relaxed">{summary.judicialNotice}</p>
        {summary.commercialClearanceNotice && (
          <p className="text-[11px] text-surface-500">{summary.commercialClearanceNotice}</p>
        )}
      </div>

      {/* Per-Parcel Screening Matrix Table */}
      <div className="overflow-x-auto max-h-96 border border-surface-200 rounded bg-surface-50">
        <Table
          disableWrapper
          aria-labelledby="portfolio-screening-matrix-heading"
          className="w-full text-left text-xs"
        >
          <thead className="sticky top-0 bg-surface-100 border-b border-surface-300">
            <tr>
              <TableHead className="h-auto px-2.5 py-2 font-medium text-surface-600">Erf / Suburb</TableHead>
              <TableHead className="h-auto px-2.5 py-2 font-medium text-surface-600">Valuation (ZAR)</TableHead>
              <TableHead className="h-auto px-2.5 py-2 font-medium text-surface-600">Promulgated / yr</TableHead>
              <TableHead className="h-auto px-2.5 py-2 font-medium text-surface-600">Interim / yr</TableHead>
              <TableHead className="h-auto px-2.5 py-2 font-medium text-surface-600">Rates Delta</TableHead>
              <TableHead className="h-auto px-2.5 py-2 font-medium text-surface-600">Objection / 5-Yr</TableHead>
              <TableHead className="h-auto px-2.5 py-2 font-medium text-surface-600">Flood</TableHead>
              <TableHead className="h-auto px-2.5 py-2 font-medium text-surface-600">Coastal</TableHead>
              <TableHead className="h-auto px-2.5 py-2 font-medium text-surface-600">Wildfire</TableHead>
            </tr>
          </thead>
          <tbody>
            {matchedRows.map((item) => {
              const erfKey = (item.erfNumber || '').trim().toUpperCase();
              const subKey = `${erfKey}|${(item.suburb || '').trim().toUpperCase()}`;
              const anomaly = anomalyByErf.get(subKey) ?? anomalyByErf.get(erfKey) ?? null;
              const isValued = typeof item.valuationZar === 'number' && item.valuationZar > 0;
              const peril = item.perilExposure;

              return (
                <tr key={item.row} className="border-b border-surface-100 hover:bg-surface-100/50">
                  <td className="px-2.5 py-2">
                    <div className="font-mono font-medium text-surface-900">{item.erfNumber ?? `Row #${item.row}`}</div>
                    <div className="text-[11px] text-surface-500 truncate max-w-44">
                      {item.suburb || item.address || '—'} {item.zoningCode ? `· ${item.zoningCode}` : ''}
                    </div>
                  </td>
                  <td className="px-2.5 py-2 font-mono">
                    {isValued ? (
                      <div>
                        <span className="text-surface-900">{formatZar(item.valuationZar as number)}</span>
                        {item.ratesShock?.rollValuationChangePercent != null && (
                          <div className="text-[11px] text-surface-500">
                            {item.ratesShock.rollValuationChangePercent >= 0 ? '+' : ''}
                            {item.ratesShock.rollValuationChangePercent}% vs GV2022
                          </div>
                        )}
                      </div>
                    ) : (
                      <Badge variant="outline" className="text-[10px] border-state-warning text-state-warning">
                        UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED
                      </Badge>
                    )}
                  </td>
                  <td className="px-2.5 py-2 font-mono text-surface-800">
                    {item.ratesShock?.promulgatedAnnualRatesZar != null
                      ? formatZar(item.ratesShock.promulgatedAnnualRatesZar)
                      : '—'}
                  </td>
                  <td className="px-2.5 py-2 font-mono text-surface-700">
                    {item.ratesShock?.interimUniformAnnualRatesZar != null
                      ? formatZar(item.ratesShock.interimUniformAnnualRatesZar)
                      : '—'}
                  </td>
                  <td className="px-2.5 py-2 font-mono text-primary-600">
                    {item.ratesShock?.annualRatesDeltaZar != null
                      ? `${item.ratesShock.annualRatesDeltaZar >= 0 ? '+' : ''}${formatZar(item.ratesShock.annualRatesDeltaZar)}`
                      : '—'}
                  </td>
                  <td className="px-2.5 py-2">
                    {anomaly ? (
                      <div className="space-y-0.5">
                        <Badge
                          variant="outline"
                          className={cn(
                            'text-[10px]',
                            anomaly.anomalySeverity === 'CRITICAL'
                              ? 'border-state-error text-state-error'
                              : 'border-state-warning text-state-warning',
                          )}
                        >
                          {anomaly.anomalySeverity} · {anomaly.appealViability ?? 'REVIEW'}
                        </Badge>
                        <div className="text-[11px] font-mono text-state-success">
                          Save {formatZar(anomaly.potentialFiveYearSavingsZar)}
                        </div>
                      </div>
                    ) : (
                      <span className="text-surface-500">—</span>
                    )}
                  </td>
                  <td className="px-2.5 py-2" title={peril?.floodReason ?? 'Flood hazard status unavailable'}>
                    <Badge variant="outline" className={cn('text-[10px]', perilBadgeClass(peril?.floodTier ?? 'Unknown'))}>
                      {peril?.floodTier ?? 'Unknown'}
                    </Badge>
                  </td>
                  <td className="px-2.5 py-2" title={peril?.coastalReason ?? 'Coastal setback distance unavailable'}>
                    <Badge variant="outline" className={cn('text-[10px]', perilBadgeClass(peril?.coastalTier ?? 'Unknown'))}>
                      {peril?.coastalTier ?? 'Unknown'}
                    </Badge>
                  </td>
                  <td className="px-2.5 py-2" title={peril?.wildfireReason ?? 'NASA FIRMS wildfire telemetry unavailable'}>
                    <Badge variant="outline" className={cn('text-[10px]', perilBadgeClass(peril?.wildfireTier ?? 'unavailable'))}>
                      {peril?.wildfireTier ?? 'unavailable'}
                    </Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
    </div>
  );
};
