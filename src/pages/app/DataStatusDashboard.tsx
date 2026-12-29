/**
 * ============================================================
 * FILE: src/pages/app/DataStatusDashboard.tsx
 * PURPOSE:
 *   Admin Source Health console querying live platform liveness (GET /api/health)
 *   and authenticated upstream source probes (GET /api/admin/source-health).
 *   Reports real HTTP status, latency, and error recovery states without
 *   fabricating passing validations or simulated tile recomputation events.
 *
 * RESPONSIBILITIES:
 *   - Run live HTTP validations against /api/health and /api/admin/source-health
 *   - Display per-source status (healthy/degraded/failed/unprobed) and latency
 *   - Mark pending integrations as unprobed rather than validated
 *   - Send authenticated Bearer token and verified tenantId to /api/recompute-tiles
 *     and reflect HTTP 501 Not Implemented honestly
 *
 * ARCHITECTURE ROLE:
 *   Admin-only diagnostic view within /app/data-status (RequireRole gated).
 *
 * KEY ELEMENTS:
 *   - DataStatusDashboard component (named export)
 *   - INITIAL_SOURCES catalog (starts unprobed until live validation runs)
 *   - handleRunValidations live probe routine
 *   - handleRecomputeTiles authenticated tile recomputation trigger
 *
 * DEPENDENCIES:
 *   - react, lucide-react icons
 *   - @/components/ui/useToast (useToast)
 *   - @/components/ui/InlineAlert (InlineAlert)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/contexts/useProfile (useProfile)
 *   - @/lib/firebase (auth)
 *
 * DATA FLOW:
 *   Input:
 *     GET /api/health, GET /api/admin/source-health, POST /api/recompute-tiles
 *   Output:
 *     Rendered source health dashboard with live status, latency, and error recovery
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Replaced static timestamp mutation with live /api/health and
 *     /api/admin/source-health probes; added Bearer token + verified tenantId to
 *     /api/recompute-tiles and honest HTTP 501 unavailable state.
 *   - 2026-09-04 UI/UX: validation log table gains caption/scope/tabular-nums.
 *
 * AI AGENT NOTES:
 *   - Never mutate lastValidation timestamps when a live probe fails.
 *   - Never send 'unknown' as tenantId or omit the Bearer token on admin requests.
 * ============================================================
 */
import React, { useState } from 'react';
import {
  Database,
  Clock,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { useToast } from '@/components/ui/useToast';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useAuth } from '@/contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { auth } from '@/lib/firebase';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export type SourceStatus = 'healthy' | 'degraded' | 'failed' | 'unprobed';

export interface SourceHealthItem {
  id: string;
  name: string;
  type: 'live' | 'metadata-only';
  status: SourceStatus;
  httpStatus: number | null;
  latencyMs: number | null;
  lastValidation: string | null;
  message: string;
}

interface PlatformHealthSnapshot {
  status: string;
  timestamp: string;
  mode?: string;
  hasAdmin?: boolean;
  latencyMs: number;
}

interface ValidationLogRow {
  id: string;
  timestamp: string;
  source: string;
  validationType: string;
  result: 'Verified' | 'Warning' | 'Failed' | 'Unprobed';
  message: string;
}

