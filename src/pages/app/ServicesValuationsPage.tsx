/** ============================================================
 * FILE: src/pages/app/ServicesValuationsPage.tsx
 * PURPOSE:
 *   Route-level page for /app/services/valuations. Renders two
 * source-driven panels:
 * 1. GV2025 valuation roll bands — the distribution of Cape Town
 * suburbs across GV2025 median-valuation bands, from the CoCT
 *      Valuations_Suburbs_for_2022_and_2025 layer via cctOpenDataClient.
 * 2. Building-plan approvals trend — approval counts per calendar
 * year since 2014, from the CoCT Building_Plan_Approvals_2014_to_2025
 * layer via cctOpenDataClient (one count-only query per year).
 *
 *   Both panels are gated behind fail-closed layerDataRights: when a
 * layer's rights are not 'approved' the panel renders an unavailable
 * state and no figures are shown.
 *
 *   No values are fabricated: null valuations render as "—", empty
 * sources render empty states, and upstream failures render error
 * states with retry.
 *
 * RESPONSIBILITIES:
 * - Gate each panel on layerDataRights('valuations_suburbs') /
 * layerDataRights('building_plan_approvals') (fail closed)
 * - Fetch suburb GV2025 / GV2022 valuation attributes via
 * queryCctValuationSuburbs (cctOpenDataClient)
 * - Fetch per-year approval counts since 2014 via
 * queryCctBuildingPlanApprovalTrend (cctOpenDataClient)
 * - Compute valuation bands and the median of suburb medians from
 * source records only
 * - Render Recharts bar charts inside AccessibleChartContainer with
 * sibling sr-only data tables (WCAG 2.2 SC 1.1.1)
 * - Handle loading, empty, error and retry states per panel
 * - Render per-panel data-source + rights provenance
 *
 * ARCHITECTURE ROLE:
 *   Authenticated route-level page under /app/services/valuations,
 * registered in src/config/appRouteTable.ts, src/config/routeManifest.ts
 * and src/App.tsx. Follows existing page patterns (SuburbProfilePage,
 *   SuburbRankingsPage).
 *
 * KEY ELEMENTS:
 * - ServicesValuationsPage component (named + default export)
 * - Valuation band definitions + distribution computation
 * - Per-panel rights gates, fetchers, loading/empty/error/retry states
 *
 * DEPENDENCIES:
 * - react, react-router, recharts
 * - @/registry/mapLayerRegistry (layerDataRights)
 * - @/source_connectors/cctOpenDataClient (queryCctValuationSuburbs,
 * queryCctBuildingPlanApprovalTrend)
 * - @/components/ui, @/components/ui/AccessibleChartContainer
 * - @/utils/formatters (formatZar, formatNumberZa)
 * - @/hooks/useRouteMeta, @/lib/utils (cn)
 * - lucide-react
 *
 * DATA FLOW:
 *   Input: URL route /app/services/valuations
 *   Output: valuation bands chart + building-plan approvals trend chart,
 * each with KPI strip, rights badge, source attribution
 *
 * CHANGE NOTES:
 * - 2026-12-30: Migrated both panels to typed CctDatasetResult states
 *   (LIVE, PARTIAL, UNAVAILABLE) with plain-language outage feedback and
 *   44px Retry buttons for complete and partial upstream failures.
 * - Initial creation: suburb-level valuation services page
 *
 * AI AGENT NOTES:
 * - Authenticated route: registered behind RequireAuth ('auth' guard)
 * in src/App.tsx via appRouteTable; guard 'auth'.
 * - Design tokens from src/index.css only: surface-*, primary-*,
 * state-*, focus-ring. No raw hex, white/black/slate/zinc surfaces.
 * - Min 44px touch targets (min-h-[44px]) on buttons.
 * - Search-equivalent inputs are debounced >= 300ms; this page has no
 * search input, so no debounce is needed.
 * - Never fabricate valuations, counts or dates: nulls render "—".
 * ============================================================ */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { layerDataRights } from '@/registry/mapLayerRegistry';
import {
  queryCctBuildingPlanApprovalTrend,
  queryCctValuationSuburbs,
  type CctBuildingPlanYearCount,
  type CctDatasetResult,
  type CctValuationSuburbRecord,
} from '@/source_connectors/cctOpenDataClient';
import { formatNumberZa, formatZar } from '@/utils/formatters';
import { downloadCsv } from '@/utils/csvExport';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  EmptyState,
  Separator,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';
