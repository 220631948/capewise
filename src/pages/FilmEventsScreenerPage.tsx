/**
 * ============================================================
 * FILE: src/pages/FilmEventsScreenerPage.tsx
 * PURPOSE:
 *   Public guest-accessible route (/film-events-screener) under AppRouteShell
 *   allowing Cape Town location scouts, film producers, and event organisers
 *   to screen an erf or EPSG:4326 [lng, lat] coordinate for municipal film and
 *   event permit tiers, primary-source by-law citations, live CoCT/WCG spatial
 *   overlays & proximity, live Open-Meteo wind/rain conditions, golden-hour
 *   solar lighting windows, shareable URL state, and lazy-loaded sealed A4 PDF
 *   scouting briefs.
 *
 * RESPONSIBILITIES:
 *   - Render guest-accessible film & events permit screener using semantic
 *     theme tokens from src/index.css only
 *   - Support both Cape Town erf lookup (GET /api/commercial/lookup/erf with
 *     409 suburb disambiguation) and direct EPSG:4326 [lng, lat] entry
 *   - Query GET /api/commercial/film-events/screen and display per-layer
 *     provenance with fail-closed UNKNOWN_COVERAGE indicators
 *   - Compute deterministic permit tier, cited by-law checklist, and solar
 *     golden-hour/blue-hour schedule for any shoot/event date
 *   - Sync non-sensitive parameters to shareable URL query params
 *   - Lazy-load sealed A4 PDF scouting brief generation (pdf-lib + SHA-256
 *     short-code compatible with /verify/:sealId) and commercial checkout modal
 *   - Display mandatory Open-Meteo attribution and explicit indicative
 *     advisory disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Public commercial vertical screener route ('/film-events-screener')
 *   mounted under AppRouteShell in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - FilmEventsScreenerPage (exported React component)
 *   - Lazy CommercialSnapshotCheckoutModal & lazy PDF brief export
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useSearchParams)
 *   - lucide-react
 *   - @/hooks/useRouteMeta
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/useToast
 *   - @/services/permitwise/filmEventsComplianceScreener
 *   - @/services/infrastructure/filmEventsProximityService (types & attribution)
 *   - @/utils/solarPosition
 *   - @/utils/filmEventsScreenerUrl
 *   - @/utils/coordinateGuards
 *   - @/utils/blobDownload
 *
 * DATA FLOW:
 *   Input:  URL query params, erf lookup or [lng, lat] input, mode/scale/date,
 *           and GET /api/commercial/film-events/screen response
 *   Output: Permit tier, by-law checklist, spatial proximity & overlay status,
 *           live weather, solar schedule, shareable link, and sealed A4 PDF
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation of public /film-events-screener route.
 *
 * AI AGENT NOTES:
 *   - Keep PDF generation and CommercialSnapshotCheckoutModal lazy-loaded.
 *   - Use semantic theme tokens from src/index.css exclusively.
 *   - Never report an overall clear verdict when any layer is UNKNOWN_COVERAGE.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  Bus,
  Calendar,
  Car,
  CheckCircle2,
  Clapperboard,
  Clock,
  CloudRain,
  Compass,
  Download,
  FileCheck2,
  Flame,
  Info,
  Landmark,
  Link2,
  MapPin,
  Search,
  ShieldAlert,
  Sun,
  Trees,
  Users,
  Wind,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/useToast';
import { Checkbox } from '@/components/ui/Checkbox';
import {
  EVENT_SCALE_PRESETS,
  FILM_EVENTS_STATUTORY_DISCLAIMER,
  FILM_SCALE_PRESETS,
  screenFilmEventsCompliance,
  type FilmEventsMode,
  type FilmEventsScalePreset,
} from '@/services/permitwise/filmEventsComplianceScreener';
import type {
  FilmEventsLayerSummary,
  FilmEventsScreeningResult,
} from '@/services/infrastructure/filmEventsProximityService';
import { calculateDailySolarWindows } from '@/utils/solarPosition';
import {
  buildFilmEventsScreenerPath,
  buildFilmEventsScreenerSearchParams,
  parseBooleanFlag,
  parseFilmEventsMode,
  parseFilmEventsScale,
  parseScreenerLngLat,
  parseShootDateIso,
} from '@/utils/filmEventsScreenerUrl';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import { downloadBlob } from '@/utils/blobDownload';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

const DEFAULT_COORDINATES: [number, number] = [18.4241, -33.9249]; // Cape Town City Bowl
const OPEN_METEO_ATTRIBUTION_TEXT = 'Weather data by Open-Meteo.com (CC BY 4.0)';

const QUICK_LOCATION_PRESETS: ReadonlyArray<{
  label: string;
  suburb: string;
  coordinates: [number, number];
}> = [
  { label: 'Bo-Kaap Heritage Quarter', suburb: 'Bo-Kaap', coordinates: [18.4145, -33.9212] },
  { label: 'Green Point Urban Park', suburb: 'Green Point', coordinates: [18.4098, -33.9068] },
  { label: 'Camps Bay Promenade', suburb: 'Camps Bay', coordinates: [18.3775, -33.9513] },
  { label: 'Signal Hill Scenic Drive', suburb: 'Signal Hill', coordinates: [18.4029, -33.9177] },
];

interface ResolvedParcelInfo {
  erfNumber: string;
  suburb: string;
  zoning: string;
  address: string;
  coordinates: [number, number];
}

function getTodayIsoSast(): string {
  const now = new Date();
  const sastMs = now.getTime() + 120 * 60_000;
  return new Date(sastMs).toISOString().slice(0, 10);
}

function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${meters} m`;
}

function formatDurationMinutes(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return '--';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

function describeCoverageReason(reason: string | null): string {
  switch (reason) {
    case 'timeout':
      return 'Municipal data service timed out — manual verification required.';
    case 'exceeded_transfer_limit':
      return 'Spatial query hit record transfer limit — manual verification required.';
    case 'invalid_coordinates':
      return 'Coordinates could not be verified for spatial screening.';
    default:
      return reason
        ? `Upstream data service unavailable (${reason}) — manual verification required.`
        : 'Upstream data service unavailable — manual verification required.';
  }
}

export const FilmEventsScreenerPage: React.FC = () => {
  useRouteMeta({
    title: 'Cape Town Film & Events Location Permit Screener — CapeWise GIS',
    description:
      'Screen Cape Town erven or coordinates for municipal Filming By-Law and Events By-Law permits, scenic/heritage/coastal overlays, parking, live weather, and golden-hour solar windows.',
  });

  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialMode = parseFilmEventsMode(searchParams.get('mode')) ?? 'film';
  const initialScale =
    parseFilmEventsScale(searchParams.get('scale'), initialMode) ??
    (initialMode === 'film' ? 'small' : 'medium_event');
  const initialDate = parseShootDateIso(searchParams.get('date')) ?? getTodayIsoSast();
  const initialCoords =
    parseScreenerLngLat(searchParams.get('lng'), searchParams.get('lat')) ?? DEFAULT_COORDINATES;
  const initialErf = searchParams.get('erf')?.trim() ?? '';
  const initialSuburb = searchParams.get('suburb')?.trim() ?? '';

  const [mode, setMode] = useState<FilmEventsMode>(initialMode);
  const [scalePreset, setScalePreset] = useState<FilmEventsScalePreset>(initialScale);
  const [shootDate, setShootDate] = useState<string>(initialDate);
  const [requiresRoadClosure, setRequiresRoadClosure] = useState<boolean>(
    parseBooleanFlag(searchParams.get('road')),
  );
  const [usesAmplifiedSound, setUsesAmplifiedSound] = useState<boolean>(
    parseBooleanFlag(searchParams.get('noise')),
  );
  const [nightOperations, setNightOperations] = useState<boolean>(
    parseBooleanFlag(searchParams.get('night')),
  );
  const [publicSpaceOrPark, setPublicSpaceOrPark] = useState<boolean>(
    parseBooleanFlag(searchParams.get('public')) || initialMode === 'event',
  );

  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [lngInput, setLngInput] = useState<string>(initialCoords[0].toFixed(5));
  const [latInput, setLatInput] = useState<string>(initialCoords[1].toFixed(5));
  const [activeCoordinates, setActiveCoordinates] = useState<[number, number]>(initialCoords);
  const [coordError, setCoordError] = useState<string | null>(null);

  const [resolvedParcel, setResolvedParcel] = useState<ResolvedParcelInfo | null>(null);
  const [isLookingUpErf, setIsLookingUpErf] = useState<boolean>(false);
  const [erfLookupError, setErfLookupError] = useState<string | null>(null);
  const [ambiguousSuburbs, setAmbiguousSuburbs] = useState<string[]>([]);

  const [screening, setScreening] = useState<FilmEventsScreeningResult | null>(null);
  const [isScreening, setIsScreening] = useState<boolean>(false);
  const [screeningError, setScreeningError] = useState<string | null>(null);

  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [lastSealShortCode, setLastSealShortCode] = useState<string | null>(null);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState<boolean>(false);

  const screenReqRef = useRef<number>(0);
  const urlSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleModeChange = (nextMode: FilmEventsMode) => {
    setMode(nextMode);
    if (nextMode === 'film') {
      const validFilm = FILM_SCALE_PRESETS.some((p) => p.code === scalePreset);
      if (!validFilm) setScalePreset('small');
    } else {
      const validEvent = EVENT_SCALE_PRESETS.some((p) => p.code === scalePreset);
      if (!validEvent) setScalePreset('medium_event');
      setPublicSpaceOrPark(true);
    }
  };

  const runLocationScreen = useCallback(async (coords: [number, number]) => {
    if (!isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_1E4)) {
      setCoordError('Enter valid Cape Town longitude and latitude coordinates (Null Island [0, 0] is rejected).');
      return;
    }

    const reqId = ++screenReqRef.current;
    setIsScreening(true);
    setScreeningError(null);
    try {
      const params = new URLSearchParams({
        lng: String(coords[0]),
        lat: String(coords[1]),
      });
      const res = await fetch(`/api/commercial/film-events/screen?${params.toString()}`);
      if (reqId !== screenReqRef.current) return;
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error || `Location screening failed (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as FilmEventsScreeningResult;
      if (reqId !== screenReqRef.current) return;
      setScreening(data);
    } catch (err: unknown) {
      if (reqId !== screenReqRef.current) return;
      setScreening(null);
      setScreeningError(
        err instanceof Error
          ? err.message
          : 'Unable to reach Cape Town spatial and weather services.',
      );
    } finally {
      if (reqId === screenReqRef.current) {
        setIsScreening(false);
      }
    }
  }, []);

  // Run initial location screen on mount or when activeCoordinates changes
  useEffect(() => {
    void runLocationScreen(activeCoordinates);
  }, [activeCoordinates, runLocationScreen]);

  // Debounced URL query sync (non-PII parameters only)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (urlSyncTimerRef.current) {
      clearTimeout(urlSyncTimerRef.current);
    }
    urlSyncTimerRef.current = setTimeout(() => {
      const nextParams = buildFilmEventsScreenerSearchParams({
        mode,
        scale: scalePreset,
        date: shootDate,
        erf: resolvedParcel?.erfNumber || erfInput || null,
        suburb: resolvedParcel?.suburb || suburbInput || null,
        coordinates: activeCoordinates,
        requiresRoadClosure,
        usesAmplifiedSoundOrGenerators: usesAmplifiedSound,
        nightOperations,
        publicSpaceOrPark,
      });
      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true },
      );
    }, 300);

    return () => {
      if (urlSyncTimerRef.current) {
        clearTimeout(urlSyncTimerRef.current);
      }
    };
  }, [
    mode,
    scalePreset,
    shootDate,
    erfInput,
    suburbInput,
    resolvedParcel,
    activeCoordinates,
    requiresRoadClosure,
    usesAmplifiedSound,
    nightOperations,
    publicSpaceOrPark,
    setSearchParams,
  ]);

  const handleCoordinateSubmit = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    const lng = Number(lngInput.trim());
    const lat = Number(latInput.trim());
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      setCoordError(
        'Invalid coordinates. Supply finite EPSG:4326 [longitude, latitude] values (e.g. 18.4241, -33.9249); [0, 0] is rejected.',
      );
      return;
    }
    setCoordError(null);
    setResolvedParcel(null);
    setActiveCoordinates([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  };

  const handleErfLookup = async (e?: React.SyntheticEvent<HTMLFormElement>, suburbOverride?: string) => {
    if (e) e.preventDefault();
    const cleanErf = erfInput.trim();
    const cleanSuburb = (suburbOverride ?? suburbInput).trim();
    if (!cleanErf) {
      setErfLookupError('Enter a Cape Town erf number to look up parcel coordinates.');
      return;
    }

    setIsLookingUpErf(true);
    setErfLookupError(null);
    setAmbiguousSuburbs([]);

    try {
      const params = new URLSearchParams({ erf: cleanErf });
      if (cleanSuburb) params.set('suburb', cleanSuburb);
      const res = await fetch(`/api/commercial/lookup/erf?${params.toString()}`);

      if (res.status === 409) {
        const body = (await res.json().catch(() => ({}))) as {
          suburbs?: string[];
          candidates?: Array<{ suburb?: string }>;
          error?: string;
        };
        const options = Array.isArray(body.suburbs)
          ? body.suburbs
          : Array.isArray(body.candidates)
            ? body.candidates
                .map((c) => c.suburb)
                .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            : [];
        setAmbiguousSuburbs(options);
        setErfLookupError(
          body.error || 'Multiple Cape Town suburbs match that erf number. Select a suburb below.',
        );
        return;
      }

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `Erf lookup failed (HTTP ${res.status}).`);
      }

      const data = (await res.json()) as {
        erfNumber?: string;
        suburb?: string;
        zoning?: string;
        address?: string;
        coordinates?: [number, number];
        centroid?: [number, number];
      };

      const coords = data.coordinates ?? data.centroid;
      if (!coords || !isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_1E4)) {
        throw new Error('Parcel found, but valid coordinates were not returned by the cadastre.');
      }

      const nextCoords: [number, number] = [Number(coords[0].toFixed(6)), Number(coords[1].toFixed(6))];
      setResolvedParcel({
        erfNumber: data.erfNumber || cleanErf,
        suburb: data.suburb || cleanSuburb || 'Cape Town',
        zoning: data.zoning || 'Not resolved',
        address: data.address || `Erf ${data.erfNumber || cleanErf}`,
        coordinates: nextCoords,
      });
      setSuburbInput(data.suburb || cleanSuburb);
      setLngInput(nextCoords[0].toFixed(5));
      setLatInput(nextCoords[1].toFixed(5));
      setCoordError(null);
      setActiveCoordinates(nextCoords);
    } catch (err: unknown) {
      setErfLookupError(
        err instanceof Error ? err.message : 'Unable to look up Cape Town erf right now.',
      );
    } finally {
      setIsLookingUpErf(false);
    }
  };

  const handleSelectQuickLocation = (preset: (typeof QUICK_LOCATION_PRESETS)[number]) => {
    setResolvedParcel(null);
    setErfInput('');
    setSuburbInput(preset.suburb);
    setLngInput(preset.coordinates[0].toFixed(5));
    setLatInput(preset.coordinates[1].toFixed(5));
    setCoordError(null);
    setActiveCoordinates(preset.coordinates);
  };

  const solarSchedule = useMemo(() => {
    try {
      return calculateDailySolarWindows(activeCoordinates, shootDate);
    } catch {
      return null;
    }
  }, [activeCoordinates, shootDate]);

  const unknownCoverageCount = screening
    ? screening.overlays.unknownCoverageCount
    : screeningError
      ? 14
      : 0;
  const unknownCoverageLayers = useMemo(
    () =>
      screening
        ? screening.overlays.unknownCoverageLayers
        : screeningError
          ? ['All municipal & weather layers (service unreachable)']
          : [],
    [screening, screeningError],
  );

  const compliance = useMemo(
    () =>
      screenFilmEventsCompliance({
        mode,
        scalePreset,
        requiresRoadClosure,
        usesAmplifiedSoundOrGenerators: usesAmplifiedSound,
        nightOperations,
        publicSpaceOrPark,
        inHeritageOverlay: screening?.overlays.inHeritageOverlay ?? false,
        inCoastalZone: screening?.overlays.inCoastalZone ?? false,
        inBiodiversityOrProtectedArea: screening?.overlays.inBiodiversityOrProtectedArea ?? false,
        onScenicRouteOrDrive: screening?.overlays.onScenicRouteOrDrive ?? false,
        unknownCoverageCount,
        unknownCoverageLayers,
      }),
    [
      mode,
      scalePreset,
      requiresRoadClosure,
      usesAmplifiedSound,
      nightOperations,
      publicSpaceOrPark,
      screening,
      unknownCoverageCount,
      unknownCoverageLayers,
    ],
  );

  const handleCopyShareLink = async () => {
    const relativePath = buildFilmEventsScreenerPath({
      mode,
      scale: scalePreset,
      date: shootDate,
      erf: resolvedParcel?.erfNumber || erfInput || null,
      suburb: resolvedParcel?.suburb || suburbInput || null,
      coordinates: activeCoordinates,
      requiresRoadClosure,
      usesAmplifiedSoundOrGenerators: usesAmplifiedSound,
      nightOperations,
      publicSpaceOrPark,
    });
    const fullUrl =
      typeof window !== 'undefined' ? `${window.location.origin}${relativePath}` : relativePath;
    try {
      await navigator.clipboard.writeText(fullUrl);
      toast({
        title: 'Shareable link copied',
        description: 'Copied your film & events location screening link to the clipboard.',
      });
    } catch {
      toast({
        title: 'Copy link',
        description: fullUrl,
      });
    }
  };

  const handleExportSealedPdf = async () => {
    if (!isValidLngLat(activeCoordinates[0], activeCoordinates[1], NULL_ISLAND_EPSILON_1E4)) {
      toast({
        title: 'Valid coordinates required',
        description: 'Enter a valid Cape Town location before exporting a scouting brief.',
        variant: 'destructive',
      });
      return;
    }

    setIsExportingPdf(true);
    try {
      const [{ buildFilmEventsBriefPdf }, { computeCanonicalPayloadDigestAsync, deriveShortCode }] =
        await Promise.all([
          import('@/services/reports/filmEventsBriefPdf'),
          import('@/services/reports/browserSealDigest'),
        ]);

      const generatedAt = new Date().toISOString();
      const erfLabel = resolvedParcel?.erfNumber || erfInput.trim() || 'Coordinate-Screen';
      const suburbLabel = resolvedParcel?.suburb || suburbInput.trim() || 'Cape Town Metro';
      const zoningLabel = resolvedParcel?.zoning || 'Not resolved';

      const canonicalPayload = {
        erfNumber: erfLabel,
        allotmentArea: suburbLabel,
        valuationZar: 0,
        monthlyRatesZar: 0,
        zoningCode: zoningLabel,
        coordinates: [activeCoordinates[0], activeCoordinates[1]] as [number, number],
        generatedAt,
        tenantId: user?.uid ? `user-${user.uid}` : 'public-guest-screener',
        filmEventsMode: compliance.mode,
        filmEventsScalePreset: compliance.scalePreset,
        filmEventsPermitTier: compliance.tierCode,
        filmEventsShootDate: shootDate,
        filmEventsUnknownCoverageCount: compliance.unknownCoverageLayers.length,
      };

      const digestHex = await computeCanonicalPayloadDigestAsync(canonicalPayload);
      const shortCode = deriveShortCode(digestHex);

      const pdfBytes = await buildFilmEventsBriefPdf({
        parcelId: resolvedParcel ? `erf-${resolvedParcel.erfNumber}` : `coord-${activeCoordinates[0].toFixed(4)}_${activeCoordinates[1].toFixed(4)}`,
        erfNumber: erfLabel,
        allotmentArea: suburbLabel,
        zoningCode: zoningLabel,
        coordinates: activeCoordinates,
        shootDateIso: shootDate,
        compliance,
        screening,
        solar: solarSchedule,
        generatedAt,
        sealShortCode: shortCode,
        sealDigestHex: digestHex,
      });

      const safeSlug = erfLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      downloadBlob(blob, `CapeWise_Film_Events_Brief_${safeSlug}_${shortCode}.pdf`);

      setLastSealShortCode(shortCode);
      toast({
        title: 'Sealed scouting brief exported',
        description: `Downloaded A4 PDF brief with seal ${shortCode}.`,
      });
    } catch (err: unknown) {
      toast({
        title: 'PDF export failed',
        description:
          err instanceof Error ? err.message : 'Unable to generate A4 PDF scouting brief.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const activePresets = mode === 'film' ? FILM_SCALE_PRESETS : EVENT_SCALE_PRESETS;

  const statusToneClasses =
    compliance.overallStatus === 'UNKNOWN_COVERAGE'
      ? 'border-state-warning bg-state-warning/10 text-fg-primary'
      : compliance.overallStatus === 'CLEAR_INDICATIVE'
        ? 'border-state-success bg-state-success/10 text-fg-primary'
        : 'border-primary-500 bg-primary-500/10 text-fg-primary';

  const overlayLayers: FilmEventsLayerSummary[] = screening
    ? [
        screening.layers.heritage,
        screening.layers.wcgHeritageSites,
        screening.layers.coastalManagementLine,
        screening.layers.biodiversityNetwork,
        screening.layers.scenicRoutes,
        screening.layers.scenicDrives,
      ]
    : [];

  const logisticsLayers: FilmEventsLayerSummary[] = screening
    ? [
        screening.layers.parks,
        screening.layers.sportsGrounds,
        screening.layers.parkingPt1,
        screening.layers.roadCenterline,
        screening.layers.mycitiStops,
        screening.layers.taxiRoutes,
      ]
    : [];

  return (
    <div className="min-h-full bg-canvas text-fg-primary">
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Header */}
        <section className="rounded-2xl border border-border-subtle bg-elevated p-6 shadow-sm">
          <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-semibold text-primary-600">
                <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Public Cape Town Location Permit Screener</span>
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-fg-primary sm:text-3xl">
                Film &amp; Events Location Permit Screener
              </h1>
              <p className="max-w-2xl text-sm text-fg-secondary">
                Screen any Cape Town erf or coordinate for City of Cape Town Filming By-Law and
                Events By-Law tiers, heritage and coastal overlays, nearby parks and parking bays,
                live wind and rain conditions, and golden-hour solar windows — no sign-in required.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border-strong bg-canvas px-4 py-2 text-sm font-medium text-fg-primary transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Link2 className="h-4 w-4" aria-hidden="true" />
                <span>Share Link</span>
              </button>
              <button
                type="button"
                onClick={handleExportSealedPdf}
                disabled={isExportingPdf}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-surface-50 transition hover:bg-primary-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{isExportingPdf ? 'Sealing PDF...' : 'Export Sealed A4 Brief'}</span>
              </button>
            </div>
          </div>

          {lastSealShortCode && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-state-success/40 bg-state-success/10 px-4 py-2.5 text-sm">
              <div className="flex items-center gap-2">
                <FileCheck2 className="h-4 w-4 text-state-success" aria-hidden="true" />
                <span>
                  Latest sealed brief short-code:{' '}
                  <strong className="font-mono">{lastSealShortCode}</strong>
                </span>
              </div>
              <Link
                to={`/verify/${lastSealShortCode}`}
                className="font-medium text-primary-600 underline hover:text-primary-700"
              >
                Open Seal Verification
              </Link>
            </div>
          )}
        </section>

        {/* Screening Configuration & Location Input */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-5 rounded-2xl border border-border-subtle bg-elevated p-5 shadow-sm lg:col-span-5">
            <div>
              <h2 className="text-base font-semibold text-fg-primary">1. Location Lookup</h2>
              <p className="mt-1 text-xs text-fg-muted">
                Look up a Cape Town erf or enter EPSG:4326 longitude and latitude coordinates.
              </p>
            </div>

            {/* Quick Location Presets */}
            <div className="flex flex-wrap gap-2">
              {QUICK_LOCATION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleSelectQuickLocation(preset)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-subtle bg-canvas px-3 py-1 text-xs font-medium text-fg-secondary transition hover:border-primary-500 hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <MapPin className="h-3 w-3 text-primary-500" aria-hidden="true" />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>

            {/* Erf Lookup Form */}
            <form onSubmit={handleErfLookup} className="space-y-3 rounded-xl border border-border-subtle bg-canvas p-3.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-fg-muted">
                Search by Cape Town Erf
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label htmlFor="film-erf-input" className="block text-xs font-medium text-fg-secondary">
                    Erf Number
                  </label>
                  <input
                    id="film-erf-input"
                    type="text"
                    value={erfInput}
                    onChange={(e) => setErfInput(e.target.value)}
                    placeholder="e.g. 1234"
                    className="mt-1 w-full rounded-lg border border-border-strong bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
                <div>
                  <label htmlFor="film-suburb-input" className="block text-xs font-medium text-fg-secondary">
                    Suburb (optional)
                  </label>
                  <input
                    id="film-suburb-input"
                    type="text"
                    value={suburbInput}
                    onChange={(e) => setSuburbInput(e.target.value)}
                    placeholder="e.g. Sea Point"
                    className="mt-1 w-full rounded-lg border border-border-strong bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={isLookingUpErf}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-surface-50 transition hover:bg-primary-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                <span>{isLookingUpErf ? 'Looking up erf...' : 'Look Up Erf'}</span>
              </button>
              {erfLookupError && (
                <p role="alert" className="text-xs text-state-error">
                  {erfLookupError}
                </p>
              )}
              {ambiguousSuburbs.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {ambiguousSuburbs.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void handleErfLookup(undefined, s)}
                      className="rounded-md border border-primary-500/40 bg-primary-500/10 px-2.5 py-1 text-xs font-medium text-primary-600 hover:bg-primary-500/20"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </form>

            {/* Coordinate Form */}
            <form onSubmit={handleCoordinateSubmit} className="space-y-3 rounded-xl border border-border-subtle bg-canvas p-3.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-fg-muted">
                Or Screen by Coordinates (EPSG:4326 [lng, lat])
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="film-lng-input" className="block text-xs font-medium text-fg-secondary">
                    Longitude (East)
                  </label>
                  <input
                    id="film-lng-input"
                    type="text"
                    inputMode="decimal"
                    value={lngInput}
                    onChange={(e) => setLngInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border-strong bg-elevated px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
                <div>
                  <label htmlFor="film-lat-input" className="block text-xs font-medium text-fg-secondary">
                    Latitude (South)
                  </label>
                  <input
                    id="film-lat-input"
                    type="text"
                    inputMode="decimal"
                    value={latInput}
                    onChange={(e) => setLatInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border-strong bg-elevated px-3 py-2 font-mono text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-border-strong bg-elevated px-4 py-2 text-sm font-medium text-fg-primary transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                <span>Screen Coordinates</span>
              </button>
              {coordError && (
                <p role="alert" className="text-xs text-state-error">
                  {coordError}
                </p>
              )}
            </form>

            {resolvedParcel && (
              <div className="rounded-xl border border-primary-500/30 bg-primary-500/5 p-3 text-xs text-fg-secondary">
                <div className="font-semibold text-fg-primary">
                  Resolved: Erf {resolvedParcel.erfNumber} ({resolvedParcel.suburb})
                </div>
                <div className="mt-0.5">
                  Zoning: <span className="font-mono font-medium">{resolvedParcel.zoning}</span>
                </div>
              </div>
            )}
          </section>

          {/* Shoot / Event Scale & Operational Parameters */}
          <section className="space-y-5 rounded-2xl border border-border-subtle bg-elevated p-5 shadow-sm lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-fg-primary">
                  2. Shoot or Event Profile &amp; Date
                </h2>
                <p className="mt-1 text-xs text-fg-muted">
                  Choose film production or municipal event mode to calculate by-law permit tiers
                  and lead times.
                </p>
              </div>
              <div
                role="tablist"
                aria-label="Screening mode"
                className="inline-flex rounded-lg border border-border-strong bg-canvas p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'film'}
                  onClick={() => handleModeChange('film')}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    mode === 'film'
                      ? 'bg-primary-600 text-surface-50'
                      : 'text-fg-secondary hover:text-fg-primary'
                  }`}
                >
                  <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Film Production</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'event'}
                  onClick={() => handleModeChange('event')}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    mode === 'event'
                      ? 'bg-primary-600 text-surface-50'
                      : 'text-fg-secondary hover:text-fg-primary'
                  }`}
                >
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Municipal Event</span>
                </button>
              </div>
            </div>

            {/* Scale Presets Grid */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {activePresets.map((preset) => {
                const isSelected = scalePreset === preset.code;
                return (
                  <button
                    key={preset.code}
                    type="button"
                    onClick={() => setScalePreset(preset.code)}
                    className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                      isSelected
                        ? 'border-primary-500 bg-primary-500/10'
                        : 'border-border-subtle bg-canvas hover:border-border-strong'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-fg-primary">{preset.label}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[11px] font-medium text-fg-secondary">
                        {preset.leadTimeWorkingDays}d lead
                      </span>
                    </div>
                    <span className="mt-1 text-xs font-medium text-primary-600">
                      {preset.crewOrAttendanceRange}
                    </span>
                    <span className="mt-1 text-xs text-fg-muted">{preset.summary}</span>
                  </button>
                );
              })}
            </div>

            {/* Shoot Date & Operational Toggles */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="film-shoot-date"
                  className="flex items-center gap-1.5 text-xs font-semibold text-fg-secondary"
                >
                  <Calendar className="h-3.5 w-3.5 text-primary-500" aria-hidden="true" />
                  <span>Shoot / Event Date (SAST)</span>
                </label>
                <input
                  id="film-shoot-date"
                  type="date"
                  value={shootDate}
                  onChange={(e) => {
                    const parsed = parseShootDateIso(e.target.value);
                    if (parsed) setShootDate(parsed);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-border-strong bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-fg-secondary">Operational Triggers</div>
                <div className="grid grid-cols-1 gap-1.5 text-xs">
                  <label
                    htmlFor="film-trigger-road-closure"
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 text-fg-primary"
                  >
                    <Checkbox
                      id="film-trigger-road-closure"
                      checked={requiresRoadClosure}
                      onCheckedChange={(checked) => setRequiresRoadClosure(checked === true)}
                    />
                    <span>Road closure, lane hold, or crane placement</span>
                  </label>
                  <label
                    htmlFor="film-trigger-amplified-sound"
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 text-fg-primary"
                  >
                    <Checkbox
                      id="film-trigger-amplified-sound"
                      checked={usesAmplifiedSound}
                      onCheckedChange={(checked) => setUsesAmplifiedSound(checked === true)}
                    />
                    <span>Amplified PA sound or production generators</span>
                  </label>
                  <label
                    htmlFor="film-trigger-night-ops"
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 text-fg-primary"
                  >
                    <Checkbox
                      id="film-trigger-night-ops"
                      checked={nightOperations}
                      onCheckedChange={(checked) => setNightOperations(checked === true)}
                    />
                    <span>Night-time shoot / after-hours exterior lighting</span>
                  </label>
                  <label
                    htmlFor="film-trigger-public-space"
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 text-fg-primary"
                  >
                    <Checkbox
                      id="film-trigger-public-space"
                      checked={publicSpaceOrPark}
                      onCheckedChange={(checked) => setPublicSpaceOrPark(checked === true)}
                    />
                    <span>Public park, beach, road reserve, or municipal space</span>
                  </label>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Verdict & Indicative Permit Tier Banner */}
        <section className={`rounded-2xl border p-5 shadow-sm ${statusToneClasses}`}>
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {compliance.overallStatus === 'UNKNOWN_COVERAGE' ? (
                  <AlertTriangle className="h-5 w-5 text-state-warning" aria-hidden="true" />
                ) : compliance.overallStatus === 'CLEAR_INDICATIVE' ? (
                  <CheckCircle2 className="h-5 w-5 text-state-success" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-5 w-5 text-primary-600" aria-hidden="true" />
                )}
                <h2 className="text-lg font-bold text-fg-primary">
                  {compliance.tierLabel} — {compliance.overallStatusLabel}
                </h2>
                <span className="rounded-full border border-border-strong bg-elevated px-2.5 py-0.5 font-mono text-xs font-semibold text-fg-primary">
                  {compliance.overallStatus}
                </span>
              </div>
              <p className="text-sm text-fg-secondary">{compliance.overallStatusSummary}</p>
            </div>
            <div className="flex shrink-0 flex-col items-start rounded-xl border border-border-subtle bg-elevated px-4 py-3 md:items-end">
              <span className="text-xs font-medium text-fg-muted">Minimum Lead Time</span>
              <span className="font-mono text-xl font-bold text-fg-primary">
                {compliance.minimumLeadTimeWorkingDays} working days
              </span>
              <span className="text-xs text-fg-muted">{compliance.authorityOffice}</span>
            </div>
          </div>

          {screeningError && (
            <div
              role="alert"
              className="mt-3 rounded-lg border border-state-warning/50 bg-elevated px-3.5 py-2.5 text-xs text-fg-primary"
            >
              <strong>Spatial &amp; Weather Service Degraded (UNKNOWN_COVERAGE):</strong>{' '}
              {screeningError} No spatial layer can be treated as clear until live data responds.
            </div>
          )}
        </section>

        {/* Live Weather + Golden Hour Solar Schedule */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Weather Card */}
          <section className="space-y-4 rounded-2xl border border-border-subtle bg-elevated p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wind className="h-5 w-5 text-primary-500" aria-hidden="true" />
                <h2 className="text-base font-semibold text-fg-primary">
                  Live Shoot Weather Conditions
                </h2>
              </div>
              <span className="rounded-full border border-border-subtle bg-canvas px-2.5 py-0.5 font-mono text-[11px] font-medium text-fg-secondary">
                {isScreening
                  ? 'LOADING'
                  : screening?.weather.status === 'AVAILABLE'
                    ? 'LIVE'
                    : 'UNKNOWN_COVERAGE'}
              </span>
            </div>

            {screening?.weather.status === 'AVAILABLE' ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-border-subtle bg-canvas p-3">
                  <div className="text-xs text-fg-muted">Temperature</div>
                  <div className="mt-1 font-mono text-lg font-bold text-fg-primary">
                    {screening.weather.temperatureC?.toFixed(1)}°C
                  </div>
                  <div className="text-[11px] text-fg-muted">
                    {screening.weather.conditionDescription}
                  </div>
                </div>
                <div className="rounded-xl border border-border-subtle bg-canvas p-3">
                  <div className="text-xs text-fg-muted">Wind Speed</div>
                  <div className="mt-1 font-mono text-lg font-bold text-fg-primary">
                    {screening.weather.windSpeedKmh?.toFixed(1)} km/h
                  </div>
                  <div className="text-[11px] text-fg-muted">10m sustained</div>
                </div>
                <div className="rounded-xl border border-border-subtle bg-canvas p-3">
                  <div className="text-xs text-fg-muted">Wind Gusts</div>
                  <div className="mt-1 font-mono text-lg font-bold text-fg-primary">
                    {screening.weather.windGustsKmh?.toFixed(1)} km/h
                  </div>
                  <div className="text-[11px] text-fg-muted">Rigging / crane alert</div>
                </div>
                <div className="rounded-xl border border-border-subtle bg-canvas p-3">
                  <div className="flex items-center gap-1 text-xs text-fg-muted">
                    <CloudRain className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Precipitation</span>
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-fg-primary">
                    {screening.weather.precipitationMm?.toFixed(1)} mm
                  </div>
                  <div className="text-[11px] text-fg-muted">
                    RH {screening.weather.relativeHumidityPercent ?? '--'}%
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-3.5 text-xs text-fg-primary">
                <strong>UNKNOWN_COVERAGE:</strong>{' '}
                {describeCoverageReason(screening?.weather.unavailableReason ?? null)}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-border-subtle pt-3 text-xs text-fg-muted">
              <span>{screening?.weather.attribution ?? OPEN_METEO_ATTRIBUTION_TEXT}</span>
              <a
                href="https://open-meteo.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-primary-600 underline hover:text-primary-700"
              >
                Open-Meteo.com
              </a>
            </div>
          </section>

          {/* Solar & Golden Hour Card */}
          <section className="space-y-4 rounded-2xl border border-border-subtle bg-elevated p-5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sun className="h-5 w-5 text-state-warning" aria-hidden="true" />
                <h2 className="text-base font-semibold text-fg-primary">
                  Golden-Hour &amp; Solar Windows ({shootDate})
                </h2>
              </div>
              <span className="font-mono text-xs text-fg-muted">SAST (UTC+2)</span>
            </div>

            {solarSchedule ? (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-border-subtle bg-canvas p-3">
                    <div className="text-xs text-fg-muted">Sunrise / Sunset</div>
                    <div className="mt-1 font-mono text-sm font-bold text-fg-primary">
                      {solarSchedule.sunriseLocalSast ?? '--'} /{' '}
                      {solarSchedule.sunsetLocalSast ?? '--'}
                    </div>
                    <div className="text-[11px] text-fg-muted">
                      Daylight {formatDurationMinutes(solarSchedule.daylightDurationMinutes)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border-subtle bg-canvas p-3">
                    <div className="text-xs text-fg-muted">Morning Golden Hour</div>
                    <div className="mt-1 font-mono text-sm font-bold text-fg-primary">
                      {solarSchedule.morningGoldenHour.startLocalSast ?? '--'}–
                      {solarSchedule.morningGoldenHour.endLocalSast ?? '--'}
                    </div>
                    <div className="text-[11px] text-fg-muted">
                      Blue: {solarSchedule.morningBlueHour.startLocalSast ?? '--'}–
                      {solarSchedule.morningBlueHour.endLocalSast ?? '--'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border-subtle bg-canvas p-3">
                    <div className="text-xs text-fg-muted">Evening Golden Hour</div>
                    <div className="mt-1 font-mono text-sm font-bold text-fg-primary">
                      {solarSchedule.eveningGoldenHour.startLocalSast ?? '--'}–
                      {solarSchedule.eveningGoldenHour.endLocalSast ?? '--'}
                    </div>
                    <div className="text-[11px] text-fg-muted">
                      Blue: {solarSchedule.eveningBlueHour.startLocalSast ?? '--'}–
                      {solarSchedule.eveningBlueHour.endLocalSast ?? '--'}
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border-subtle bg-canvas p-3 text-xs text-fg-secondary">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>Solar Noon:</strong>{' '}
                      <span className="font-mono">{solarSchedule.solarNoonLocalSast}</span>
                    </span>
                    <span>
                      <strong>Peak Elevation:</strong>{' '}
                      <span className="font-mono">
                        {solarSchedule.solarNoonPosition.elevationDegrees}°
                      </span>
                    </span>
                    <span>
                      <strong>Azimuth:</strong>{' '}
                      <span className="font-mono">
                        {solarSchedule.solarNoonPosition.azimuthDegrees}° (
                        {solarSchedule.solarNoonPosition.compassDirection})
                      </span>
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-xs text-fg-muted">
                Enter valid coordinates and date to compute solar windows.
              </p>
            )}
          </section>
        </div>

        {/* Cited By-Law Checklist */}
        <section className="space-y-4 rounded-2xl border border-border-subtle bg-elevated p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-primary-500" aria-hidden="true" />
              <h2 className="text-base font-semibold text-fg-primary">
                Permit Lead-Time Checklist &amp; Triggered By-Laws
              </h2>
            </div>
            <span className="text-xs text-fg-muted">
              {compliance.checklist.length} action item{compliance.checklist.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="space-y-3">
            {compliance.checklist.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-border-subtle bg-canvas p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          item.required
                            ? 'bg-primary-500/15 text-primary-600'
                            : 'bg-muted text-fg-secondary'
                        }`}
                      >
                        {item.required ? 'Required' : 'Confirm'}
                      </span>
                      <h3 className="text-sm font-semibold text-fg-primary">{item.title}</h3>
                    </div>
                    <p className="text-xs text-fg-secondary">{item.reason}</p>
                    <p className="text-[11px] text-fg-muted">
                      <strong>Authority:</strong> {item.authority} &middot;{' '}
                      <strong>Citation:</strong> {item.citationText}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-lg border border-border-subtle bg-elevated px-2.5 py-1 font-mono text-xs font-semibold text-fg-primary">
                    {item.leadTimeWorkingDays} working days
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Spatial Overlays & Proximity Provenance */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="space-y-3 rounded-2xl border border-border-subtle bg-elevated p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <Landmark className="h-5 w-5 text-primary-500" aria-hidden="true" />
              <h2 className="text-base font-semibold text-fg-primary">
                Statutory &amp; Scenic Overlay Checks
              </h2>
            </div>

            {isScreening && !screening ? (
              <p className="text-xs text-fg-muted">Querying City of Cape Town and WCG layers...</p>
            ) : (
              <div className="space-y-2">
                {overlayLayers.map((layer) => (
                  <div
                    key={layer.key}
                    className="flex items-start justify-between gap-3 rounded-xl border border-border-subtle bg-canvas p-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-fg-primary">{layer.label}</div>
                      <div className="text-[11px] text-fg-muted">{layer.dataset}</div>
                      {layer.status === 'UNKNOWN_COVERAGE' && (
                        <div className="mt-1 text-xs text-state-warning">
                          {describeCoverageReason(layer.unavailableReason)}
                        </div>
                      )}
                      {layer.status === 'AVAILABLE' && layer.items.length > 0 && (
                        <div className="mt-1 text-xs text-fg-secondary">
                          Nearest: {layer.items[0].name} ({formatDistance(layer.items[0].distanceMeters)})
                        </div>
                      )}
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                        layer.status === 'UNKNOWN_COVERAGE'
                          ? 'bg-state-warning/15 text-state-warning'
                          : (layer.count ?? 0) > 0
                            ? 'bg-primary-500/15 text-primary-600'
                            : 'bg-state-success/15 text-state-success'
                      }`}
                    >
                      {layer.status === 'UNKNOWN_COVERAGE'
                        ? 'UNKNOWN_COVERAGE'
                        : (layer.count ?? 0) > 0
                          ? `${layer.count} FLAGGED`
                          : 'NONE NEARBY'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3 rounded-2xl border border-border-subtle bg-elevated p-5 shadow-sm">
            <div className="flex items-center gap-2">
              <Trees className="h-5 w-5 text-state-success" aria-hidden="true" />
              <h2 className="text-base font-semibold text-fg-primary">
                Parks, Parking, Transit &amp; Fire Station Proximity
              </h2>
            </div>

            {/* Nearest Fire Station */}
            {screening && (
              <div className="flex items-start justify-between gap-3 rounded-xl border border-border-subtle bg-canvas p-3">
                <div className="flex items-start gap-2.5">
                  <Flame className="mt-0.5 h-4 w-4 text-state-error" aria-hidden="true" />
                  <div>
                    <div className="text-sm font-medium text-fg-primary">Nearest Fire Station</div>
                    <div className="text-[11px] text-fg-muted">
                      {screening.nearestFireStation.dataset}
                    </div>
                    {screening.nearestFireStation.status === 'AVAILABLE' &&
                    screening.nearestFireStation.name ? (
                      <div className="mt-1 text-xs text-fg-secondary">
                        {screening.nearestFireStation.name} (
                        {formatDistance(screening.nearestFireStation.distanceMeters ?? 0)})
                      </div>
                    ) : (
                      <div className="mt-1 text-xs text-state-warning">
                        {describeCoverageReason(screening.nearestFireStation.unavailableReason)}
                      </div>
                    )}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                    screening.nearestFireStation.status === 'AVAILABLE'
                      ? 'bg-state-success/15 text-state-success'
                      : 'bg-state-warning/15 text-state-warning'
                  }`}
                >
                  {screening.nearestFireStation.status}
                </span>
              </div>
            )}

            <div className="space-y-2">
              {logisticsLayers.map((layer) => (
                <div
                  key={layer.key}
                  className="flex items-start justify-between gap-3 rounded-xl border border-border-subtle bg-canvas p-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-sm font-medium text-fg-primary">
                      {layer.key === 'parkingPt1' ? (
                        <Car className="h-3.5 w-3.5 text-primary-500" aria-hidden="true" />
                      ) : layer.key === 'mycitiStops' || layer.key === 'taxiRoutes' ? (
                        <Bus className="h-3.5 w-3.5 text-primary-500" aria-hidden="true" />
                      ) : null}
                      <span>{layer.label}</span>
                    </div>
                    <div className="text-[11px] text-fg-muted">{layer.dataset}</div>
                    {layer.status === 'UNKNOWN_COVERAGE' ? (
                      <div className="mt-1 text-xs text-state-warning">
                        {describeCoverageReason(layer.unavailableReason)}
                      </div>
                    ) : layer.items.length > 0 ? (
                      <div className="mt-1 text-xs text-fg-secondary">
                        Nearest: {layer.items[0].name} ({formatDistance(layer.items[0].distanceMeters)})
                      </div>
                    ) : (
                      <div className="mt-1 text-xs text-fg-muted">
                        No mapped features within {screening?.radiusMeters ?? 500} m
                      </div>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                      layer.status === 'UNKNOWN_COVERAGE'
                        ? 'bg-state-warning/15 text-state-warning'
                        : 'bg-muted text-fg-primary'
                    }`}
                  >
                    {layer.status === 'UNKNOWN_COVERAGE'
                      ? 'UNKNOWN_COVERAGE'
                      : `${layer.count ?? 0} within ${screening?.radiusMeters ?? 500}m`}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Indicative Disclaimer & Full Dossier CTA */}
        <section className="rounded-2xl border border-border-subtle bg-elevated p-5 shadow-sm">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex items-start gap-3">
              <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary-500" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-fg-primary">
                  Indicative Advisory Notice &amp; Data Attribution
                </h2>
                <p className="text-xs text-fg-secondary">{FILM_EVENTS_STATUTORY_DISCLAIMER}</p>
                <p className="text-[11px] text-fg-muted">
                  Sources: City of Cape Town Open Data Portal &middot; Western Cape Government
                  Spatial Data Warehouse &middot; {OPEN_METEO_ATTRIBUTION_TEXT}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsCheckoutOpen(true)}
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-primary-500 bg-primary-500/10 px-4 py-2 text-xs font-semibold text-primary-600 transition hover:bg-primary-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Order Commercial Site Dossier
            </button>
          </div>
        </section>
      </div>

      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={resolvedParcel?.erfNumber || erfInput}
            suburb={resolvedParcel?.suburb || suburbInput}
            user={auth?.user ?? null}
          />
        </Suspense>
      )}
    </div>
  );
};

export default FilmEventsScreenerPage;