const INITIAL_SOURCES: readonly SourceHealthItem[] = [
  {
    id: 'cct_land_parcels',
    name: 'City of Cape Town Land Parcels',
    type: 'live',
    status: 'unprobed',
    httpStatus: null,
    latencyMs: null,
    lastValidation: null,
    message: 'Run Validations to probe live endpoint.',
  },
  {
    id: 'cct_zoning',
    name: 'City of Cape Town Zoning',
    type: 'live',
    status: 'unprobed',
    httpStatus: null,
    latencyMs: null,
    lastValidation: null,
    message: 'Run Validations to probe live endpoint.',
  },
  {
    id: 'cct_open_data_portal',
    name: 'City of Cape Town Open Data Portal (Vector Layers)',
    type: 'live',
    status: 'unprobed',
    httpStatus: null,
    latencyMs: null,
    lastValidation: null,
    message: 'Run Validations to probe live endpoint.',
  },
  {
    id: 'osm_geofabrik_sa',
    name: 'OSM Geofabrik South Africa',
    type: 'live',
    status: 'unprobed',
    httpStatus: null,
    latencyMs: null,
    lastValidation: null,
    message: 'Run Validations to probe live endpoint.',
  },
  {
    id: 'nasa_gibs',
    name: 'NASA GIBS Satellite Imagery',
    type: 'live',
    status: 'unprobed',
    httpStatus: null,
    latencyMs: null,
    lastValidation: null,
    message: 'Run Validations to probe live endpoint.',
  },
  {
    id: 'openaerialmap',
    name: 'OpenAerialMap Community Index',
    type: 'live',
    status: 'unprobed',
    httpStatus: null,
    latencyMs: null,
    lastValidation: null,
    message: 'Run Validations to probe live endpoint.',
  },
  {
    id: 'deeds_registration',
    name: 'Deeds Office Registration',
    type: 'metadata-only',
    status: 'unprobed',
    httpStatus: null,
    latencyMs: null,
    lastValidation: null,
    message: 'Integration pending — not probed.',
  },
  {
    id: 'property24_property_data',
    name: 'Property24 Property Data',
    type: 'metadata-only',
    status: 'unprobed',
    httpStatus: null,
    latencyMs: null,
    lastValidation: null,
    message: 'Integration pending — not probed.',
  },
  {
    id: 'property24_development_api',
    name: 'Property24 Development API',
    type: 'metadata-only',
    status: 'unprobed',
    httpStatus: null,
    latencyMs: null,
    lastValidation: null,
    message: 'Integration pending — not probed.',
  },
];

