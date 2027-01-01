/** ============================================================
 * FILE: src/pages/app/services/ArrearsPrepaidPage.tsx
 * PURPOSE:
 *   Route-level page for /app/services/arrears. Renders municipal
 * arrears ageing by suburb & service type (2025 to September 2026)
 * and prepaid electricity sales by suburb & tariff (January 2024 to
 *   November 2026), sourced from the City of Cape Town Open Data Portal
 * via @/source_connectors/cctOpenDataClient.
 *
 * RESPONSIBILITIES:
 * - Gate each dataset behind fail-closed layerDataRights
 *     (layerDataRights(rightsLayerId) === 'approved'); unverified rights
 * render a rights-withheld state with no values — no arrears or
 * prepaid figures are ever fabricated.
 * - Fetch arrears (suburb × service type × ageing bucket) and prepaid
 * electricity sales (suburb × tariff × month) through cctOpenDataClient,
 * degrading to loading / error / empty states honestly.
 * - Render per-suburb tables and Recharts visualisations with
 *     AccessibleChartContainer fallback tables when data is live.
 *
 * ARCHITECTURE ROLE:
 *   Authenticated route-level page under /app/services, alongside
 *   /app/services/billing. Follows existing page patterns
 *   (SuburbProfilePage, AreaDetailPage).
 *
 * KEY ELEMENTS:
 * - ArrearsPrepaidPage component (named + default export)
 * - ArrearsPanel / PrepaidPanel (dataset panels)
 * - ArrearsAgeingChart / PrepaidSalesChart (recharts visualisations)
 * - Rights-withheld rendering for unreleased datasets
 *
 * DEPENDENCIES:
 * - react, react-router, recharts
 * - @/registry/mapLayerRegistry (layerDataRights)
 * - @/source_connectors/cctOpenDataClient (queryCctMunicipalArrears,
 * queryCctPrepaidElectricitySales + types)
 * - @/components/ui (Card, Badge, Button, Separator, Skeleton,
 *     EmptyState, Table, Tabs, InlineAlert)
 * - @/components/ui/AccessibleChartContainer
 * - @/utils/formatters (formatZar, formatNumberZa)
 * - @/hooks/useRouteMeta
 * - lucide-react (FileText, AlertTriangle, Shield, RefreshCw,
 *     ChevronRight)
 *
 * DATA FLOW:
 *   Input: none (route has no params); two cctOpenDataClient queries
 * gated by layerDataRights('cct_municipal_arrears') /
 * layerDataRights('cct_prepaid_electricity')
 *   Output: tables + charts of real CCT data, or rights-withheld /
 * loading / error / empty states
 *
 * CHANGE NOTES:
 * - 2026-12-30: Replaced internal data-rights jargon and raw code syntax on
 *   the withheld fallback state with plain user-facing status copy and direct
 *   navigation links to Municipal Billing, Valuation Services, Suburbs & Areas,
 *   and the Source Catalog while preserving fail-closed rights enforcement.
 * - Initial creation: suburb-level arrears & prepaid page
 * - 2026-12-30: Migrated charts to ThemedChartFrame / ThemedChartTooltip,
 *   flattened ArrearsBucketSeries rows for Recharts stacked bars, fixed
 *   tabular-nums typos, compact inline badges, and plain provenance copy.
 * - 2026-12-31: Added accessible recovery links (>=44px targets) inside
 *   RightsWithheldPanel pointing to Municipal Billing, Valuation Services,
 *   and Data Catalog for direct visitors while datasets remain withheld.
 * - 2027-01-01: Wrapped arrears and prepaid dataset panels in shared
 *   TabsContent primitives inside Tabs so active and inactive TabsTrigger
 *   aria-controls IDs resolve to matching role="tabpanel" elements.
 *
 * AI AGENT NOTES:
 * - Authenticated route (guard 'auth'); no surface-950 anywhere
 * - One accent: primary-500 (#0e98d9); no raw hex
 * - 44px touch targets (min-h-[44px]) on all buttons
 * - 4px grid spacing (Tailwind p-, gap-, m- steps)
 * - Fail-closed layerDataRights: unverified rights → no data values
 * are fetched or rendered
 * - Never hardcode valuation rates or invent arrears/prepaid values
 * ============================================================ */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { layerDataRights } from '@/registry/mapLayerRegistry';
import {
 queryCctMunicipalArrears,
 queryCctPrepaidElectricitySales,
 type CctMunicipalArrearsRecord,
 type CctPrepaidElectricityRecord,
 type CctDatasetResult,
} from '@/source_connectors/cctOpenDataClient';
import { formatZar, formatNumberZa } from '@/utils/formatters';
import { downloadCsv } from '@/utils/csvExport';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Badge,
  Button,
  Separator,
  Skeleton,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableCaption,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from '@/components/ui';
