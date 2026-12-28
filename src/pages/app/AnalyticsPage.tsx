/**
 * ============================================================
 * FILE: src/pages/app/AnalyticsPage.tsx
 * PURPOSE:
 *   Live Cape Town GV2025 suburb analytics dashboard, multi-suburb
 *   comparison workbench, client-side Turf Spatial Query Workbench,
 *   and gated BigQuery Spatial SQL Studio mounted at /app/analytics.
 *
 * RESPONSIBILITIES:
 *   - Query GET /api/suburbs/summary, GET /api/suburbs, and GET /api/suburbs/choropleth
 *   - Render live metro KPIs, multi-suburb comparison cards, accessible Recharts charts,
 *     and a lazy-loaded choropleth view with graceful 503 chart-only fallback
 *   - Export verified CSV, JSON, and GeoJSON packs with CoCT attribution & provenanceBadge
 *   - Ground Gemini AI Market Reports in live GV2025 suburb roll summaries
 *   - Lazy-load SpatialQueryWorkbench for real browser-side Turf spatial analysis
 *   - Gate BigQuery Spatial SQL Studio behind explicit configuration checks without
 *     auto-running simulated rows on tab load
 *
 * ARCHITECTURE ROLE:
 *   Primary authenticated analytics route under /app/analytics.
 *   Preserves SuburbTermsOfUseBanner, CoCT attribution footer, and per-row provenanceBadge.
 *
 * KEY ELEMENTS:
 *   - AnalyticsPage component (named & default export)
 *   - renderZoningPieShape, renderPropertyTypeBarShape, renderSubAreaPriceBarShape
 *   - Lazy-loaded SuburbChoroplethPreview & SpatialQueryWorkbench chunks
 *
 * DEPENDENCIES:
 *   - react (lazy, Suspense, useState, useEffect, useMemo, useCallback)
 *   - recharts (AreaChart, BarChart, PieChart, Sector, Rectangle, ResponsiveContainer)
 *   - @/lib/chartTheme (semantic --chart-* CSS tokens)
 *   - @/components/suburb (SuburbTermsOfUseBanner, COCT_OPEN_DATA_TERMS_URL)
 *   - @/hooks/useSuburbDirectory (useSuburbDirectory)
 *   - @/utils/suburbAnalyticsExport, @/utils/blobDownload, @/utils/formatters
 *   - @/services/geminiService
 *
 * DATA FLOW:
 *   Input:  Live responses from /api/suburbs/summary, /api/suburbs, /api/suburbs/choropleth,
 *           and /api/analytics/bigquery/status
 *   Output: Interactive GV2025 charts, choropleth, comparison cards, downloads, AI brief,
 *           and browser-side spatial workbench artifacts
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Migrated /app/analytics from static regional seed fixtures, simulated
 *     Python terminal output, and auto-running BigQuery mocks to live CoCT GV2025 suburb
 *     analytics, a lazy-loaded browser Turf Spatial Query Workbench, real CSV/JSON/GeoJSON
 *     exports, and a gated BigQuery enterprise studio.
 *
 * AI AGENT NOTES:
 *   - Keep heavy Turf spatial computation inside lazy-loaded SpatialQueryWorkbench.
 *   - Never add hardcoded hex literals (enforced by chartTheme.unit.test.ts).
 *   - Keep renderZoningPieShape, renderPropertyTypeBarShape, renderSubAreaPriceBarShape
 *     exported for AnalyticsPage.chartShapes.unit.test.tsx.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useProfile } from '@/contexts/useProfile';
import { downloadBlob } from '@/utils/blobDownload';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Sector,
  Rectangle,
  ResponsiveContainer,
  type PieSectorShapeProps,
  type BarShapeProps,
} from 'recharts';
import {
  CHART_AXIS_TICK,
  CHART_COLORS,
  CHART_GRID_PROPS,
  CHART_SERIES_PALETTE,
  CHART_TOOLTIP_CONTENT_STYLE,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
} from '@/lib/chartTheme';
import {
  TrendingUp,
  Info,
  Download,
  Sparkles,
  Coins,
  Scaling,
  Activity,
  ArrowUpRight,
  ArrowDownRight,
  Loader2,
  Play,
  Compass,
  Database,
  Lock,
  RefreshCw,
  Search,
  Plus,
  X,
  FileJson,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/useToast';
import {
  SuburbTermsOfUseBanner,
  COCT_OPEN_DATA_TERMS_URL,
  readSuburbTermsAcknowledged,
} from '@/components/suburb/SuburbTermsOfUseModal';
import { useSuburbDirectory } from '@/hooks/useSuburbDirectory';
import { geminiService } from '@/services/geminiService';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { formatZar } from '@/utils/formatters';
import {
  buildBigQueryResultsCsv,
  buildSuburbAnalyticsCsv,
  buildSuburbAnalyticsGeoJson,
  buildSuburbAnalyticsJson,
  COCT_DEFAULT_ATTRIBUTION,
} from '@/utils/suburbAnalyticsExport';
import type {
  SuburbChoroplethMetric,
  SuburbChoroplethResponse,
  SuburbListItem,
  SuburbSummaryResponse,
} from '@/types/suburb';

const SpatialQueryWorkbench = lazy(
  () => import('@/components/analytics/SpatialQueryWorkbench'),
);
const SuburbChoroplethPreview = lazy(
  () => import('@/components/analytics/SuburbChoroplethPreview'),
);

// Preserved Recharts 3.x custom shape renderers (verified by AnalyticsPage.chartShapes.unit.test.tsx)
export const renderZoningPieShape = (props: PieSectorShapeProps) => (
  <Sector {...props} fill={props.payload?.color ?? props.fill} />
);

export const renderPropertyTypeBarShape = (props: BarShapeProps) => (
  <Rectangle {...props} fill={props.payload?.color ?? props.fill} />
);

export const renderSubAreaPriceBarShape = (props: BarShapeProps) => (
  <Rectangle {...props} fill={props.index === 0 ? CHART_COLORS.series2 : CHART_COLORS.series1} />
);

const ST_SQL_TEMPLATES = [
  {
    id: 'cape_town_pois',
    title: 'Cape Town POI Count (Schools & Hospitals)',
    defaultLimit: 50,
    sql: `SELECT\n  osm_id,\n  name,\n  amenity,\n  ST_ASTEXT(geometry) AS geom\nFROM \`bigquery-public-data.geo_openstreetmap.planet_features\`\nWHERE amenity IN ('school', 'hospital')\n  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 30000)\nLIMIT @limit`,
  },
  {
    id: 'cbd_building_footprints',
    title: 'High-density Building Footprints (CBD)',
    defaultLimit: 50,
    sql: `SELECT\n  osm_id,\n  name,\n  building,\n  ST_AREA(geometry) AS area_sqm,\n  ST_ASTEXT(geometry) AS geom\nFROM \`bigquery-public-data.geo_openstreetmap.planet_features\`\nWHERE building IS NOT NULL\n  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 10000)\nORDER BY area_sqm DESC\nLIMIT @limit`,
  },
  {
    id: 'main_roads_transit',
    title: 'Main Roads & Transit Networks',
    defaultLimit: 100,
    sql: `SELECT\n  osm_id,\n  name,\n  highway,\n  ST_ASTEXT(geometry) AS geom\nFROM \`bigquery-public-data.geo_openstreetmap.planet_features\`\nWHERE highway IN ('motorway', 'primary', 'secondary')\n  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 30000)\nLIMIT @limit`,
  },
  {
    id: 'commercial_retail_zones',
    title: 'Commercial Retail Zone Points',
    defaultLimit: 50,
    sql: `SELECT\n  osm_id,\n  name,\n  building,\n  shop,\n  ST_ASTEXT(geometry) AS geom\nFROM \`bigquery-public-data.geo_openstreetmap.planet_features\`\nWHERE shop IS NOT NULL\n  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 30000)\nLIMIT @limit`,
  },
] as const;

export interface AnalyticsPageProps {
  /** Optional preloaded summary for SSR/unit-test rendering; defaults to live GET /api/suburbs/summary. */
  initialSummary?: SuburbSummaryResponse | null;
  /** Optional preloaded suburbs for SSR/unit-test rendering; defaults to live GET /api/suburbs. */
  initialSuburbs?: SuburbListItem[];
  /** Optional preloaded choropleth for SSR/unit-test rendering; defaults to live GET /api/suburbs/choropleth. */
  initialChoropleth?: SuburbChoroplethResponse | null;
  /** Optional preloaded choropleth-unavailable notice for tests. */
  initialChoroplethUnavailable?: string | null;
  /** Optional preloaded error state for tests. */
  initialError?: string | null;
}

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  initialSummary = null,
  initialSuburbs,
  initialChoropleth = null,
  initialChoroplethUnavailable = null,
  initialError = null,
}) => {
  useRouteMeta({ title: 'Suburb Analytics & Spatial Workbench — CapeWise GIS' });
  const { toast } = useToast();
  const { profile } = useProfile();

  const [activeTab, setActiveTab] = useState<'market' | 'workbench' | 'bigquery'>('market');
  const [isBannerDismissed, setIsBannerDismissed] = useState<boolean>(() =>
    readSuburbTermsAcknowledged(),
  );

  // ----------------------------------------------------
  // Live GV2025 Suburb Summary State
  // ----------------------------------------------------
  const [summary, setSummary] = useState<SuburbSummaryResponse | null>(initialSummary);
  const [isSummaryLoading, setIsSummaryLoading] = useState<boolean>(
    initialSummary === null && initialError === null,
  );
  const [summaryError, setSummaryError] = useState<string | null>(initialError);
  const [summaryReloadNonce, setSummaryReloadNonce] = useState<number>(0);

  // Live searchable suburb directory (GET /api/suburbs)
  const directory = useSuburbDirectory({
    initialSortBy: 'medianValueZar',
    initialSortDir: 'desc',
    pageSize: 20,
    enabled: initialSuburbs === undefined,
  });

  const directorySuburbs = initialSuburbs ?? directory.suburbs;

  // Multi-suburb comparison state (up to 4 pinned suburbs)
  const [comparedSuburbs, setComparedSuburbs] = useState<SuburbListItem[]>(() =>
    initialSuburbs ? initialSuburbs.slice(0, 3) : [],
  );

  // ----------------------------------------------------
  // Live Choropleth State (GET /api/suburbs/choropleth)
  // ----------------------------------------------------
  const [choroplethMetric, setChoroplethMetric] =
    useState<SuburbChoroplethMetric>('medianValueZar');
  const [choropleth, setChoropleth] = useState<SuburbChoroplethResponse | null>(initialChoropleth);
  const [isChoroplethLoading, setIsChoroplethLoading] = useState<boolean>(false);
  const [choroplethUnavailable, setChoroplethUnavailable] = useState<string | null>(
    initialChoroplethUnavailable,
  );

  // ----------------------------------------------------
  // Grounded Gemini AI Market Report State
  // ----------------------------------------------------
  const [aiReport, setAiReport] = useState<string>('');
  const [isGeneratingAi, setIsGeneratingAi] = useState<boolean>(false);

  // ----------------------------------------------------
  // BigQuery Spatial SQL Studio State (Gated, never auto-runs)
  // ----------------------------------------------------
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('cape_town_pois');
  const [bqLimit, setBqLimit] = useState<number>(50);
  const [bqStatus, setBqStatus] = useState<'unknown' | 'configured' | 'unconfigured'>('unknown');
  const [bqRows, setBqRows] = useState<Array<Record<string, unknown>>>([]);
  const [isBqRunning, setIsBqRunning] = useState<boolean>(false);
  const [bqError, setBqError] = useState<string | null>(null);
  const [bqRunMeta, setBqRunMeta] = useState<{
    simulated: boolean;
    templateId: string;
    message: string;
  } | null>(null);

  // Fetch live GET /api/suburbs/summary
  useEffect(() => {
    if (initialSummary !== null && summaryReloadNonce === 0) return;
    if (initialError !== null && summaryReloadNonce === 0) return;

    const controller = new AbortController();
    const loadSummary = async () => {
      setIsSummaryLoading(true);
      setSummaryError(null);
      try {
        const res = await fetch('/api/suburbs/summary', { signal: controller.signal });
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          const detail =
            typeof payload?.detail === 'string'
              ? payload.detail
              : `Suburb valuation summary unavailable (HTTP ${res.status}).`;
          throw new Error(detail);
        }
        const data = (await res.json()) as SuburbSummaryResponse;
        if (controller.signal.aborted) return;
        setSummary(data);
        setComparedSuburbs((prev) =>
          prev.length > 0
            ? prev
            : Array.isArray(data.topByMedianValue)
              ? data.topByMedianValue.slice(0, 3)
              : [],
        );
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (controller.signal.aborted) return;
        setSummaryError(
          err instanceof Error
            ? err.message
            : 'Unable to load live City of Cape Town GV2025 suburb summary.',
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsSummaryLoading(false);
        }
      }
    };

    void loadSummary();
    return () => controller.abort();
  }, [initialSummary, initialError, summaryReloadNonce]);

  // Fetch live GET /api/suburbs/choropleth?metric=...
  useEffect(() => {
    if (initialChoropleth !== null && choroplethMetric === initialChoropleth.metric) return;
    if (initialChoroplethUnavailable !== null) return;

    const controller = new AbortController();
    const loadChoropleth = async () => {
      setIsChoroplethLoading(true);
      try {
        const res = await fetch(
          `/api/suburbs/choropleth?metric=${encodeURIComponent(choroplethMetric)}`,
          { signal: controller.signal },
        );
        if (res.status === 503) {
          if (!controller.signal.aborted) {
            setChoropleth(null);
            setChoroplethUnavailable(
              'Suburb boundary polygons are not built on this environment (HTTP 503). Displaying chart and table analytics in chart-only mode.',
            );
          }
          return;
        }
        if (!res.ok) {
          if (!controller.signal.aborted) {
            setChoropleth(null);
            setChoroplethUnavailable(
              `Choropleth polygons temporarily unavailable (HTTP ${res.status}). Displaying chart-only mode.`,
            );
          }
          return;
        }
        const data = (await res.json()) as SuburbChoroplethResponse;
        if (!controller.signal.aborted) {
          setChoropleth(data);
          setChoroplethUnavailable(null);
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setChoropleth(null);
          setChoroplethUnavailable(
            'Choropleth polygons could not be loaded. Displaying chart and table analytics.',
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsChoroplethLoading(false);
        }
      }
    };

    void loadChoropleth();
    return () => controller.abort();
  }, [choroplethMetric, initialChoropleth, initialChoroplethUnavailable]);

  // Check BigQuery configuration status when opening the BigQuery tab (never auto-runs SQL)
  useEffect(() => {
    if (activeTab !== 'bigquery' || bqStatus !== 'unknown') return;
    const controller = new AbortController();
    const checkStatus = async () => {
      try {
        const res = await fetch('/api/analytics/bigquery/status', {
          signal: controller.signal,
        });
        if (!res.ok) {
          if (!controller.signal.aborted) setBqStatus('unconfigured');
          return;
        }
        const data = (await res.json()) as { configured?: boolean };
        if (!controller.signal.aborted) {
          setBqStatus(data.configured ? 'configured' : 'unconfigured');
        }
      } catch {
        if (!controller.signal.aborted) setBqStatus('unconfigured');
      }
    };
    void checkStatus();
    return () => controller.abort();
  }, [activeTab, bqStatus]);

  // Known suburbs lookup for click-to-compare from choropleth or directory
  const knownSuburbsByName = useMemo(() => {
    const map = new Map<string, SuburbListItem>();
    for (const item of directorySuburbs) map.set(item.suburb, item);
    if (summary) {
      for (const item of summary.topByMedianValue) map.set(item.suburb, item);
      for (const item of summary.topMovers) map.set(item.suburb, item);
      for (const item of summary.topByZarPerSqm) map.set(item.suburb, item);
    }
    return map;
  }, [directorySuburbs, summary]);

  const handleToggleCompare = useCallback(
    (suburbOrName: SuburbListItem | string) => {
      const targetName = typeof suburbOrName === 'string' ? suburbOrName : suburbOrName.suburb;
      setComparedSuburbs((prev) => {
        if (prev.some((s) => s.suburb === targetName)) {
          return prev.filter((s) => s.suburb !== targetName);
        }
        let item: SuburbListItem | undefined =
          typeof suburbOrName === 'string' ? knownSuburbsByName.get(targetName) : suburbOrName;

        if (!item && choropleth) {
          const hit = choropleth.features.find((f) => f.properties.suburb === targetName);
          if (hit) {
            item = {
              suburb: hit.properties.suburb,
              medianValueZar: hit.properties.medianValueZar ?? null,
              zarPerSqm: hit.properties.zarPerSqm ?? null,
              propertyCount: hit.properties.propertyCount ?? 0,
              valueChangePct: hit.properties.valueChangePct ?? null,
              provenanceBadge:
                hit.properties.provenanceBadge ??
                'CCT Open Data Portal — municipal valuation roll GV2025',
            };
          }
        }

        if (!item) return prev;
        if (prev.length >= 4) {
          return [...prev.slice(1), item];
        }
        return [...prev, item];
      });
    },
    [knownSuburbsByName, choropleth],
  );

  // Chart datasets derived purely from live GET /api/suburbs/summary
  const bandChartData = useMemo(() => {
    if (!summary) return [];
    return summary.valuationBands.map((band, idx) => ({
      name: band.label,
      suburbCount: band.suburbCount,
      propertyCount: band.propertyCount,
      percentage: band.sharePct,
      color: CHART_SERIES_PALETTE[idx % CHART_SERIES_PALETTE.length],
    }));
  }, [summary]);

  const topMoversChartData = useMemo(() => {
    if (!summary) return [];
    return summary.topMovers.slice(0, 8).map((s, idx) => ({
      name: s.suburb,
      value: s.valueChangePct ?? 0,
      medianValueZar: s.medianValueZar,
      color: CHART_SERIES_PALETTE[idx % CHART_SERIES_PALETTE.length],
    }));
  }, [summary]);

  const topMedianChartData = useMemo(() => {
    if (!summary) return [];
    return summary.topByMedianValue.slice(0, 8).map((s) => ({
      name: s.suburb,
      value: s.medianValueZar ?? 0,
    }));
  }, [summary]);

  // Export handlers (CSV, JSON, GeoJSON) using downloadBlob
  const exportSuburbRows = useMemo<SuburbListItem[]>(() => {
    if (comparedSuburbs.length > 0) return comparedSuburbs;
    if (directorySuburbs.length > 0) return directorySuburbs;
    return summary?.topByMedianValue ?? [];
  }, [comparedSuburbs, directorySuburbs, summary]);

  const handleExportCsv = () => {
    const csv = buildSuburbAnalyticsCsv(
      exportSuburbRows,
      summary?.provenance.source ?? COCT_DEFAULT_ATTRIBUTION,
    );
    downloadBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      'capewise_gv2025_suburb_analytics.csv',
    );
  };

  const handleExportJson = () => {
    const json = buildSuburbAnalyticsJson(
      exportSuburbRows,
      summary,
      summary?.provenance.source ?? COCT_DEFAULT_ATTRIBUTION,
    );
    downloadBlob(
      new Blob([json], { type: 'application/json;charset=utf-8' }),
      'capewise_gv2025_suburb_analytics.json',
    );
  };

  const handleExportGeoJson = () => {
    if (!choropleth) return;
    const filterSet =
      comparedSuburbs.length > 0
        ? new Set(comparedSuburbs.map((s) => s.suburb))
        : undefined;
    const geojson = buildSuburbAnalyticsGeoJson(choropleth, filterSet);
    downloadBlob(
      new Blob([geojson], { type: 'application/geo+json;charset=utf-8' }),
      'capewise_gv2025_suburbs.geojson',
    );
  };

  // Grounded Gemini AI Market Report (live GV2025 roll + selected suburbs)
  const handleGenerateAiReport = async () => {
    if (!summary) return;
    setIsGeneratingAi(true);
    setAiReport('');
    try {
      const payload = {
        source: summary.provenance.source,
        metroKpis: summary.kpis,
        valuationBands: summary.valuationBands,
        comparedSuburbs: comparedSuburbs.map((s) => ({
          suburb: s.suburb,
          medianValueZar: s.medianValueZar,
          zarPerSqm: s.zarPerSqm,
          valueChangePct: s.valueChangePct,
          propertyCount: s.propertyCount,
        })),
        topMovers: summary.topMovers.slice(0, 5).map((s) => ({
          suburb: s.suburb,
          valueChangePct: s.valueChangePct,
          medianValueZar: s.medianValueZar,
        })),
      };

      const prompt = [
        'You are a senior urban economist specializing in Cape Town, South Africa.',
        'Analyze this live City of Cape Town GV2025 municipal valuation roll summary and selected suburb benchmark data:',
        JSON.stringify(payload),
        'Write a concise executive intelligence brief covering:',
        '1. **Metro Valuation Snapshot**: Interpret the GV2025 median valuation, ZAR/m², and percentile spread.',
        '2. **Selected Suburb Comparison**: Compare the pinned suburbs on median value, space rate (ZAR/m²), and GV2022→GV2025 growth.',
        '3. **Growth Movers & Affordability Bands**: Highlight notable appreciation corridors and distribution skew.',
        '4. **Data Caveats**: Note that figures reflect published CoCT GV2025 municipal roll schedules provided as-is rather than live Deeds transfers.',
      ].join('\n\n');

      const result = await geminiService.generateText(prompt);
      setAiReport(
        result ||
          'Unable to generate AI insights right now. Verify your Gemini API configuration in Settings.',
      );
    } catch (err: unknown) {
      setAiReport(
        `Error connecting to Gemini API proxy: ${err instanceof Error ? err.message : 'Unknown error'}`,
      );
    } finally {
      setIsGeneratingAi(false);
    }
  };

  // BigQuery execution handler (explicit user click only)
  const activeSqlTemplate =
    ST_SQL_TEMPLATES.find((tmpl) => tmpl.id === selectedTemplateId) ?? ST_SQL_TEMPLATES[0];

  const handleRunBqQuery = async (templateIdOverride?: string, limitOverride?: number) => {
    const targetTemplateId = templateIdOverride ?? selectedTemplateId;
    const clampedLimit = Math.min(100, Math.max(1, Math.trunc(limitOverride ?? bqLimit)));
    setIsBqRunning(true);
    setBqError(null);
    setBqRunMeta(null);
    try {
      const response = await fetch('/api/analytics/bigquery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: targetTemplateId,
          params: { limit: clampedLimit },
        }),
      });
      const data = await response.json();
      if (response.ok) {
        setBqRows(Array.isArray(data.rows) ? data.rows : []);
        setBqRunMeta({
          simulated: Boolean(data.simulated),
          templateId: targetTemplateId,
          message:
            typeof data.message === 'string'
              ? data.message
              : data.simulated
                ? 'Showing labeled sample preview rows because BigQuery credentials are not configured.'
                : 'Executed live allowlisted BigQuery job.',
        });
        if (data.credentialsMissing) {
          setBqStatus('unconfigured');
        }
      } else {
        setBqError(data.error || 'Failed to execute BigQuery template.');
      }
    } catch (err: unknown) {
      setBqError(err instanceof Error ? err.message : 'An unexpected network error occurred.');
    } finally {
      setIsBqRunning(false);
    }
  };

  const handleExportBqCsv = () => {
    if (bqRows.length === 0) return;
    const csv = buildBigQueryResultsCsv(
      bqRows,
      bqRunMeta?.templateId ?? selectedTemplateId,
      Boolean(bqRunMeta?.simulated),
    );
    downloadBlob(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `capewise_bigquery_${bqRunMeta?.templateId ?? selectedTemplateId}.csv`,
    );
  };

  const handleRetryAll = () => {
    setSummaryReloadNonce((n) => n + 1);
    directory.refetch();
  };

  return (
    <div id="analytics-page" className="flex-1 overflow-y-auto bg-surface-50 p-6 font-sans">
      <div className="max-w-7xl mx-auto space-y-6 pb-12">
        {/* Header Block */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-surface-200 pb-5">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="bg-primary-50 text-primary-700 text-xs font-mono py-1 px-2.5 rounded-sm uppercase tracking-wider font-semibold">
                Live GV2025 Roll Analytics
              </span>
              <span className="text-state-success bg-state-success-bg border border-state-success-border text-[10px] font-mono py-0.5 px-2 rounded-sm font-bold">
                CoCT Open Data Portal
              </span>
            </div>
            <h1 className="text-3xl font-extrabold text-surface-900 tracking-tight mt-1 font-display">
              Cape Town Suburb Analytics &amp; Spatial Workbench
            </h1>
            <p className="text-surface-600 mt-0.5 text-sm">
              Benchmark live GV2025 suburb valuations, compare multi-suburb growth, and run real browser-side Turf spatial queries.
            </p>
          </div>

          {/* Export Pack Actions */}
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              id="export-analytics-csv-btn"
              type="button"
              variant="outline"
              size="sm"
              disabled={exportSuburbRows.length === 0}
              onClick={handleExportCsv}
              className="min-h-[44px] text-xs flex items-center gap-1.5"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </Button>
            <Button
              id="export-analytics-json-btn"
              type="button"
              variant="outline"
              size="sm"
              disabled={exportSuburbRows.length === 0 && !summary}
              onClick={handleExportJson}
              className="min-h-[44px] text-xs flex items-center gap-1.5"
            >
              <FileJson className="h-4 w-4" aria-hidden="true" />
              Export JSON
            </Button>
            <Button
              id="export-analytics-geojson-btn"
              type="button"
              variant="outline"
              size="sm"
              disabled={!choropleth}
              onClick={handleExportGeoJson}
              className="min-h-[44px] text-xs flex items-center gap-1.5"
              title={
                choropleth
                  ? 'Download suburb boundary polygons with GV2025 metrics and CoCT attribution'
                  : 'GeoJSON export requires built suburb choropleth polygons'
              }
            >
              <Layers className="h-4 w-4" aria-hidden="true" />
              Export GeoJSON
            </Button>
          </div>
        </header>

        {/* Inline Dismissible CoCT Open Data Provenance Banner */}
        {!isBannerDismissed && (
          <SuburbTermsOfUseBanner onDismiss={() => setIsBannerDismissed(true)} />
        )}

        {/* Navigation Tabs */}
        <Tabs
          value={activeTab}
          activationMode="manual"
          onValueChange={(value) => {
            setActiveTab(value as 'market' | 'workbench' | 'bigquery');
          }}
          className="space-y-6"
        >
          <TabsList variant="underline" aria-label="Analytics views" className="shrink-0 gap-6">
            <TabsTrigger
              variant="underline"
              value="market"
              id="tab-market-analytics"
              className="px-5 py-3 font-semibold text-sm font-sans data-[state=active]:font-bold"
            >
              <TrendingUp aria-hidden="true" className="w-4 h-4" />
              Suburb Market Intelligence
            </TabsTrigger>
            <TabsTrigger
              variant="underline"
              value="workbench"
              id="tab-spatial-workbench"
              className="px-5 py-3 font-semibold text-sm font-sans data-[state=active]:font-bold"
            >
              <Compass aria-hidden="true" className="w-4 h-4 text-primary-600" />
              Spatial Query Workbench
            </TabsTrigger>
            <TabsTrigger
              variant="underline"
              value="bigquery"
              id="tab-bigquery-sql"
              className="px-5 py-3 font-semibold text-sm font-sans data-[state=active]:font-bold"
            >
              <Database aria-hidden="true" className="w-4 h-4 text-primary-600" />
              BigQuery Spatial SQL Studio
            </TabsTrigger>
          </TabsList>

          {/* ========================================================== */}
          {/* TAB 1: LIVE GV2025 SUBURB MARKET INTELLIGENCE              */}
          {/* ========================================================== */}
          <TabsContent value="market" className="mt-0 space-y-6">
            {summaryError && (
              <InlineAlert variant="error" className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <strong className="font-bold">Live valuation roll unavailable: </strong>
                  <span>{summaryError}</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleRetryAll}
                  className="min-h-[44px] text-xs flex items-center gap-1.5"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry Live Fetch
                </Button>
              </InlineAlert>
            )}

            {/* Metro KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {isSummaryLoading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm min-h-[124px] flex flex-col justify-between"
                  >
                    <div className="h-3 bg-surface-200 rounded w-1/2" />
                    <div className="h-7 bg-surface-200 rounded w-2/3 mt-4" />
                    <div className="h-3 bg-surface-100 rounded w-3/4 mt-2" />
                  </div>
                ))
              ) : summary ? (
                <>
                  <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-surface-600 font-semibold uppercase tracking-wider">
                        Metro Median GV2025
                      </span>
                      <div className="p-1.5 bg-primary-50 rounded-lg text-primary-600">
                        <Coins className="h-4 w-4" aria-hidden="true" />
                      </div>
                    </div>
                    <div className="mt-3">
                      <p className="text-2xl font-black text-surface-900 font-mono tracking-tight">
                        {summary.kpis.metroMedianValueZar !== null
                          ? formatZar(summary.kpis.metroMedianValueZar)
                          : '—'}
                      </p>
                      <p className="text-xs text-surface-600 mt-1">
                        P25{' '}
                        {summary.kpis.p25ValueZar !== null
                          ? formatZar(summary.kpis.p25ValueZar)
                          : '—'}{' '}
                        · P75{' '}
                        {summary.kpis.p75ValueZar !== null
                          ? formatZar(summary.kpis.p75ValueZar)
                          : '—'}
                      </p>
                    </div>
                  </div>

                  <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-surface-600 font-semibold uppercase tracking-wider">
                        Median ZAR / m²
                      </span>
                      <div className="p-1.5 bg-primary-50 rounded-lg text-primary-600">
                        <Scaling className="h-4 w-4" aria-hidden="true" />
                      </div>
                    </div>
                    <div className="mt-3">
                      <p className="text-2xl font-black text-surface-900 font-mono tracking-tight">
                        {summary.kpis.metroMedianZarPerSqm !== null
                          ? `${formatZar(summary.kpis.metroMedianZarPerSqm)}`
                          : '—'}{' '}
                        <span className="text-xs font-normal text-surface-600 font-sans">/m²</span>
                      </p>
                      <p className="text-xs text-surface-600 mt-1">
                        Derived from GV2025 value / median land extent
                      </p>
                    </div>
                  </div>

                  <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-surface-600 font-semibold uppercase tracking-wider">
                        Median GV2022 → GV2025
                      </span>
                      <div className="p-1.5 bg-primary-50 rounded-lg text-primary-600">
                        <TrendingUp className="h-4 w-4" aria-hidden="true" />
                      </div>
                    </div>
                    <div className="mt-3">
                      <p className="text-2xl font-black text-surface-900 font-mono tracking-tight flex items-center gap-1">
                        {summary.kpis.metroMedianValueChangePct !== null ? (
                          <>
                            {summary.kpis.metroMedianValueChangePct >= 0 ? (
                              <ArrowUpRight className="h-5 w-5 text-state-success" aria-hidden="true" />
                            ) : (
                              <ArrowDownRight className="h-5 w-5 text-state-error" aria-hidden="true" />
                            )}
                            {summary.kpis.metroMedianValueChangePct > 0 ? '+' : ''}
                            {summary.kpis.metroMedianValueChangePct.toFixed(1)}%
                          </>
                        ) : (
                          '—'
                        )}
                      </p>
                      <p className="text-xs text-surface-600 mt-1">
                        Roll-over-roll median valuation shift
                      </p>
                    </div>
                  </div>

                  <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-surface-600 font-semibold uppercase tracking-wider">
                        Suburbs &amp; Residential Roll
                      </span>
                      <div className="p-1.5 bg-primary-50 rounded-lg text-primary-600">
                        <Activity className="h-4 w-4" aria-hidden="true" />
                      </div>
                    </div>
                    <div className="mt-3">
                      <p className="text-2xl font-black text-surface-900 font-mono tracking-tight">
                        {summary.kpis.valuedSuburbs.toLocaleString()}
                      </p>
                      <p className="text-xs text-surface-600 mt-1">
                        {summary.kpis.totalResidentialProperties.toLocaleString()} residential properties on record
                      </p>
                    </div>
                  </div>
                </>
              ) : null}
            </div>

            {/* Multi-Suburb Side-by-Side Comparison */}
            <section
              aria-label="Multi-Suburb Side-by-Side Comparison"
              className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4"
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-surface-200 pb-3">
                <div>
                  <h2 className="text-base font-bold text-surface-900 font-display">
                    Multi-Suburb Side-by-Side Comparison ({comparedSuburbs.length}/4 pinned)
                  </h2>
                  <p className="text-xs text-surface-600 mt-0.5">
                    Search live Cape Town suburbs below or click polygons on the choropleth to compare GV2025 valuations side by side.
                  </p>
                </div>

                <div className="relative w-full md:w-72">
                  <Search
                    className="h-4 w-4 text-surface-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <label htmlFor="analytics-suburb-search" className="sr-only">
                    Search Cape Town suburbs to compare
                  </label>
                  <input
                    id="analytics-suburb-search"
                    name="suburbSearch"
                    type="search"
                    value={directory.searchQuery}
                    onChange={(e) => directory.setSearchQuery(e.target.value)}
                    placeholder="Search suburb (e.g. Sea Point, Claremont)…"
                    aria-label="Search Cape Town suburbs to compare"
                    className="w-full pl-9 pr-3 py-2 min-h-[44px] text-xs rounded-lg border border-border-control bg-surface-50 text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
              </div>

              {/* Searchable quick-pin suburb chips */}
              {directory.error ? (
                <InlineAlert variant="warning" className="text-xs">
                  <span>Suburb directory search unavailable: {directory.error}</span>
                </InlineAlert>
              ) : directorySuburbs.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {directorySuburbs.slice(0, 10).map((sub) => {
                    const isPinned = comparedSuburbs.some((c) => c.suburb === sub.suburb);
                    return (
                      <button
                        key={sub.suburb}
                        type="button"
                        onClick={() => handleToggleCompare(sub)}
                        className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          isPinned
                            ? 'border-primary-500 bg-primary-50 text-primary-700'
                            : 'border-surface-200 bg-surface-100 text-surface-700 hover:border-primary-300'
                        }`}
                      >
                        {isPinned ? (
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{sub.suburb}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Pinned comparison cards */}
              {comparedSuburbs.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {comparedSuburbs.map((sub) => (
                    <article
                      key={sub.suburb}
                      className="bg-surface-100/70 border border-surface-200 rounded-xl p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-bold text-surface-900">{sub.suburb}</h3>
                        <button
                          type="button"
                          onClick={() => handleToggleCompare(sub)}
                          aria-label={`Remove ${sub.suburb} from comparison`}
                          className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-surface-500 hover:text-surface-900 hover:bg-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <dl className="space-y-2 text-xs font-mono">
                        <div className="flex items-center justify-between">
                          <dt className="text-surface-600 font-sans">Median GV2025</dt>
                          <dd className="font-bold text-surface-900">
                            {sub.medianValueZar !== null ? formatZar(sub.medianValueZar) : '—'}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-surface-600 font-sans">ZAR / m²</dt>
                          <dd className="font-bold text-surface-900">
                            {sub.zarPerSqm !== null ? `${formatZar(sub.zarPerSqm)}/m²` : '—'}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-surface-600 font-sans">GV2022 → GV2025</dt>
                          <dd
                            className={`font-bold ${
                              (sub.valueChangePct ?? 0) >= 0
                                ? 'text-state-success'
                                : 'text-state-error'
                            }`}
                          >
                            {sub.valueChangePct !== null
                              ? `${sub.valueChangePct > 0 ? '+' : ''}${sub.valueChangePct.toFixed(1)}%`
                              : '—'}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between">
                          <dt className="text-surface-600 font-sans">Properties</dt>
                          <dd className="font-bold text-surface-900">
                            {sub.propertyCount.toLocaleString()}
                          </dd>
                        </div>
                      </dl>

                      <p className="text-[10px] text-surface-500 border-t border-surface-200 pt-2">
                        {sub.provenanceBadge}
                      </p>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-surface-500">
                  Select suburbs above to pin them for side-by-side comparison and targeted export.
                </p>
              )}
            </section>

            {/* Live Choropleth View or Graceful 503 Chart-Only Fallback */}
            {choropleth ? (
              <Suspense
                fallback={
                  <div className="bg-surface-50 border border-surface-200 rounded-xl p-8 text-center text-xs text-surface-500">
                    Loading live suburb choropleth view…
                  </div>
                }
              >
                <SuburbChoroplethPreview
                  choropleth={choropleth}
                  metric={choroplethMetric}
                  onMetricChange={setChoroplethMetric}
                  comparedSuburbs={comparedSuburbs.map((s) => s.suburb)}
                  onToggleCompare={handleToggleCompare}
                  isLoading={isChoroplethLoading}
                />
              </Suspense>
            ) : choroplethUnavailable ? (
              <InlineAlert variant="warning" className="text-xs">
                <span>{choroplethUnavailable}</span>
              </InlineAlert>
            ) : null}

            {/* 2x2 Accessible Live GV2025 Recharts Grid */}
            {summary && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Chart 1: Valuation Band Distribution */}
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-surface-900 tracking-tight font-display">
                        GV2025 Valuation Band Distribution
                      </h3>
                      <span className="text-[10px] bg-surface-100 font-mono text-surface-600 py-0.5 px-2 rounded-sm uppercase font-semibold">
                        Live Roll
                      </span>
                    </div>
                    <p className="text-xs text-surface-600 mt-0.5">
                      Count of valued Cape Town suburbs across GV2025 median valuation tiers.
                    </p>
                  </div>

                  <AccessibleChartContainer
                    label="GV2025 valuation band distribution bar chart"
                    summary={`Distribution of ${summary.kpis.valuedSuburbs} valued Cape Town suburbs across ${bandChartData.length} valuation bands.`}
                    tableData={{
                      caption: 'GV2025 Valuation Band Distribution (Cape Town Metro)',
                      headers: ['Valuation Band', 'Suburbs', 'Share', 'Properties'],
                      rows: bandChartData.map((b) => [
                        b.name,
                        b.suburbCount,
                        `${b.percentage}%`,
                        b.propertyCount,
                      ]),
                    }}
                    className="h-[300px] min-h-[300px] mt-6"
                  >
                    <ResponsiveContainer width="100%" height={300} minHeight={280} minWidth={100}>
                      <BarChart
                        data={bandChartData}
                        margin={{ top: 10, right: 10, left: 10, bottom: 10 }}
                      >
                        <CartesianGrid {...CHART_GRID_PROPS} />
                        <XAxis
                          dataKey="name"
                          tickLine={false}
                          axisLine={false}
                          tick={{ ...CHART_AXIS_TICK, fontSize: 10, fontFamily: 'monospace' }}
                        />
                        <YAxis
                          tickLine={false}
                          axisLine={false}
                          tick={{ ...CHART_AXIS_TICK, fontSize: 10, fontFamily: 'monospace' }}
                        />
                        <Tooltip
                          formatter={(val) => [Number(val).toLocaleString(), 'Suburbs']}
                          contentStyle={CHART_TOOLTIP_CONTENT_STYLE}
                          itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                          labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                        />
                        <Bar
                          dataKey="suburbCount"
                          fill={CHART_COLORS.series1}
                          radius={[6, 6, 0, 0]}
                          barSize={32}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </AccessibleChartContainer>
                </div>

                {/* Chart 2: Valuation Tier Share Donut */}
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-surface-900 tracking-tight font-display">
                        Suburb Share by Valuation Tier
                      </h3>
                      <span className="text-[10px] bg-surface-100 font-mono text-surface-600 py-0.5 px-2 rounded-sm uppercase font-semibold">
                        Roll Mix
                      </span>
                    </div>
                    <p className="text-xs text-surface-600 mt-0.5">
                      Percentage of valued Cape Town suburbs in each municipal valuation bracket.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center mt-6">
                    <AccessibleChartContainer
                      label="Suburb valuation tier share donut chart"
                      summary={`Valuation tier share across ${bandChartData.length} bands: ${bandChartData.map((b) => `${b.name} ${b.percentage}%`).join(', ')}.`}
                      className="h-[300px] min-h-[300px]"
                    >
                      <ResponsiveContainer width="100%" height={300} minHeight={280} minWidth={100}>
                        <PieChart>
                          <Pie
                            data={bandChartData}
                            cx="50%"
                            cy="50%"
                            innerRadius={60}
                            outerRadius={80}
                            paddingAngle={4}
                            dataKey="percentage"
                            shape={renderZoningPieShape}
                          />
                          <Tooltip
                            formatter={(val) => [`${val}%`, 'Suburb Share']}
                            contentStyle={CHART_TOOLTIP_CONTENT_STYLE}
                            itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                            labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </AccessibleChartContainer>

                    <div className="space-y-3">
                      {bandChartData.map((band) => (
                        <div
                          key={band.name}
                          className="flex items-center justify-between text-xs border-b border-surface-200 pb-2"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: band.color }}
                            />
                            <span className="font-semibold text-surface-700 font-mono">
                              {band.name}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="block font-bold text-surface-900 font-mono">
                              {band.percentage}%
                            </span>
                            <span className="block text-[10px] text-surface-600">
                              {band.suburbCount} suburbs
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Chart 3: Top GV2022 -> GV2025 Growth Movers */}
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-surface-900 tracking-tight font-display">
                        Top GV2022 → GV2025 Growth Movers
                      </h3>
                      <span className="text-[10px] bg-surface-100 font-mono text-surface-600 py-0.5 px-2 rounded-sm uppercase font-semibold">
                        % Appreciation
                      </span>
                    </div>
                    <p className="text-xs text-surface-600 mt-0.5">
                      Highest percentage valuation increases between the GV2022 and GV2025 municipal rolls.
                    </p>
                  </div>

                  <AccessibleChartContainer
                    label="Top GV2022 to GV2025 suburb growth movers bar chart"
                    summary={
                      topMoversChartData.length > 0
                        ? `Top ${topMoversChartData.length} growth suburbs led by ${topMoversChartData[0].name} at +${topMoversChartData[0].value.toFixed(1)}%.`
                        : 'Top GV2022 to GV2025 growth suburbs.'
                    }
                    tableData={{
                      caption: 'Top GV2022 to GV2025 Suburb Growth Movers',
                      headers: ['Suburb', 'Change (%)', 'Median GV2025'],
                      rows: topMoversChartData.map((row) => [
                        row.name,
                        `${row.value > 0 ? '+' : ''}${row.value.toFixed(1)}%`,
                        row.medianValueZar !== null ? formatZar(row.medianValueZar) : '—',
                      ]),
                    }}
                    className="h-[300px] min-h-[300px] mt-6"
                  >
                    <ResponsiveContainer width="100%" height={300} minHeight={280} minWidth={100}>
                      <BarChart
                        layout="vertical"
                        data={topMoversChartData}
                        margin={{ top: 10, right: 16, left: 40, bottom: 5 }}
                      >
                        <CartesianGrid {...CHART_GRID_PROPS} horizontal={true} />
                        <XAxis
                          type="number"
                          tickFormatter={(val) => `${val}%`}
                          tickLine={false}
                          axisLine={false}
                          tick={{ ...CHART_AXIS_TICK, fontSize: 10, fontFamily: 'monospace' }}
                        />
                        <YAxis
                          dataKey="name"
                          type="category"
                          tickLine={false}
                          axisLine={false}
                          width={115}
                          tick={{ ...CHART_AXIS_TICK, fontSize: 10, fontWeight: 500 }}
                        />
                        <Tooltip
                          formatter={(val) => [`+${Number(val).toFixed(1)}%`, 'GV2022 → GV2025']}
                          contentStyle={CHART_TOOLTIP_CONTENT_STYLE}
                          itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                          labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                        />
                        <Bar
                          dataKey="value"
                          radius={[0, 6, 6, 0]}
                          shape={renderPropertyTypeBarShape}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </AccessibleChartContainer>
                </div>

                {/* Chart 4: Top Suburbs by Median GV2025 Valuation */}
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-bold text-surface-900 tracking-tight font-display">
                        Top Suburbs by Median GV2025 Valuation
                      </h3>
                      <span className="text-[10px] bg-surface-100 font-mono text-surface-600 py-0.5 px-2 rounded-sm uppercase font-semibold">
                        Benchmark
                      </span>
                    </div>
                    <p className="text-xs text-surface-600 mt-0.5">
                      Highest median residential property valuations on the published GV2025 roll.
                    </p>
                  </div>

                  <AccessibleChartContainer
                    label="Top suburbs by median GV2025 valuation bar chart"
                    summary={
                      topMedianChartData.length > 0
                        ? `Top ${topMedianChartData.length} suburbs by median GV2025 valuation led by ${topMedianChartData[0].name} at ${formatZar(topMedianChartData[0].value)}.`
                        : 'Top suburbs by median GV2025 valuation.'
                    }
                    tableData={{
                      caption: 'Top Suburbs by Median GV2025 Valuation',
                      headers: ['Suburb', 'Median Valuation'],
                      rows: topMedianChartData.map((row) => [row.name, formatZar(row.value)]),
                    }}
                    className="h-[300px] min-h-[300px] mt-6"
                  >
                    <ResponsiveContainer width="100%" height={300} minHeight={280} minWidth={100}>
                      <BarChart
                        data={topMedianChartData}
                        margin={{ top: 10, right: 10, left: 15, bottom: 20 }}
                      >
                        <CartesianGrid {...CHART_GRID_PROPS} />
                        <XAxis
                          dataKey="name"
                          tickLine={false}
                          axisLine={false}
                          tick={{ ...CHART_AXIS_TICK, fontSize: 10, fontWeight: 500 }}
                        />
                        <YAxis
                          tickFormatter={(val) => `R${(Number(val) / 1_000_000).toFixed(1)}M`}
                          tickLine={false}
                          axisLine={false}
                          tick={{ ...CHART_AXIS_TICK, fontSize: 9, fontFamily: 'monospace' }}
                        />
                        <Tooltip
                          formatter={(val) => [formatZar(Number(val)), 'Median GV2025']}
                          contentStyle={CHART_TOOLTIP_CONTENT_STYLE}
                          itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                          labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                        />
                        <Bar
                          dataKey="value"
                          fill={CHART_COLORS.series1}
                          radius={[6, 6, 0, 0]}
                          barSize={28}
                          shape={renderSubAreaPriceBarShape}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </AccessibleChartContainer>
                </div>
              </div>
            )}

            {/* Grounded Gemini AI Market Report */}
            <section
              aria-label="AI Market Intelligence Brief"
              className="bg-surface-50 border border-primary-200 rounded-xl shadow-sm p-6 space-y-4"
            >
              <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-b border-surface-200 pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-primary-600 rounded-lg shrink-0 flex items-center justify-center text-white">
                    <Sparkles className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg font-bold text-surface-900 tracking-tight font-display">
                        AI Suburb Intelligence Brief
                      </h3>
                      <span className="bg-primary-100 text-primary-700 text-[10px] uppercase font-mono px-2 py-0.5 rounded-sm font-bold tracking-wider">
                        Grounded in Live GV2025
                      </span>
                    </div>
                    <p className="text-xs text-surface-600 mt-0.5">
                      Synthesizes the live Cape Town GV2025 roll summary and your {comparedSuburbs.length} pinned suburb{comparedSuburbs.length === 1 ? '' : 's'}.
                    </p>
                  </div>
                </div>

                <Button
                  id="ai-generate-insights-btn"
                  type="button"
                  onClick={handleGenerateAiReport}
                  loading={isGeneratingAi}
                  disabled={!summary}
                  className="min-h-[44px] bg-primary-600 hover:bg-primary-700 text-white font-semibold text-xs px-4 py-2.5 shrink-0 flex items-center gap-2 rounded-lg"
                >
                  Generate GV2025 AI Brief
                </Button>
              </div>

              <div className="bg-primary-950 text-primary-100 rounded-xl p-5 min-h-[120px] font-sans text-sm leading-relaxed border border-primary-900">
                {isGeneratingAi ? (
                  <div className="flex flex-col items-center justify-center h-36 gap-3 text-primary-200">
                    <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                    <p className="text-xs font-mono uppercase tracking-wider">
                      Synthesizing live GV2025 roll metrics…
                    </p>
                  </div>
                ) : aiReport ? (
                  <div className="whitespace-pre-wrap max-h-[420px] overflow-y-auto">
                    {aiReport}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center h-28 gap-2 text-primary-200/80 text-center">
                    <Info className="h-5 w-5" aria-hidden="true" />
                    <p className="text-xs max-w-md">
                      Select &ldquo;Generate GV2025 AI Brief&rdquo; to produce an executive commentary grounded in live City of Cape Town GV2025 roll metrics and your pinned suburbs.
                    </p>
                  </div>
                )}
              </div>
            </section>
          </TabsContent>

          {/* ========================================================== */}
          {/* TAB 2: LAZY-LOADED BROWSER SPATIAL QUERY WORKBENCH         */}
          {/* ========================================================== */}
          <TabsContent value="workbench" className="mt-0">
            <Suspense
              fallback={
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-10 text-center text-xs text-surface-600">
                  Loading browser Turf Spatial Query Workbench…
                </div>
              }
            >
              <SpatialQueryWorkbench
                liveChoropleth={choropleth}
                choroplethUnavailableReason={choroplethUnavailable}
              />
            </Suspense>
          </TabsContent>

          {/* ========================================================== */}
          {/* TAB 3: GATED BIGQUERY SPATIAL SQL STUDIO                   */}
          {/* ========================================================== */}
          <TabsContent value="bigquery" className="mt-0">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Sidebar - Allowlisted Templates & Enterprise Setup Guide */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 border border-primary-200 bg-primary-50 text-primary-700 text-[10px] font-mono rounded-sm font-bold uppercase">
                      Allowlisted Templates
                    </span>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded-sm font-bold border ${
                        bqStatus === 'configured'
                          ? 'bg-state-success-bg text-state-success border-state-success-border'
                          : 'bg-state-warning-bg text-state-warning border-state-warning-border'
                      }`}
                    >
                      {bqStatus === 'configured' ? 'CONFIGURED' : 'UNCONFIGURED'}
                    </span>
                  </div>
                  <h2 className="text-sm font-bold text-surface-900">
                    Cape Town OSM BigQuery Templates
                  </h2>
                  <p className="text-xs text-surface-600">
                    Queries are restricted to server-owned, read-only parameterized SQL templates capped at 100 MB billed per job.
                  </p>

                  <div className="space-y-2 pt-2 border-t border-surface-200">
                    {ST_SQL_TEMPLATES.map((tmpl, idx) => (
                      <button
                        id={`bq-template-btn-${idx}`}
                        key={tmpl.id}
                        type="button"
                        onClick={() => {
                          setSelectedTemplateId(tmpl.id);
                          setBqLimit(tmpl.defaultLimit);
                        }}
                        className={`w-full text-left text-xs p-3 min-h-[44px] rounded-lg border transition font-medium flex flex-col gap-1 bg-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          selectedTemplateId === tmpl.id
                            ? 'border-primary-500 text-primary-700 ring-1 ring-primary-500/30'
                            : 'border-surface-200 hover:border-primary-400 text-surface-700'
                        }`}
                      >
                        <span className="font-bold">{tmpl.title}</span>
                        <span className="text-[10px] font-mono text-surface-500">
                          {tmpl.id} · default limit {tmpl.defaultLimit}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Enterprise Setup Guide */}
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-3">
                  <div className="flex items-center gap-2 text-primary-700">
                    <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                    <span className="text-[10px] font-bold tracking-wider uppercase font-mono">
                      Enterprise Integration Setup
                    </span>
                  </div>
                  <h3 className="text-xs font-bold text-surface-900">
                    Connecting Live Google Cloud BigQuery
                  </h3>
                  <p className="text-xs text-surface-600 leading-relaxed">
                    Configure <code className="font-mono">GOOGLE_APPLICATION_CREDENTIALS</code> or{' '}
                    <code className="font-mono">BIGQUERY_PROJECT_ID</code> on the API server with BigQuery Job User permissions to execute live OpenStreetMap spatial SQL jobs.
                  </p>
                </div>
              </div>

              {/* Right Panel - Gated Console & Results */}
              <div className="lg:col-span-8 space-y-6">
                {bqStatus !== 'configured' && (
                  <InlineAlert variant="warning" className="text-xs leading-relaxed">
                    <div className="space-y-1">
                      <p className="font-bold">
                        BigQuery Enterprise Integration Not Configured
                      </p>
                      <p>
                        No server-side BigQuery credentials were detected. Live SQL execution is disabled so sample data is never presented as live warehouse output. You may optionally inspect a labeled sample preview below.
                      </p>
                    </div>
                  </InlineAlert>
                )}

                <div className="bg-primary-950 border border-primary-900 rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-primary-300 font-mono tracking-widest uppercase">
                      BigQuery GIS SQL Console
                    </span>
                    <span className="text-[10px] font-mono border border-primary-800 text-primary-200 px-2 py-0.5 rounded uppercase font-bold">
                      {bqStatus === 'configured' ? 'LIVE ENTERPRISE' : 'UNCONFIGURED'}
                    </span>
                  </div>

                  <textarea
                    id="bq-sql-template-preview"
                    aria-label="Allowlisted BigQuery SQL template preview (read-only)"
                    value={activeSqlTemplate.sql}
                    readOnly
                    className="w-full min-h-[160px] p-4 bg-primary-900/60 text-primary-100 font-mono text-xs rounded-lg border border-primary-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring leading-relaxed"
                    spellCheck={false}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-primary-200">
                    <div className="flex items-center gap-3">
                      <label htmlFor="bq-row-limit" className="font-mono text-[11px]">
                        @limit (1–100 rows)
                      </label>
                      <input
                        id="bq-row-limit"
                        name="bqLimit"
                        type="number"
                        min={1}
                        max={100}
                        step={1}
                        value={bqLimit}
                        onChange={(e) => {
                          const parsed = Number.parseInt(e.target.value, 10);
                          if (!Number.isNaN(parsed)) {
                            setBqLimit(Math.min(100, Math.max(1, parsed)));
                          }
                        }}
                        aria-label="BigQuery result row limit"
                        className="w-24 px-2.5 py-2 bg-primary-900 text-primary-100 font-mono text-xs rounded-md border border-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      {bqStatus === 'configured' ? (
                        <Button
                          id="run-bq-query-btn"
                          type="button"
                          loading={isBqRunning}
                          onClick={() => handleRunBqQuery()}
                          disabled={profile?.role === 'STANDARD_USER'}
                          className="min-h-[44px] bg-primary-600 hover:bg-primary-700 text-white text-xs font-bold px-5 rounded-lg flex items-center gap-1.5"
                          title={
                            profile?.role === 'STANDARD_USER'
                              ? 'Requires Organization Administrator role'
                              : 'Run live BigQuery spatial SQL job'
                          }
                        >
                          {!isBqRunning && <Play className="w-3.5 h-3.5" aria-hidden="true" />}
                          Run Live Query Job
                          {profile?.role === 'STANDARD_USER' && (
                            <Lock className="w-3 h-3 ml-1" aria-hidden="true" />
                          )}
                        </Button>
                      ) : (
                        <Button
                          id="preview-bq-sample-btn"
                          type="button"
                          variant="outline"
                          loading={isBqRunning}
                          onClick={() => handleRunBqQuery()}
                          disabled={profile?.role === 'STANDARD_USER'}
                          className="min-h-[44px] bg-primary-900 hover:bg-primary-800 text-primary-100 border-primary-700 text-xs font-bold px-4 rounded-lg flex items-center gap-1.5"
                        >
                          {!isBqRunning && <Play className="w-3.5 h-3.5" aria-hidden="true" />}
                          Preview Labeled Sample Output
                        </Button>
                      )}
                    </div>
                  </div>

                  {bqError && (
                    <InlineAlert variant="error" className="text-xs">
                      <span>{bqError}</span>
                    </InlineAlert>
                  )}
                </div>

                {/* Query Results Section */}
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-200 pb-3">
                    <div>
                      <h2 className="text-sm font-bold text-surface-900">
                        Query Results ({bqRows.length} rows)
                      </h2>
                      <p className="text-[11px] text-surface-600">
                        {bqRunMeta
                          ? bqRunMeta.message
                          : 'Select an allowlisted template and run a query to inspect results.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {bqRunMeta && (
                        <span
                          className={`text-[10px] font-mono py-0.5 px-2.5 rounded-sm font-bold border ${
                            bqRunMeta.simulated
                              ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                              : 'bg-state-success-bg text-state-success border-state-success-border'
                          }`}
                        >
                          {bqRunMeta.simulated ? 'SAMPLE PREVIEW — NOT LIVE' : 'LIVE BIGQUERY'}
                        </span>
                      )}
                      <Button
                        id="export-bq-csv-btn"
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={bqRows.length === 0}
                        onClick={handleExportBqCsv}
                        className="min-h-[44px] text-xs flex items-center gap-1.5"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Export CSV
                      </Button>
                    </div>
                  </div>

                  {bqRows.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12 text-center text-surface-500 gap-2">
                      <Database className="w-8 h-8 text-surface-400" aria-hidden="true" />
                      <p className="text-xs">
                        No query executed yet. Configure BigQuery credentials for live warehouse queries or click &ldquo;Preview Labeled Sample Output&rdquo;.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto border border-surface-200 rounded-lg">
                      <table className="w-full text-left text-xs border-collapse font-sans tabular-nums">
                        <caption className="sr-only">
                          BigQuery spatial results with OSM identifier, name, feature class, geometry preview, and map locate action.
                        </caption>
                        <thead>
                          <tr className="bg-surface-100 border-b border-surface-200 font-bold text-surface-700">
                            <th scope="col" className="p-3">OSM ID</th>
                            <th scope="col" className="p-3">Name</th>
                            <th scope="col" className="p-3">Feature Class</th>
                            <th scope="col" className="p-3">WKT Geometry Preview</th>
                            <th scope="col" className="p-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-200 text-surface-700">
                          {bqRows.map((row, idx) => {
                            const osmId = String(row.osm_id ?? idx);
                            const name = String(row.name ?? 'Unnamed Feature');
                            const featureClass = String(
                              row.amenity ?? row.building ?? row.highway ?? row.feature_type ?? 'Point',
                            );
                            const lat = typeof row.lat === 'number' ? row.lat : null;
                            const lng = typeof row.lng === 'number' ? row.lng : null;
                            const geomText =
                              typeof row.geom === 'string'
                                ? row.geom
                                : lat !== null && lng !== null
                                  ? `POINT(${lng} ${lat})`
                                  : '—';
                            return (
                              <tr key={`osm-row-${osmId}-${idx}`} className="hover:bg-surface-100/60">
                                <td className="p-3 font-mono font-bold text-[11px] text-surface-600">
                                  {osmId}
                                </td>
                                <th scope="row" className="p-3 font-bold text-surface-900">
                                  {name}
                                </th>
                                <td className="p-3 capitalize">
                                  <span className="p-1 px-1.5 bg-primary-50 border border-primary-200 text-primary-700 rounded text-[10px] font-semibold">
                                    {featureClass}
                                  </span>
                                </td>
                                <td className="p-3 font-mono text-[10px] text-surface-600 max-w-[200px] truncate">
                                  {geomText}
                                </td>
                                <td className="p-3 text-right">
                                  {lat !== null && lng !== null ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        window.dispatchEvent(
                                          new CustomEvent('gis:highlight', {
                                            detail: { lat, lng, label: name },
                                          }),
                                        );
                                        toast({
                                          title: 'Locating on Map',
                                          description: `Highlighting ${name} [${lat}, ${lng}] in Map Workspace.`,
                                          variant: 'info',
                                        });
                                      }}
                                      className="inline-flex items-center min-h-[32px] text-[11px] font-bold text-primary-700 border border-primary-200 hover:border-primary-400 py-1 px-2.5 rounded hover:bg-primary-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                    >
                                      Locate on Map
                                    </button>
                                  ) : (
                                    <span className="text-[10px] italic text-surface-500">
                                      No coordinates
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        {/* Persistent City of Cape Town Open Data Attribution Footer */}
        <footer
          aria-label="Data provenance attribution"
          className="border-t border-surface-200 pt-4 text-xs text-surface-600 flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            Source: {summary?.provenance.source ?? COCT_DEFAULT_ATTRIBUTION}.
          </span>
          <a
            href={summary?.provenance.termsUrl ?? COCT_OPEN_DATA_TERMS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary-600 underline hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 rounded"
          >
            City of Cape Town Open Data Terms of Use
          </a>
        </footer>
      </div>
    </div>
  );
};

export default AnalyticsPage;
