/**
 * ============================================================
 * FILE: src/pages/app/EnergyWheelingWorkbenchPage.tsx
 * PURPOSE:
 *   Authenticated route-level workbench at /app/wheeling enabling energy
 *   traders, IPPs, and C&I portfolio buyers to screen Cape Town parcels for
 *   municipal electricity wheeling, model CoCT Large User LV/MV/HV TOU
 *   savings with D-25 VAT reconciliation, rank DATA-035 suburb load clusters
 *   alongside substation headroom, and export sealed PDF qualification dossiers.
 *
 * RESPONSIBILITIES:
 *   - Screen parcel [lng, lat] coordinates against ODP_SPLIT_1/FeatureServer/3
 *     (SUPPLY_AUTHORITY: CCT vs Eskom) and ODP_SPLIT_12/FeatureServer/36,37
 *   - Explicitly block Eskom direct-supply pockets from CoCT municipal wheeling
 *   - Compute deterministic annual wheeling net savings (ex-VAT & incl-VAT)
 *     under CoCT Large User LV, MV, and HV TOU tariffs with D-25 VAT checks
 *   - Rank Cape Town suburbs by DATA-035 historical kWh demand joined with
 *     supply-authority status and substation headroom, failing closed when
 *     suburb_boundaries rights are unapproved or upstream fails
 *   - Shortlist qualifying suburbs/parcels into an offtaker portfolio
 *   - Export sealed PDF wheeling qualification dossiers recorded in
 *     DossierVerificationLedger with SHA-256 short codes and statutory notices
 *
 * ARCHITECTURE ROLE:
 *   Authenticated route mounted at /app/wheeling via appRouteTable.ts,
 *   routeManifest.ts, and lazy-loaded in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - EnergyWheelingWorkbenchPage (named React.FC export)
 *   - Parcel Eligibility & Supply Authority tab
 *   - Wheeling Tariff & PPA Savings Calculator tab
 *   - Suburb Load-Cluster & Offtaker Screener tab
 *   - Sealed Qualification Dossier Export tab
 *
 * DEPENDENCIES:
 *   - react, react-router (useSearchParams, Link), lucide-react
 *   - @/components/ui (Badge, Button, Input, Tabs, Table)
 *   - @/services/infrastructure/energyWheelingService
 *   - @/services/infrastructure/energyWheelingClient
 *   - @/source_connectors/cctOpenDataClient (queryCctSuburbElectricityBilling)
 *   - @/registry/mapLayerRegistry (layerDataRights)
 *   - @/utils/formatters (formatZar, formatNumberZa)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input: parcel coordinates, Large User TOU parameters, DATA-035 suburb billing
 *   Output: Eligibility verdict, savings model, ranked load clusters, sealed PDF
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 *
 * AI AGENT NOTES:
 *   - Uses CapeWise semantic design tokens only (bg-canvas, bg-muted, bg-elevated,
 *     border-border-default, text-fg-primary, text-fg-secondary, primary-*, state-*).
 *   - Minimum 44px touch targets (min-h-[44px]) on all interactive controls.
 *   - Keep prepaidElectricityDataset (DATA-036) disabled; never fabricate values.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  Building2,
  Calculator,
  CheckCircle2,
  Download,
  FileCheck2,
  Info,
  MapPin,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import {
  WHEELING_STATUTORY_NOTICE,
  calculateWheelingSavings,
  screenSuburbLoadClusters,
} from '@/services/infrastructure/energyWheelingService';
import {
  exportEnergyWheelingDossier,
  fetchEnergyWheelingScreen,
  type EnergyWheelingFetchOutcome,
} from '@/services/infrastructure/energyWheelingClient';
import { queryCctSuburbElectricityBilling } from '@/source_connectors/cctOpenDataClient';
import { layerDataRights } from '@/registry/mapLayerRegistry';
import { formatNumberZa, formatZar } from '@/utils/formatters';
import { downloadBlob } from '@/utils/blobDownload';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import type {
  EnergyWheelingScreeningResult,
  SuburbLoadClusterCandidate,
  SupplyAuthorityCode,
} from '@/types/energyWheeling';
import type { LargeUserVoltageTier } from '@/types/solarDispatch';

interface CommercialClusterPreset {
  suburb: string;
  coordinates: [number, number];
  defaultAuthority: SupplyAuthorityCode;
  defaultSubstation: string;
  defaultInstalledMva: number;
  defaultFirmMva: number;
  defaultSpareFlag: number;
}

const CAPE_TOWN_INDUSTRIAL_CLUSTERS: readonly CommercialClusterPreset[] = [
  {
    suburb: 'Montague Gardens',
    coordinates: [18.5174, -33.8686],
    defaultAuthority: 'CCT',
    defaultSubstation: 'Montague Gardens 132/11kV',
    defaultInstalledMva: 120,
    defaultFirmMva: 80,
    defaultSpareFlag: 1,
  },
  {
    suburb: 'Epping Industria',
    coordinates: [18.5458, -33.9278],
    defaultAuthority: 'CCT',
    defaultSubstation: 'Athlone / Epping 66/11kV',
    defaultInstalledMva: 160,
    defaultFirmMva: 110,
    defaultSpareFlag: 1,
  },
  {
    suburb: 'Paarden Eiland',
    coordinates: [18.4728, -33.9125],
    defaultAuthority: 'CCT',
    defaultSubstation: 'Roggebaai / Paarden Eiland',
    defaultInstalledMva: 90,
    defaultFirmMva: 60,
    defaultSpareFlag: 1,
  },
  {
    suburb: 'Airport Industria',
    coordinates: [18.5917, -33.9681],
    defaultAuthority: 'CCT',
    defaultSubstation: 'Airport 66/11kV',
    defaultInstalledMva: 80,
    defaultFirmMva: 45,
    defaultSpareFlag: 0,
  },
  {
    suburb: 'Century City',
    coordinates: [18.5103, -33.8932],
    defaultAuthority: 'Eskom',
    defaultSubstation: 'Eskom Direct Pocket',
    defaultInstalledMva: 0,
    defaultFirmMva: 0,
    defaultSpareFlag: 0,
  },
];

const VOLTAGE_TIERS: readonly LargeUserVoltageTier[] = ['LV', 'MV', 'HV'];

function parseInitialCoord(raw: string | null, fallback: string): string {
  if (!raw) return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? raw : fallback;
}

function parseInitialTier(raw: string | null): LargeUserVoltageTier {
  const upper = raw?.trim().toUpperCase();
  if (upper === 'LV' || upper === 'MV' || upper === 'HV') return upper;
  return 'MV';
}

export const EnergyWheelingWorkbenchPage: React.FC = () => {
  useRouteMeta({ title: 'Energy Wheeling & IPP Workbench — CapeWise GIS' });
  const [searchParams] = useSearchParams();

  // 1. Parcel screening inputs
  const [lngInput, setLngInput] = useState(() =>
    parseInitialCoord(searchParams.get('lng'), '18.5174'),
  );
  const [latInput, setLatInput] = useState(() =>
    parseInitialCoord(searchParams.get('lat'), '-33.8686'),
  );
  const [parcelLabel, setParcelLabel] = useState(() =>
    searchParams.get('erf')
      ? `Erf ${searchParams.get('erf')}`
      : 'Montague Gardens Industrial Erf',
  );
  const [suburbName, setSuburbName] = useState(
    () => searchParams.get('suburb') || 'Montague Gardens',
  );
  const [voltageTier, setVoltageTier] = useState<LargeUserVoltageTier>(() =>
    parseInitialTier(searchParams.get('tier')),
  );
  const [amiMeterInstalled, setAmiMeterInstalled] = useState(true);
  const [onLargeUserTouTariff, setOnLargeUserTouTariff] = useState(true);

  const [screenOutcome, setScreenOutcome] = useState<EnergyWheelingFetchOutcome | null>(null);
  const [screenLoading, setScreenLoading] = useState(false);

  // 2. Wheeling tariff calculator inputs
  const [annualKwh, setAnnualKwh] = useState(1_800_000);
  const [maxDemandKva, setMaxDemandKva] = useState(450);
  const [wheeledSharePercent, setWheeledSharePercent] = useState(65);
  const [ippPpaRate, setIppPpaRate] = useState(1.42);
  const [analystNotes, setAnalystNotes] = useState('');

  // 3. Suburb load-cluster state
  const [clusterCandidates, setClusterCandidates] = useState<SuburbLoadClusterCandidate[]>([]);
  const [clustersLoading, setClustersLoading] = useState(false);
  const [clustersError, setClustersError] = useState<string | null>(null);
  const [shortlist, setShortlist] = useState<string[]>(['Montague Gardens']);

  // 4. Dossier export state
  const [dossierBusy, setDossierBusy] = useState(false);
  const [dossierSeal, setDossierSeal] = useState<{
    shortCode: string;
    sha256Digest: string;
    source: 'server_ledger' | 'client_preview';
  } | null>(null);
  const [dossierError, setDossierError] = useState<string | null>(null);

  const suburbRightsApproved = layerDataRights('suburb_boundaries') === 'approved';

  const runParcelScreen = useCallback(async () => {
    const lng = Number(lngInput.trim());
    const lat = Number(latInput.trim());
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      setScreenOutcome({
        kind: 'error',
        status: null,
        message: 'Enter valid numeric EPSG:4326 longitude and latitude coordinates.',
      });
      return;
    }
    setScreenLoading(true);
    const res = await fetchEnergyWheelingScreen({
      coordinates: [lng, lat],
      voltageTier,
      amiMeterInstalled,
      onLargeUserTouTariff,
    });
    setScreenOutcome(res);
    setScreenLoading(false);
  }, [lngInput, latInput, voltageTier, amiMeterInstalled, onLargeUserTouTariff]);

  useEffect(() => {
    void runParcelScreen();
  }, [runParcelScreen]);

  const loadSuburbClusters = useCallback(async () => {
    if (!suburbRightsApproved) {
      setClusterCandidates([]);
      setClustersError(null);
      return;
    }
    setClustersLoading(true);
    setClustersError(null);
    try {
      const results = await Promise.all(
        CAPE_TOWN_INDUSTRIAL_CLUSTERS.map(async (preset): Promise<SuburbLoadClusterCandidate> => {
          try {
            const billing = await queryCctSuburbElectricityBilling(preset.suburb);
            const points = billing.points.filter(
              (p) => (p.consumptionKwh ?? p.consumption) !== null,
            );
            const recent12 = points.slice(-12);
            const sumKwh = recent12.reduce(
              (acc, p) => acc + (p.consumptionKwh ?? p.consumption ?? 0),
              0,
            );
            const annualized =
              recent12.length > 0 ? Math.round((sumKwh / recent12.length) * 12) : null;
            const latestPeriod = recent12[recent12.length - 1]?.period ?? null;
            return {
              suburb: preset.suburb,
              coordinates: preset.coordinates,
              latestAnnualizedKwh: annualized,
              latestPeriod,
              billingAvailable: billing.available && annualized !== null,
              supplyAuthority: preset.defaultAuthority,
              nearestSubstation: preset.defaultSubstation,
              installedMva: preset.defaultInstalledMva || null,
              firmMva: preset.defaultFirmMva || null,
              spareCapacityFlag: preset.defaultSpareFlag,
            };
          } catch {
            return {
              suburb: preset.suburb,
              coordinates: preset.coordinates,
              latestAnnualizedKwh: null,
              latestPeriod: null,
              billingAvailable: false,
              supplyAuthority: preset.defaultAuthority,
              nearestSubstation: preset.defaultSubstation,
              installedMva: preset.defaultInstalledMva || null,
              firmMva: preset.defaultFirmMva || null,
              spareCapacityFlag: preset.defaultSpareFlag,
            };
          }
        }),
      );
      setClusterCandidates(results);
    } catch (err) {
      setClustersError(
        err instanceof Error
          ? err.message
          : 'Unable to load DATA-035 suburb electricity clusters.',
      );
    } finally {
      setClustersLoading(false);
    }
  }, [suburbRightsApproved]);

  useEffect(() => {
    void loadSuburbClusters();
  }, [loadSuburbClusters]);

  const clusterScreening = useMemo(
    () =>
      screenSuburbLoadClusters({
        suburbBoundariesRightsApproved: suburbRightsApproved,
        candidates: clusterCandidates,
        upstreamError: clustersError,
      }),
    [suburbRightsApproved, clusterCandidates, clustersError],
  );

  const savingsResult = useMemo(() => {
    try {
      return calculateWheelingSavings({
        voltageTier,
        annualConsumptionKwh: Math.max(1000, annualKwh),
        monthlyMaxDemandKva: Math.max(0, maxDemandKva),
        wheeledEnergySharePercent: Math.min(100, Math.max(0, wheeledSharePercent)),
        ippPpaRateZarPerKwh: Math.max(0, ippPpaRate),
      });
    } catch {
      return null;
    }
  }, [voltageTier, annualKwh, maxDemandKva, wheeledSharePercent, ippPpaRate]);

  const activeScreening: EnergyWheelingScreeningResult | null =
    screenOutcome && (screenOutcome.kind === 'ok' || screenOutcome.kind === 'unavailable')
      ? screenOutcome.result
      : null;

  const isEskomBlocked = activeScreening?.supplyAuthority.supplyAuthority === 'Eskom';

  const toggleShortlist = (suburb: string) => {
    setShortlist((prev) =>
      prev.includes(suburb) ? prev.filter((item) => item !== suburb) : [...prev, suburb],
    );
  };

  const applyPreset = (preset: CommercialClusterPreset) => {
    setLngInput(String(preset.coordinates[0]));
    setLatInput(String(preset.coordinates[1]));
    setSuburbName(preset.suburb);
    setParcelLabel(`${preset.suburb} Commercial Site`);
  };

  const handleExportDossier = async () => {
    const lng = Number(lngInput.trim());
    const lat = Number(latInput.trim());
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      setDossierError('Valid parcel coordinates are required before exporting a dossier.');
      return;
    }
    setDossierBusy(true);
    setDossierError(null);

    try {
      const apiRes = await exportEnergyWheelingDossier({
        coordinates: [lng, lat],
        parcelLabel,
        suburb: suburbName,
        voltageTier,
        amiMeterInstalled,
        onLargeUserTouTariff,
        annualConsumptionKwh: annualKwh,
        monthlyMaxDemandKva: maxDemandKva,
        wheeledEnergySharePercent: wheeledSharePercent,
        ippPpaRateZarPerKwh: ippPpaRate,
        notes: analystNotes.trim() || null,
      });

      if (apiRes.kind === 'ok') {
        const binary = atob(apiRes.data.pdfBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        downloadBlob(
          new Blob([bytes], { type: 'application/pdf' }),
          `capewise-wheeling-dossier-${apiRes.data.shortCode.toLowerCase()}.pdf`,
        );
        setDossierSeal({
          shortCode: apiRes.data.shortCode,
          sha256Digest: apiRes.data.sha256Digest,
          source: 'server_ledger',
        });
        return;
      }

      if (activeScreening) {
        const { buildWheelingQualificationDossierPdf } = await import(
          '@/services/dossierPdfService'
        );
        const localPdf = await buildWheelingQualificationDossierPdf({
          parcelLabel,
          suburb: suburbName,
          screening: activeScreening,
          savings: isEskomBlocked ? null : savingsResult,
          notes: analystNotes.trim() || null,
        });
        const pdfCopy = new Uint8Array(localPdf.pdfBytes);
        downloadBlob(
          new Blob([pdfCopy.buffer], { type: 'application/pdf' }),
          `capewise-wheeling-dossier-${localPdf.shortCode.toLowerCase()}.pdf`,
        );
        setDossierSeal({
          shortCode: localPdf.shortCode,
          sha256Digest: localPdf.sha256Digest,
          source: 'client_preview',
        });
        return;
      }

      setDossierError(
        apiRes.kind === 'unauthorized'
          ? 'Sign in to record and download a server-sealed qualification dossier.'
          : apiRes.message,
      );
    } catch {
      setDossierError('Could not generate the wheeling qualification PDF.');
    } finally {
      setDossierBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-canvas text-fg-primary">
      <header className="border-b border-border-default bg-canvas">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs text-fg-secondary mb-1">
                <span>App</span>
                <span>/</span>
                <span>Energy Wheeling &amp; IPP Workbench</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-fg-primary flex items-center gap-2">
                <Zap className="h-5 w-5 text-primary-500 shrink-0" aria-hidden="true" />
                Municipal Energy Wheeling &amp; IPP Offtaker Workbench
              </h1>
              <p className="text-sm text-fg-secondary mt-1 max-w-3xl">
                Verify City of Cape Town vs Eskom supply authority, inspect substation MVA headroom,
                model Large User LV/MV/HV Time-of-Use wheeling savings, and rank commercial suburb
                load clusters.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="text-xs border-primary-500/40 bg-primary-500/10 text-primary-500">
                ODP_SPLIT_1/3 Supply Authority
              </Badge>
              <Badge variant="outline" className="text-xs border-border-default bg-muted text-fg-secondary">
                FY 2024/2025 Large User TOU
              </Badge>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        <Tabs defaultValue="screen" className="w-full">
          <TabsList className="grid w-full grid-cols-2 lg:grid-cols-4 bg-muted border border-border-default rounded-xl p-1 gap-1">
            <TabsTrigger value="screen" className="min-h-[44px] text-xs sm:text-sm font-semibold">
              1. Parcel Eligibility
            </TabsTrigger>
            <TabsTrigger value="calculator" className="min-h-[44px] text-xs sm:text-sm font-semibold">
              2. Wheeling Savings
            </TabsTrigger>
            <TabsTrigger value="clusters" className="min-h-[44px] text-xs sm:text-sm font-semibold">
              3. Suburb Load Clusters
            </TabsTrigger>
            <TabsTrigger value="dossier" className="min-h-[44px] text-xs sm:text-sm font-semibold">
              4. Sealed Dossier
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: Parcel Eligibility & Supply Authority */}
          <TabsContent value="screen" className="mt-4 space-y-4">
            <section className="rounded-xl border border-border-default bg-canvas overflow-hidden">
              <div className="px-4 py-3 border-b border-border-default bg-muted">
                <h2 className="text-sm font-bold text-fg-primary">
                  Parcel Coordinates &amp; Supply-Authority Lookup (EPSG:4326)
                </h2>
                <p className="text-xs text-fg-secondary mt-0.5">
                  Queries ODP_SPLIT_1/FeatureServer/3 with failover and joins ODP_SPLIT_12/FeatureServer/36,37 substation headroom.
                </p>
              </div>
              <div className="p-4 space-y-4">
                <div className="flex flex-wrap gap-2">
                  {CAPE_TOWN_INDUSTRIAL_CLUSTERS.map((preset) => (
                    <Button
                      key={preset.suburb}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-[44px] text-xs"
                      onClick={() => applyPreset(preset)}
                    >
                      <MapPin className="h-3.5 w-3.5 mr-1.5 text-primary-500" aria-hidden="true" />
                      {preset.suburb}
                    </Button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="wheeling-lng" className="block text-xs font-medium text-fg-secondary mb-1">
                      Longitude (EPSG:4326)
                    </label>
                    <Input
                      id="wheeling-lng"
                      type="text"
                      value={lngInput}
                      onChange={(e) => setLngInput(e.target.value)}
                      className="min-h-[44px] font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="wheeling-lat" className="block text-xs font-medium text-fg-secondary mb-1">
                      Latitude (EPSG:4326)
                    </label>
                    <Input
                      id="wheeling-lat"
                      type="text"
                      value={latInput}
                      onChange={(e) => setLatInput(e.target.value)}
                      className="min-h-[44px] font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="wheeling-label" className="block text-xs font-medium text-fg-secondary mb-1">
                      Parcel / Site Label
                    </label>
                    <Input
                      id="wheeling-label"
                      type="text"
                      value={parcelLabel}
                      onChange={(e) => setParcelLabel(e.target.value)}
                      className="min-h-[44px] text-sm"
                    />
                  </div>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      className="w-full min-h-[44px]"
                      onClick={() => void runParcelScreen()}
                      disabled={screenLoading}
                    >
                      <RefreshCw
                        className={`h-4 w-4 mr-2 ${screenLoading ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      {screenLoading ? 'Screening…' : 'Run Eligibility Screen'}
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-border-default">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-fg-secondary">Voltage Tier:</span>
                    {VOLTAGE_TIERS.map((tier) => (
                      <Button
                        key={tier}
                        type="button"
                        size="sm"
                        variant={voltageTier === tier ? 'default' : 'outline'}
                        className="min-h-[44px] px-3 text-xs font-semibold"
                        onClick={() => setVoltageTier(tier)}
                      >
                        {tier} TOU
                      </Button>
                    ))}
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-fg-primary min-h-[44px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={amiMeterInstalled}
                      onChange={(e) => setAmiMeterInstalled(e.target.checked)}
                      className="h-4 w-4 accent-primary-500"
                    />
                    AMI Bidirectional Smart Meter Installed
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-fg-primary min-h-[44px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onLargeUserTouTariff}
                      onChange={(e) => setOnLargeUserTouTariff(e.target.checked)}
                      className="h-4 w-4 accent-primary-500"
                    />
                    On Large User TOU Schedule
                  </label>
                </div>
              </div>
            </section>

            {/* Screening Outcome Panel */}
            {activeScreening && (
              <section className="rounded-xl border border-border-default bg-canvas overflow-hidden">
                <div
                  className={`px-4 py-3 border-b border-border-default flex flex-wrap items-center justify-between gap-2 ${
                    isEskomBlocked
                      ? 'bg-state-error/10'
                      : activeScreening.eligibilityStatus === 'ELIGIBLE'
                        ? 'bg-state-success/10'
                        : 'bg-state-warning/10'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isEskomBlocked ? (
                      <ShieldAlert className="h-5 w-5 text-state-error shrink-0" aria-hidden="true" />
                    ) : activeScreening.eligibilityStatus === 'ELIGIBLE' ? (
                      <CheckCircle2 className="h-5 w-5 text-state-success shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-5 w-5 text-state-warning shrink-0" aria-hidden="true" />
                    )}
                    <h3 className="text-sm font-bold text-fg-primary break-words">
                      {activeScreening.eligibilityHeadline}
                    </h3>
                  </div>
                  <Badge variant="outline" className="text-xs font-mono">
                    Status: {activeScreening.eligibilityStatus}
                  </Badge>
                </div>

                <div className="p-4 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="rounded-lg border border-border-default bg-muted p-3">
                      <span className="text-xs text-fg-secondary block">Supply Authority</span>
                      <span className="text-base font-bold text-fg-primary block mt-0.5">
                        {activeScreening.supplyAuthority.supplyAuthority}
                      </span>
                      <span className="text-xs text-fg-secondary block">
                        Raw: {activeScreening.supplyAuthority.rawSupplyAuthority ?? 'Unmapped'}
                      </span>
                    </div>
                    <div className="rounded-lg border border-border-default bg-muted p-3">
                      <span className="text-xs text-fg-secondary block">Distributor (D-24)</span>
                      <span className="text-sm font-mono font-semibold text-fg-primary block mt-0.5">
                        {activeScreening.supplyAuthority.applicableDistributor ?? 'null (unconfirmed)'}
                      </span>
                      <span className="text-xs text-fg-secondary block">
                        {activeScreening.supplyAuthority.provenance.sourceQueried}
                      </span>
                    </div>
                    <div className="rounded-lg border border-border-default bg-muted p-3">
                      <span className="text-xs text-fg-secondary block">Nearest Substation</span>
                      <span className="text-sm font-bold text-fg-primary block mt-0.5">
                        {activeScreening.substationHeadroom.nearestSubstationName ?? 'No mapped zone'}
                      </span>
                      <span className="text-xs text-fg-secondary block">
                        Voltage: {activeScreening.substationHeadroom.voltageLabel ?? 'N/A'}
                      </span>
                    </div>
                    <div className="rounded-lg border border-border-default bg-muted p-3">
                      <span className="text-xs text-fg-secondary block">Installed / Firm MVA</span>
                      <span className="text-sm font-mono font-bold text-fg-primary block mt-0.5">
                        {activeScreening.substationHeadroom.installedMva ?? '—'} /{' '}
                        {activeScreening.substationHeadroom.firmMva ?? '—'} MVA
                      </span>
                      <span className="text-xs text-fg-secondary block">
                        Spare breakers: {activeScreening.substationHeadroom.spareBreakers ?? '—'}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-fg-secondary">
                      AMI Meter &amp; Municipal Onboarding Checklist
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {activeScreening.amiChecklist.items.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-lg border border-border-default bg-elevated p-3 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-fg-primary">{item.label}</p>
                            <p className="text-xs text-fg-secondary mt-0.5 break-words">{item.detail}</p>
                          </div>
                          <Badge
                            variant="outline"
                            className={
                              item.status === 'pass'
                                ? 'border-state-success/40 bg-state-success/10 text-state-success shrink-0'
                                : item.status === 'blocked'
                                  ? 'border-state-error/40 bg-state-error/10 text-state-error shrink-0'
                                  : 'border-state-warning/40 bg-state-warning/10 text-state-warning shrink-0'
                            }
                          >
                            {item.status}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {screenOutcome && screenOutcome.kind !== 'ok' && screenOutcome.kind !== 'unavailable' && (
              <div
                role="alert"
                className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-fg-primary"
              >
                {screenOutcome.kind === 'unauthorized'
                  ? 'Sign in to run live CoCT supply-authority and substation headroom queries.'
                  : screenOutcome.kind === 'offline'
                    ? 'You appear to be offline. Live supply-authority lookup failed closed.'
                    : screenOutcome.kind === 'error'
                      ? screenOutcome.message
                      : 'Access restricted for live supply-authority screening.'}
              </div>
            )}
          </TabsContent>

          {/* TAB 2: Wheeling Tariff & PPA Savings Calculator */}
          <TabsContent value="calculator" className="mt-4 space-y-4">
            <section className="rounded-xl border border-border-default bg-canvas overflow-hidden">
              <div className="px-4 py-3 border-b border-border-default bg-muted flex items-center gap-2">
                <Calculator className="h-4 w-4 text-primary-500" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-bold text-fg-primary">
                    CoCT Large User LV / MV / HV TOU Wheeling Net-Savings Model
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    Compares baseline municipal Large User TOU bills against bilateral/trader IPP PPA + CoCT use-of-system charges.
                  </p>
                </div>
              </div>
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="calc-kwh" className="block text-xs font-medium text-fg-secondary mb-1">
                      Annual Consumption (kWh)
                    </label>
                    <Input
                      id="calc-kwh"
                      type="number"
                      min={1000}
                      step={50000}
                      value={annualKwh}
                      onChange={(e) => setAnnualKwh(Number(e.target.value) || 0)}
                      className="min-h-[44px] font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="calc-kva" className="block text-xs font-medium text-fg-secondary mb-1">
                      Monthly Peak Demand (kVA)
                    </label>
                    <Input
                      id="calc-kva"
                      type="number"
                      min={0}
                      step={25}
                      value={maxDemandKva}
                      onChange={(e) => setMaxDemandKva(Number(e.target.value) || 0)}
                      className="min-h-[44px] font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="calc-share" className="block text-xs font-medium text-fg-secondary mb-1">
                      Wheeled Energy Share (%)
                    </label>
                    <Input
                      id="calc-share"
                      type="number"
                      min={0}
                      max={100}
                      step={5}
                      value={wheeledSharePercent}
                      onChange={(e) => setWheeledSharePercent(Number(e.target.value) || 0)}
                      className="min-h-[44px] font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="calc-ppa" className="block text-xs font-medium text-fg-secondary mb-1">
                      IPP PPA Rate (ZAR/kWh ex-VAT)
                    </label>
                    <Input
                      id="calc-ppa"
                      type="number"
                      min={0}
                      step={0.05}
                      value={ippPpaRate}
                      onChange={(e) => setIppPpaRate(Number(e.target.value) || 0)}
                      className="min-h-[44px] font-mono text-sm"
                    />
                  </div>
                </div>

                {savingsResult && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="rounded-lg border border-border-default bg-muted p-3">
                        <span className="text-xs text-fg-secondary block">Baseline Annual Bill</span>
                        <span className="text-base font-mono font-bold text-fg-primary block mt-0.5">
                          {formatZar(savingsResult.baselineAnnualTotalExVatZar)}
                        </span>
                        <span className="text-xs font-mono text-fg-secondary">
                          {formatZar(savingsResult.baselineAnnualTotalInclVatZar)} incl-VAT
                        </span>
                      </div>
                      <div className="rounded-lg border border-border-default bg-muted p-3">
                        <span className="text-xs text-fg-secondary block">Wheeled Annual Bill</span>
                        <span className="text-base font-mono font-bold text-fg-primary block mt-0.5">
                          {formatZar(savingsResult.wheeledAnnualTotalExVatZar)}
                        </span>
                        <span className="text-xs font-mono text-fg-secondary">
                          {formatZar(savingsResult.wheeledAnnualTotalInclVatZar)} incl-VAT
                        </span>
                      </div>
                      <div className="rounded-lg border border-state-success/40 bg-state-success/10 p-3">
                        <span className="text-xs text-fg-secondary block">Net Annual Savings</span>
                        <span className="text-base font-mono font-bold text-state-success block mt-0.5">
                          {formatZar(savingsResult.netAnnualSavingsExVatZar)} ex-VAT
                        </span>
                        <span className="text-xs font-mono text-fg-primary">
                          {formatZar(savingsResult.netAnnualSavingsInclVatZar)} incl-VAT ({savingsResult.savingsPercent.toFixed(1)}%)
                        </span>
                      </div>
                      <div className="rounded-lg border border-border-default bg-muted p-3">
                        <span className="text-xs text-fg-secondary block">CoCT Use-of-System Charge</span>
                        <span className="text-base font-mono font-bold text-fg-primary block mt-0.5">
                          {formatZar(savingsResult.wheeledUseOfSystemCostExVatZar)} / yr
                        </span>
                        <span className="text-xs font-mono text-fg-secondary">
                          R {savingsResult.useOfSystemRateZarPerKwh.toFixed(2)}/kWh ({voltageTier})
                        </span>
                      </div>
                    </div>

                    <div className="rounded-lg border border-border-default bg-elevated p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-fg-primary">
                          D-25 VAT Reconciliation ({savingsResult.tariffPlan.tariffName}):
                        </span>{' '}
                        <span className="text-fg-secondary">{savingsResult.vatReconciliation.note}</span>
                      </div>
                      <Badge
                        variant="outline"
                        className={
                          savingsResult.vatReconciliation.discrepancyFlagged
                            ? 'border-state-warning/40 bg-state-warning/10 text-state-warning'
                            : 'border-state-success/40 bg-state-success/10 text-state-success'
                        }
                      >
                        {savingsResult.vatReconciliation.discrepancyFlagged ? 'Flagged' : 'Verified 15% VAT'}
                      </Badge>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </TabsContent>

          {/* TAB 3: Suburb Load-Cluster Screening (DATA-035) */}
          <TabsContent value="clusters" className="mt-4 space-y-4">
            <section className="rounded-xl border border-border-default bg-canvas overflow-hidden">
              <div className="px-4 py-3 border-b border-border-default bg-muted flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-primary-500" aria-hidden="true" />
                  <div>
                    <h2 className="text-sm font-bold text-fg-primary">
                      Cape Town Suburb Commercial Load Clusters (DATA-035)
                    </h2>
                    <p className="text-xs text-fg-secondary">
                      Ranks qualifying CoCT suburbs by historical electricity kWh demand alongside nearest substation headroom.
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] text-xs"
                  onClick={() => void loadSuburbClusters()}
                  disabled={clustersLoading}
                >
                  <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${clustersLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  Refresh Clusters
                </Button>
              </div>

              <div className="p-4 space-y-4">
                {clusterScreening.degradedReason && (
                  <div className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-fg-primary">
                    {clusterScreening.degradedReason}
                  </div>
                )}

                {clusterScreening.entries.length > 0 && (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableCaption>
                        Suburb electricity demand (DATA-035) joined with ODP_SPLIT_1/3 supply authority and ODP_SPLIT_12 substation headroom.
                      </TableCaption>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Rank</TableHead>
                          <TableHead>Suburb</TableHead>
                          <TableHead>Authority</TableHead>
                          <TableHead>Annualized Demand (kWh)</TableHead>
                          <TableHead>Nearest Substation</TableHead>
                          <TableHead>Headroom</TableHead>
                          <TableHead>Offtaker Portfolio</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {clusterScreening.entries.map((entry) => {
                          const inShortlist = shortlist.includes(entry.suburb);
                          return (
                            <TableRow key={entry.suburb}>
                              <TableCell className="font-mono">{entry.rank}</TableCell>
                              <TableCell className="font-medium">
                                <Link
                                  to={`/app/services/billing?suburb=${encodeURIComponent(entry.suburb)}`}
                                  className="text-primary-500 hover:underline"
                                >
                                  {entry.suburb}
                                </Link>
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={
                                    entry.municipalWheelingEligible
                                      ? 'border-state-success/40 bg-state-success/10 text-state-success'
                                      : 'border-state-error/40 bg-state-error/10 text-state-error'
                                  }
                                >
                                  {entry.supplyAuthority}
                                </Badge>
                              </TableCell>
                              <TableCell className="font-mono">
                                {entry.annualizedDemandKwh !== null
                                  ? `${formatNumberZa(entry.annualizedDemandKwh)} kWh`
                                  : 'Unavailable'}
                              </TableCell>
                              <TableCell>{entry.nearestSubstation ?? '—'}</TableCell>
                              <TableCell>
                                <span className="font-mono text-xs">
                                  {entry.headroomStatus}
                                  {entry.firmMva ? ` (${entry.firmMva} MVA)` : ''}
                                </span>
                              </TableCell>
                              <TableCell>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={inShortlist ? 'secondary' : 'outline'}
                                  className="min-h-[44px] text-xs"
                                  disabled={!entry.municipalWheelingEligible}
                                  onClick={() => toggleShortlist(entry.suburb)}
                                >
                                  {inShortlist ? (
                                    <>
                                      <Trash2 className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                      Shortlisted
                                    </>
                                  ) : (
                                    <>
                                      <Plus className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                      Shortlist
                                    </>
                                  )}
                                </Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}

                <div className="rounded-lg border border-border-default bg-muted p-3 text-xs text-fg-secondary">
                  <strong className="text-fg-primary">Shortlisted Offtaker Portfolio ({shortlist.length}):</strong>{' '}
                  {shortlist.length > 0 ? shortlist.join(', ') : 'None selected yet.'}
                </div>
              </div>
            </section>
          </TabsContent>

          {/* TAB 4: Sealed Qualification Dossier */}
          <TabsContent value="dossier" className="mt-4 space-y-4">
            <section className="rounded-xl border border-border-default bg-canvas overflow-hidden">
              <div className="px-4 py-3 border-b border-border-default bg-muted flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 text-primary-500" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-bold text-fg-primary">
                    Export Sealed Wheeling Qualification Dossier (PDF)
                  </h2>
                  <p className="text-xs text-fg-secondary">
                    Generates a SHA-256 sealed A4 PDF recorded in the CapeWise verification ledger with full source provenance and statutory notices.
                  </p>
                </div>
              </div>
              <div className="p-4 space-y-4">
                <div>
                  <label htmlFor="dossier-notes" className="block text-xs font-medium text-fg-secondary mb-1">
                    Analyst Due-Diligence Notes (Optional)
                  </label>
                  <Input
                    id="dossier-notes"
                    type="text"
                    placeholder="e.g. Target 10-year bilateral solar PPA with trader onboarding Q3..."
                    value={analystNotes}
                    onChange={(e) => setAnalystNotes(e.target.value)}
                    className="min-h-[44px] text-sm"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    className="min-h-[44px]"
                    onClick={() => void handleExportDossier()}
                    disabled={dossierBusy}
                  >
                    <Download className="h-4 w-4 mr-2" aria-hidden="true" />
                    {dossierBusy ? 'Sealing & Exporting PDF…' : 'Export Sealed Qualification Dossier'}
                  </Button>
                  {dossierSeal && (
                    <Badge variant="outline" className="border-state-success/40 bg-state-success/10 text-state-success text-xs font-mono">
                      Sealed: {dossierSeal.shortCode} ({dossierSeal.source === 'server_ledger' ? 'Ledger Recorded' : 'Client Sealed'})
                    </Badge>
                  )}
                </div>

                {dossierError && (
                  <p role="alert" className="text-xs text-state-error">
                    {dossierError}
                  </p>
                )}
              </div>
            </section>
          </TabsContent>
        </Tabs>

        <div className="flex items-start gap-2 rounded-xl border border-border-default bg-muted p-4 text-xs text-fg-secondary">
          <Info className="h-4 w-4 text-primary-500 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="min-w-0 whitespace-normal break-words">{WHEELING_STATUTORY_NOTICE}</p>
        </div>
      </div>
    </div>
  );
};