import {
  ThemedChartFrame,
  ThemedChartTooltip,
} from '@/components/charts/ThemedChartPrimitives';
import {
  CHART_AXIS_TICK,
  CHART_COLORS,
  CHART_GRID_PROPS,
  CHART_SERIES_PALETTE,
  CHART_TOOLTIP_CURSOR,
} from '@/lib/chartTheme';
import {
  FileText,
  AlertTriangle,
  BarChart3,
  Download,
  Shield,
  RefreshCw,
  ChevronRight,
  Banknote,
  PiggyBank,
  MapPinned,
  Database,
  Table as TableIcon,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip as ChartTooltip,
  LineChart,
  Line,
} from 'recharts';

const ARREARS_LAYER_ID = 'cct_municipal_arrears';
const PREPAID_LAYER_ID = 'cct_prepaid_electricity';

type ActiveTab = 'arrears' | 'prepaid';

export interface ArrearsBucketSeries {
 suburb: string;
 buckets: ReadonlyMap<string, number>;
 total: number;
}

export interface ArrearsChartRow {
 suburb: string;
 total: number;
 [bucket: string]: string | number;
}

interface PrepaidMonthlySeries {
 month: string;
 sales: number;
}

interface PanelState {
 status: 'idle' | 'loading' | 'live' | 'unavailable' | 'error';
 error: string | null;
}

function formatPeriod(value: string | null | undefined): string {
 if (!value) return '—';
 const match = String(value).match(/^(\d{4})-(\d{1,2})$/);
 if (!match) return String(value);
 const year = match[1];
 const month = Number(match[2]);
 return month >= 1 && month <= 12
    ? `${year} ${month.toString().padStart(2, '0')}`
 : String(value);
}

function sumAmounts(records: Array<{ amountZar: number | null }>): number {
 return records.reduce((total, r) => total + (r.amountZar ?? 0), 0);
}

export function aggregateArrearsBySuburbBucket(
 records: CctMunicipalArrearsRecord[],
): ArrearsBucketSeries[] {
 const bySuburb = new Map<string, Map<string, number>>();
 for (const record of records) {
 const suburb = record.suburb ?? 'Suburb not stated';
 const bucket = record.ageingBucket ?? 'Bucket not stated';
 const amount = record.amountZar ?? 0;
 const buckets = bySuburb.get(suburb) ?? new Map<string, number>();
 buckets.set(bucket, (buckets.get(bucket) ?? 0) + amount);
 bySuburb.set(suburb, buckets);
  }
 return [...bySuburb.entries()]
    .map(([suburb, buckets]) => ({
 suburb,
 buckets,
 total: [...buckets.values()].reduce((a, b) => a + b, 0),
    }))
    .sort((a, b) => b.total - a.total);
}

export function flattenArrearsSeriesForChart(
 series: readonly ArrearsBucketSeries[],
 buckets: readonly string[],
): ArrearsChartRow[] {
 return series.map((item) => {
 const row: ArrearsChartRow = {
 suburb: item.suburb,
 total: item.total,
    };
 for (const bucket of buckets) {
 row[bucket] = item.buckets.get(bucket) ?? 0;
    }
 return row;
  });
}

