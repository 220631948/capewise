/**
 * ============================================================
 * FILE: src/pages/app/DisposalsPage.tsx
 * PURPOSE:
 *   Municipal Property Disposals Workbench mounted at /app/disposals.
 *   Displays a synchronized MapLibre GL map and sortable underwriting
 *   table of City of Cape Town MATR disposal releases joined server-side
 *   to verified cadastre polygons, MyCiTi transit stations, parking
 *   management zones, Section 13quat UDZ boundaries, DMS 2015 bulk rights,
 *   coctFY2025() municipal rates, and live HousingSuitabilityService scores.
 *
 * RESPONSIBILITIES:
 *   - Fetch authenticated, tenant-isolated GET /api/disposals payloads
 *   - Handle all 10 core UI states (Loading, Success, Empty, Error,
 *     Unauthorized, Forbidden, Offline, Slow network, Retry, Partial failure)
 *   - Provide multi-facet filtering (suburb, disposal method, max reserve
 *     price per permissible bulk m², UDZ eligibility, cadastre match status)
 *   - Synchronize MapLibre map selection with the sortable table and drawer
 *   - Render UNMATCHED_CADASTRE badges and fail-closed "Unavailable" cells
 *   - Promote underwritten disposal parcels into DealsPage via useDeals()
 *   - Lazily export and cryptographically seal MATR Bid Underwriting Briefs
 *   - Display CoCT Open Data Policy attribution, commercial clearance gate,
 *     and mandatory GV2025 & MATR non-advisory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded /app/disposals workspace page registered in src/App.tsx,
 *   src/config/appRouteTable.ts, src/config/routeManifest.ts, and
 *   src/config/appRouteTitles.ts.
 *
 * KEY ELEMENTS:
 *   - DisposalsPage (named + default export)
 *   - Multi-facet filter bar & KPI summary strip
 *   - DisposalsMapPanel + sortable accessible table + DisposalUnderwritingDrawer
 *
 * DEPENDENCIES:
 *   - react, react-router
 *   - lucide-react
 *   - @/contexts/AuthContext (useAuth)
 *   - @/hooks/useDeals (useDeals)
 *   - @/hooks/useRouteMeta (useRouteMeta)
 *   - @/components/ui/Button, @/components/ui/Table, @/components/ui/useToast
 *   - @/components/disposals/DisposalsMapPanel
 *   - @/components/disposals/DisposalUnderwritingDrawer
 *   - @/components/disposals/disposalDealHelper
 *   - @/utils/blobDownload, @/utils/formatters
 *
 * DATA FLOW:
 *   Input:  GET /api/disposals (authenticated), user filter & sort state
 *   Output: Synchronized map/table view, DealRecord creation, sealed MATR PDF
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for server-joined municipal disposal workbench.
 *
 * AI AGENT NOTES:
 *   - Keep pdf-lib dynamically imported via buildMatrBidBriefPdfBytes only on export click.
 *   - Use semantic Tailwind v4 tokens (surface-50..900, primary-*, state-*, focus-ring);
 *     never use surface-950 inside /app/*.
 * ============================================================
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Gavel,
  RefreshCw,
  Search,
  AlertTriangle,
  WifiOff,
  Lock,
  ShieldAlert,
  Clock,
  CheckCircle2,
  Eye,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useDeals } from '@/hooks/useDeals';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { Button } from '@/components/ui/Button';
import { SortableTableHead, Table } from '@/components/ui/Table';
import { useToast } from '@/components/ui/useToast';
import { DisposalsMapPanel } from '@/components/disposals/DisposalsMapPanel';
import { DisposalUnderwritingDrawer } from '@/components/disposals/DisposalUnderwritingDrawer';
import { buildDealFromDisposal } from '@/components/disposals/disposalDealHelper';
import { downloadBlob } from '@/utils/blobDownload';
import { formatZar } from '@/utils/formatters';
import type {
  MatrBidBriefSealResponse,
  MunicipalDisposalRecord,
  MunicipalDisposalsResponse,
} from '@/types/disposals';

type SortField =
  | 'erfNumber'
  | 'suburb'
  | 'reservePriceZar'
  | 'maxGfaSqm'
  | 'reservePricePerBulkSqmZar'
  | 'suitabilityScore';

type LoadState =
  | 'loading'
  | 'success'
  | 'error'
  | 'unauthorized'
  | 'forbidden'
  | 'offline';

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function formatZarCell(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 'Unavailable';
  return formatZar(value, { fallback: 'Unavailable' });
}

function formatSqmCell(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 'Unavailable';
  return `${Math.round(value).toLocaleString('en-ZA')} m²`;
}

export const DisposalsPage: React.FC = () => {
  useRouteMeta({ title: 'Municipal Disposals' });

  const { user } = useAuth();
  const { createDeal } = useDeals();
  const { toast } = useToast();

  const searchInputId = useId();
  const methodSelectId = useId();
  const maxPriceInputId = useId();
  const udzSelectId = useId();
  const matchSelectId = useId();

  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSlowNetwork, setIsSlowNetwork] = useState(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine === false : false,
  );
  const [payload, setPayload] = useState<MunicipalDisposalsResponse | null>(null);

  // Filters
  const [rawSearch, setRawSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState('all');
  const [maxReservePerBulkSqm, setMaxReservePerBulkSqm] = useState('');
  const [udzFilter, setUdzFilter] = useState<'all' | 'eligible' | 'outside'>('all');
  const [matchFilter, setMatchFilter] = useState<'all' | 'MATCHED' | 'UNMATCHED_CADASTRE'>('all');

  // Sorting & selection
  const [sortField, setSortField] = useState<SortField>('reservePricePerBulkSqmZar');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Handoff action states
  const [isPromoting, setIsPromoting] = useState(false);
  const [promotedDealById, setPromotedDealById] = useState<Record<string, string>>({});
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [sealResultById, setSealResultById] = useState<Record<string, MatrBidBriefSealResponse>>({});

  const slowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounce suburb/erf search input (>= 300ms)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(rawSearch.trim().toLowerCase());
    }, 320);
    return () => clearTimeout(timer);
  }, [rawSearch]);

  // Track browser offline/online state
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOffline = () => setIsOffline(true);
    const handleOnline = () => setIsOffline(false);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  const fetchDisposals = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setLoadState('offline');
      setErrorMessage('You appear to be offline. Reconnect to load live municipal disposals.');
      return;
    }

    setLoadState('loading');
    setErrorMessage(null);
    setIsSlowNetwork(false);

    if (slowTimerRef.current) clearTimeout(slowTimerRef.current);
    slowTimerRef.current = setTimeout(() => {
      setIsSlowNetwork(true);
    }, 4000);

    try {
      const token = user ? await user.getIdToken() : null;
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch('/api/disposals?limit=100', { headers });
      if (slowTimerRef.current) {
        clearTimeout(slowTimerRef.current);
        slowTimerRef.current = null;
      }
      setIsSlowNetwork(false);

      if (res.status === 401) {
        setLoadState('unauthorized');
        setErrorMessage('Sign in to access authenticated municipal disposal underwriting.');
        return;
      }
      if (res.status === 403) {
        setLoadState('forbidden');
        setErrorMessage('Your workspace role does not have access to municipal disposal records.');
        return;
      }
      if (!res.ok) {
        setLoadState('error');
        setErrorMessage('Unable to load municipal property disposals right now. Please retry.');
        return;
      }

      const data = (await res.json()) as MunicipalDisposalsResponse;
      setPayload(data);
      setLoadState('success');
    } catch {
      if (slowTimerRef.current) {
        clearTimeout(slowTimerRef.current);
        slowTimerRef.current = null;
      }
      setIsSlowNetwork(false);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setLoadState('offline');
        setErrorMessage('Network connection lost while loading municipal disposals.');
      } else {
        setLoadState('error');
        setErrorMessage('A network error occurred while fetching municipal property disposals.');
      }
    }
  }, [user]);

  useEffect(() => {
    void fetchDisposals();
    return () => {
      if (slowTimerRef.current) clearTimeout(slowTimerRef.current);
    };
  }, [fetchDisposals]);

  const disposalMethods = useMemo(() => {
    const items = payload?.items ?? [];
    const set = new Set<string>();
    for (const item of items) {
      if (item.disposalMethod) set.add(item.disposalMethod);
    }
    return Array.from(set).sort();
  }, [payload]);

  const filteredItems = useMemo(() => {
    const items = payload?.items ?? [];
    const maxPriceNum = Number(maxReservePerBulkSqm);
    const hasMaxPrice = maxReservePerBulkSqm.trim() !== '' && Number.isFinite(maxPriceNum) && maxPriceNum > 0;

    return items.filter((item) => {
      if (debouncedSearch) {
        const hay = `${item.erfNumber} ${item.suburb} ${item.address ?? ''} ${item.zoningCode ?? ''}`.toLowerCase();
        if (!hay.includes(debouncedSearch)) return false;
      }
      if (methodFilter !== 'all' && item.disposalMethod !== methodFilter) {
        return false;
      }
      if (udzFilter === 'eligible' && !item.spatialContext.udz?.isEligible) {
        return false;
      }
      if (udzFilter === 'outside' && item.spatialContext.udz?.isEligible) {
        return false;
      }
      if (matchFilter !== 'all' && item.cadastreMatchStatus !== matchFilter) {
        return false;
      }
      if (hasMaxPrice) {
        const perSqm = item.underwriting.reservePricePerBulkSqmZar;
        if (perSqm === null || perSqm > maxPriceNum) return false;
      }
      return true;
    });
  }, [payload, debouncedSearch, methodFilter, udzFilter, matchFilter, maxReservePerBulkSqm]);

  const sortedItems = useMemo(() => {
    const copy = [...filteredItems];
    const dir = sortDirection === 'asc' ? 1 : -1;

    copy.sort((a, b) => {
      const getVal = (item: MunicipalDisposalRecord): number | string | null => {
        switch (sortField) {
          case 'erfNumber':
            return item.erfNumber;
          case 'suburb':
            return item.suburb;
          case 'reservePriceZar':
            return item.reservePriceZar;
          case 'maxGfaSqm':
            return item.underwriting.maxGfaSqm;
          case 'reservePricePerBulkSqmZar':
            return item.underwriting.reservePricePerBulkSqmZar;
          case 'suitabilityScore':
            return item.underwriting.housingSuitability?.compositeScore ?? null;
        }
      };

      const va = getVal(a);
      const vb = getVal(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (typeof va === 'number' && typeof vb === 'number') {
        return (va - vb) * dir;
      }
      return String(va).localeCompare(String(vb)) * dir;
    });

    return copy;
  }, [filteredItems, sortField, sortDirection]);

  const filteredGeoJson = useMemo(() => {
    const visibleIds = new Set(filteredItems.map((i) => i.id));
    const features = (payload?.geojson.features ?? []).filter((f) =>
      visibleIds.has(String(f.id ?? f.properties?.id ?? '')),
    );
    return {
      type: 'FeatureCollection' as const,
      features,
    };
  }, [payload, filteredItems]);

  const selectedRecord = useMemo(
    () => (selectedId ? (payload?.items ?? []).find((i) => i.id === selectedId) ?? null : null),
    [payload, selectedId],
  );

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection(field === 'suitabilityScore' || field === 'maxGfaSqm' ? 'desc' : 'asc');
    }
  };

  const handleClearFilters = () => {
    setRawSearch('');
    setDebouncedSearch('');
    setMethodFilter('all');
    setMaxReservePerBulkSqm('');
    setUdzFilter('all');
    setMatchFilter('all');
  };

  const handlePromoteToDeal = async (record: MunicipalDisposalRecord) => {
    setIsPromoting(true);
    try {
      const dealInput = buildDealFromDisposal(record, user?.uid ?? 'anonymous');
      const result = await createDeal(dealInput);
      if (result.status === 'failed') {
        toast({
          title: 'Could not promote disposal to deal',
          description: result.error ?? 'Please try again.',
          variant: 'destructive',
        });
        return;
      }
      setPromotedDealById((prev) => ({ ...prev, [record.id]: result.dealId }));
      toast({
        title: 'Promoted to Deal Board',
        description: `Erf ${record.erfNumber} (${record.suburb}) added with MATR due-diligence checklist.`,
      });
    } finally {
      setIsPromoting(false);
    }
  };

  const handleExportBidBrief = async (record: MunicipalDisposalRecord) => {
    setIsExportingPdf(true);
    try {
      const { buildMatrBidBriefPdfBytes } = await import('@/services/pdf/matrBidBriefPdfBuilder');
      const generatedAt = new Date().toISOString();

      // Build initial PDF bytes
      const draftBytes = await buildMatrBidBriefPdfBytes({
        disposal: record,
        commercialClearance: payload?.commercialClearance ?? null,
        attribution: payload?.provenance.attribution,
        gv2025Disclaimer: payload?.provenance.disclaimers.gv2025,
        matrDisclaimer: payload?.provenance.disclaimers.matr,
        generatedAt,
      });

      let finalBytes = draftBytes;
      let sealResult: MatrBidBriefSealResponse | null = null;

      // Seal on server when matched coordinates are available
      if (record.centroid) {
        try {
          const token = user ? await user.getIdToken() : null;
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          };
          if (token) headers.Authorization = `Bearer ${token}`;

          const sealRes = await fetch(
            `/api/disposals/${encodeURIComponent(record.id)}/bid-brief/seal`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                erfNumber: record.erfNumber,
                allotmentArea: record.suburb,
                zoningCode: record.zoningCode ?? 'UNAVAILABLE',
                valuationZar: record.reservePriceZar ?? 0,
                coordinates: record.centroid,
                pdfBase64: uint8ToBase64(draftBytes),
              }),
            },
          );

          if (sealRes.ok) {
            sealResult = (await sealRes.json()) as MatrBidBriefSealResponse;
            setSealResultById((prev) => ({ ...prev, [record.id]: sealResult! }));
            // Rebuild PDF with the registered short code and digest stamped visibly
            finalBytes = await buildMatrBidBriefPdfBytes({
              disposal: record,
              commercialClearance: sealResult.commercialClearance,
              attribution: payload?.provenance.attribution,
              gv2025Disclaimer: payload?.provenance.disclaimers.gv2025,
              matrDisclaimer: payload?.provenance.disclaimers.matr,
              sealShortCode: sealResult.shortCode,
              sealDigest: sealResult.pdfBinarySha256,
              generatedAt: sealResult.generatedAt,
            });
          }
        } catch {
          // Non-fatal: still download the PDF brief and notify user
        }
      }

      const blob = new Blob([finalBytes as unknown as BlobPart], { type: 'application/pdf' });
      const filename = `MATR_Bid_Brief_Erf_${record.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '')}_${generatedAt.slice(0, 10)}.pdf`;
      downloadBlob(blob, filename);

      toast({
        title: sealResult ? `Sealed MATR Brief Exported (${sealResult.shortCode})` : 'MATR Brief Exported',
        description: sealResult
          ? `Verifiable on /verify/${sealResult.shortCode}.`
          : 'PDF brief downloaded. Server seal registration requires verified cadastre coordinates and an active ledger.',
      });
    } catch {
      toast({
        title: 'Failed to export MATR Bid Brief',
        description: 'Please retry generating the PDF brief.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const matchedCount = filteredItems.filter((i) => i.cadastreMatchStatus === 'MATCHED').length;
  const unmatchedCount = filteredItems.length - matchedCount;
  const udzCount = filteredItems.filter((i) => i.spatialContext.udz?.isEligible).length;
  const ptReliefCount = filteredItems.filter(
    (i) => i.spatialContext.parkingZone === 'PT1' || i.spatialContext.parkingZone === 'PT2',
  ).length;

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Page Header */}
      <header className="flex flex-col justify-between gap-4 border-b border-surface-200 pb-5 lg:flex-row lg:items-center">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2.5">
            <Gavel className="h-6 w-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-surface-900">
              Municipal Property Disposals
            </h1>
          </div>
          <p className="text-sm text-surface-600">
            Screen City of Cape Town MATR land releases joined to verified cadastre polygons,
            DMS 2015 bulk &amp; parking concessions, Section 13quat UDZ rules, and FY2025 rates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {payload?.commercialClearance && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                payload.commercialClearance.approved
                  ? 'border-state-success/40 bg-state-success/10 text-surface-900'
                  : 'border-state-warning/40 bg-state-warning/10 text-surface-900'
              }`}
            >
              {payload.commercialClearance.approved ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-state-success" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-state-warning" aria-hidden="true" />
              )}
              {payload.commercialClearance.approved
                ? 'Commercial Clearance Approved'
                : 'Commercial Release Gated'}
            </span>
          )}

          <Button
            type="button"
            variant="outline"
            onClick={() => void fetchDisposals()}
            disabled={loadState === 'loading'}
            className="min-h-[44px] gap-2"
          >
            <RefreshCw
              className={`h-4 w-4 ${loadState === 'loading' ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh Feed</span>
          </Button>
        </div>
      </header>

      {/* Offline / Slow Network / Partial Failure Banners */}
      {isOffline && (
        <div
          role="alert"
          className="flex items-center gap-3 rounded-lg border border-state-warning/40 bg-state-warning/10 px-4 py-3 text-sm text-surface-900"
        >
          <WifiOff className="h-5 w-5 shrink-0 text-state-warning" aria-hidden="true" />
          <span>You are currently offline. Live municipal disposal updates will resume when reconnected.</span>
        </div>
      )}

      {isSlowNetwork && loadState === 'loading' && (
        <div
          role="status"
          className="flex items-center gap-3 rounded-lg border border-primary-300 bg-primary-50/70 px-4 py-3 text-sm text-surface-900"
        >
          <Clock className="h-5 w-5 shrink-0 text-primary-700" aria-hidden="true" />
          <span>Joining municipal disposal records with City of Cape Town spatial services — this is taking longer than usual.</span>
        </div>
      )}

      {payload && payload.partialFailures.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-state-warning/40 bg-state-warning/10 px-4 py-3 text-xs text-surface-900"
        >
          <p className="font-semibold">Partial upstream degradation</p>
          <ul className="mt-1 list-disc pl-5 text-surface-700">
            {payload.partialFailures.map((msg) => (
              <li key={msg}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Auth / Error / Offline Blocking States */}
      {loadState === 'unauthorized' && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-surface-200 bg-surface-50 p-10 text-center">
          <Lock className="h-8 w-8 text-primary-600" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-surface-900">Sign in required</h2>
          <p className="max-w-md text-sm text-surface-600">{errorMessage}</p>
        </div>
      )}

      {loadState === 'forbidden' && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-surface-200 bg-surface-50 p-10 text-center">
          <ShieldAlert className="h-8 w-8 text-state-error" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-surface-900">Access restricted</h2>
          <p className="max-w-md text-sm text-surface-600">{errorMessage}</p>
        </div>
      )}

      {(loadState === 'error' || loadState === 'offline') && (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-surface-200 bg-surface-50 p-10 text-center">
          <AlertTriangle className="h-8 w-8 text-state-warning" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-surface-900">
            {loadState === 'offline' ? 'Offline' : 'Unable to load municipal disposals'}
          </h2>
          <p className="max-w-md text-sm text-surface-600">{errorMessage}</p>
          <Button type="button" variant="primary" onClick={() => void fetchDisposals()} className="min-h-[44px]">
            Retry
          </Button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loadState === 'loading' && !payload && (
        <div className="space-y-4" aria-busy="true" aria-label="Loading municipal disposals">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-20 rounded-xl border border-surface-200 bg-surface-100" />
            ))}
          </div>
          <div className="h-72 rounded-xl border border-surface-200 bg-surface-100" />
          <div className="h-64 rounded-xl border border-surface-200 bg-surface-100" />
        </div>
      )}

      {/* Success Workspace */}
      {loadState === 'success' && payload && (
        <>
          {/* KPI Summary Strip */}
          <section aria-label="Disposal screening summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-surface-200 bg-surface-50 p-4 shadow-sm">
              <p className="text-xs font-medium text-surface-600">Visible Disposals</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-surface-900">
                {filteredItems.length}
              </p>
              <p className="mt-0.5 text-xs text-surface-600">
                {matchedCount} matched · {unmatchedCount} unmatched
              </p>
            </div>
            <div className="rounded-xl border border-surface-200 bg-surface-50 p-4 shadow-sm">
              <p className="text-xs font-medium text-surface-600">Section 13quat UDZ Eligible</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-surface-900">{udzCount}</p>
              <p className="mt-0.5 text-xs text-surface-600">Indicative spatial join</p>
            </div>
            <div className="rounded-xl border border-surface-200 bg-surface-50 p-4 shadow-sm">
              <p className="text-xs font-medium text-surface-600">PT1 / PT2 Parking Relief</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-surface-900">
                {ptReliefCount}
              </p>
              <p className="mt-0.5 text-xs text-surface-600">Reduced parking bay zones</p>
            </div>
            <div className="rounded-xl border border-surface-200 bg-surface-50 p-4 shadow-sm">
              <p className="text-xs font-medium text-surface-600">Data Freshness</p>
              <p className="mt-1 text-sm font-semibold tabular-nums text-surface-900">
                {payload.provenance.fetchedAt.slice(0, 10)}
              </p>
              <p className="mt-0.5 text-xs text-surface-600">
                {payload.provenance.cacheHit ? 'Cached server join' : 'Live CoCT ODP join'}
              </p>
            </div>
          </section>

          {/* Multi-Facet Filters */}
          <section
            aria-label="Filter municipal disposals"
            className="grid grid-cols-1 gap-3 rounded-xl border border-surface-200 bg-surface-50 p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5"
          >
            <div className="flex flex-col gap-1">
              <label htmlFor={searchInputId} className="text-xs font-medium text-surface-700">
                Suburb / Erf / Zoning
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-surface-500"
                  aria-hidden="true"
                />
                <input
                  id={searchInputId}
                  type="search"
                  value={rawSearch}
                  onChange={(e) => setRawSearch(e.target.value)}
                  placeholder="e.g. Woodstock, 1029, MU2"
                  className="min-h-[44px] w-full rounded-lg border border-border-control bg-surface-50 pl-9 pr-3 text-sm text-surface-900 placeholder:text-fg-placeholder focus-ring"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={methodSelectId} className="text-xs font-medium text-surface-700">
                Disposal Method
              </label>
              <select
                id={methodSelectId}
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-border-control bg-surface-50 px-3 text-sm text-surface-900 focus-ring"
              >
                <option value="all">All Methods</option>
                {disposalMethods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={maxPriceInputId} className="text-xs font-medium text-surface-700">
                Max Reserve / Bulk m² (ZAR)
              </label>
              <input
                id={maxPriceInputId}
                type="number"
                min={0}
                step={500}
                value={maxReservePerBulkSqm}
                onChange={(e) => setMaxReservePerBulkSqm(e.target.value)}
                placeholder="e.g. 5000"
                className="min-h-[44px] w-full rounded-lg border border-border-control bg-surface-50 px-3 text-sm text-surface-900 placeholder:text-fg-placeholder focus-ring"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={udzSelectId} className="text-xs font-medium text-surface-700">
                Section 13quat UDZ
              </label>
              <select
                id={udzSelectId}
                value={udzFilter}
                onChange={(e) => setUdzFilter(e.target.value as 'all' | 'eligible' | 'outside')}
                className="min-h-[44px] w-full rounded-lg border border-border-control bg-surface-50 px-3 text-sm text-surface-900 focus-ring"
              >
                <option value="all">All Parcels</option>
                <option value="eligible">UDZ Eligible Only</option>
                <option value="outside">Outside UDZ</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={matchSelectId} className="text-xs font-medium text-surface-700">
                Cadastre Status
              </label>
              <select
                id={matchSelectId}
                value={matchFilter}
                onChange={(e) =>
                  setMatchFilter(e.target.value as 'all' | 'MATCHED' | 'UNMATCHED_CADASTRE')
                }
                className="min-h-[44px] w-full rounded-lg border border-border-control bg-surface-50 px-3 text-sm text-surface-900 focus-ring"
              >
                <option value="all">Matched &amp; Unmatched</option>
                <option value="MATCHED">Matched Cadastre Only</option>
                <option value="UNMATCHED_CADASTRE">Unmatched Cadastre Only</option>
              </select>
            </div>
          </section>

          {/* Map + Optional Side Underwriting Drawer */}
          <div className={`grid grid-cols-1 gap-5 ${selectedRecord ? 'xl:grid-cols-12' : ''}`}>
            <div className={selectedRecord ? 'xl:col-span-7' : ''}>
              <DisposalsMapPanel
                geojson={filteredGeoJson}
                selectedRecord={selectedRecord}
                onSelectId={(id) => setSelectedId(id)}
                matchedCount={matchedCount}
                unmatchedCount={unmatchedCount}
              />
            </div>

            {selectedRecord && (
              <div className="xl:col-span-5">
                <DisposalUnderwritingDrawer
                  record={selectedRecord}
                  provenance={payload.provenance}
                  commercialClearance={payload.commercialClearance}
                  onClose={() => setSelectedId(null)}
                  onPromoteToDeal={handlePromoteToDeal}
                  onExportBidBrief={handleExportBidBrief}
                  isPromoting={isPromoting}
                  isExportingPdf={isExportingPdf}
                  promotedDealId={promotedDealById[selectedRecord.id] ?? null}
                  lastSealResult={sealResultById[selectedRecord.id] ?? null}
                />
              </div>
            )}
          </div>

          {/* Sortable Underwriting Table */}
          {sortedItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-surface-200 bg-surface-50 p-10 text-center">
              <Gavel className="h-8 w-8 text-surface-500" aria-hidden="true" />
              <h2 className="text-base font-semibold text-surface-900">
                No municipal disposals match your filters
              </h2>
              <p className="max-w-md text-sm text-surface-600">
                Adjust or clear your suburb, reserve price per bulk m², or UDZ filters to view all
                available municipal disposal records.
              </p>
              <Button type="button" variant="outline" onClick={handleClearFilters} className="min-h-[44px]">
                Clear Filters
              </Button>
            </div>
          ) : (
            <section
              aria-label="Municipal disposals underwriting table"
              className="overflow-hidden rounded-xl border border-surface-200 bg-surface-50 shadow-sm"
            >
              <div className="overflow-x-auto">
                <Table className="w-full text-left text-sm">
                  <caption className="sr-only">
                    City of Cape Town municipal property disposals joined with cadastre, bulk rights,
                    parking relief, and UDZ underwriting
                  </caption>
                  <thead className="border-b border-surface-200 bg-surface-100 text-xs font-semibold uppercase tracking-wide text-surface-700">
                    <tr>
                      <SortableTableHead
                        scope="col"
                        sortDirection={
                          sortField === 'erfNumber'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                        onSort={() => handleSort('erfNumber')}
                      >
                        Erf
                      </SortableTableHead>
                      <SortableTableHead
                        scope="col"
                        sortDirection={
                          sortField === 'suburb'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                        onSort={() => handleSort('suburb')}
                      >
                        Suburb &amp; Method
                      </SortableTableHead>
                      <th scope="col" className="px-4 py-3">
                        Cadastre &amp; Zoning
                      </th>
                      <SortableTableHead
                        scope="col"
                        sortDirection={
                          sortField === 'reservePriceZar'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                        onSort={() => handleSort('reservePriceZar')}
                      >
                        Reserve Price
                      </SortableTableHead>
                      <SortableTableHead
                        scope="col"
                        sortDirection={
                          sortField === 'maxGfaSqm'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                        onSort={() => handleSort('maxGfaSqm')}
                      >
                        Max Bulk GFA
                      </SortableTableHead>
                      <SortableTableHead
                        scope="col"
                        sortDirection={
                          sortField === 'reservePricePerBulkSqmZar'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                        onSort={() => handleSort('reservePricePerBulkSqmZar')}
                      >
                        Reserve / Bulk m²
                      </SortableTableHead>
                      <th scope="col" className="px-4 py-3">
                        Parking &amp; UDZ
                      </th>
                      <SortableTableHead
                        scope="col"
                        sortDirection={
                          sortField === 'suitabilityScore'
                            ? sortDirection === 'asc'
                              ? 'ascending'
                              : 'descending'
                            : 'none'
                        }
                        onSort={() => handleSort('suitabilityScore')}
                      >
                        Suitability
                      </SortableTableHead>
                      <th scope="col" className="px-4 py-3 text-right">
                        Inspect
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-200">
                    {sortedItems.map((item) => {
                      const isSelected = item.id === selectedId;
                      const isMatched = item.cadastreMatchStatus === 'MATCHED';
                      return (
                        <tr
                          key={item.id}
                          className={
                            isSelected
                              ? 'bg-primary-50/70'
                              : 'bg-surface-50 hover:bg-surface-100/70'
                          }
                        >
                          <td className="px-4 py-3 font-semibold tabular-nums text-surface-900">
                            {item.erfNumber}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-medium text-surface-900">{item.suburb}</p>
                            <p className="text-xs text-surface-600">{item.disposalMethod}</p>
                          </td>
                          <td className="px-4 py-3">
                            {isMatched ? (
                              <div className="space-y-0.5">
                                <span className="inline-flex rounded-full border border-state-success/40 bg-state-success/10 px-2 py-0.5 text-xs font-medium text-surface-900">
                                  {item.zoningCode ?? 'Unavailable'}
                                </span>
                                <p className="text-xs tabular-nums text-surface-600">
                                  {formatSqmCell(item.erfAreaSqm)}
                                </p>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-state-warning/40 bg-state-warning/15 px-2 py-0.5 text-xs font-semibold text-surface-900">
                                UNMATCHED_CADASTRE
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-medium tabular-nums text-surface-900">
                            {formatZarCell(item.reservePriceZar)}
                          </td>
                          <td className="px-4 py-3 tabular-nums text-surface-800">
                            {formatSqmCell(item.underwriting.maxGfaSqm)}
                          </td>
                          <td className="px-4 py-3 font-semibold tabular-nums text-primary-700">
                            {formatZarCell(item.underwriting.reservePricePerBulkSqmZar)}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <div className="flex flex-wrap gap-1.5">
                              <span className="rounded-md bg-surface-200 px-2 py-0.5 font-medium text-surface-800">
                                {item.spatialContext.parkingZone ?? 'Unavailable'}
                              </span>
                              {item.spatialContext.udz ? (
                                <span
                                  className={`rounded-md px-2 py-0.5 font-medium ${
                                    item.spatialContext.udz.isEligible
                                      ? 'bg-state-success/15 text-surface-900'
                                      : 'bg-surface-200 text-surface-700'
                                  }`}
                                >
                                  {item.spatialContext.udz.isEligible ? 'UDZ Eligible' : 'Outside UDZ'}
                                </span>
                              ) : (
                                <span className="rounded-md bg-surface-200 px-2 py-0.5 text-surface-700">
                                  Unavailable
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 tabular-nums text-surface-900">
                            {item.underwriting.housingSuitability ? (
                              <span className="font-semibold">
                                {item.underwriting.housingSuitability.compositeScore}/100
                              </span>
                            ) : (
                              <span className="text-surface-600">Unavailable</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <Button
                              type="button"
                              variant={isSelected ? 'primary' : 'outline'}
                              size="sm"
                              onClick={() => setSelectedId(item.id)}
                              className="min-h-[44px] gap-1.5"
                            >
                              <Eye className="h-4 w-4" aria-hidden="true" />
                              <span>Underwrite</span>
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              </div>
            </section>
          )}

          {/* Mandatory Attribution & Non-Advisory Footer */}
          <footer className="space-y-1.5 rounded-xl border border-surface-200 bg-surface-100/70 p-4 text-xs text-surface-600">
            <p>
              <strong className="text-surface-800">Open Data Attribution:</strong>{' '}
              {payload.provenance.attribution} ({payload.provenance.license}).
            </p>
            <p>
              <strong className="text-surface-800">GV2025 Disclaimer:</strong>{' '}
              {payload.provenance.disclaimers.gv2025}
            </p>
            <p>
              <strong className="text-surface-800">MATR Disclaimer:</strong>{' '}
              {payload.provenance.disclaimers.matr}
            </p>
          </footer>
        </>
      )}
    </div>
  );
};

export default DisposalsPage;
