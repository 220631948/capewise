/**
 * ============================================================
 * FILE: src/pages/app/ImportPage.tsx
 * PURPOSE:
 *   Bulk CSV parcel import and CoCT cadastre enrichment page.
 *   Provides a downloadable sample CSV template, an inline schema
 *   guide, client-side CSV parsing, an interactive column mapper
 *   with pre-submit preview, authenticated submission with automatic
 *   token-refresh retry, live batch progress polling, per-row match
 *   and error reporting, and one-click enriched CSV / error report
 *   downloads via cadastreExportService.
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase Bearer credentials via fetchWithAuthRetry on
 *     POST /api/import/csv and GET /api/import/:jobId/status.
 *   - Provide downloadable sample CSV template and inline schema guide.
 *   - Auto-detect CSV headers and let users map columns to street address,
 *     erf number, suburb, latitude, longitude, WKT, or GeoJSON.
 *   - Display live batch progress (matched, ambiguous, failed counts)
 *     and filterable per-row enrichment results with provenance.
 *   - Export UTF-8 BOM RFC4180 enriched CSV and error report CSV.
 *
 * ARCHITECTURE ROLE:
 *   UI layer over /api/import/*. All auth, tenant derivation, geocoding,
 *   CoCT FeatureServer lookups, and Firestore persistence run server-side.
 *
 * KEY ELEMENTS:
 *   - ImportPage component (named export)
 *   - Interactive column mapper + mapped-values preview
 *   - Live polling progress bar + per-row results table + CSV export
 *
 * DEPENDENCIES:
 *   - React (useState, useEffect, useCallback, useMemo, useRef)
 *   - react-router (Link)
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/utils/csvImportUtils (parseCsvText, autoDetectColumnMapping, etc.)
 *   - @/services/cadastreExportService (exportEnrichedImportCsv)
 *   - @/components/ui (Button, Card, Badge, DataStatusBanner, useToast)
 *
 * DATA FLOW:
 *   Input: CSV file -> parsed rows + columnMapping -> POST /api/import/csv
 *   Output: polled job progress -> persisted tenant layer + enriched CSV export
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Poll GET /api/import/:jobId/status?view=summary while jobs
 *     are running and fetch the full status payload once upon completion or
 *     failure to hydrate enrichedRows and columnMapping.
 *   - 2026-12-26: Use accessible Table/TableHead primitives with aria-labelledby
 *     on the GIS feature preview table to satisfy require-accessible-table.
 *   - 2026-12-24: Pass encoded resultLayerId via `?importLayer=` in View on Map
 *     link so MapPage activates imported_geojson and fits bounds to the layer.
 *   - 2026-12-21: Upgraded to full bulk address/erf CSV import workflow with
 *     fetchWithAuthRetry, sample template, schema guide, interactive column
 *     mapper, live matched/ambiguous/failed progress, and enriched CSV export.
 *   - 2026-11-06: Initial CSV import MVP UI.
 *
 * AI AGENT NOTES:
 *   - Never send caller-supplied tenantId/ownerId; server derives them from
 *     verified identity.
 *   - Use design tokens (surface-50–900, primary-*, state-*, focus-ring) only.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Checkbox } from '@/components/ui/Checkbox';
import { Table, TableHead } from '@/components/ui/Table';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  BarChart3,
  BellPlus,
  BookmarkPlus,
  CheckCircle,
  Clock,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Loader2,
  MapPin,
  RefreshCw,
  RotateCcw,
  AlertCircle,
  Table2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import {
  SEMANTIC_IMPORT_FIELDS,
  autoDetectColumnMapping,
  buildMappedPreviewRows,
  downloadSampleCsvTemplate,
  parseCsvText,
  validateColumnMapping,
  type ColumnMapping,
  type CsvRow,
  type SemanticImportField,
} from '@/utils/csvImportUtils';
import { detectPiiInCsvDataset } from '@/utils/csvPiiGuard';
import {
  exportEnrichedImportCsv,
  type EnrichedImportExportRow,
} from '@/services/cadastreExportService';
import {
  POLL_INTERVAL_MS,
  STALL_TIMEOUT_MS,
  createStallTracker,
  type StallTracker,
} from '@/utils/importPolling';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useProjects } from '@/hooks/useProjects';
import { useBookmarks } from '@/hooks/useBookmarks';
import { useWatchlists } from '@/hooks/useWatchlists';
import { buildImportLayerMapHref } from '@/pages/app/map/importLayerDeepLink';

export type { CsvRow };

interface ImportErrorRow {
  row: number;
  field: string | null;
  reason: string;
  status?: 'failed' | 'ambiguous';
}

interface ImportJobState {
  rowCount: number;
  processedRows: number;
  matchedCount: number;
  ambiguousCount: number;
  failedCount: number;
  errorRows: ImportErrorRow[];
  enrichedRows: EnrichedImportExportRow[];
  resultLayerId: string | null;
  columnMapping?: ColumnMapping | null;
  fileName?: string | null;
  createdAt?: number | null;
  updatedAt?: number | null;
  warning?: string | null;
}

interface ImportJobHistoryItem {
  jobId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  rowCount: number;
  processedRows: number;
  matchedCount: number;
  ambiguousCount: number;
  failedCount: number;
  resultLayerId: string | null;
  fileName: string | null;
  createdAt: number;
  updatedAt: number;
  warning?: string | null;
}

type ResultFilter = 'all' | 'matched' | 'ambiguous' | 'failed';

const MAX_CLIENT_ROWS = 500;
const MAX_GIS_FEATURES = 10_000;
const MAX_POLL_ATTEMPTS = 90;
const NEW_PROJECT_OPTION = '__new__';
const SUPPORTED_IMPORT_EXTENSIONS = ['.csv', '.geojson', '.json', '.kml', '.kmz', '.zip'] as const;
const SUPPORTED_IMPORT_ACCEPT = '.csv,.geojson,.json,.kml,.kmz,.zip';

interface GisSourceMeta {
  format: 'geojson' | 'kml' | 'kmz' | 'shapefile';
  sourceCrs: string;
  reprojectedFrom: string | null;
}

interface GisPreviewState {
  uploadId: string;
  fileName: string;
  format: 'geojson' | 'kml' | 'kmz' | 'shapefile';
  crs: {
    name: string;
    epsg: string | null;
    reprojected: boolean;
    southOriented: boolean;
  };
  totalFeatureCount: number;
  validFeatureCount: number;
  invalidFeatures: Array<{ index: number; reason: string }>;
  headers: string[];
  previewRows: Array<Record<string, string | number | boolean | null>>;
}

function isGisArchiveOrVectorFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower.endsWith('.geojson') ||
    lower.endsWith('.json') ||
    lower.endsWith('.kml') ||
    lower.endsWith('.kmz') ||
    lower.endsWith('.zip')
  );
}

function buildImportLayerMapUrl(resultLayerId: string): string {
  return `/app/map?importLayer=${encodeURIComponent(resultLayerId)}`;
}

function buildParcelMapUrl(erfNumber: string, resultLayerId: string | null): string {
  const params = new URLSearchParams();
  params.set('erf', erfNumber);
  if (resultLayerId) {
    params.set('importLayer', resultLayerId);
  }
  return `/app/map?${params.toString()}`;
}

function getMostFrequentValue(values: Array<string | null | undefined>): string {
  const counts = new Map<string, number>();
  for (const val of values) {
    const trimmed = val?.trim();
    if (!trimmed) continue;
    counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1);
  }
  let best = '';
  let bestCount = 0;
  for (const [key, count] of counts.entries()) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

function formatImportTimestamp(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return 'Unknown date';
  try {
    return new Date(ts).toLocaleString('en-ZA', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return new Date(ts).toISOString();
  }
}

export interface ImportPageProps {
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

export const ImportPage = ({
  pollIntervalMs = POLL_INTERVAL_MS,
  maxPollAttempts = MAX_POLL_ATTEMPTS,
}: ImportPageProps = {}) => {
  useRouteMeta({ title: 'CSV Import — CapeWise GIS' });
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { projects, createProject } = useProjects();
  const { createBookmarksBatch } = useBookmarks(undefined, { enabled: false });
  const { createWatchlist } = useWatchlists();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [uploadMode, setUploadMode] = useState<'csv' | 'gis'>('csv');
  const [gisPreview, setGisPreview] = useState<GisPreviewState | null>(null);
  const [gisPreviewLoading, setGisPreviewLoading] = useState(false);
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>({});
  const [parseError, setParseError] = useState<string | null>(null);
  const [isParsingFile, setIsParsingFile] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [gisSourceMeta, setGisSourceMeta] = useState<GisSourceMeta | null>(null);
  const [showSchemaGuide, setShowSchemaGuide] = useState(true);
  const [popiaLawfulBasis, setPopiaLawfulBasis] = useState<'consent' | 'contract' | 'legitimate_interest' | 'public_record'>('legitimate_interest');
  const [popiaRetentionDays, setPopiaRetentionDays] = useState<number>(90);
  const [popiaAttested, setPopiaAttested] = useState(false);

  const piiScreening = useMemo(
    () => detectPiiInCsvDataset(headers, rows, columnMapping),
    [headers, rows, columnMapping],
  );

  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'submitting' | 'polling' | 'done' | 'error'>('idle');
  const [pollErrorKind, setPollErrorKind] = useState<'timeout' | 'error' | null>(null);
  const [jobResult, setJobResult] = useState<ImportJobState | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pollingStalled, setPollingStalled] = useState(false);
  const [resultFilter, setResultFilter] = useState<ResultFilter>('all');

  // Recent Imports history state
  const [historyJobs, setHistoryJobs] = useState<ImportJobHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [loadingJobId, setLoadingJobId] = useState<string | null>(null);

  // Bulk save to project state
  const [showSaveProjectPanel, setShowSaveProjectPanel] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(NEW_PROJECT_OPTION);
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [savingBookmarks, setSavingBookmarks] = useState(false);

  // Quick watchlist creation state
  const [showWatchlistPanel, setShowWatchlistPanel] = useState(false);
  const [watchlistName, setWatchlistName] = useState('');
  const [watchlistSuburb, setWatchlistSuburb] = useState('');
  const [watchlistZoning, setWatchlistZoning] = useState('');
  const [watchlistAlertsEnabled, setWatchlistAlertsEnabled] = useState(true);
  const [creatingWatchlist, setCreatingWatchlist] = useState(false);

  // Inline retry selection state
  const [selectedRetryRows, setSelectedRetryRows] = useState<number[]>([]);

  const pollAttemptsRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollGenerationRef = useRef(0);
  const hydratedJobIdRef = useRef<string | null>(null);
  const stallTrackerRef = useRef<StallTracker | null>(null);

  const mappingValidation = useMemo(
    () => validateColumnMapping(columnMapping),
    [columnMapping],
  );

  const mappedPreviewRows = useMemo(
    () => buildMappedPreviewRows(rows, columnMapping, 10),
    [rows, columnMapping],
  );

  const stopPolling = useCallback(() => {
    pollGenerationRef.current += 1;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const syncJobIdToUrl = useCallback(
    (nextJobId: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (nextJobId) {
            next.set('jobId', nextJobId);
          } else {
            next.delete('jobId');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const fetchImportHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await fetchWithAuthRetry('/api/import/history');
      const body = (await res.json()) as {
        jobs?: ImportJobHistoryItem[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setHistoryError(body?.error?.message || `Unable to load recent imports (HTTP ${res.status}).`);
        return;
      }
      setHistoryJobs(Array.isArray(body.jobs) ? body.jobs : []);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load recent imports.';
      setHistoryError(msg);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const handleClear = useCallback(() => {
    stopPolling();
    setFile(null);
    setUploadMode('csv');
    setGisPreview(null);
    setGisPreviewLoading(false);
    setRows([]);
    setHeaders([]);
    setColumnMapping({});
    setParseError(null);
    setGisSourceMeta(null);
    setSubmitError(null);
    setPollingStalled(false);
    setStatus('idle');
    setJobId(null);
    setJobResult(null);
    setResultFilter('all');
    setSelectedRetryRows([]);
    setShowSaveProjectPanel(false);
    setShowWatchlistPanel(false);
    hydratedJobIdRef.current = null;
    syncJobIdToUrl(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, [stopPolling, syncJobIdToUrl]);

  const uploadGisForPreview = useCallback(async (targetFile: File) => {
    setGisPreviewLoading(true);
    setParseError(null);
    setGisPreview(null);
    setGisSourceMeta(null);
    try {
      const formData = new FormData();
      formData.append('file', targetFile, targetFile.name);
      const res = await fetchWithAuthRetry('/api/import/gis/preview', {
        method: 'POST',
        body: formData,
      });

      if (res.status === 404 || res.status === 501) {
        setGisPreviewLoading(false);
        setIsParsingFile(true);
        try {
          const { normalizeGisFileForBulkImport } = await import('@/utils/gisImportNormalizer');
          const normalized = await normalizeGisFileForBulkImport(targetFile, {
            maxFeatures: MAX_CLIENT_ROWS,
          });
          setUploadMode('csv');
          setHeaders(normalized.headers);
          setRows(normalized.rows);
          setColumnMapping(autoDetectColumnMapping(normalized.headers));
          setGisSourceMeta({
            format: normalized.format,
            sourceCrs: normalized.sourceCrs,
            reprojectedFrom: normalized.reprojectedFrom,
          });
        } catch (fallbackErr: unknown) {
          const msg = fallbackErr instanceof Error ? fallbackErr.message : 'Failed to parse GIS file.';
          setParseError(msg);
          setHeaders([]);
          setRows([]);
          setColumnMapping({});
          setGisSourceMeta(null);
        } finally {
          setIsParsingFile(false);
        }
        return;
      }

      const body = (await res.json()) as Partial<GisPreviewState> & {
        suggestedMapping?: ColumnMapping;
        error?: { code?: string; message?: string };
      };
      if (!res.ok || !body.uploadId) {
        setParseError(body?.error?.message || `GIS pre-flight validation failed (HTTP ${res.status}).`);
        setFile(null);
        setHeaders([]);
        setColumnMapping({});
        return;
      }
      const nextPreview: GisPreviewState = {
        uploadId: body.uploadId,
        fileName: body.fileName ?? targetFile.name,
        format: body.format ?? 'geojson',
        crs: body.crs ?? {
          name: 'WGS 84 (EPSG:4326)',
          epsg: 'EPSG:4326',
          reprojected: false,
          southOriented: false,
        },
        totalFeatureCount: body.totalFeatureCount ?? 0,
        validFeatureCount: body.validFeatureCount ?? 0,
        invalidFeatures: body.invalidFeatures ?? [],
        headers: body.headers ?? [],
        previewRows: body.previewRows ?? [],
      };
      setGisPreview(nextPreview);
      setHeaders(nextPreview.headers);
      setColumnMapping(body.suggestedMapping ?? autoDetectColumnMapping(nextPreview.headers));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to upload GIS file for preview.';
      setParseError(msg);
      setFile(null);
    } finally {
      setGisPreviewLoading(false);
    }
  }, []);

  const processSelectedFile = useCallback(
    (f: File) => {
      const lowerName = f.name.trim().toLowerCase();
      const isSupported = SUPPORTED_IMPORT_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
      if (!isSupported) {
        const message = lowerName.endsWith('.shp')
          ? 'Shapefiles must be uploaded as a .zip archive containing the .shp, .dbf, and .prj files.'
          : 'Unsupported file format. Please upload a .csv, .geojson, .json, .kml, .kmz, or zipped Shapefile (.zip).';
        setParseError(message);
        setFile(null);
        setGisPreview(null);
        setGisSourceMeta(null);
        setRows([]);
        setHeaders([]);
        setColumnMapping({});
        return;
      }

      stopPolling();
      setFile(f);
      setParseError(null);
      setGisSourceMeta(null);
      setSubmitError(null);
      setPollingStalled(false);
      setJobId(null);
      setStatus('idle');
      setJobResult(null);
      setResultFilter('all');
      setSelectedRetryRows([]);
      setShowSaveProjectPanel(false);
      setShowWatchlistPanel(false);
      hydratedJobIdRef.current = null;
      syncJobIdToUrl(null);

      if (isGisArchiveOrVectorFile(f.name)) {
        setUploadMode('gis');
        setRows([]);
        setHeaders([]);
        setColumnMapping({});
        void uploadGisForPreview(f);
        return;
      }

      setUploadMode('csv');
      setGisPreview(null);

      const reader = new FileReader();
      reader.onload = (ev) => {
        const text = String(ev.target?.result ?? '');
        const parsed = parseCsvText(text);
        if (!parsed) {
          setParseError('Empty or unreadable CSV file.');
          setHeaders([]);
          setRows([]);
          setColumnMapping({});
          return;
        }
        if (parsed.rows.length > MAX_CLIENT_ROWS) {
          setParseError(`Too many rows (${parsed.rows.length}). Maximum ${MAX_CLIENT_ROWS} rows per CSV import.`);
          setHeaders([]);
          setRows([]);
          setColumnMapping({});
          return;
        }
        setHeaders(parsed.headers);
        setRows(parsed.rows);
        setColumnMapping(autoDetectColumnMapping(parsed.headers));
      };
      reader.onerror = () => setParseError('Failed to read file.');
      reader.readAsText(f);
    },
    [stopPolling, syncJobIdToUrl, uploadGisForPreview],
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    if (!f) return;
    processSelectedFile(f);
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragActive(false);
    const f = e.dataTransfer.files?.[0] ?? null;
    if (!f) return;
    processSelectedFile(f);
  };

  const handleMappingChange = (field: SemanticImportField, value: string) => {
    setColumnMapping((prev) => {
      const next = { ...prev };
      if (!value) {
        delete next[field];
      } else {
        next[field] = value;
      }
      return next;
    });
  };

  const startPolling = useCallback(
    (jid: string, initialProcessedRows = -1) => {
      stopPolling();
      const generation = pollGenerationRef.current;
      setPollingStalled(false);
      stallTrackerRef.current = createStallTracker(
        STALL_TIMEOUT_MS,
        () => Date.now(),
        initialProcessedRows,
      );
      const poll = async () => {
        let activeGeneration = generation;
        try {
          const res = await fetchWithAuthRetry(
            `/api/import/${encodeURIComponent(jid)}/status?view=summary`,
          );
          if (pollGenerationRef.current !== activeGeneration) return;
          const body = (await res.json()) as Partial<ImportJobState> & {
            status?: string;
            error?: { message?: string };
          };
          if (pollGenerationRef.current !== activeGeneration) return;
          if (!res.ok) {
            setSubmitError(body?.error?.message || `Status check failed (HTTP ${res.status}).`);
            setPollErrorKind('error');
            setStatus('error');
            return;
          }
          const summaryState: ImportJobState = {
            rowCount: body.rowCount ?? rows.length,
            processedRows: body.processedRows ?? 0,
            matchedCount: body.matchedCount ?? 0,
            ambiguousCount: body.ambiguousCount ?? 0,
            failedCount: body.failedCount ?? 0,
            errorRows: body.errorRows ?? [],
            enrichedRows: body.enrichedRows ?? [],
            resultLayerId: body.resultLayerId ?? null,
            columnMapping: body.columnMapping ?? null,
            fileName: body.fileName ?? null,
            createdAt: body.createdAt ?? null,
            updatedAt: body.updatedAt ?? null,
            warning: body.warning ?? null,
          };

          if (body.status === 'completed' || body.status === 'failed') {
            stopPolling();
            activeGeneration = pollGenerationRef.current;
            const fullRes = await fetchWithAuthRetry(`/api/import/${encodeURIComponent(jid)}/status`);
            if (pollGenerationRef.current !== activeGeneration) return;
            const fullBody = (await fullRes.json()) as Partial<ImportJobState> & {
              status?: string;
              error?: { message?: string };
            };
            if (pollGenerationRef.current !== activeGeneration) return;
            if (!fullRes.ok) {
              setSubmitError(fullBody?.error?.message || `Status check failed (HTTP ${fullRes.status}).`);
              setPollErrorKind('error');
              setStatus('error');
              return;
            }
            const finalState: ImportJobState = {
              rowCount: fullBody.rowCount ?? summaryState.rowCount,
              processedRows: fullBody.processedRows ?? summaryState.processedRows,
              matchedCount: fullBody.matchedCount ?? summaryState.matchedCount,
              ambiguousCount: fullBody.ambiguousCount ?? summaryState.ambiguousCount,
              failedCount: fullBody.failedCount ?? summaryState.failedCount,
              errorRows: fullBody.errorRows ?? [],
              enrichedRows: fullBody.enrichedRows ?? [],
              resultLayerId: fullBody.resultLayerId ?? summaryState.resultLayerId,
              columnMapping: fullBody.columnMapping ?? summaryState.columnMapping,
              fileName: fullBody.fileName ?? summaryState.fileName,
              createdAt: fullBody.createdAt ?? summaryState.createdAt,
              updatedAt: fullBody.updatedAt ?? summaryState.updatedAt,
              warning: fullBody.warning ?? summaryState.warning,
            };
            setJobResult(finalState);
            setPollErrorKind(null);
            setStatus('done');
            setPollingStalled(false);
            void fetchImportHistory();
            toast({
              title:
                (fullBody.status ?? body.status) === 'completed'
                  ? 'Bulk import completed'
                  : 'Bulk import finished with errors',
              description: `${finalState.matchedCount} matched, ${finalState.ambiguousCount} ambiguous, ${finalState.failedCount} failed out of ${finalState.rowCount} rows.`,
              variant: finalState.matchedCount > 0 ? 'default' : 'destructive',
            });
            return;
          }

          setJobResult((prev) => ({
            ...summaryState,
            columnMapping: summaryState.columnMapping ?? prev?.columnMapping ?? null,
          }));

          const stallDecision = stallTrackerRef.current?.record(summaryState.processedRows);
          if (stallDecision?.stalled) {
            setPollingStalled(true);
            setSubmitError('Import progress has stalled. Click Retry Status Check to continue checking this job.');
            setStatus('error');
            stopPolling();
            return;
          }
          pollTimerRef.current = setTimeout(poll, pollIntervalMs);
        } catch (err: unknown) {
          if (pollGenerationRef.current !== activeGeneration) return;
          const msg = err instanceof Error ? err.message : 'Status poll failed.';
          setSubmitError(msg);
          setPollErrorKind('error');
          setStatus('error');
        }
      };
      void poll();
    },
    [fetchImportHistory, rows.length, stopPolling, toast, pollIntervalMs],
  );

  const loadJobById = useCallback(
    async (jid: string) => {
      stopPolling();
      setLoadingJobId(jid);
      setSubmitError(null);
      setSelectedRetryRows([]);
      setShowSaveProjectPanel(false);
      setShowWatchlistPanel(false);
      setResultFilter('all');
      try {
        const res = await fetchWithAuthRetry(`/api/import/${encodeURIComponent(jid)}/status`);
        const body = (await res.json()) as Partial<ImportJobState> & {
          jobId?: string;
          status?: string;
          error?: { message?: string };
        };
        if (!res.ok) {
          setSubmitError(body?.error?.message || `Could not load import job (HTTP ${res.status}).`);
          setStatus('error');
          return;
        }
        const loadedRows = body.enrichedRows ?? [];
        const nextState: ImportJobState = {
          rowCount: body.rowCount ?? loadedRows.length,
          processedRows: body.processedRows ?? loadedRows.length,
          matchedCount: body.matchedCount ?? 0,
          ambiguousCount: body.ambiguousCount ?? 0,
          failedCount: body.failedCount ?? 0,
          errorRows: body.errorRows ?? [],
          enrichedRows: loadedRows,
          resultLayerId: body.resultLayerId ?? null,
          columnMapping: body.columnMapping ?? null,
          fileName: body.fileName ?? null,
          createdAt: body.createdAt ?? null,
          updatedAt: body.updatedAt ?? null,
          warning: body.warning ?? null,
        };
        hydratedJobIdRef.current = jid;
        setJobId(jid);
        setJobResult(nextState);
        if (nextState.columnMapping && Object.keys(nextState.columnMapping).length > 0) {
          setColumnMapping(nextState.columnMapping);
        }
        if (loadedRows.length > 0 && loadedRows[0].originalRow) {
          setHeaders(Object.keys(loadedRows[0].originalRow));
        }

        if (body.status === 'completed' || body.status === 'failed') {
          setStatus('done');
        } else {
          setStatus('polling');
          startPolling(jid);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to load import job.';
        setSubmitError(msg);
        setStatus('error');
      } finally {
        setLoadingJobId(null);
      }
    },
    [startPolling, stopPolling],
  );

  const submitCsvRows = useCallback(
    async (
      payloadRows: CsvRow[],
      mapping: ColumnMapping | null | undefined,
      uploadFileName?: string | null,
    ) => {
      if (!payloadRows.length) return;
      stopPolling();
      setSubmitError(null);
      setStatus('submitting');
      setSelectedRetryRows([]);
      setShowSaveProjectPanel(false);
      setShowWatchlistPanel(false);
      pollAttemptsRef.current = 0;

      try {
        const res = await fetchWithAuthRetry('/api/import/csv', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rows: payloadRows,
            ...(mapping && Object.keys(mapping).length > 0 ? { columnMapping: mapping } : {}),
            ...(uploadFileName ? { fileName: uploadFileName } : {}),
            popiaAttestation: {
              confirmed: true,
              lawfulBasis: popiaLawfulBasis,
              noUnauthorizedPii: true,
              retentionDays: popiaRetentionDays,
            },
            async: true,
          }),
        });
        const body = (await res.json()) as Partial<ImportJobState> & {
          jobId?: string;
          status?: string;
          error?: { message?: string };
        };
        if (!res.ok) {
          setSubmitError(body?.error?.message || `Import submit failed (HTTP ${res.status}).`);
          setStatus('error');
          return;
        }

        const jid = body.jobId ?? null;
        hydratedJobIdRef.current = jid;
        setJobId(jid);
        syncJobIdToUrl(jid);
        setJobResult({
          rowCount: body.rowCount ?? payloadRows.length,
          processedRows: body.processedRows ?? 0,
          matchedCount: body.matchedCount ?? 0,
          ambiguousCount: body.ambiguousCount ?? 0,
          failedCount: body.failedCount ?? 0,
          errorRows: body.errorRows ?? [],
          enrichedRows: body.enrichedRows ?? [],
          resultLayerId: body.resultLayerId ?? null,
          columnMapping: body.columnMapping ?? mapping ?? null,
          fileName: body.fileName ?? uploadFileName ?? null,
          createdAt: body.createdAt ?? Date.now(),
          updatedAt: body.updatedAt ?? Date.now(),
          warning: body.warning ?? null,
        });

        if (body.status === 'completed' || body.status === 'failed') {
          setStatus('done');
          void fetchImportHistory();
          return;
        }

        if (jid) {
          setStatus('polling');
          startPolling(jid);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Import submit failed.';
        setSubmitError(msg);
        setStatus('error');
      }
    },
    [fetchImportHistory, popiaLawfulBasis, popiaRetentionDays, startPolling, stopPolling, syncJobIdToUrl],
  );

  const handleRetryPolling = useCallback(() => {
    if (!jobId) return;
    setSubmitError(null);
    setPollingStalled(false);
    setStatus('polling');
    startPolling(jobId, jobResult?.processedRows ?? -1);
  }, [jobId, jobResult?.processedRows, startPolling]);

  const submitGisUpload = useCallback(async () => {
    if (!gisPreview) return;
    stopPolling();
    setSubmitError(null);
    setStatus('submitting');
    setSelectedRetryRows([]);
    setShowSaveProjectPanel(false);
    setShowWatchlistPanel(false);
    pollAttemptsRef.current = 0;

    try {
      const res = await fetchWithAuthRetry('/api/import/gis/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uploadId: gisPreview.uploadId,
          ...(Object.keys(columnMapping).length > 0 ? { columnMapping } : {}),
          fileName: gisPreview.fileName,
          async: true,
        }),
      });
      const body = (await res.json()) as Partial<ImportJobState> & {
        jobId?: string;
        status?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setSubmitError(body?.error?.message || `GIS enrichment submit failed (HTTP ${res.status}).`);
        setStatus('error');
        return;
      }

      const jid = body.jobId ?? null;
      hydratedJobIdRef.current = jid;
      setJobId(jid);
      syncJobIdToUrl(jid);
      setJobResult({
        rowCount: body.rowCount ?? gisPreview.totalFeatureCount,
        processedRows: body.processedRows ?? 0,
        matchedCount: body.matchedCount ?? 0,
        ambiguousCount: body.ambiguousCount ?? 0,
        failedCount: body.failedCount ?? 0,
        errorRows: body.errorRows ?? [],
        enrichedRows: body.enrichedRows ?? [],
        resultLayerId: body.resultLayerId ?? null,
        columnMapping: body.columnMapping ?? columnMapping ?? null,
        fileName: body.fileName ?? gisPreview.fileName,
        createdAt: body.createdAt ?? Date.now(),
        updatedAt: body.updatedAt ?? Date.now(),
        warning: body.warning ?? null,
      });

      // Staged upload was consumed server-side.
      setGisPreview(null);

      if (body.status === 'completed' || body.status === 'failed') {
        setStatus('done');
        void fetchImportHistory();
        return;
      }

      if (jid) {
        setStatus('polling');
        startPolling(jid);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'GIS enrichment submit failed.';
      setSubmitError(msg);
      setStatus('error');
    }
  }, [columnMapping, fetchImportHistory, gisPreview, startPolling, stopPolling, syncJobIdToUrl]);

  const handleSubmit = async () => {
    if (uploadMode === 'gis') {
      if (!gisPreview || gisPreview.validFeatureCount === 0) return;
      await submitGisUpload();
      return;
    }
    if (!rows.length || !mappingValidation.valid) return;
    await submitCsvRows(rows, columnMapping, file?.name ?? null);
  };

  const handleSelectHistoryJob = (selectedJobId: string) => {
    syncJobIdToUrl(selectedJobId);
    void loadJobById(selectedJobId);
  };

  const handleDownloadTemplate = () => {
    downloadSampleCsvTemplate();
    toast({
      title: 'Sample template downloaded',
      description: 'Use capewise_bulk_import_template.csv as a starting point for addresses, erven, or coordinates.',
    });
  };

  const handleExportEnriched = (errorsOnly = false) => {
    if (!jobResult?.enrichedRows?.length) return;
    const exportHeaders =
      headers.length > 0
        ? headers
        : Object.keys(jobResult.enrichedRows[0]?.originalRow ?? {});
    try {
      const filename = exportEnrichedImportCsv(jobResult.enrichedRows, exportHeaders, { errorsOnly });
      toast({
        title: errorsOnly ? 'Error report exported' : 'Enriched CSV exported',
        description: `Downloaded ${filename}, ready to open in Excel or any spreadsheet app.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    }
  };

  const matchedRows = useMemo(
    () => (jobResult?.enrichedRows ?? []).filter((r) => r.status === 'matched'),
    [jobResult],
  );

  const retryableRows = useMemo(
    () => (jobResult?.enrichedRows ?? []).filter((r) => r.status === 'failed' || r.status === 'ambiguous'),
    [jobResult],
  );

  const handleToggleRetryRow = (rowNum: number) => {
    setSelectedRetryRows((prev) =>
      prev.includes(rowNum) ? prev.filter((id) => id !== rowNum) : [...prev, rowNum],
    );
  };

  const handleRetryRows = async (targetRows: EnrichedImportExportRow[]) => {
    if (!targetRows.length) return;
    const retryPayload: CsvRow[] = targetRows.map((item) => {
      const cleaned: CsvRow = {};
      for (const [k, v] of Object.entries(item.originalRow ?? {})) {
        if (v === null || v === undefined) {
          cleaned[k] = '';
        } else {
          cleaned[k] = String(v);
        }
      }
      return cleaned;
    });
    const activeMapping =
      jobResult?.columnMapping && Object.keys(jobResult.columnMapping).length > 0
        ? jobResult.columnMapping
        : Object.keys(columnMapping).length > 0
          ? columnMapping
          : undefined;
    const baseName = jobResult?.fileName || file?.name || 'import.csv';
    const retryName = baseName.startsWith('Retry: ') ? baseName : `Retry: ${baseName}`;
    await submitCsvRows(retryPayload, activeMapping, retryName);
  };

  const handleOpenSaveProjectPanel = () => {
    setShowWatchlistPanel(false);
    setShowSaveProjectPanel((prev) => {
      const next = !prev;
      if (next) {
        if (projects.length > 0 && selectedProjectId === NEW_PROJECT_OPTION && !newProjectTitle) {
          setSelectedProjectId(projects[0].id);
        }
        if (!newProjectTitle) {
          const labelBase = jobResult?.fileName?.replace(/\.csv$/i, '') || `CSV Import ${new Date().toISOString().slice(0, 10)}`;
          setNewProjectTitle(labelBase);
        }
      }
      return next;
    });
  };

  const handleSaveMatchedToProject = async () => {
    if (!matchedRows.length) return;
    setSavingBookmarks(true);
    try {
      let targetProjectId = selectedProjectId;
      if (selectedProjectId === NEW_PROJECT_OPTION) {
        const trimmedTitle = newProjectTitle.trim();
        if (!trimmedTitle) {
          toast({
            title: 'Project name required',
            description: 'Enter a name for the new project before saving matched parcels.',
            variant: 'destructive',
          });
          setSavingBookmarks(false);
          return;
        }
        targetProjectId = await createProject(
          trimmedTitle,
          `Created from bulk CSV import (${matchedRows.length} matched parcels).`,
        );
      }

      const bookmarksToCreate = matchedRows.map((item) => {
        const label = item.erfNumber
          ? `Erf ${item.erfNumber}${item.suburb ? ` — ${item.suburb}` : ''}`
          : item.address || `Imported Parcel #${item.row}`;
        return {
          label,
          type: 'feature' as const,
          projectId: targetProjectId,
          featureRef: {
            erfNumber: item.erfNumber ?? null,
            address: item.address ?? null,
            suburb: item.suburb ?? null,
            zoningCode: item.zoningCode ?? null,
            extentM2: item.extentM2 ?? null,
            lng: item.lng ?? null,
            lat: item.lat ?? null,
            resultLayerId: jobResult?.resultLayerId ?? null,
          },
          sourceRefs: jobResult?.resultLayerId ? [jobResult.resultLayerId] : [],
          notes: item.zoningDescription || item.provenance || undefined,
          provenance: {
            source: item.provenance,
            retrievedAt: item.retrievedAt,
            crs: 'EPSG:4326',
          },
        };
      });

      const createdIds = await createBookmarksBatch(bookmarksToCreate);

      toast({
        title: 'Parcels saved to project',
        description: `Saved ${createdIds.length} matched parcel bookmark(s) to the selected project.`,
      });
      setShowSaveProjectPanel(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save bookmarks to project.';
      toast({
        title: 'Save to project failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setSavingBookmarks(false);
    }
  };

  const handleOpenWatchlistPanel = () => {
    setShowSaveProjectPanel(false);
    setShowWatchlistPanel((prev) => {
      const next = !prev;
      if (next) {
        const defaultSuburb = getMostFrequentValue(matchedRows.map((r) => r.suburb));
        const defaultZoning = getMostFrequentValue(matchedRows.map((r) => r.zoningCode));
        setWatchlistSuburb(defaultSuburb);
        setWatchlistZoning(defaultZoning);
        const nameParts = [defaultSuburb, defaultZoning].filter(Boolean);
        setWatchlistName(
          nameParts.length > 0
            ? `${nameParts.join(' · ')} Import Watchlist`
            : `CSV Import Watchlist (${new Date().toISOString().slice(0, 10)})`,
        );
      }
      return next;
    });
  };

  const handleCreateWatchlist = async () => {
    const trimmedName = watchlistName.trim();
    if (!trimmedName) {
      toast({
        title: 'Watchlist name required',
        description: 'Enter a name for the watchlist.',
        variant: 'destructive',
      });
      return;
    }
    setCreatingWatchlist(true);
    try {
      const filters: { allotmentArea?: string; zoning?: string } = {};
      if (watchlistSuburb.trim()) filters.allotmentArea = watchlistSuburb.trim();
      if (watchlistZoning.trim()) filters.zoning = watchlistZoning.trim();
      await createWatchlist(trimmedName, filters, watchlistAlertsEnabled);
      toast({
        title: 'Watchlist created',
        description: `Monitoring ${filters.allotmentArea || 'Cape Town'}${filters.zoning ? ` (${filters.zoning})` : ''} in "${trimmedName}".`,
      });
      setShowWatchlistPanel(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create watchlist.';
      toast({
        title: 'Watchlist creation failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setCreatingWatchlist(false);
    }
  };

  // Load recent import history on mount
  useEffect(() => {
    void fetchImportHistory();
  }, [fetchImportHistory]);

  // Restore job from URL ?jobId= on mount or navigation
  useEffect(() => {
    const urlJobId = searchParams.get('jobId');
    if (urlJobId && hydratedJobIdRef.current !== urlJobId) {
      void loadJobById(urlJobId);
    }
  }, [loadJobById, searchParams]);

  useEffect(() => {
    return () => {
      stopPolling();
    };
  }, [stopPolling]);

  const progressPct = jobResult && jobResult.rowCount > 0
    ? Math.min(100, Math.round((jobResult.processedRows / jobResult.rowCount) * 100))
    : 0;

  const filteredResults = useMemo(() => {
    if (!jobResult?.enrichedRows) return [];
    if (resultFilter === 'all') return jobResult.enrichedRows;
    return jobResult.enrichedRows.filter((r) => r.status === resultFilter);
  }, [jobResult, resultFilter]);

  const errorOrAmbiguousCount = (jobResult?.ambiguousCount ?? 0) + (jobResult?.failedCount ?? 0);

  return (
    <div className="flex-1 overflow-auto bg-surface-50 z-canvas p-6 md:p-8 h-full">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary flex items-center gap-2">
              <BarChart3 className="h-6 w-6 text-primary-500" /> Bulk Parcel &amp; GIS Import
            </h1>
            <p className="text-sm text-fg-secondary mt-1">
              Upload CSV spreadsheets or GeoJSON, KML, KMZ, and zipped Shapefile portfolios (with automatic South African CRS reprojection).
              Matched parcels are enriched with live CoCT cadastre polygons and zoning, saved to your workspace layers, and exported as CSV.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={handleDownloadTemplate}
              className="flex items-center gap-1.5"
            >
              <Download className="h-4 w-4" /> Sample CSV Template
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowSchemaGuide((prev) => !prev)}
              className="flex items-center gap-1.5"
            >
              <HelpCircle className="h-4 w-4" /> {showSchemaGuide ? 'Hide Schema Guide' : 'Schema Guide'}
            </Button>
          </div>
        </div>

        {/* Inline Schema Guide */}
        {showSchemaGuide && (
          <Card className="p-5 border border-border-subtle bg-surface-100/60 shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <FileSpreadsheet className="h-4 w-4 text-primary-600" />
              <h2 className="text-sm font-semibold text-fg-primary">Accepted File Formats &amp; Guardrails</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded border border-border-subtle bg-surface-50">
                <div className="font-semibold text-fg-primary mb-1">1. Street Address (CSV)</div>
                <p className="text-fg-secondary">
                  Columns like <code className="font-mono text-primary-700">street_address</code> + optional <code className="font-mono text-primary-700">suburb</code>. Geocoded and matched to CoCT cadastre polygons.
                </p>
              </div>
              <div className="p-3 rounded border border-border-subtle bg-surface-50">
                <div className="font-semibold text-fg-primary mb-1">2. Erf + Suburb (CSV)</div>
                <p className="text-fg-secondary">
                  Pair <code className="font-mono text-primary-700">erf_number</code> with <code className="font-mono text-primary-700">suburb</code> for direct CoCT Property &amp; Zoning lookup.
                </p>
              </div>
              <div className="p-3 rounded border border-border-subtle bg-surface-50">
                <div className="font-semibold text-fg-primary mb-1">3. WGS84 Coordinates</div>
                <p className="text-fg-secondary">
                  Columns <code className="font-mono text-primary-700">latitude</code> &amp; <code className="font-mono text-primary-700">longitude</code> (EPSG:4326). Null Island <code className="font-mono">[0,0]</code> is rejected.
                </p>
              </div>
              <div className="p-3 rounded border border-border-subtle bg-surface-50">
                <div className="font-semibold text-fg-primary mb-1">4. GeoJSON, KML, KMZ &amp; Shapefile</div>
                <p className="text-fg-secondary">
                  Upload <code className="font-mono text-primary-700">.geojson</code>, <code className="font-mono text-primary-700">.kml</code>, <code className="font-mono text-primary-700">.kmz</code>, or zipped <code className="font-mono text-primary-700">.shp</code> (<code className="font-mono text-primary-700">.zip</code>). Features enrich via CoCT even without an erf column; Hartebeesthoek94 Lo19 reprojects automatically.
                </p>
              </div>
            </div>
            <p className="text-xs text-fg-muted mt-3">
              Limits: up to {MAX_CLIENT_ROWS} rows for CSV uploads or up to {MAX_GIS_FEATURES.toLocaleString()} features (25 MB) for GeoJSON, KML, KMZ, and zipped Shapefile archives. Hartebeesthoek94 Lo19 and other projected .prj definitions reproject automatically to WGS84 (EPSG:4326).
            </p>
          </Card>
        )}

        {/* File Upload + Interactive Column Mapper */}
        <Card className="p-6 border border-border-subtle shadow-sm">
          <div className="space-y-5">
            <div>
              <label
                htmlFor="csv-file-upload"
                className="text-xs font-semibold text-fg-secondary uppercase tracking-wider block mb-2"
              >
                Step 1: Select or Drop CSV or GIS File (.csv, .geojson, .kml, .kmz, .zip Shapefile)
              </label>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragActive(true);
                }}
                onDragLeave={() => setIsDragActive(false)}
                onDrop={handleDropFile}
                className={cn(
                  'rounded-lg border-2 border-dashed p-4 transition-colors',
                  isDragActive
                    ? 'border-primary-500 bg-primary-50/60'
                    : 'border-border-control bg-surface-50/70',
                )}
              >
                <input
                  ref={fileInputRef}
                  id="csv-file-upload"
                  type="file"
                  accept={SUPPORTED_IMPORT_ACCEPT}
                  className="block w-full text-sm text-fg-secondary file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-primary-50 file:text-primary-700 hover:file:bg-primary-100 focus:outline-none focus:ring-2 focus:ring-focus-ring rounded"
                  onChange={handleFileChange}
                />
                <p className="text-xs text-fg-muted mt-2">
                  Drag and drop a CSV or GIS file here, or choose a file above. Shapefile archives must include <code className="font-mono">.shp</code> and <code className="font-mono">.dbf</code> (plus optional <code className="font-mono">.prj</code>).
                </p>
              </div>
              {gisPreviewLoading && (
                <div className="mt-2 flex items-center gap-2 text-xs text-primary-700">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Uploading to server, validating archive security, and detecting CRS...</span>
                </div>
              )}
              {isParsingFile && (
                <div className="mt-2 flex items-center gap-2 text-xs text-primary-700">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Normalizing GIS geometries and checking coordinates in browser...</span>
                </div>
              )}
              {gisSourceMeta?.reprojectedFrom && (
                <InlineAlert variant="info" className="mt-2 text-xs items-center gap-1.5">
                  Reprojected coordinates from {gisSourceMeta.reprojectedFrom} to WGS84 (EPSG:4326).
                </InlineAlert>
              )}
              {parseError && (
                <InlineAlert variant="error" className="mt-2 text-sm items-center gap-1.5">
                  {parseError}
                </InlineAlert>
              )}
            </div>

            {uploadMode === 'gis' && gisPreview && (
              <div className="pt-4 border-t border-border-subtle space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-fg-primary flex items-center gap-1.5">
                      <Table2 className="h-4 w-4 text-primary-500" /> Step 2: Review GIS Dataset &amp; Optional Attribute Mapping
                    </h2>
                    <p className="text-xs text-fg-muted mt-0.5">
                      Spatial CoCT cadastre &amp; zoning enrichment runs automatically using each feature&apos;s geometry—attribute mapping is optional.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-fg-secondary">{gisPreview.fileName}</span>
                    <Badge variant="outline">{gisPreview.format.toUpperCase()}</Badge>
                    <Badge variant="outline">{gisPreview.validFeatureCount.toLocaleString()} valid features</Badge>
                    <Badge
                      variant="outline"
                      className={
                        gisPreview.crs.reprojected
                          ? 'text-primary-700 border-primary-300 bg-primary-50/60'
                          : 'text-fg-secondary'
                      }
                    >
                      {gisPreview.crs.reprojected
                        ? `Reprojected: ${gisPreview.crs.name} -> WGS84`
                        : gisPreview.crs.name}
                    </Badge>
                  </div>
                </div>

                {gisPreview.invalidFeatures.length > 0 && (
                  <DataStatusBanner
                    variant="warning"
                    title={`${gisPreview.invalidFeatures.length} feature(s) skipped during pre-flight validation`}
                    description={gisPreview.invalidFeatures
                      .slice(0, 3)
                      .map((f) => `#${f.index}: ${f.reason}`)
                      .join(' · ')}
                  />
                )}

                {gisPreview.headers.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {SEMANTIC_IMPORT_FIELDS.filter((f) =>
                      f.key === 'erfNumber' || f.key === 'suburb' || f.key === 'streetAddress',
                    ).map((fieldMeta) => (
                      <div key={fieldMeta.key} className="space-y-1">
                        <label
                          htmlFor={`gis-col-map-${fieldMeta.key}`}
                          className="block text-xs font-medium text-fg-secondary"
                        >
                          {fieldMeta.label} (optional)
                        </label>
                        <select
                          id={`gis-col-map-${fieldMeta.key}`}
                          value={columnMapping[fieldMeta.key] ?? ''}
                          onChange={(e) => handleMappingChange(fieldMeta.key, e.target.value)}
                          className="w-full rounded border border-border-control bg-surface-50 px-2.5 py-1.5 text-sm text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        >
                          <option value="">(Auto / Spatial lookup)</option>
                          {gisPreview.headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                )}

                {gisPreview.previewRows.length > 0 && (
                  <div className="space-y-2">
                    <h3 id="import-gis-preview-heading" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                      Feature Preview (first {gisPreview.previewRows.length} of {gisPreview.validFeatureCount.toLocaleString()} valid features)
                    </h3>
                    <div className="overflow-x-auto max-h-56 border border-border-subtle rounded bg-surface-50 text-xs">
                      <Table disableWrapper aria-labelledby="import-gis-preview-heading" className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border-control bg-surface-100">
                            <TableHead className="h-auto px-2.5 py-1.5 font-medium text-fg-secondary">#</TableHead>
                            <TableHead className="h-auto px-2.5 py-1.5 font-medium text-fg-secondary">Geometry</TableHead>
                            {gisPreview.headers.slice(0, 6).map((h) => (
                              <TableHead key={h} className="h-auto px-2.5 py-1.5 font-medium text-fg-secondary">
                                {h}
                              </TableHead>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {gisPreview.previewRows.map((pRow, idx) => (
                            <tr key={idx} className="border-b border-border-subtle hover:bg-surface-100/50">
                              <td className="px-2.5 py-1.5 font-mono text-fg-muted">{idx + 1}</td>
                              <td className="px-2.5 py-1.5 font-mono text-primary-700">
                                {String(pRow.__geometryType ?? 'Geometry')}
                              </td>
                              {gisPreview.headers.slice(0, 6).map((h) => (
                                <td key={h} className="px-2.5 py-1.5 text-fg-primary max-w-44 truncate">
                                  {pRow[h] == null || pRow[h] === '' ? '—' : String(pRow[h])}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </Table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {uploadMode === 'csv' && file && headers.length > 0 && (
              <>
                {/* Step 2: Interactive Column Mapper */}
                <div className="pt-4 border-t border-border-subtle space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-fg-primary flex items-center gap-1.5">
                        <Table2 className="h-4 w-4 text-primary-500" /> Step 2: Map Dataset Columns
                      </h2>
                      <p className="text-xs text-fg-muted mt-0.5">
                        Common headers are auto-detected. Adjust any column mapping below before starting enrichment.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono text-fg-secondary">{file.name}</span>
                      <Badge variant="outline">{rows.length} rows parsed</Badge>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {SEMANTIC_IMPORT_FIELDS.map((fieldMeta) => (
                      <div key={fieldMeta.key} className="space-y-1">
                        <label
                          htmlFor={`col-map-${fieldMeta.key}`}
                          className="block text-xs font-medium text-fg-secondary"
                        >
                          {fieldMeta.label}
                        </label>
                        <select
                          id={`col-map-${fieldMeta.key}`}
                          value={columnMapping[fieldMeta.key] ?? ''}
                          onChange={(e) => handleMappingChange(fieldMeta.key, e.target.value)}
                          className="w-full rounded border border-border-control bg-surface-50 px-2.5 py-1.5 text-sm text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        >
                          <option value="">(Unmapped)</option>
                          {headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                        <p className="text-[11px] text-fg-muted">{fieldMeta.hint}</p>
                      </div>
                    ))}
                  </div>

                  {mappingValidation.valid ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-fg-secondary">
                      <span className="font-medium text-fg-secondary">Active resolution modes:</span>
                      {mappingValidation.detectedModes.map((mode) => (
                        <Badge key={mode} variant="outline" className="text-primary-700 border-primary-300 bg-primary-50/60">
                          {mode}
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    <DataStatusBanner
                      variant="warning"
                      title="Column mapping incomplete"
                      description={mappingValidation.message ?? 'Select at least one valid location column mapping.'}
                    />
                  )}
                </div>

                {/* Mapped Values Preview */}
                <div className="pt-4 border-t border-border-subtle space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 id="import-mapped-preview-heading" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                      Mapped Preview (first {Math.min(10, rows.length)} of {rows.length} rows)
                    </h3>
                  </div>
                  <div className="overflow-x-auto max-h-56 border border-border-subtle rounded bg-surface-50 text-xs">
                    <Table disableWrapper aria-labelledby="import-mapped-preview-heading" className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-border-control bg-surface-100">
                          <TableHead className="h-auto px-2.5 py-1.5 font-medium text-fg-secondary">#</TableHead>
                          <TableHead className="h-auto px-2.5 py-1.5 font-medium text-fg-secondary">Street Address</TableHead>
                          <TableHead className="h-auto px-2.5 py-1.5 font-medium text-fg-secondary">Erf Number</TableHead>
                          <TableHead className="h-auto px-2.5 py-1.5 font-medium text-fg-secondary">Suburb</TableHead>
                          <TableHead className="h-auto px-2.5 py-1.5 font-medium text-fg-secondary">Lng, Lat</TableHead>
                          <TableHead className="h-auto px-2.5 py-1.5 font-medium text-fg-secondary">WKT / GeoJSON</TableHead>
                        </tr>
                      </thead>
                      <tbody>
                        {mappedPreviewRows.map((pRow) => (
                          <tr key={pRow.rowNumber} className="border-b border-border-subtle hover:bg-surface-100/50">
                            <td className="px-2.5 py-1.5 font-mono text-fg-muted">{pRow.rowNumber}</td>
                            <td className="px-2.5 py-1.5 text-fg-primary max-w-52 truncate">{pRow.streetAddress || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono text-fg-primary">{pRow.erfNumber || '—'}</td>
                            <td className="px-2.5 py-1.5 text-fg-primary">{pRow.suburb || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono text-fg-secondary">{pRow.coordinates || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono text-fg-secondary max-w-44 truncate">{pRow.geometry || '—'}</td>
                          </tr>
                        ))}
                        {rows.length > 10 && (
                          <tr>
                            <td colSpan={6} className="px-2.5 py-1.5 text-fg-muted italic">
                              ... and {rows.length - 10} more rows
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </Table>
                  </div>
                  {rows.length === 0 && (
                    <p className="mt-2 text-sm text-fg-muted">No data rows found in this CSV.</p>
                  )}
                </div>

                {/* POPIA CSV PII Screening & Uploader Attestation */}
                <div className="rounded-lg border border-border-subtle bg-muted p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-fg-primary">
                      POPIA Data Minimization &amp; Uploader Attestation
                    </h3>
                    <Badge
                      className={
                        piiScreening.hasPii
                          ? 'border border-state-warning/30 bg-state-warning/15 text-state-warning'
                          : 'border border-state-success/30 bg-state-success/15 text-state-success'
                      }
                    >
                      {piiScreening.hasPii
                        ? `${piiScreening.piiColumns.length} PII column(s) will be stripped`
                        : 'No PII columns detected'}
                    </Badge>
                  </div>

                  {piiScreening.hasPii && (
                    <div className="rounded-md border border-state-warning/30 bg-state-warning/10 p-3 text-xs text-fg-secondary space-y-1">
                      <p className="font-semibold text-fg-primary">
                        Automatic PII stripping active
                      </p>
                      <p>
                        Only mapped parcel location columns are stored. Unmapped columns and detected personal information
                        ({piiScreening.piiColumns.map((col) => col.column).join(', ')}) are stripped before persistence.
                      </p>
                    </div>
                  )}

                  {piiScreening.unmappedColumns.length > 0 && !piiScreening.hasPii && (
                    <p className="text-xs text-fg-secondary">
                      Unmapped columns ({piiScreening.unmappedColumns.join(', ')}) will be excluded from persisted parcel records.
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="csv-popia-basis" className="text-xs font-medium text-fg-secondary block">
                        Lawful Basis (POPIA Section 11 / 12)
                      </label>
                      <select
                        id="csv-popia-basis"
                        value={popiaLawfulBasis}
                        onChange={(e) => setPopiaLawfulBasis(e.target.value as typeof popiaLawfulBasis)}
                        className="w-full rounded-md border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary"
                      >
                        <option value="legitimate_interest">Legitimate Interest (Property Parcel Analysis)</option>
                        <option value="public_record">Public Municipal / Cadastre Record</option>
                        <option value="contract">Contract Performance</option>
                        <option value="consent">Data Subject Consent</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="csv-popia-retention" className="text-xs font-medium text-fg-secondary block">
                        Staging Row Retention Window
                      </label>
                      <select
                        id="csv-popia-retention"
                        value={popiaRetentionDays}
                        onChange={(e) => setPopiaRetentionDays(Number(e.target.value))}
                        className="w-full rounded-md border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary"
                      >
                        <option value={30}>30 days</option>
                        <option value={60}>60 days</option>
                        <option value={90}>90 days (Standard)</option>
                        <option value={180}>180 days</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 text-xs text-fg-secondary cursor-pointer">
                    <Checkbox
                      id="csv-popia-attestation"
                      checked={popiaAttested}
                      onCheckedChange={(checked) => setPopiaAttested(checked === true)}
                    />
                    <span>
                      I attest that this dataset is lawfully sourced under POPIA, contains no unauthorized personal
                      information, and that staging rows may be automatically purged after {popiaRetentionDays} days.
                    </span>
                  </label>
                </div>
              </>
            )}

            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                onClick={handleSubmit}
                disabled={
                  gisPreviewLoading ||
                  status === 'submitting' ||
                  status === 'polling' ||
                  (uploadMode === 'gis'
                    ? !gisPreview || gisPreview.validFeatureCount === 0
                    : !file || rows.length === 0 || !mappingValidation.valid || !popiaAttested)
                }
                className="bg-primary-500 hover:bg-primary-600"
              >
                {status === 'submitting' ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Submitting...
                  </span>
                ) : status === 'polling' ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Enriching ({jobResult?.processedRows ?? 0}/{jobResult?.rowCount ?? (gisPreview?.totalFeatureCount ?? rows.length)})...
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <Upload className="h-4 w-4" /> {uploadMode === 'gis' ? 'Import & Enrich GIS Dataset' : 'Import & Enrich CSV'}
                  </span>
                )}
              </Button>
              <Button variant="outline" onClick={handleClear}>
                Clear
              </Button>
            </div>

            {submitError && (
              <div className="space-y-2">
                <DataStatusBanner
                  variant="error"
                  title={pollingStalled ? 'Import progress stalled' : 'Import failed'}
                  description={submitError}
                />
                {jobId && status === 'error' && (
                  <div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleRetryPolling}
                      className="flex items-center gap-1.5"
                    >
                      <RefreshCw className="h-4 w-4" /> Retry Status Check
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </Card>

        {/* Recent Imports History Panel */}
        <Card className="p-6 border border-border-subtle shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-fg-primary flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-primary-500" /> Recent Imports
              </h2>
              <p className="text-xs text-fg-muted mt-0.5">
                Reopen past tenant CSV imports to inspect matched parcels, jump to the map, or download CSV reports.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void fetchImportHistory()}
              disabled={historyLoading}
              className="flex items-center gap-1.5 text-xs"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', historyLoading && 'animate-spin')} /> Refresh
            </Button>
          </div>

          {historyError && (
            <DataStatusBanner
              variant="error"
              title="Could not load recent imports"
              description={historyError}
            />
          )}

          {historyLoading && historyJobs.length === 0 ? (
            <div className="flex items-center gap-2 text-xs text-fg-muted py-3">
              <Loader2 className="h-4 w-4 animate-spin text-primary-500" /> Loading recent imports...
            </div>
          ) : historyJobs.length === 0 ? (
            <p className="text-xs text-fg-muted py-2">
              No saved CSV imports yet. Upload a CSV above to create your first persisted import record.
            </p>
          ) : (
            <div className="divide-y divide-surface-200 border border-border-subtle rounded bg-surface-50 overflow-hidden">
              {historyJobs.map((item) => {
                const isSelected = jobId === item.jobId;
                const isLoadingThis = loadingJobId === item.jobId;
                return (
                  <button
                    key={item.jobId}
                    type="button"
                    onClick={() => handleSelectHistoryJob(item.jobId)}
                    className={cn(
                      'w-full text-left px-4 py-3 flex flex-wrap items-center justify-between gap-3 transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-focus-ring',
                      isSelected ? 'bg-primary-50/70' : 'hover:bg-surface-100/70',
                    )}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-fg-primary truncate">
                          {item.fileName || item.jobId}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn(
                            'capitalize text-[11px]',
                            item.status === 'completed' && 'border-state-success text-state-success',
                            item.status === 'failed' && 'border-state-error text-state-error',
                            (item.status === 'running' || item.status === 'queued') && 'border-primary-400 text-primary-700',
                          )}
                        >
                          {item.status}
                        </Badge>
                        {isSelected && (
                          <Badge variant="default" className="text-[11px]">
                            Active
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-fg-muted flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span>{formatImportTimestamp(item.createdAt)}</span>
                        <span className="font-mono text-[11px]">{item.jobId}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-xs shrink-0">
                      <span className="font-mono text-state-success font-medium">
                        {item.matchedCount} matched
                      </span>
                      {item.ambiguousCount > 0 && (
                        <span className="font-mono text-state-warning">
                          {item.ambiguousCount} ambiguous
                        </span>
                      )}
                      {item.failedCount > 0 && (
                        <span className="font-mono text-state-error">
                          {item.failedCount} failed
                        </span>
                      )}
                      <span className="font-mono text-fg-muted">/ {item.rowCount}</span>
                      {isLoadingThis && <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-500" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        {/* Live Batch Progress & Enriched Results */}
        {jobId && jobResult && (
          <Card className="p-6 border border-border-subtle shadow-sm space-y-5">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <h2 className="text-lg font-semibold text-fg-primary flex items-center gap-2">
                {status === 'polling' ? (
                  <Loader2 className="h-5 w-5 animate-spin text-primary-500" />
                ) : status === 'error' ? (
                  <AlertCircle className="h-5 w-5 text-state-error" />
                ) : (
                  <CheckCircle className="h-5 w-5 text-state-success" />
                )}
                Enrichment Job Progress
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={status === 'done' ? 'default' : 'outline'}>
                  {status === 'polling'
                    ? `Processing (${progressPct}%)`
                    : status === 'error'
                      ? (pollingStalled ? 'Stalled' : 'Error')
                      : 'Completed'}
                </Badge>
                {status === 'error' && jobId && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleRetryPolling}
                    className="flex items-center gap-1.5"
                  >
                    <RefreshCw className="h-4 w-4" /> Retry
                  </Button>
                )}
                {jobResult.enrichedRows.length > 0 && (
                  <Button
                    size="sm"
                    onClick={() => handleExportEnriched(false)}
                    className="bg-primary-500 hover:bg-primary-600 flex items-center gap-1.5"
                  >
                    <Download className="h-4 w-4" /> Export Enriched CSV
                  </Button>
                )}
                {errorOrAmbiguousCount > 0 && jobResult.enrichedRows.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleExportEnriched(true)}
                    className="flex items-center gap-1.5"
                  >
                    <AlertTriangle className="h-4 w-4 text-state-warning" /> Export Error Report ({errorOrAmbiguousCount})
                  </Button>
                )}
              </div>
            </div>
            {/* Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-fg-secondary">
                <span>
                  Processed {jobResult.processedRows} of {jobResult.rowCount} rows
                </span>
                <span className="font-mono">{progressPct}%</span>
              </div>
              <div className="w-full h-2.5 bg-surface-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary-500 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="CSV enrichment progress"
                />
              </div>
            </div>

            {/* Summary Metric Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
              <div className="bg-surface-50 p-4 rounded border border-border-subtle">
                <div className="text-fg-muted text-xs uppercase font-semibold">Total Rows</div>
                <div className="text-2xl font-mono font-semibold text-fg-primary">{jobResult.rowCount}</div>
              </div>
              <div className="bg-surface-50 p-4 rounded border border-border-subtle">
                <div className="text-fg-muted text-xs uppercase font-semibold">Matched</div>
                <div className="text-2xl font-mono font-semibold text-state-success">{jobResult.matchedCount}</div>
              </div>
              <div className="bg-surface-50 p-4 rounded border border-border-subtle">
                <div className="text-fg-muted text-xs uppercase font-semibold">Ambiguous</div>
                <div className="text-2xl font-mono font-semibold text-state-warning">{jobResult.ambiguousCount}</div>
              </div>
              <div className="bg-surface-50 p-4 rounded border border-border-subtle">
                <div className="text-fg-muted text-xs uppercase font-semibold">Failed</div>
                <div className="text-2xl font-mono font-semibold text-state-error">{jobResult.failedCount}</div>
              </div>
            </div>

            {jobResult.warning && (
              <DataStatusBanner variant="warning" title="Persistence Notice" description={jobResult.warning} />
            )}

            {jobResult.resultLayerId && (
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded border border-border-subtle bg-surface-100/60 text-sm text-fg-secondary">
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-state-success shrink-0" />
                  <span>
                    Persisted {jobResult.matchedCount} matched parcel(s) to tenant layer:{' '}
                    <span className="font-mono text-fg-primary">{jobResult.resultLayerId}</span>
                  </span>
                </div>
                <Link
                  to={buildImportLayerMapHref(jobResult.resultLayerId)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-600 hover:text-primary-700 focus:outline-none focus:ring-2 focus:ring-focus-ring rounded px-2 py-1"
                >
                  <MapPin className="h-3.5 w-3.5" /> View on Map
                </Link>
              </div>
            )}
            {/* Per-Row Enrichment Results Table */}
            {jobResult.enrichedRows.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-fg-primary">Per-Row Enrichment Details</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    {matchedRows.length > 0 && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={handleOpenSaveProjectPanel}
                          className="text-xs h-7 px-2.5 flex items-center gap-1.5"
                        >
                          <BookmarkPlus className="h-3.5 w-3.5 text-primary-600" /> Save to Project ({matchedRows.length})
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={handleOpenWatchlistPanel}
                          className="text-xs h-7 px-2.5 flex items-center gap-1.5"
                        >
                          <BellPlus className="h-3.5 w-3.5 text-primary-600" /> Create Watchlist
                        </Button>
                      </>
                    )}
                    {retryableRows.length > 0 && (
                      <>
                        {selectedRetryRows.length > 0 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={status === 'submitting' || status === 'polling'}
                            onClick={() =>
                              void handleRetryRows(
                                retryableRows.filter((r) => selectedRetryRows.includes(r.row)),
                              )
                            }
                            className="text-xs h-7 px-2.5 flex items-center gap-1.5"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Retry Selected ({selectedRetryRows.length})
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={status === 'submitting' || status === 'polling'}
                          onClick={() => void handleRetryRows(retryableRows)}
                          className="text-xs h-7 px-2.5 flex items-center gap-1.5"
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Retry Failed / Ambiguous ({retryableRows.length})
                        </Button>
                      </>
                    )}
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter results by status">
                      {(
                        [
                          { key: 'all', label: `All (${jobResult.enrichedRows.length})` },
                          { key: 'matched', label: `Matched (${jobResult.matchedCount})` },
                          { key: 'ambiguous', label: `Ambiguous (${jobResult.ambiguousCount})` },
                          { key: 'failed', label: `Failed (${jobResult.failedCount})` },
                        ] as const
                      ).map((tab) => (
                        <Button
                          key={tab.key}
                          size="sm"
                          variant={resultFilter === tab.key ? 'default' : 'outline'}
                          onClick={() => setResultFilter(tab.key)}
                          className="text-xs h-7 px-2.5"
                        >
                          {tab.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Inline Save to Project Panel */}
                {showSaveProjectPanel && matchedRows.length > 0 && (
                  <div className="p-4 rounded border border-border-subtle bg-surface-100/70 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold text-fg-primary uppercase tracking-wider">
                        Save {matchedRows.length} Matched Parcel(s) as Project Bookmarks
                      </h4>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label
                          htmlFor="import-target-project"
                          className="block text-xs font-medium text-fg-secondary"
                        >
                          Target Project
                        </label>
                        <select
                          id="import-target-project"
                          value={selectedProjectId}
                          onChange={(e) => setSelectedProjectId(e.target.value)}
                          className="w-full rounded border border-border-control bg-surface-50 px-2.5 py-1.5 text-sm text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        >
                          {projects.map((project) => (
                            <option key={project.id} value={project.id}>
                              {project.title}
                            </option>
                          ))}
                          <option value={NEW_PROJECT_OPTION}>+ Create new project...</option>
                        </select>
                      </div>
                      {selectedProjectId === NEW_PROJECT_OPTION && (
                        <div className="space-y-1">
                          <label
                            htmlFor="import-new-project-title"
                            className="block text-xs font-medium text-fg-secondary"
                          >
                            New Project Name
                          </label>
                          <input
                            id="import-new-project-title"
                            type="text"
                            value={newProjectTitle}
                            onChange={(e) => setNewProjectTitle(e.target.value)}
                            placeholder="e.g. Green Point Acquisition List"
                            className="w-full rounded border border-border-control bg-surface-50 px-2.5 py-1.5 text-sm text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                          />
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={savingBookmarks}
                        onClick={() => void handleSaveMatchedToProject()}
                        className="bg-primary-500 hover:bg-primary-600 text-xs"
                      >
                        {savingBookmarks ? (
                          <span className="flex items-center gap-1.5">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving Bookmarks...
                          </span>
                        ) : (
                          `Save ${matchedRows.length} Bookmark(s)`
                        )}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={savingBookmarks}
                        onClick={() => setShowSaveProjectPanel(false)}
                        className="text-xs"
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}

                {/* Inline Quick Watchlist Panel */}
                {showWatchlistPanel && matchedRows.length > 0 && (
                  <div className="p-4 rounded border border-border-subtle bg-surface-100/70 space-y-3">
                    <h4 className="text-xs font-semibold text-fg-primary uppercase tracking-wider">
                      Create Suburb / Zoning Watchlist from Matched Parcels
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label
                          htmlFor="import-watchlist-name"
                          className="block text-xs font-medium text-fg-secondary"
                        >
                          Watchlist Name
                        </label>
                        <input
                          id="import-watchlist-name"
                          type="text"
                          value={watchlistName}
                          onChange={(e) => setWatchlistName(e.target.value)}
                          placeholder="e.g. Green Point GR4 Watchlist"
                          className="w-full rounded border border-border-control bg-surface-50 px-2.5 py-1.5 text-sm text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="import-watchlist-suburb"
                          className="block text-xs font-medium text-fg-secondary"
                        >
                          Suburb / Allotment Area
                        </label>
                        <input
                          id="import-watchlist-suburb"
                          type="text"
                          value={watchlistSuburb}
                          onChange={(e) => setWatchlistSuburb(e.target.value)}
                          placeholder="e.g. GREEN POINT"
                          className="w-full rounded border border-border-control bg-surface-50 px-2.5 py-1.5 text-sm text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="import-watchlist-zoning"
                          className="block text-xs font-medium text-fg-secondary"
                        >
                          Zoning Code
                        </label>
                        <input
                          id="import-watchlist-zoning"
                          type="text"
                          value={watchlistZoning}
                          onChange={(e) => setWatchlistZoning(e.target.value)}
                          placeholder="e.g. GR4"
                          className="w-full rounded border border-border-control bg-surface-50 px-2.5 py-1.5 text-sm text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex min-h-6 items-center gap-2 text-xs text-fg-secondary">
                        <Checkbox
                          id="import-watchlist-alerts"
                          checked={watchlistAlertsEnabled}
                          onCheckedChange={(checked) => setWatchlistAlertsEnabled(checked === true)}
                        />
                        <label htmlFor="import-watchlist-alerts" className="min-h-6 inline-flex items-center cursor-pointer">
                          Enable match alerts for this watchlist
                        </label>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={creatingWatchlist}
                          onClick={() => void handleCreateWatchlist()}
                          className="bg-primary-500 hover:bg-primary-600 text-xs"
                        >
                          {creatingWatchlist ? (
                            <span className="flex items-center gap-1.5">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Creating...
                            </span>
                          ) : (
                            'Save Watchlist'
                          )}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={creatingWatchlist}
                          onClick={() => setShowWatchlistPanel(false)}
                          className="text-xs"
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto max-h-96 border border-border-subtle rounded bg-surface-50">
                  <Table disableWrapper caption="Import parcel resolution results" className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-surface-100 border-b border-border-control">
                      <tr>
                        <TableHead className="h-auto px-2.5 py-2 font-medium text-fg-secondary">Row</TableHead>
                        <TableHead className="h-auto px-2.5 py-2 font-medium text-fg-secondary">Status</TableHead>
                        <TableHead className="h-auto px-2.5 py-2 font-medium text-fg-secondary">Erf</TableHead>
                        <TableHead className="h-auto px-2.5 py-2 font-medium text-fg-secondary">Address / Suburb</TableHead>
                        <TableHead className="h-auto px-2.5 py-2 font-medium text-fg-secondary">Zoning</TableHead>
                        <TableHead className="h-auto px-2.5 py-2 font-medium text-fg-secondary">Extent (m²)</TableHead>
                        <TableHead className="h-auto px-2.5 py-2 font-medium text-fg-secondary">Provenance / Details</TableHead>
                        <TableHead className="h-auto px-2.5 py-2 font-medium text-fg-secondary text-right">Actions</TableHead>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredResults.map((item) => {
                        const isRetryable = item.status === 'ambiguous' || item.status === 'failed';
                        const isChecked = selectedRetryRows.includes(item.row);
                        return (
                          <tr key={item.row} className="border-b border-border-subtle hover:bg-surface-100/50">
                            <td className="px-2.5 py-2 font-mono text-fg-secondary">
                              <div className="flex items-center gap-1.5">
                                {isRetryable && (
                                  <Checkbox
                                    checked={isChecked}
                                    onCheckedChange={() => handleToggleRetryRow(item.row)}
                                    aria-label={`Select row ${item.row} for retry`}
                                  />
                                )}
                                <span>#{item.row}</span>
                              </div>
                            </td>
                            <td className="px-2.5 py-2">
                              <Badge
                                variant="outline"
                                className={cn(
                                  'capitalize',
                                  item.status === 'matched' && 'border-state-success text-state-success',
                                  item.status === 'ambiguous' && 'border-state-warning text-state-warning',
                                  item.status === 'failed' && 'border-state-error text-state-error',
                                )}
                              >
                                {item.status}
                              </Badge>
                            </td>
                            <td className="px-2.5 py-2 font-mono text-fg-primary">{item.erfNumber ?? '—'}</td>
                            <td className="px-2.5 py-2 text-fg-primary max-w-56 truncate">
                              {item.address || item.suburb || '—'}
                            </td>
                            <td className="px-2.5 py-2 font-mono text-fg-primary">{item.zoningCode ?? '—'}</td>
                            <td className="px-2.5 py-2 font-mono text-fg-secondary">
                              {item.extentM2 != null ? item.extentM2.toLocaleString('en-ZA') : '—'}
                            </td>
                            <td className="px-2.5 py-2 max-w-72">
                              {item.reason ? (
                                <span
                                  className={cn(
                                    'block',
                                    item.status === 'ambiguous' ? 'text-state-warning' : 'text-state-error',
                                  )}
                                >
                                  {item.reason}
                                </span>
                              ) : (
                                <span className="text-fg-secondary">{item.provenance}</span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              {item.status === 'matched' && item.erfNumber ? (
                                <Link
                                  to={buildParcelMapUrl(item.erfNumber, jobResult.resultLayerId)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 hover:text-primary-700 focus:outline-none focus:ring-2 focus:ring-focus-ring rounded px-1.5 py-0.5"
                                >
                                  <MapPin className="h-3 w-3" /> View on Map
                                </Link>
                              ) : isRetryable ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={status === 'submitting' || status === 'polling'}
                                  onClick={() => void handleRetryRows([item])}
                                  className="h-6 px-2 text-[11px] inline-flex items-center gap-1"
                                >
                                  <RotateCcw className="h-3 w-3" /> Retry
                                </Button>
                              ) : (
                                <span className="text-fg-muted">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                </div>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
};
