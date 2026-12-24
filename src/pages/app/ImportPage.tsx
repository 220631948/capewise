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
 *   - 2026-12-24: Replaced fixed MAX_POLL_ATTEMPTS = 90 timeout with
 *     progress-aware stall-duration polling and added Retry button on stall.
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
import { Link } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Loader2,
  MapPin,
  RefreshCw,
  Table2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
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
  warning?: string | null;
}

type ResultFilter = 'all' | 'matched' | 'ambiguous' | 'failed';

const MAX_CLIENT_ROWS = 500;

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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>({});
  const [parseError, setParseError] = useState<string | null>(null);
  const [showSchemaGuide, setShowSchemaGuide] = useState(true);

  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'submitting' | 'polling' | 'done' | 'error'>('idle');
  const [pollErrorKind, setPollErrorKind] = useState<'timeout' | 'error' | null>(null);
  const [jobResult, setJobResult] = useState<ImportJobState | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pollingStalled, setPollingStalled] = useState(false);
  const [resultFilter, setResultFilter] = useState<ResultFilter>('all');

  const stallTrackerRef = useRef<StallTracker | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const mappingValidation = useMemo(
    () => validateColumnMapping(columnMapping),
    [columnMapping],
  );

  const mappedPreviewRows = useMemo(
    () => buildMappedPreviewRows(rows, columnMapping, 10),
    [rows, columnMapping],
  );

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const handleClear = useCallback(() => {
    stopPolling();
    setFile(null);
    setRows([]);
    setHeaders([]);
    setColumnMapping({});
    setParseError(null);
    setSubmitError(null);
    setPollingStalled(false);
    setStatus('idle');
    setJobId(null);
    setJobResult(null);
    setResultFilter('all');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }, [stopPolling]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    if (!f) return;
    if (!f.name.toLowerCase().endsWith('.csv')) {
      setParseError('Please upload a .csv file.');
      setFile(null);
      setRows([]);
      setHeaders([]);
      setColumnMapping({});
      return;
    }
    stopPolling();
    setFile(f);
    setParseError(null);
    setSubmitError(null);
    setPollingStalled(false);
    setJobId(null);
    setStatus('idle');
    setJobResult(null);
    setResultFilter('all');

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
        setParseError(`Too many rows (${parsed.rows.length}). Maximum ${MAX_CLIENT_ROWS} rows per import.`);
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
      setPollingStalled(false);
      stallTrackerRef.current = createStallTracker(
        STALL_TIMEOUT_MS,
        () => Date.now(),
        initialProcessedRows,
      );
      const poll = async () => {
        try {
          const res = await fetchWithAuthRetry(`/api/import/${encodeURIComponent(jid)}/status`);
          const body = (await res.json()) as Partial<ImportJobState> & {
            status?: string;
            error?: { message?: string };
          };
          if (!res.ok) {
            setSubmitError(body?.error?.message || `Status check failed (HTTP ${res.status}).`);
            setPollErrorKind('error');
            setStatus('error');
            return;
          }
          const nextState: ImportJobState = {
            rowCount: body.rowCount ?? rows.length,
            processedRows: body.processedRows ?? 0,
            matchedCount: body.matchedCount ?? 0,
            ambiguousCount: body.ambiguousCount ?? 0,
            failedCount: body.failedCount ?? 0,
            errorRows: body.errorRows ?? [],
            enrichedRows: body.enrichedRows ?? [],
            resultLayerId: body.resultLayerId ?? null,
            warning: body.warning ?? null,
          };
          setJobResult(nextState);

          if (body.status === 'completed' || body.status === 'failed') {
            setPollErrorKind(null);
            setStatus('done');
            setPollingStalled(false);
            stopPolling();
            toast({
              title: body.status === 'completed' ? 'Bulk import completed' : 'Bulk import finished with errors',
              description: `${nextState.matchedCount} matched, ${nextState.ambiguousCount} ambiguous, ${nextState.failedCount} failed out of ${nextState.rowCount} rows.`,
              variant: nextState.matchedCount > 0 ? 'default' : 'destructive',
            });
            return;
          }

          const stallDecision = stallTrackerRef.current?.record(nextState.processedRows);
          if (stallDecision?.stalled) {
            setPollingStalled(true);
            setSubmitError('Import progress has stalled. Click Retry Status Check to continue checking this job.');
            setStatus('error');
            stopPolling();
            return;
          }
          pollTimerRef.current = setTimeout(poll, pollIntervalMs);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Status poll failed.';
          setSubmitError(msg);
          setPollErrorKind('error');
          setStatus('error');
        }
      };
      void poll();
    },
    [maxPollAttempts, pollIntervalMs, rows.length, stopPolling, toast],
  );

  const handleRetryPolling = useCallback(() => {
    if (!jobId) return;
    setSubmitError(null);
    setPollingStalled(false);
    setStatus('polling');
    startPolling(jobId, jobResult?.processedRows ?? -1);
  }, [jobId, jobResult?.processedRows, startPolling]);

  const handleSubmit = async () => {
    if (!rows.length || !mappingValidation.valid) return;
    stopPolling();
    setSubmitError(null);
    setPollingStalled(false);
    setStatus('submitting');

    try {
      const res = await fetchWithAuthRetry('/api/import/csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows, columnMapping, async: true }),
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
      setJobId(jid);
      setJobResult({
        rowCount: body.rowCount ?? rows.length,
        processedRows: body.processedRows ?? 0,
        matchedCount: body.matchedCount ?? 0,
        ambiguousCount: body.ambiguousCount ?? 0,
        failedCount: body.failedCount ?? 0,
        errorRows: body.errorRows ?? [],
        enrichedRows: body.enrichedRows ?? [],
        resultLayerId: body.resultLayerId ?? null,
        warning: body.warning ?? null,
      });

      if (body.status === 'completed' || body.status === 'failed') {
        setStatus('done');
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
    try {
      const filename = exportEnrichedImportCsv(jobResult.enrichedRows, headers, { errorsOnly });
      toast({
        title: errorsOnly ? 'Error report exported' : 'Enriched CSV exported',
        description: `Downloaded ${filename}, ready to open in Excel or any spreadsheet app.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      toast({ title: 'Export failed', description: msg, variant: 'destructive' });
    }
  };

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
    <div className="flex-1 overflow-auto bg-surface-50 z-0 p-6 md:p-8 h-full">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-surface-900 flex items-center gap-2">
              <BarChart3 className="h-6 w-6 text-primary-500" /> Bulk CSV Parcel Import
            </h1>
            <p className="text-sm text-surface-600 mt-1">
              Upload Cape Town street addresses, erf + suburb lists, coordinates, or WKT/GeoJSON files.
              Matched parcels are enriched with live CoCT cadastre polygons and zoning, persisted to your tenant layer, and exported as CSV.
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
          <Card className="p-5 border border-surface-200 bg-surface-100/60 shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <FileSpreadsheet className="h-4 w-4 text-primary-600" />
              <h2 className="text-sm font-semibold text-surface-900">Accepted CSV Formats & Guardrails</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded border border-surface-200 bg-surface-50">
                <div className="font-semibold text-surface-800 mb-1">1. Street Address</div>
                <p className="text-surface-600">
                  Columns like <code className="font-mono text-primary-700">street_address</code> + optional <code className="font-mono text-primary-700">suburb</code>. Geocoded and matched to CoCT cadastre polygons.
                </p>
              </div>
              <div className="p-3 rounded border border-surface-200 bg-surface-50">
                <div className="font-semibold text-surface-800 mb-1">2. Erf + Suburb</div>
                <p className="text-surface-600">
                  Pair <code className="font-mono text-primary-700">erf_number</code> with <code className="font-mono text-primary-700">suburb</code> for direct CoCT Property &amp; Zoning FeatureServer lookup.
                </p>
              </div>
              <div className="p-3 rounded border border-surface-200 bg-surface-50">
                <div className="font-semibold text-surface-800 mb-1">3. WGS84 Coordinates</div>
                <p className="text-surface-600">
                  Columns <code className="font-mono text-primary-700">latitude</code> &amp; <code className="font-mono text-primary-700">longitude</code> (EPSG:4326). Null Island <code className="font-mono">[0,0]</code> is rejected.
                </p>
              </div>
              <div className="p-3 rounded border border-surface-200 bg-surface-50">
                <div className="font-semibold text-surface-800 mb-1">4. Legacy WKT / GeoJSON</div>
                <p className="text-surface-600">
                  Pair <code className="font-mono text-primary-700">erfNumber</code> with <code className="font-mono text-primary-700">wkt</code> (<code className="font-mono">POINT(lng lat)</code>) or <code className="font-mono text-primary-700">geojson</code>.
                </p>
              </div>
            </div>
            <p className="text-xs text-surface-500 mt-3">
              Limits: up to {MAX_CLIENT_ROWS} rows and 100 columns per upload. Municipal valuations are left blank whenever absent from public CoCT registers, and explicit source provenance is recorded on every row.
            </p>
          </Card>
        )}

        {/* File Upload + Interactive Column Mapper */}
        <Card className="p-6 border border-surface-200 shadow-sm">
          <div className="space-y-5">
            <div>
              <label
                htmlFor="csv-file-upload"
                className="text-xs font-semibold text-surface-600 uppercase tracking-wider block mb-2"
              >
                Step 1: Select CSV File (.csv, max {MAX_CLIENT_ROWS} rows)
              </label>
              <input
                ref={fileInputRef}
                id="csv-file-upload"
                type="file"
                accept=".csv"
                className="block w-full text-sm text-surface-600 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-primary-50 file:text-primary-700 hover:file:bg-primary-100 focus:outline-none focus:ring-2 focus:ring-focus-ring rounded"
                onChange={handleFileChange}
              />
              {parseError && (
                <p className="mt-2 text-sm text-state-error flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 shrink-0" /> {parseError}
                </p>
              )}
            </div>

            {file && headers.length > 0 && (
              <>
                {/* Step 2: Interactive Column Mapper */}
                <div className="pt-4 border-t border-surface-200 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-surface-900 flex items-center gap-1.5">
                        <Table2 className="h-4 w-4 text-primary-500" /> Step 2: Map CSV Columns
                      </h2>
                      <p className="text-xs text-surface-500 mt-0.5">
                        Common headers are auto-detected. Adjust any column mapping below before starting enrichment.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono text-surface-600">{file.name}</span>
                      <Badge variant="outline">{rows.length} rows parsed</Badge>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {SEMANTIC_IMPORT_FIELDS.map((fieldMeta) => (
                      <div key={fieldMeta.key} className="space-y-1">
                        <label
                          htmlFor={`col-map-${fieldMeta.key}`}
                          className="block text-xs font-medium text-surface-700"
                        >
                          {fieldMeta.label}
                        </label>
                        <select
                          id={`col-map-${fieldMeta.key}`}
                          value={columnMapping[fieldMeta.key] ?? ''}
                          onChange={(e) => handleMappingChange(fieldMeta.key, e.target.value)}
                          className="w-full rounded border border-surface-300 bg-surface-50 px-2.5 py-1.5 text-sm text-surface-900 focus:outline-none focus:ring-2 focus:ring-focus-ring"
                        >
                          <option value="">(Unmapped)</option>
                          {headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                        <p className="text-[11px] text-surface-500">{fieldMeta.hint}</p>
                      </div>
                    ))}
                  </div>

                  {mappingValidation.valid ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-surface-600">
                      <span className="font-medium text-surface-700">Active resolution modes:</span>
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
                <div className="pt-4 border-t border-surface-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                      Mapped Preview (first {Math.min(10, rows.length)} of {rows.length} rows)
                    </h3>
                  </div>
                  <div className="overflow-x-auto max-h-56 border border-surface-200 rounded bg-surface-50 text-xs">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-surface-300 bg-surface-100">
                          <th className="px-2.5 py-1.5 font-medium text-surface-600">#</th>
                          <th className="px-2.5 py-1.5 font-medium text-surface-600">Street Address</th>
                          <th className="px-2.5 py-1.5 font-medium text-surface-600">Erf Number</th>
                          <th className="px-2.5 py-1.5 font-medium text-surface-600">Suburb</th>
                          <th className="px-2.5 py-1.5 font-medium text-surface-600">Lng, Lat</th>
                          <th className="px-2.5 py-1.5 font-medium text-surface-600">WKT / GeoJSON</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mappedPreviewRows.map((pRow) => (
                          <tr key={pRow.rowNumber} className="border-b border-surface-100 hover:bg-surface-100/50">
                            <td className="px-2.5 py-1.5 font-mono text-surface-500">{pRow.rowNumber}</td>
                            <td className="px-2.5 py-1.5 text-surface-800 max-w-52 truncate">{pRow.streetAddress || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono text-surface-800">{pRow.erfNumber || '—'}</td>
                            <td className="px-2.5 py-1.5 text-surface-800">{pRow.suburb || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono text-surface-700">{pRow.coordinates || '—'}</td>
                            <td className="px-2.5 py-1.5 font-mono text-surface-600 max-w-44 truncate">{pRow.geometry || '—'}</td>
                          </tr>
                        ))}
                        {rows.length > 10 && (
                          <tr>
                            <td colSpan={6} className="px-2.5 py-1.5 text-surface-500 italic">
                              ... and {rows.length - 10} more rows
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {rows.length === 0 && (
                    <p className="mt-2 text-sm text-surface-500">No data rows found in this CSV.</p>
                  )}
                </div>
              </>
            )}

            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                onClick={handleSubmit}
                disabled={
                  !file ||
                  rows.length === 0 ||
                  !mappingValidation.valid ||
                  status === 'submitting' ||
                  status === 'polling'
                }
                className="bg-primary-500 hover:bg-primary-600"
              >
                {status === 'submitting' ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Submitting...
                  </span>
                ) : status === 'polling' ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Enriching ({jobResult?.processedRows ?? 0}/{jobResult?.rowCount ?? rows.length})...
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <Upload className="h-4 w-4" /> Import &amp; Enrich CSV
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

        {/* Live Batch Progress & Enriched Results */}
        {jobId && jobResult && (
          <Card className="p-6 border border-surface-200 shadow-sm space-y-5">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <h2 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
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
              <div className="flex justify-between text-xs text-surface-600">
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
              <div className="bg-surface-50 p-4 rounded border border-surface-200">
                <div className="text-surface-500 text-xs uppercase font-semibold">Total Rows</div>
                <div className="text-2xl font-mono font-semibold text-surface-900">{jobResult.rowCount}</div>
              </div>
              <div className="bg-surface-50 p-4 rounded border border-surface-200">
                <div className="text-surface-500 text-xs uppercase font-semibold">Matched</div>
                <div className="text-2xl font-mono font-semibold text-state-success">{jobResult.matchedCount}</div>
              </div>
              <div className="bg-surface-50 p-4 rounded border border-surface-200">
                <div className="text-surface-500 text-xs uppercase font-semibold">Ambiguous</div>
                <div className="text-2xl font-mono font-semibold text-state-warning">{jobResult.ambiguousCount}</div>
              </div>
              <div className="bg-surface-50 p-4 rounded border border-surface-200">
                <div className="text-surface-500 text-xs uppercase font-semibold">Failed</div>
                <div className="text-2xl font-mono font-semibold text-state-error">{jobResult.failedCount}</div>
              </div>
            </div>

            {jobResult.warning && (
              <DataStatusBanner variant="warning" title="Persistence Notice" description={jobResult.warning} />
            )}

            {jobResult.resultLayerId && (
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded border border-surface-200 bg-surface-100/60 text-sm text-surface-700">
                <div className="flex items-center gap-2">
                  <CheckCircle className="h-4 w-4 text-state-success shrink-0" />
                  <span>
                    Persisted {jobResult.matchedCount} matched parcel(s) to tenant layer:{' '}
                    <span className="font-mono text-surface-900">{jobResult.resultLayerId}</span>
                  </span>
                </div>
                <Link
                  to="/app/map"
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
                  <h3 className="text-sm font-semibold text-surface-900">Per-Row Enrichment Details</h3>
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

                <div className="overflow-x-auto max-h-96 border border-surface-200 rounded bg-surface-50">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-surface-100 border-b border-surface-300">
                      <tr>
                        <th className="px-2.5 py-2 font-medium text-surface-600">Row</th>
                        <th className="px-2.5 py-2 font-medium text-surface-600">Status</th>
                        <th className="px-2.5 py-2 font-medium text-surface-600">Erf</th>
                        <th className="px-2.5 py-2 font-medium text-surface-600">Address / Suburb</th>
                        <th className="px-2.5 py-2 font-medium text-surface-600">Zoning</th>
                        <th className="px-2.5 py-2 font-medium text-surface-600">Extent (m²)</th>
                        <th className="px-2.5 py-2 font-medium text-surface-600">Provenance / Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredResults.map((item) => (
                        <tr key={item.row} className="border-b border-surface-100 hover:bg-surface-100/50">
                          <td className="px-2.5 py-2 font-mono text-surface-600">#{item.row}</td>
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
                          <td className="px-2.5 py-2 font-mono text-surface-800">{item.erfNumber ?? '—'}</td>
                          <td className="px-2.5 py-2 text-surface-800 max-w-56 truncate">
                            {item.address || item.suburb || '—'}
                          </td>
                          <td className="px-2.5 py-2 font-mono text-surface-800">{item.zoningCode ?? '—'}</td>
                          <td className="px-2.5 py-2 font-mono text-surface-700">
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
                              <span className="text-surface-600">{item.provenance}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
};