export const DataStatusDashboard: React.FC = () => {
  useRouteMeta({ title: 'Source Health Dashboard — CapeWise GIS' });
  const { toast } = useToast();
  const { user, claims } = useAuth();
  const { profile } = useProfile();

  const [sources, setSources] = useState<SourceHealthItem[]>(() =>
    INITIAL_SOURCES.map((s) => ({ ...s }))
  );
  const [platformHealth, setPlatformHealth] = useState<PlatformHealthSnapshot | null>(null);
  const [validationLogs, setValidationLogs] = useState<ValidationLogRow[]>([]);
  const [isValidating, setIsValidating] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isRecomputing, setIsRecomputing] = useState(false);
  const [tilePipelineNotice, setTilePipelineNotice] = useState<{
    variant: 'error' | 'warning';
    message: string;
  } | null>(null);

  const activeLiveSources = sources.filter(
    (s) => s.type === 'live' && s.status === 'healthy'
  ).length;
  const degradedSources = sources.filter((s) => s.status === 'degraded').length;
  const failedSources = sources.filter((s) => s.status === 'failed').length;
  const unprobedSources = sources.filter((s) => s.status === 'unprobed').length;

  const verifiedTenantId =
    typeof claims?.tenantId === 'string' && claims.tenantId.trim()
      ? claims.tenantId.trim()
      : typeof profile?.tenantId === 'string' && profile.tenantId.trim()
        ? profile.tenantId.trim()
        : null;

  const resolveIdToken = async (): Promise<string | null> => {
    if (user && typeof (user as { getIdToken?: () => Promise<string> }).getIdToken === 'function') {
      try {
        return await (user as { getIdToken: () => Promise<string> }).getIdToken();
      } catch {
        return null;
      }
    }
    try {
      return (await auth.currentUser?.getIdToken()) ?? null;
    } catch {
      return null;
    }
  };

  const handleRunValidations = async () => {
    setIsValidating(true);
    setValidationError(null);

    try {
      const idToken = await resolveIdToken();
      const authHeaders: Record<string, string> = {};
      if (idToken) {
        authHeaders.Authorization = `Bearer ${idToken}`;
      }

      const healthStart = Date.now();
      const [healthResp, sourcesResp] = await Promise.all([
        fetch('/api/health', { method: 'GET' }),
        fetch('/api/admin/source-health', { method: 'GET', headers: authHeaders }),
      ]);
      const healthLatencyMs = Math.max(0, Date.now() - healthStart);

      if (!healthResp.ok) {
        throw new Error(`Platform health check failed with HTTP ${healthResp.status}.`);
      }
      const healthData = (await healthResp.json()) as {
        status?: string;
        timestamp?: string;
        mode?: string;
        hasAdmin?: boolean;
      };
      setPlatformHealth({
        status: healthData.status ?? 'unknown',
        timestamp: healthData.timestamp ?? new Date().toISOString(),
        mode: healthData.mode,
        hasAdmin: healthData.hasAdmin,
        latencyMs: healthLatencyMs,
      });

      if (!sourcesResp.ok) {
        let detail = `HTTP ${sourcesResp.status}`;
        try {
          const errBody = (await sourcesResp.json()) as { error?: string; message?: string };
          if (errBody?.error || errBody?.message) {
            detail = `${detail}: ${errBody.error || errBody.message}`;
          }
        } catch {
          // Non-JSON error body
        }
        throw new Error(`Source probe endpoint failed (${detail}).`);
      }

      const probeData = (await sourcesResp.json()) as {
        checkedAt?: string;
        sources?: SourceHealthItem[];
      };

      if (!Array.isArray(probeData.sources)) {
        throw new Error('Source probe endpoint returned an unexpected payload.');
      }

      const nextSources: SourceHealthItem[] = probeData.sources.map((item) => ({
        id: item.id,
        name: item.name,
        type: item.type,
        status: item.type === 'metadata-only' ? 'unprobed' : item.status,
        httpStatus: item.httpStatus ?? null,
        latencyMs: item.latencyMs ?? null,
        lastValidation: item.type === 'metadata-only' ? null : (item.lastValidation ?? probeData.checkedAt ?? null),
        message: item.message || (item.type === 'metadata-only' ? 'Integration pending — not probed.' : ''),
      }));

      setSources(nextSources);

      const nextLogs: ValidationLogRow[] = [
        {
          id: `health-${Date.now()}`,
          timestamp: healthData.timestamp ?? new Date().toISOString(),
          source: 'platform_api_health',
          validationType: 'GET /api/health',
          result: healthData.status === 'ok' ? 'Verified' : 'Warning',
          message: `Status: ${healthData.status ?? 'unknown'} (${healthLatencyMs}ms, admin SDK: ${healthData.hasAdmin ? 'ready' : 'unavailable'})`,
        },
        ...nextSources
          .filter((s) => s.type === 'live')
          .map((s) => ({
            id: `${s.id}-${s.lastValidation ?? Date.now()}`,
            timestamp: s.lastValidation ?? probeData.checkedAt ?? new Date().toISOString(),
            source: s.id,
            validationType: 'Live HTTP Probe',
            result: (
              s.status === 'healthy'
                ? 'Verified'
                : s.status === 'degraded'
                  ? 'Warning'
                  : s.status === 'failed'
                    ? 'Failed'
                    : 'Unprobed'
            ) as ValidationLogRow['result'],
            message: s.message,
          })),
      ];
      setValidationLogs(nextLogs);

      const probedLiveCount = nextSources.filter((s) => s.type === 'live').length;
      const liveFailedCount = nextSources.filter((s) => s.status === 'failed').length;
      toast({
        title: liveFailedCount > 0 ? 'Validations Completed with Failures' : 'Validations Complete',
        description: `Probed ${probedLiveCount} live data sources (${liveFailedCount} failed).`,
        variant: liveFailedCount > 0 ? 'destructive' : 'default',
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to execute live source health probes.';
      setValidationError(message);
      toast({
        title: 'Validation Probe Failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsValidating(false);
    }
  };

  const handleRecomputeTiles = async () => {
    setTilePipelineNotice(null);

    const idToken = await resolveIdToken();
    if (!idToken) {
      const msg = 'Missing authenticated session token. Sign in again before requesting tile recomputation.';
      setTilePipelineNotice({ variant: 'error', message: msg });
      toast({
        title: 'Authentication Required',
        description: msg,
        variant: 'destructive',
      });
      return;
    }

    if (!verifiedTenantId) {
      const msg = 'Verified tenant ID is unavailable on your session claims or profile.';
      setTilePipelineNotice({ variant: 'error', message: msg });
      toast({
        title: 'Tenant Verification Required',
        description: msg,
        variant: 'destructive',
      });
      return;
    }

    setIsRecomputing(true);
    try {
      const resp = await fetch('/api/recompute-tiles', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          tenantId: verifiedTenantId,
          dataCollection: 'wcgp_cadastre',
        }),
      });

      let data: { message?: string; error?: string } = {};
      try {
        data = (await resp.json()) as { message?: string; error?: string };
      } catch {
        // Non-JSON response
      }

      if (resp.status === 501) {
        const msg =
          data.message ||
          'Vector tile recomputation pipeline is not yet implemented on this server.';
        setTilePipelineNotice({ variant: 'warning', message: msg });
        toast({
          title: 'Tile Pipeline Unavailable',
          description: msg,
          variant: 'destructive',
        });
        return;
      }

      if (!resp.ok) {
        const msg = data.message || data.error || `Tile recomputation failed (HTTP ${resp.status}).`;
        setTilePipelineNotice({ variant: 'error', message: msg });
        toast({
          title: 'Recomputation Failed',
          description: msg,
          variant: 'destructive',
        });
        return;
      }

      toast({
        title: 'Recomputation Triggered',
        description: data.message || 'Tile recomputation request accepted.',
        variant: 'default',
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Failed to contact the tile recomputation endpoint.';
      setTilePipelineNotice({ variant: 'error', message: msg });
      toast({
        title: 'Recomputation Error',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsRecomputing(false);
    }
  };

  return (
    <>
      <div className="flex-1 overflow-y-auto bg-surface-50 p-6">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-surface-900 tracking-tight">Source Health Dashboard</h1>
              <p className="text-surface-500 mt-1">
                Live platform liveness and authenticated upstream spatial data source probes.
              </p>
              {platformHealth && (
                <p className="mt-2 text-xs text-surface-600 font-mono">
                  API Health: <strong className="text-state-success">{platformHealth.status.toUpperCase()}</strong> ({platformHealth.latencyMs}ms) · Admin SDK: {platformHealth.hasAdmin ? 'Ready' : 'Unavailable'} · Checked {new Date(platformHealth.timestamp).toLocaleString()}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleRunValidations()}
              disabled={isValidating}
              className="flex items-center gap-2 min-h-[44px] bg-surface-50 border border-surface-200 text-surface-700 px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${isValidating ? 'animate-spin' : ''}`} aria-hidden="true" />
              {isValidating ? 'Running Validations...' : 'Run Validations'}
            </button>
          </div>

          {validationError && (
            <InlineAlert variant="error" title="Live source health probe failed">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs leading-relaxed">
                  {validationError} Existing validation timestamps were not modified.
                </p>
                <button
                  type="button"
                  onClick={() => void handleRunValidations()}
                  disabled={isValidating}
                  className="inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0 rounded-md border border-state-error-border bg-surface-50 px-3 py-1.5 text-xs font-semibold text-state-error hover:bg-state-error-bg cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isValidating ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Retry
                </button>
              </div>
            </InlineAlert>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-surface-50 p-4 rounded-xl border border-surface-200 flex flex-col gap-1 shadow-sm">
              <span className="text-surface-500 text-sm font-medium">Active Live Sources</span>
              <div className="text-3xl font-bold text-state-success flex items-center gap-2">
                {activeLiveSources} <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              </div>
            </div>
            <div className="bg-surface-50 p-4 rounded-xl border border-state-warning-border flex flex-col gap-1 shadow-sm bg-state-warning-bg">
              <span className="text-state-warning text-sm font-medium">Degraded Sources</span>
              <div className="text-3xl font-bold text-state-warning flex items-center gap-2">
                {degradedSources} <AlertTriangle className="h-6 w-6" aria-hidden="true" />
              </div>
            </div>
            <div className="bg-surface-50 p-4 rounded-xl border border-state-error-border flex flex-col gap-1 shadow-sm bg-state-error-bg">
              <span className="text-state-error text-sm font-medium">Failed Sources</span>
              <div className="text-3xl font-bold text-state-error flex items-center gap-2">
                {failedSources} <AlertCircle className="h-6 w-6" aria-hidden="true" />
              </div>
            </div>
            <div className="bg-surface-50 p-4 rounded-xl border border-surface-200 flex flex-col gap-1 shadow-sm">
              <span className="text-surface-500 text-sm font-medium">Unprobed / Pending</span>
              <div className="text-3xl font-bold text-surface-400 flex items-center gap-2">
                {unprobedSources} <Clock className="h-6 w-6" aria-hidden="true" />
              </div>
            </div>
          </div>

          <div className="bg-surface-50 border border-surface-200 rounded-xl overflow-hidden shadow-sm">
            <div className="px-5 py-4 border-b border-surface-200 bg-surface-50">
              <h2 className="font-semibold text-surface-900">Configured Sources & Integrations</h2>
            </div>
            <div className="divide-y divide-surface-200">
              {sources.map((source) => (
                <div key={source.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Database className="h-5 w-5 text-surface-400 mt-0.5" aria-hidden="true" />
                    <div>
                      <h3 className="font-semibold text-surface-900">{source.name}</h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs mt-1">
                        <span className="bg-surface-100 text-surface-600 px-1.5 py-0.5 rounded capitalize">
                          {source.type}
                        </span>
                        <span className="text-surface-500">ID: {source.id}</span>
                        {source.latencyMs !== null && (
                          <span className="font-mono text-surface-600">{source.latencyMs}ms</span>
                        )}
                      </div>
                      {source.message && (
                        <p className="text-xs text-surface-500 mt-1">{source.message}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-8 text-sm">
                    <div className="hidden md:block text-right">
                      <span className="block text-surface-500 text-xs">Last Validated</span>
                      <span className="font-medium text-surface-900">
                        {source.lastValidation ? new Date(source.lastValidation).toLocaleString() : 'Not probed'}
                      </span>
                    </div>
                    <div className="min-w-[120px]">
                      {source.status === 'healthy' && (
                        <span className="inline-flex items-center gap-1.5 text-state-success bg-state-success-bg px-2 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Healthy
                        </span>
                      )}
                      {source.status === 'degraded' && (
                        <span className="inline-flex items-center gap-1.5 text-state-warning bg-state-warning-bg px-2 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" /> Degraded
                        </span>
                      )}
                      {source.status === 'failed' && (
                        <span className="inline-flex items-center gap-1.5 text-state-error bg-state-error-bg px-2 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" /> Failed
                        </span>
                      )}
                      {source.status === 'unprobed' && (
                        <span className="inline-flex items-center gap-1.5 text-surface-600 bg-surface-100 px-2 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Unprobed
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-surface-50 border border-surface-200 rounded-xl overflow-hidden shadow-sm">
            <div className="px-5 py-4 border-b border-surface-200 bg-surface-50 flex items-center justify-between">
              <h2 className="font-semibold text-surface-900">Background Processing</h2>
              <span className="text-[10px] bg-state-warning-bg text-state-warning border border-state-warning-border px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">
                Unavailable
              </span>
            </div>
            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-surface-900">Vector Tile Pipeline</h3>
                <p className="text-xs text-surface-500 leading-relaxed">
                  Trigger an authenticated vector tile recomputation check for your verified tenant workspace. A production tile recomputation worker is not yet deployed, so the server responds with HTTP 501 Not Implemented.
                </p>
                {tilePipelineNotice && (
                  <InlineAlert
                    variant={tilePipelineNotice.variant}
                    title={
                      tilePipelineNotice.variant === 'warning'
                        ? 'Tile recomputation pipeline not implemented'
                        : 'Tile recomputation request failed'
                    }
                  >
                    <p className="text-xs leading-relaxed">{tilePipelineNotice.message}</p>
                  </InlineAlert>
                )}
                <button
                  type="button"
                  onClick={() => void handleRecomputeTiles()}
                  disabled={isRecomputing}
                  className="flex items-center gap-2 bg-primary-600 text-white px-4 py-2 rounded-lg text-xs font-bold hover:bg-primary-700 transition-colors shadow-sm shadow-primary-200 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isRecomputing ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {isRecomputing ? 'Contacting Pipeline...' : 'Recompute wcgp_cadastre tiles'}
                </button>
              </div>
              <div className="space-y-3 border-l border-surface-100 md:pl-6">
                <h3 className="text-sm font-bold text-surface-900">GeoJSON Import Queue</h3>
                <p className="text-xs text-surface-500 leading-relaxed">
                  Imported GeoJSON layers are validated on upload in Data Import (CRS EPSG:4326 check and attribute indexing).
                </p>
                <p className="text-xs text-surface-500">
                  Verified tenant context: <span className="font-mono font-semibold text-surface-700">{verifiedTenantId ?? 'Not resolved'}</span>
                </p>
              </div>
            </div>
          </div>

          <div className="bg-surface-50 border border-surface-200 rounded-xl overflow-hidden shadow-sm">
            <div className="px-5 py-4 border-b border-surface-200 bg-surface-50">
              <h2 className="font-semibold text-surface-900">Recent Validation Logs</h2>
            </div>
            <div className="p-0 overflow-x-auto">
              <table className="w-full text-sm text-left tabular-nums">
                <caption className="sr-only">Data source validation log with timestamp, source, validation type, result and message.</caption>
                <thead className="bg-surface-50 text-surface-500 text-xs uppercase font-semibold">
                  <tr>
                    <th scope="col" className="px-5 py-3">Timestamp</th>
                    <th scope="col" className="px-5 py-3">Source</th>
                    <th scope="col" className="px-5 py-3">Validation Type</th>
                    <th scope="col" className="px-5 py-3">Result</th>
                    <th scope="col" className="px-5 py-3">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100">
                  {validationLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-6 text-center text-surface-500 text-xs">
                        No live validations have been executed in this session yet. Click Run Validations to probe endpoints.
                      </td>
                    </tr>
                  ) : (
                    validationLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-surface-50">
                        <td className="px-5 py-3 whitespace-nowrap text-surface-500">
                          {new Date(log.timestamp).toLocaleString()}
                        </td>
                        <td className="px-5 py-3 font-medium text-surface-900">{log.source}</td>
                        <td className="px-5 py-3 text-surface-600">{log.validationType}</td>
                        <td className="px-5 py-3">
                          <span
                            className={`font-medium ${
                              log.result === 'Verified'
                                ? 'text-state-success'
                                : log.result === 'Warning'
                                  ? 'text-state-warning'
                                  : log.result === 'Failed'
                                    ? 'text-state-error'
                                    : 'text-surface-500'
                            }`}
                          >
                            {log.result}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-surface-600 truncate max-w-sm" title={log.message}>
                          {log.message}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
