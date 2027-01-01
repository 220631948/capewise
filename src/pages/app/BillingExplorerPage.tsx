/**
 * ============================================================
 * FILE: src/pages/app/BillingExplorerPage.tsx
 * PURPOSE:
 *   Route-level page for /app/services/billing. Suburb-level municipal
 * billing explorer: electricity (kWh) and water (kL) billing time series
 *   (consumption + billed amount ZAR),
 * aggregated by suburb from the City of Cape Town Open Data Portal
 * billing datasets via cctOpenDataClient.
 *
 * RESPONSIBILITIES:
 * - Suburb selector (search debounced >= 300ms over GET /api/suburbs) synced
 *   with ?suburb= URL query parameter and /app/map?allotmentArea= handoff
 * - Fail-closed geographic scope gate: layerDataRights('suburb_boundaries')
 * must be 'approved' before billing charts render; the canonical
 * suburb_boundaries layer (mapLayerRegistry id 'suburb_boundaries') is
 * resolved via getLayer() and its rights checked before any data path
 * - Suburb-wards spatial context via queryAllCctSuburbWards()
 * - Electricity (kWh) & water (kL) series from queryCctSuburbElectricityBilling() /
 * queryCctSuburbWaterBilling(); missing series render as null with a
 * data-availability note, never fabricated values
 * - Recharts time-series panels wrapped in AccessibleChartContainer with
 *   Chart / Table view toggle and client-side CSV export
 * - Loading skeletons, empty, error with retry, and partial-failure states
 *
 * ARCHITECTURE ROLE:
 *   Authenticated route-level page under /app/services/billing, registered
 * in src/config/appRouteTable.ts, src/config/routeManifest.ts, and
 * src/App.tsx (lazy import). Follows existing page patterns
 *   (SuburbRankingsPage, SuburbIndexPage).
 *
 * KEY ELEMENTS:
 * - BillingExplorerPage component (named export)
 * - BillingLineChart recharts panel per series (consumption kWh, billed ZAR)
 * - Suburb selector with debounced search and per-suburb pill
 * - Spatial scope panel (layer rights, layer metadata, ward count)
 * - Per-series data-availability notes (data-availability="unavailable")
 *
 * DEPENDENCIES:
 * - react, react-router (useNavigate)
 * - recharts (LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid)
 * - @/source_connectors/cctOpenDataClient (billing + ward queries)
 * - @/registry/mapLayerRegistry (getLayer, layerDataRights)
 * - @/components/ui (Button, Input), @/components/ui/AccessibleChartContainer
 * - @/utils/formatters (formatZar, formatZarCompact, formatNumberZa)
 * - @/types/suburb (SuburbListItem), @/hooks/useRouteMeta
 * - lucide-react (Search, ChevronDown, Zap, Droplets, AlertCircle, Info, X)
 *
 * DATA FLOW:
 *   Input:
 *     GET /api/suburbs?search&pageSize -> suburb selector options
 * cctOpenDataClient queryCctSuburbElectricityBilling(suburb) /
 * queryCctSuburbWaterBilling(suburb) -> monthly points aggregated across billing classes
 * queryAllCctSuburbWards() -> ward layer spatial context
 *   Output:
 *     Four time-series panels (electricity kWh, electricity ZAR, water kWh,
 * water ZAR); null values render as "—"; unavailable series show a
 * data-availability note
 *
 * CHANGE NOTES:
 * - 2026-12-30: Added a plain-language, dismissible InlineAlert status notice
 *   when arriving via the /app/services/arrears redirect.
 * - Search is debounced >= 300ms (instant-feedback rule: only search is
 * delayed here; no draw/pan/zoom/sliders on this page).
 * - layerDataRights('suburb_boundaries') !== 'approved' fails closed:
 * charts stay unavailable and a gate note explains why.
 * - No values fabricated: absent upstream fields render as null.
 * - 2026-12-30: Migrated charts to ThemedChartFrame / ThemedChartTooltip,
 *   corrected water consumption units to kilolitres (kL), replaced duplicate
 *   SVG gradient IDs with per-instance useId() Area fills and dark-mode-safe
 *   CHART_COLORS series tokens, fixed suburb search picker and option rows,
 *   and rewrote leaked technical provenance strings into plain copy.
 * - 2026-12-31: Added explicit combobox open state (isPickerOpen), AbortController
 *   and monotonic request sequence guard for debounced /api/suburbs search,
 *   inline per-utility Retry recovery for partial billing outages, and compact
 *   YAxis tick formatting inside a 56px axis column.
 *
 * AI AGENT NOTES:
 * - Authenticated route: registered behind RequireAuth ('auth' guard) in
 * src/App.tsx via appRouteTable; guard 'auth'.
 * - Design tokens from src/index.css only: surface-*, primary-*,
 * state-*, focus-ring. No raw hex, white/black/slate/zinc surfaces,
 * no surface-950 in authenticated app. Accent hue is primary-500.
 * - Min 44px touch targets (min-h-[44px]) on buttons/inputs; 4px grid.
 * - Never place governance markers in user-facing copy.
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  AlertCircle,
  Banknote,
  BarChart3,
  Download,
  Info,
  Map,
  RefreshCw,
  Search,
  Table as TableIcon,
  X,
} from 'lucide-react';
import {
  AreaChart,
  Area,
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
import {
  querySuburbSupplyAuthority,
  type SuburbSupplyAuthoritySummary,
} from '@/services/infrastructure/suburbSupplyAuthorityService';
import { getLayer, layerDataRights } from '@/registry/mapLayerRegistry';
import { formatNumberZa, formatZar, formatZarCompact } from '@/utils/formatters';
import { downloadCsv } from '@/utils/csvExport';
import {
  Button,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui';
import { InlineAlert } from '@/components/ui/InlineAlert';
import {
  ThemedChartFrame,
  ThemedChartTooltip,
} from '@/components/charts/ThemedChartPrimitives';
import {
  CHART_AXIS_TICK,
  CHART_COLORS,
  CHART_GRID_PROPS,
} from '@/lib/chartTheme';
import { useRouteMeta } from '@/hooks/useRouteMeta';

interface SuburbsResponse {
 suburbs: SuburbListItem[];
 total: number;
 page: number;
 pageSize: number;
 totalPages: number;
}

export type BillingUnit = 'kWh' | 'kL' | 'ZAR';

interface BillingChartDataPoint {
  period: string;
  value: number | null;
}

interface BillingLineChartProps {
  title: string;
  measure: string;
  unit: BillingUnit;
  data: readonly BillingChartDataPoint[];
  available: boolean;
  note: string | null;
  error?: string | null;
  onRetry?: () => void;
  retrying?: boolean;
  accent: string;
  classLabel?: string;
}

const ELECTRICITY_ACCENT = CHART_COLORS.series1;
const WATER_ACCENT = CHART_COLORS.series6;

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function formatBillingValue(value: number | null, unit: BillingUnit): string {
  if (value == null) return '—';
  return unit === 'ZAR' ? formatZar(value) : formatNumberZa(value);
}

export function formatBillingTooltipValue(value: number | null, unit: BillingUnit): string {
  if (value == null) return '—';
  if (unit === 'ZAR') return formatZar(value);
  return `${formatNumberZa(value)} ${unit}`;
}

export function formatBillingAxisTick(value: number, unit: BillingUnit): string {
  if (!Number.isFinite(value)) return '';
  if (unit === 'ZAR') {
    return formatZarCompact(value);
  }
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    const scaled = (abs / 1_000_000).toFixed(1).replace(/\.0$/, '');
    return `${sign}${scaled}M`;
  }
  if (abs >= 1_000) {
    const scaled = (abs / 1_000).toFixed(1).replace(/\.0$/, '');
    return `${sign}${scaled}k`;
  }
  return `${sign}${Math.round(abs)}`;
}

export function getBillingSeriesSpec(
  service: 'electricity' | 'water',
  measure: 'consumption' | 'consumptionKwh' | 'billedAmountZar',
): {
  title: string;
  measureLabel: string;
  plainMeasure: string;
  unit: BillingUnit;
  accent: string;
} {
  const title = service === 'electricity' ? 'Electricity billing' : 'Water billing';
  const accent = service === 'electricity' ? ELECTRICITY_ACCENT : WATER_ACCENT;
  if (measure === 'billedAmountZar') {
    return {
      title,
      measureLabel: 'Billed amount (ZAR)',
      plainMeasure: 'billed amount',
      unit: 'ZAR',
      accent,
    };
  }
  const unit: BillingUnit = service === 'water' ? 'kL' : 'kWh';
  return {
    title,
    measureLabel: `Consumption (${unit})`,
    plainMeasure: 'consumption',
    unit,
    accent,
  };
}

const BillingLineChart: React.FC<BillingLineChartProps> = ({
  title,
  measure,
  unit,
  data,
  available,
  note,
  error = null,
  onRetry,
  retrying = false,
  accent,
  classLabel,
}) => {
  const rawGradientId = useId();
  const gradientId = `billing-area-${rawGradientId.replace(/:/g, '')}`;

  const ticks = useMemo(
    () =>
      data
        .map((d) => d.period)
        .filter((_, index) => index % 6 === 0),
    [data],
  );

  const tableRows = useMemo(
    () =>
      data.map((d) => [d.period, formatBillingTooltipValue(d.value, unit)]),
    [data, unit],
  );

  const periodBoundsLabel = useMemo(() => {
    const periods = data.map((d) => d.period).filter((p) => p && p !== '—');
    if (periods.length === 0) return null;
    const first = periods[0];
    const last = periods[periods.length - 1];
    return first === last ? first : `${first} → ${last}`;
  }, [data]);

  return (
    <section
      className="rounded-xl border border-border-default bg-canvas overflow-hidden flex flex-col"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border-default bg-muted shrink-0">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-fg-primary">
            {title}
          </h3>
          <p className="text-xs text-fg-secondary">
            {measure}, monthly &middot; {classLabel ?? 'All classes'}
            {periodBoundsLabel ? ` · ${periodBoundsLabel}` : ''}
          </p>
        </div>
        {!available && (
          <span
            className="inline-flex items-center gap-1 rounded border border-state-warning/30 bg-state-warning/10 px-2 py-0.5 text-[10px] font-medium text-state-warning shrink-0"
            data-availability="unavailable"
          >
            <AlertCircle className="h-3 w-3" aria-hidden="true" />
            Unavailable
          </span>
        )}
      </header>
      <div className="flex-1 p-4">
        <ThemedChartFrame
          label={`${title} — ${measure} time series for ${data.length ? data.map((d) => d.period).join(', ') : 'no periods'}`}
          summary={
            available
              ? `${tableRows.length} monthly periods plotted. Null values render as "—".`
              : `No ${measure.toLowerCase()} series returned; all values render as null. ${note ?? ''}`
          }
          tableData={{
            caption: `${title} — ${measure} history (${classLabel ?? 'All classes'})`,
            headers: ['Period', measure],
            rows: tableRows,
          }}
          className="h-[260px] min-h-[260px] w-full"
        >
          <AreaChart
            data={data as BillingChartDataPoint[]}
            margin={{ top: 8, right: 16, left: 16, bottom: 8 }}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accent} stopOpacity={0.28} />
                <stop offset="100%" stopColor={accent} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid {...CHART_GRID_PROPS} />
            <XAxis
              dataKey="period"
              ticks={ticks}
              tick={CHART_AXIS_TICK}
              axisLine={false}
              tickLine={false}
              dy={8}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              width={56}
              tick={CHART_AXIS_TICK}
              tickFormatter={(val: number) => formatBillingAxisTick(val, unit)}
            />
            <Tooltip
              content={(props: TooltipContentProps) => {
                const { active, payload, label } = props;
                if (!active || !payload || payload.length === 0) return null;
                const rawValue = payload[0]?.value;
                const value = typeof rawValue === 'number' ? rawValue : null;
                return (
                  <ThemedChartTooltip
                    title={String(label ?? '')}
                    rows={[
                      {
                        label: measure,
                        value: formatBillingTooltipValue(value, unit),
                        color: accent,
                      },
                    ]}
                  />
                );
              }}
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke={accent}
              strokeWidth={2}
              fill={`url(#${gradientId})`}
              dot={{ fill: accent, stroke: CHART_COLORS.surfaceElevated, strokeWidth: 1.5 }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ThemedChartFrame>
        {available === false && (error || note) && (
          <div
            className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
              error
                ? 'border-state-error/30 bg-state-error/10'
                : 'border-border-subtle bg-muted/50'
            }`}
            data-availability="unavailable"
          >
            <p className={`text-xs ${error ? 'text-state-error' : 'text-fg-secondary'}`}>
              {error ?? note}
            </p>
            {error && onRetry && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="min-h-[44px] shrink-0 text-xs"
                disabled={retrying}
                onClick={onRetry}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 mr-1.5 ${retrying ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {retrying ? 'Retrying…' : 'Retry'}
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

const DEBOUNCE_MS = 300;
const PAGE_SIZE = 25;
const ALL_BILLING_CLASSES = 'all';

export const BillingExplorerPage: React.FC = () => {
  useRouteMeta({ title: 'Municipal Billing Explorer — CapeWise GIS' });
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlSuburb = searchParams.get('suburb')?.trim() || null;

  const redirectedFromArrears =
    (location.state as { redirectedFrom?: string } | null)?.redirectedFrom === '/app/services/arrears';
  const [dismissedLocationKey, setDismissedLocationKey] = useState<string | null>(null);
  const showArrearsRedirectNotice =
    redirectedFromArrears && dismissedLocationKey !== location.key;

  const handleDismissArrearsNotice = useCallback(() => {
    setDismissedLocationKey(location.key);
    navigate(`${location.pathname}${location.search}${location.hash}`, {
      replace: true,
      state: null,
    });
  }, [location.hash, location.key, location.pathname, location.search, navigate]);

  const [suburb, setSuburb] = useState<string | null>(urlSuburb);
  const [searchQuery, setSearchQuery] = useState(urlSuburb ?? '');
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [lastFetchedQuery, setLastFetchedQuery] = useState<string | null>(null);
  const [suburbs, setSuburbs] = useState<SuburbListItem[]>([]);
  const [suburbsLoading, setSuburbsLoading] = useState(false);
  const [suburbsError, setSuburbsError] = useState<string | null>(null);

  const [electricitySeries, setElectricitySeries] =
    useState<CctSuburbBillingSeries | null>(null);
  const [waterSeries, setWaterSeries] = useState<CctSuburbBillingSeries | null>(null);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);
  const [serviceRetrying, setServiceRetrying] = useState<{
    electricity: boolean;
    water: boolean;
  }>({ electricity: false, water: false });
  const [viewMode, setViewMode] = useState<'chart' | 'table'>('chart');
  const [selectedBillingClass, setSelectedBillingClass] = useState<string>(ALL_BILLING_CLASSES);

  const [wardsLoaded, setWardsLoaded] = useState<number | null>(null);
  const [supplyAuthoritySummary, setSupplyAuthoritySummary] =
    useState<SuburbSupplyAuthoritySummary | null>(null);
  const [supplyAuthorityLoading, setSupplyAuthorityLoading] = useState(false);

  const listboxId = useId();
  const suburbRef = useRef<string | null>(urlSuburb);
  const pickerContainerRef = useRef<HTMLDivElement | null>(null);
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suburbAbortRef = useRef<AbortController | null>(null);
  const suburbGenerationRef = useRef(0);

  const cancelPendingSuburbSearch = useCallback(() => {
    if (searchTimeoutRef.current !== null) {
      clearTimeout(searchTimeoutRef.current);
      searchTimeoutRef.current = null;
    }
    if (suburbAbortRef.current) {
      suburbAbortRef.current.abort();
      suburbAbortRef.current = null;
    }
    suburbGenerationRef.current += 1;
  }, []);

  useEffect(() => {
    if (urlSuburb !== suburbRef.current) {
      suburbRef.current = urlSuburb;
      setSuburb(urlSuburb);
      setSearchQuery(urlSuburb ?? '');
      setSelectedBillingClass(ALL_BILLING_CLASSES);
      setIsPickerOpen(false);
    }
  }, [urlSuburb]);

  useEffect(() => {
    if (!isPickerOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        pickerContainerRef.current &&
        !pickerContainerRef.current.contains(event.target as Node)
      ) {
        setIsPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [isPickerOpen]);

  // Canonical suburb/ward boundary layer from the registry; its rights
  // gate the billing data path fail-closed (approved = may render).
  const layer = getLayer('suburb_boundaries');
  const layerRights = layer ? layerDataRights(layer.id) : 'unverified';
  const scopeCleared = layerRights === 'approved' && Boolean(layer);

  // Debounced suburb search over GET /api/suburbs (>= 300ms) guarded by
  // AbortController + monotonic generation counter.
  const fetchSuburbs = useCallback(async (query: string) => {
    const trimmed = query.trim();
    if (suburbAbortRef.current) {
      suburbAbortRef.current.abort();
      suburbAbortRef.current = null;
    }
    const generation = ++suburbGenerationRef.current;
    const controller = new AbortController();
    suburbAbortRef.current = controller;
    const { signal } = controller;
    const isStale = () => signal.aborted || generation !== suburbGenerationRef.current;

    setSuburbsLoading(true);
    setSuburbsError(null);
    try {
      const params = new URLSearchParams({ search: trimmed, pageSize: String(PAGE_SIZE) });
      const response = await fetch(`/api/suburbs?${params.toString()}`, { signal });
      if (isStale()) return;
      if (!response.ok) {
        throw new Error(`Suburb list request failed (${response.status})`);
      }
      const data = (await response.json()) as SuburbsResponse;
      if (isStale()) return;
      setSuburbs(Array.isArray(data.suburbs) ? data.suburbs : []);
      setLastFetchedQuery(trimmed);
    } catch (err: unknown) {
      if (isAbortError(err) || isStale()) return;
      const message = err instanceof Error ? err.message : 'Unknown error';
      setSuburbsError(message);
      setSuburbs([]);
      setLastFetchedQuery(null);
    } finally {
      if (suburbAbortRef.current === controller) {
        suburbAbortRef.current = null;
      }
      if (!isStale()) {
        setSuburbsLoading(false);
      }
    }
  }, []);

  const trimmedSearchQuery = searchQuery.trim();

  useEffect(() => {
    cancelPendingSuburbSearch();

    if (!isPickerOpen || (suburb !== null && trimmedSearchQuery === suburb)) {
      setSuburbsLoading(false);
      return;
    }

    searchTimeoutRef.current = setTimeout(() => {
      searchTimeoutRef.current = null;
      void fetchSuburbs(trimmedSearchQuery);
    }, DEBOUNCE_MS);

    return () => {
      cancelPendingSuburbSearch();
    };
  }, [trimmedSearchQuery, isPickerOpen, suburb, fetchSuburbs, cancelPendingSuburbSearch]);

  // Ward layer spatial context from City of Cape Town Open Data Portal.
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

  const loadBillingSeries = useCallback(async (targetSuburb: string) => {
    suburbRef.current = targetSuburb;
    setSeriesLoading(true);
    setSeriesError(null);
    setServiceRetrying({ electricity: false, water: false });
    try {
      const [electricity, water] = await Promise.all([
        queryCctSuburbElectricityBilling(targetSuburb),
        queryCctSuburbWaterBilling(targetSuburb),
      ]);
      if (suburbRef.current !== targetSuburb) return;
      if (!electricity.available && !water.available && (electricity.error || water.error)) {
        setSeriesError(electricity.error ?? water.error ?? 'Failed to load billing series');
        setElectricitySeries(null);
        setWaterSeries(null);
        return;
      }
      setElectricitySeries(electricity);
      setWaterSeries(water);
    } catch (err: unknown) {
      if (suburbRef.current !== targetSuburb) return;
      const message = err instanceof Error ? err.message : 'Failed to load billing series';
      setSeriesError(message);
      setElectricitySeries(null);
      setWaterSeries(null);
    } finally {
      if (suburbRef.current === targetSuburb) setSeriesLoading(false);
    }
  }, []);

  const retryUtilitySeries = useCallback(
    async (targetSuburb: string, service: 'electricity' | 'water') => {
      setServiceRetrying((prev) => ({ ...prev, [service]: true }));
      try {
        const result =
          service === 'electricity'
            ? await queryCctSuburbElectricityBilling(targetSuburb)
            : await queryCctSuburbWaterBilling(targetSuburb);
        if (suburbRef.current !== targetSuburb) return;
        if (service === 'electricity') {
          setElectricitySeries(result);
        } else {
          setWaterSeries(result);
        }
      } catch (err: unknown) {
        if (suburbRef.current !== targetSuburb) return;
        const message = err instanceof Error ? err.message : `Failed to load ${service} billing series`;
        const fallback: CctSuburbBillingSeries = {
          suburb: targetSuburb,
          service,
          unit: service === 'electricity' ? 'kWh' : 'kL',
          points: [],
          billingClasses: [],
          byBillingClass: {},
          redactedQuantityCount: 0,
          available: false,
          source: `cct-odp-suburb-billing-${service}`,
          retrievedAt: new Date().toISOString(),
          provenance: `cct-odp-suburb-billing-${service}`,
          note: `Unable to load ${service} billing series for ${targetSuburb}.`,
          error: message,
        };
        if (service === 'electricity') {
          setElectricitySeries(fallback);
        } else {
          setWaterSeries(fallback);
        }
      } finally {
        if (suburbRef.current === targetSuburb) {
          setServiceRetrying((prev) => ({ ...prev, [service]: false }));
        }
      }
    },
    [],
  );

  // Load billing series for the selected suburb.
  useEffect(() => {
    if (!suburb) {
      suburbRef.current = null;
      setElectricitySeries(null);
      setWaterSeries(null);
      setSeriesError(null);
      setSeriesLoading(false);
      setServiceRetrying({ electricity: false, water: false });
      return;
    }
    void loadBillingSeries(suburb);
  }, [suburb, loadBillingSeries]);

  // Resolve suburb electricity supply authority (CCT / Eskom / Mixed) when
  // geographic scope rights are cleared and a suburb is selected.
  useEffect(() => {
    if (!suburb || !scopeCleared) {
      setSupplyAuthoritySummary(null);
      setSupplyAuthorityLoading(false);
      return;
    }
    const controller = new AbortController();
    setSupplyAuthorityLoading(true);
    void querySuburbSupplyAuthority(suburb, { signal: controller.signal })
      .then((summary) => {
        if (!controller.signal.aborted) {
          setSupplyAuthoritySummary(summary);
          setSupplyAuthorityLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSupplyAuthoritySummary(null);
          setSupplyAuthorityLoading(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [suburb, scopeCleared]);

  const selectSuburb = (name: string) => {
    const trimmed = name.trim();
    cancelPendingSuburbSearch();
    suburbRef.current = trimmed;
    setSuburb(trimmed);
    setSearchQuery(trimmed);
    setSelectedBillingClass(ALL_BILLING_CLASSES);
    setIsPickerOpen(false);
    setSuburbs([]);
    setSuburbsLoading(false);
    setSuburbsError(null);
    const next = new URLSearchParams(searchParams);
    next.set('suburb', trimmed);
    setSearchParams(next, { replace: true });
  };

  const clearSuburb = () => {
    cancelPendingSuburbSearch();
    suburbRef.current = null;
    setSuburb(null);
    setSearchQuery('');
    setSelectedBillingClass(ALL_BILLING_CLASSES);
    setIsPickerOpen(false);
    setLastFetchedQuery(null);
    setSuburbs([]);
    setSuburbsLoading(false);
    setSuburbsError(null);
    const next = new URLSearchParams(searchParams);
    next.delete('suburb');
    setSearchParams(next, { replace: true });
  };

  const availableBillingClasses = useMemo(() => {
    const set = new Set<string>();
    for (const cls of electricitySeries?.billingClasses ?? []) set.add(cls);
    for (const cls of waterSeries?.billingClasses ?? []) set.add(cls);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [electricitySeries, waterSeries]);

  const activeBillingClass =
    selectedBillingClass !== ALL_BILLING_CLASSES &&
    availableBillingClasses.includes(selectedBillingClass)
      ? selectedBillingClass
      : ALL_BILLING_CLASSES;

  const activeClassLabel =
    activeBillingClass === ALL_BILLING_CLASSES ? 'All classes' : activeBillingClass;

  const seriesFor = useCallback(
    (service: 'electricity' | 'water') =>
      service === 'electricity' ? electricitySeries : waterSeries,
    [electricitySeries, waterSeries],
  );

  const pointsFor = useCallback(
    (service: 'electricity' | 'water') => {
      const series = seriesFor(service);
      if (!series) return [];
      if (activeBillingClass === ALL_BILLING_CLASSES) return series.points;
      return series.byBillingClass?.[activeBillingClass] ?? [];
    },
    [seriesFor, activeBillingClass],
  );

  const activeRedactedQuantityCount = useMemo(() => {
    if (activeBillingClass === ALL_BILLING_CLASSES) {
      return (
        (electricitySeries?.redactedQuantityCount ?? 0) +
        (waterSeries?.redactedQuantityCount ?? 0)
      );
    }
    const elecCount = pointsFor('electricity').filter((p) => p.hasRedactedQuantity).length;
    const waterCount = pointsFor('water').filter((p) => p.hasRedactedQuantity).length;
    return elecCount + waterCount;
  }, [activeBillingClass, electricitySeries, waterSeries, pointsFor]);

  const panel = (service: 'electricity' | 'water', measure: 'consumption' | 'billedAmountZar') => {
    const series = seriesFor(service);
    const points = pointsFor(service);
    const spec = getBillingSeriesSpec(service, measure);
    const data: BillingChartDataPoint[] = points.map((p) => ({
      period: p.period ?? '—',
      value:
        measure === 'billedAmountZar'
          ? p.billedAmountZar
          : service === 'water'
            ? (p.consumptionKl ?? p.consumption)
            : (p.consumptionKwh ?? p.consumption),
    }));
    const available = Boolean(series?.available && points.length > 0);
    const seriesErr = !series?.available ? (series?.error ?? null) : null;
    return (
      <BillingLineChart
        key={`${service}-${measure}`}
        title={spec.title}
        measure={spec.measureLabel}
        unit={spec.unit}
        data={data}
        available={available}
        classLabel={activeClassLabel}
        note={
          available
            ? null
            : activeBillingClass !== ALL_BILLING_CLASSES && series?.available
              ? `No ${service} ${spec.plainMeasure} records returned for ${suburb ?? '—'} (${activeClassLabel}).`
              : series?.note ??
                `No ${service} ${spec.plainMeasure} series returned for ${suburb ?? '—'}.`
        }
        error={seriesErr}
        onRetry={
          seriesErr && suburb
            ? () => void retryUtilitySeries(suburb, service)
            : undefined
        }
        retrying={serviceRetrying[service]}
        accent={spec.accent}
      />
    );
  };

  const latestValue = (
    service: 'electricity' | 'water',
    measure: 'consumption' | 'billedAmountZar',
  ): string => {
    const points = pointsFor(service);
    const point = points[points.length - 1];
    if (!point) return '—';
    const spec = getBillingSeriesSpec(service, measure);
    const value =
      measure === 'billedAmountZar'
        ? point.billedAmountZar
        : service === 'water'
          ? (point.consumptionKl ?? point.consumption)
          : (point.consumptionKwh ?? point.consumption);
    return formatBillingTooltipValue(value, spec.unit);
  };

  const combinedRows = useMemo(() => {
    const byPeriod = new globalThis.Map<
      string,
      {
        period: string;
        electricityKwh: number | null;
        electricityZar: number | null;
        waterKl: number | null;
        waterZar: number | null;
      }
    >();

    for (const p of pointsFor('electricity')) {
      if (!p.period) continue;
      const existing = byPeriod.get(p.period) ?? {
        period: p.period,
        electricityKwh: null,
        electricityZar: null,
        waterKl: null,
        waterZar: null,
      };
      existing.electricityKwh = p.consumptionKwh ?? p.consumption;
      existing.electricityZar = p.billedAmountZar;
      byPeriod.set(p.period, existing);
    }

    for (const p of pointsFor('water')) {
      if (!p.period) continue;
      const existing = byPeriod.get(p.period) ?? {
        period: p.period,
        electricityKwh: null,
        electricityZar: null,
        waterKl: null,
        waterZar: null,
      };
      existing.waterKl = p.consumptionKl ?? p.consumption;
      existing.waterZar = p.billedAmountZar;
      byPeriod.set(p.period, existing);
    }

    return [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period));
  }, [pointsFor]);

  const handleExportCsv = () => {
    if (!suburb || combinedRows.length === 0) return;
    const slug = suburb.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'suburb';
    const classSlug =
      activeBillingClass === ALL_BILLING_CLASSES
        ? ''
        : `-${activeBillingClass.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
    downloadCsv(
      `${slug}${classSlug}-municipal-billing.csv`,
      [
        'Period',
        'Billing class',
        'Electricity consumption (kWh)',
        'Electricity billed (ZAR)',
        'Water consumption (kL)',
        'Water billed (ZAR)',
      ],
      combinedRows.map((row) => [
        row.period,
        activeClassLabel,
        row.electricityKwh,
        row.electricityZar,
        row.waterKl,
        row.waterZar,
      ]),
    );
  };

  const overallPeriodBounds = useMemo(() => {
    if (combinedRows.length === 0) return null;
    const first = combinedRows[0].period;
    const last = combinedRows[combinedRows.length - 1].period;
    return first === last ? first : `${first} through ${last}`;
  }, [combinedRows]);

  const rightsDisplayLabel =
    layerRights === 'approved'
      ? 'Approved for display'
      : layerRights === 'restricted'
        ? 'Restricted'
        : 'Pending verification';

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden min-h-screen bg-canvas">
      <header className="bg-canvas border-b border-border-default shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center text-sm text-fg-secondary mb-1">
                <span>App</span>
                <span className="w-4 h-4 mx-1">/</span>
                <span>Services</span>
                <span className="w-4 h-4 mx-1">/</span>
                <span>Billing Explorer</span>
              </div>
              <h1 className="text-2xl font-bold text-fg-primary tracking-tight flex items-center gap-2">
                <Banknote className="h-5 w-5 text-primary-500 shrink-0" aria-hidden="true" />
                Municipal Billing Explorer
              </h1>
              <p className="text-sm text-fg-secondary mt-1">
                Suburb-level electricity (kWh) and water (kL) billing time series
                and billed amounts (ZAR){overallPeriodBounds ? `, ${overallPeriodBounds},` : ''} from the City
                of Cape Town Open Data Portal.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                navigate(
                  suburb
                    ? `/app/map?allotmentArea=${encodeURIComponent(suburb)}`
                    : '/app/map',
                )
              }
              className="inline-flex items-center gap-2 rounded-lg border border-border-control bg-canvas px-4 py-2 text-sm font-medium text-fg-primary hover:bg-muted transition-colors min-h-[44px]"
            >
              <Map className="h-4 w-4 mr-2" aria-hidden="true" />
              Open in Map
            </button>
          </div>
        </div>
      </header>

      <div role="region" aria-label="Municipal billing explorer" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          {showArrearsRedirectNotice && (
            <InlineAlert
              variant="info"
              title="Municipal arrears and prepaid data is not yet available"
              onDismiss={handleDismissArrearsNotice}
              dismissLabel="Dismiss redirect notice"
              data-testid="arrears-redirect-notice"
            >
              <p>
                You were redirected from Municipal Arrears &amp; Prepaid because those
                City of Cape Town datasets have not yet been published. Live electricity
                and water billing data is available below.
              </p>
            </InlineAlert>
          )}

          {/* 1. Suburb selection */}
          <section
 className="rounded-xl border border-border-default bg-canvas overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-border-default bg-muted">
              <h2 className="text-sm font-bold text-fg-primary">
                Select suburb
              </h2>
              <p className="text-xs text-fg-secondary mt-0.5">
                Search a Cape Town suburb to load its electricity and water
 billing series.
              </p>
            </div>
            <div ref={pickerContainerRef} className="p-4 space-y-3">
              <div className="relative flex-1 max-w-md">
                <Search
                  className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-fg-secondary pointer-events-none"
                  aria-hidden="true"
                />
                <Input
                  type="text"
                  role="combobox"
                  aria-expanded={isPickerOpen}
                  aria-controls={listboxId}
                  aria-autocomplete="list"
                  placeholder="Search suburbs…"
                  value={searchQuery}
                  onFocus={() => setIsPickerOpen(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsPickerOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setIsPickerOpen(false);
                    }
                  }}
                  className="pl-10 pr-11 min-h-[44px] text-sm"
                  aria-label="Search suburbs"
                />
                {searchQuery.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Clear suburb search"
                    className="absolute right-0 top-1/2 -translate-y-1/2 text-fg-secondary hover:text-fg-primary"
                    onClick={clearSuburb}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
              {isPickerOpen && suburbsLoading && (
                <p className="text-xs text-fg-secondary flex items-center gap-1.5">
                  <span className="animate-spin h-3.5 w-3.5 border-2 border-primary-500 border-t-transparent rounded-full" aria-hidden="true" />
                  Loading suburbs…
                </p>
              )}
              {isPickerOpen && suburbsError && (
                <p className="text-xs text-state-error">
                  {suburbsError}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ml-2 min-h-[44px] text-xs"
                    onClick={() => void fetchSuburbs(trimmedSearchQuery)}
                  >
                    Retry
                  </Button>
                </p>
              )}
              {isPickerOpen &&
                !suburbsLoading &&
                !suburbsError &&
                trimmedSearchQuery.length > 0 &&
                trimmedSearchQuery !== suburb &&
                lastFetchedQuery === trimmedSearchQuery &&
                suburbs.length === 0 && (
                  <p className="text-xs text-fg-secondary">
                    No suburbs match &ldquo;{trimmedSearchQuery}&rdquo;.
                  </p>
                )}
              {isPickerOpen && (
                <div
                  id={listboxId}
                  role="listbox"
                  aria-label="Matching suburbs"
                  className="max-h-60 overflow-y-auto border border-border-default rounded-lg bg-canvas divide-y divide-border-subtle"
                >
                  {suburbs.map((s) => (
                    <Button
                      key={s.suburb}
                      type="button"
                      role="option"
                      aria-selected={suburb === s.suburb}
                      variant="ghost"
                      className="w-full justify-start rounded-none text-left text-sm font-normal text-fg-primary px-3 py-2 min-h-[44px] hover:bg-muted transition-colors"
                      onClick={() => selectSuburb(s.suburb)}
                    >
                      {s.suburb}
                    </Button>
                  ))}
                  {suburbs.length === 0 &&
                    !suburbsLoading &&
                    !suburbsError &&
                    (!trimmedSearchQuery || trimmedSearchQuery === suburb) && (
                      <p className="px-3 py-2 text-xs text-fg-secondary">
                        Type a suburb name to see matches.
                      </p>
                    )}
                </div>
              )}
            </div>
            {suburb && (
              <div className="px-4 py-2 border-t border-border-default bg-canvas">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-fg-primary truncate max-w-[60%]">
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

          {/* 2. Geographic scope & data attribution */}
          <section
            className="rounded-xl border border-border-default bg-canvas overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-border-default bg-muted">
              <h2 className="text-sm font-bold text-fg-primary">
                Geographic scope &amp; data attribution
              </h2>
              <p className="text-xs text-fg-secondary mt-0.5">
                City of Cape Town Open Data Portal suburb and ward boundaries.
              </p>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div className="flex flex-col gap-1">
                  <span className="text-fg-secondary">Data status</span>
                  <span
                    className={`rounded border px-2 py-0.5 font-medium w-fit ${
                      layerRights === 'approved'
                        ? 'border-state-success/30 bg-state-success/10 text-state-success'
                        : 'border-state-error/30 bg-state-error/10 text-state-error'
                    }`}
                  >
                    {rightsDisplayLabel}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-fg-secondary">Supply authority</span>
                  <span
                    data-testid="suburb-supply-authority-chip"
                    data-supply-authority={
                      !suburb || !scopeCleared
                        ? 'NONE'
                        : supplyAuthorityLoading
                          ? 'LOADING'
                          : (supplyAuthoritySummary?.authority ?? 'UNKNOWN')
                    }
                    className={`rounded border px-2 py-0.5 font-medium w-fit ${
                      !suburb || !scopeCleared || supplyAuthorityLoading
                        ? 'border-border-default bg-muted text-fg-secondary'
                        : supplyAuthoritySummary?.authority === 'CCT'
                          ? 'border-state-success/30 bg-state-success/10 text-state-success'
                          : supplyAuthoritySummary?.authority === 'ESKOM'
                            ? 'border-state-warning/30 bg-state-warning/10 text-state-warning'
                            : supplyAuthoritySummary?.authority === 'MIXED'
                              ? 'border-primary-200 bg-primary-50 text-primary-800 dark:border-primary-800 dark:bg-primary-950/40 dark:text-primary-300'
                              : 'border-border-default bg-muted text-fg-secondary'
                    }`}
                  >
                    {!scopeCleared
                      ? 'Scope gated'
                      : !suburb
                        ? 'Select a suburb'
                        : supplyAuthorityLoading
                          ? 'Checking…'
                          : supplyAuthoritySummary?.authority === 'CCT'
                            ? 'CCT (CoCT)'
                            : supplyAuthoritySummary?.authority === 'ESKOM'
                              ? 'Eskom'
                              : supplyAuthoritySummary?.authority === 'MIXED'
                                ? 'Mixed (CCT & Eskom)'
                                : 'Unverified'}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-fg-secondary">Coverage</span>
                  <span className="font-medium text-fg-primary truncate">
                    {layer?.name ?? 'Cape Town suburbs & wards'}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-fg-secondary">Wards on record</span>
                  <span className="font-mono text-fg-primary tabular-nums">
                    {wardsLoaded === null ? '—' : wardsLoaded.toLocaleString()}
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-fg-secondary">Data source</span>
                  <span className="font-medium text-fg-primary truncate">
                    City of Cape Town Open Data Portal
                  </span>
                </div>
              </div>
              {scopeCleared && suburb && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default bg-muted px-3 py-2 text-xs">
                  <div className="min-w-0 text-fg-secondary">
                    <span className="font-medium text-fg-primary">Mapped substations:</span>{' '}
                    {supplyAuthoritySummary && supplyAuthoritySummary.substations.length > 0
                      ? supplyAuthoritySummary.substations
                          .map((s) => (s.voltageLabel ? `${s.name} (${s.voltageLabel})` : s.name))
                          .join(', ')
                      : 'Inspect nearest mapped substations on the spatial map.'}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-[44px] text-xs shrink-0"
                    onClick={() => navigate(`/app/map?suburb=${encodeURIComponent(suburb)}`)}
                  >
                    <Map className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                    View Substations on Map
                  </Button>
                </div>
              )}
              {!scopeCleared && (
                <div className="bg-state-error/10 border border-state-error/30 rounded-lg p-3">
                  <p className="text-state-error font-medium text-sm">
                    Suburb boundary data not cleared for display
                  </p>
                  <p className="text-xs text-fg-secondary mt-1">
                    Billing charts remain unavailable until City of Cape Town Open Data Portal
                    suburb boundary rights are verified for display.
                  </p>
                </div>
              )}
              {scopeCleared && (
                <p className="text-xs text-fg-secondary">
                  Suburb and ward boundaries are verified from the City of Cape Town Open Data
                  Portal. Unavailable months render as dashes with no estimated values.
                </p>
              )}
            </div>
          </section>

          {/* 3. Time-series charts & table */}
          {!scopeCleared ? (
            <section className="rounded-xl border border-border-default bg-canvas overflow-hidden">
              <div className="px-4 py-3 border-b border-border-default bg-muted">
                <h2 className="text-sm font-bold text-fg-primary">
                  Billing time series
                </h2>
              </div>
              <div className="p-6 text-center">
                <AlertCircle className="mx-auto h-6 w-6 text-state-error mb-2" aria-hidden="true" />
                <p className="text-sm text-fg-primary">
                  Billing charts disabled — geographic scope not cleared.
                </p>
              </div>
            </section>
          ) : suburb ? (
            <div className="space-y-4">
              {/* Toolbar: View toggle & CSV export */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-fg-primary">
                    {suburb} — Monthly billing series
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    Electricity consumption (kWh), water consumption (kL), and billed amounts (ZAR).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {availableBillingClasses.length > 0 && (
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="billing-class-filter"
                        className="text-xs font-medium text-fg-secondary whitespace-nowrap"
                      >
                        Billing class
                      </label>
                      <select
                        id="billing-class-filter"
                        aria-label="Billing class"
                        value={activeBillingClass}
                        onChange={(e) => setSelectedBillingClass(e.target.value)}
                        className="min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-xs font-medium text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                      >
                        <option value={ALL_BILLING_CLASSES}>All classes</option>
                        {availableBillingClasses.map((cls) => (
                          <option key={cls} value={cls}>
                            {cls}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div
                    role="group"
                    aria-label="Billing view mode"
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
                    disabled={seriesLoading || combinedRows.length === 0}
                    onClick={handleExportCsv}
                  >
                    <Download className="h-4 w-4 mr-1.5" aria-hidden="true" />
                    Export CSV
                  </Button>
                </div>
              </div>

              {seriesLoading ? (
                <div
                  role="status"
                  aria-busy="true"
                  aria-label={`Loading billing time series for ${suburb}`}
                  className="space-y-4"
                >
                  <p className="text-xs text-fg-secondary">
                    Loading electricity and water billing series for {suburb}…
                  </p>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {[0, 1, 2, 3].map((idx) => (
                      <section
                        key={idx}
                        className="rounded-xl border border-border-default bg-canvas overflow-hidden p-4 space-y-3"
                      >
                        <Skeleton className="h-5 w-44 bg-muted" />
                        <Skeleton className="h-3 w-56 bg-muted" />
                        <Skeleton className="h-[220px] w-full bg-muted" />
                      </section>
                    ))}
                  </div>
                </div>
              ) : seriesError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-state-error/30 bg-state-error/10 p-6 text-center"
                >
                  <AlertCircle className="mx-auto h-6 w-6 text-state-error mb-2" aria-hidden="true" />
                  <p className="text-sm font-medium text-state-error">
                    Failed to load municipal billing series for {suburb}
                  </p>
                  <p className="text-xs text-fg-secondary mt-1">{seriesError}</p>
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-4 min-h-[44px]"
                    onClick={() => void loadBillingSeries(suburb)}
                  >
                    <RefreshCw className="h-4 w-4 mr-1.5" aria-hidden="true" />
                    Retry
                  </Button>
                </div>
              ) : (
                <>
                  {activeRedactedQuantityCount > 0 && (
                    <div
                      role="note"
                      data-testid="redacted-quantity-note"
                      className="flex items-start gap-2.5 rounded-xl border border-border-default bg-muted px-4 py-3 text-xs text-fg-secondary"
                    >
                      <Info
                        className="h-4 w-4 text-primary-500 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <p className="min-w-0 whitespace-normal break-words">
                        <span className="font-medium text-fg-primary">
                          Suppressed consumption quantities:
                        </span>{' '}
                        City of Cape Town suppresses (&ldquo;*&rdquo;) small-cell consumption
                        quantities to protect account privacy (
                        {activeRedactedQuantityCount.toLocaleString()}{' '}
                        {activeRedactedQuantityCount === 1
                          ? 'suppressed entry'
                          : 'suppressed entries'}{' '}
                        in this view). Suppressed values display as &ldquo;&mdash;&rdquo; and are
                        never estimated.
                      </p>
                    </div>
                  )}

                  {/* Latest KPI summary strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-border-default bg-canvas p-4">
                      <div className="text-xs text-fg-secondary uppercase tracking-wider">
                        Latest electricity
                      </div>
                      <div className="mt-1 text-lg font-mono font-bold text-fg-primary tabular-nums">
                        {latestValue('electricity', 'consumption')}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-default bg-canvas p-4">
                      <div className="text-xs text-fg-secondary uppercase tracking-wider">
                        Latest electricity billed
                      </div>
                      <div className="mt-1 text-lg font-mono font-bold text-fg-primary tabular-nums">
                        {latestValue('electricity', 'billedAmountZar')}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-default bg-canvas p-4">
                      <div className="text-xs text-fg-secondary uppercase tracking-wider">
                        Latest water
                      </div>
                      <div className="mt-1 text-lg font-mono font-bold text-fg-primary tabular-nums">
                        {latestValue('water', 'consumption')}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-default bg-canvas p-4">
                      <div className="text-xs text-fg-secondary uppercase tracking-wider">
                        Latest water billed
                      </div>
                      <div className="mt-1 text-lg font-mono font-bold text-fg-primary tabular-nums">
                        {latestValue('water', 'billedAmountZar')}
                      </div>
                    </div>
                  </div>

                  {viewMode === 'chart' ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {panel('electricity', 'consumption')}
                      {panel('electricity', 'billedAmountZar')}
                      {panel('water', 'consumption')}
                      {panel('water', 'billedAmountZar')}
                    </div>
                  ) : (
                    <section className="rounded-xl border border-border-default bg-canvas overflow-hidden">
                      <div className="px-4 py-3 border-b border-border-default bg-muted">
                        <h3 className="text-sm font-bold text-fg-primary">
                          {suburb} — Monthly billing table ({activeClassLabel})
                        </h3>
                        <p className="text-xs text-fg-secondary">
                          Electricity (kWh / ZAR) and water (kL / ZAR) monthly billing records for{' '}
                          {activeClassLabel.toLowerCase()}.
                        </p>
                      </div>
                      <div className="p-4 overflow-x-auto">
                        {combinedRows.length === 0 ? (
                          <p className="text-sm text-fg-secondary text-center py-6">
                            No billing rows returned for {suburb} ({activeClassLabel}).
                          </p>
                        ) : (
                          <Table>
                            <TableCaption className="sr-only">
                              Monthly electricity and water billing records for {suburb} (
                              {activeClassLabel})
                            </TableCaption>
                            <TableHeader>
                              <TableRow>
                                <TableHead>Period</TableHead>
                                <TableHead className="text-right">Electricity (kWh)</TableHead>
                                <TableHead className="text-right">Electricity billed (ZAR)</TableHead>
                                <TableHead className="text-right">Water (kL)</TableHead>
                                <TableHead className="text-right">Water billed (ZAR)</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {combinedRows.map((row) => (
                                <TableRow key={row.period}>
                                  <TableCell className="font-mono text-sm text-fg-primary">
                                    {row.period}
                                  </TableCell>
                                  <TableCell className="font-mono text-sm tabular-nums text-right">
                                    {formatBillingValue(row.electricityKwh, 'kWh')}
                                  </TableCell>
                                  <TableCell className="font-mono text-sm tabular-nums text-right">
                                    {formatBillingValue(row.electricityZar, 'ZAR')}
                                  </TableCell>
                                  <TableCell className="font-mono text-sm tabular-nums text-right">
                                    {formatBillingValue(row.waterKl, 'kL')}
                                  </TableCell>
                                  <TableCell className="font-mono text-sm tabular-nums text-right">
                                    {formatBillingValue(row.waterZar, 'ZAR')}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        )}
                      </div>
                    </section>
                  )}
                </>
              )}
            </div>
          ) : (
            <section className="rounded-xl border border-border-default bg-canvas overflow-hidden">
              <div className="px-4 py-3 border-b border-border-default bg-muted">
                <h2 className="text-sm font-bold text-fg-primary">
                  Billing time series
                </h2>
              </div>
              <div className="p-6 text-center">
                <Info className="mx-auto h-6 w-6 text-fg-secondary mb-2" aria-hidden="true" />
                <p className="text-sm text-fg-primary">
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