import {
  BarChart,
  Bar,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  ChevronRight,
  Download,
  Info,
  PiggyBank,
  Table as TableIcon,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';

const PAGE_TITLE = 'Valuation Services — CapeWise GIS';
const CHART_WRAPPER = 'h-[340px] min-h-[340px] w-full';

interface ValuationBandDef {
 label: string;
 min: number | null;
 max: number | null;
}

const VALUATION_BANDS: readonly ValuationBandDef[] = [
  { label: 'Under R500 000', min: null, max: 500_000 },
  { label: 'R500 000 – R1 000 000', min: 500_000, max: 1_000_000 },
  { label: 'R1 000 000 – R2 000 000', min: 1_000_000, max: 2_000_000 },
  { label: 'R2 000 000 – R4 000 000', min: 2_000_000, max: 4_000_000 },
  { label: 'R4 000 000 – R8 000 000', min: 4_000_000, max: 8_000_000 },
  { label: 'Over R8 000 000', min: 8_000_000, max: null },
];

function bandFor(value: number): ValuationBandDef {
 for (const band of VALUATION_BANDS) {
 const atLeastMin = band.min == null || value >= band.min;
 const belowMax = band.max == null || value < band.max;
 if (atLeastMin && belowMax) return band;
  }
 return VALUATION_BANDS[VALUATION_BANDS.length - 1];
}

function medianOf(values: readonly number[]): number | null {
 if (values.length === 0) return null;
 const sorted = values.slice().sort((a, b) => a - b);
 const mid = Math.floor(sorted.length / 2);
 return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function rightsLabel(rights: 'approved' | 'restricted' | 'unverified'): string {
 switch (rights) {
 case 'approved':
 return 'Approved for use';
 case 'restricted':
 return 'Restricted — publisher permission required';
 default:
 return 'Unverified — treated as restricted';
  }
}

function RightsClosedPanel({
 layerId,
 label,
}: {
 layerId: string;
 label: string;
}): React.ReactElement {
 const rights = layerDataRights(layerId);
 return (
    <Card className="border border-border-default bg-canvas">
      <CardContent className="p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
          <div className="flex-1">
            <CardTitle className="text-sm font-medium text-fg-primary">
              Data not authorised for display
            </CardTitle>
            <CardDescription className="text-sm text-fg-secondary mt-1">
              {label} is gated behind layer data rights ({rightsLabel(rights)}) and cannot be rendered
 in this view until rights are upgraded to approved. No figures are shown.
            </CardDescription>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

interface BandRow {
 label: string;
 count: number;
}

export function ValuationBandsPanel({
  result,
  isLoading,
  onRetry,
}: {
  result: CctDatasetResult<CctValuationSuburbRecord[]> | null;
  isLoading: boolean;
  onRetry: () => void;
}): React.ReactElement {
  const rights = layerDataRights('valuations_suburbs');
  const records = result?.data ?? null;
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const memo = useMemo(() => {
    const counts = new Map<string, number>();
    for (const band of VALUATION_BANDS) counts.set(band.label, 0);
    let notValued = 0;
    const valued: number[] = [];
    for (const record of records ?? []) {
      if (record.gv2025Val == null || !Number.isFinite(record.gv2025Val)) {
        notValued += 1;
        continue;
      }
      valued.push(record.gv2025Val);
      const band = bandFor(record.gv2025Val);
      counts.set(band.label, (counts.get(band.label) ?? 0) + 1);
    }
    return { counts, notValued, valued, median: medianOf(valued) };
  }, [records]);

  const bandRows: BandRow[] = VALUATION_BANDS.map((band) => ({
    label: band.label,
    count: memo.counts.get(band.label) ?? 0,
  }));

  const total = records?.length ?? 0;
  const notFound = !isLoading && result?.state === 'LIVE' && total === 0;

  if (rights !== 'approved') {
    return <RightsClosedPanel layerId="valuations_suburbs" label="GV2025 valuation-roll suburbs" />;
  }

  if (isLoading && result === null) {
    return (
      <Card className="border border-border-default bg-canvas">
        <CardContent className="p-6 text-center">
          <Skeleton className="h-8 w-32 mx-auto mb-3 bg-muted" />
          <p className="text-sm text-fg-secondary">Loading valuation roll…</p>
        </CardContent>
      </Card>
    );
  }

  if (result?.state === 'UNAVAILABLE') {
    return (
      <Card className="border border-border-default bg-canvas">
        <CardContent className="p-6 text-center">
          <AlertTriangle className="mx-auto h-5 w-5 text-state-error mb-2" aria-hidden="true" />
          <h3 className="text-sm font-medium text-state-error">
            Municipal valuation data is temporarily unavailable
          </h3>
          <p className="text-sm text-fg-secondary mt-1">
            {result.note ??
              'Municipal valuation-roll data could not be loaded right now. Please try again.'}
          </p>
          <Button
            variant="outline"
            className="mt-4 min-h-[44px]"
            onClick={onRetry}
            disabled={isLoading}
          >
            {isLoading ? 'Retrying…' : 'Retry'}
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (notFound) {
    return (
      <Card className="border border-border-default bg-canvas">
        <CardContent className="p-6 text-center">
          <EmptyState
            title="No valued suburbs on roll"
            description="The valuation-roll layer returned no suburb records with a GV2025 median valuation."
          />
        </CardContent>
      </Card>
    );
  }

  const handleExportCsv = () => {
    downloadCsv(
      'capewise-gv2025-valuation-bands.csv',
      ['Valuation band (ZAR)', 'Suburbs on roll'],
      bandRows.map((row) => [row.label, row.count]),
    );
  };

  return (
    <Card className="border border-border-default bg-canvas overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border-default bg-muted">
        <span className="text-xs font-medium text-fg-secondary">
          {formatNumberZa(total)} suburbs across {VALUATION_BANDS.length} bands
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Valuation bands view mode"
            className="inline-flex rounded-lg border border-border-default bg-canvas p-0.5"
          >
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'chart' ? 'default' : 'ghost'}
              aria-pressed={viewMode === 'chart'}
              className="min-h-[44px] px-3 text-xs"
              onClick={() => setViewMode('chart')}
            >
              <BarChart3 className="h-4 w-4 mr-1.5" aria-hidden="true" />
              Chart
            </Button>
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'table' ? 'default' : 'ghost'}
              aria-pressed={viewMode === 'table'}
              className="min-h-[44px] px-3 text-xs"
              onClick={() => setViewMode('table')}
            >
              <TableIcon className="h-4 w-4 mr-1.5" aria-hidden="true" />
              Table
            </Button>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-[44px] px-3 text-xs"
            onClick={handleExportCsv}
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Export CSV
          </Button>
        </div>
      </div>
      {viewMode === 'chart' ? (
        <div className="overflow-x-auto">
          <AccessibleChartContainer
            label="GV2025 valuation roll: number of Cape Town suburbs per median-valuation band"
            summary={
              total > 0
                ? `${total} suburbs on the roll; median of suburb medians ${formatZar(memo.median)}; ${memo.notValued} suburb(s) not yet valued on the roll.`
                : 'No suburb valuation records on the roll.'
            }
            tableData={{
              caption: 'Suburbs per GV2025 median-valuation band',
              headers: ['Valuation band (ZAR)', 'Suburbs on roll'],
              rows: bandRows.map((row) => [row.label, row.count]),
            }}
            className={CHART_WRAPPER}
          >
            <ResponsiveContainer width="100%" height="100%" minHeight={1} minWidth={1} initialDimension={{ width: 440, height: 300 }}>
              <BarChart data={bandRows} margin={{ top: 8, right: 22, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: 'var(--color-surface-500)' }}
                />
                <YAxis domain={[0, 'dataMax']} hide tick={{ fill: 'var(--color-surface-500)' }} />
                <Tooltip
                  labelFormatter={(label: number | string) => String(label)}
                  formatter={(value: number) => `${formatNumberZa(value)} suburbs`}
                  contentStyle={{
                    backgroundColor: 'var(--color-surface-900)',
                    border: '1px solid var(--border-default)',
                    borderRadius: '6px',
                    color: 'var(--color-fg-primary)',
                    fontSize: '12px',
                  }}
                  itemStyle={{ color: 'var(--color-primary-500)' }}
                  labelStyle={{ color: 'var(--color-surface-500)', marginBottom: '4px' }}
                />
                <Bar
                  dataKey="count"
                  fill="var(--color-primary-500)"
                  radius={[4, 4, 0, 0]}
                  label={{
                    position: 'top' as const,
                    fill: 'var(--color-surface-500)',
                    formatter: (value: number) => formatNumberZa(value),
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </AccessibleChartContainer>
        </div>
      ) : (
        <div className="p-4 overflow-x-auto">
          <Table>
            <TableCaption className="sr-only">
              Suburbs per GV2025 median-valuation band
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Valuation band (ZAR)</TableHead>
                <TableHead className="text-right">Suburbs on roll</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {bandRows.map((row) => (
                <TableRow key={row.label}>
                  <TableCell className="text-sm font-medium text-fg-primary">{row.label}</TableCell>
                  <TableCell className="text-sm font-mono tabular-nums text-right">
                    {formatNumberZa(row.count)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <CardFooter className="border-t border-border-default bg-canvas p-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div>
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Suburbs on roll</div>
            <div className="mt-1 text-sm font-mono font-bold text-fg-primary tabular-nums">
              {formatNumberZa(total)}
            </div>
          </div>
          <div>
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Median of suburb medians</div>
            <div className="mt-1 text-sm font-mono font-bold text-fg-primary tabular-nums">
              {formatZar(memo.median)}
            </div>
          </div>
          <div>
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Not yet valued on roll</div>
            <div className="mt-1 text-sm font-mono font-bold text-fg-primary tabular-nums">
              {formatNumberZa(memo.notValued)}
            </div>
          </div>
          <div>
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Valuation bands</div>
            <div className="mt-1 text-sm font-mono font-bold text-fg-primary tabular-nums">
              {VALUATION_BANDS.length}
            </div>
          </div>
        </div>
      </CardFooter>
    </Card>
  );
}

interface TrendRow {
 year: number;
 count: number | null;
 available: boolean;
}

export function BuildingPlanApprovalsTrendPanel({
  result,
  isLoading,
  onRetry,
}: {
  result: CctDatasetResult<CctBuildingPlanYearCount[]> | null;
  isLoading: boolean;
  onRetry: () => void;
}): React.ReactElement {
  const rights = layerDataRights('building_plan_approvals');
  const trend = result?.data ?? null;
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const available = (trend ?? []).filter((t) => t.available);
  const unavailableYears = (trend ?? [])
    .filter((t) => !t.available)
    .map((t) => t.year);
  const total = available.reduce((sum, t) => sum + (t.approvalCount ?? 0), 0);
  const peak = available.reduce(
    (best, t) => (t.approvalCount ?? 0) > (best?.approvalCount ?? -1) ? t : best,
    null as CctBuildingPlanYearCount | null,
  );
  const firstYear = available[0]?.year ?? null;
  const lastYear = available[available.length - 1]?.year ?? null;

  const rows: TrendRow[] = useMemo(
    () =>
      (trend ?? []).map((t) => ({ year: t.year, count: t.approvalCount, available: t.available })),
    [trend],
  );

  const barRows = available.map((t) => ({ year: String(t.year), count: t.approvalCount ?? 0 }));
  const isPartial = result?.state === 'PARTIAL' || unavailableYears.length > 0;

  if (rights !== 'approved') {
    return <RightsClosedPanel layerId="building_plan_approvals" label="Building-plan approvals register" />;
  }

  if (isLoading && result === null) {
    return (
      <Card className="border border-border-default bg-canvas">
        <CardContent className="p-6 text-center">
          <Skeleton className="h-8 w-32 mx-auto mb-3 bg-muted" />
          <p className="text-sm text-fg-secondary">Loading approvals trend…</p>
        </CardContent>
      </Card>
    );
  }

  if (result?.state === 'UNAVAILABLE') {
    return (
      <Card className="border border-border-default bg-canvas">
        <CardContent className="p-6 text-center">
          <AlertTriangle className="mx-auto h-5 w-5 text-state-error mb-2" aria-hidden="true" />
          <h3 className="text-sm font-medium text-state-error">
            Building-plan approval data is temporarily unavailable
          </h3>
          <p className="text-sm text-fg-secondary mt-1">
            {result.note ??
              'Municipal building-plan approval data could not be loaded right now. Please try again.'}
          </p>
          <Button
            variant="outline"
            className="mt-4 min-h-[44px]"
            onClick={onRetry}
            disabled={isLoading}
          >
            {isLoading ? 'Retrying…' : 'Retry'}
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!isLoading && result?.state === 'LIVE' && trend !== null && trend.length === 0) {
    return (
      <Card className="border border-border-default bg-canvas">
        <CardContent className="p-6 text-center">
          <EmptyState
            title="No approval years on record"
            description="The building-plan register returned no yearly counts since 2014."
          />
        </CardContent>
      </Card>
    );
  }

  const handleExportCsv = () => {
    downloadCsv(
      'capewise-building-plan-approvals.csv',
      ['Year', 'Building-plan approvals', 'Status'],
      rows.map((row) => [
        row.year,
        row.available ? row.count : null,
        row.available ? 'Available' : 'Unavailable',
      ]),
    );
  };

  return (
    <Card className="border border-border-default bg-canvas overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border-default bg-muted">
        <span className="text-xs font-medium text-fg-secondary">
          {formatNumberZa(total)} approvals recorded across {available.length} year(s)
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Building-plan approvals view mode"
            className="inline-flex rounded-lg border border-border-default bg-canvas p-0.5"
          >
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'chart' ? 'default' : 'ghost'}
              aria-pressed={viewMode === 'chart'}
              className="min-h-[44px] px-3 text-xs"
              onClick={() => setViewMode('chart')}
            >
              <BarChart3 className="h-4 w-4 mr-1.5" aria-hidden="true" />
              Chart
            </Button>
            <Button
              type="button"
              size="sm"
              variant={viewMode === 'table' ? 'default' : 'ghost'}
              aria-pressed={viewMode === 'table'}
              className="min-h-[44px] px-3 text-xs"
              onClick={() => setViewMode('table')}
            >
              <TableIcon className="h-4 w-4 mr-1.5" aria-hidden="true" />
              Table
            </Button>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-[44px] px-3 text-xs"
            disabled={rows.length === 0}
            onClick={handleExportCsv}
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Export CSV
          </Button>
        </div>
      </div>
      {viewMode === 'chart' ? (
        <div className="overflow-x-auto">
          <AccessibleChartContainer
            label="Building-plan approvals per calendar year since 2014"
            summary={
              total > 0
                ? `${total} building-plan approvals on record from ${firstYear} to ${lastYear}${
                    peak ? `; peak year ${peak.year} (${formatNumberZa(peak.approvalCount)} approvals)` : ''
                  }.${unavailableYears.length > 0 ? ` Years unavailable: ${unavailableYears.join(', ')}.` : ''}`
                : 'No approvals on record.'
            }
            tableData={{
              caption: 'Building-plan approvals per calendar year since 2014',
              headers: ['Year', 'Building-plan approvals'],
              rows: rows.map((row) => [row.year, row.available ? formatNumberZa(row.count) : '—']),
            }}
            className={CHART_WRAPPER}
          >
            <ResponsiveContainer width="100%" height="100%" minHeight={1} minWidth={1} initialDimension={{ width: 440, height: 300 }}>
              <BarChart data={barRows} margin={{ top: 8, right: 22, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="year"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: 'var(--color-surface-500)' }}
                />
                <YAxis domain={[0, 'dataMax']} hide tick={{ fill: 'var(--color-surface-500)' }} />
                <Tooltip
                  labelFormatter={(label: number | string) => String(label)}
                  formatter={(value: number) => `${formatNumberZa(value)} approvals`}
                  contentStyle={{
                    backgroundColor: 'var(--color-surface-900)',
                    border: '1px solid var(--border-default)',
                    borderRadius: '6px',
                    color: 'var(--color-fg-primary)',
                    fontSize: '12px',
                  }}
                  itemStyle={{ color: 'var(--color-primary-500)' }}
                  labelStyle={{ color: 'var(--color-surface-500)', marginBottom: '4px' }}
                />
                <Bar
                  dataKey="count"
                  fill="var(--color-primary-500)"
                  radius={[4, 4, 0, 0]}
                  label={{
                    position: 'top' as const,
                    fill: 'var(--color-surface-500)',
                    formatter: (value: number) => formatNumberZa(value),
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </AccessibleChartContainer>
        </div>
      ) : (
        <div className="p-4 overflow-x-auto">
          <Table>
            <TableCaption className="sr-only">
              Building-plan approvals per calendar year since 2014
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Year</TableHead>
                <TableHead className="text-right">Building-plan approvals</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.year}>
                  <TableCell className="text-sm font-mono text-fg-primary">{row.year}</TableCell>
                  <TableCell className="text-sm font-mono tabular-nums text-right">
                    {row.available ? formatNumberZa(row.count) : '—'}
                  </TableCell>
                  <TableCell className="text-sm text-fg-secondary">
                    {row.available ? 'Published' : 'Unavailable'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {(isPartial || (result?.state === 'LIVE' && total === 0)) && (
        <CardFooter className="border-t border-border-default bg-canvas p-4">
          {isPartial ? (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 w-full text-sm text-fg-secondary">
              <div className="flex items-start gap-3">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-state-error" aria-hidden="true" />
                <p className="leading-relaxed">
                  {unavailableYears.length > 0
                    ? `Could not load ${unavailableYears.length} year(s) (${unavailableYears.join(', ')}). Available years are shown above without interpolation.`
                    : (result?.note ?? 'Some yearly approval counts could not be loaded.')}
                </p>
              </div>
              <Button
                variant="outline"
                className="min-h-[44px] shrink-0"
                onClick={onRetry}
                disabled={isLoading}
              >
                {isLoading ? 'Retrying…' : 'Retry'}
              </Button>
            </div>
          ) : (
            <div className="flex items-start gap-3 text-sm text-fg-secondary">
              <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <p className="leading-relaxed">
                No building-plan approvals are recorded by the source since 2014.
              </p>
            </div>
          )}
        </CardFooter>
      )}
    </Card>
  );
}

function SourceStrip(): React.ReactElement {
 return (
    <Card className="border border-border-default bg-canvas">
      <CardHeader className="p-4">
        <CardTitle className="text-sm font-medium text-fg-primary">Data sources &amp; rights</CardTitle>
        <CardDescription className="text-xs text-fg-secondary">
          Every figure on this page comes straight from the named City of Cape Town Open Data Portal
 layer. Nothing is estimated, interpolated or invented.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-4 pt-2">
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <Building2 className="w-4 h-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <div>
                <p className="font-medium text-fg-primary text-sm">GV2025 valuation roll — suburb level</p>
                <p className="text-xs text-fg-secondary">
                  City of Cape Town Open Data Portal — General Valuation 2022 and 2025 suburb-level
                  roll. Data rights:{' '}
                  <strong>{rightsLabel(layerDataRights('valuations_suburbs'))}</strong>.
                </p>
              </div>
            </div>
            <Badge
              variant={layerDataRights('valuations_suburbs') === 'approved' ? 'default' : 'secondary'}
              className="text-[10px] uppercase tracking-tighter min-h-[44px] px-3"
            >
              {rightsLabel(layerDataRights('valuations_suburbs'))}
            </Badge>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <Building2 className="w-4 h-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              <div>
                <p className="font-medium text-fg-primary text-sm">Building-plan approvals register</p>
                <p className="text-xs text-fg-secondary">
                  City of Cape Town Open Data Portal — Building Plan Approvals register (annual
                  totals since 2014). Data rights:{' '}
                  <strong>{rightsLabel(layerDataRights('building_plan_approvals'))}</strong>.
                </p>
              </div>
            </div>
            <Badge
              variant={layerDataRights('building_plan_approvals') === 'approved' ? 'default' : 'secondary'}
              className="text-[10px] uppercase tracking-tighter min-h-[44px] px-3"
            >
              {rightsLabel(layerDataRights('building_plan_approvals'))}
            </Badge>
          </div>
          <p className="text-xs text-fg-secondary">
            Unavailable years or suburbs are excluded rather than estimated. Use the Chart and Table
            controls or Export CSV on each panel to inspect or download the underlying figures.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

export function ServicesValuationsPage(): React.ReactElement {
 const navigate = useNavigate();
 useRouteMeta({ title: PAGE_TITLE });

  const [valuationResult, setValuationResult] =
    useState<CctDatasetResult<CctValuationSuburbRecord[]> | null>(null);
  const [isLoadingValuations, setIsLoadingValuations] = useState(true);

  const [trendResult, setTrendResult] =
    useState<CctDatasetResult<CctBuildingPlanYearCount[]> | null>(null);
  const [isLoadingTrend, setIsLoadingTrend] = useState(true);

  const fetchValuations = useCallback(async () => {
    setIsLoadingValuations(true);
    try {
      const next = await queryCctValuationSuburbs();
      setValuationResult(next);
    } catch (err: unknown) {
      setValuationResult({
        data: null,
        state: 'UNAVAILABLE',
        retrievedAt: new Date().toISOString(),
        sourceAttribution:
          'City of Cape Town Open Data Portal — Valuations Suburbs (GV2022 & GV2025)',
        note: 'Municipal valuation-roll data could not be loaded right now. Please try again.',
        error: err instanceof Error ? err.message : 'Failed to load valuation-roll data',
      });
    } finally {
      setIsLoadingValuations(false);
    }
  }, []);

  const fetchTrend = useCallback(async () => {
    setIsLoadingTrend(true);
    try {
      const next = await queryCctBuildingPlanApprovalTrend(2014);
      setTrendResult(next);
    } catch (err: unknown) {
      setTrendResult({
        data: null,
        state: 'UNAVAILABLE',
        retrievedAt: new Date().toISOString(),
        sourceAttribution:
          'City of Cape Town Open Data Portal — Building Plan Approvals (2014–2025)',
        note: 'Municipal building-plan approval data could not be loaded right now. Please try again.',
        error: err instanceof Error ? err.message : 'Failed to load building-plan approvals',
      });
    } finally {
      setIsLoadingTrend(false);
    }
  }, []);

 useEffect(() => {
 void fetchValuations();
 void fetchTrend();
  }, [fetchValuations, fetchTrend]);

 return (
    <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-canvas">
      <header className="bg-canvas border-b border-border-default shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center text-sm text-fg-secondary mb-1">
                <span>App</span>
                <span className="w-4 h-4 mx-1">/</span>
                <span>Valuation Services</span>
              </div>
              <h1 className="text-2xl font-bold text-fg-primary tracking-tight flex items-center gap-2">
                <PiggyBank className="w-6 h-6 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                Valuation Services
              </h1>
              <p className="text-sm text-fg-secondary mt-1">
                GV2025 valuation-roll bands across Cape Town suburbs and building-plan approval trends
 since 2014, straight from the CoCT Open Data Portal.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
 onClick={() => navigate('/app/map')}
 className="inline-flex items-center gap-2 rounded-lg border border-border-default bg-canvas px-4 py-2 text-sm font-medium text-fg-primary hover:bg-muted transition-colors min-h-[44px]"
              >
                <ChevronRight className="w-4 h-4 mr-1.5" aria-hidden="true" />
                Open map workspace
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          <section aria-label="GV2025 valuation roll bands">
            <div className="flex items-center justify-between gap-3 mb-2">
              <CardHeader className="p-0 m-0 border-none bg-transparent flex items-center gap-2">
                <CardTitle className="text-sm font-medium text-fg-primary">
                  Valuation roll bands — GV2025
                </CardTitle>
                <Badge variant="outline" className="text-[10px] uppercase tracking-tighter px-2">
                  Suburb-level median distribution
                </Badge>
              </CardHeader>
              <CardDescription className="text-xs text-fg-secondary">
                Number of suburbs in each GV2025 median-valuation band, straight from the roll.
              </CardDescription>
            </div>
            <ValuationBandsPanel
              result={valuationResult}
              isLoading={isLoadingValuations}
              onRetry={() => void fetchValuations()}
            />
          </section>

          <Separator className="my-6" />

          <section aria-label="Building-plan approvals trend">
            <div className="flex items-center justify-between gap-3 mb-2">
              <CardHeader className="p-0 m-0 border-none bg-transparent flex items-center gap-2">
                <CardTitle className="text-sm font-medium text-fg-primary">
                  Building-plan approvals trend
                </CardTitle>
                <Badge variant="outline" className="text-[10px] uppercase tracking-tighter px-2">
                  Since 2014
                </Badge>
              </CardHeader>
              <CardDescription className="text-xs text-fg-secondary">
                Approvals per calendar year from the CoCT building-plan register.
              </CardDescription>
            </div>
            <BuildingPlanApprovalsTrendPanel
              result={trendResult}
              isLoading={isLoadingTrend}
              onRetry={() => void fetchTrend()}
            />
          </section>

          <Separator className="my-6" />

          <SourceStrip />
        </div>
      </div>
    </div>
  );
}

export default ServicesValuationsPage;
