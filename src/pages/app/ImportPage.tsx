/**
 * ============================================================
 * FILE: src/pages/app/ImportPage.tsx
 * PURPOSE:
 *   CSV import MVP page for parcel/property records. Reads a CSV
 *   file via the File API, parses it client-side (no new dependency),
 *   sends rows to the server-side /api/import/csv endpoint for
 *   validation + persistence, and shows job progress plus a
 *   row/error report. Valid parcels are written to Firestore
 *   /imported_geojson scoped to the caller's tenant.
 *
 * RESPONSIBILITIES:
 *   - File input (accept .csv) with client-side CSV parsing.
 *   - Validation summary before submit (row count, preview).
 *   - Submit rows to POST /api/import/csv; poll GET /api/import/:jobId/status.
 *   - Progress bar + row/error report (valid vs invalid rows).
 *   - Loading/empty/error states; success toast on completion.
 *
 * ARCHITECTURE ROLE:
 *   UI layer over the import routes. All auth/tenant/validation
 *   happens server-side; the client only parses and displays.
 *
 * KEY ELEMENTS:
 *   - ImportPage component (named export)
 *   - parseCsv client-side CSV parser (handles quoted fields)
 *   - Job state machine: idle -> submitting -> polling -> done/error
 *
 * DEPENDENCIES:
 *   - React (useState, useEffect, useCallback, useRef)
 *   - @/components/ui (Button, Input, Card, Badge, Skeleton, DataStatusBanner, useToast)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input: CSV file (client File API), rows -> POST /api/import/csv
 *   Output: job status polling -> resultLayerId + errorRows; toasts
 *
 * CHANGE NOTES:
 *   - 2026-11-06: New file. CSV import MVP UI.
 *   - Client-side CSV parser is deliberately minimal (comma-separated,
 *     double-quote aware). For production consider PapaParse.
 *   - Max 500 rows enforced server-side; client warns before submit.
 *
 * AI AGENT NOTES:
 *   - Never send caller-supplied tenantId/ownerId; server derives them
 *     from the verified identity.
 *   - Polling stops on completed/failed or after 60 seconds.
 *   - Error rows are displayed per-row with field + reason.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AlertCircle, CheckCircle, Loader2, BarChart3 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface CsvRow {
  [key: string]: string | number | boolean | null;
}

const MAX_CLIENT_ROWS = 500;
const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 30; // ~60 seconds

export const ImportPage = () => {
  useRouteMeta({ title: 'CSV Import — CapeWise GIS' });
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);

  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'submitting' | 'polling' | 'done' | 'error'>(
    'idle'
  );
  const [jobResult, setJobResult] = useState<{
    rowCount: number;
    processedRows: number;
    errorRows: Array<{ row: number; field: string | null; reason: string }>;
    resultLayerId: string | null;
  } | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const pollAttemptsRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Client-side CSV parser (comma-separated, double-quote aware).
  const parseCsv = useCallback((text: string): { headers: string[]; rows: CsvRow[] } | null => {
    const lines = text.split(/\r\n|\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return null;
    const headers = parseLine(lines[0]);
    const rows: CsvRow[] = [];
    for (let i = 1; i < lines.length; i++) {
      const values = parseLine(lines[i]);
      const row: CsvRow = {};
      headers.forEach((h, idx) => {
        row[h] = values[idx] ?? null;
      });
      rows.push(row);
    }
    return { headers, rows };
  }, []);

  const parseLine = (line: string): string[] => {
    const values: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          current += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          values.push(current);
          current = '';
        } else {
          current += ch;
        }
      }
    }
    values.push(current);
    return values;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    if (!f) return;
    if (!f.name.toLowerCase().endsWith('.csv')) {
      setParseError('Please upload a .csv file.');
      setFile(null);
      setRows([]);
      setHeaders([]);
      return;
    }
    setFile(f);
    setParseError(null);
    setSubmitError(null);
    setJobId(null);
    setStatus('idle');
    setJobResult(null);

    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target?.result as string;
      const parsed = parseCsv(text);
      if (!parsed) {
        setParseError('Empty or unreadable CSV.');
        return;
      }
      if (parsed.rows.length > MAX_CLIENT_ROWS) {
        setParseError(`Too many rows (${parsed.rows.length}). Max ${MAX_CLIENT_ROWS} per import.`);
        return;
      }
      setHeaders(parsed.headers);
      setRows(parsed.rows);
    };
    reader.onerror = () => setParseError('Failed to read file.');
    reader.readAsText(f);
  };

  const handleSubmit = async () => {
    if (!rows.length) return;
    setSubmitError(null);
    setStatus('submitting');
    pollAttemptsRef.current = 0;

    try {
      const res = await fetch('/api/import/csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      });
      const body = await res.json();
      if (!res.ok) {
        setSubmitError((body as any)?.error?.message || 'Import submit failed.');
        setStatus('error');
        return;
      }
      const jid = (body as any).jobId;
      setJobId(jid);
      setStatus('polling');
      setJobResult({
        rowCount: (body as any).rowCount ?? rows.length,
        processedRows: 0,
        errorRows: [],
        resultLayerId: null,
      });
      startPolling(jid);
    } catch (err: any) {
      setSubmitError(err.message || 'Import submit failed.');
      setStatus('error');
    }
  };

  const startPolling = (jid: string) => {
    pollAttemptsRef.current = 0;
    const poll = async () => {
      try {
        const res = await fetch(`/api/import/${jid}/status`);
        const body = await res.json();
        if (!res.ok) {
          setSubmitError((body as any)?.error?.message || 'Status poll failed.');
          setStatus('error');
          return;
        }
        setJobResult({
          rowCount: body.rowCount ?? 0,
          processedRows: body.processedRows ?? 0,
          errorRows: body.errorRows ?? [],
          resultLayerId: body.resultLayerId ?? null,
        });
        pollAttemptsRef.current += 1;
        if (body.status === 'completed' || body.status === 'failed') {
          setStatus('done');
          if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
          pollTimerRef.current = null;
          toast({
            title: `Import ${body.status}`,
            description: `${body.processedRows}/${body.rowCount} rows processed${body.errorRows?.length ? `, ${body.errorRows.length} errors` : ''}.`,
            variant: body.status === 'completed' ? 'default' : 'destructive',
          });
          return;
        }
        if (pollAttemptsRef.current >= MAX_POLL_ATTEMPTS) {
          setSubmitError('Import timed out. Check status later.');
          setStatus('error');
          return;
        }
        pollTimerRef.current = setTimeout(poll, POLL_INTERVAL_MS);
      } catch (err: any) {
        setSubmitError(err.message || 'Status poll failed.');
        setStatus('error');
      }
    };
    poll();
  };

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  const validCount = jobResult ? jobResult.rowCount - jobResult.errorRows.length : 0;

  return (
    <div className="flex-1 overflow-auto bg-surface-50 z-0 p-8 h-full">
      <div className="max-w-3xl mx-auto space-y-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900 flex items-center gap-2">
            <BarChart3 className="h-6 w-6 text-primary-500" /> CSV Import
          </h1>
          <p className="text-sm text-surface-600 mt-1">
            Import parcel/property records from CSV. Valid rows are written to your tenant&apos;s
            imported-geojson layer; invalid rows are reported per-row.
          </p>
        </div>

        <Card className="p-6 border border-surface-200 shadow-sm">
          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-surface-500 uppercase tracking-wider block mb-2">
                CSV File (.csv, max {MAX_CLIENT_ROWS} rows)
              </label>
              <input
                type="file"
                accept=".csv"
                className="block w-full text-sm text-surface-500 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-primary-50 file:text-primary-700 hover:file:bg-primary-100"
                onChange={handleFileChange}
              />
              {parseError && (
                <p className="mt-2 text-sm text-state-error">
                  <AlertCircle className="mr-1 inline h-4 w-4" /> {parseError}
                </p>
              )}
            </div>

            {file && (
              <div className="pt-4 border-t border-surface-200">
                <div className="flex justify-between items-center mb-2">
                  <span className="text-sm text-surface-600">{file.name}</span>
                  <Badge variant="outline">{rows.length} rows parsed</Badge>
                </div>
                <div className="overflow-x-auto max-h-48 border border-surface-200 rounded bg-surface-50 text-xs">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-surface-300">
                        {headers.map((h) => (
                          <th
                            key={h}
                            className="px-2 py-1 font-medium text-surface-500 uppercase tracking-wider"
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 10).map((row, i) => (
                        <tr key={i} className="border-b border-surface-100 hover:bg-surface-100/50">
                          {headers.map((h) => (
                            <td key={h} className="px-2 py-1 truncate max-w-32">
                              {String(row[h] ?? '').slice(0, 28)}
                            </td>
                          ))}
                        </tr>
                      ))}
                      {rows.length > 10 && (
                        <tr>
                          <td
                            colSpan={headers.length}
                            className="px-2 py-1 text-surface-400 italic"
                          >
                            ... and {rows.length - 10} more rows
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {rows.length === 0 && (
                  <p className="mt-2 text-sm text-surface-500">No data rows found.</p>
                )}
              </div>
            )}

            <div className="flex gap-3">
              <Button
                onClick={handleSubmit}
                disabled={
                  !file || rows.length === 0 || status === 'submitting' || status === 'polling'
                }
                className="bg-primary-500 hover:bg-primary-600"
              >
                {status === 'submitting' ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Importing...
                  </span>
                ) : status === 'polling' ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Processing...
                  </span>
                ) : (
                  <span>Import CSV</span>
                )}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setFile(null);
                  setRows([]);
                  setHeaders([]);
                  setParseError(null);
                  setSubmitError(null);
                  setStatus('idle');
                  setJobId(null);
                  setJobResult(null);
                }}
              >
                Clear
              </Button>
            </div>

            {submitError && (
              <DataStatusBanner variant="error" title="Import failed" description={submitError} />
            )}
          </div>
        </Card>

        {jobId && (
          <Card className="p-6 border border-surface-200 shadow-sm">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-lg font-semibold text-surface-900 flex items-center gap-2">
                <Loader2 className={cn('h-5 w-5', status === 'polling' && 'animate-spin')} />
                Import Job
              </h2>
              <Badge variant={status === 'done' ? 'default' : 'outline'}>
                {status === 'idle'
                  ? 'Idle'
                  : status === 'submitting'
                    ? 'Submitting'
                    : status === 'polling'
                      ? 'Polling'
                      : 'Done'}
              </Badge>
            </div>
            {jobResult && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                <div className="bg-surface-50 p-4 rounded border border-surface-200">
                  <div className="text-surface-500 text-xs uppercase font-semibold">Rows</div>
                  <div className="text-2xl font-semibold">{jobResult.rowCount}</div>
                </div>
                <div className="bg-surface-50 p-4 rounded border border-surface-200">
                  <div className="text-surface-500 text-xs uppercase font-semibold">Processed</div>
                  <div className="text-2xl font-semibold text-state-success">
                    {jobResult.processedRows}
                  </div>
                </div>
                <div className="bg-surface-50 p-4 rounded border border-surface-200">
                  <div className="text-surface-500 text-xs uppercase font-semibold">Errors</div>
                  <div className="text-2xl font-semibold text-state-error">
                    {jobResult.errorRows.length}
                  </div>
                </div>
              </div>
            )}
            {jobResult?.errorRows.length > 0 && (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs border border-surface-200 rounded bg-surface-50">
                  <thead>
                    <tr className="border-b border-surface-300 bg-surface-100">
                      <th className="px-2 py-1 font-medium text-surface-500 uppercase tracking-wider">
                        Row
                      </th>
                      <th className="px-2 py-1 font-medium text-surface-500 uppercase tracking-wider">
                        Field
                      </th>
                      <th className="px-2 py-1 font-medium text-surface-500 uppercase tracking-wider">
                        Reason
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobResult.errorRows.map((e) => (
                      <tr key={`${e.row}-${e.field}`} className="border-b border-surface-100">
                        <td className="px-2 py-1 text-surface-600">#{e.row}</td>
                        <td className="px-2 py-1 text-surface-600">{e.field ?? '—'}</td>
                        <td className="px-2 py-1 text-state-error">{e.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {jobResult?.resultLayerId && (
              <div className="mt-4 flex items-center gap-2 text-sm text-surface-600">
                <CheckCircle className="h-4 w-4 text-state-success" />
                <span>
                  Persisted as imported layer:{' '}
                  <span className="font-mono">{jobResult.resultLayerId}</span>
                </span>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
};
