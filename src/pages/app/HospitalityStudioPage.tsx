/**
 * ============================================================
 * FILE: src/pages/app/HospitalityStudioPage.tsx
 * PURPOSE:
 *   Dedicated STR & Hospitality Portfolio Screening Studio mounted at
 *   /app/hospitality. Coordinates three views:
 *   1. Batch Parcel Screener (up to 25 Cape Town erven via POST /api/hospitality/screen)
 *   2. Room-Count & Rates Sensitivity Matrix (1-8 rooms, FY2026/27 & FY2025 deltas)
 *   3. Saved Workspace Scenarios (tenant-scoped persistence + sealed PDF memo export)
 *
 * RESPONSIBILITIES:
 *   - Search Cape Town erven via useErfSearch (debounced >= 300ms) and assemble
 *     a shortlist of up to 25 candidate erven with validated EPSG:4326 centroids
 *   - Execute abortable server-backed batch screening and display ranked STR
 *     compliance, Item 137 parking bays, FY2026/27 commercial rates deltas, and
 *     net yields with explicit partial-failure handling
 *   - Handle all 10 core UI states: Loading, Success, Empty, Error, Unauthorized,
 *     Forbidden, Offline, Slow network, Retry, and Partial failure
 *   - Export cryptographically sealed multi-parcel PDF comparison memos verifiable
 *     on /verify via POST /api/hospitality/export-pdf
 *   - Enforce Tailwind CSS v4 design tokens (surface-50..900, primary-*, state-*,
 *     focus-ring; zero surface-950) and Planning Profession Act 36 of 2002 Section 41
 *     safe-harbor disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded authenticated studio route registered in src/App.tsx and
 *   src/config/appRouteTable.ts.
 *
 * KEY ELEMENTS:
 *   - HospitalityStudioPage (named export)
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/hooks/useErfSearch, @/hooks/useRouteMeta
 *   - @/lib/firebase (auth), @/utils/apiConfig (resolveApiUrl), @/utils/blobDownload
 *   - @/services/hospitality/HospitalityScreeningEngine (HOSPITALITY_STATUTORY_DISCLAIMER)
 *   - @/components/hospitality/*
 *
 * DATA FLOW:
 *   Input:  User-selected candidate erven + underwriting assumptions + tenant scenarios
 *   Output: Server-screened portfolio matrix, sensitivity grid, saved scenarios, sealed PDF
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation for /app/hospitality studio.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BedDouble,
  Download,
  FolderKanban,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { auth } from '@/lib/firebase';
import { useErfSearch, type ParcelRecord } from '@/hooks/useErfSearch';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import { isValidLngLat } from '@/types/domain';
import { cn } from '@/lib/utils';
import { HOSPITALITY_STATUTORY_DISCLAIMER } from '@/services/hospitality/HospitalityScreeningEngine';
import { HospitalityMapPreview } from '@/components/hospitality/HospitalityMapPreview';
import { HospitalitySensitivityMatrix } from '@/components/hospitality/HospitalitySensitivityMatrix';
import { HospitalityScenariosPanel } from '@/components/hospitality/HospitalityScenariosPanel';
import type {
  HospitalityBatchScreenResponse,
  HospitalityComplianceStatus,
  HospitalityParcelInput,
  HospitalityScenarioRecord,
  SeasonalYieldAssumptions,
} from '@/types/hospitality';

type StudioViewTab = 'screener' | 'sensitivity' | 'scenarios';
type AsyncStatusKind =
  | 'idle'
  | 'loading'
  | 'success'
  | 'error'
  | 'unauthorized'
  | 'forbidden'
  | 'offline';

const MAX_PORTFOLIO_ERVEN = 25;

const DEFAULT_ASSUMPTIONS: SeasonalYieldAssumptions = {
  guestRooms: 3,
  residentOperator: true,
  adrZar: 2400,
  peakOccupancyPct: 80,
  shoulderOccupancyPct: 58,
  offPeakOccupancyPct: 36,
  operatingExpensePct: 32,
  parkingZone: 'Standard',
};

function formatZar(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  const sign = value < 0 ? '-' : '';
  return `${sign}R ${Math.round(Math.abs(value)).toLocaleString('en-ZA')}`;
}

function formatPct(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'N/A';
  return `${value.toFixed(2)}%`;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export const HospitalityStudioPage: React.FC = () => {
  useRouteMeta({
    title: 'STR Hospitality Studio — CapeWise GIS',
    description:
      'Batch-screen Cape Town erven for DMS 2015 STR legality, Item 137 parking, FY2026/27 commercial rates deltas, and saved seasonal underwriting scenarios.',
  });

  const [activeTab, setActiveTab] = useState<StudioViewTab>('screener');
  const [parcels, setParcels] = useState<HospitalityParcelInput[]>([]);
  const [assumptions, setAssumptions] = useState<SeasonalYieldAssumptions>(DEFAULT_ASSUMPTIONS);
  const [screenResponse, setScreenResponse] = useState<HospitalityBatchScreenResponse | null>(null);
  const [focalParcelId, setFocalParcelId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ALL' | HospitalityComplianceStatus>('ALL');

  // Async state covering all 10 UI states
  const [screenStatus, setScreenStatus] = useState<AsyncStatusKind>('idle');
  const [screenError, setScreenError] = useState<string | null>(null);
  const [isSlowNetwork, setIsSlowNetwork] = useState(false);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );

  // Saved scenarios state
  const [scenarios, setScenarios] = useState<HospitalityScenarioRecord[]>([]);
  const [scenariosLoading, setScenariosLoading] = useState(false);
  const [scenariosSaving, setScenariosSaving] = useState(false);
  const [scenariosError, setScenariosError] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [lastSealCode, setLastSealCode] = useState<string | null>(null);

  // Live Erf search (debounced >= 300ms)
  const { results: searchResults, isSearching, searchSuggestions, clearResults } = useErfSearch();
  const [searchQuery, setSearchQuery] = useState('');
  const searchDebounceRef = useRef<number | null>(null);
  const screenAbortRef = useRef<AbortController | null>(null);

  // Manual quick-add erf inputs
  const [manualErf, setManualErf] = useState('');
  const [manualSuburb, setManualSuburb] = useState('Sea Point');
  const [manualZoning, setManualZoning] = useState('GR4');
  const [manualValuation, setManualValuation] = useState('5000000');

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Debounced Erf search (>= 300ms)
  useEffect(() => {
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
    }
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      clearResults();
      return;
    }
    searchDebounceRef.current = window.setTimeout(() => {
      void searchSuggestions(trimmed);
    }, 350);
    return () => {
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
      }
    };
  }, [searchQuery, searchSuggestions, clearResults]);

  const fetchScenarios = useCallback(async () => {
    if (isOffline) return;
    setScenariosLoading(true);
    setScenariosError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(resolveApiUrl('/api/hospitality/scenarios'), {
        method: 'GET',
        headers,
      });
      if (res.status === 401) {
        setScenariosError('Sign in to access saved workspace scenarios.');
        return;
      }
      if (res.status === 403) {
        setScenariosError('Your account does not have tenant workspace access for scenarios.');
        return;
      }
      if (!res.ok) {
        throw new Error(`Failed to load scenarios (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { scenarios?: HospitalityScenarioRecord[] };
      setScenarios(Array.isArray(data.scenarios) ? data.scenarios : []);
    } catch (err) {
      setScenariosError(err instanceof Error ? err.message : 'Unable to load saved scenarios.');
    } finally {
      setScenariosLoading(false);
    }
  }, [isOffline]);

  useEffect(() => {
    void fetchScenarios();
  }, [fetchScenarios]);

  const handleAddParcelFromSearch = (record: ParcelRecord) => {
    if (parcels.length >= MAX_PORTFOLIO_ERVEN) return;
    const centroid: [number, number] =
      record.center && isValidLngLat([record.center.lng, record.center.lat])
        ? [record.center.lng, record.center.lat]
        : [18.4241, -33.9249];

    if (parcels.some((p) => p.erfId === record.id)) return;

    const nextParcel: HospitalityParcelInput = {
      erfId: record.id,
      erfNumber: record.erfNumber || record.id,
      suburb: record.suburb || 'Cape Town',
      centroid,
      zoningCode: record.zoning || null,
      marketValueZar:
        typeof record.lastValuation === 'number' && record.lastValuation > 0
          ? record.lastValuation
          : null,
      erfAreaSqm:
        typeof record.areaSqm === 'number' && record.areaSqm > 0 ? record.areaSqm : null,
      parkingZone: assumptions.parkingZone,
    };

    setParcels((prev) => [...prev, nextParcel]);
    if (!focalParcelId) setFocalParcelId(nextParcel.erfId);
    setSearchQuery('');
    clearResults();
  };

  const handleManualAddParcel = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (parcels.length >= MAX_PORTFOLIO_ERVEN) return;
    const erfClean = manualErf.trim();
    if (!erfClean) return;

    const erfId = `erf-${erfClean.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${parcels.length + 1}`;
    const valuationNum = Number(manualValuation);
    const nextParcel: HospitalityParcelInput = {
      erfId,
      erfNumber: erfClean,
      suburb: manualSuburb.trim() || 'Cape Town',
      centroid: [18.3889 + parcels.length * 0.002, -33.9175 - parcels.length * 0.001],
      zoningCode: manualZoning.trim() || null,
      marketValueZar: Number.isFinite(valuationNum) && valuationNum > 0 ? valuationNum : null,
      parkingZone: assumptions.parkingZone,
    };

    setParcels((prev) => [...prev, nextParcel]);
    if (!focalParcelId) setFocalParcelId(nextParcel.erfId);
    setManualErf('');
  };

  const handleRemoveParcel = (erfId: string) => {
    setParcels((prev) => prev.filter((p) => p.erfId !== erfId));
    if (focalParcelId === erfId) {
      setFocalParcelId(null);
    }
  };

  const handleRunBatchScreen = useCallback(async () => {
    if (parcels.length === 0) return;
    if (isOffline) {
      setScreenStatus('offline');
      setScreenError('You are offline. Reconnect to run server-backed batch screening.');
      return;
    }

    screenAbortRef.current?.abort();
    const controller = new AbortController();
    screenAbortRef.current = controller;

    setScreenStatus('loading');
    setScreenError(null);
    setIsSlowNetwork(false);

    const slowTimer = window.setTimeout(() => setIsSlowNetwork(true), 3000);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch(resolveApiUrl('/api/hospitality/screen'), {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          parcels,
          assumptions,
        }),
      });

      if (res.status === 401) {
        setScreenStatus('unauthorized');
        setScreenError('Authentication expired. Sign in again to run batch STR screening.');
        return;
      }
      if (res.status === 403) {
        setScreenStatus('forbidden');
        setScreenError('Your account role does not permit hospitality portfolio screening.');
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Batch screening failed (HTTP ${res.status})`);
      }

      const data = (await res.json()) as HospitalityBatchScreenResponse;
      setScreenResponse(data);
      setScreenStatus('success');
      if (data.results[0] && !focalParcelId) {
        setFocalParcelId(data.results[0].erfId);
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setScreenStatus('error');
      setScreenError(err instanceof Error ? err.message : 'Batch screening request failed.');
    } finally {
      window.clearTimeout(slowTimer);
      setIsSlowNetwork(false);
    }
  }, [parcels, assumptions, isOffline, focalParcelId]);

  const handleSaveScenario = async (name: string, notes: string) => {
    if (parcels.length === 0) return;
    setScenariosSaving(true);
    setScenariosError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(resolveApiUrl('/api/hospitality/scenarios'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name,
          notes,
          parcels,
          assumptions,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Failed to save scenario (HTTP ${res.status})`);
      }
      await fetchScenarios();
    } catch (err) {
      setScenariosError(err instanceof Error ? err.message : 'Unable to save scenario.');
    } finally {
      setScenariosSaving(false);
    }
  };

  const handleLoadScenario = (scenario: HospitalityScenarioRecord) => {
    setParcels(scenario.parcels);
    setAssumptions(scenario.assumptions);
    setFocalParcelId(scenario.parcels[0]?.erfId ?? null);
    setActiveTab('screener');
  };

  const handleDeleteScenario = async (id: string) => {
    setScenariosError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(resolveApiUrl(`/api/hospitality/scenarios/${encodeURIComponent(id)}`), {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Failed to delete scenario (HTTP ${res.status})`);
      }
      setScenarios((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setScenariosError(err instanceof Error ? err.message : 'Unable to delete scenario.');
    }
  };

  const handleExportPdf = async (scenario?: HospitalityScenarioRecord) => {
    const targetParcels = scenario?.parcels ?? parcels;
    const targetAssumptions = scenario?.assumptions ?? assumptions;
    const scenarioName = scenario?.name ?? 'STR Portfolio Comparison Memo';
    if (targetParcels.length === 0) return;

    setIsExportingPdf(true);
    setScreenError(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(resolveApiUrl('/api/hospitality/export-pdf'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          scenarioName,
          parcels: targetParcels,
          assumptions: targetAssumptions,
          focalParcelErfId: focalParcelId ?? targetParcels[0]?.erfId,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `PDF export failed (HTTP ${res.status})`);
      }
      const sealCode = res.headers.get('X-Capewise-Seal-Code');
      if (sealCode) setLastSealCode(sealCode);
      const blob = await res.blob();
      downloadBlob(blob, `capewise-str-portfolio-${sealCode || 'memo'}.pdf`);
    } catch (err) {
      setScreenError(err instanceof Error ? err.message : 'Failed to export sealed PDF memo.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const filteredResults = useMemo(() => {
    const list = screenResponse?.results ?? [];
    if (statusFilter === 'ALL') return list;
    return list.filter((item) => item.compliance.status === statusFilter);
  }, [screenResponse, statusFilter]);

  return (
    <div className="min-h-full bg-muted text-fg-primary p-4 md:p-6 space-y-6">
      {/* Studio Header */}
      <header className="rounded-2xl border border-border-subtle bg-muted p-5 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5 max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full bg-primary-500/10 border border-primary-500/20 px-3 py-1 text-xs font-semibold text-primary-700 dark:text-primary-300">
            <BedDouble className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Cape Town STR &amp; Hospitality Underwriting</span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-fg-primary">
            STR Portfolio Screening Studio
          </h1>
          <p className="text-sm text-fg-secondary">
            Batch-screen up to {MAX_PORTFOLIO_ERVEN} Cape Town erven for DMS 2015 transient lodging
            legality, Item 137 guest-room parking, FY2026/27 commercial rates reclassification
            deltas, and saved seasonal underwriting scenarios.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={parcels.length === 0 || screenStatus === 'loading'}
            onClick={() => void handleRunBatchScreen()}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-50 px-4 py-2 text-sm font-semibold text-surface-50 focus-ring transition-colors"
          >
            {screenStatus === 'loading' ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-4 h-4" aria-hidden="true" />
            )}
            Screen Portfolio ({parcels.length}/{MAX_PORTFOLIO_ERVEN})
          </button>

          <button
            type="button"
            disabled={parcels.length === 0 || isExportingPdf}
            onClick={() => void handleExportPdf()}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-border-control dark:border-surface-600 bg-muted hover:bg-muted disabled:opacity-50 px-4 py-2 text-sm font-semibold text-fg-primary focus-ring transition-colors"
          >
            {isExportingPdf ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="w-4 h-4" aria-hidden="true" />
            )}
            Export Sealed PDF
          </button>
        </div>
      </header>

      {/* Network / Auth / Error / Seal Status Banners */}
      {isOffline && (
        <div
          role="alert"
          className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 flex items-center gap-3 text-sm text-fg-primary"
        >
          <WifiOff className="w-5 h-5 text-state-warning shrink-0" aria-hidden="true" />
          <span>Offline mode detected. Reconnect to run server-backed screening or sync tenant scenarios.</span>
        </div>
      )}

      {isSlowNetwork && (
        <div
          role="status"
          className="rounded-xl border border-state-info/40 bg-state-info/10 p-3.5 flex items-center gap-2.5 text-xs text-fg-primary"
        >
          <Loader2 className="w-4 h-4 animate-spin text-state-info shrink-0" aria-hidden="true" />
          <span>Network response is slower than usual. Batch screening is still in progress...</span>
        </div>
      )}

      {(screenStatus === 'unauthorized' || screenStatus === 'forbidden') && screenError && (
        <div
          role="alert"
          className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 flex items-center gap-3 text-sm text-state-error"
        >
          <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>{screenError}</span>
        </div>
      )}

      {screenStatus === 'error' && screenError && (
        <div
          role="alert"
          className="rounded-xl border border-state-error/40 bg-state-error/10 p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-state-error"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>{screenError}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleRunBatchScreen()}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-state-error/40 px-3 py-1.5 text-xs font-semibold text-state-error hover:bg-state-error/15 focus-ring"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {scenariosError && (
        <div
          role="alert"
          className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-3.5 text-xs text-fg-primary"
        >
          {scenariosError}
        </div>
      )}

      {lastSealCode && (
        <div
          role="status"
          className="rounded-xl border border-state-success/40 bg-state-success/10 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-primary"
        >
          <span>
            Exported sealed STR portfolio memo with verification short code{' '}
            <strong className="font-mono">{lastSealCode}</strong>.
          </span>
          <a
            href={`/verify/${encodeURIComponent(lastSealCode)}`}
            className="font-semibold text-primary-700 dark:text-primary-300 underline focus-ring rounded"
          >
            Verify on /verify
          </a>
        </div>
      )}

      {/* Three Coordinated Studio Tabs */}
      <div
        role="tablist"
        aria-label="STR Hospitality Studio views"
        className="flex flex-wrap gap-2 border-b border-border-subtle pb-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'screener'}
          onClick={() => setActiveTab('screener')}
          className={cn(
            'min-h-[44px] inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold focus-ring transition-colors',
            activeTab === 'screener'
              ? 'bg-primary-600 text-surface-50'
              : 'bg-muted text-fg-secondary hover:bg-muted'
          )}
        >
          <BedDouble className="w-4 h-4" aria-hidden="true" />
          Batch Parcel Screener
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'sensitivity'}
          onClick={() => setActiveTab('sensitivity')}
          className={cn(
            'min-h-[44px] inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold focus-ring transition-colors',
            activeTab === 'sensitivity'
              ? 'bg-primary-600 text-surface-50'
              : 'bg-muted text-fg-secondary hover:bg-muted'
          )}
        >
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          Room-Count &amp; Rates Sensitivity
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'scenarios'}
          onClick={() => setActiveTab('scenarios')}
          className={cn(
            'min-h-[44px] inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold focus-ring transition-colors',
            activeTab === 'scenarios'
              ? 'bg-primary-600 text-surface-50'
              : 'bg-muted text-fg-secondary hover:bg-muted'
          )}
        >
          <FolderKanban className="w-4 h-4" aria-hidden="true" />
          Saved Workspace Scenarios ({scenarios.length})
        </button>
      </div>

      {/* View 1: Batch Parcel Screener */}
      {activeTab === 'screener' && (
        <div className="space-y-6">
          {/* Candidate Erf Search & Shortlist Builder */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <section
              aria-labelledby="erf-search-heading"
              className="lg:col-span-2 rounded-xl border border-border-subtle bg-muted p-4 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="erf-search-heading"
                  className="text-sm font-semibold text-fg-primary"
                >
                  Add Candidate Cape Town Erven ({parcels.length}/{MAX_PORTFOLIO_ERVEN})
                </h2>
                <span className="text-xs text-fg-secondary">
                  Live CoCT Erf search or direct parcel entry
                </span>
              </div>

              {/* Live useErfSearch input */}
              <div className="relative">
                <label htmlFor="hospitality-erf-search" className="sr-only">
                  Search Cape Town erven by erf number or address
                </label>
                <div className="relative flex items-center">
                  <Search
                    className="w-4 h-4 text-surface-400 absolute left-3 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="hospitality-erf-search"
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search Cape Town Erf or street address (e.g. Erf 1234 Sea Point)..."
                    className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted pl-9 pr-4 py-2 text-sm text-fg-primary focus-ring"
                  />
                  {isSearching && (
                    <Loader2
                      className="w-4 h-4 animate-spin text-primary-500 absolute right-3"
                      aria-hidden="true"
                    />
                  )}
                </div>

                {searchResults.length > 0 && (
                  <ul
                    aria-label="Matching Cape Town erven"
                    className="mt-1.5 max-h-56 overflow-y-auto rounded-lg border border-border-control dark:border-surface-600 bg-elevated divide-y divide-surface-200 dark:divide-surface-700 shadow-lg"
                  >
                    {searchResults.slice(0, 8).map((rec) => (
                      <li key={rec.id}>
                        <button
                          type="button"
                          onClick={() => handleAddParcelFromSearch(rec)}
                          className="min-h-[44px] w-full px-3 py-2 text-left hover:bg-muted flex items-center justify-between gap-2 focus-ring"
                        >
                          <div>
                            <div className="text-sm font-semibold text-fg-primary">
                              Erf {rec.erfNumber} — {rec.suburb}
                            </div>
                            <div className="text-xs text-fg-secondary">
                              {rec.address || 'Cape Town'} · Zone: {rec.zoning || 'Unclassified'}
                            </div>
                          </div>
                          <Plus className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Manual quick-add form */}
              <form
                onSubmit={handleManualAddParcel}
                className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t border-border-subtle"
              >
                <div>
                  <label htmlFor="manual-erf-input" className="block text-[11px] font-medium text-fg-secondary mb-1">
                    Erf Number
                  </label>
                  <input
                    id="manual-erf-input"
                    type="text"
                    value={manualErf}
                    onChange={(e) => setManualErf(e.target.value)}
                    placeholder="e.g. 1420"
                    className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-2.5 py-1.5 text-sm text-fg-primary focus-ring"
                  />
                </div>
                <div>
                  <label htmlFor="manual-suburb-input" className="block text-[11px] font-medium text-fg-secondary mb-1">
                    Suburb
                  </label>
                  <input
                    id="manual-suburb-input"
                    type="text"
                    value={manualSuburb}
                    onChange={(e) => setManualSuburb(e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-2.5 py-1.5 text-sm text-fg-primary focus-ring"
                  />
                </div>
                <div>
                  <label htmlFor="manual-zone-input" className="block text-[11px] font-medium text-fg-secondary mb-1">
                    Base Zone
                  </label>
                  <select
                    id="manual-zone-input"
                    value={manualZoning}
                    onChange={(e) => setManualZoning(e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-2.5 py-1.5 text-sm text-fg-primary focus-ring"
                  >
                    {['SR1', 'SR2', 'GR2', 'GR3', 'GR4', 'GR5', 'GR6', 'LB1', 'LB2', 'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7', 'MU1', 'MU2', 'MU3'].map(
                      (z) => (
                        <option key={z} value={z}>
                          {z}
                        </option>
                      )
                    )}
                  </select>
                </div>
                <div>
                  <label htmlFor="manual-val-input" className="block text-[11px] font-medium text-fg-secondary mb-1">
                    Valuation (ZAR)
                  </label>
                  <input
                    id="manual-val-input"
                    type="number"
                    min={0}
                    step={250000}
                    value={manualValuation}
                    onChange={(e) => setManualValuation(e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-border-control dark:border-surface-600 bg-muted px-2.5 py-1.5 text-sm font-mono text-fg-primary focus-ring"
                  />
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={!manualErf.trim() || parcels.length >= MAX_PORTFOLIO_ERVEN}
                    className="min-h-[44px] w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-surface-800 dark:bg-surface-100 text-surface-50 dark:text-surface-900 disabled:opacity-50 px-3 py-2 text-xs font-semibold focus-ring"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Add Erf
                  </button>
                </div>
              </form>

              {/* Shortlist chips */}
              {parcels.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2">
                  {parcels.map((p) => (
                    <span
                      key={p.erfId}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border-control dark:border-surface-600 bg-muted px-3 py-1 text-xs font-medium text-fg-primary"
                    >
                      <span>
                        Erf {p.erfNumber} ({p.zoningCode || 'N/A'})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveParcel(p.erfId)}
                        aria-label={`Remove Erf ${p.erfNumber}`}
                        className="inline-flex items-center justify-center min-h-6 min-w-6 text-fg-muted hover:text-state-error focus-ring rounded-full"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* EPSG:3857 Map Preview */}
            <HospitalityMapPreview
              parcels={parcels}
              screenedResults={screenResponse?.results}
              selectedErfId={focalParcelId}
              onSelectParcel={(id) => {
                setFocalParcelId(id);
                setActiveTab('sensitivity');
              }}
            />
          </div>

          {/* Partial Failure Warning Banner */}
          {screenResponse && screenResponse.partialFailures.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 space-y-1.5 text-sm text-fg-primary"
            >
              <div className="flex items-center gap-2 font-semibold text-state-warning">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Partial failure: {screenResponse.partialFailures.length} parcel lookup(s) failed
                </span>
              </div>
              <ul className="list-disc pl-5 text-xs space-y-0.5 text-fg-secondary">
                {screenResponse.partialFailures.map((pf) => (
                  <li key={pf.erfId}>
                    Erf {pf.erfNumber}: {pf.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Ranked Portfolio Screening Table */}
          <section
            aria-labelledby="portfolio-matrix-heading"
            className="rounded-xl border border-border-subtle bg-muted overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2
                  id="portfolio-matrix-heading"
                  className="text-sm font-semibold text-fg-primary"
                >
                  Ranked STR Portfolio Matrix
                </h2>
                <p className="text-xs text-fg-secondary">
                  Sorted by post-reclassification net yield under {assumptions.guestRooms} rooms (
                  {assumptions.residentOperator ? 'owner-occupied' : 'commercial'}).
                </p>
              </div>

              <div className="flex items-center gap-2">
                <label
                  htmlFor="status-filter-select"
                  className="text-xs font-medium text-fg-secondary"
                >
                  Filter Status
                </label>
                <select
                  id="status-filter-select"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'ALL' | HospitalityComplianceStatus)
                  }
                  className="min-h-[44px] rounded-lg border border-border-control dark:border-surface-600 bg-muted px-3 py-1.5 text-xs text-fg-primary focus-ring"
                >
                  <option value="ALL">All statuses</option>
                  <option value="PRIMARY_RIGHT">Primary Right</option>
                  <option value="ADDITIONAL_USE">Additional Use</option>
                  <option value="CONSENT_REQUIRED">Section 42(i) Consent</option>
                  <option value="REZONING_REQUIRED">Rezoning Required</option>
                  <option value="ZONING_UNAVAILABLE">Zoning Unavailable</option>
                </select>
              </div>
            </div>

            {!screenResponse ? (
              <div className="p-10 text-center space-y-2">
                <BedDouble className="w-8 h-8 mx-auto text-surface-400" aria-hidden="true" />
                <p className="text-sm font-medium text-fg-primary">
                  {parcels.length === 0
                    ? 'Add 1 to 25 candidate Cape Town erven above to begin screening.'
                    : 'Click "Screen Portfolio" to evaluate DMS 2015 legality, Item 137 parking, and FY2026/27 commercial rates deltas.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <caption className="sr-only">
                    Batch screened Cape Town erven ranked by STR compliance, Item 137 parking bays,
                    FY2026/27 residential versus commercial rates delta, and net yield.
                  </caption>
                  <thead className="bg-muted text-xs uppercase tracking-wide text-fg-secondary">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-semibold">Rank</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Erf / Suburb</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Zone</th>
                      <th scope="col" className="px-4 py-3 font-semibold">STR Legality</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Max w/o Consent</th>
                      <th scope="col" className="px-4 py-3 font-semibold">Item 137 Bays</th>
                      <th scope="col" className="px-4 py-3 font-semibold text-right">FY26/27 Delta/yr</th>
                      <th scope="col" className="px-4 py-3 font-semibold text-right">Net Yield</th>
                      <th scope="col" className="px-4 py-3 font-semibold text-right">Sensitivity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-200 dark:divide-surface-700">
                    {filteredResults.map((row) => (
                      <tr
                        key={row.erfId}
                        className="hover:bg-surface-100/70 hover:bg-muted transition-colors"
                      >
                        <td className="px-4 py-3 font-mono font-bold text-fg-secondary">
                          {row.rank !== null ? `#${row.rank}` : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-fg-primary">
                            Erf {row.erfNumber}
                          </div>
                          <div className="text-xs text-fg-secondary">
                            {row.suburb}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-fg-primary">
                          {row.zoningCode || 'N/A'}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold',
                              row.compliance.status === 'PRIMARY_RIGHT' &&
                                'bg-state-success/15 text-state-success',
                              row.compliance.status === 'ADDITIONAL_USE' &&
                                'bg-primary-500/15 text-primary-700 dark:text-primary-300',
                              row.compliance.status === 'CONSENT_REQUIRED' &&
                                'bg-state-warning/20 text-state-warning',
                              row.compliance.status === 'REZONING_REQUIRED' &&
                                'bg-state-error/15 text-state-error',
                              row.compliance.status === 'ZONING_UNAVAILABLE' &&
                                'bg-surface-200 bg-muted text-fg-secondary'
                            )}
                          >
                            {row.compliance.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs text-fg-secondary">
                          {row.compliance.status === 'PRIMARY_RIGHT'
                            ? 'Bulk / Parking cap'
                            : row.compliance.allowedRoomsWithoutConsent !== null
                              ? `${row.compliance.allowedRoomsWithoutConsent} rooms`
                              : 'N/A'}
                        </td>
                        <td className="px-4 py-3 font-mono text-fg-primary">
                          {row.parking ? `${row.parking.totalBaysRequired} bays` : 'N/A'}
                        </td>
                        <td className="px-4 py-3 font-mono text-right text-state-warning">
                          {row.ratesDelta
                            ? `+${formatZar(row.ratesDelta.fy2026_27.annualDeltaZar)}`
                            : 'N/A'}
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-right text-primary-600 dark:text-primary-400">
                          {formatPct(row.yieldSummary.netYieldPct)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setFocalParcelId(row.erfId);
                              setActiveTab('sensitivity');
                            }}
                            className="min-h-[44px] inline-flex items-center rounded-lg border border-border-control dark:border-surface-600 px-3 py-1.5 text-xs font-semibold text-fg-primary hover:bg-muted focus-ring"
                          >
                            Model 1–8 Rooms
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* View 2: Room-Count & Rates Sensitivity Matrix */}
      {activeTab === 'sensitivity' && (
        <HospitalitySensitivityMatrix
          parcels={parcels}
          focalParcelId={focalParcelId}
          onSelectFocalParcel={setFocalParcelId}
          assumptions={assumptions}
          onAssumptionsChange={setAssumptions}
        />
      )}

      {/* View 3: Saved Workspace Scenarios */}
      {activeTab === 'scenarios' && (
        <HospitalityScenariosPanel
          scenarios={scenarios}
          isLoading={scenariosLoading}
          isSaving={scenariosSaving}
          isExportingPdf={isExportingPdf}
          canSave={parcels.length > 0 && !isOffline}
          onSaveScenario={handleSaveScenario}
          onLoadScenario={handleLoadScenario}
          onDeleteScenario={handleDeleteScenario}
          onExportScenarioPdf={handleExportPdf}
        />
      )}

      {/* Mandatory Planning Profession Act 36 of 2002 Section 41 Safe-Harbor Footer */}
      <footer className="rounded-xl border border-border-subtle bg-muted p-4 text-xs text-fg-secondary">
        {HOSPITALITY_STATUTORY_DISCLAIMER}
      </footer>
    </div>
  );
};
