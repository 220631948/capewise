/**
 * ============================================================
 * FILE: src/pages/GridCapacityScreenerPage.tsx
 * PURPOSE:
 *   Public route (/grid-capacity) exposing CapeWise's City of Cape Town
 *   electrical grid capacity screener (DATA-032) backed by the rate-limited
 *   bounded preview endpoint GET /api/public/infrastructure/grid-capacity.
 *
 * RESPONSIBILITIES:
 *   - Allow unauthenticated visitors to screen Cape Town coordinates or parcels
 *   - Sync lng, lat, erf, suburb, and sg26 query parameters cleanly in the URL
 *   - Display indicative energizability tier, primary main substation, voltage band,
 *     Eskom direct-supply caveat, statutory notice, and DATA-032 attribution
 *   - Wire lazy CommercialSnapshotCheckoutModal with initialProfile='TIER_2_FEASIBILITY' (R450)
 *     and Pro/Team workspace signup CTA
 *
 * ARCHITECTURE ROLE:
 *   Public page route ('/grid-capacity') under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - GridCapacityScreenerPage
 *   - CAPE_TOWN_GRID_PRESETS
 *
 * DEPENDENCIES:
 *   - react, react-router, lucide-react
 *   - @/hooks/useRouteMeta, @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/Button
 *   - @/components/commercial/CoctAddressAutocompleteInput
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - @/components/infrastructure/GridCapacityPublicPreviewCard
 *   - @/services/infrastructure/gridCapacityClient
 *   - @/utils/gridCapacityScreenerUrl
 *
 * DATA FLOW:
 *   Input: URL query parameters (lng, lat, erf, suburb, sg26) or user form/address input
 *   Output: Bounded PublicGridCapacityPreview card + R450 TIER_2_FEASIBILITY checkout modal
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Connected PublicParcelContext hydration via resolveInitialPublicParcel,
 *     address/parcel sync, and Clear parcel action.
 *   - 2026-12-30: Created for public /grid-capacity screener launch.
 *
 * AI AGENT NOTES:
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to protect public chunk budgets.
 *   - Never fabricate capacity approvals or expose raw MVA/breaker/fault telemetry.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowRight,
  Link as LinkIcon,
  MapPin,
  RefreshCw,
  Search,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  resolveInitialPublicParcel,
  useOptionalPublicParcel,
} from '@/contexts/PublicParcelContext';
import { Button } from '@/components/ui/Button';
import {
  CoctAddressAutocompleteInput,
  type CoctAddressSuggestion,
} from '@/components/commercial/CoctAddressAutocompleteInput';
import { GridCapacityPublicPreviewCard } from '@/components/infrastructure/GridCapacityPublicPreviewCard';
import {
  fetchPublicGridCapacity,
  type PublicGridCapacityClientDeps,
} from '@/services/infrastructure/gridCapacityClient';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_UNMAPPED_SUPPLY_NOTE,
} from '@/services/infrastructure/gridCapacityService';
import type { PublicGridCapacityPreview } from '@/types/gridCapacity';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';
import {
  buildGridCapacityScreenerSearchParams,
  parseGridScreenerCoords,
} from '@/utils/gridCapacityScreenerUrl';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

export interface GridCapacityPreset {
  id: string;
  label: string;
  suburb: string;
  lng: number;
  lat: number;
}

export const CAPE_TOWN_GRID_PRESETS: readonly GridCapacityPreset[] = [
  { id: 'cbd', label: 'Cape Town CBD', suburb: 'CAPE TOWN CITY CENTRE', lng: 18.4241, lat: -33.9249 },
  { id: 'maitland', label: 'Maitland Industrial', suburb: 'MAITLAND', lng: 18.4800, lat: -33.9200 },
  { id: 'claremont', label: 'Claremont Commercial', suburb: 'CLAREMONT', lng: 18.4648, lat: -33.9806 },
  { id: 'bellville', label: 'Bellville Node', suburb: 'BELLVILLE', lng: 18.6294, lat: -33.9001 },
] as const;

type ScreenerFetchState =
  | { kind: 'idle' }
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; preview: PublicGridCapacityPreview }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

const SLOW_NETWORK_MS = 6_000;

export interface GridCapacityScreenerPageProps {
  clientDeps?: PublicGridCapacityClientDeps;
}

export const GridCapacityScreenerPage: React.FC<GridCapacityScreenerPageProps> = ({
  clientDeps,
}) => {
  useRouteMeta({
    title: 'Cape Town Electrical Grid Capacity Screener — CapeWise GIS',
    description:
      'Screen indicative City of Cape Town electrical substation energizability before signup, check Eskom direct-supply caveats, and order a R450 Feasibility Dossier.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const user = useOptionalAuth()?.user ?? null;
  const publicParcel = useOptionalPublicParcel();

  const initialCoords = parseGridScreenerCoords(
    searchParams.get('lng'),
    searchParams.get('lat'),
  );
  const urlErf = searchParams.get('erf')?.trim() ?? '';
  const urlSuburb = searchParams.get('suburb')?.trim() ?? '';
  const urlSg26 = searchParams.get('sg26')?.trim().toUpperCase() ?? '';
  const resolvedInitial = resolveInitialPublicParcel(
    {
      erf: urlErf || null,
      suburb: urlSuburb || null,
      sg26: urlSg26 || null,
    },
    publicParcel?.parcel,
  );
  const initialErf = resolvedInitial.parcel.erf ?? '';
  const initialSuburb = resolvedInitial.parcel.suburb ?? '';
  const initialSg26 = resolvedInitial.parcel.sg26 ?? '';

  const [lngInput, setLngInput] = useState<string>(
    initialCoords ? String(initialCoords[0]) : '18.4241',
  );
  const [latInput, setLatInput] = useState<string>(
    initialCoords ? String(initialCoords[1]) : '-33.9249',
  );
  const [erfInput, setErfInput] = useState<string>(initialErf);
  const [suburbInput, setSuburbInput] = useState<string>(initialSuburb);
  const [sg26Input, setSg26Input] = useState<string>(initialSg26);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [activeQuery, setActiveQuery] = useState<{
    lng: number;
    lat: number;
    sg26: string | null;
  } | null>(
    initialCoords
      ? { lng: initialCoords[0], lat: initialCoords[1], sg26: initialSg26 || null }
      : null,
  );
  const [fetchState, setFetchState] = useState<ScreenerFetchState>({ kind: 'idle' });
  const [reloadTick, setReloadTick] = useState(0);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const runIdRef = useRef(0);
  const syncedInitialUrlRef = useRef(false);

  useEffect(() => {
    if (syncedInitialUrlRef.current || !publicParcel) return;
    syncedInitialUrlRef.current = true;
    if (urlErf || urlSuburb || urlSg26) {
      publicParcel.replaceParcel({
        erf: urlErf,
        suburb: urlSuburb,
        sg26: urlSg26 || null,
      });
    }
  }, [publicParcel, urlErf, urlSuburb, urlSg26]);

  const syncUrlParams = useCallback(
    (next: {
      lng: number | null;
      lat: number | null;
      erf: string;
      suburb: string;
      sg26: string;
    }) => {
      const nextParams = buildGridCapacityScreenerSearchParams({
        lng: next.lng,
        lat: next.lat,
        erf: next.erf || null,
        suburb: next.suburb || null,
        sg26: next.sg26 || null,
      });
      setSearchParams(
        (prev) => (prev.toString() === nextParams.toString() ? prev : nextParams),
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const setPublicParcel = publicParcel?.setParcel;

  useEffect(() => {
    if (!activeQuery) {
      setFetchState({ kind: 'idle' });
      return;
    }

    const runId = ++runIdRef.current;
    const controller = new AbortController();
    setFetchState({ kind: 'loading', slow: false });

    const slowTimer = setTimeout(() => {
      if (runIdRef.current === runId) {
        setFetchState({ kind: 'loading', slow: true });
      }
    }, SLOW_NETWORK_MS);

    fetchPublicGridCapacity(
      {
        sg26: activeQuery.sg26,
        center: [activeQuery.lng, activeQuery.lat],
      },
      { ...clientDeps, signal: controller.signal },
    )
      .then((outcome) => {
        clearTimeout(slowTimer);
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        switch (outcome.kind) {
          case 'ok':
          case 'unavailable':
            setFetchState({ kind: 'ready', preview: outcome.preview });
            if (outcome.preview.parcelSg26) {
              setPublicParcel?.({ sg26: outcome.preview.parcelSg26 });
            }
            break;
          case 'offline':
            setFetchState({ kind: 'offline' });
            break;
          case 'error':
            setFetchState({ kind: 'error', message: outcome.message });
            break;
        }
      })
      .catch(() => {
        clearTimeout(slowTimer);
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        setFetchState({
          kind: 'error',
          message: 'Electrical grid capacity preview could not be loaded.',
        });
      });

    return () => {
      clearTimeout(slowTimer);
      controller.abort();
    };
  }, [activeQuery, reloadTick, clientDeps, setPublicParcel]);

  const runScreening = useCallback(
    (lng: number, lat: number, erf: string, suburb: string, sg26: string) => {
      const valid = extractValidLngLat([lng, lat], NULL_ISLAND_EPSILON_1E4);
      if (!valid) {
        setValidationError(
          'Enter valid Cape Town longitude (e.g. 18.4241) and latitude (e.g. -33.9249) coordinates outside [0, 0].',
        );
        return;
      }
      setValidationError(null);
      setActiveQuery({ lng: valid[0], lat: valid[1], sg26: sg26.trim() || null });
      if (erf.trim() || suburb.trim() || sg26.trim()) {
        publicParcel?.setParcel({
          erf: erf.trim(),
          suburb: suburb.trim(),
          sg26: sg26.trim().toUpperCase() || null,
        });
      }
      syncUrlParams({
        lng: valid[0],
        lat: valid[1],
        erf,
        suburb,
        sg26,
      });
    },
    [publicParcel, syncUrlParams],
  );

  const handleSubmit = useCallback(
    (event: React.SyntheticEvent<HTMLFormElement>) => {
      event.preventDefault();
      const parsedLng = Number(lngInput.trim());
      const parsedLat = Number(latInput.trim());
      runScreening(parsedLng, parsedLat, erfInput, suburbInput, sg26Input);
    },
    [lngInput, latInput, erfInput, suburbInput, sg26Input, runScreening],
  );

  const handleAddressMatch = useCallback(
    (match: CoctAddressSuggestion) => {
      const nextErf = match.erfNumber?.trim() ?? '';
      const nextSuburb = match.suburb?.trim() ?? '';
      const nextSg26 = match.sg26Code?.trim().toUpperCase() ?? '';
      setErfInput(nextErf);
      setSuburbInput(nextSuburb);
      setSg26Input(nextSg26);

      if (nextErf || nextSuburb || nextSg26) {
        publicParcel?.setParcel({
          erf: nextErf,
          suburb: nextSuburb,
          sg26: nextSg26 || null,
          zoning: match.zoning ?? null,
          extentM2: typeof match.extentM2 === 'number' ? match.extentM2 : null,
        });
      }

      if (match.coordinates) {
        const valid = extractValidLngLat(match.coordinates, NULL_ISLAND_EPSILON_1E4);
        if (valid) {
          setLngInput(valid[0].toFixed(5));
          setLatInput(valid[1].toFixed(5));
          runScreening(valid[0], valid[1], nextErf, nextSuburb, nextSg26);
          return;
        }
      }
      syncUrlParams({
        lng: activeQuery?.lng ?? null,
        lat: activeQuery?.lat ?? null,
        erf: nextErf,
        suburb: nextSuburb,
        sg26: nextSg26,
      });
    },
    [activeQuery, publicParcel, runScreening, syncUrlParams],
  );

  const handleClearParcel = useCallback(() => {
    setErfInput('');
    setSuburbInput('');
    setSg26Input('');
    setValidationError(null);
    syncUrlParams({
      lng: activeQuery?.lng ?? null,
      lat: activeQuery?.lat ?? null,
      erf: '',
      suburb: '',
      sg26: '',
    });
    publicParcel?.clearParcel();
  }, [activeQuery, publicParcel, syncUrlParams]);

  const handlePresetClick = useCallback(
    (preset: GridCapacityPreset) => {
      setLngInput(String(preset.lng));
      setLatInput(String(preset.lat));
      setSuburbInput(preset.suburb);
      runScreening(preset.lng, preset.lat, erfInput, preset.suburb, sg26Input);
    },
    [erfInput, sg26Input, runScreening],
  );

  const handleOrderFeasibilityDossier = useCallback(() => {
    setCheckoutOpen(true);
  }, []);

  const retry = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  const mapHref = useMemo(() => {
    const params = new URLSearchParams();
    if (erfInput.trim()) params.set('erf', erfInput.trim());
    if (suburbInput.trim()) params.set('suburb', suburbInput.trim());
    params.set('tab', 'planning');
    return `/app/map?${params.toString()}`;
  }, [erfInput, suburbInput]);

  return (
    <div className="public-editorial min-h-screen bg-canvas text-fg-primary py-12 px-4 sm:px-6 lg:px-8">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 max-w-4xl mx-auto flex items-center gap-2 text-xs font-mono text-fg-secondary uppercase tracking-wider"
      >
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center gap-1 hover:text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <LinkIcon className="w-3 h-3" aria-hidden="true" /> Home
        </Link>
        <span aria-hidden="true">&rsaquo;</span>
        <span className="text-fg-secondary">Grid Capacity Screener</span>
      </nav>

      <div className="max-w-4xl mx-auto space-y-8">
        <header className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-elevated border border-border-default text-primary-400 text-xs font-semibold tracking-wide uppercase">
            <Zap className="w-4 h-4" aria-hidden="true" />
            Free Public Infrastructure Screener · CoCT DATA-032
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-fg-primary">
            Cape Town Electrical Grid Capacity Screener
          </h1>
          <p className="text-sm sm:text-base text-fg-secondary leading-relaxed max-w-2xl">
            Screen whether a Cape Town site sits inside an indicative energizable or constrained
            City of Cape Town main substation zone before committing to land acquisition or solar
            PV engineering.
          </p>
        </header>

        <section
          aria-labelledby="grid-screener-form-heading"
          className="rounded-xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2
                id="grid-screener-form-heading"
                className="text-base font-semibold text-fg-primary"
              >
                Screen by Cape Town Address, Parcel, or Coordinate
              </h2>
              <p className="text-xs text-fg-secondary">
                Search a street address to auto-fill parcel coordinates, pick a quick metro node, or
                enter EPSG:4326 longitude and latitude directly.
              </p>
            </div>
            {(erfInput.trim() ||
              suburbInput.trim() ||
              sg26Input.trim() ||
              publicParcel?.hasActiveParcel) && (
              <button
                type="button"
                onClick={handleClearParcel}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted hover:bg-canvas px-3 py-1.5 text-xs font-semibold text-fg-secondary hover:text-fg-primary transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Clear parcel
              </button>
            )}
          </div>

          <CoctAddressAutocompleteInput
            id="grid-capacity-address-search"
            variant="editorial"
            label="Search Cape Town street address (optional)"
            placeholder="e.g. 12 Kloof Nek Road, Gardens"
            helperText="Selecting a Cape Town address auto-fills the Erf number, suburb, and coordinates."
            onSelectMatch={handleAddressMatch}
          />

          <div className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
              Quick Metro Presets
            </span>
            <div className="flex flex-wrap gap-2">
              {CAPE_TOWN_GRID_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handlePresetClick(preset)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted hover:bg-canvas px-3 py-2 text-xs font-semibold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <MapPin className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="grid-lng-input"
                  className="block text-xs font-semibold text-fg-secondary"
                >
                  Longitude (EPSG:4326)
                </label>
                <input
                  id="grid-lng-input"
                  name="lng"
                  type="text"
                  inputMode="decimal"
                  value={lngInput}
                  onChange={(e) => setLngInput(e.target.value)}
                  placeholder="18.4241"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="grid-lat-input"
                  className="block text-xs font-semibold text-fg-secondary"
                >
                  Latitude (EPSG:4326)
                </label>
                <input
                  id="grid-lat-input"
                  name="lat"
                  type="text"
                  inputMode="decimal"
                  value={latInput}
                  onChange={(e) => setLatInput(e.target.value)}
                  placeholder="-33.9249"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm font-mono text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="grid-erf-input"
                  className="block text-xs font-semibold text-fg-secondary"
                >
                  Erf Number (for Dossier)
                </label>
                <input
                  id="grid-erf-input"
                  name="erf"
                  type="text"
                  value={erfInput}
                  onChange={(e) => setErfInput(e.target.value)}
                  placeholder="e.g. 20488"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="grid-suburb-input"
                  className="block text-xs font-semibold text-fg-secondary"
                >
                  Suburb (optional)
                </label>
                <input
                  id="grid-suburb-input"
                  name="suburb"
                  type="text"
                  value={suburbInput}
                  onChange={(e) => setSuburbInput(e.target.value)}
                  placeholder="e.g. MAITLAND"
                  className="w-full min-h-[44px] rounded-lg border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                />
              </div>
            </div>

            {validationError && (
              <p
                role="alert"
                className="rounded-lg border border-state-error/40 bg-state-error/10 px-3 py-2 text-xs text-state-error"
              >
                {validationError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                size="sm"
                variant="default"
                className="min-h-[44px] px-5 text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary cursor-pointer"
              >
                <Search className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Check Grid Capacity
              </Button>

              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!erfInput.trim()}
                onClick={handleOrderFeasibilityDossier}
                className="min-h-[44px] px-4 text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                Order R450 Feasibility Dossier
              </Button>

              <Link
                to={mapHref}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-control bg-muted hover:bg-canvas px-4 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Inspect on Live Map
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </form>
        </section>

        {fetchState.kind === 'idle' && (
          <section
            aria-label="Grid capacity screener overview"
            className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
          >
            <h2 className="text-sm font-semibold text-fg-primary">
              What the Free Preview Includes
            </h2>
            <p className="text-xs sm:text-sm text-fg-secondary leading-relaxed">
              Submit a Cape Town coordinate or select an address above to check indicative
              energizability (<span className="font-mono text-fg-primary">ENERGIZABLE</span>,{' '}
              <span className="font-mono text-fg-primary">CONSTRAINED</span>, or{' '}
              <span className="font-mono text-fg-primary">ESKOM_OR_UNMAPPED</span>), the serving
              main substation name, and voltage band.
            </p>
            <p className="text-xs text-fg-secondary leading-relaxed">{GRID_UNMAPPED_SUPPLY_NOTE}</p>
            <p className="text-xs text-fg-secondary leading-relaxed">
              {GRID_CAPACITY_STATUTORY_NOTICE}
            </p>
          </section>
        )}

        {fetchState.kind === 'loading' && (
          <div
            className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
            aria-busy="true"
            aria-live="polite"
          >
            <div className="h-4 w-2/5 rounded bg-muted animate-pulse" />
            <div className="h-3 w-4/5 rounded bg-muted animate-pulse" />
            <div className="h-3 w-3/5 rounded bg-muted animate-pulse" />
            {fetchState.slow && (
              <p className="text-xs text-fg-secondary">
                The municipal electricity capacity register is responding slowly — still working…
              </p>
            )}
          </div>
        )}

        {fetchState.kind === 'ready' && (
          <div className="space-y-3">
            <GridCapacityPublicPreviewCard
              preview={fetchState.preview}
              erfNumber={erfInput}
              suburb={suburbInput}
              onOrderFeasibilityDossier={handleOrderFeasibilityDossier}
            />
            {fetchState.preview.energizabilityTier === 'UPSTREAM_UNAVAILABLE' && (
              <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={retry}>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry Lookup
              </Button>
            )}
          </div>
        )}

        {fetchState.kind === 'offline' && (
          <div className="rounded-xl border border-border-default bg-elevated p-5 space-y-3">
            <div className="flex items-start gap-3">
              <WifiOff className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
              <p className="text-sm text-fg-secondary">
                You appear to be offline. Electrical grid capacity will load once your connection
                returns.
              </p>
            </div>
            <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={retry}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
            </Button>
          </div>
        )}

        {fetchState.kind === 'error' && (
          <div
            className="rounded-xl border border-state-error/40 bg-elevated p-5 space-y-3"
            role="alert"
          >
            <p className="text-sm text-state-error">{fetchState.message}</p>
            <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={retry}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
            </Button>
          </div>
        )}

        <footer className="rounded-xl border border-border-default bg-elevated p-5 text-xs text-fg-secondary flex flex-wrap items-center justify-between gap-3">
          <span>
            Source (DATA-032): City of Cape Town Open Data Portal (Energy &amp; Climate Change
            Directorate). Indicative planning snapshot only.
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to="/rates"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Rates Calculator
            </Link>
            <Link
              to="/second-dwelling"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Second-Dwelling Screener
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Terms
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Privacy
            </Link>
          </div>
        </footer>
      </div>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user}
            erfNumber={erfInput.trim()}
            suburb={suburbInput.trim()}
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}
    </div>
  );
};
