/**
 * ============================================================
 * FILE: src/pages/app/AgriculturePage.tsx
 * PURPOSE:
 *   Dedicated Western Cape Agricultural Intelligence Workbench (`/app/agriculture`)
 *   for rural farm brokers, institutional land investors, and conveyancers.
 *
 * RESPONSIBILITIES:
 *   - Search mirrored Western Cape provincial farms by SG 21-digit PRCL_KEY,
 *     FARM_NAME, RD_name (Registration Division), or DISTRICT (debounced >=300ms)
 *   - Display agro-climatic soil capability, DWS quaternary catchment & groundwater
 *     metrics, geodesic CapeNature WUI distance, 3-year Sentinel-2 NDVI curves,
 *     and explicit unverified rural municipal rates notice
 *   - Compare up to 4 candidate farms side-by-side
 *   - Track SALA Act 70 of 1970 & DWS WARMS Section 21 checklists with
 *     tenant-isolated Azure Blob evidence uploads
 *   - Link directly to DealsPage (`/app/deals`) and export SHA-256 sealed
 *     multi-page A4 agricultural due diligence dossiers verifiable on `/verify`
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded authenticated route component mounted under AppLayout at
 *   `/app/agriculture`.
 *
 * KEY ELEMENTS:
 *   - AgriculturePage
 *
 * DEPENDENCIES:
 *   - react, react-router, lucide-react, use-debounce
 *   - @/contexts/AuthContext (auth token for /api/agriculture/* requests)
 *   - @/components/agriculture/*
 *   - @/utils/apiConfig (resolveApiUrl)
 * ============================================================
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useDebounce } from 'use-debounce';
import {
  AlertTriangle,
  ArrowUpRight,
  Download,
  Droplets,
  Flame,
  Layers,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sprout,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { resolveApiUrl } from '@/utils/apiConfig';
import { downloadPdfBytes } from '@/utils/blobDownload';
import { FarmNdviChart } from '@/components/agriculture/FarmNdviChart';
import { FarmComparisonPanel } from '@/components/agriculture/FarmComparisonPanel';
import { SalaWarmsCompliancePanel } from '@/components/agriculture/SalaWarmsCompliancePanel';
import type {
  AgriculturalEvidenceDocument,
  AgricultureComplianceRecord,
  FarmComparisonRow,
  FarmIntelligenceBundle,
  ProvincialFarmParcel,
  ProvincialFeedProvenance,
} from '@/services/agriculture/types';

export function AgriculturePage() {
  useRouteMeta({ title: 'Agricultural Workbench — CapeWise GIS' });
  const { user, claims } = useAuth();
  const [searchParams] = useSearchParams();

  const [searchInput, setSearchInput] = useState(searchParams.get('q') ?? '');
  const [debouncedQuery] = useDebounce(searchInput, 300);
  const [selectedRd, setSelectedRd] = useState('');

  const [farms, setFarms] = useState<ProvincialFarmParcel[]>([]);
  const [registrationDivisions, setRegistrationDivisions] = useState<string[]>([]);
  const [feeds, setFeeds] = useState<ProvincialFeedProvenance[]>([]);
  const [selectedPrclKey, setSelectedPrclKey] = useState<string>(
    searchParams.get('farm') ?? '',
  );
  const [bundle, setBundle] = useState<FarmIntelligenceBundle | null>(null);

  const [compareKeys, setCompareKeys] = useState<string[]>([]);
  const [comparisonRows, setComparisonRows] = useState<FarmComparisonRow[]>([]);

  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isComparing, setIsComparing] = useState(false);
  const [isSavingCompliance, setIsSavingCompliance] = useState(false);
  const [isUploadingEvidence, setIsUploadingEvidence] = useState(false);
  const [isExportingDossier, setIsExportingDossier] = useState(false);
  const [isSyncingFeeds, setIsSyncingFeeds] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastSeal, setLastSeal] = useState<{
    shortCode: string;
    verifyPath: string;
    fileName: string;
    pageCount: number;
  } | null>(null);

  const isAdmin =
    claims?.role === 'super_admin' || claims?.role === 'tenant_admin';

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (user) {
      const token = await user.getIdToken();
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }, [user]);

  const loadFarms = useCallback(async () => {
    setIsLoadingList(true);
    setErrorMessage(null);
    try {
      const headers = await getAuthHeaders();
      const params = new URLSearchParams();
      if (debouncedQuery.trim()) params.set('q', debouncedQuery.trim());
      if (selectedRd) params.set('rdName', selectedRd);
      params.set('limit', '30');

      const res = await fetch(
        resolveApiUrl(`/api/agriculture/farms?${params.toString()}`),
        { headers },
      );
      if (res.status === 401 || res.status === 403) {
        setErrorMessage('Sign in with an authorized workspace account to access provincial farm intelligence.');
        setFarms([]);
        return;
      }
      if (!res.ok) {
        throw new Error(`Farm search returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        farms: ProvincialFarmParcel[];
        registrationDivisions: string[];
        feeds: ProvincialFeedProvenance[];
      };
      setFarms(data.farms ?? []);
      setRegistrationDivisions(data.registrationDivisions ?? []);
      setFeeds(data.feeds ?? []);

      if (!selectedPrclKey && data.farms?.length > 0) {
        setSelectedPrclKey(data.farms[0].prclKey);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load Western Cape provincial farm cadastre.',
      );
    } finally {
      setIsLoadingList(false);
    }
  }, [debouncedQuery, getAuthHeaders, selectedPrclKey, selectedRd]);

  useEffect(() => {
    void loadFarms();
  }, [loadFarms]);

  const loadFarmDetail = useCallback(
    async (prclKey: string) => {
      if (!prclKey) return;
      setIsLoadingDetail(true);
      setErrorMessage(null);
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(
          resolveApiUrl(`/api/agriculture/farms/${encodeURIComponent(prclKey)}`),
          { headers },
        );
        if (!res.ok) {
          throw new Error(`Unable to load farm details (HTTP ${res.status})`);
        }
        const data = (await res.json()) as FarmIntelligenceBundle;
        setBundle(data);
        setFeeds(data.feeds ?? []);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to load farm intelligence bundle.',
        );
      } finally {
        setIsLoadingDetail(false);
      }
    },
    [getAuthHeaders],
  );

  useEffect(() => {
    if (selectedPrclKey) {
      void loadFarmDetail(selectedPrclKey);
    }
  }, [loadFarmDetail, selectedPrclKey]);

  const refreshComparison = useCallback(
    async (keys: string[]) => {
      if (keys.length === 0) {
        setComparisonRows([]);
        return;
      }
      setIsComparing(true);
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(resolveApiUrl('/api/agriculture/farms/compare'), {
          method: 'POST',
          headers,
          body: JSON.stringify({ prclKeys: keys }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { comparison: FarmComparisonRow[] };
        setComparisonRows(data.comparison ?? []);
      } finally {
        setIsComparing(false);
      }
    },
    [getAuthHeaders],
  );

  const handleToggleCompare = (prclKey: string) => {
    setCompareKeys((prev) => {
      const next = prev.includes(prclKey)
        ? prev.filter((k) => k !== prclKey)
        : prev.length < 4
          ? [...prev, prclKey]
          : prev;
      void refreshComparison(next);
      return next;
    });
  };

  const handleSaveCompliance = async (patch: Partial<AgricultureComplianceRecord>) => {
    if (!bundle) return;
    setIsSavingCompliance(true);
    setErrorMessage(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        resolveApiUrl(`/api/agriculture/compliance/${encodeURIComponent(bundle.farm.prclKey)}`),
        {
          method: 'PUT',
          headers,
          body: JSON.stringify(patch),
        },
      );
      if (!res.ok) {
        throw new Error(`Failed to save compliance checklist (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { compliance: AgricultureComplianceRecord };
      setBundle((prev) => (prev ? { ...prev, compliance: data.compliance } : prev));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save compliance record.');
    } finally {
      setIsSavingCompliance(false);
    }
  };

  const handleUploadEvidence = async (
    file: File,
    category: AgriculturalEvidenceDocument['category'],
  ) => {
    if (!bundle) return;
    setIsUploadingEvidence(true);
    setErrorMessage(null);
    try {
      const headers = await getAuthHeaders();
      const sasRes = await fetch(
        resolveApiUrl(
          `/api/agriculture/compliance/${encodeURIComponent(bundle.farm.prclKey)}/evidence/sas`,
        ),
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            fileName: file.name,
            contentType: file.type || 'application/pdf',
            sizeBytes: file.size,
            category,
          }),
        },
      );
      if (!sasRes.ok) {
        throw new Error(`Evidence upload authorization failed (HTTP ${sasRes.status})`);
      }
      const sasData = (await sasRes.json()) as {
        document: AgriculturalEvidenceDocument;
        uploadUrl: string | null;
      };

      if (sasData.uploadUrl) {
        await fetch(sasData.uploadUrl, {
          method: 'PUT',
          headers: {
            'x-ms-blob-type': 'BlockBlob',
            'Content-Type': file.type || 'application/pdf',
          },
          body: file,
        });
      }

      setBundle((prev) =>
        prev
          ? {
              ...prev,
              compliance: {
                ...prev.compliance,
                evidenceDocuments: [...prev.compliance.evidenceDocuments, sasData.document],
              },
            }
          : prev,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Evidence upload failed.');
    } finally {
      setIsUploadingEvidence(false);
    }
  };

  const handleExportDossier = async () => {
    if (!bundle) return;
    setIsExportingDossier(true);
    setErrorMessage(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(resolveApiUrl('/api/agriculture/dossier/export'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prclKey: bundle.farm.prclKey,
          dealId: bundle.compliance.dealId,
        }),
      });
      if (!res.ok) {
        throw new Error(`Dossier export failed (HTTP ${res.status})`);
      }
      const data = (await res.json()) as {
        fileName: string;
        pageCount: number;
        shortCode: string;
        verifyPath: string;
        pdfBase64: string;
      };
      setLastSeal({
        shortCode: data.shortCode,
        verifyPath: data.verifyPath,
        fileName: data.fileName,
        pageCount: data.pageCount,
      });

      const binary = atob(data.pdfBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      downloadPdfBytes(bytes, data.fileName);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to generate sealed agricultural dossier.',
      );
    } finally {
      setIsExportingDossier(false);
    }
  };

  const handleSyncFeeds = async () => {
    setIsSyncingFeeds(true);
    setErrorMessage(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(resolveApiUrl('/api/agriculture/ingestion/sync'), {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        throw new Error(`Provincial feed sync returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as { feeds: ProvincialFeedProvenance[] };
      setFeeds(data.feeds ?? []);
      await loadFarms();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Provincial feed sync failed.');
    } finally {
      setIsSyncingFeeds(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Header Banner */}
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-border-default bg-elevated p-6">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-primary-300 bg-primary-50 px-3 py-1 text-xs font-semibold text-primary-800">
            <Sprout className="h-3.5 w-3.5" aria-hidden="true" />
            Western Cape Rural &amp; Agricultural Intelligence
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-fg-primary">
            Agricultural Workbench
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-fg-secondary">
            Screen Western Cape farm portions by Surveyor-General 21-digit PRCL_KEY or Registration
            Division with agro-climatic soil capability, DWS quaternary catchments, CapeNature
            wildfire buffers, 3-year Sentinel-2 NDVI, and SALA / WARMS due diligence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin ? (
            <button
              type="button"
              onClick={handleSyncFeeds}
              disabled={isSyncingFeeds}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border-control bg-muted px-4 py-2 text-xs font-semibold text-fg-primary hover:bg-canvas disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw
                className={`h-4 w-4 ${isSyncingFeeds ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {isSyncingFeeds ? 'Syncing Provincial Feeds...' : 'Sync Provincial Feeds'}
            </button>
          ) : null}

          {bundle ? (
            <>
              <Link
                to={`/app/deals?farm=${encodeURIComponent(bundle.farm.prclKey)}`}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-primary-400 bg-primary-50 px-4 py-2 text-xs font-semibold text-primary-800 hover:bg-primary-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Link to Deal Pipeline
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={handleExportDossier}
                disabled={isExportingDossier}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary-fill px-4 py-2 text-xs font-semibold text-fg-on-primary hover:bg-primary-fill-hover disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                {isExportingDossier ? 'Sealing PDF Dossier...' : 'Export Sealed PDF Dossier'}
              </button>
            </>
          ) : null}
        </div>
      </header>

      {/* Provincial Feed Provenance Strip */}
      <section aria-labelledby="agri-feeds-heading" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <h2 id="agri-feeds-heading" className="sr-only">
          Provincial Spatial Feed Provenance Status
        </h2>
        {feeds.map((feed) => (
          <div
            key={feed.feedId}
            className="rounded-xl border border-border-default bg-elevated p-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-fg-primary">{feed.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  feed.status === 'live'
                    ? 'bg-state-success/15 text-state-success'
                    : feed.status === 'degraded_offline'
                      ? 'bg-state-warning/15 text-state-warning'
                      : 'bg-primary-100 text-primary-800'
                }`}
              >
                {feed.status.replace(/_/g, ' ')}
              </span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-fg-secondary">
              {feed.recordCount} polygons • {feed.fetchedAt ? feed.fetchedAt.slice(0, 10) : 'Offline'}
            </p>
          </div>
        ))}
      </section>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-state-error/40 bg-state-error/10 p-4 text-sm text-fg-primary"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-state-error" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {lastSeal ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-state-success/40 bg-state-success/10 p-4 text-sm text-fg-primary"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-state-success" aria-hidden="true" />
            <span>
              Exported <strong>{lastSeal.fileName}</strong> ({lastSeal.pageCount} pages) • Seal{' '}
              <span className="font-mono font-bold">{lastSeal.shortCode}</span>
            </span>
          </div>
          <Link
            to={lastSeal.verifyPath}
            className="inline-flex min-h-11 items-center gap-1 font-semibold text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            Verify Artifact Seal
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      ) : null}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: SG 21-Digit Farm Search */}
        <aside className="space-y-4 lg:col-span-4">
          <section
            aria-labelledby="agri-search-heading"
            className="rounded-2xl border border-border-default bg-elevated p-4"
          >
            <h2 id="agri-search-heading" className="text-sm font-semibold text-fg-primary">
              Provincial Farm Cadastre Search
            </h2>

            <div className="mt-3 space-y-2.5">
              <div className="relative">
                <label htmlFor="farm-search-input" className="sr-only">
                  Search by SG 21-digit PRCL_KEY, Farm Name, or Registration Division
                </label>
                <Search
                  className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-fg-secondary"
                  aria-hidden="true"
                />
                <input
                  id="farm-search-input"
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="PRCL_KEY, Farm Name, or RD..."
                  className="min-h-11 w-full rounded-xl border border-border-control bg-muted pl-9 pr-3 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div>
                <label htmlFor="rd-filter-select" className="sr-only">
                  Filter by Registration Division
                </label>
                <select
                  id="rd-filter-select"
                  value={selectedRd}
                  onChange={(e) => setSelectedRd(e.target.value)}
                  className="min-h-11 w-full rounded-xl border border-border-control bg-muted px-3 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <option value="">All Registration Divisions</option>
                  {registrationDivisions.map((rd) => (
                    <option key={rd} value={rd}>
                      {rd}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-4 max-h-[540px] space-y-2 overflow-y-auto pr-1">
              {isLoadingList ? (
                <p role="status" className="py-6 text-center text-xs text-fg-secondary">
                  Querying mirrored Western Cape farm cadastre...
                </p>
              ) : farms.length === 0 ? (
                <p className="rounded-xl border border-border-default bg-muted p-4 text-xs text-fg-secondary">
                  No matching Western Cape farm portions found. Try searching by Stellenbosch,
                  Paarl, or a 21-digit PRCL_KEY.
                </p>
              ) : (
                farms.map((farm) => {
                  const isSelected = farm.prclKey === selectedPrclKey;
                  const isCompared = compareKeys.includes(farm.prclKey);
                  return (
                    <div
                      key={farm.prclKey}
                      className={`rounded-xl border p-3 transition-colors ${
                        isSelected
                          ? 'border-primary-500 bg-primary-50'
                          : 'border-border-default bg-muted hover:border-border-control'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedPrclKey(farm.prclKey)}
                          className="min-h-11 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <div className="text-sm font-semibold text-fg-primary">
                            {farm.farmName}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-fg-secondary">
                            {farm.prclKey}
                          </div>
                          <div className="mt-1 text-xs text-fg-secondary">
                            Portion {farm.portionNo} • {farm.rdName} • {farm.areaHa.toFixed(2)} ha
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleCompare(farm.prclKey)}
                          aria-pressed={isCompared}
                          aria-label={
                            isCompared
                              ? `Remove ${farm.farmName} from comparison`
                              : `Add ${farm.farmName} to comparison`
                          }
                          className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                            isCompared
                              ? 'border-primary-500 bg-primary-fill text-fg-on-primary'
                              : 'border-border-control bg-elevated text-fg-secondary hover:bg-canvas'
                          }`}
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </aside>

        {/* Right: Farm Intelligence Detail */}
        <div className="space-y-6 lg:col-span-8">
          {isLoadingDetail ? (
            <div
              role="status"
              className="rounded-2xl border border-border-default bg-elevated p-8 text-center text-sm text-fg-secondary"
            >
              Computing agro-climatic soil, DWS catchment, CapeNature WUI, and 3-year NDVI...
            </div>
          ) : !bundle ? (
            <div className="rounded-2xl border border-border-default bg-elevated p-8 text-center text-sm text-fg-secondary">
              Select a Western Cape farm portion from the left panel to inspect agro-climatic
              intelligence.
            </div>
          ) : (
            <>
              {/* Key Metrics Cards */}
              <section
                aria-labelledby="agri-metrics-heading"
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                <h2 id="agri-metrics-heading" className="sr-only">
                  Agro-Climatic, Catchment, and Wildfire Interface Summary
                </h2>

                <div className="rounded-2xl border border-border-default bg-elevated p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-fg-secondary">
                    <Layers className="h-4 w-4 text-primary-600" aria-hidden="true" />
                    Agro-Climatic Soil Capability
                  </div>
                  <p className="mt-2 text-lg font-bold text-fg-primary">
                    {bundle.soil?.capabilityClass ?? 'Unverified'}
                  </p>
                  <p className="mt-1 text-xs text-fg-secondary">
                    {bundle.soil?.soilAssociation ?? 'Outside mapped WCG soil zone'}
                  </p>
                  {bundle.soil ? (
                    <p className="mt-1 font-mono text-[11px] text-fg-secondary">
                      {bundle.soil.annualRainfallMm} mm/yr • {bundle.soil.chillUnits} chill units
                    </p>
                  ) : null}
                </div>

                <div className="rounded-2xl border border-border-default bg-elevated p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-fg-secondary">
                    <Droplets className="h-4 w-4 text-primary-600" aria-hidden="true" />
                    DWS Quaternary Catchment
                  </div>
                  <p className="mt-2 font-mono text-lg font-bold text-fg-primary">
                    {bundle.catchment?.quaternaryCode ?? 'Unmapped'}
                  </p>
                  <p className="mt-1 text-xs text-fg-secondary">
                    {bundle.catchment
                      ? `${bundle.catchment.riverBasin} (${bundle.catchment.waterStressTier} stress)`
                      : 'Outside mirrored DWS catchment polygons'}
                  </p>
                  {bundle.catchment ? (
                    <p className="mt-1 font-mono text-[11px] text-fg-secondary">
                      Yield: {bundle.catchment.groundwaterYieldLps} L/s • {bundle.catchment.waterManagementArea}
                    </p>
                  ) : null}
                </div>

                <div className="rounded-2xl border border-border-default bg-elevated p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-fg-secondary">
                    <Flame className="h-4 w-4 text-state-warning" aria-hidden="true" />
                    CapeNature WUI Buffer
                  </div>
                  <p className="mt-2 font-mono text-lg font-bold text-fg-primary">
                    {bundle.wui.wuiDistanceMeters !== null
                      ? `${bundle.wui.wuiDistanceMeters.toLocaleString('en-ZA')} m`
                      : 'Unavailable'}
                  </p>
                  <p className="mt-1 text-xs text-fg-secondary">
                    {bundle.wui.nearestProtectedAreaName ?? 'Protected-area boundary unavailable'}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-fg-secondary">
                    Exposure: {bundle.wui.exposureTier}
                  </p>
                </div>
              </section>

              {/* Rural Municipal Rates Honest Notice */}
              <div className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 text-xs text-fg-primary">
                <strong className="font-semibold text-fg-primary">
                  Rural Municipal Rates ({bundle.ruralRates.municipality}): Unverified.
                </strong>{' '}
                {bundle.ruralRates.notice}
              </div>

              {/* 3-Year NDVI Chart */}
              <FarmNdviChart ndvi={bundle.ndvi} farmName={bundle.farm.farmName} />

              {/* Multi-Farm Comparison */}
              <FarmComparisonPanel
                rows={comparisonRows}
                isLoading={isComparing}
                onSelectFarm={setSelectedPrclKey}
                onRemoveFarm={handleToggleCompare}
              />

              {/* SALA & WARMS Compliance Checklist */}
              <SalaWarmsCompliancePanel
                compliance={bundle.compliance}
                isSaving={isSavingCompliance}
                isUploading={isUploadingEvidence}
                onSaveCompliance={handleSaveCompliance}
                onUploadEvidence={handleUploadEvidence}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
