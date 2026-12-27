/**
 * ============================================================
 * FILE: src/pages/app/BillingExplorerPage.tsx
 * PURPOSE:
 *   Route-level page for /app/services/billing. Suburb-level municipal
 *   billing explorer: electricity and water billing time series
 *   (consumption kWh + billed amount ZAR, 2021-01 through 2026-09),
 *   aggregated by suburb from the City of Cape Town Open Data Portal
 *   billing datasets via cctOpenDataClient.
 *
 * RESPONSIBILITIES:
 *   - Suburb selector (search debounced >= 300ms over GET /api/suburbs)
 *   - Fail-closed geographic scope gate: layerDataRights('suburb_boundaries')
 *     must be 'approved' before billing charts render; the canonical
 *     suburb_boundaries layer (mapLayerRegistry id 'suburb_boundaries') is
 *     resolved via getLayer() and its rights checked before any data path
 *   - Suburb-wards spatial context via queryAllCctSuburbWards()
 *   - Electricity & water series from queryCctSuburbElectricityBilling() /
 *     queryCctSuburbWaterBilling(); missing series render as null with a
 *     data-availability note, never fabricated values
 *   - Recharts time-series panels wrapped in AccessibleChartContainer with
 *     sr-only sibling data tables (WCAG 2.2 SC 1.1.1)
 *   - Loading, empty, error, and partial-failure states
 *
 * ARCHITECTURE ROLE:
 *   Authenticated route-level page under /app/services/billing, registered
 *   in src/config/appRouteTable.ts, src/config/routeManifest.ts, and
 *   src/App.tsx (lazy import). Follows existing page patterns
 *   (SuburbRankingsPage, SuburbIndexPage).
 *
 * KEY ELEMENTS:
 *   - BillingExplorerPage component (named export)
 *   - BillingLineChart recharts panel per series (consumption kWh, billed ZAR)
 *   - Suburb selector with debounced search and per-suburb pill
 *   - Spatial scope panel (layer rights, layer metadata, ward count)
 *   - Per-series data-availability notes (data-availability="unavailable")
 *
 * DEPENDENCIES:
 *   - react, react-router (useNavigate)
 *   - recharts (LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid)
 *   - @/source_connectors/cctOpenDataClient (billing + ward queries)
 *   - @/registry/mapLayerRegistry (getLayer, layerDataRights)
 *   - @/components/ui (Button, Input), @/components/ui/AccessibleChartContainer
 *   - @/utils/formatters (formatZar, formatNumberZa)
 *   - @/types/suburb (SuburbListItem), @/hooks/useRouteMeta
 *   - lucide-react (Search, ChevronDown, Zap, Droplets, AlertCircle, Info, X)
 *
 * DATA FLOW:
 *   Input:
 *     GET /api/suburbs?search&pageSize -> suburb selector options
 *     cctOpenDataClient queryCctSuburbElectricityBilling(suburb) /
 *     queryCctSuburbWaterBilling(suburb) -> monthly points 2021-01..2026-09
 *     queryAllCctSuburbWards() -> ward layer spatial context
 *   Output:
 *     Four time-series panels (electricity kWh, electricity ZAR, water kWh,
 *     water ZAR); null values render as "—"; unavailable series show a
 *     data-availability note
 *
 * CHANGE NOTES:
 *   - Search is debounced >= 300ms (instant-feedback rule: only search is
 *     delayed here; no draw/pan/zoom/sliders on this page).
 *   - layerDataRights('suburb_boundaries') !== 'approved' fails closed:
 *     charts stay unavailable and a gate note explains why.
 *   - No values fabricated: absent upstream fields render as null.
 *
 * AI AGENT NOTES:
 *   - Authenticated route: registered behind RequireAuth ('auth' guard) in
 *     src/App.tsx via appRouteTable; guard 'auth'.
 *   - Design tokens from src/index.css only: surface-*, primary-*,
 *     state-*, focus-ring. No raw hex, white/black/slate/zinc surfaces,
 *     no surface-950 in authenticated app. Accent hue is primary-500.
 *   - Min 44px touch targets (min-h-[44px]) on buttons/inputs; 4px grid.
 *   - Never place governance markers in user-facing copy.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  AlertCircle,
  Banknote,
  ChevronDown,
  Info,
  Map,
  Search,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  TooltipContentProps,
} from 'recharts';
import { SuburbListItem } from '@/types/suburb';
import {
  queryAllCctSuburbWards,
  queryCctSuburbElectricityBilling,
  queryCctSuburbWaterBilling,
  type CctSuburbBillingSeries,
} from '@/source_connectors/cctOpenDataClient';
import { getLayer, layerDataRights } from '@/registry/mapLayerRegistry';
import { formatNumberZa, formatZar } from '@/utils/formatters';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';
import { useRouteMeta } from '@/hooks/useRouteMeta';

interface SuburbsResponse {
  suburbs: SuburbListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface BillingChartDataPoint {
  period: string;
  value: number | null;
}

interface BillingLineChartProps {
  title: string;
  measure: string;
  unit: 'kWh' | 'ZAR';
  data: readonly BillingChartDataPoint[];
  available: boolean;
  note: string | null;
  accent: string;
}

const ELECTRICITY_ACCENT = 'var(--color-primary-500)';
const WATER_ACCENT = 'var(--color-primary-700)';

const GRID_STROKE = 'var(--color-surface-200)';
const AXIS_FILL = 'var(--color-surface-500)';

const formatValue = (value: number | null, unit: 'kWh' | 'ZAR'): string => {
  if (value == null) return '—';
  return unit === 'ZAR' ? formatZar(value) : formatNumberZa(value);
};

const periodLabel = (period: string): string => {
  const [year, month] = period.split('-');
  if (!year || !month) return period;
  const monthNames = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const m = Number(month) - 1;
  return m >= 0 && m <= 11
    ? `${monthNames[m]} ${year}`
    : period;
};

const BillingTooltip: React.FC<{
  active: boolean;
  payload: readonly { value: number | null }[];
  label: string;
  unit: 'kWh' | 'ZAR';
}> = ({ active, payload, label, unit }) => {
  if (!active || !payload.length) return null;
  const value = payload[0].value;
  return (
    <div
      className="rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 p-2 shadow-elevation-1"
      style={{ minWidth: '140px' }}
    >
      <p className="text-xs text-surface-500 dark:text-surface-400">{label}</p>
      <p className="text-sm font-mono text-surface-900 dark:text-surface-100">
        {formatValue(value, unit)} {unit === 'ZAR' ? '' : 'kWh'}
      </p>
    </div>
  );
};

const BillingLineChart: React.FC<BillingLineChartProps> = ({
  title,
  measure,
  unit,
  data,
  available,
  note,
  accent,
}) => {
  const ticks = useMemo(
    () =>
      data
        .map((d) => d.period)
        .filter((_, index) => index % 6 === 0),
    [data],
  );

  const tableRows = useMemo(
    () =>
      data.map((d) => [d.period, formatValue(d.value, unit)]),
    [data, unit],
  );

  return (
    <section
      className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 overflow-hidden flex flex-col"
    >
      <header className="flex items-center justify-between gap-2 px-4 py-3 border-b border-surface-200/60 dark:border-surface-700/60 bg-surface-100/40 dark:bg-surface-800/40 shrink-0">
        <div>
          <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100">
            {title}
          </h3>
          <p className="text-xs text-surface-500">
            {measure}, monthly &middot; 2021-01 &rarr; 2026-09
          </p>
        </div>
        {!available && (
          <span
            className="inline-flex items-center gap-1 rounded border border-state-warning/30 bg-state-warning/10 px-2 py-0.5 text-[10px] font-medium text-state-warning"
            data-availability="unavailable"
          >
            <AlertCircle className="h-3 w-3" aria-hidden="true" />
            Unavailable
          </span>
        )}
      </header>
      <div className="flex-1 p-4">
        <AccessibleChartContainer
          label={`${title} — ${measure} time series for ${data.length ? data.map((d) => d.period).join(', ') : 'no periods'}`}
          summary={
            available
              ? `${tableRows.length} monthly periods plotted. Null values render as "—".`
              : `No ${measure.toLowerCase()} series returned; all values render as null. ${note ?? ''}`
          }
          tableData={{
            caption: `${title} — ${measure} history`,
            headers: ['Period', `${measure} (${unit === 'ZAR' ? 'ZAR' : 'kWh'})`],
            rows: tableRows,
          }}
          className="h-[260px] min-h-[260px] w-full"
        >
          <div className="h-full w-full">
            <ResponsiveContainer width="100%" height="100%" minHeight={1} minWidth={1}>
              <LineChart
                data={data}
                margin={{ top: 8, right: 16, left: 32, bottom: 8 }}
              >
                <defs>
                  <linearGradient id="billing-gradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={accent} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={accent} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke={GRID_STROKE}
                  strokeOpacity={0.4}
                  vertical={false}
                />
                <XAxis
                  dataKey="period"
                  ticks={ticks}
                  tick={{ fontSize: 10, fill: AXIS_FILL }}
                  axisLine={false}
                  tickLine={false}
                  dy={8}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width={40}
                  tick={{ fontSize: 10, fill: AXIS_FILL }}
                />
                <Tooltip
                  content={(props: TooltipContentProps) => {
                    const { active, payload, label } = props;
                    const tooltipPayload = payload.map(
                      (p) => ({ value: typeof p.value === 'number' ? p.value : null }),
                    );
                    return (
                      <BillingTooltip
                        active={active}
                        payload={tooltipPayload}
                        label={String(label)}
                        unit={unit}
                      />
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke={accent}
                  strokeWidth={2}
                  fill="url(#billing-gradient)"
                  dot={{ fill: accent, stroke: 'var(--color-surface-50)', strokeWidth: 1.5 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </AccessibleChartContainer>
        {note && available === false && (
          <p className="mt-3 text-xs text-surface-500" data-availability="unavailable">
            {note}
          </p>
        )}
      </div>
    </section>
  );
};

const DEBOUNCE_MS = 300;
const PAGE_SIZE = 25;

export const BillingExplorerPage: React.FC = () => {
  useRouteMeta({ title: 'Municipal Billing Explorer — CapeWise GIS' });
  const navigate = useNavigate();

  const [suburb, setSuburb] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [suburbs, setSuburbs] = useState<SuburbListItem[]>([]);
  const [suburbsLoading, setSuburbsLoading] = useState(false);
  const [suburbsError, setSuburbsError] = useState<string | null>(null);

  const [electricitySeries, setElectricitySeries] =
    useState<CctSuburbBillingSeries | null>(null);
  const [waterSeries, setWaterSeries] = useState<CctSuburbBillingSeries | null>(null);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);

  const [wardsLoaded, setWardsLoaded] = useState<number | null>(null);

  const suburbRef = useRef<string | null>(null);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Canonical suburb/ward boundary layer from mapLayerRegistry; its rights
  // gate the billing data path fail-closed (approved = may render).
  const layer = getLayer('suburb_boundaries');
  const layerRights = layer ? layerDataRights(layer.id) : 'unverified';
  const scopeCleared = layerRights === 'approved' && Boolean(layer);

  // Debounced suburb search over GET /api/suburbs (>= 300ms).
  const fetchSuburbs = useCallback(async (query: string) => {
    setSuburbsLoading(true);
    setSuburbsError(null);
    try {
      const params = new URLSearchParams({ search: query, pageSize: String(PAGE_SIZE) });
      const response = await fetch(`/api/suburbs?${params.toString()}`);
      if (!response.ok) {
        throw new Error(`Suburb list request failed (${response.status})`);
      }
      const data = (await response.json()) as SuburbsResponse;
      setSuburbs(Array.isArray(data.suburbs) ? data.suburbs : []);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setSuburbsError(message);
      setSuburbs([]);
    } finally {
      setSuburbsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = setTimeout(() => {
      void fetchSuburbs(searchQuery);
    }, DEBOUNCE_MS);
    return () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
    };
  }, [searchQuery, fetchSuburbs]);

  // Ward layer spatial context (suburb-wards query, ODP_SPLIT_5/layer 6).
  useEffect(() => {
    void (async () => {
      try {
        const wards = await queryAllCctSuburbWards();
        setWardsLoaded(wards.length);
      } catch {
        setWardsLoaded(null);
      }
    })();
  }, []);

  // Load billing series for the selected suburb.
  useEffect(() => {
    if (!suburb) {
      setElectricitySeries(null);
      setWaterSeries(null);
      setSeriesError(null);
      return;
    }
    suburbRef.current = suburb;
    setSeriesLoading(true);
    setSeriesError(null);
    void (async () => {
      try {
        const [electricity, water] = await Promise.all([
          queryCctSuburbElectricityBilling(suburb),
          queryCctSuburbWaterBilling(suburb),
        ]);
        if (suburbRef.current !== suburb) return;
        setElectricitySeries(electricity);
        setWaterSeries(water);
      } catch (err: unknown) {
        if (suburbRef.current !== suburb) return;
        const message = err instanceof Error ? err.message : 'Unknown error';
        setSeriesError(message);
        setElectricitySeries(null);
        setWaterSeries(null);
      } finally {
        if (suburbRef.current === suburb) setSeriesLoading(false);
      }
    })();
  }, [suburb]);

  const selectSuburb = (name: string) => {
    setSuburb(name);
    setSearchQuery(name);
    setSuburbs([]);
  };

  const clearSuburb = () => {
    setSuburb(null);
    setSearchQuery('');
    setSuburbs([]);
  };

  const seriesFor = (service: 'electricity' | 'water') =>
    service === 'electricity' ? electricitySeries : waterSeries;

  const panel = (service: 'electricity' | 'water', measure: 'consumptionKwh' | 'billedAmountZar') => {
    const series = seriesFor(service);
    const points = series?.points ?? [];
    const unit = measure === 'consumptionKwh' ? 'kWh' : 'ZAR';
    const data: BillingChartDataPoint[] = points.map((p) => ({
      period: p.period ?? '—',
      value: measure === 'consumptionKwh' ? p.consumptionKwh : p.billedAmountZar,
    }));
    const available = Boolean(series?.available);
    return (
      <BillingLineChart
        key={`${service}-${measure}`}
        title={
          service === 'electricity'
            ? 'Electricity billing'
            : 'Water billing'
        }
        measure={
          measure === 'consumptionKwh'
            ? 'Consumption (kWh)'
            : 'Billed amount (ZAR)'
        }
        unit={unit}
        data={data}
        available={available}
        note={
          available && points.length > 0
            ? null
            : series?.note ??
              `No ${service} ${measure} series returned for ${suburb ?? '—'}.`
        }
        accent={service === 'electricity' ? ELECTRICITY_ACCENT : WATER_ACCENT}
      />
    );
  };

  const latestValue = (
    series: CctSuburbBillingSeries | null,
    measure: 'consumptionKwh' | 'billedAmountZar',
  ): string => {
    const point = series?.points[series.points.length - 1];
    if (!point) return '—';
    return formatValue(
      measure === 'consumptionKwh' ? point.consumptionKwh : point.billedAmountZar,
      measure === 'consumptionKwh' ? 'kWh' : 'ZAR',
    );
  };

  return (
    <div className="flex flex-col h-full w-full min-h-screen bg-surface-50">
      <header className="bg-surface-50 border-b border-surface-200 dark:border-surface-800 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center text-sm text-surface-500 mb-1">
                <span>App</span>
                <span className="w-4 h-4 mx-1">/</span>
                <span>Services</span>
                <span className="w-4 h-4 mx-1">/</span>
                <span>Billing Explorer</span>
              </div>
              <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-100 tracking-tight flex items-center gap-2">
                <Banknote className="h-5 w-5 text-primary-500" aria-hidden="true" />
                Municipal Billing Explorer
              </h1>
              <p className="text-sm text-surface-500 mt-1">
                Suburb-level electricity and water billing time series
                (consumption kWh and billed amount ZAR, 2021-01 through
                2026-09) from City of Cape Town open data.
              </p>
            </div>
            <button
              onClick={() => navigate('/app/map')}
              className="inline-flex items-center gap-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 px-4 py-2 text-sm font-medium text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors min-h-[44px]"
            >
              <Map className="h-4 w-4 mr-2" aria-hidden="true" />
              Open in Map
            </button>
          </div>
        </div>
      </header>

      <div role="region" aria-label="Municipal billing explorer" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">

          {/* 1. Suburb selection */}
          <section
            className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-surface-200/60 dark:border-surface-700/60 bg-surface-100/40 dark:bg-surface-800/40">
              <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                Select suburb
              </h2>
              <p className="text-xs text-surface-500 mt-0.5">
                Search a Cape Town suburb to load its electricity and water
                billing series.
              </p>
            </div>
            <div className="p-4 space-y-3">
              <div className="relative flex-1 max-w-md">
                <Search
                  className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  placeholder="Search suburbs…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-10 min-h-[44px] text-sm"
                  aria-label="Search suburbs"
                />
                {suburbs.length > 0 && (
                  <ChevronDown
                    className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400"
                    aria-hidden="true"
                  />
                )}
              </div>
              {suburbsLoading && (
                <p className="text-xs text-surface-500 flex items-center gap-1.5">
                  <span className="animate-spin h-3.5 w-3.5 border-2 border-primary-500 border-t-transparent rounded-full" aria-hidden="true" />
                  Loading suburbs…
                </p>
              )}
              {suburbsError && (
                <p className="text-xs text-state-error">
                  {suburbsError}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ml-2 min-h-[44px] text-xs"
                    onClick={() => void fetchSuburbs(searchQuery)}
                  >
                    Retry
                  </Button>
                </p>
              )}
              {!suburbsLoading && !suburbsError && searchQuery && suburbs.length === 0 && (
                <p className="text-xs text-surface-500">
                  No suburbs match "{searchQuery}".
                </p>
              )}
              <div className="max-h-60 overflow-y-auto border border-surface-200/60 dark:border-surface-700/60 rounded-lg bg-surface-50 dark:bg-surface-900/50">
                {suburbs.map((s) => (
                  <Button
                    key={s.suburb}
                    type="button"
                    variant="default"
                    className="w-full text-left text-xs px-3 py-2 min-h-[44px] hover:bg-surface-100 dark:hover:bg-surface-800/60 transition-colors"
                    onClick={() => selectSuburb(s.suburb)}
                  >
                    {s.suburb}
                  </Button>
                ))}
                {suburbs.length === 0 && !suburbsLoading && !suburbsError && !searchQuery && (
                  <p className="px-3 py-2 text-xs text-surface-500">
                    Type a suburb name to see matches.
                  </p>
                )}
              </div>
            </div>
            {suburb && (
              <div className="px-4 py-2 border-t border-surface-200/60 dark:border-surface-700/60 bg-surface-50 dark:bg-surface-900/50">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-surface-700 dark:text-surface-300 truncate max-w-[60%]">
                    {suburb}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-[44px] text-xs text-state-error hover:text-state-error hover:bg-state-error/15"
                    onClick={clearSuburb}
                  >
                    <X className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                    Clear
                  </Button>
                </div>
              </div>
            )}
          </section>

          {/* 2. Geographic scope gate (fail-closed on layer rights) */}
          <section
            className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-surface-200/60 dark:border-surface-700/60 bg-surface-100/40 dark:bg-surface-800/40">
              <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                Geographic scope
              </h2>
              <p className="text-xs text-surface-500 mt-0.5">
                Suburb boundaries layer (mapLayerRegistry id: suburb_boundaries)
                and CoCT suburb-wards spatial context.
              </p>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="flex flex-col gap-1">
                  <span className="text-surface-500">Layer rights</span>
                  <span
                    className={`rounded border px-2 py-0.5 font-mono ${
                      layerRights === 'approved'
                        ? 'border-state-success/30 bg-state-success/10 text-state-success'
                        : 'border-state-error/30 bg-state-error/10 text-state-error'
                    }`}
                  >
                    {layerRights}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-surface-500">Layer id</span>
                  <span className="font-mono text-surface-700 dark:text-surface-300 truncate">
                    {layer?.id ?? 'suburb_boundaries'}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-surface-500">Wards on record</span>
                  <span className="font-mono text-surface-700 dark:text-surface-300">
                    {wardsLoaded === null ? '—' : wardsLoaded.toLocaleString()}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-surface-500">Boundary source</span>
                  <span className="font-mono text-surface-700 dark:text-surface-300 text-[10px] truncate">
                    {layer?.url ?? 'ODP_SPLIT_5 FeatureServer layer 6'}
                  </span>
                </div>
              </div>
              {!scopeCleared && (
                <div className="bg-state-error/10 border border-state-error/30 rounded-lg p-3">
                  <p className="text-state-error font-medium text-sm">
                    Geographic scope layer not cleared for rendering
                  </p>
                  <p className="text-xs text-surface-500 mt-1">
                    layerDataRights('suburb_boundaries') is
                    '{layerRights}', not 'approved'. Billing charts remain
                    unavailable (fail-closed) until the suburb_boundaries
                    layer rights are approved.
                  </p>
                </div>
              )}
              {scopeCleared && (
                <p className="text-xs text-surface-500">
                  Suburb boundaries layer rights approved — billing data path
                  is open. Wards sourced from queryAllCctSuburbWards()
                  (CoCT ODP_SPLIT_5/layer 6, 118 wards).
                </p>
              )}
            </div>
          </section>

          {/* 3. Time-series charts */}
          {!scopeCleared ? (
            <section className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 overflow-hidden">
              <div className="px-4 py-3 border-b border-surface-200/60 dark:border-surface-700/60 bg-surface-100/40 dark:bg-surface-800/40">
                <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                  Billing time series
                </h2>
              </div>
              <div className="p-6 text-center">
                <AlertCircle className="mx-auto h-6 w-6 text-state-error mb-2" aria-hidden="true" />
                <p className="text-sm text-surface-900 dark:text-surface-100">
                  Billing charts disabled — geographic scope not cleared.
                </p>
              </div>
            </section>
          ) : suburb ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {panel('electricity', 'consumptionKwh')}
              {panel('electricity', 'billedAmountZar')}
              {panel('water', 'consumptionKwh')}
              {panel('water', 'billedAmountZar')}
            </div>
          ) : (
            <section className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 overflow-hidden">
              <div className="px-4 py-3 border-b border-surface-200/60 dark:border-surface-700/60 bg-surface-100/40 dark:bg-surface-800/40">
                <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                  Billing time series
                </h2>
              </div>
              <div className="p-6 text-center">
                <Info className="mx-auto h-6 w-6 text-surface-400 mb-2" aria-hidden="true" />
                <p className="text-sm text-surface-900 dark:text-surface-100">
                  Select a suburb to load its billing time series.
                </p>
              </div>
            </section>
          )}

        </div>
      </div>
    </div>
  );
};

export default BillingExplorerPage;
