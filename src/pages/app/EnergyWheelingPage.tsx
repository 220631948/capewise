/**
 * ============================================================
 * FILE: src/pages/app/EnergyWheelingPage.tsx
 * PURPOSE:
 *   Authenticated route-level workbench for /app/energy-wheeling.
 *   Enables energy traders, IPPs, and commercial buyers to screen Cape Town
 *   parcels for City of Cape Town municipal electricity wheeling, model
 *   Large User LV/MV/HV Time-of-Use net savings with VAT reconciliation,
 *   rank Cape Town suburbs by historical kWh demand alongside substation
 *   headroom, shortlist offtaker portfolios, and export sealed PDF dossiers.
 *
 * RESPONSIBILITIES:
 *   - Screen any valid Cape Town EPSG:4326 [lng, lat] parcel via
 *     GET /api/infrastructure/energy-wheeling (blocking Eskom direct supply
 *     and failing closed on upstream outages)
 *   - Compute deterministic Large User LV/MV/HV TOU wheeling net savings
 *     with ex-VAT, incl-VAT, and VAT reconciliation checks
 *   - Rank qualifying CoCT suburbs by historical electricity kWh demand
 *     (fail-closed when suburb_boundaries rights are unapproved or upstream fails)
 *   - Allow shortlisting suburbs/parcels into an offtaker portfolio
 *   - Export cryptographically sealed PDF wheeling qualification dossiers
 *     recorded in the server verification ledger
 *
 * ARCHITECTURE ROLE:
 *   Authenticated route-level page at /app/energy-wheeling, registered in
 *   src/config/appRouteTable.ts, src/config/routeManifest.ts,
 *   src/config/appRouteTitles.ts, route_inventory.json, and src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - EnergyWheelingPage (named export)
 *   - Parcel Screening tab
 *   - Wheeling Tariff & Savings Calculator tab
 *   - Suburb Load Clusters & Offtaker Portfolio tab
 *
 * DEPENDENCIES:
 *   - react, react-router (useSearchParams), lucide-react
 *   - @/services/infrastructure/energyWheelingService
 *   - @/services/infrastructure/energyWheelingClient
 *   - @/source_connectors/cctOpenDataClient (queryCctSuburbElectricityBilling)
 *   - @/registry/mapLayerRegistry (layerDataRights)
 *   - @/components/ui, @/utils/formatters, @/utils/blobDownload
 *
 * DATA FLOW:
 *   Input: User coordinates, ERF/suburb metadata, Large User TOU / PPA inputs
 *   Output: Eligibility verdict, deterministic savings table, ranked suburb
 *     load clusters, and sealed PDF dossier download
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 *
 * AI AGENT NOTES:
 *   - Uses surface-50..900, primary-*, state-* tokens only; min-h-[44px] targets.
 *   - Never place internal governance markers or dataset IDs in user-facing text.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  AlertTriangle,
  Building2,
  Calculator,
  CheckCircle2,
  Download,
  FileCheck2,
  Info,
  Loader2,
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import {
  calculateWheelingTariffSavings,
  ENERGY_WHEELING_STATUTORY_NOTICE,
  formatSubstationCapacityStatus,
  rankSuburbLoadClusters,
} from '@/services/infrastructure/energyWheelingService';
import {
  exportWheelingQualificationDossier,
  fetchEnergyWheelingScreening,
  type EnergyWheelingFetchOutcome,
} from '@/services/infrastructure/energyWheelingClient';
import { queryCctSuburbElectricityBilling } from '@/source_connectors/cctOpenDataClient';
import { layerDataRights } from '@/registry/mapLayerRegistry';
import { formatNumberZa, formatZar } from '@/utils/formatters';
import { downloadBlob } from '@/utils/blobDownload';
import type {
  EnergyWheelingScreeningResult,
  SuburbLoadClusterInput,
  SuburbLoadClusterRecord,
} from '@/types/energyWheeling';
import type { LargeUserVoltageLevel } from '@/types/solarDispatch';
import { cn } from '@/lib/utils';

interface CommercialClusterPreset {
  suburb: string;
  coordinates: [number, number];
  defaultSubstation: string;
  indicativeHeadroomMva: number | null;
  spareBreakers: number | null;
}

const CAPE_TOWN_INDUSTRIAL_PRESETS: readonly CommercialClusterPreset[] = [
  {
    suburb: 'Montague Gardens',
    coordinates: [18.5162, -33.8758],
    defaultSubstation: 'Montague Gardens Main',
    indicativeHeadroomMva: 18.5,
    spareBreakers: 3,
  },
  {
    suburb: 'Epping Industria',
    coordinates: [18.5458, -33.9278],
    defaultSubstation: 'Epping Switching Station',
    indicativeHeadroomMva: 24.0,
    spareBreakers: 4,
  },
  {
    suburb: 'Paarden Eiland',
    coordinates: [18.4725, -33.9145],
    defaultSubstation: 'Paarden Eiland Main',
    indicativeHeadroomMva: 14.2,
    spareBreakers: 2,
  },
  {
    suburb: 'Airport Industria',
    coordinates: [18.5872, -33.9648],
    defaultSubstation: 'Airport Main Substation',
    indicativeHeadroomMva: 16.0,
    spareBreakers: 2,
  },
  {
    suburb: 'Bellville South',
    coordinates: [18.6478, -33.9235],
    defaultSubstation: 'Bellville South Main',
    indicativeHeadroomMva: 11.4,
    spareBreakers: 1,
  },
  {
    suburb: 'Century City',
    coordinates: [18.5114, -33.8925],
    defaultSubstation: 'Century City Main',
    indicativeHeadroomMva: 9.8,
    spareBreakers: 2,
  },
];

interface OfftakerShortlistItem {
  id: string;
  label: string;
  suburb: string;
  coordinates: [number, number];
  estimatedAnnualKwh: number | null;
  supplyAuthority: string;
}

function eligibilityBadgeClass(status: EnergyWheelingScreeningResult['eligibilityStatus']): string {
  switch (status) {
    case 'PASS':
      return 'bg-state-success/10 text-state-success border-state-success/30';
    case 'CONDITIONAL':
      return 'bg-state-warning/10 text-state-warning border-state-warning/30';
    case 'INELIGIBLE':
      return 'bg-state-error/10 text-state-error border-state-error/30';
    default:
      return 'bg-muted text-fg-secondary border-border-control';
  }
}

function checklistStatusBadge(status: 'met' | 'action_required' | 'blocked' | 'unverified'): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'met':
      return {
        label: 'Met',
        className: 'bg-state-success/10 text-state-success border-state-success/30',
      };
    case 'action_required':
      return {
        label: 'Action Required',
        className: 'bg-state-warning/10 text-state-warning border-state-warning/30',
      };
    case 'blocked':
      return {
        label: 'Blocked',
        className: 'bg-state-error/10 text-state-error border-state-error/30',
      };
    default:
      return {
        label: 'Unverified',
        className: 'bg-muted text-fg-secondary border-border-control',
      };
  }
}

export function EnergyWheelingPage() {
  useRouteMeta({ title: 'Energy Wheeling & IPP Workbench — CapeWise GIS' });

  const [searchParams] = useSearchParams();
  const initialLng = searchParams.get('lng') ?? '18.5162';
  const initialLat = searchParams.get('lat') ?? '-33.8758';
  const initialErf = searchParams.get('erf') ?? '14820';
  const initialSuburb = searchParams.get('suburb') ?? 'Montague Gardens';

  // Parcel screening inputs
  const [lngInput, setLngInput] = useState(initialLng);
  const [latInput, setLatInput] = useState(initialLat);
  const [erfInput, setErfInput] = useState(initialErf);
  const [suburbInput, setSuburbInput] = useState(initialSuburb);
  const [hasAmiMeter, setHasAmiMeter] = useState<boolean>(false);

  // Screening result state
  const [screeningLoading, setScreeningLoading] = useState(false);
  const [screeningOutcome, setScreeningOutcome] = useState<EnergyWheelingFetchOutcome | null>(null);

  // Large User TOU calculator inputs
  const [voltageLevel, setVoltageLevel] = useState<LargeUserVoltageLevel>('MV');
  const [annualMwh, setAnnualMwh] = useState<number>(3600);
  const [notifiedMaxDemandKva, setNotifiedMaxDemandKva] = useState<number>(850);
  const [ppaRateZar, setPpaRateZar] = useState<number>(1.38);
  const [wheeledSharePercent, setWheeledSharePercent] = useState<number>(70);

  // Sealed dossier export state
  const [exportingDossier, setExportingDossier] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastSealedDossier, setLastSealedDossier] = useState<{
    shortCode: string | null;
    sha256Digest: string | null;
    filename: string;
  } | null>(null);

  // Suburb load-cluster state
  const [clustersLoading, setClustersLoading] = useState(false);
  const [clusters, setClusters] = useState<SuburbLoadClusterRecord[]>([]);
  const [clustersError, setClustersError] = useState<string | null>(null);
  const [shortlist, setShortlist] = useState<OfftakerShortlistItem[]>([]);

  const suburbBoundariesRights = layerDataRights('suburb_boundaries');
  const suburbBoundariesApproved = suburbBoundariesRights === 'approved';

  const parsedCoords = useMemo<[number, number] | null>(() => {
    const lng = Number(lngInput.trim());
    const lat = Number(latInput.trim());
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    if (Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4) return null;
    return [lng, lat];
  }, [lngInput, latInput]);

  const runParcelScreening = useCallback(
    async (coordsOverride?: [number, number]) => {
      const targetCoords = coordsOverride ?? parsedCoords;
      if (!targetCoords) {
        setScreeningOutcome({
          kind: 'error',
          status: 400,
          message: 'Enter valid Cape Town longitude and latitude coordinates outside [0, 0].',
        });
        return;
      }

      setScreeningLoading(true);
      const result = await fetchEnergyWheelingScreening({
        coordinates: targetCoords,
        notifiedMaxDemandKva,
        hasAmiMeter,
      });
      setScreeningOutcome(result);
      if (result.kind === 'ok' && result.result.recommendedVoltageLevel) {
        setVoltageLevel(result.result.recommendedVoltageLevel);
      }
      setScreeningLoading(false);
    },
    [parsedCoords, notifiedMaxDemandKva, hasAmiMeter],
  );

  useEffect(() => {
    void runParcelScreening();
  }, [runParcelScreening]);

  const savingsResult = useMemo(() => {
    try {
      return calculateWheelingTariffSavings({
        voltageLevel,
        annualConsumptionKwh: Math.max(1000, annualMwh * 1000),
        notifiedMaxDemandKva: Math.max(0, notifiedMaxDemandKva),
        ppaRateZarPerKwhExVat: Math.max(0, ppaRateZar),
        wheeledSharePercent: Math.min(100, Math.max(0, wheeledSharePercent)),
      });
    } catch {
      return null;
    }
  }, [voltageLevel, annualMwh, notifiedMaxDemandKva, ppaRateZar, wheeledSharePercent]);

  const loadSuburbClusters = useCallback(async () => {
    if (!suburbBoundariesApproved) {
      setClusters([]);
      setClustersError(null);
      return;
    }

    setClustersLoading(true);
    setClustersError(null);
    try {
      const rows = await Promise.all(
        CAPE_TOWN_INDUSTRIAL_PRESETS.map(async (preset): Promise<SuburbLoadClusterInput> => {
          const [billing, screening] = await Promise.all([
            queryCctSuburbElectricityBilling(preset.suburb).catch(() => ({
              suburb: preset.suburb,
              service: 'electricity' as const,
              unit: 'kWh' as const,
              available: false,
              points: [],
              retrievedAt: new Date().toISOString(),
            })),
            fetchEnergyWheelingScreening({ coordinates: preset.coordinates }),
          ]);

          const recent12 = billing.points.slice(-12);
          const validKwh = recent12
            .map((pt) => pt.consumption)
            .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
          const validZar = recent12
            .map((pt) => pt.billedZar)
            .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

          const annualisedKwh =
            validKwh.length > 0
              ? Math.round((validKwh.reduce((a, b) => a + b, 0) / validKwh.length) * 12)
              : null;
          const annualisedBilledZar =
            validZar.length > 0
              ? Math.round((validZar.reduce((a, b) => a + b, 0) / validZar.length) * 12)
              : null;

          const liveScreening = screening.kind === 'ok' ? screening.result : null;
          return {
            suburb: preset.suburb,
            coordinates: preset.coordinates,
            annualisedKwh,
            annualisedBilledZar,
            monthsAvailable: validKwh.length,
            billingAvailable: billing.available && validKwh.length > 0,
            supplyAuthority: liveScreening?.supplyAuthority.supplyAuthority ?? 'UNKNOWN',
            nearestSubstationName:
              liveScreening?.substationHeadroom.nearestSubstationName ?? preset.defaultSubstation,
            capacityStatus:
              liveScreening?.substationHeadroom.capacityStatus ?? 'UNRECORDED',
            spareBreakers: liveScreening?.substationHeadroom.spareBreakers ?? null,
          };
        }),
      );

      setClusters(rankSuburbLoadClusters(rows));
    } catch {
      setClustersError(
        'Unable to load suburb electricity billing clusters. Please retry when municipal services respond.',
      );
      setClusters([]);
    } finally {
      setClustersLoading(false);
    }
  }, [suburbBoundariesApproved]);

  const handleExportSealedDossier = useCallback(async () => {
    if (!parsedCoords) {
      setExportError('Enter valid Cape Town coordinates before exporting a dossier.');
      return;
    }
    setExportingDossier(true);
    setExportError(null);
    try {
      const response = await exportWheelingQualificationDossier({
        erfNumber: erfInput.trim() || 'Unspecified',
        suburb: suburbInput.trim() || 'Cape Town Metro',
        coordinates: parsedCoords,
        voltageLevel,
        annualConsumptionKwh: Math.max(1000, annualMwh * 1000),
        notifiedMaxDemandKva,
        ppaRateZarPerKwhExVat: ppaRateZar,
        wheeledSharePercent,
        hasAmiMeter,
      });

      const binary = atob(response.pdfBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'application/pdf' });
      downloadBlob(blob, response.filename);

      setLastSealedDossier({
        shortCode: response.shortCode,
        sha256Digest: response.sha256Digest,
        filename: response.filename,
      });
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'Unable to export sealed wheeling qualification dossier.',
      );
    } finally {
      setExportingDossier(false);
    }
  }, [
    parsedCoords,
    erfInput,
    suburbInput,
    voltageLevel,
    annualMwh,
    notifiedMaxDemandKva,
    ppaRateZar,
    wheeledSharePercent,
    hasAmiMeter,
  ]);

  const addToShortlist = useCallback((cluster: SuburbLoadClusterRecord) => {
    if (!cluster.coordinates) return;
    setShortlist((prev) => {
      if (prev.some((item) => item.suburb === cluster.suburb)) return prev;
      return [
        ...prev,
        {
          id: `suburb-${cluster.suburb.toLowerCase().replace(/\s+/g, '-')}`,
          label: `${cluster.suburb} Load Cluster`,
          suburb: cluster.suburb,
          coordinates: cluster.coordinates!,
          estimatedAnnualKwh: cluster.annualisedKwh,
          supplyAuthority: cluster.supplyAuthority,
        },
      ];
    });
  }, []);

  const removeFromShortlist = useCallback((id: string) => {
    setShortlist((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return (
    <div className="min-h-screen w-full bg-elevated text-fg-primary p-4 sm:p-6 lg:p-8 transition-colors">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Page Header */}
        <header className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 border-b border-border-subtle">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="p-2 rounded-lg bg-primary-500/10 text-primary-600">
                <Zap className="h-5 w-5" aria-hidden="true" />
              </span>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-fg-primary">
                Energy Wheeling &amp; IPP Offtaker Workbench
              </h1>
            </div>
            <p className="text-sm text-fg-secondary max-w-3xl">
              Screen Cape Town commercial and industrial parcels for City of Cape Town municipal
              electricity wheeling, verify supply-authority boundaries against Eskom direct-supply
              pockets, model Large User Time-of-Use savings, and export sealed qualification dossiers.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => void handleExportSealedDossier()}
              disabled={exportingDossier || !parsedCoords}
              className="min-h-[44px]"
            >
              {exportingDossier ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4 mr-2" aria-hidden="true" />
              )}
              Export Sealed Qualification Dossier (PDF)
            </Button>
          </div>
        </header>

        {exportError && (
          <div
            role="alert"
            className="rounded-xl border border-state-error/30 bg-state-error/10 p-4 text-sm text-fg-primary flex items-start gap-2.5"
          >
            <AlertTriangle className="h-4 w-4 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
            <span>{exportError}</span>
          </div>
        )}

        {lastSealedDossier && (
          <div
            role="status"
            className="rounded-xl border border-state-success/30 bg-state-success/10 p-4 text-sm text-fg-primary flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5">
              <FileCheck2 className="h-5 w-5 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold text-fg-primary">
                  Sealed Qualification Dossier Generated ({lastSealedDossier.filename})
                </p>
                <p className="text-xs text-fg-secondary font-mono">
                  Verification Seal: {lastSealedDossier.shortCode ?? 'Recorded'}
                  {lastSealedDossier.sha256Digest
                    ? ` · SHA-256: ${lastSealedDossier.sha256Digest.slice(0, 16)}…`
                    : ''}
                </p>
              </div>
            </div>
          </div>
        )}

        <Tabs defaultValue="screening" className="w-full">
          <TabsList className="grid w-full grid-cols-1 sm:grid-cols-3 bg-muted rounded-xl p-1 border border-border-subtle gap-1">
            <TabsTrigger value="screening" className="min-h-[44px] text-sm font-medium">
              <MapPin className="h-4 w-4 mr-2" aria-hidden="true" />
              Parcel Screening
            </TabsTrigger>
            <TabsTrigger value="calculator" className="min-h-[44px] text-sm font-medium">
              <Calculator className="h-4 w-4 mr-2" aria-hidden="true" />
              Large User TOU Calculator
            </TabsTrigger>
            <TabsTrigger
              value="clusters"
              className="min-h-[44px] text-sm font-medium"
              onClick={() => {
                if (clusters.length === 0 && !clustersLoading) {
                  void loadSuburbClusters();
                }
              }}
            >
              <Building2 className="h-4 w-4 mr-2" aria-hidden="true" />
              Suburb Load Clusters
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: PARCEL SCREENING */}
          <TabsContent value="screening" className="mt-6 space-y-6">
            <Card className="bg-elevated border-border-subtle">
              <CardHeader>
                <CardTitle className="text-base text-fg-primary">
                  Target Commercial Parcel Coordinates
                </CardTitle>
                <CardDescription className="text-xs text-fg-secondary">
                  Query live City of Cape Town Electricity Supply Authority boundaries and
                  substation capacity zones. Coordinates use WGS84 longitude and latitude.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="space-y-1.5 text-xs font-medium text-fg-secondary">
                    <label htmlFor="wheeling-erf-input" className="block">
                      Erf / Parcel Number
                    </label>
                    <Input
                      id="wheeling-erf-input"
                      value={erfInput}
                      onChange={(e) => setErfInput(e.target.value)}
                      placeholder="e.g. 14820"
                      className="min-h-[44px]"
                    />
                  </div>
                  <div className="space-y-1.5 text-xs font-medium text-fg-secondary">
                    <label htmlFor="wheeling-suburb-input" className="block">
                      Suburb
                    </label>
                    <Input
                      id="wheeling-suburb-input"
                      value={suburbInput}
                      onChange={(e) => setSuburbInput(e.target.value)}
                      placeholder="e.g. Montague Gardens"
                      className="min-h-[44px]"
                    />
                  </div>
                  <div className="space-y-1.5 text-xs font-medium text-fg-secondary">
                    <label htmlFor="wheeling-lng-input" className="block">
                      Longitude (EPSG:4326)
                    </label>
                    <Input
                      id="wheeling-lng-input"
                      value={lngInput}
                      onChange={(e) => setLngInput(e.target.value)}
                      placeholder="18.5162"
                      className="min-h-[44px] font-mono"
                    />
                  </div>
                  <div className="space-y-1.5 text-xs font-medium text-fg-secondary">
                    <label htmlFor="wheeling-lat-input" className="block">
                      Latitude (EPSG:4326)
                    </label>
                    <Input
                      id="wheeling-lat-input"
                      value={latInput}
                      onChange={(e) => setLatInput(e.target.value)}
                      placeholder="-33.8758"
                      className="min-h-[44px] font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <label className="inline-flex items-center gap-2 text-sm text-fg-primary min-h-[44px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hasAmiMeter}
                      onChange={(e) => setHasAmiMeter(e.target.checked)}
                      className="h-4 w-4 rounded border-border-control text-primary-600 focus-ring"
                    />
                    <span>Site already has a commissioned bi-directional AMI interval meter</span>
                  </label>

                  <Button
                    type="button"
                    onClick={() => void runParcelScreening()}
                    disabled={screeningLoading}
                    className="min-h-[44px]"
                  >
                    <RefreshCw
                      className={cn('h-4 w-4 mr-2', screeningLoading && 'animate-spin')}
                      aria-hidden="true"
                    />
                    Run Wheeling Screen
                  </Button>
                </div>
              </CardContent>
            </Card>

            {screeningLoading && (
              <Card className="bg-elevated border-border-subtle">
                <CardContent className="p-6 space-y-4" aria-busy="true">
                  <Skeleton className="h-7 w-1/2" />
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <Skeleton className="h-24 w-full" />
                    <Skeleton className="h-24 w-full" />
                    <Skeleton className="h-24 w-full" />
                  </div>
                </CardContent>
              </Card>
            )}

            {!screeningLoading &&
              (screeningOutcome?.kind === 'unavailable' ||
                screeningOutcome?.kind === 'error' ||
                screeningOutcome?.kind === 'offline' ||
                screeningOutcome?.kind === 'unauthorized' ||
                screeningOutcome?.kind === 'forbidden') && (
                <Card className="bg-elevated border-state-warning/40">
                  <CardContent className="p-6 flex items-start gap-3">
                    <AlertTriangle
                      className="h-5 w-5 text-state-warning shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <h2 className="text-base font-semibold text-fg-primary">
                        Live Screening Unavailable
                      </h2>
                      <p className="text-sm text-fg-secondary">
                        {screeningOutcome.kind === 'unauthorized'
                          ? 'Please sign in to query municipal electricity supply authority and substation layers.'
                          : screeningOutcome.kind === 'forbidden'
                            ? 'Your current workspace role does not permit this lookup.'
                            : screeningOutcome.kind === 'offline'
                              ? 'You are currently offline. Reconnect to run live municipal wheeling screening.'
                              : screeningOutcome.message}
                      </p>
                      <p className="text-xs text-fg-secondary">
                        Fail-closed policy active: no supply authority, capacity, or tariff figures
                        have been fabricated.
                      </p>
                    </div>
                  </CardContent>
                </Card>
              )}

            {!screeningLoading && screeningOutcome?.kind === 'ok' && (
              <div className="space-y-6">
                <Card className="bg-elevated border-border-subtle">
                  <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border-subtle">
                    <div>
                      <CardTitle className="text-base text-fg-primary">
                        {screeningOutcome.result.eligibilityHeadline}
                      </CardTitle>
                      <CardDescription className="text-xs text-fg-secondary">
                        Evaluated at {screeningOutcome.result.evaluatedAt.slice(0, 19).replace('T', ' ')} UTC
                      </CardDescription>
                    </div>
                    <Badge
                      variant="outline"
                      className={cn(
                        'text-xs font-semibold px-3 py-1',
                        eligibilityBadgeClass(screeningOutcome.result.eligibilityStatus),
                      )}
                    >
                      {screeningOutcome.result.eligibilityStatus}
                    </Badge>
                  </CardHeader>
                  <CardContent className="p-6 space-y-5">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="rounded-lg border border-border-subtle bg-muted p-4">
                        <p className="text-xs font-medium text-fg-secondary">Verified Supply Authority</p>
                        <p className="mt-1 text-lg font-bold text-fg-primary">
                          {screeningOutcome.result.supplyAuthority.supplyAuthority === 'CCT'
                            ? 'City of Cape Town (CCT)'
                            : screeningOutcome.result.supplyAuthority.supplyAuthority === 'ESKOM'
                              ? 'Eskom Direct Supply'
                              : 'Unverified'}
                        </p>
                        <p className="mt-1 text-xs text-fg-secondary">
                          Distributor:{' '}
                          {screeningOutcome.result.supplyAuthority.applicableDistributor ??
                            'Unconfirmed (neutral)'}
                        </p>
                      </div>

                      <div className="rounded-lg border border-border-subtle bg-muted p-4">
                        <p className="text-xs font-medium text-fg-secondary">Spare Capacity Status</p>
                        <p className="mt-1 text-lg font-bold text-fg-primary">
                          {formatSubstationCapacityStatus(
                            screeningOutcome.result.substationHeadroom.capacityStatus,
                          )}
                        </p>
                        <p className="mt-1 text-xs text-fg-secondary">
                          {screeningOutcome.result.substationHeadroom.nearestSubstationName ??
                            'No mapped substation zone'}
                          {screeningOutcome.result.substationHeadroom.installedMva !== null
                            ? ` · ${screeningOutcome.result.substationHeadroom.installedMva} MVA installed`
                            : ''}
                          {screeningOutcome.result.substationHeadroom.firmMva !== null
                            ? ` / ${screeningOutcome.result.substationHeadroom.firmMva} MVA firm`
                            : ''}
                          {screeningOutcome.result.substationHeadroom.spareBreakers !== null
                            ? ` · ${screeningOutcome.result.substationHeadroom.spareBreakers} spare breakers`
                            : ''}
                        </p>
                      </div>

                      <div className="rounded-lg border border-border-subtle bg-muted p-4">
                        <p className="text-xs font-medium text-fg-secondary">Recommended Large User TOU</p>
                        <p className="mt-1 text-lg font-bold text-fg-primary">
                          {screeningOutcome.result.recommendedTariffPlan
                            ? `${screeningOutcome.result.recommendedVoltageLevel} TOU`
                            : 'Ineligible'}
                        </p>
                        <p className="mt-1 text-xs text-fg-secondary">
                          {screeningOutcome.result.recommendedTariffPlan
                            ? `${screeningOutcome.result.recommendedTariffPlan.tariffName} (${screeningOutcome.result.recommendedTariffPlan.effectiveFiscalYear})`
                            : 'Outside municipal wheeling schedule'}
                        </p>
                      </div>
                    </div>

                    {screeningOutcome.result.eligibilityStatus === 'INELIGIBLE' && (
                      <div className="rounded-lg border border-state-error/30 bg-state-error/10 p-4 text-sm text-fg-primary flex items-start gap-2.5">
                        <ShieldAlert
                          className="h-5 w-5 text-state-error shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="font-semibold">
                            {screeningOutcome.result.supplyAuthority.supplyAuthority === 'ESKOM'
                              ? 'Eskom Direct-Supply Exclusion'
                              : 'Municipal Wheeling Ineligible'}
                          </p>
                          <p className="text-xs text-fg-secondary mt-1">
                            {screeningOutcome.result.supplyAuthority.supplyAuthority === 'ESKOM'
                              ? 'This parcel falls inside an Eskom direct-supply area. City of Cape Town municipal wheeling tariffs and municipal bilateral wheeling agreements do not apply here.'
                              : screeningOutcome.result.eligibilityHeadline}
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="space-y-2">
                      <h3 className="text-sm font-semibold text-fg-primary">
                        AMI Metering &amp; Onboarding Readiness Checklist
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {screeningOutcome.result.amiChecklist.map((item) => {
                          const badge = checklistStatusBadge(item.status);
                          return (
                            <div
                              key={item.id}
                              className="rounded-lg border border-border-subtle bg-muted p-3.5 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-fg-primary">
                                  {item.label}
                                </span>
                                <Badge variant="outline" className={cn('text-xs', badge.className)}>
                                  {badge.label}
                                </Badge>
                              </div>
                              <p className="text-xs text-fg-secondary">{item.detail}</p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}
          </TabsContent>

          {/* TAB 2: LARGE USER TOU WHEELING CALCULATOR */}
          <TabsContent value="calculator" className="mt-6 space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <Card className="lg:col-span-5 bg-elevated border-border-subtle">
                <CardHeader>
                  <CardTitle className="text-base text-fg-primary">
                    Wheeling Deal &amp; Tariff Inputs
                  </CardTitle>
                  <CardDescription className="text-xs text-fg-secondary">
                    Compare baseline City of Cape Town Large User Time-of-Use charges against a
                    bilateral or trader wheeled PPA plus municipal use-of-system fees.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-fg-secondary">
                      CoCT Large User Voltage Tier
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                      {(['LV', 'MV', 'HV'] as const).map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          onClick={() => setVoltageLevel(tier)}
                          className={cn(
                            'min-h-[44px] rounded-lg border text-sm font-semibold transition-colors focus-ring',
                            voltageLevel === tier
                              ? 'border-primary-600 bg-primary-600 text-surface-50'
                              : 'border-border-subtle bg-muted text-fg-primary hover:bg-muted',
                          )}
                        >
                          {tier} TOU
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs font-medium text-fg-secondary">
                    <label htmlFor="wheeling-annual-mwh" className="block">
                      Annual Electricity Consumption (MWh / year)
                    </label>
                    <Input
                      id="wheeling-annual-mwh"
                      type="number"
                      min={10}
                      step={50}
                      value={annualMwh}
                      onChange={(e) => setAnnualMwh(Number(e.target.value) || 0)}
                      className="min-h-[44px] font-mono"
                    />
                  </div>

                  <div className="space-y-1.5 text-xs font-medium text-fg-secondary">
                    <label htmlFor="wheeling-nmd-kva" className="block">
                      Notified Maximum Demand (kVA)
                    </label>
                    <Input
                      id="wheeling-nmd-kva"
                      type="number"
                      min={0}
                      step={50}
                      value={notifiedMaxDemandKva}
                      onChange={(e) => setNotifiedMaxDemandKva(Number(e.target.value) || 0)}
                      className="min-h-[44px] font-mono"
                    />
                  </div>

                  <div className="space-y-1.5 text-xs font-medium text-fg-secondary">
                    <label htmlFor="wheeling-ppa-rate" className="block">
                      Wheeled IPP / Trader PPA Rate (ZAR / kWh ex-VAT)
                    </label>
                    <Input
                      id="wheeling-ppa-rate"
                      type="number"
                      min={0.5}
                      max={6}
                      step={0.05}
                      value={ppaRateZar}
                      onChange={(e) => setPpaRateZar(Number(e.target.value) || 0)}
                      className="min-h-[44px] font-mono"
                    />
                  </div>

                  <label className="block space-y-1.5 text-xs font-medium text-fg-secondary">
                    <span>Wheeled Energy Share ({wheeledSharePercent}%)</span>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={5}
                      value={wheeledSharePercent}
                      onChange={(e) => setWheeledSharePercent(Number(e.target.value))}
                      className="w-full min-h-[44px] accent-primary-600"
                    />
                  </label>
                </CardContent>
              </Card>

              <Card className="lg:col-span-7 bg-elevated border-border-subtle">
                <CardHeader className="border-b border-border-subtle">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base text-fg-primary">
                        Annual Wheeling Net Savings Model
                      </CardTitle>
                      <CardDescription className="text-xs text-fg-secondary">
                        {savingsResult
                          ? `${savingsResult.tariffName} · ${savingsResult.effectiveFiscalYear}`
                          : 'Adjust inputs to model annual wheeling savings'}
                      </CardDescription>
                    </div>
                    {savingsResult && (
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-xs',
                          savingsResult.vatReconciliation.discrepancyFlagged
                            ? 'bg-state-warning/10 text-state-warning border-state-warning/30'
                            : 'bg-state-success/10 text-state-success border-state-success/30',
                        )}
                      >
                        {savingsResult.vatReconciliation.discrepancyFlagged
                          ? 'VAT Discrepancy Flagged'
                          : '15% VAT Reconciled'}
                      </Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="p-6 space-y-5">
                  {savingsResult ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="rounded-lg border border-state-success/30 bg-state-success/10 p-4">
                          <p className="text-xs font-medium text-fg-secondary">
                            Net Annual Savings (Ex-VAT)
                          </p>
                          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-fg-primary">
                            {formatZar(savingsResult.netAnnualSavingsExVat)}
                          </p>
                          <p className="mt-1 text-xs text-fg-secondary">
                            {savingsResult.savingsPercent.toFixed(1)}% reduction vs baseline TOU bill
                          </p>
                        </div>

                        <div className="rounded-lg border border-primary-500/30 bg-primary-500/10 p-4">
                          <p className="text-xs font-medium text-fg-secondary">
                            Net Annual Savings (Incl-VAT)
                          </p>
                          <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-fg-primary">
                            {formatZar(savingsResult.netAnnualSavingsInclVat)}
                          </p>
                          <p className="mt-1 text-xs text-fg-secondary">
                            Effective wheeled rate: R {savingsResult.effectiveWheeledBlendedRateExVat.toFixed(3)}/kWh ex-VAT
                          </p>
                        </div>
                      </div>

                      <Table aria-label="Large User Time-of-Use vs Wheeled IPP cost breakdown">
                        <TableHeader>
                          <TableRow>
                            <TableHead>Cost Component</TableHead>
                            <TableHead className="text-right">Ex-VAT (ZAR/yr)</TableHead>
                            <TableHead className="text-right">Incl-VAT (ZAR/yr)</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          <TableRow>
                            <TableCell className="font-medium">
                              Baseline CoCT Large User TOU Total
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(savingsResult.baselineAnnualTotalExVat)}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(savingsResult.baselineAnnualTotalInclVat)}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>
                              Wheeled IPP PPA Energy ({formatNumberZa(savingsResult.wheeledEnergyKwh)} kWh)
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(savingsResult.wheeledPpaAnnualCostExVat)}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(savingsResult.wheeledPpaAnnualCostExVat * 1.15)}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>
                              Municipal Use-of-System Charge (R {savingsResult.useOfSystemRateZarPerKwhExVat.toFixed(2)}/kWh)
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(savingsResult.municipalUseOfSystemAnnualExVat)}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(savingsResult.municipalUseOfSystemAnnualExVat * 1.15)}
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell>
                              Residual Municipal Energy + Demand &amp; Fixed Charges
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(
                                savingsResult.residualMunicipalEnergyAnnualExVat +
                                  savingsResult.baselineAnnualDemandAndFixedExVat,
                              )}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(
                                (savingsResult.residualMunicipalEnergyAnnualExVat +
                                  savingsResult.baselineAnnualDemandAndFixedExVat) *
                                  1.15,
                              )}
                            </TableCell>
                          </TableRow>
                          <TableRow className="font-semibold">
                            <TableCell>Wheeled Scenario Total</TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(savingsResult.wheeledScenarioAnnualTotalExVat)}
                            </TableCell>
                            <TableCell className="text-right font-mono tabular-nums">
                              {formatZar(savingsResult.wheeledScenarioAnnualTotalInclVat)}
                            </TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>

                      <p className="text-xs text-fg-secondary">
                        Source: {savingsResult.sourceCitation}. Reference rate ex-VAT R{' '}
                        {savingsResult.vatReconciliation.exVat.toFixed(3)} reconciles to incl-VAT R{' '}
                        {savingsResult.vatReconciliation.calculatedInclVat.toFixed(3)}.
                      </p>
                    </>
                  ) : (
                    <p className="text-sm text-fg-secondary">
                      Enter positive consumption and valid PPA parameters to calculate wheeling savings.
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* TAB 3: SUBURB LOAD CLUSTERS & OFFTAKER PORTFOLIO */}
          <TabsContent value="clusters" className="mt-6 space-y-6">
            <Card className="bg-elevated border-border-subtle">
              <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle className="text-base text-fg-primary">
                    Cape Town Commercial Suburb Load Clusters
                  </CardTitle>
                  <CardDescription className="text-xs text-fg-secondary">
                    Ranks City of Cape Town industrial and commercial suburbs by historical
                    electricity billing demand joined with supply-authority boundaries and
                    substation headroom.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void loadSuburbClusters()}
                  disabled={clustersLoading || !suburbBoundariesApproved}
                  className="min-h-[44px]"
                >
                  <RefreshCw
                    className={cn('h-4 w-4 mr-2', clustersLoading && 'animate-spin')}
                    aria-hidden="true"
                  />
                  Refresh Clusters
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                {!suburbBoundariesApproved && (
                  <div className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-fg-primary flex items-start gap-2.5">
                    <Info className="h-5 w-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                    <div>
                      <p className="font-semibold">Suburb boundary rights gate active</p>
                      <p className="text-xs text-fg-secondary mt-1">
                        Suburb load-cluster aggregation is paused until suburb boundary layer
                        redistribution rights are approved. No billing values were fabricated.
                      </p>
                    </div>
                  </div>
                )}

                {clustersError && (
                  <div className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-fg-primary">
                    {clustersError}
                  </div>
                )}

                {clustersLoading && (
                  <div className="space-y-2" aria-busy="true">
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                  </div>
                )}

                {!clustersLoading && suburbBoundariesApproved && clusters.length > 0 && (
                  <Table aria-label="Cape Town commercial suburb load clusters ranked by wheeling fit">
                    <TableHeader>
                      <TableRow>
                        <TableHead>Rank</TableHead>
                        <TableHead>Suburb</TableHead>
                        <TableHead>Supply Authority</TableHead>
                        <TableHead className="text-right">Annualised Demand (kWh)</TableHead>
                        <TableHead>Substation Capacity</TableHead>
                        <TableHead>Fit</TableHead>
                        <TableHead className="text-right">Portfolio</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {clusters.map((cluster) => (
                        <TableRow key={cluster.suburb}>
                          <TableCell className="font-mono font-semibold">
                            {cluster.rank !== null ? `#${cluster.rank}` : '—'}
                          </TableCell>
                          <TableCell className="font-medium text-fg-primary">
                            {cluster.suburb}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {cluster.supplyAuthority}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {cluster.annualisedKwh !== null
                              ? `${formatNumberZa(cluster.annualisedKwh)} kWh`
                              : 'Unavailable'}
                          </TableCell>
                          <TableCell className="text-xs text-fg-secondary">
                            {cluster.nearestSubstationName ?? 'Unmapped'}
                            {' · '}
                            {formatSubstationCapacityStatus(cluster.capacityStatus)}
                            {cluster.spareBreakers !== null
                              ? ` · ${cluster.spareBreakers} spare breakers`
                              : ''}
                          </TableCell>
                          <TableCell className="text-xs text-fg-secondary">
                            {cluster.wheelingFitTier.replace('_', ' ')}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => addToShortlist(cluster)}
                              disabled={cluster.supplyAuthority === 'ESKOM'}
                              className="min-h-[44px]"
                            >
                              <Plus className="h-4 w-4 mr-1" aria-hidden="true" />
                              Shortlist
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}

                {/* Offtaker Portfolio Shortlist */}
                <div className="rounded-xl border border-border-subtle bg-muted p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-fg-primary">
                      Offtaker Portfolio Shortlist ({shortlist.length})
                    </h3>
                    {shortlist.length > 0 && (
                      <span className="text-xs font-mono text-fg-secondary">
                        Combined load:{' '}
                        {formatNumberZa(
                          shortlist.reduce((sum, item) => sum + (item.estimatedAnnualKwh ?? 0), 0),
                        )}{' '}
                        kWh/yr
                      </span>
                    )}
                  </div>

                  {shortlist.length === 0 ? (
                    <p className="text-xs text-fg-secondary">
                      Shortlist qualifying City of Cape Town suburbs above to assemble a commercial
                      IPP offtaker portfolio.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {shortlist.map((item) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-elevated px-3 py-2"
                        >
                          <div>
                            <p className="text-sm font-semibold text-fg-primary">{item.label}</p>
                            <p className="text-xs text-fg-secondary font-mono">
                              [{item.coordinates[0].toFixed(4)}, {item.coordinates[1].toFixed(4)}] ·{' '}
                              {item.estimatedAnnualKwh !== null
                                ? `${formatNumberZa(item.estimatedAnnualKwh)} kWh/yr`
                                : 'Load unavailable'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setSuburbInput(item.suburb);
                                setLngInput(String(item.coordinates[0]));
                                setLatInput(String(item.coordinates[1]));
                                void runParcelScreening(item.coordinates);
                              }}
                              className="min-h-[44px]"
                            >
                              <CheckCircle2 className="h-4 w-4 mr-1" aria-hidden="true" />
                              Screen
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => removeFromShortlist(item.id)}
                              aria-label={`Remove ${item.label} from shortlist`}
                              className="min-h-[44px]"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Statutory Notice Footer */}
        <footer className="rounded-xl border border-border-subtle bg-muted p-4 text-xs text-fg-secondary flex items-start gap-2.5">
          <Info className="h-4 w-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
          <p>{ENERGY_WHEELING_STATUTORY_NOTICE}</p>
        </footer>
      </div>
    </div>
  );
}

export default EnergyWheelingPage;