function aggregatePrepaidMonthly(
 records: CctPrepaidElectricityRecord[],
): PrepaidMonthlySeries[] {
 const byMonth = new Map<string, number>();
 for (const record of records) {
 const month = record.month ?? 'Period not stated';
 byMonth.set(month, (byMonth.get(month) ?? 0) + (record.salesZar ?? 0));
  }
 return [...byMonth.entries()]
    .map(([month, sales]) => ({ month, sales }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

function rightsBadge(rights: 'approved' | 'restricted' | 'unverified') {
  switch (rights) {
    case 'approved':
      return (
        <Badge variant="default" className="px-2.5 py-0.5 text-xs whitespace-normal text-left">
          Available
        </Badge>
      );
    default:
      return (
        <Badge variant="secondary" className="px-2.5 py-0.5 text-xs whitespace-normal text-left">
          Awaiting approval
        </Badge>
      );
  }
}

const AVAILABLE_MUNICIPAL_LINKS = [
  {
    to: '/app/services/billing',
    label: 'Municipal Billing',
    icon: Banknote,
  },
  {
    to: '/app/services/valuations',
    label: 'Valuation Services',
    icon: PiggyBank,
  },
  {
    to: '/app/suburbs',
    label: 'Suburbs & Areas',
    icon: MapPinned,
  },
  {
    to: '/sources',
    label: 'Source Catalog',
    icon: Database,
  },
] as const;

function RightsWithheldPanel({
 dataset,
 rights,
}: {
 dataset: {
 title: string;
 currency: string;
 grain: string;
 sourceNote: string;
 rightsLayerId: string;
  };
 rights: 'approved' | 'restricted' | 'unverified';
}): React.ReactElement {
 const unreleased = rights !== 'approved';
 return (
    <Card className="border border-border-default">
      <CardHeader className="flex flex-wrap items-start justify-between gap-2 p-4">
        <div className="flex items-start gap-3 min-w-0">
          <AlertTriangle className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <CardTitle className="text-sm font-medium text-fg-primary leading-snug">
              {dataset.title} — awaiting publishing approval
            </CardTitle>
            <CardDescription className="text-xs text-fg-secondary leading-snug mt-0.5">
              {dataset.currency} • {dataset.grain}
            </CardDescription>
          </div>
        </div>
        <Badge
          variant={unreleased ? 'secondary' : 'default'}
          className="px-2.5 py-0.5 text-xs whitespace-normal shrink-0"
        >
          {unreleased ? 'Awaiting approval' : 'Available'}
        </Badge>
      </CardHeader>
      <CardContent className="p-4 pt-2 space-y-4">
        <div className="flex items-start gap-3">
          <Shield className="h-4 w-4 shrink-0 mt-0.5 text-fg-secondary" aria-hidden="true" />
          <div className="space-y-2 text-sm text-fg-secondary leading-relaxed">
            {unreleased ? (
              <>
                <p>
                  This City of Cape Town dataset is awaiting publishing approval and a live data
                  connection, so arrears and prepaid figures are not shown here yet. Once approved
                  and connected, suburb-level records will appear automatically.
                </p>
                <p className="text-xs text-fg-secondary">{dataset.sourceNote}</p>
              </>
            ) : (
              <>
                <p>
                  Approved for use. Arrears and prepaid values below are sourced from the City of
                  Cape Town Open Data Portal.
                </p>
                <p className="text-xs text-fg-secondary">{dataset.sourceNote}</p>
              </>
            )}
          </div>
        </div>

        <Separator />

        <div className="space-y-2">
          <p className="text-xs font-medium text-fg-primary">
            Explore live municipal tools while this dataset is pending:
          </p>
          <nav aria-label="Available municipal services" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {AVAILABLE_MUNICIPAL_LINKS.map((item) => {
              const Icon = item.icon;
              return (
                <Button
                  key={item.to}
                  asChild
                  variant="outline"
                  className="min-h-[44px] justify-start gap-2 w-full"
                >
                  <Link to={item.to}>
                    <Icon className="w-4 h-4 shrink-0 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                </Button>
              );
            })}
          </nav>
        </div>
      </CardContent>
    </Card>
  );
}

function skeletonBlock(className = ''): React.ReactElement {
 return (
    <Skeleton className={['h-9 w-full rounded-lg bg-muted', className].join(' ')} />
  );
}

export function ArrearsPanel({
  result,
  panelState,
  onRetry,
}: {
  result: CctDatasetResult<CctMunicipalArrearsRecord[]>;
  panelState: PanelState;
  onRetry: () => void;
}): React.ReactElement {
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const records = useMemo(() => result.data ?? [], [result.data]);
 const bySuburb = useMemo(() => aggregateArrearsBySuburbBucket(records), [records]);
 const totalZar = useMemo(() => sumAmounts(records), [records]);
 const totalAccounts = useMemo(
    () => records.reduce((a, r) => a + (r.accountCount ?? 0), 0),
    [records],
  );
 const topSeries = useMemo(() => bySuburb.slice(0, 10), [bySuburb]);
 const buckets = useMemo(() => {
 const b = new Set<string>();
 for (const s of bySuburb) for (const bucket of s.buckets.keys()) b.add(bucket);
 return [...b].sort();
  }, [bySuburb]);
 const chartRows = useMemo(
    () => flattenArrearsSeriesForChart(topSeries, buckets),
    [topSeries, buckets],
  );

 if (panelState.status === 'loading') {
 return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} className="border border-border-default">
            <CardContent className="p-4">{skeletonBlock()}</CardContent>
          </Card>
        ))}
      </div>
    );
  }

 if (panelState.status === 'error') {
 return (
      <div className="bg-state-error/10 border border-state-error/30 rounded-xl p-6 text-center">
        <AlertTriangle className="mx-auto h-6 w-6 text-state-error mb-2" aria-hidden="true" />
        <p className="text-state-error font-medium">Failed to load municipal arrears</p>
        <p className="text-sm text-fg-secondary mt-1">{panelState.error ?? 'Upstream request failed'}</p>
        <Button variant="outline" className="mt-4 min-h-[44px]" onClick={onRetry}>
          <RefreshCw className="w-4 h-4 mr-1.5" aria-hidden="true" />
          Retry
        </Button>
      </div>
    );
  }

 if (records.length === 0) {
 return (
      <EmptyState
 title="No arrears records published"
 description={result.note ?? 'The source returned no arrears records for the published period.'}
 action={panelState.status === 'unavailable' ? undefined : { label: 'Retry', onClick: onRetry }}
      />
    );
  }

 return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border border-border-default">
          <CardContent className="p-4">
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Total arrears on record</div>
            <div className="mt-1 text-2xl font-mono font-bold text-fg-primary tabular-nums">{formatZar(totalZar)}</div>
          </CardContent>
        </Card>
        <Card className="border border-border-default">
          <CardContent className="p-4">
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Accounts on record</div>
            <div className="mt-1 text-2xl font-mono font-bold text-fg-primary tabular-nums">{formatNumberZa(totalAccounts)}</div>
          </CardContent>
        </Card>
        <Card className="border border-border-default">
          <CardContent className="p-4">
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Suburbs with data</div>
            <div className="mt-1 text-2xl font-mono font-bold text-fg-primary tabular-nums">{formatNumberZa(bySuburb.length)}</div>
          </CardContent>
        </Card>
        <Card className="border border-border-default">
          <CardContent className="p-4">
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Ageing buckets</div>
            <div className="mt-1 text-2xl font-mono font-bold text-fg-primary tabular-nums">{buckets.length}</div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-fg-secondary">
          {formatNumberZa(records.length)} published arrears record(s)
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Arrears view mode"
            className="inline-flex rounded-lg border border-border-default bg-muted p-0.5"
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
            onClick={() =>
              downloadCsv(
                'capewise-municipal-arrears.csv',
                ['Suburb', 'Service type', 'Ageing bucket', 'Arrears (ZAR)', 'Accounts', 'Period'],
                records.map((r) => [
                  r.suburb,
                  r.serviceType,
                  r.ageingBucket,
                  r.amountZar,
                  r.accountCount,
                  r.period,
                ]),
              )
            }
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Export CSV
          </Button>
        </div>
      </div>

      {viewMode === 'chart' ? (
        <Card className="border border-border-default flex flex-col h-full">
          <CardHeader className="p-4">
            <CardTitle className="text-sm font-medium text-fg-primary">Arrears ageing by suburb</CardTitle>
            <CardDescription className="text-xs text-fg-secondary">
              Total outstanding ZAR by suburb, split into source ageing buckets (top 10 suburbs).
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-2 flex-1">
            <ThemedChartFrame
              label="Municipal arrears ageing by suburb chart"
              summary={showArrearsChartSummary(topSeries, buckets)}
              tableData={{
                caption: 'Arrears by suburb and ageing bucket (ZAR)',
                headers: ['Suburb', ...buckets, 'Total'],
                rows: topSeries.map((s) => [
                  s.suburb,
                  ...buckets.map((b) => formatZar(s.buckets.get(b) ?? null)),
                  formatZar(s.total),
                ]),
              }}
              className="h-64 w-full"
            >
              <BarChart data={chartRows} layout="vertical" margin={{ top: 10, right: 20, left: 10, bottom: 8 }}>
                <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} vertical />
                <XAxis type="number" axisLine={false} tickLine={false} tick={CHART_AXIS_TICK} />
                <YAxis type="category" dataKey="suburb" axisLine={false} tickLine={false} tick={CHART_AXIS_TICK} width={96} />
                <ChartTooltip
                  cursor={CHART_TOOLTIP_CURSOR}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const row = payload[0].payload as ArrearsChartRow | undefined;
                    const tooltipRows = payload.map((entry) => {
                      const bucketKey = String(entry.dataKey ?? 'Bucket');
                      const rawValue =
                        typeof entry.value === 'number'
                          ? entry.value
                          : typeof row?.[bucketKey] === 'number'
                            ? (row[bucketKey] as number)
                            : null;
                      return {
                        label: bucketKey,
                        value: formatZar(rawValue),
                        color: typeof entry.color === 'string' ? entry.color : undefined,
                      };
                    });
                    return (
                      <ThemedChartTooltip
                        title={row?.suburb ?? 'Suburb'}
                        rows={tooltipRows}
                      />
                    );
                  }}
                />
                {buckets.map((bucket, i) => (
                  <Bar
                    key={bucket}
                    dataKey={bucket}
                    stackId="a"
                    radius={i === buckets.length - 1 ? [0, 4, 4, 0] : [0, 0, 0, 0]}
                    fill={CHART_SERIES_PALETTE[i % CHART_SERIES_PALETTE.length]}
                    isAnimationActive={false}
                  />
                ))}
              </BarChart>
            </ThemedChartFrame>
          </CardContent>
        </Card>
      ) : (
        <Card className="border border-border-default flex flex-col h-full">
          <CardHeader className="p-4">
            <CardTitle className="text-sm font-medium text-fg-primary">Arrears register</CardTitle>
            <CardDescription className="text-xs text-fg-secondary">
              Source rows: suburb × service type × ageing bucket.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-2 flex-1 overflow-x-auto">
            <Table>
              <TableCaption className="sr-only">Municipal arrears by suburb, service type and ageing bucket</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider">Suburb</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider">Service type</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider">Ageing bucket</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider text-right">Arrears (ZAR)</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider text-right">Accounts</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider">Period</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.slice(0, 200).map((record, i) => (
                  <TableRow key={i}>
                    <TableCell className="text-sm font-medium text-fg-primary">{record.suburb ?? '—'}</TableCell>
                    <TableCell className="text-sm text-fg-secondary">{record.serviceType ?? '—'}</TableCell>
                    <TableCell className="text-sm text-fg-secondary">{record.ageingBucket ?? '—'}</TableCell>
                    <TableCell className="text-sm font-mono tabular-nums text-right">{formatZar(record.amountZar)}</TableCell>
                    <TableCell className="text-sm font-mono tabular-nums text-right">{formatNumberZa(record.accountCount)}</TableCell>
                    <TableCell className="text-sm text-fg-secondary">{formatPeriod(record.period)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {records.length > 200 && (
              <p className="mt-3 text-xs text-fg-secondary">
                Showing 200 of {records.length.toLocaleString('en-ZA')} published rows.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function showArrearsChartSummary(series: ArrearsBucketSeries[], buckets: string[]): string {
 const top = series[0];
 if (!top) return 'No arrears data to chart.';
 const topBucket = [...top.buckets.entries()].sort((a, b) => b[1] - a[1])[0];
 return `Arrears ageing by suburb (top 10). Highest exposure: ${top.suburb} — ${formatZar(top.total)} total, largest bucket ${topBucket?.[0] ?? '—'} (${formatZar(topBucket?.[1] ?? null)}). Buckets: ${buckets.join(', ')}.`;
}

export function PrepaidPanel({
  result,
  panelState,
  onRetry,
}: {
  result: CctDatasetResult<CctPrepaidElectricityRecord[]>;
  panelState: PanelState;
  onRetry: () => void;
}): React.ReactElement {
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const records = useMemo(() => result.data ?? [], [result.data]);
 const monthly = useMemo(() => aggregatePrepaidMonthly(records), [records]);
 const totalSales = useMemo(
    () => records.reduce((a, r) => a + (r.salesZar ?? 0), 0),
    [records],
  );
 const totalUnits = useMemo(
    () => records.reduce((a, r) => a + (r.unitsKwh ?? 0), 0),
    [records],
  );
 const totalTransactions = useMemo(
    () => records.reduce((a, r) => a + (r.transactionCount ?? 0), 0),
    [records],
  );
 const tariffs = useMemo(
    () => [...new Set(records.map((r) => r.tariff ?? 'Tariff not stated'))].sort(),
    [records],
  );

 if (panelState.status === 'loading') {
 return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} className="border border-border-default">
            <CardContent className="p-4">{skeletonBlock()}</CardContent>
          </Card>
        ))}
      </div>
    );
  }

 if (panelState.status === 'error') {
 return (
      <div className="bg-state-error/10 border border-state-error/30 rounded-xl p-6 text-center">
        <AlertTriangle className="mx-auto h-6 w-6 text-state-error mb-2" aria-hidden="true" />
        <p className="text-state-error font-medium">Failed to load prepaid electricity sales</p>
        <p className="text-sm text-fg-secondary mt-1">{panelState.error ?? 'Upstream request failed'}</p>
        <Button variant="outline" className="mt-4 min-h-[44px]" onClick={onRetry}>
          <RefreshCw className="w-4 h-4 mr-1.5" aria-hidden="true" />
          Retry
        </Button>
      </div>
    );
  }

 if (records.length === 0) {
 return (
      <EmptyState
 title="No prepaid sales records published"
 description={result.note ?? 'The source returned no prepaid electricity sales records for the published period.'}
 action={panelState.status === 'unavailable' ? undefined : { label: 'Retry', onClick: onRetry }}
      />
    );
  }

 return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border border-border-default">
          <CardContent className="p-4">
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Total prepaid sales</div>
            <div className="mt-1 text-2xl font-mono font-bold text-fg-primary tabular-nums">{formatZar(totalSales)}</div>
          </CardContent>
        </Card>
        <Card className="border border-border-default">
          <CardContent className="p-4">
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Units sold</div>
            <div className="mt-1 text-2xl font-mono font-bold text-fg-primary tabular-nums">{formatNumberZa(totalUnits)} kWh</div>
          </CardContent>
        </Card>
        <Card className="border border-border-default">
          <CardContent className="p-4">
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Vending transactions</div>
            <div className="mt-1 text-2xl font-mono font-bold text-fg-primary tabular-nums">{formatNumberZa(totalTransactions)}</div>
          </CardContent>
        </Card>
        <Card className="border border-border-default">
          <CardContent className="p-4">
            <div className="text-xs text-fg-secondary uppercase tracking-wider">Tariffs on record</div>
            <div className="mt-1 text-2xl font-mono font-bold text-fg-primary tabular-nums">{tariffs.length}</div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-fg-secondary">
          {formatNumberZa(records.length)} published prepaid record(s)
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Prepaid sales view mode"
            className="inline-flex rounded-lg border border-border-default bg-muted p-0.5"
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
            onClick={() =>
              downloadCsv(
                'capewise-prepaid-electricity-sales.csv',
                ['Suburb', 'Tariff', 'Sales (ZAR)', 'Units (kWh)', 'Transactions', 'Month'],
                records.map((r) => [
                  r.suburb,
                  r.tariff,
                  r.salesZar,
                  r.unitsKwh,
                  r.transactionCount,
                  r.month,
                ]),
              )
            }
          >
            <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Export CSV
          </Button>
        </div>
      </div>

      {viewMode === 'chart' ? (
        <Card className="border border-border-default flex flex-col h-full">
          <CardHeader className="p-4">
            <CardTitle className="text-sm font-medium text-fg-primary">Prepaid sales by month</CardTitle>
            <CardDescription className="text-xs text-fg-secondary">
              Prepaid electricity sales value (ZAR) by sales month (January 2024 to November 2026).
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-2 flex-1">
            <ThemedChartFrame
              label="Prepaid electricity sales by month chart"
              summary={showPrepaidChartSummary(monthly)}
              tableData={{
                caption: 'Prepaid electricity sales by month (ZAR)',
                headers: ['Month', 'Sales (ZAR)'],
                rows: monthly.map((m) => [m.month, formatZar(m.sales)]),
              }}
              className="h-64 w-full"
            >
              <LineChart data={monthly} margin={{ top: 10, right: 20, left: 8, bottom: 8 }}>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="month" axisLine={false} tickLine={false} tick={CHART_AXIS_TICK} />
                <YAxis axisLine={false} tickLine={false} tick={CHART_AXIS_TICK} />
                <ChartTooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const p = payload[0].payload as { month: string; sales: number };
                    return (
                      <ThemedChartTooltip
                        title={p.month}
                        rows={[
                          {
                            label: 'Sales',
                            value: formatZar(p.sales),
                            color: CHART_COLORS.series1,
                          },
                        ]}
                      />
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="sales"
                  stroke={CHART_COLORS.series1}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ThemedChartFrame>
          </CardContent>
        </Card>
      ) : (
        <Card className="border border-border-default flex flex-col h-full">
          <CardHeader className="p-4">
            <CardTitle className="text-sm font-medium text-fg-primary">Prepaid sales register</CardTitle>
            <CardDescription className="text-xs text-fg-secondary">
              Source rows: suburb × tariff × month.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-2 flex-1 overflow-x-auto">
            <Table>
              <TableCaption className="sr-only">Prepaid electricity sales by suburb, tariff and month</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider">Suburb</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider">Tariff</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider text-right">Sales (ZAR)</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider text-right">Units (kWh)</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider text-right">Transactions</TableHead>
                  <TableHead className="text-[11px] font-medium text-fg-secondary uppercase tracking-wider">Month</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.slice(0, 200).map((record, i) => (
                  <TableRow key={i}>
                    <TableCell className="text-sm font-medium text-fg-primary">{record.suburb ?? '—'}</TableCell>
                    <TableCell className="text-sm text-fg-secondary">{record.tariff ?? '—'}</TableCell>
                    <TableCell className="text-sm font-mono tabular-nums text-right">{formatZar(record.salesZar)}</TableCell>
                    <TableCell className="text-sm font-mono tabular-nums text-right">{formatNumberZa(record.unitsKwh)}</TableCell>
                    <TableCell className="text-sm font-mono tabular-nums text-right">{formatNumberZa(record.transactionCount)}</TableCell>
                    <TableCell className="text-sm text-fg-secondary">{formatPeriod(record.month)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {records.length > 200 && (
              <p className="mt-3 text-xs text-fg-secondary">
                Showing 200 of {records.length.toLocaleString('en-ZA')} published rows.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function showPrepaidChartSummary(monthly: PrepaidMonthlySeries[]): string {
 if (monthly.length === 0) return 'No prepaid sales data to chart.';
 const first = monthly[0];
 const last = monthly[monthly.length - 1];
 return `Prepaid electricity sales by month from ${first.month} (${formatZar(first.sales)}) to ${last.month} (${formatZar(last.sales)}). ${monthly.length} monthly points on record.`;
}

type DatasetConfig = {
 key: ActiveTab;
 title: string;
 currency: string;
 grain: string;
 sourceNote: string;
 rightsLayerId: string;
 fetch: () => Promise<CctDatasetResult<unknown[]>>;
};

function ArrearsPrepaidPage(): React.ReactElement {
 useRouteMeta({ title: 'Municipal Arrears & Prepaid — CapeWise GIS' });

 const arrearsRights = layerDataRights(ARREARS_LAYER_ID);
 const prepaidRights = layerDataRights(PREPAID_LAYER_ID);

 const [arrearsResult, setArrearsResult] = useState<CctDatasetResult<CctMunicipalArrearsRecord[]> | null>(null);
 const [prepaidResult, setPrepaidResult] = useState<CctDatasetResult<CctPrepaidElectricityRecord[]> | null>(null);
 const [arrearsPanel, setArrearsPanel] = useState<PanelState>({ status: 'idle', error: null });
 const [prepaidPanel, setPrepaidPanel] = useState<PanelState>({ status: 'idle', error: null });
 const [tab, setTab] = useState<ActiveTab>('arrears');

 const fetchArrears = useCallback(async () => {
 if (arrearsRights !== 'approved') {
 setArrearsPanel({ status: 'unavailable', error: null });
 return;
    }
 setArrearsPanel({ status: 'loading', error: null });
 try {
 const result = await queryCctMunicipalArrears();
 setArrearsResult(result);
 setArrearsPanel({ status: result.state === 'LIVE' ? 'live' : 'unavailable', error: result.error ?? null });
    } catch (err) {
 setArrearsPanel({ status: 'error', error: err instanceof Error ? err.message : 'Failed to load arrears data' });
    }
  }, [arrearsRights]);

 const fetchPrepaid = useCallback(async () => {
 if (prepaidRights !== 'approved') {
 setPrepaidPanel({ status: 'unavailable', error: null });
 return;
    }
 setPrepaidPanel({ status: 'loading', error: null });
 try {
 const result = await queryCctPrepaidElectricitySales();
 setPrepaidResult(result);
 setPrepaidPanel({ status: result.state === 'LIVE' ? 'live' : 'unavailable', error: result.error ?? null });
    } catch (err) {
 setPrepaidPanel({ status: 'error', error: err instanceof Error ? err.message : 'Failed to load prepaid data' });
    }
  }, [prepaidRights]);

 const activeDataset = tab === 'arrears' ? ARREARS_LAYER_ID : PREPAID_LAYER_ID;

 useEffect(() => {
 if (tab === 'arrears') void fetchArrears();
 else void fetchPrepaid();
  }, [tab, fetchArrears, fetchPrepaid]);

 const datasets: DatasetConfig[] = [
    {
 key: 'arrears',
 title: 'Arrears ageing',
 currency: '2025 to September 2026',
 grain: 'suburb × service type × ageing bucket',
 sourceNote: 'Municipal Arrears by Suburb & Service Type — City of Cape Town Open Data Portal (ArcGIS Hub table dataset).',
 rightsLayerId: ARREARS_LAYER_ID,
 fetch: queryCctMunicipalArrears,
    },
    {
 key: 'prepaid',
 title: 'Prepaid electricity',
 currency: 'January 2024 to November 2026',
 grain: 'suburb × tariff × month',
 sourceNote: 'Prepaid Electricity Sales by Suburb & Tariff — City of Cape Town Open Data Portal (ArcGIS Hub table dataset).',
 rightsLayerId: PREPAID_LAYER_ID,
 fetch: queryCctPrepaidElectricitySales,
    },
  ];

 return (
    <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-canvas">
      <header className="bg-canvas border-b border-border-default shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center text-sm text-fg-secondary mb-1">
                <span className="hover:text-fg-primary transition-colors cursor-default">Services</span>
                <ChevronRight className="w-4 h-4 mx-1 text-fg-secondary" aria-hidden="true" />
                <span>Municipal Arrears &amp; Prepaid</span>
              </div>
              <h1 className="text-2xl font-bold text-fg-primary tracking-tight flex items-center gap-2">
                <FileText className="w-6 h-6 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                Municipal Arrears &amp; Prepaid
              </h1>
              <p className="text-small text-fg-secondary mt-1">
                Suburb-level municipal arrears ageing by service type ({datasets[0].currency}) and
                prepaid electricity sales by tariff ({datasets[1].currency}) from the City of Cape
                Town Open Data Portal.
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">

          {/* Dataset availability strip */}
          <Card className="border border-border-default">
            <CardHeader className="p-4">
              <CardTitle className="text-sm font-medium text-fg-primary">Dataset availability</CardTitle>
              <CardDescription className="text-xs text-fg-secondary">
                Published here once City of Cape Town publishing approval and a live data connection are in place.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  {
                    ...datasets[0],
                    rights: arrearsRights,
                  },
                  {
                    ...datasets[1],
                    rights: prepaidRights,
                  },
                ].map((d) => (
                  <Card key={d.key} className="border border-border-default flex flex-col h-full">
                    <CardContent className="p-4 flex-1 flex flex-col">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-3 min-w-0">
                          <Shield className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                          <div className="min-w-0">
                            <CardTitle className="text-sm font-medium text-fg-primary leading-snug">{d.title}</CardTitle>
                            <CardDescription className="text-xs text-fg-secondary leading-snug mt-0.5">{d.grain}</CardDescription>
                          </div>
                        </div>
                        {rightsBadge(d.rights)}
                      </div>
                      <p className="mt-3 text-xs text-fg-secondary leading-relaxed">
                        {d.rights === 'approved'
                          ? 'Approved and connected to the City of Cape Town Open Data Portal.'
                          : `Awaiting City of Cape Town publishing approval and a live data feed. No ${d.title.toLowerCase()} figures are displayed until the dataset is released.`}
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Tabs */}
          <Tabs
            value={tab}
            onValueChange={(value: string) => setTab(value as ActiveTab)}
            className="space-y-6"
          >
            <TabsList>
              {datasets.map((d) => (
                <TabsTrigger key={d.key} value={d.key} className="min-h-[44px] px-4 text-xs font-medium">
                  {d.title}
                </TabsTrigger>
              ))}
            </TabsList>

            <Separator className="my-2" />

            {/* Dataset panels */}
            <TabsContent value="arrears" className="mt-0">
              {arrearsRights !== 'approved' ? (
                <RightsWithheldPanel dataset={datasets[0]} rights={arrearsRights} />
              ) : arrearsResult ? (
                <ArrearsPanel result={arrearsResult} panelState={arrearsPanel} onRetry={fetchArrears} />
              ) : null}
            </TabsContent>

            <TabsContent value="prepaid" className="mt-0">
              {prepaidRights !== 'approved' ? (
                <RightsWithheldPanel dataset={datasets[1]} rights={prepaidRights} />
              ) : prepaidResult ? (
                <PrepaidPanel result={prepaidResult} panelState={prepaidPanel} onRetry={fetchPrepaid} />
              ) : null}
            </TabsContent>
          </Tabs>

          {/* Data source & provenance */}
          <Card className="border border-border-default">
            <CardHeader className="p-4">
              <CardTitle className="text-sm font-medium text-fg-primary">Data sources &amp; provenance</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <div className="space-y-3">
                {datasets.map((d) => (
                  <div key={d.key} className="flex items-start gap-3 text-sm text-fg-primary">
                    <FileText className="w-4 h-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    <div>
                      <p className="font-medium text-fg-primary">{d.title}</p>
                      <p className="text-xs text-fg-secondary">
                        {d.currency} — {d.grain}. {d.sourceNote} Figures are published only after
                        City of Cape Town data-sharing approval and live feed verification.
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

        </div>
      </div>
    </div>
  );
}

export default ArrearsPrepaidPage;
export { ArrearsPrepaidPage };
