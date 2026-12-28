/**
 * ============================================================
 * FILE: src/pages/app/AnalyticsPage.tsx
 * PURPOSE:
 *   Live Cape Town municipal property valuation analytics dashboard backed
 *   by City of Cape Town Open Data Portal GV2025 roll endpoints
 *   (GET /api/suburbs and GET /api/suburbs/summary). Provides interactive
 *   KPIs, accessible Recharts visualizations, real CSV/JSON exports with
 *   CoCT provenance attribution, Gemini AI market briefs grounded in live
 *   GV2025 metrics, a client-side Suburb Filter & Export Workbench with
 *   offline Python/Jupyter starter templates, and BigQuery Spatial SQL Studio.
 *
 * RESPONSIBILITIES:
 *   - Fetch live GV2025 suburb summary and directory rows from /api/suburbs/summary and /api/suburbs
 *   - Handle loading, empty, and HTTP 502/504 upstream-unavailable states with retry
 *   - Render CoCT Open Data Portal Terms of Use banner, per-row provenance badges, and attribution footer
 *   - Export real filtered GV2025 suburb rows as CSV and JSON via downloadBlob
 *   - Ground Gemini AI market reports in live GV2025 valuation roll metrics
 *   - Provide live client-side suburb filtering and offline .py / .ipynb script templates
 *   - Require explicit user action in BigQuery Spatial SQL Studio without auto-running simulated rows
 *
 * ARCHITECTURE ROLE:
 *   Authenticated route-level analytics page mounted at /app/analytics.
 *
 * KEY ELEMENTS:
 *   - AnalyticsPage component (named export)
 *   - renderZoningPieShape, renderPropertyTypeBarShape, renderSubAreaPriceBarShape
 *   - buildSuburbCsv, buildSuburbJson, getOfflinePythonTemplate builders
 *
 * DEPENDENCIES:
 *   - recharts (BarChart, PieChart, Sector, Rectangle, ResponsiveContainer)
 *   - lucide-react icons
 *   - @/components/suburb (SuburbTermsOfUseBanner, COCT_OPEN_DATA_TERMS_URL, readSuburbTermsAcknowledged)
 *   - @/components/ui/AccessibleChartContainer, Button, InlineAlert, Tabs, useToast
 *   - @/services/geminiService, @/services/suburbValuationService
 *   - @/utils/blobDownload, @/utils/formatters
 *
 * DATA FLOW:
 *   Input: GET /api/suburbs/summary and GET /api/suburbs responses; user search/filter interactions
 *   Output: Live GV2025 charts, tables, AI briefs, and downloadable CSV/JSON/Python files
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Serialized SEARCH_FILTER in getOfflinePythonTemplate with JSON.stringify
 *     to escape backslashes, quotes, and control characters (fixes CodeQL js/incomplete-sanitization).
 *   - 2026-12-27: Removed legacy static seed dataset, artificial fetch/export delays, and
 *     simulated CLI console. Wired live GET /api/suburbs and GET /api/suburbs/summary,
 *     real CSV/JSON exports, live Suburb Filter & Export Workbench, and explicit
 *     non-auto-running BigQuery setup notice.
 *   - 2026-12-26: Wrapped Recharts visualizations in AccessibleChartContainer.
 *   - 2026-12-25: Migrated deprecated Recharts Cell usages to Sector/Rectangle shape props.
 *
 * AI AGENT NOTES:
 *   - Preserve CoCT Open Data Portal commercial clearance gate: keep SuburbTermsOfUseBanner,
 *     attribution footer, and per-row provenanceBadge visible across views and exports.
 *   - Keep POST /api/analytics/bigquery fail-closed on allowlisted templateId + params only.
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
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
  Code2,
  Database,
  Lock,
  Search,
  RefreshCw,
  FileJson,
  Filter,
  Building2,
  AlertTriangle,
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
import { geminiService } from '@/services/geminiService';
import { COCT_GV2025_PROVENANCE_BADGE } from '@/services/suburbValuationService';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { formatZar } from '@/utils/formatters';
import type { SuburbListItem, SuburbSummaryResponse } from '@/types/suburb';

// Recharts 3.x custom shape renderers (replacing deprecated Cell)
export const renderZoningPieShape = (props: PieSectorShapeProps) => (
  <Sector {...props} fill={props.payload?.color ?? props.fill} />
);

export const renderPropertyTypeBarShape = (props: BarShapeProps) => (
  <Rectangle {...props} fill={props.payload?.color ?? props.fill} />
);

export const renderSubAreaPriceBarShape = (props: BarShapeProps) => (
  <Rectangle {...props} fill={props.index === 0 ? CHART_COLORS.series2 : CHART_COLORS.series1} />
);

const DEFAULT_SOURCE_ATTRIBUTION =
  'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)';

const BAND_COLORS: readonly string[] = [
  CHART_COLORS.series2,
  CHART_COLORS.series1,
  CHART_COLORS.series3,
  CHART_COLORS.series4,
  CHART_COLORS.series6,
];

const GROWTH_BAR_COLORS: readonly string[] = [
  CHART_COLORS.series2,
  CHART_COLORS.series1,
  CHART_COLORS.series3,
  CHART_COLORS.series4,
  CHART_COLORS.series5,
  CHART_COLORS.series6,
];

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value == null ? '' : String(value);
  return `"${raw.replace(/"/g, '""')}"`;
}

export function buildSuburbCsv(rows: SuburbListItem[], sourceAttribution: string): string {
  const headers = [
    'Suburb',
    'GV2025 Median Valuation (ZAR)',
    'Rate per sqm (ZAR)',
    'Residential Properties',
    'GV2022 to GV2025 Change (%)',
    'Provenance Badge',
    'Source Attribution',
  ];

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) =>
      [
        row.suburb,
        row.medianValueZar ?? '',
        row.zarPerSqm ?? '',
        row.propertyCount,
        row.valueChangePct ?? '',
        row.provenanceBadge || COCT_GV2025_PROVENANCE_BADGE,
        sourceAttribution,
      ]
        .map(escapeCsvCell)
        .join(','),
    ),
  ];

  return lines.join('\n');
}

export function buildSuburbJson(
  rows: SuburbListItem[],
  sourceAttribution: string,
  filters: Record<string, string | number | null>,
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      source: sourceAttribution,
      provenanceBadge: COCT_GV2025_PROVENANCE_BADGE,
      termsOfUseUrl: COCT_OPEN_DATA_TERMS_URL,
      totalRows: rows.length,
      filters,
      suburbs: rows.map((row) => ({
        suburb: row.suburb,
        medianValueZar: row.medianValueZar,
        zarPerSqm: row.zarPerSqm,
        propertyCount: row.propertyCount,
        valueChangePct: row.valueChangePct,
        provenanceBadge: row.provenanceBadge || COCT_GV2025_PROVENANCE_BADGE,
      })),
    },
    null,
    2,
  );
}

export function getOfflinePythonTemplate(
  template: string,
  valuationCapZar: number,
  minPropertyCount: number,
  searchFilter: string,
): string {
  const serializedSearchFilter = JSON.stringify(searchFilter);
  if (template === 'valuation_bands') {
    return `import pandas as pd

# -------------------------------------------------------------------------
# Offline GV2025 Suburb Valuation Distribution Script
# Source: City of Cape Town Open Data Portal (GV2025 municipal valuation roll)
# Run locally after exporting capewise_gv2025_suburbs.csv from CapeWise.
# -------------------------------------------------------------------------

CSV_PATH = "capewise_gv2025_suburbs.csv"
VALUATION_CAP_ZAR = ${valuationCapZar}
MIN_PROPERTIES = ${minPropertyCount}
SEARCH_FILTER = ${serializedSearchFilter}

df = pd.read_csv(CSV_PATH)
filtered = df[
    (df["GV2025 Median Valuation (ZAR)"].fillna(0) <= VALUATION_CAP_ZAR)
    & (df["Residential Properties"].fillna(0) >= MIN_PROPERTIES)
]

if SEARCH_FILTER:
    filtered = filtered[
        filtered["Suburb"].str.contains(SEARCH_FILTER, case=False, na=False)
    ]

print(f"Loaded {len(df)} suburbs; {len(filtered)} match local filters.")
print(
    filtered[
        [
            "Suburb",
            "GV2025 Median Valuation (ZAR)",
            "Rate per sqm (ZAR)",
            "Residential Properties",
            "GV2022 to GV2025 Change (%)",
        ]
    ]
    .sort_values(by="GV2025 Median Valuation (ZAR)", ascending=False)
    .head(15)
    .to_string(index=False)
)`;
  }

  if (template === 'growth_outliers') {
    return `import pandas as pd

# -------------------------------------------------------------------------
# Offline GV2022 -> GV2025 Growth Outlier Screener
# Source: City of Cape Town Open Data Portal (GV2025 municipal valuation roll)
# Run locally after exporting capewise_gv2025_suburbs.csv from CapeWise.
# -------------------------------------------------------------------------

CSV_PATH = "capewise_gv2025_suburbs.csv"
MIN_PROPERTIES = ${minPropertyCount}

df = pd.read_csv(CSV_PATH)
eligible = df[
    (df["Residential Properties"].fillna(0) >= MIN_PROPERTIES)
    & df["GV2022 to GV2025 Change (%)"].notna()
].copy()

median_growth = eligible["GV2022 to GV2025 Change (%)"].median()
outliers = eligible[eligible["GV2022 to GV2025 Change (%)"] > median_growth].sort_values(
    by="GV2022 to GV2025 Change (%)", ascending=False
)

print(f"Median GV2022->GV2025 change: {median_growth:.1f}%")
print(
    outliers[
        ["Suburb", "GV2025 Median Valuation (ZAR)", "GV2022 to GV2025 Change (%)", "Residential Properties"]
    ]
    .head(20)
    .to_string(index=False)
)`;
  }

  return `import pandas as pd
import numpy as np

# -------------------------------------------------------------------------
# Offline Rate-per-sqm Benchmark Script
# Source: City of Cape Town Open Data Portal (GV2025 municipal valuation roll)
# Run locally after exporting capewise_gv2025_suburbs.csv from CapeWise.
# -------------------------------------------------------------------------

CSV_PATH = "capewise_gv2025_suburbs.csv"
VALUATION_CAP_ZAR = ${valuationCapZar}
MIN_PROPERTIES = ${minPropertyCount}

df = pd.read_csv(CSV_PATH)
valid = df[
    df["Rate per sqm (ZAR)"].notna()
    & (df["GV2025 Median Valuation (ZAR)"].fillna(0) <= VALUATION_CAP_ZAR)
    & (df["Residential Properties"].fillna(0) >= MIN_PROPERTIES)
].copy()

if len(valid) == 0:
    print("No suburbs matched the active filters.")
else:
    q25, q50, q75 = np.percentile(valid["Rate per sqm (ZAR)"], [25, 50, 75])
    print(f"Matched suburbs: {len(valid)}")
    print(f"Rate/sqm quartiles (ZAR): P25={q25:,.0f} | Median={q50:,.0f} | P75={q75:,.0f}")
    print(
        valid[["Suburb", "Rate per sqm (ZAR)", "GV2025 Median Valuation (ZAR)", "Residential Properties"]]
        .sort_values(by="Rate per sqm (ZAR)", ascending=False)
        .head(15)
        .to_string(index=False)
    )`;
}

type SuburbSortKey = 'medianValueZar' | 'zarPerSqm' | 'propertyCount' | 'valueChangePct' | 'suburb';

interface UpstreamErrorState {
  status: number | null;
  code: string;
  message: string;
}

interface BigQueryResultRow {
  osm_id?: string | number;
  name?: string;
  amenity?: string;
  building?: string;
  highway?: string;
  shop?: string;
  feature_type?: string;
  geom?: string;
  lat?: number;
  lng?: number;
}

export interface AnalyticsPageProps {
  initialSummary?: SuburbSummaryResponse | null;
  initialSuburbs?: SuburbListItem[];
}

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

export const AnalyticsPage: React.FC<AnalyticsPageProps> = ({
  initialSummary = null,
  initialSuburbs,
}) => {
  useRouteMeta({ title: 'Property Market Analytics — CapeWise GIS' });
  const { toast } = useToast();
  const { profile } = useProfile();

  const hasInitialData = initialSummary !== null;

  // CoCT Open Data Portal provenance banner state
  const [isBannerDismissed, setIsBannerDismissed] = useState<boolean>(() =>
    readSuburbTermsAcknowledged(),
  );

  // Live GV2025 suburb data state
  const [summary, setSummary] = useState<SuburbSummaryResponse | null>(initialSummary);
  const [suburbs, setSuburbs] = useState<SuburbListItem[]>(initialSuburbs ?? []);
  const [totalRecords, setTotalRecords] = useState<number>(
    initialSummary?.totalSuburbs ?? initialSuburbs?.length ?? 0,
  );
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [sortBy, setSortBy] = useState<SuburbSortKey>('medianValueZar');
  const [isLoading, setIsLoading] = useState<boolean>(!hasInitialData);
  const [upstreamError, setUpstreamError] = useState<UpstreamErrorState | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  // AI Market Report state
  const [aiReport, setAiReport] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [reportScope, setReportScope] = useState<string>('');

  // Navigation tab state
  const [activeTab, setActiveTab] = useState<'market' | 'bigquery' | 'python'>('market');

  // BigQuery Spatial SQL Studio state (never auto-runs on tab switch)
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('cape_town_pois');
  const [bqLimit, setBqLimit] = useState<number>(50);
  const [bqRows, setBqRows] = useState<BigQueryResultRow[]>([]);
  const [isBqRunning, setIsBqRunning] = useState<boolean>(false);
  const [bqError, setBqError] = useState<string | null>(null);
  const [bqFeedback, setBqFeedback] = useState<{
    simulated: boolean;
    credentialsMissing: boolean;
    message: string;
  } | null>(null);

  // Suburb Filter & Export Workbench + Offline Python templates state
  const [workbenchSearch, setWorkbenchSearch] = useState<string>('');
  const [valuationCapZar, setValuationCapZar] = useState<number>(10_000_000);
  const [minPropertyCount, setMinPropertyCount] = useState<number>(0);
  const [pythonTemplate, setPythonTemplate] = useState<string>('valuation_bands');

  const isFirstSearchRef = useRef(true);
  useEffect(() => {
    if (isFirstSearchRef.current) {
      isFirstSearchRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (hasInitialData && reloadNonce === 0 && debouncedSearch === '' && sortBy === 'medianValueZar') {
      return;
    }

    const controller = new AbortController();

    const fetchLiveAnalytics = async () => {
      setIsLoading(true);
      setUpstreamError(null);

      try {
        const summaryParams = new URLSearchParams();
        if (debouncedSearch) {
          summaryParams.set('search', debouncedSearch);
        }
        const summaryUrl = summaryParams.toString()
          ? `/api/suburbs/summary?${summaryParams.toString()}`
          : '/api/suburbs/summary';

        const listParams = new URLSearchParams({
          search: debouncedSearch,
          sort: sortBy,
          dir: sortBy === 'suburb' ? 'asc' : 'desc',
          page: '1',
          pageSize: '100',
        });
        const listUrl = `/api/suburbs?${listParams.toString()}`;

        const [summaryRes, listRes] = await Promise.all([
          fetch(summaryUrl, { signal: controller.signal }),
          fetch(listUrl, { signal: controller.signal }),
        ]);

        if (!summaryRes.ok || !listRes.ok) {
          const failedRes = !summaryRes.ok ? summaryRes : listRes;
          let errorCode = failedRes.status === 504 ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE';
          let detail =
            failedRes.status === 504
              ? 'The City of Cape Town valuation roll timed out (HTTP 504). Please retry.'
              : `The City of Cape Town valuation roll is temporarily unavailable (HTTP ${failedRes.status}).`;
          try {
            const payload = await failedRes.json();
            if (typeof payload?.error === 'string') errorCode = payload.error;
            if (typeof payload?.detail === 'string') detail = payload.detail;
          } catch {
            // Keep default message when upstream error body is non-JSON
          }
          if (!controller.signal.aborted) {
            setSummary(null);
            setSuburbs([]);
            setTotalRecords(0);
            setUpstreamError({
              status: failedRes.status,
              code: errorCode,
              message: detail,
            });
          }
          return;
        }

        const [summaryData, listData] = await Promise.all([summaryRes.json(), listRes.json()]);
        if (controller.signal.aborted) return;

        setSummary(summaryData as SuburbSummaryResponse);
        const rows = Array.isArray(listData?.suburbs) ? (listData.suburbs as SuburbListItem[]) : [];
        setSuburbs(rows);
        setTotalRecords(typeof listData?.total === 'number' ? listData.total : rows.length);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (controller.signal.aborted) return;
        setSummary(null);
        setSuburbs([]);
        setTotalRecords(0);
        setUpstreamError({
          status: null,
          code: 'NETWORK_ERROR',
          message:
            err instanceof Error
              ? err.message
              : 'Unable to reach the City of Cape Town GV2025 valuation service.',
        });
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    };

    void fetchLiveAnalytics();
    return () => {
      controller.abort();
    };
  }, [debouncedSearch, sortBy, reloadNonce, hasInitialData]);

  const handleRetry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const sourceAttribution = summary?.source ?? DEFAULT_SOURCE_ATTRIBUTION;

  // Derived chart series from live GV2025 summary
  const topValuationChartData = useMemo(
    () =>
      (summary?.topByValuation ?? []).slice(0, 8).map((item) => ({
        name: item.suburb,
        value: item.medianValueZar ?? 0,
        propertyCount: item.propertyCount,
      })),
    [summary],
  );

  const valuationBandChartData = useMemo(
    () =>
      (summary?.valuationBands ?? []).map((band, index) => ({
        name: band.label,
        percentage: band.percentage,
        suburbCount: band.suburbCount,
        propertyCount: band.propertyCount,
        color: BAND_COLORS[index % BAND_COLORS.length],
      })),
    [summary],
  );

  const growthLeadersChartData = useMemo(
    () =>
      (summary?.topByGrowth ?? []).slice(0, 8).map((item, index) => ({
        name: item.suburb,
        value: item.valueChangePct ?? 0,
        medianValueZar: item.medianValueZar,
        color: GROWTH_BAR_COLORS[index % GROWTH_BAR_COLORS.length],
      })),
    [summary],
  );

  const topZarPerSqmChartData = useMemo(
    () =>
      (summary?.topByZarPerSqm ?? []).slice(0, 8).map((item) => ({
        name: item.suburb,
        value: item.zarPerSqm ?? 0,
        propertyCount: item.propertyCount,
      })),
    [summary],
  );

  // Client-side filtered rows for the Suburb Filter & Export Workbench
  const workbenchFilteredSuburbs = useMemo(() => {
    const needle = workbenchSearch.trim().toLowerCase();
    return suburbs.filter((row) => {
      if (needle && !row.suburb.toLowerCase().includes(needle)) {
        return false;
      }
      if (valuationCapZar > 0 && row.medianValueZar != null && row.medianValueZar > valuationCapZar) {
        return false;
      }
      if (minPropertyCount > 0 && row.propertyCount < minPropertyCount) {
        return false;
      }
      return true;
    });
  }, [suburbs, workbenchSearch, valuationCapZar, minPropertyCount]);

  // Real CSV export using downloadBlob (no artificial delay)
  const handleExportCSV = useCallback(
    (rowsToExport: SuburbListItem[] = suburbs, filenamePrefix = 'capewise_gv2025_suburbs') => {
      if (rowsToExport.length === 0) return;
      const csv = buildSuburbCsv(rowsToExport, sourceAttribution);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const suffix = debouncedSearch ? `_${debouncedSearch.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}` : '';
      downloadBlob(blob, `${filenamePrefix}${suffix}.csv`);
      toast({
        title: 'CSV Exported',
        description: `Downloaded ${rowsToExport.length.toLocaleString()} live GV2025 suburb rows with CoCT attribution.`,
        variant: 'info',
      });
    },
    [suburbs, sourceAttribution, debouncedSearch, toast],
  );

  // Real JSON export using downloadBlob
  const handleExportJSON = useCallback(
    (
      rowsToExport: SuburbListItem[] = suburbs,
      filenamePrefix = 'capewise_gv2025_suburbs',
      activeFilters: Record<string, string | number | null> = {
        search: debouncedSearch || null,
        sort: sortBy,
      },
    ) => {
      if (rowsToExport.length === 0) return;
      const json = buildSuburbJson(rowsToExport, sourceAttribution, activeFilters);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const suffix = debouncedSearch ? `_${debouncedSearch.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}` : '';
      downloadBlob(blob, `${filenamePrefix}${suffix}.json`);
      toast({
        title: 'JSON Exported',
        description: `Downloaded ${rowsToExport.length.toLocaleString()} live GV2025 suburb records with CoCT provenance metadata.`,
        variant: 'info',
      });
    },
    [suburbs, sourceAttribution, debouncedSearch, sortBy, toast],
  );

  // Offline Python & Jupyter starter template downloads
  const generatedPythonCode = useMemo(
    () => getOfflinePythonTemplate(pythonTemplate, valuationCapZar, minPropertyCount, workbenchSearch),
    [pythonTemplate, valuationCapZar, minPropertyCount, workbenchSearch],
  );

  const handleDownloadPyScript = () => {
    const blob = new Blob([generatedPythonCode], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, `capewise_gv2025_offline_${pythonTemplate}.py`);
  };

  const handleDownloadNotebook = () => {
    const jupyterJson = {
      cells: [
        {
          cell_type: 'markdown',
          metadata: {},
          source: [
            '# CapeWise Offline GV2025 Suburb Analysis Notebook\n\n',
            'Offline starter template for analyzing CSV exports from the City of Cape Town Open Data Portal GV2025 municipal valuation roll.\n\n',
            '### Prerequisites\n',
            '1. Export `capewise_gv2025_suburbs.csv` from the Suburb Workbench tab.\n',
            '2. Install local dependencies: `pip install pandas numpy`\n',
          ],
        },
        {
          cell_type: 'code',
          execution_count: null,
          metadata: {},
          outputs: [],
          source: generatedPythonCode.split('\n').map((line) => `${line}\n`),
        },
      ],
      metadata: {
        kernelspec: {
          display_name: 'Python 3 (ipykernel)',
          language: 'python',
          name: 'python3',
        },
        language_info: {
          name: 'python',
        },
      },
      nbformat: 4,
      nbformat_minor: 2,
    };

    const blob = new Blob([JSON.stringify(jupyterJson, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    downloadBlob(blob, `capewise_gv2025_offline_${pythonTemplate}.ipynb`);
  };

  // Gemini AI Market Report grounded in live GV2025 summary
  const activeScopeLabel = debouncedSearch
    ? `Cape Town Suburbs matching "${debouncedSearch}"`
    : 'Cape Town Metro (GV2025 Roll)';

  useEffect(() => {
    if (reportScope && reportScope !== activeScopeLabel) {
      setAiReport('');
    }
  }, [activeScopeLabel, reportScope]);

  const handleGenerateAiReport = async () => {
    if (!summary) return;
    setIsGenerating(true);
    setAiReport('');
    try {
      const liveSummaryPayload = JSON.stringify({
        scope: activeScopeLabel,
        source: summary.source,
        totalSuburbs: summary.totalSuburbs,
        valuedSuburbs: summary.valuedSuburbs,
        totalProperties: summary.totalProperties,
        medianValuationZar: summary.medianValuationZar,
        medianZarPerSqm: summary.medianZarPerSqm,
        medianValueChangePct: summary.medianValueChangePct,
        valuationBands: summary.valuationBands,
        topByValuation: summary.topByValuation.slice(0, 5).map((s) => ({
          suburb: s.suburb,
          medianValueZar: s.medianValueZar,
          zarPerSqm: s.zarPerSqm,
          propertyCount: s.propertyCount,
          valueChangePct: s.valueChangePct,
        })),
        topByGrowth: summary.topByGrowth.slice(0, 5).map((s) => ({
          suburb: s.suburb,
          valueChangePct: s.valueChangePct,
          medianValueZar: s.medianValueZar,
        })),
      });

      const prompt = `
        You are a senior spatial urban economist and real estate data analyst specializing in Cape Town, South Africa.
        Analyze this live City of Cape Town General Valuation 2025 (GV2025) municipal valuation roll dataset for "${activeScopeLabel}":

        ${liveSummaryPayload}

        Write an executive urban intelligence brief grounded strictly in the provided GV2025 metrics. Include:
        1. **Market Overview**: Summarize metro valuation medians, rate per sqm, and residential property coverage.
        2. **Valuation Band Distribution**: Interpret how suburbs cluster across the ZAR valuation tiers.
        3. **GV2022 to GV2025 Shift**: Highlight growth leaders and municipal valuation trajectory.
        4. **Investor & Planning Takeaways**: Practical observations for property benchmarking and due diligence.

        Use clean Markdown with bold headers and concise bullet points. Do not invent metrics not present in the payload.
      `;

      const result = await geminiService.generateText(prompt);
      if (result) {
        setAiReport(result);
        setReportScope(activeScopeLabel);
      } else {
        setAiReport('Unable to load AI insights. Verify that the server-side Gemini API key is configured.');
      }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'Unexpected error';
      setAiReport(`Error connecting to Gemini API proxy: ${message}`);
    } finally {
      setIsGenerating(false);
    }
  };

  // BigQuery Spatial SQL Studio execution (manual user action only)
  const activeSqlTemplate =
    ST_SQL_TEMPLATES.find((tmpl) => tmpl.id === selectedTemplateId) || ST_SQL_TEMPLATES[0];

  const isStandardUserRole =
    profile?.role === 'STANDARD_USER' || profile?.role === 'standard_user';

  const handleRunBqQuery = async (templateIdOverride?: string, limitOverride?: number) => {
    const targetTemplateId = templateIdOverride || selectedTemplateId;
    const clampedLimit = Math.min(100, Math.max(1, Math.trunc(limitOverride ?? bqLimit)));
    setIsBqRunning(true);
    setBqError(null);
    setBqFeedback(null);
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
        if (data.simulated) {
          setBqFeedback({
            simulated: true,
            credentialsMissing: Boolean(data.credentialsMissing),
            message:
              data.message ||
              'Cloud BigQuery credentials are not configured. Displaying the 7-row static Cape Town OSM sample preview.',
          });
        }
      } else {
        setBqError(data.error || 'Failed to execute BigQuery template.');
      }
    } catch (e: unknown) {
      setBqError(e instanceof Error ? e.message : 'An unexpected network error occurred.');
    } finally {
      setIsBqRunning(false);
    }
  };

  const KpiSkeleton = () => (
    <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm min-h-[128px] flex flex-col justify-between">
      <div className="flex items-center justify-between">
        <div className="h-4 bg-surface-200 rounded w-1/3" />
        <div className="w-8 h-8 bg-surface-100 rounded-lg" />
      </div>
      <div className="space-y-2 mt-4">
        <div className="h-7 bg-surface-200 rounded w-1/2" />
        <div className="h-3 bg-surface-100 rounded w-2/3" />
      </div>
    </div>
  );

  const ChartSkeleton = () => (
    <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm flex flex-col justify-between min-h-[352px]">
      <div>
        <div className="h-5 bg-surface-200 rounded w-2/3" />
        <div className="h-3 bg-surface-100 rounded w-1/2 mt-2" />
      </div>
      <div className="h-48 bg-surface-100/60 rounded-lg mt-6 flex items-end justify-between p-4 gap-2">
        <div className="bg-surface-200 w-1/12 h-1/4 rounded-t-md" />
        <div className="bg-surface-200 w-1/12 h-1/2 rounded-t-md" />
        <div className="bg-surface-200 w-1/12 h-3/4 rounded-t-md" />
        <div className="bg-surface-200 w-1/12 h-2/3 rounded-t-md" />
        <div className="bg-surface-200 w-1/12 h-5/6 rounded-t-md" />
      </div>
    </div>
  );

  return (
    <div id="analytics-page" className="flex-1 overflow-y-auto bg-surface-50 p-6 font-sans">
      <div className="max-w-7xl mx-auto space-y-6 pb-12">
        {/* Header Block */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-surface-200 pb-5">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="bg-primary-50 text-primary-700 text-xs font-mono py-1 px-2.5 rounded-sm uppercase tracking-wider font-semibold">
                GV2025 Valuation Intelligence
              </span>
              <span className="text-state-success bg-state-success-bg border border-state-success-border text-[10px] font-mono py-0.5 px-2 rounded-sm font-bold flex items-center gap-1">
                ● LIVE MUNICIPAL ROLL
              </span>
            </div>
            <h1 className="text-3xl font-extrabold text-surface-900 tracking-tight mt-1 font-display">
              Property Market Analytics
            </h1>
            <p className="text-surface-600 mt-0.5 text-sm">
              Live City of Cape Town GV2025 suburb valuations, rate per m² benchmarks, and GV2022 to GV2025 shifts.
            </p>
          </div>

          {/* Search, Sort & Export Actions */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 bg-surface-50 border border-surface-200 rounded-lg px-3 py-2 shadow-sm focus-within:ring-2 focus-within:ring-focus-ring focus-within:border-primary-500">
              <Search className="h-4 w-4 text-surface-500 shrink-0" aria-hidden="true" />
              <label htmlFor="analytics-suburb-search" className="sr-only">
                Filter Cape Town suburbs
              </label>
              <input
                id="analytics-suburb-search"
                name="suburbSearch"
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Filter suburbs (e.g. Sea Point)"
                aria-label="Filter Cape Town suburbs"
                className="text-sm text-surface-800 bg-transparent focus:outline-none w-48 sm:w-56"
              />
            </div>

            <div className="flex items-center gap-1.5 bg-surface-50 border border-surface-200 rounded-lg px-3 py-2 shadow-sm focus-within:ring-2 focus-within:ring-focus-ring focus-within:border-primary-500">
              <label htmlFor="analytics-sort-select" className="sr-only">
                Sort suburbs by metric
              </label>
              <select
                id="analytics-sort-select"
                name="sortBy"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SuburbSortKey)}
                aria-label="Sort suburbs by metric"
                className="text-sm font-semibold text-surface-800 bg-transparent focus:outline-none cursor-pointer border-0"
              >
                <option value="medianValueZar">Sort: Median Valuation</option>
                <option value="zarPerSqm">Sort: Rate / m²</option>
                <option value="valueChangePct">Sort: GV2022–2025 Growth</option>
                <option value="propertyCount">Sort: Property Count</option>
                <option value="suburb">Sort: Suburb Name (A–Z)</option>
              </select>
            </div>

            <Button
              id="export-analytics-csv-btn"
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoading || suburbs.length === 0}
              onClick={() => handleExportCSV(suburbs)}
              className="flex items-center gap-1.5 text-xs bg-surface-50 text-surface-700 hover:bg-surface-100 border border-surface-200 rounded-lg shadow-sm transition h-10 px-4 shrink-0"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> Export CSV
            </Button>

            <Button
              id="export-analytics-json-btn"
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoading || suburbs.length === 0}
              onClick={() => handleExportJSON(suburbs)}
              className="flex items-center gap-1.5 text-xs bg-surface-50 text-surface-700 hover:bg-surface-100 border border-surface-200 rounded-lg shadow-sm transition h-10 px-4 shrink-0"
            >
              <FileJson className="h-4 w-4" aria-hidden="true" /> Export JSON
            </Button>
          </div>
        </div>

        {/* CoCT Open Data Portal Commercial Clearance & Provenance Banner */}
        {!isBannerDismissed && (
          <SuburbTermsOfUseBanner onDismiss={() => setIsBannerDismissed(true)} />
        )}

        {/* Navigation Tabs */}
        <Tabs
          value={activeTab}
          activationMode="manual"
          onValueChange={(value) => {
            setActiveTab(value as 'market' | 'bigquery' | 'python');
          }}
          className="space-y-6"
        >
          <TabsList
            variant="underline"
            aria-label="Analytics views"
            className="mt-2 shrink-0 gap-6"
          >
            <TabsTrigger
              variant="underline"
              value="market"
              id="tab-market-analytics"
              className="px-5 py-3 font-semibold text-sm font-sans data-[state=active]:font-bold"
            >
              <TrendingUp aria-hidden="true" className="w-4 h-4" /> Property Market Intelligence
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
            <TabsTrigger
              variant="underline"
              value="python"
              id="tab-python-sandbox"
              className="px-5 py-3 font-semibold text-sm font-sans data-[state=active]:font-bold"
            >
              <Code2 aria-hidden="true" className="w-4 h-4 text-primary-600" /> Suburb Workbench &amp; Offline Scripts
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: Live GV2025 Property Market Intelligence */}
          <TabsContent value="market" className="mt-0 space-y-6">
            {upstreamError ? (
              <InlineAlert variant="error" className="p-5 rounded-xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 w-full">
                  <div className="space-y-1">
                    <h2 className="text-sm font-bold">
                      Municipal Valuation Roll Temporarily Unavailable
                      {upstreamError.status ? ` (HTTP ${upstreamError.status})` : ''}
                    </h2>
                    <p className="text-xs leading-relaxed">
                      {upstreamError.message} CapeWise does not substitute static seed figures when the live City of Cape Town GV2025 service cannot be reached.
                    </p>
                  </div>
                  <Button
                    id="retry-suburbs-fetch-btn"
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleRetry}
                    className="shrink-0 min-h-[44px] flex items-center gap-1.5"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" /> Retry live fetch
                  </Button>
                </div>
              </InlineAlert>
            ) : !isLoading && summary && summary.totalSuburbs === 0 ? (
              <div className="bg-surface-50 border border-surface-200 rounded-xl p-10 text-center space-y-3">
                <Search className="h-8 w-8 text-surface-400 mx-auto" aria-hidden="true" />
                <h2 className="text-base font-bold text-surface-900">No suburbs matched &ldquo;{debouncedSearch}&rdquo;</h2>
                <p className="text-xs text-surface-600 max-w-md mx-auto">
                  Try clearing or broadening your suburb search term to inspect live GV2025 municipal valuation roll benchmarks.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedSearch('');
                  }}
                >
                  Clear search filter
                </Button>
              </div>
            ) : (
              <>
                {/* Scope Banner — fixed primary-900/950 tokens for light + dark contrast */}
                <div className="bg-linear-to-r from-primary-900 to-primary-950 text-white rounded-xl p-5 shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <span className="text-primary-300 font-semibold font-mono text-[10px] tracking-widest uppercase">
                      Live GV2025 Municipal Valuation Roll
                    </span>
                    <h2 className="text-xl md:text-2xl font-bold font-display">{activeScopeLabel}</h2>
                    <p className="text-xs text-primary-200">
                      {summary?.provenanceBadge ?? COCT_GV2025_PROVENANCE_BADGE}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="bg-white/10 px-4 py-2.5 rounded-lg border border-white/10">
                      <span className="block text-[10px] text-primary-200 uppercase tracking-wider font-mono">
                        Suburbs Indexed
                      </span>
                      <span className="text-lg font-bold font-mono tabular-nums">
                        {isLoading ? '...' : (summary?.totalSuburbs ?? 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="bg-white/10 px-4 py-2.5 rounded-lg border border-white/10">
                      <span className="block text-[10px] text-primary-200 uppercase tracking-wider font-mono">
                        Residential Properties
                      </span>
                      <span className="text-lg font-bold font-mono tabular-nums">
                        {isLoading ? '...' : (summary?.totalProperties ?? 0).toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Live GV2025 KPI Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {isLoading || !summary ? (
                    <>
                      <KpiSkeleton />
                      <KpiSkeleton />
                      <KpiSkeleton />
                      <KpiSkeleton />
                    </>
                  ) : (
                    <>
                      <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm hover:shadow-md transition">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-surface-600 font-semibold uppercase tracking-wider">
                            Median Valuation (GV2025)
                          </span>
                          <div className="p-1.5 bg-primary-50 rounded-lg text-primary-600">
                            <Coins className="h-4 w-4" aria-hidden="true" />
                          </div>
                        </div>
                        <div className="mt-4">
                          <h3 className="text-2xl font-black text-surface-900 font-mono tracking-tight tabular-nums">
                            {summary.medianValuationZar != null ? formatZar(summary.medianValuationZar) : 'N/A'}
                          </h3>
                          <p className="text-xs text-surface-600 mt-1">
                            Across {summary.valuedSuburbs.toLocaleString()} valued suburbs
                          </p>
                        </div>
                      </div>

                      <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm hover:shadow-md transition">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-surface-600 font-semibold uppercase tracking-wider">
                            Median Rate / m²
                          </span>
                          <div className="p-1.5 bg-primary-50 rounded-lg text-primary-600">
                            <Scaling className="h-4 w-4" aria-hidden="true" />
                          </div>
                        </div>
                        <div className="mt-4">
                          <h3 className="text-2xl font-black text-surface-900 font-mono tracking-tight tabular-nums">
                            {summary.medianZarPerSqm != null ? formatZar(summary.medianZarPerSqm) : 'N/A'}{' '}
                            <span className="text-xs font-normal text-surface-600 font-sans">/m²</span>
                          </h3>
                          <p className="text-xs text-surface-600 mt-1">
                            GV2025 median valuation / land extent
                          </p>
                        </div>
                      </div>

                      <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm hover:shadow-md transition">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-surface-600 font-semibold uppercase tracking-wider">
                            GV2022 → GV2025 Shift
                          </span>
                          <div className="p-1.5 bg-primary-50 rounded-lg text-primary-600">
                            <TrendingUp className="h-4 w-4" aria-hidden="true" />
                          </div>
                        </div>
                        <div className="mt-4">
                          <h3 className="text-2xl font-black text-surface-900 font-mono tracking-tight tabular-nums">
                            {summary.medianValueChangePct != null
                              ? `${summary.medianValueChangePct > 0 ? '+' : ''}${summary.medianValueChangePct}%`
                              : 'N/A'}
                          </h3>
                          <p className="text-xs text-surface-600 mt-1 flex items-center gap-1">
                            {summary.medianValueChangePct != null && summary.medianValueChangePct >= 0 ? (
                              <span className="text-state-success font-bold flex items-center">
                                <ArrowUpRight className="h-3.5 w-3.5 inline" aria-hidden="true" /> Median roll uplift
                              </span>
                            ) : summary.medianValueChangePct != null ? (
                              <span className="text-state-error font-bold flex items-center">
                                <ArrowDownRight className="h-3.5 w-3.5 inline" aria-hidden="true" /> Median roll decline
                              </span>
                            ) : (
                              <span>No GV2022 baseline available</span>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm hover:shadow-md transition">
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-surface-600 font-semibold uppercase tracking-wider">
                            Properties on Roll
                          </span>
                          <div className="p-1.5 bg-primary-50 rounded-lg text-primary-600">
                            <Building2 className="h-4 w-4" aria-hidden="true" />
                          </div>
                        </div>
                        <div className="mt-4">
                          <h3 className="text-2xl font-black text-surface-900 font-mono tracking-tight tabular-nums">
                            {summary.totalProperties.toLocaleString()}
                          </h3>
                          <p className="text-xs text-surface-600 mt-1">
                            Residential properties across {summary.totalSuburbs.toLocaleString()} suburbs
                          </p>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* 2x2 Accessible Recharts Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Chart 1: Top Suburbs by GV2025 Median Valuation */}
                  {isLoading || !summary ? (
                    <ChartSkeleton />
                  ) : (
                    <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between">
                          <h3 className="text-base font-bold text-surface-900 tracking-tight font-display">
                            Top Suburbs by GV2025 Median Valuation
                          </h3>
                          <span className="text-[10px] bg-surface-100 font-mono text-surface-600 py-0.5 px-2 rounded-sm uppercase font-semibold">
                            GV2025 Roll
                          </span>
                        </div>
                        <p className="text-xs text-surface-600 mt-0.5">
                          Highest median residential valuations in the active City of Cape Town GV2025 selection.
                        </p>
                      </div>

                      <AccessibleChartContainer
                        label="Top suburbs by GV2025 median valuation bar chart"
                        summary={
                          topValuationChartData.length > 0
                            ? `${activeScopeLabel} top ${topValuationChartData.length} suburbs by GV2025 median valuation, led by ${topValuationChartData[0].name} at ${formatZar(topValuationChartData[0].value)}.`
                            : `${activeScopeLabel} top suburbs by GV2025 median valuation.`
                        }
                        tableData={{
                          caption: `Top Suburbs by GV2025 Median Valuation (${activeScopeLabel})`,
                          headers: ['Suburb', 'GV2025 Median Valuation', 'Properties'],
                          rows: topValuationChartData.map((row) => [
                            row.name,
                            formatZar(row.value),
                            row.propertyCount.toLocaleString(),
                          ]),
                        }}
                        className="h-[300px] min-h-[300px] mt-6"
                      >
                        <ResponsiveContainer width="100%" height={300} minHeight={280} minWidth={100}>
                          <BarChart
                            data={topValuationChartData}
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
                              formatter={(val) => [formatZar(Number(val)), 'Median Valuation']}
                              contentStyle={{ ...CHART_TOOLTIP_CONTENT_STYLE, fontFamily: 'sans-serif' }}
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
                  )}

                  {/* Chart 2: Valuation Band Distribution (Donut + visible legend, no redundant sr-only table) */}
                  {isLoading || !summary ? (
                    <ChartSkeleton />
                  ) : (
                    <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between">
                          <h3 className="text-base font-bold text-surface-900 tracking-tight font-display">
                            Valuation Band Distribution
                          </h3>
                          <span className="text-[10px] bg-surface-100 font-mono text-surface-600 py-0.5 px-2 rounded-sm uppercase font-semibold">
                            Suburb Share
                          </span>
                        </div>
                        <p className="text-xs text-surface-600 mt-0.5">
                          Share of valued Cape Town suburbs grouped by GV2025 median valuation band.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center mt-6">
                        <AccessibleChartContainer
                          label="Valuation band distribution donut chart"
                          summary={
                            valuationBandChartData.length > 0
                              ? `${activeScopeLabel} valuation bands: ${valuationBandChartData
                                  .map((band) => `${band.name} ${band.percentage}% (${band.suburbCount} suburbs)`)
                                  .join(', ')}.`
                              : `${activeScopeLabel} valuation band distribution.`
                          }
                          className="h-[300px] min-h-[300px]"
                        >
                          <ResponsiveContainer width="100%" height={300} minHeight={280} minWidth={100}>
                            <PieChart>
                              <Pie
                                data={valuationBandChartData}
                                cx="50%"
                                cy="50%"
                                innerRadius={60}
                                outerRadius={80}
                                paddingAngle={4}
                                dataKey="percentage"
                                shape={renderZoningPieShape}
                              />
                              <Tooltip
                                formatter={(val) => [`${val}%`, 'Of Valued Suburbs']}
                                contentStyle={{ ...CHART_TOOLTIP_CONTENT_STYLE, fontFamily: 'sans-serif' }}
                                itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                                labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                              />
                            </PieChart>
                          </ResponsiveContainer>
                        </AccessibleChartContainer>

                        <div className="space-y-3">
                          {valuationBandChartData.map((band) => (
                            <div
                              key={band.name}
                              className="flex items-center justify-between text-xs border-b border-surface-100 pb-2"
                            >
                              <div className="flex items-center gap-2">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: band.color }}
                                />
                                <span className="font-semibold text-surface-700 font-mono">{band.name}</span>
                              </div>
                              <div className="text-right tabular-nums">
                                <span className="block font-bold text-surface-900 font-mono">
                                  {band.percentage}%
                                </span>
                                <span className="block text-[10px] text-surface-600 font-medium">
                                  {band.suburbCount.toLocaleString()} suburbs · {band.propertyCount.toLocaleString()} props
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Chart 3: GV2022 to GV2025 Growth Leaders */}
                  {isLoading || !summary ? (
                    <ChartSkeleton />
                  ) : (
                    <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between">
                          <h3 className="text-base font-bold text-surface-900 tracking-tight font-display">
                            GV2022 → GV2025 Growth Leaders
                          </h3>
                          <span className="text-[10px] bg-surface-100 font-mono text-surface-600 py-0.5 px-2 rounded-sm uppercase font-semibold">
                            Roll Change %
                          </span>
                        </div>
                        <p className="text-xs text-surface-600 mt-0.5">
                          Suburbs with the largest percentage uplift between the GV2022 and GV2025 municipal rolls.
                        </p>
                      </div>

                      <AccessibleChartContainer
                        label="GV2022 to GV2025 growth leaders bar chart"
                        summary={
                          growthLeadersChartData.length > 0
                            ? `${activeScopeLabel} top ${growthLeadersChartData.length} growth leaders from GV2022 to GV2025, led by ${growthLeadersChartData[0].name} at ${growthLeadersChartData[0].value > 0 ? '+' : ''}${growthLeadersChartData[0].value}%.`
                            : `${activeScopeLabel} GV2022 to GV2025 growth leaders.`
                        }
                        tableData={{
                          caption: `GV2022 to GV2025 Growth Leaders (${activeScopeLabel})`,
                          headers: ['Suburb', 'GV2022 to GV2025 Change', 'GV2025 Median Valuation'],
                          rows: growthLeadersChartData.map((row) => [
                            row.name,
                            `${row.value > 0 ? '+' : ''}${row.value}%`,
                            row.medianValueZar != null ? formatZar(row.medianValueZar) : 'N/A',
                          ]),
                        }}
                        className="h-[300px] min-h-[300px] mt-6"
                      >
                        <ResponsiveContainer width="100%" height={300} minHeight={280} minWidth={100}>
                          <BarChart
                            layout="vertical"
                            data={growthLeadersChartData}
                            margin={{ top: 10, right: 16, left: 32, bottom: 5 }}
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
                              width={110}
                              tick={{ ...CHART_AXIS_TICK, fontSize: 10, fontWeight: 500 }}
                            />
                            <Tooltip
                              formatter={(val) => [`${Number(val) > 0 ? '+' : ''}${val}%`, 'GV2022 → GV2025']}
                              contentStyle={{ ...CHART_TOOLTIP_CONTENT_STYLE, fontFamily: 'sans-serif' }}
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
                  )}

                  {/* Chart 4: Top Suburbs by Rate per m² */}
                  {isLoading || !summary ? (
                    <ChartSkeleton />
                  ) : (
                    <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between">
                          <h3 className="text-base font-bold text-surface-900 tracking-tight font-display">
                            Top Suburbs by Rate per m² (ZAR/m²)
                          </h3>
                          <span className="text-[10px] bg-surface-100 font-mono text-surface-600 py-0.5 px-2 rounded-sm uppercase font-semibold">
                            Land Rate
                          </span>
                        </div>
                        <p className="text-xs text-surface-600 mt-0.5">
                          Highest GV2025 median valuation per square metre of median land extent.
                        </p>
                      </div>

                      <AccessibleChartContainer
                        label="Top suburbs by rate per square metre bar chart"
                        summary={
                          topZarPerSqmChartData.length > 0
                            ? `${activeScopeLabel} top ${topZarPerSqmChartData.length} suburbs by ZAR per square metre, led by ${topZarPerSqmChartData[0].name} at ${formatZar(topZarPerSqmChartData[0].value)} per square metre.`
                            : `${activeScopeLabel} top suburbs by rate per square metre.`
                        }
                        tableData={{
                          caption: `Top Suburbs by Rate per m² (${activeScopeLabel})`,
                          headers: ['Suburb', 'Rate per m² (ZAR)', 'Properties'],
                          rows: topZarPerSqmChartData.map((row) => [
                            row.name,
                            `${formatZar(row.value)} /m²`,
                            row.propertyCount.toLocaleString(),
                          ]),
                        }}
                        className="h-[300px] min-h-[300px] mt-6"
                      >
                        <ResponsiveContainer width="100%" height={300} minHeight={280} minWidth={100}>
                          <BarChart
                            data={topZarPerSqmChartData}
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
                              tickFormatter={(val) => `R${(Number(val) / 1000).toFixed(0)}k`}
                              tickLine={false}
                              axisLine={false}
                              tick={{ ...CHART_AXIS_TICK, fontSize: 9, fontFamily: 'monospace' }}
                            />
                            <Tooltip
                              formatter={(val) => [`${formatZar(Number(val))} /m²`, 'Rate / m²']}
                              contentStyle={{ ...CHART_TOOLTIP_CONTENT_STYLE, fontFamily: 'sans-serif' }}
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
                  )}
                </div>

                {/* Live Suburb Valuation Bands Strip */}
                {!isLoading && summary && (
                  <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm">
                    <div className="flex items-center justify-between border-b border-surface-100 pb-3 mb-4">
                      <div>
                        <h3 className="text-base font-bold text-surface-900 tracking-tight font-display">
                          GV2025 Valuation Band Breakdown
                        </h3>
                        <p className="text-xs text-surface-600">
                          Count of suburbs and residential properties across official GV2025 valuation tiers.
                        </p>
                      </div>
                      <span className="text-xs text-primary-700 bg-primary-50 font-mono px-2.5 py-1 rounded-sm uppercase font-semibold">
                        5 Tiers
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
                      {summary.valuationBands.map((band, i) => (
                        <div
                          key={band.label}
                          className="bg-surface-50 border border-surface-200 rounded-lg p-3.5 flex flex-col justify-between"
                        >
                          <span className="text-[10px] text-surface-600 font-mono tracking-wider font-semibold uppercase">
                            Band {i + 1}
                          </span>
                          <span className="text-sm font-bold text-surface-900 font-mono mt-1">
                            {band.label}
                          </span>
                          <div className="flex items-baseline gap-1.5 mt-2 tabular-nums">
                            <span className="text-lg font-black text-surface-900 font-mono">
                              {band.suburbCount.toLocaleString()}
                            </span>
                            <span className="text-[10px] text-surface-600 font-medium">suburbs</span>
                          </div>
                          <span className="text-[10px] text-surface-500 mt-0.5 tabular-nums">
                            {band.propertyCount.toLocaleString()} properties ({band.percentage}%)
                          </span>
                          <div className="w-full bg-surface-200 h-1 rounded-full mt-3 overflow-hidden">
                            <div
                              className="bg-primary-600 h-full rounded-full"
                              style={{ width: `${Math.min(100, Math.max(band.percentage > 0 ? 6 : 0, band.percentage))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Live Suburb Records Preview Table */}
                {!isLoading && suburbs.length > 0 && (
                  <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-surface-100 pb-3">
                      <div>
                        <h3 className="text-base font-bold text-surface-900 font-display">
                          Live GV2025 Suburb Benchmarks
                        </h3>
                        <p className="text-xs text-surface-600">
                          Showing {Math.min(15, suburbs.length)} of {totalRecords.toLocaleString()} matching suburbs from GET /api/suburbs.
                        </p>
                      </div>
                      <a
                        href="/app/suburbs"
                        className="text-xs font-semibold text-primary-600 hover:text-primary-700 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                      >
                        Open full Suburb Valuation Table →
                      </a>
                    </div>

                    <div className="overflow-x-auto border border-surface-200 rounded-lg">
                      <table className="w-full text-left text-xs border-collapse font-sans tabular-nums">
                        <caption className="sr-only">
                          Live GV2025 Cape Town suburb valuations, rate per square metre, property counts, percentage change, and provenance.
                        </caption>
                        <thead>
                          <tr className="bg-surface-100 border-b border-surface-200 font-bold text-surface-700">
                            <th scope="col" className="p-3">Suburb</th>
                            <th scope="col" className="p-3 text-right">GV2025 Median</th>
                            <th scope="col" className="p-3 text-right">Rate / m²</th>
                            <th scope="col" className="p-3 text-right">Properties</th>
                            <th scope="col" className="p-3 text-right">GV2022 → GV2025</th>
                            <th scope="col" className="p-3">Provenance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-100 text-surface-700">
                          {suburbs.slice(0, 15).map((row) => (
                            <tr key={row.suburb} className="hover:bg-surface-100/50 transition">
                              <td className="p-3 font-bold text-surface-900">{row.suburb}</td>
                              <td className="p-3 text-right font-mono">
                                {row.medianValueZar != null ? formatZar(row.medianValueZar) : '—'}
                              </td>
                              <td className="p-3 text-right font-mono">
                                {row.zarPerSqm != null ? `${formatZar(row.zarPerSqm)}/m²` : '—'}
                              </td>
                              <td className="p-3 text-right font-mono">
                                {row.propertyCount.toLocaleString()}
                              </td>
                              <td className="p-3 text-right font-mono">
                                {row.valueChangePct != null ? (
                                  <span
                                    className={
                                      row.valueChangePct >= 0
                                        ? 'text-state-success font-semibold'
                                        : 'text-state-error font-semibold'
                                    }
                                  >
                                    {row.valueChangePct > 0 ? '+' : ''}
                                    {row.valueChangePct}%
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="p-3 text-[11px] text-surface-600">
                                {row.provenanceBadge || COCT_GV2025_PROVENANCE_BADGE}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* AI-Assisted Market Outlook Section (Grounded in Live GV2025 Summary) */}
                <div className="bg-surface-50 border border-primary-200 rounded-xl shadow-sm p-6 relative overflow-hidden">
                  <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-b border-surface-200 pb-4 mb-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 bg-primary-600 rounded-lg shrink-0 flex items-center justify-center text-white shadow-sm">
                        <Sparkles className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-lg font-bold text-surface-900 tracking-tight font-display">
                            AI Market Brief
                          </h3>
                          <span className="bg-primary-100 text-primary-700 text-[10px] uppercase font-mono px-2 py-0.5 rounded-sm font-bold tracking-wider">
                            GV2025 Grounded
                          </span>
                        </div>
                        <p className="text-xs text-surface-600 mt-0.5">
                          Generate an executive market brief grounded in live GV2025 suburb metrics for {activeScopeLabel}.
                        </p>
                      </div>
                    </div>

                    <Button
                      id="ai-generate-insights-btn"
                      type="button"
                      onClick={handleGenerateAiReport}
                      loading={isGenerating}
                      disabled={isLoading || !summary || summary.totalSuburbs === 0}
                      className="bg-primary-600 hover:bg-primary-700 text-white font-semibold text-xs tracking-wide px-4 py-3 shrink-0 flex items-center gap-2 rounded-lg shadow-sm transition-all"
                    >
                      Generate AI Market Report
                    </Button>
                  </div>

                  {/* Report Display Box */}
                  <div className="bg-primary-950 text-surface-100 rounded-xl p-5 min-h-[140px] shadow-inner font-mono text-xs leading-relaxed border border-primary-900">
                    {isGenerating ? (
                      <div className="flex flex-col items-center justify-center h-40 gap-3 text-primary-200">
                        <Loader2 className="h-8 w-8 animate-spin text-primary-400" aria-hidden="true" />
                        <p className="text-xs tracking-widest uppercase">
                          Synthesizing live GV2025 market brief...
                        </p>
                      </div>
                    ) : aiReport ? (
                      <div className="max-w-none text-primary-100">
                        <div className="font-sans whitespace-pre-wrap leading-relaxed text-sm p-2 rounded-lg max-h-[480px] overflow-y-auto">
                          {aiReport}
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center justify-center h-32 gap-2 text-primary-200">
                        <Info className="h-5 w-5 text-primary-400" aria-hidden="true" />
                        <p className="font-sans text-center max-w-md">
                          No brief generated yet. Click <strong>&ldquo;Generate AI Market Report&rdquo;</strong> to summarize the active live GV2025 suburb benchmarks using the server-side Gemini API.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Disclosure Note citing GV2025 */}
                  <div className="flex items-center gap-2 mt-4 text-[11px] text-surface-600 font-sans">
                    <Info className="h-3.5 w-3.5 text-primary-600 shrink-0" aria-hidden="true" />
                    <span>
                      AI insights are synthesized from live City of Cape Town Open Data Portal General Valuation 2025 (GV2025) municipal valuation roll metrics. Independent verification remains the analyst&rsquo;s responsibility.
                    </span>
                  </div>
                </div>
              </>
            )}
          </TabsContent>

          {/* TAB 2: BigQuery Spatial SQL Studio (explicit setup state, no auto-run) */}
          <TabsContent value="bigquery" className="mt-0">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Sidebar - Templates & Configuration Notice */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex items-center gap-2">
                    <span className="p-1 px-2 border border-primary-200 bg-primary-50 text-primary-700 text-[10px] font-mono rounded font-bold uppercase">
                      Allowlisted Templates
                    </span>
                  </div>
                  <h2 className="text-sm font-bold text-surface-900 font-sans">
                    Cape Town OSM SQL Datasets
                  </h2>
                  <p className="text-xs text-surface-600 font-sans">
                    Select a read-only parameterized BigQuery spatial SQL template, then click Run Query or Load 7-Row OSM Preview below.
                  </p>

                  <div className="space-y-2 pt-2 border-t border-surface-100">
                    {ST_SQL_TEMPLATES.map((tmpl, idx) => (
                      <button
                        type="button"
                        id={`bq-template-btn-${idx}`}
                        key={tmpl.id}
                        onClick={() => {
                          setSelectedTemplateId(tmpl.id);
                          setBqLimit(tmpl.defaultLimit);
                        }}
                        className={`w-full text-left text-xs p-3 rounded-lg border transition-all font-medium flex flex-col gap-1 shadow-sm bg-surface-50 font-sans focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          selectedTemplateId === tmpl.id
                            ? 'border-primary-500 text-primary-700 ring-1 ring-primary-500/30'
                            : 'border-surface-200 hover:border-primary-400 text-surface-700 hover:text-primary-700'
                        }`}
                      >
                        <span className="font-bold">{tmpl.title}</span>
                        <span className="text-[10px] font-mono text-surface-500 line-clamp-1">
                          {tmpl.id} · default limit {tmpl.defaultLimit}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Explicit BigQuery Configuration Notice */}
                <div className="bg-linear-to-br from-primary-900 to-primary-950 text-white rounded-xl p-5 shadow-md border border-primary-800 space-y-3">
                  <div className="flex items-center gap-2 text-primary-300">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="text-[10px] font-bold tracking-wider uppercase font-mono">
                      Cloud Credentials Required for Live Queries
                    </span>
                  </div>
                  <h3 className="text-xs font-bold text-primary-100 font-sans">
                    BigQuery Environment Setup
                  </h3>
                  <p className="text-[11px] text-primary-200 leading-relaxed font-sans">
                    Live BigQuery execution requires <strong>GOOGLE_APPLICATION_CREDENTIALS</strong> or{' '}
                    <strong>BIGQUERY_PROJECT_ID</strong> to be configured on the API server. Queries are restricted to server-owned allowlisted templates with a 100 MB billing cap.
                  </p>
                  <p className="text-[11px] text-primary-100 bg-white/10 p-2.5 rounded border border-white/15 font-sans">
                    When credentials are absent, this tab will not auto-run mock results. Click the preview action manually to inspect the labeled 7-row static Cape Town OSM sample table.
                  </p>
                </div>
              </div>

              {/* Right Panel - Read-Only SQL Preview & Manual Execution */}
              <div className="lg:col-span-8 space-y-6">
                <div className="bg-primary-950 border border-primary-900 rounded-xl p-5 shadow-md space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Database className="h-4 w-4 text-primary-400" aria-hidden="true" />
                      <span className="text-[11px] font-bold text-primary-300 font-mono tracking-widest uppercase">
                        BigQuery GIS SQL Console
                      </span>
                    </div>
                    <span className="text-[10px] font-mono border border-primary-800 text-primary-200 px-2 py-0.5 rounded uppercase font-bold bg-primary-900">
                      ALLOWLISTED TEMPLATE
                    </span>
                  </div>

                  <div className="relative">
                    <textarea
                      id="bq-sql-template-preview"
                      aria-label="Allowlisted BigQuery SQL template preview (read-only)"
                      value={activeSqlTemplate.sql}
                      readOnly
                      className="w-full min-h-[160px] p-4 bg-primary-950 text-primary-100 font-mono text-xs rounded-lg border border-primary-800 focus:outline-none focus:ring-2 focus:ring-primary-500/50 transition-all leading-relaxed"
                      spellCheck={false}
                    />
                    <div className="absolute top-2 right-2 text-[10px] font-mono text-primary-300 bg-primary-900 px-2 py-0.5 rounded border border-primary-800">
                      READ-ONLY TEMPLATE
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 text-xs text-primary-200 font-sans">
                    <label htmlFor="bq-row-limit" className="font-mono text-[11px] text-primary-200">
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
                      className="w-24 px-2.5 py-1.5 bg-primary-900 text-primary-100 font-mono text-xs rounded-md border border-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-400"
                    />
                  </div>

                  {bqError && (
                    <InlineAlert variant="error" className="leading-relaxed gap-2 font-sans">
                      <span>{bqError}</span>
                    </InlineAlert>
                  )}

                  {bqFeedback && (
                    <InlineAlert variant="warning" className="leading-relaxed gap-2 font-sans">
                      <div>
                        <span className="font-bold">Static Sample Preview: </span>
                        {bqFeedback.message}
                      </div>
                    </InlineAlert>
                  )}

                  <div className="flex justify-end pt-2">
                    <Button
                      id="run-bq-query-btn"
                      type="button"
                      loading={isBqRunning}
                      onClick={() => handleRunBqQuery()}
                      disabled={isStandardUserRole}
                      className="bg-primary-600 hover:bg-primary-700 text-white text-xs font-bold py-2.5 px-6 rounded-lg shadow-sm flex items-center gap-1.5 font-sans"
                      title={
                        isStandardUserRole
                          ? 'Requires Workspace Administrator role'
                          : 'Execute BigQuery template or load 7-row OSM sample preview'
                      }
                    >
                      {!isBqRunning && <Play className="w-3.5 h-3.5 fill-white" aria-hidden="true" />}{' '}
                      Run Query / Load 7-Row OSM Preview
                      {isStandardUserRole && (
                        <Lock className="w-3 h-3 ml-1.5 opacity-80" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </div>

                {/* Query Results Section */}
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex items-center justify-between border-b border-surface-100 pb-3 font-sans">
                    <div className="space-y-0.5">
                      <h2 className="text-sm font-bold text-surface-900 font-sans">
                        Query Results ({bqRows.length} rows returned)
                      </h2>
                      <p className="text-[11px] text-surface-600 font-sans">
                        Tabular output for the selected allowlisted BigQuery OpenStreetMap template.
                      </p>
                    </div>
                    {bqRows.length > 0 && (
                      <span
                        className={`text-[10px] font-mono py-0.5 px-2.5 rounded font-bold border ${
                          bqFeedback?.simulated
                            ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                            : 'bg-state-success-bg text-state-success border-state-success-border'
                        }`}
                      >
                        {bqFeedback?.simulated ? 'STATIC OSM PREVIEW' : 'LIVE BIGQUERY'}
                      </span>
                    )}
                  </div>

                  {bqRows.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12 text-center text-surface-600 gap-2 font-sans">
                      <Database className="w-9 h-9 text-surface-300 mb-1" aria-hidden="true" />
                      <p className="text-xs font-semibold text-surface-800">
                        No BigQuery job has been executed yet.
                      </p>
                      <p className="text-xs max-w-md">
                        Configure <code>GOOGLE_APPLICATION_CREDENTIALS</code> / <code>BIGQUERY_PROJECT_ID</code> for live warehouse runs, or click <strong>&ldquo;Run Query / Load 7-Row OSM Preview&rdquo;</strong> to inspect the labeled static sample table.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto border border-surface-200 rounded-lg">
                      <table className="w-full text-left text-xs border-collapse font-sans tabular-nums">
                        <caption className="sr-only">
                          BigQuery spatial results with OSM identifier, name, feature class, geometry preview and actions.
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
                        <tbody className="divide-y divide-surface-100 text-surface-700">
                          {bqRows.map((row, idx) => (
                            <tr key={`osm-row-${row.osm_id || idx}`} className="hover:bg-surface-100/50 transition">
                              <td className="p-3 font-mono font-bold text-[11px] text-surface-600">
                                {row.osm_id}
                              </td>
                              <td className="p-3 font-bold text-surface-900">{row.name}</td>
                              <td className="p-3 capitalize">
                                <span className="p-1 px-1.5 bg-primary-50 border border-primary-100 text-primary-700 rounded text-[10px] font-semibold">
                                  {row.amenity || row.building || row.highway || row.feature_type || 'Point'}
                                </span>
                              </td>
                              <td className="p-3 font-mono text-[10px] text-surface-600 max-w-[200px] truncate">
                                {row.geom || `POINT(${row.lng} ${row.lat})`}
                              </td>
                              <td className="p-3 text-right">
                                {row.lat && row.lng ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const event = new CustomEvent('gis:highlight', {
                                        detail: { lat: row.lat, lng: row.lng, label: row.name },
                                      });
                                      window.dispatchEvent(event);
                                      toast({
                                        title: 'Locating on Map',
                                        description: `Flying viewport to ${row.name} [${row.lat}, ${row.lng}]. Open Map tab to view.`,
                                        variant: 'info',
                                      });
                                    }}
                                    className="inline-flex items-center min-h-6 text-[10px] font-bold text-primary-600 hover:text-primary-800 border border-primary-200 hover:border-primary-400 py-1 px-2.5 rounded hover:bg-primary-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                  >
                                    Locate on Map
                                  </button>
                                ) : (
                                  <span className="text-[10px] italic text-surface-500 font-sans">
                                    No geo values
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </TabsContent>

          {/* TAB 3: Live Suburb Filter & Export Workbench + Offline Python/Jupyter Templates */}
          <TabsContent value="python" className="mt-0 space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Live Client-Side Filter Controls + Offline Script Downloads */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex items-center gap-2">
                    <span className="p-1 px-2 border border-primary-200 bg-primary-50 text-primary-700 text-[10px] font-mono rounded font-bold uppercase flex items-center gap-1">
                      <Filter className="h-3 w-3" aria-hidden="true" /> Live GV2025 Filter Workbench
                    </span>
                  </div>
                  <h2 className="text-sm font-bold text-surface-900 font-display">
                    Filter &amp; Export Live Suburbs
                  </h2>
                  <p className="text-xs text-surface-600 leading-relaxed">
                    Filter the live GV2025 suburb records loaded from <code>GET /api/suburbs</code> directly in your browser and download real CSV or JSON datasets.
                  </p>

                  <div className="space-y-4 pt-3 border-t border-surface-100">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="workbench-suburb-search"
                        className="text-xs font-bold text-surface-700"
                      >
                        Suburb Name Search
                      </label>
                      <input
                        id="workbench-suburb-search"
                        name="workbenchSearch"
                        type="search"
                        value={workbenchSearch}
                        onChange={(e) => setWorkbenchSearch(e.target.value)}
                        placeholder="e.g. Claremont, Sea Point..."
                        aria-label="Workbench suburb name search"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-border-control bg-surface-50 text-surface-800 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="workbench-valuation-cap"
                        className="text-xs font-bold text-surface-700"
                      >
                        Maximum Median Valuation (ZAR)
                      </label>
                      <div className="relative rounded-lg shadow-sm">
                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                          <span className="text-surface-500 text-xs">R</span>
                        </div>
                        <input
                          id="workbench-valuation-cap"
                          name="valuationCapZar"
                          type="number"
                          min={0}
                          max={100000000}
                          step={250000}
                          value={valuationCapZar}
                          onChange={(e) => setValuationCapZar(Math.max(0, Number(e.target.value) || 0))}
                          aria-label="Maximum Median Valuation in ZAR"
                          className="w-full pl-7 pr-3 py-2 text-xs rounded-lg border border-border-control bg-surface-50 focus:outline-none focus:ring-2 focus:ring-focus-ring font-mono text-surface-800"
                        />
                      </div>
                      <p className="text-[11px] text-surface-500">Set to 0 for no upper valuation cap.</p>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="workbench-min-properties"
                        className="text-xs font-bold text-surface-700"
                      >
                        Minimum Residential Properties
                      </label>
                      <input
                        id="workbench-min-properties"
                        name="minPropertyCount"
                        type="number"
                        min={0}
                        max={50000}
                        step={50}
                        value={minPropertyCount}
                        onChange={(e) => setMinPropertyCount(Math.max(0, Number(e.target.value) || 0))}
                        aria-label="Minimum Residential Property Count"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-border-control bg-surface-50 focus:outline-none focus:ring-2 focus:ring-focus-ring font-mono text-surface-800"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-surface-100">
                      <span className="text-xs font-semibold text-surface-700 tabular-nums">
                        {workbenchFilteredSuburbs.length.toLocaleString()} of {suburbs.length.toLocaleString()} loaded suburbs match
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setWorkbenchSearch('');
                          setValuationCapZar(0);
                          setMinPropertyCount(0);
                        }}
                        className="inline-flex items-center min-h-6 px-2 text-xs font-semibold text-primary-600 hover:text-primary-700 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                      >
                        Reset
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        id="workbench-export-csv-btn"
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={workbenchFilteredSuburbs.length === 0}
                        onClick={() =>
                          handleExportCSV(workbenchFilteredSuburbs, 'capewise_gv2025_workbench_filtered')
                        }
                        className="text-xs flex items-center justify-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" /> Filtered CSV
                      </Button>
                      <Button
                        id="workbench-export-json-btn"
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={workbenchFilteredSuburbs.length === 0}
                        onClick={() =>
                          handleExportJSON(workbenchFilteredSuburbs, 'capewise_gv2025_workbench_filtered', {
                            workbenchSearch: workbenchSearch || null,
                            valuationCapZar,
                            minPropertyCount,
                          })
                        }
                        className="text-xs flex items-center justify-center gap-1.5"
                      >
                        <FileJson className="w-3.5 h-3.5" aria-hidden="true" /> Filtered JSON
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Offline Script Starter Templates Card */}
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex items-center gap-2">
                    <span className="p-1 px-2 border border-surface-300 bg-surface-100 text-surface-700 text-[10px] font-mono rounded font-bold uppercase">
                      Offline Script Templates
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-surface-900 font-display">
                    Download Local Python &amp; Jupyter Starters
                  </h3>
                  <p className="text-xs text-surface-600 leading-relaxed">
                    Starter scripts for local execution in your own Python or Jupyter environment against exported GV2025 CSV files. Scripts are not executed in the browser.
                  </p>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="analytics-python-template-select"
                      className="text-xs font-bold text-surface-700"
                    >
                      Offline Starter Template
                    </label>
                    <select
                      id="analytics-python-template-select"
                      name="pythonTemplate"
                      value={pythonTemplate}
                      onChange={(e) => setPythonTemplate(e.target.value)}
                      aria-label="Select Offline Python Starter Template"
                      className="w-full text-xs p-2.5 rounded-lg border border-border-control hover:border-primary-400 font-medium text-surface-800 bg-surface-50 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                    >
                      <option value="valuation_bands">GV2025 Suburb Valuation Filter (Pandas)</option>
                      <option value="growth_outliers">GV2022 → GV2025 Growth Outlier Screener</option>
                      <option value="rate_per_sqm">Rate per m² Quartile Benchmark (NumPy)</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      id="download-offline-py-btn"
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadPyScript}
                      className="text-xs flex items-center justify-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" /> Offline .py
                    </Button>
                    <Button
                      id="download-offline-ipynb-btn"
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleDownloadNotebook}
                      className="text-xs flex items-center justify-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" /> Offline .ipynb
                    </Button>
                  </div>
                </div>
              </div>

              {/* Right Column: Live Filtered Suburbs Table + Offline Template Preview */}
              <div className="lg:col-span-8 space-y-6">
                <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-surface-100 pb-3">
                    <div>
                      <h2 className="text-sm font-bold text-surface-900">
                        Live Filtered GV2025 Suburbs ({workbenchFilteredSuburbs.length.toLocaleString()} rows)
                      </h2>
                      <p className="text-[11px] text-surface-600">
                        Client-side filter results over live CoCT GV2025 valuation roll rows.
                      </p>
                    </div>
                    <span className="text-[10px] font-mono bg-state-success-bg text-state-success border border-state-success-border py-0.5 px-2.5 rounded font-bold">
                      LIVE CLIENT FILTER
                    </span>
                  </div>

                  {upstreamError ? (
                    <InlineAlert variant="error">
                      <span>{upstreamError.message}</span>
                    </InlineAlert>
                  ) : isLoading ? (
                    <div className="py-10 text-center text-xs text-surface-600">
                      Loading live GV2025 suburb records...
                    </div>
                  ) : workbenchFilteredSuburbs.length === 0 ? (
                    <div className="py-10 text-center text-xs text-surface-600 space-y-2">
                      <p>No loaded suburbs match the current workbench filter constraints.</p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto border border-surface-200 rounded-lg max-h-[360px] overflow-y-auto">
                      <table className="w-full text-left text-xs border-collapse font-sans tabular-nums">
                        <caption className="sr-only">
                          Filtered live GV2025 Cape Town suburbs matching workbench criteria.
                        </caption>
                        <thead>
                          <tr className="bg-surface-100 border-b border-surface-200 font-bold text-surface-700 sticky top-0">
                            <th scope="col" className="p-3">Suburb</th>
                            <th scope="col" className="p-3 text-right">GV2025 Median</th>
                            <th scope="col" className="p-3 text-right">Rate / m²</th>
                            <th scope="col" className="p-3 text-right">Properties</th>
                            <th scope="col" className="p-3 text-right">Change %</th>
                            <th scope="col" className="p-3">Provenance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-100 text-surface-700">
                          {workbenchFilteredSuburbs.map((row) => (
                            <tr key={`wb-${row.suburb}`} className="hover:bg-surface-100/50 transition">
                              <td className="p-3 font-bold text-surface-900">{row.suburb}</td>
                              <td className="p-3 text-right font-mono">
                                {row.medianValueZar != null ? formatZar(row.medianValueZar) : '—'}
                              </td>
                              <td className="p-3 text-right font-mono">
                                {row.zarPerSqm != null ? `${formatZar(row.zarPerSqm)}/m²` : '—'}
                              </td>
                              <td className="p-3 text-right font-mono">
                                {row.propertyCount.toLocaleString()}
                              </td>
                              <td className="p-3 text-right font-mono">
                                {row.valueChangePct != null
                                  ? `${row.valueChangePct > 0 ? '+' : ''}${row.valueChangePct}%`
                                  : '—'}
                              </td>
                              <td className="p-3 text-[11px] text-surface-600">
                                {row.provenanceBadge || COCT_GV2025_PROVENANCE_BADGE}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Offline Python Starter Script Preview */}
                <div className="bg-primary-950 border border-primary-900 rounded-xl p-5 shadow-md space-y-3">
                  <div className="flex items-center justify-between border-b border-primary-900 pb-3">
                    <div className="flex items-center gap-2">
                      <Activity className="h-4 w-4 text-primary-300" aria-hidden="true" />
                      <span className="text-xs font-bold text-primary-100">
                        Offline Python Starter Script Preview (Local Execution Only)
                      </span>
                    </div>
                    <span className="text-[10px] font-mono border border-primary-800 text-primary-200 px-2 py-0.5 rounded uppercase font-bold bg-primary-900">
                      OFFLINE TEMPLATE · PYTHON 3
                    </span>
                  </div>
                  <pre className="w-full max-h-[340px] overflow-y-auto p-4 bg-primary-950 text-primary-100 font-mono text-[11px] rounded-lg border border-primary-800 leading-relaxed text-left whitespace-pre">
                    <code>{generatedPythonCode}</code>
                  </pre>
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        {/* Persistent CoCT Open Data Portal Attribution Footer */}
        <footer
          aria-label="Data provenance attribution"
          className="border-t border-surface-200 pt-4 text-xs text-surface-600 flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            Source: {sourceAttribution}, provided &ldquo;as-is&rdquo;.
          </span>
          <a
            href={COCT_OPEN_DATA_TERMS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary-600 underline hover:text-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 rounded"
          >
            City of Cape Town Open Data Terms of Use
          </a>
        </footer>
      </div>
    </div>
  );
};
