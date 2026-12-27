/**
 * ============================================================
 * FILE: src/components/solar/SitesTab.tsx
 * PURPOSE:
 *   Authenticated site creation, Cape Town erf/address lookup, roof
 *   plane digitization, and tenant-scoped CRUD inspector for /app/solar.
 *   All geometry writes USER_AUTHORED provenance in EPSG:4326 [lng, lat]
 *   and projects metric area in UTM Zone 34S (EPSG:32734).
 *
 * RESPONSIBILITIES:
 *   - Debounced (300ms) erf & street-address lookup via /api/search and
 *     /api/parcels/detail/:identifier inside RoofCaptureDialog
 *   - Seed closed EPSG:4326 roof polygons from parcel centroid/geometry
 *     with instant width, length, orientation, pitch, and azimuth controls
 *   - Collapse raw EPSG:4326 vertex entry into an optional Advanced Coordinates drawer
 *   - Support full tenant-scoped site CRUD: Create Site, Edit Site, Delete Site,
 *     Add Roof Plane, Edit Plane, and Delete Plane with confirmation dialogs
 *   - Hand off selected saved sites directly to Insights via Model in Insights
 *
 * ARCHITECTURE ROLE:
 *   Sites tab of /app/solar. Consumes /api/solar/sites* endpoints and shares
 *   selected-site state with SolarPage and InsightsTab.
 * ============================================================
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  Sun,
  Layers,
  MapPinIcon,
  CheckCircle2,
  Compass,
  Maximize2,
  FileBadge,
  Plus,
  AlertCircle,
  RefreshCw,
  Loader2,
  Search,
  Pencil,
  Trash2,
  ChevronDown,
  ChevronRight,
  TrendingUp,
} from 'lucide-react';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Badge,
  Button,
  ConfirmDialog,
} from '@/components/ui';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import {
  isNullIslandCoordinate,
  isWithinCapeTownBounds,
  type Position2D,
  type SolarSite,
  type RoofCapture,
} from '@/types/solar';
import {
  DEFAULT_CAPE_TOWN_CENTER,
  DEFAULT_ROOF_LENGTH_M,
  DEFAULT_ROOF_WIDTH_M,
  buildRoofPolygonFromDimensions,
  estimateRingDimensionsM,
  formatRingToVertexText,
  normalizeParcelLookupHit,
  parsePolygonVertices,
  type ParcelLookupHit,
} from '@/utils/solarRoofGeometry';
import { resolveApiUrl } from '@/utils/apiConfig';
import { auth } from '@/lib/firebase';

const PARCEL_SEARCH_DEBOUNCE_MS = 300;

async function buildSolarAuthHeaders(includeJson = false): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  const idToken = await auth.currentUser?.getIdToken().catch(() => null);
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  return headers;
}

function formatHttpError(status: number, fallback: string, serverError?: string): string {
  if (status === 401) {
    return serverError || 'Sign in required to access or modify workspace solar sites.';
  }
  if (status === 403) {
    return serverError || 'You do not have permission to modify solar sites in this workspace.';
  }
  return serverError || fallback;
}

export type RoofCaptureDialogMode = 'create-site' | 'add-plane' | 'edit-plane';

interface RoofCaptureDialogProps {
  open: boolean;
  mode?: RoofCaptureDialogMode;
  targetSite?: SolarSite | null;
  initialPlane?: RoofCapture | null;
  onClose: () => void;
  onCreated?: (site: SolarSite) => void;
  onSaved?: (site: SolarSite, activePlaneId?: string) => void;
}

export const RoofCaptureDialog: React.FC<RoofCaptureDialogProps> = ({
  open,
  mode = 'create-site',
  targetSite = null,
  initialPlane = null,
  onClose,
  onCreated,
  onSaved,
}) => {
  const initialGeometry = React.useMemo(() => {
    if (mode === 'edit-plane' && initialPlane?.coordinates?.[0]) {
      const ring = initialPlane.coordinates[0];
      const dims = estimateRingDimensionsM(ring);
      return {
        center: dims.center,
        widthM: dims.widthM,
        lengthM: dims.lengthM,
        verticesText: formatRingToVertexText(ring),
      };
    }
    const baseCenter =
      mode === 'add-plane' && targetSite && isWithinCapeTownBounds(targetSite.centerCoordinate)
        ? targetSite.centerCoordinate
        : DEFAULT_CAPE_TOWN_CENTER;
    const defaultRing = buildRoofPolygonFromDimensions(
      baseCenter,
      DEFAULT_ROOF_WIDTH_M,
      DEFAULT_ROOF_LENGTH_M,
      0
    );
    return {
      center: baseCenter,
      widthM: DEFAULT_ROOF_WIDTH_M,
      lengthM: DEFAULT_ROOF_LENGTH_M,
      verticesText: formatRingToVertexText(defaultRing),
    };
  }, [initialPlane, mode, targetSite]);

  const [siteName, setSiteName] = useState('');
  const [address, setAddress] = useState('');
  const [erfNumber, setErfNumber] = useState('');
  const [planeName, setPlaneName] = useState(() =>
    mode === 'edit-plane' && initialPlane?.name
      ? initialPlane.name
      : mode === 'add-plane'
        ? `Roof Plane ${(targetSite?.roofCaptures.length ?? 0) + 1}`
        : 'Main North Roof Plane'
  );
  const [pitchDegrees, setPitchDegrees] = useState(() =>
    mode === 'edit-plane' && initialPlane ? String(initialPlane.pitchDegrees) : '20'
  );
  const [azimuthDegrees, setAzimuthDegrees] = useState(() =>
    mode === 'edit-plane' && initialPlane ? String(initialPlane.azimuthDegrees) : '0'
  );
  const [anchorCenter, setAnchorCenter] = useState<Position2D>(initialGeometry.center);
  const [roofWidthM, setRoofWidthM] = useState(String(initialGeometry.widthM));
  const [roofLengthM, setRoofLengthM] = useState(String(initialGeometry.lengthM));
  const [orientationDegrees, setOrientationDegrees] = useState('0');
  const [verticesText, setVerticesText] = useState(initialGeometry.verticesText);
  const [advancedCoordsOpen, setAdvancedCoordsOpen] = useState(false);

  // Debounced erf/address lookup state (create-site mode)
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResults, setLookupResults] = useState<ParcelLookupHit[]>([]);
  const [lookupSearched, setLookupSearched] = useState(false);
  const [selectedParcelNotice, setSelectedParcelNotice] = useState<string | null>(null);
  const [resolvingParcelDetail, setResolvingParcelDetail] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Sync polygon vertices immediately whenever dimension controls change (no debounce)
  const applyDimensionsToPolygon = useCallback(
    (center: Position2D, nextWidthRaw: string, nextLengthRaw: string, nextOrientationRaw: string) => {
      const w = Number(nextWidthRaw);
      const l = Number(nextLengthRaw);
      const orient = Number(nextOrientationRaw);
      if (!Number.isFinite(w) || !Number.isFinite(l) || w <= 0 || l <= 0) {
        return;
      }
      const ring = buildRoofPolygonFromDimensions(center, w, l, Number.isFinite(orient) ? orient : 0);
      setVerticesText(formatRingToVertexText(ring));
    },
    []
  );

  const executeParcelSearch = useCallback(async (queryText: string, signal?: AbortSignal) => {
    const trimmed = queryText.trim();
    if (trimmed.length < 2) {
      setLookupResults([]);
      setLookupError(null);
      setLookupSearched(false);
      setLookupLoading(false);
      return;
    }

    setLookupLoading(true);
    setLookupError(null);
    try {
      const headers = await buildSolarAuthHeaders(false);
      const res = await fetch(
        resolveApiUrl(`/api/search?q=${encodeURIComponent(trimmed)}`),
        { headers, signal }
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(formatHttpError(res.status, `Parcel lookup failed (HTTP ${res.status}).`, payload?.error));
      }
      const rawHits = Array.isArray(payload?.hits) ? payload.hits : [];
      const normalized = rawHits
        .map((item: unknown) =>
          item && typeof item === 'object' ? normalizeParcelLookupHit(item as Record<string, unknown>) : null
        )
        .filter((h: ParcelLookupHit | null): h is ParcelLookupHit => h !== null);
      setLookupResults(normalized);
      setLookupSearched(true);
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setLookupError(err instanceof Error ? err.message : 'Unable to search Cape Town parcels.');
      setLookupResults([]);
      setLookupSearched(true);
    } finally {
      if (!signal?.aborted) {
        setLookupLoading(false);
      }
    }
  }, []);

  // Debounce parcel lookup by 300ms
  useEffect(() => {
    if (mode !== 'create-site') return;
    const trimmed = lookupQuery.trim();
    if (trimmed.length < 2) {
      setLookupResults([]);
      setLookupError(null);
      setLookupSearched(false);
      setLookupLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void executeParcelSearch(trimmed, controller.signal);
    }, PARCEL_SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [executeParcelSearch, lookupQuery, mode]);

  const handleSelectParcelHit = async (hit: ParcelLookupHit) => {
    setFormError(null);
    setSelectedParcelNotice(null);
    setSiteName(hit.name);
    setAddress(hit.address);
    setErfNumber(hit.erfNumber);

    let resolvedHit = hit;
    let partialNotice: string | null = null;

    if (hit.objectId !== undefined) {
      setResolvingParcelDetail(true);
      try {
        const headers = await buildSolarAuthHeaders(false);
        const detailRes = await fetch(
          resolveApiUrl(`/api/parcels/detail/${encodeURIComponent(String(hit.objectId))}`),
          { headers }
        );
        if (detailRes.ok) {
          const detailData = await detailRes.json().catch(() => null);
          if (detailData && typeof detailData === 'object') {
            const enriched = normalizeParcelLookupHit(detailData as Record<string, unknown>);
            if (enriched) {
              resolvedHit = {
                ...hit,
                ...enriched,
                center: enriched.center ?? hit.center,
                geometryRing: enriched.geometryRing ?? hit.geometryRing,
              };
            }
          }
        } else if (detailRes.status === 401 || detailRes.status === 403) {
          partialNotice = 'Parcel geometry detail requires authorization; seeded roof footprint from search centroid.';
        } else {
          partialNotice = 'Parcel boundary detail unavailable; seeded editable roof footprint from parcel centroid.';
        }
      } catch {
        partialNotice = 'Parcel boundary detail could not be loaded; seeded editable roof footprint from parcel centroid.';
      } finally {
        setResolvingParcelDetail(false);
      }
    }

    if (resolvedHit.name) setSiteName(resolvedHit.name);
    if (resolvedHit.address) setAddress(resolvedHit.address);
    if (resolvedHit.erfNumber) setErfNumber(resolvedHit.erfNumber);

    if (resolvedHit.geometryRing && resolvedHit.geometryRing.length >= 4) {
      const dims = estimateRingDimensionsM(resolvedHit.geometryRing);
      setAnchorCenter(dims.center);
      setRoofWidthM(String(dims.widthM));
      setRoofLengthM(String(dims.lengthM));
      setVerticesText(formatRingToVertexText(resolvedHit.geometryRing));
      setSelectedParcelNotice(
        `Seeded roof footprint from ${resolvedHit.erfNumber || resolvedHit.name} (${dims.center[0].toFixed(4)}, ${dims.center[1].toFixed(4)}).`
      );
      setLookupResults([]);
      setLookupSearched(false);
      return;
    }

    if (!resolvedHit.center || isNullIslandCoordinate(resolvedHit.center) || !isWithinCapeTownBounds(resolvedHit.center)) {
      setFormError(
        'Selected parcel lacks valid Cape Town EPSG:4326 coordinates. Choose another parcel or adjust coordinates in Advanced Coordinates.'
      );
      return;
    }

    setAnchorCenter(resolvedHit.center);
    const w = Number(roofWidthM) || DEFAULT_ROOF_WIDTH_M;
    const l = Number(roofLengthM) || DEFAULT_ROOF_LENGTH_M;
    const orient = Number(orientationDegrees) || 0;
    const seededRing = buildRoofPolygonFromDimensions(resolvedHit.center, w, l, orient);
    setVerticesText(formatRingToVertexText(seededRing));
    setSelectedParcelNotice(
      partialNotice ||
        `Seeded roof footprint at ${resolvedHit.erfNumber || resolvedHit.name} (${resolvedHit.center[0].toFixed(4)}, ${resolvedHit.center[1].toFixed(4)}).`
    );
    setLookupResults([]);
    setLookupSearched(false);
  };

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);

    if (mode === 'create-site') {
      const trimmedName = siteName.trim();
      if (!trimmedName) {
        setFormError('Site name is required.');
        return;
      }
    }

    const parsed = parsePolygonVertices(verticesText);
    if (parsed.error || !parsed.ring || !parsed.center) {
      setFormError(parsed.error || 'Invalid roof polygon coordinates.');
      return;
    }

    const pitch = Number(pitchDegrees);
    const azimuth = Number(azimuthDegrees);
    if (!Number.isFinite(pitch) || pitch < 0 || pitch > 90) {
      setFormError('Pitch must be between 0° and 90°.');
      return;
    }
    if (!Number.isFinite(azimuth) || azimuth < 0 || azimuth > 360) {
      setFormError('Azimuth must be between 0° and 360°.');
      return;
    }

    setSubmitting(true);
    try {
      const headers = await buildSolarAuthHeaders(true);

      if (mode === 'create-site') {
        const bodyPayload: Record<string, unknown> = {
          name: siteName.trim(),
          primaryCrs: 'EPSG:32734',
          centerCoordinate: parsed.center,
          roofCaptures: [
            {
              name: planeName.trim() || 'Primary Rooftop',
              coordinates: [parsed.ring],
              pitchDegrees: pitch,
              azimuthDegrees: azimuth,
              crs: 'EPSG:32734',
              provenance: 'USER_AUTHORED',
            },
          ],
        };
        if (address.trim()) bodyPayload.address = address.trim();
        if (erfNumber.trim()) bodyPayload.erfNumber = erfNumber.trim();

        const response = await fetch(resolveApiUrl('/api/solar/sites'), {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyPayload),
        });

        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.site) {
          throw new Error(
            formatHttpError(response.status, `Failed to save solar site (HTTP ${response.status}).`, payload?.error)
          );
        }

        const created = payload.site as SolarSite;
        onCreated?.(created);
        onSaved?.(created, created.roofCaptures[0]?.id);
        onClose();
        return;
      }

      if (mode === 'add-plane' && targetSite) {
        const response = await fetch(
          resolveApiUrl(`/api/solar/sites/${encodeURIComponent(targetSite.id)}/roofs`),
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: planeName.trim() || `Roof Plane ${targetSite.roofCaptures.length + 1}`,
              coordinates: [parsed.ring],
              pitchDegrees: pitch,
              azimuthDegrees: azimuth,
              crs: 'EPSG:32734',
              provenance: 'USER_AUTHORED',
            }),
          }
        );

        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.site) {
          throw new Error(
            formatHttpError(response.status, `Failed to add roof plane (HTTP ${response.status}).`, payload?.error)
          );
        }

        const updatedSite = payload.site as SolarSite;
        const addedPlaneId = (payload.roofCapture as RoofCapture | undefined)?.id;
        onSaved?.(updatedSite, addedPlaneId);
        onClose();
        return;
      }

      if (mode === 'edit-plane' && targetSite && initialPlane) {
        const updatedCaptures = targetSite.roofCaptures.map((cap) =>
          cap.id === initialPlane.id
            ? {
                id: cap.id,
                name: planeName.trim() || cap.name || 'Primary Rooftop',
                coordinates: [parsed.ring],
                pitchDegrees: pitch,
                azimuthDegrees: azimuth,
                crs: cap.crs,
                provenance: 'USER_AUTHORED' as const,
              }
            : {
                id: cap.id,
                name: cap.name,
                coordinates: cap.coordinates,
                pitchDegrees: cap.pitchDegrees,
                azimuthDegrees: cap.azimuthDegrees,
                crs: cap.crs,
                provenance: cap.provenance,
              }
        );

        const response = await fetch(
          resolveApiUrl(`/api/solar/sites/${encodeURIComponent(targetSite.id)}`),
          {
            method: 'PATCH',
            headers,
            body: JSON.stringify({ roofCaptures: updatedCaptures }),
          }
        );

        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.site) {
          throw new Error(
            formatHttpError(response.status, `Failed to update roof plane (HTTP ${response.status}).`, payload?.error)
          );
        }

        onSaved?.(payload.site as SolarSite, initialPlane.id);
        onClose();
      }
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Unable to save roof geometry.');
    } finally {
      setSubmitting(false);
    }
  };

  const approxAreaM2 = Math.max(
    0,
    Math.round((Number(roofWidthM) || 0) * (Number(roofLengthM) || 0))
  );

  const dialogHeading =
    mode === 'add-plane'
      ? `Add Roof Plane — ${targetSite?.name ?? 'Active Site'}`
      : mode === 'edit-plane'
        ? `Edit Roof Plane — ${initialPlane?.name ?? 'Rooftop Plane'}`
        : 'Capture Roof Site';

  const submitLabel =
    mode === 'add-plane'
      ? 'Add Roof Plane'
      : mode === 'edit-plane'
        ? 'Save Roof Plane'
        : 'Save Roof Site';

  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen && !submitting) onClose(); }}>
      <DialogContent
        size="md"
        hideCloseButton
        className="bg-surface-100 text-surface-900 rounded-xl p-6 shadow-2xl flex flex-col gap-4 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <DialogTitle className="text-lg">{dialogHeading}</DialogTitle>
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting}>
            Close
          </Button>
        </div>

        <DialogDescription className="text-xs text-surface-600">
          {mode === 'create-site'
            ? 'Search a Cape Town erf number or street address to seed an editable rooftop footprint in EPSG:4326 ([longitude, latitude]), projected in UTM Zone 34S with USER_AUTHORED provenance.'
            : 'Adjust roof plane dimensions, pitch, and azimuth. Geometry is validated against Cape Town bounds and projected in UTM Zone 34S.'}
        </DialogDescription>

        <form onSubmit={handleSubmit} className="space-y-3">
          {formError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-start gap-2"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          {/* Inline debounced Cape Town erf & address lookup (create-site mode) */}
          {mode === 'create-site' && (
            <div className="space-y-2 p-3 rounded-lg bg-surface-50 border border-surface-200">
              <label htmlFor="solar-parcel-lookup" className="text-xs font-semibold text-surface-700 flex items-center gap-1.5">
                <Search className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                Lookup Cape Town Erf or Street Address
              </label>
              <div className="relative">
                <input
                  id="solar-parcel-lookup"
                  type="search"
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  placeholder="Type erf number or street address (e.g. 582, Long Street, Camps Bay)…"
                  className="w-full px-3 py-2 bg-surface-100 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                {(lookupLoading || resolvingParcelDetail) && (
                  <Loader2
                    className="h-4 w-4 text-primary-600 animate-spin absolute right-3 top-2.5"
                    aria-hidden="true"
                  />
                )}
              </div>

              {lookupError && (
                <div
                  role="alert"
                  className="p-2 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-center justify-between gap-2"
                >
                  <span>{lookupError}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void executeParcelSearch(lookupQuery)}
                    className="h-6 text-[11px] gap-1 shrink-0"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    Retry
                  </Button>
                </div>
              )}

              {lookupResults.length > 0 && (
                <ul
                  aria-label="Matching Cape Town parcels"
                  className="max-h-36 overflow-y-auto divide-y divide-surface-200 rounded-lg border border-surface-200 bg-surface-100"
                >
                  {lookupResults.map((hit) => (
                    <li key={hit.id}>
                      <button
                        type="button"
                        onClick={() => void handleSelectParcelHit(hit)}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-surface-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-surface-900 truncate">{hit.name}</div>
                          <div className="text-surface-600 truncate">
                            {[hit.erfNumber, hit.suburb].filter(Boolean).join(' · ') || 'Cape Town parcel'}
                          </div>
                        </div>
                        {hit.isDemo && (
                          <Badge variant="outline" className="text-[10px] bg-surface-200 text-surface-700 shrink-0">
                            Sample
                          </Badge>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {lookupSearched && !lookupLoading && !lookupError && lookupResults.length === 0 && (
                <p className="text-xs text-surface-500">
                  No matching Cape Town parcels found. You can enter site details and adjust roof dimensions below.
                </p>
              )}

              {selectedParcelNotice && (
                <div className="p-2 rounded-lg bg-state-success-bg border border-state-success-border text-xs text-state-success flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{selectedParcelNotice}</span>
                </div>
              )}
            </div>
          )}

          {mode === 'create-site' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="solar-site-name" className="text-xs font-semibold text-surface-700">
                    Site Name *
                  </label>
                  <input
                    id="solar-site-name"
                    type="text"
                    required
                    value={siteName}
                    onChange={(e) => setSiteName(e.target.value)}
                    placeholder="e.g. Kloof Street Commercial Roof"
                    className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="solar-site-erf" className="text-xs font-semibold text-surface-700">
                    ERF Number
                  </label>
                  <input
                    id="solar-site-erf"
                    type="text"
                    value={erfNumber}
                    onChange={(e) => setErfNumber(e.target.value)}
                    placeholder="e.g. ERF 8921"
                    className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="solar-site-address" className="text-xs font-semibold text-surface-700">
                    Street Address
                  </label>
                  <input
                    id="solar-site-address"
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="e.g. 142 Bree Street, Cape Town"
                    className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="solar-plane-name" className="text-xs font-semibold text-surface-700">
                    Roof Plane Label
                  </label>
                  <input
                    id="solar-plane-name"
                    type="text"
                    value={planeName}
                    onChange={(e) => setPlaneName(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
              </div>
            </>
          )}

          {mode !== 'create-site' && (
            <div className="space-y-1">
              <label htmlFor="solar-plane-name" className="text-xs font-semibold text-surface-700">
                Roof Plane Label
              </label>
              <input
                id="solar-plane-name"
                type="text"
                value={planeName}
                onChange={(e) => setPlaneName(e.target.value)}
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          )}

          {/* Simple Roof Dimension Controls (instant updates, no debounce) */}
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <label htmlFor="solar-roof-width" className="text-xs font-semibold text-surface-700">
                Width (m)
              </label>
              <input
                id="solar-roof-width"
                type="number"
                min={2.5}
                max={220}
                step={0.5}
                value={roofWidthM}
                onChange={(e) => {
                  const val = e.target.value;
                  setRoofWidthM(val);
                  applyDimensionsToPolygon(anchorCenter, val, roofLengthM, orientationDegrees);
                }}
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="solar-roof-length" className="text-xs font-semibold text-surface-700">
                Length (m)
              </label>
              <input
                id="solar-roof-length"
                type="number"
                min={2.5}
                max={220}
                step={0.5}
                value={roofLengthM}
                onChange={(e) => {
                  const val = e.target.value;
                  setRoofLengthM(val);
                  applyDimensionsToPolygon(anchorCenter, roofWidthM, val, orientationDegrees);
                }}
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="solar-roof-orientation" className="text-xs font-semibold text-surface-700">
                Orientation (°)
              </label>
              <input
                id="solar-roof-orientation"
                type="number"
                min={0}
                max={360}
                value={orientationDegrees}
                onChange={(e) => {
                  const val = e.target.value;
                  setOrientationDegrees(val);
                  applyDimensionsToPolygon(anchorCenter, roofWidthM, roofLengthM, val);
                }}
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="solar-plane-pitch" className="text-xs font-semibold text-surface-700">
                Pitch (°)
              </label>
              <input
                id="solar-plane-pitch"
                type="number"
                min={0}
                max={90}
                value={pitchDegrees}
                onChange={(e) => setPitchDegrees(e.target.value)}
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="solar-plane-azimuth" className="text-xs font-semibold text-surface-700">
                Azimuth (°, 0 = North)
              </label>
              <input
                id="solar-plane-azimuth"
                type="number"
                min={0}
                max={360}
                value={azimuthDegrees}
                onChange={(e) => setAzimuthDegrees(e.target.value)}
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          <div className="px-3 py-2 rounded-lg bg-surface-50 border border-surface-200 flex flex-wrap items-center justify-between gap-2 text-xs text-surface-600">
            <span>
              Footprint: <strong className="text-surface-900">~{approxAreaM2.toLocaleString()} m²</strong> centered at{' '}
              <span className="font-mono text-surface-900">
                [{anchorCenter[0].toFixed(4)}, {anchorCenter[1].toFixed(4)}]
              </span>
            </span>
            <Badge variant="outline" className="text-[10px] bg-primary-50 text-primary-700 border-primary-200">
              EPSG:4326 Closed Ring
            </Badge>
          </div>

          {/* Collapsed Advanced Coordinates Section */}
          <div className="rounded-lg border border-surface-200 bg-surface-50">
            <button
              type="button"
              aria-expanded={advancedCoordsOpen}
              onClick={() => setAdvancedCoordsOpen((prev) => !prev)}
              className="w-full px-3 py-2 text-xs font-semibold text-surface-700 flex items-center justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-lg"
            >
              <span className="flex items-center gap-1.5">
                {advancedCoordsOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                )}
                Advanced Coordinates (EPSG:4326)
              </span>
              <span className="text-[11px] font-normal text-surface-500">
                {advancedCoordsOpen ? 'Hide raw vertices' : 'Optional manual override'}
              </span>
            </button>

            {advancedCoordsOpen && (
              <div className="px-3 pb-3 space-y-1">
                <label htmlFor="solar-polygon-vertices" className="text-xs font-medium text-surface-600">
                  Roof Polygon Vertices (one &quot;longitude, latitude&quot; per line; auto-closed)
                </label>
                <textarea
                  id="solar-polygon-vertices"
                  rows={4}
                  value={verticesText}
                  onChange={(e) => setVerticesText(e.target.value)}
                  className="w-full px-3 py-2 bg-surface-100 border border-border-control rounded-lg text-xs font-mono text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={submitting} className="gap-1.5">
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Saving…
                </>
              ) : (
                submitLabel
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};

interface EditSiteDialogProps {
  open: boolean;
  site: SolarSite;
  onClose: () => void;
  onUpdated: (site: SolarSite) => void;
}

const EditSiteDialog: React.FC<EditSiteDialogProps> = ({ open, site, onClose, onUpdated }) => {
  const [name, setName] = useState(site.name);
  const [erfNumber, setErfNumber] = useState(site.erfNumber ?? '');
  const [address, setAddress] = useState(site.address ?? '');
  const [description, setDescription] = useState(site.description ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Site name is required.');
      return;
    }

    setSubmitting(true);
    try {
      const headers = await buildSolarAuthHeaders(true);
      const response = await fetch(
        resolveApiUrl(`/api/solar/sites/${encodeURIComponent(site.id)}`),
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            name: trimmedName,
            erfNumber: erfNumber.trim(),
            address: address.trim(),
            description: description.trim(),
          }),
        }
      );

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.site) {
        throw new Error(
          formatHttpError(response.status, `Failed to update solar site (HTTP ${response.status}).`, payload?.error)
        );
      }

      onUpdated(payload.site as SolarSite);
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Unable to update site metadata.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen && !submitting) onClose(); }}>
      <DialogContent
        size="md"
        hideCloseButton
        className="bg-surface-100 text-surface-900 rounded-xl p-6 shadow-2xl flex flex-col gap-4"
      >
        <div className="flex items-center justify-between">
          <DialogTitle className="text-lg">Edit Site Metadata</DialogTitle>
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting}>
            Close
          </Button>
        </div>

        <DialogDescription className="text-xs text-surface-600">
          Update the site name, ERF number, street address, or notes for this workspace site.
        </DialogDescription>

        <form onSubmit={handleSubmit} className="space-y-3">
          {formError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-start gap-2"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="edit-solar-site-name" className="text-xs font-semibold text-surface-700">
              Site Name *
            </label>
            <input
              id="edit-solar-site-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="edit-solar-site-erf" className="text-xs font-semibold text-surface-700">
                ERF Number
              </label>
              <input
                id="edit-solar-site-erf"
                type="text"
                value={erfNumber}
                onChange={(e) => setErfNumber(e.target.value)}
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="edit-solar-site-address" className="text-xs font-semibold text-surface-700">
                Street Address
              </label>
              <input
                id="edit-solar-site-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="edit-solar-site-description" className="text-xs font-semibold text-surface-700">
              Notes
            </label>
            <input
              id="edit-solar-site-description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional site notes"
              className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={submitting} className="gap-1.5">
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Saving…
                </>
              ) : (
                'Save Changes'
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export interface SitesTabProps {
  selectedSiteId?: string | null;
  onSelectSite?: (site: SolarSite | null) => void;
  onModelInInsights?: (site: SolarSite) => void;
  onSitesMutated?: () => void;
}

export const SitesTab: React.FC<SitesTabProps> = ({
  selectedSiteId = null,
  onSelectSite,
  onModelInInsights,
  onSitesMutated,
}) => {
  const [sites, setSites] = useState<SolarSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [internalSelectedSiteId, setInternalSelectedSiteId] = useState<string>(() => selectedSiteId ?? '');
  const [activeRoofId, setActiveRoofId] = useState<string>('');
  const [dialogMode, setDialogMode] = useState<RoofCaptureDialogMode | null>(null);
  const [editingPlane, setEditingPlane] = useState<RoofCapture | null>(null);
  const [editSiteOpen, setEditSiteOpen] = useState(false);
  const [confirmDeleteSiteOpen, setConfirmDeleteSiteOpen] = useState(false);
  const [confirmDeletePlane, setConfirmDeletePlane] = useState<RoofCapture | null>(null);
  const [mutating, setMutating] = useState(false);

  useEffect(() => {
    if (selectedSiteId !== null && selectedSiteId !== undefined) {
      setInternalSelectedSiteId(selectedSiteId);
    }
  }, [selectedSiteId]);

  const loadSites = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const headers = await buildSolarAuthHeaders(false);
      const response = await fetch(resolveApiUrl('/api/solar/sites'), {
        headers,
        signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          formatHttpError(response.status, `Failed to load solar sites (HTTP ${response.status}).`, payload?.error)
        );
      }

      const list = Array.isArray(payload?.sites) ? (payload.sites as SolarSite[]) : [];
      setSites(list);
      setInternalSelectedSiteId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev;
        return list[0]?.id ?? '';
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to load saved solar sites.');
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadSites(controller.signal);
    return () => controller.abort();
  }, [loadSites]);

  const selectedSite: SolarSite | undefined =
    sites.find((s) => s.id === internalSelectedSiteId) ?? sites[0];

  const activeRoof: RoofCapture | undefined = selectedSite
    ? selectedSite.roofCaptures.find((r) => r.id === activeRoofId) ?? selectedSite.roofCaptures[0]
    : undefined;

  const handleSelectSiteLocal = (site: SolarSite) => {
    setInternalSelectedSiteId(site.id);
    setActiveRoofId(site.roofCaptures[0]?.id ?? '');
    onSelectSite?.(site);
  };

  const handleDialogSaved = (savedSite: SolarSite, nextPlaneId?: string) => {
    setMutationError(null);
    setSites((prev) => {
      const exists = prev.some((s) => s.id === savedSite.id);
      return exists ? prev.map((s) => (s.id === savedSite.id ? savedSite : s)) : [savedSite, ...prev];
    });
    setInternalSelectedSiteId(savedSite.id);
    setActiveRoofId(nextPlaneId ?? savedSite.roofCaptures[0]?.id ?? '');
    onSelectSite?.(savedSite);
    onSitesMutated?.();
  };

  const handleSiteMetadataUpdated = (updatedSite: SolarSite) => {
    setMutationError(null);
    setSites((prev) => prev.map((s) => (s.id === updatedSite.id ? updatedSite : s)));
    onSelectSite?.(updatedSite);
    onSitesMutated?.();
  };

  const handleConfirmDeleteSite = async () => {
    if (!selectedSite) return;
    setMutating(true);
    setMutationError(null);
    try {
      const headers = await buildSolarAuthHeaders(false);
      const response = await fetch(
        resolveApiUrl(`/api/solar/sites/${encodeURIComponent(selectedSite.id)}`),
        {
          method: 'DELETE',
          headers,
        }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          formatHttpError(response.status, `Failed to delete solar site (HTTP ${response.status}).`, payload?.error)
        );
      }

      const remaining = sites.filter((s) => s.id !== selectedSite.id);
      setSites(remaining);
      const nextSite = remaining[0] ?? null;
      setInternalSelectedSiteId(nextSite?.id ?? '');
      setActiveRoofId(nextSite?.roofCaptures[0]?.id ?? '');
      onSelectSite?.(nextSite);
      onSitesMutated?.();
      setConfirmDeleteSiteOpen(false);
    } catch (err: unknown) {
      setMutationError(err instanceof Error ? err.message : 'Unable to delete solar site.');
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmDeletePlane = async () => {
    if (!selectedSite || !confirmDeletePlane) return;
    setMutating(true);
    setMutationError(null);
    try {
      const headers = await buildSolarAuthHeaders(true);
      const remainingCaptures = selectedSite.roofCaptures
        .filter((cap) => cap.id !== confirmDeletePlane.id)
        .map((cap) => ({
          id: cap.id,
          name: cap.name,
          coordinates: cap.coordinates,
          pitchDegrees: cap.pitchDegrees,
          azimuthDegrees: cap.azimuthDegrees,
          crs: cap.crs,
          provenance: cap.provenance,
        }));

      const response = await fetch(
        resolveApiUrl(`/api/solar/sites/${encodeURIComponent(selectedSite.id)}`),
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ roofCaptures: remainingCaptures }),
        }
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.site) {
        throw new Error(
          formatHttpError(response.status, `Failed to remove roof plane (HTTP ${response.status}).`, payload?.error)
        );
      }

      const updatedSite = payload.site as SolarSite;
      setSites((prev) => prev.map((s) => (s.id === updatedSite.id ? updatedSite : s)));
      setActiveRoofId(updatedSite.roofCaptures[0]?.id ?? '');
      onSelectSite?.(updatedSite);
      onSitesMutated?.();
      setConfirmDeletePlane(null);
    } catch (err: unknown) {
      setMutationError(err instanceof Error ? err.message : 'Unable to delete roof plane.');
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 h-full">
      {/* Site Header */}
      <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-surface-200">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 rounded-lg bg-state-warning/10 text-state-warning">
              <Sun className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-surface-900">
              Solar Sites &amp; Rooftop Digitizer
            </h2>
            <Badge variant="outline" className="text-xs bg-primary-50 text-primary-700 border-primary-200">
              Tenant-Scoped
            </Badge>
          </div>
          <p className="text-sm text-surface-600">
            Authenticated site creation, Cape Town parcel lookup, rooftop plane management, and metric area projection in UTM Zone 34S.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-100 border border-surface-200 text-xs font-medium text-surface-700">
            <Layers className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <span>CRS:</span>
            <span className="font-semibold text-surface-900">{selectedSite?.primaryCrs ?? 'EPSG:32734'}</span>
            <span className="text-[10px] text-surface-500">(UTM Zone 34S)</span>
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-state-success/10 border border-state-success/20 text-xs font-semibold text-state-success">
            <CheckCircle2 className="h-4 w-4 text-state-success" aria-hidden="true" />
            <span>Cape Town Bounds Validated</span>
          </div>

          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingPlane(null);
              setDialogMode('create-site');
            }}
            className="gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Capture Roof Site
          </Button>
        </div>
      </header>

      {mutationError && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{mutationError}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => setMutationError(null)} className="h-7 text-xs">
            Dismiss
          </Button>
        </div>
      )}

      {loading ? (
        <div
          className="p-10 flex flex-col items-center justify-center gap-2 bg-surface-50 rounded-xl border border-surface-200"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="h-6 w-6 text-primary-600 animate-spin" aria-hidden="true" />
          <span className="text-xs text-surface-500">Loading workspace solar sites…</span>
        </div>
      ) : error ? (
        <div
          className="p-10 flex flex-col items-center justify-center text-center gap-3 bg-surface-50 rounded-xl border border-surface-200"
          role="alert"
        >
          <AlertCircle className="h-8 w-8 text-state-error" aria-hidden="true" />
          <div className="space-y-1 max-w-md">
            <p className="text-sm font-semibold text-surface-900">Unable to load solar sites</p>
            <p className="text-xs text-surface-600">{error}</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadSites()} className="gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : !selectedSite ? (
        <div className="p-10 flex flex-col items-center justify-center text-center gap-3 bg-surface-50 rounded-xl border border-surface-200">
          <Sun className="h-8 w-8 text-state-warning" aria-hidden="true" />
          <div className="space-y-1 max-w-md">
            <p className="text-sm font-semibold text-surface-900">No saved solar sites yet</p>
            <p className="text-xs text-surface-600">
              Capture your first Cape Town rooftop polygon by searching an erf number or street address to calculate its UTM Zone 34S metric area and save it to your workspace.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingPlane(null);
              setDialogMode('create-site');
            }}
            className="gap-1.5 mt-1"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Capture Roof Site
          </Button>
        </div>
      ) : (
        <>
          {/* Site selector when multiple tenant sites exist */}
          {sites.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-surface-600 uppercase tracking-wider">Saved Sites:</span>
              {sites.map((site) => (
                <Button
                  key={site.id}
                  type="button"
                  size="sm"
                  variant={site.id === selectedSite.id ? 'default' : 'outline'}
                  onClick={() => handleSelectSiteLocal(site)}
                  className="text-xs"
                >
                  {site.name}
                </Button>
              ))}
            </div>
          )}

          {/* Site Metadata */}
          <section>
            <Card className="bg-surface-100 border-surface-200 shadow-sm">
              <CardHeader className="pb-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <CardTitle className="text-lg text-surface-900 font-bold">
                      {selectedSite.name}
                    </CardTitle>
                    <CardDescription className="text-xs text-surface-600 flex flex-wrap items-center gap-2 mt-1">
                      <span className="flex items-center gap-1">
                        <MapPinIcon className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                        {selectedSite.address || 'Address Unspecified'}
                      </span>
                      <span>•</span>
                      <span>{selectedSite.erfNumber || 'Cadastral Parcel'}</span>
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="text-right">
                      <div className="text-xs text-surface-500">Cumulative Roof Area</div>
                      <div className="text-xl font-extrabold text-surface-900">
                        {selectedSite.totalRoofAreaM2.toLocaleString()} m²
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {onModelInInsights && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => onModelInInsights(selectedSite)}
                          className="gap-1.5 text-xs"
                        >
                          <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                          Model in Insights
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setEditSiteOpen(true)}
                        className="gap-1 text-xs"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit Site
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirmDeleteSiteOpen(true)}
                        className="gap-1 text-xs text-state-error border-state-error-border"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Delete Site
                      </Button>
                    </div>
                  </div>
                </div>
              </CardHeader>
            </Card>
          </section>

          {/* Roof Captures */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 flex-1 min-h-0">
            <aside className="lg:col-span-1 space-y-3 min-h-0 flex flex-col">
              <div className="flex items-center justify-between shrink-0">
                <h3 className="text-sm font-semibold text-surface-800 uppercase tracking-wider">
                  Roof Planes ({selectedSite.roofCaptures.length})
                </h3>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs gap-1 border-surface-300"
                  onClick={() => {
                    setEditingPlane(null);
                    setDialogMode('add-plane');
                  }}
                >
                  <Plus className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                  Add Roof Plane
                </Button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 min-h-0">
                {selectedSite.roofCaptures.map((capture) => {
                  const isSelected = capture.id === activeRoof?.id;
                  return (
                    <button
                      key={capture.id}
                      type="button"
                      onClick={() => setActiveRoofId(capture.id)}
                      className={`w-full text-left p-3 rounded-lg border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                        isSelected
                          ? 'bg-surface-100 border-primary-500 shadow-sm ring-1 ring-primary-500'
                          : 'bg-surface-100 border-surface-200 hover:border-surface-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-surface-900">{capture.name || 'Rooftop Plane'}</span>
                        <Badge variant="outline" className="text-[10px] bg-surface-200 text-surface-700">
                          {capture.crs}
                        </Badge>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-xs text-surface-600">
                        <span>Area: {capture.estimatedAreaM2} m²</span>
                        <span>Pitch: {capture.pitchDegrees}°</span>
                      </div>
                    </button>
                  );
                })}
                {selectedSite.roofCaptures.length === 0 && (
                  <div className="p-4 rounded-lg bg-surface-50 border border-surface-200 text-xs text-surface-600 text-center space-y-2">
                    <p>No roof planes attached to this site yet.</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingPlane(null);
                        setDialogMode('add-plane');
                      }}
                      className="text-xs gap-1"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add Roof Plane
                    </Button>
                  </div>
                )}
              </div>
            </aside>

            {/* Capture Details */}
            <section className="lg:col-span-2 space-y-4 min-h-0 flex flex-col" aria-labelledby="capture-details-heading">
              {activeRoof ? (
                <Card className="bg-surface-100 border-surface-200 shadow-sm flex-1 min-h-0">
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <CardTitle id="capture-details-heading" className="text-base text-surface-900">
                          {activeRoof.name || 'Rooftop Plane'}
                        </CardTitle>
                        <CardDescription className="text-xs text-surface-500">
                          Capture ID: {activeRoof.id}
                        </CardDescription>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className="bg-primary-600 text-fg-on-primary text-xs">
                          {activeRoof.provenance}
                        </Badge>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditingPlane(activeRoof);
                            setDialogMode('edit-plane');
                          }}
                          className="h-7 text-xs gap-1"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          Edit Plane
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirmDeletePlane(activeRoof)}
                          className="h-7 text-xs gap-1 text-state-error border-state-error-border"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          Delete Plane
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-5 flex-1 min-h-0 overflow-y-auto">
                    {/* Metric Diagnostics Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
                      <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                        <div className="text-[11px] text-surface-500 flex items-center gap-1">
                          <Maximize2 className="h-3 w-3" aria-hidden="true" />
                          Area (Metric)
                        </div>
                        <div className="text-base font-bold text-surface-900 mt-1">
                          {activeRoof.estimatedAreaM2} m²
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                        <div className="text-[11px] text-surface-500 flex items-center gap-1">
                          <Sun className="h-3 w-3" aria-hidden="true" />
                          Pitch Angle
                        </div>
                        <div className="text-base font-bold text-surface-900 mt-1">
                          {activeRoof.pitchDegrees}°
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                        <div className="text-[11px] text-surface-500 flex items-center gap-1">
                          <Compass className="h-3 w-3" aria-hidden="true" />
                          Azimuth
                        </div>
                        <div className="text-base font-bold text-surface-900 mt-1">
                          {activeRoof.azimuthDegrees}° ({activeRoof.azimuthDegrees === 0 ? 'North' : 'Angled'})
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-surface-200/60 border border-surface-200">
                        <div className="text-[11px] text-surface-500 flex items-center gap-1">
                          <FileBadge className="h-3 w-3" aria-hidden="true" />
                          Linear Rings
                        </div>
                        <div className="text-base font-bold text-surface-900 mt-1">
                          {activeRoof.coordinates.length} Ring(s)
                        </div>
                      </div>
                    </div>

                    {/* Polygon Ring Coordinate Inspector */}
                    <div className="p-4 rounded-lg bg-surface-900 text-surface-100 font-mono text-xs space-y-2 flex-1 min-h-0 overflow-y-auto">
                      <div className="flex items-center justify-between text-surface-400 text-[11px] shrink-0">
                        <span>GeoJSON Polygon Exterior Ring Coordinates [lng, lat]</span>
                        <span className="text-state-success font-semibold">Closed &amp; Valid</span>
                      </div>
                      <div className="max-h-32 overflow-y-auto space-y-1">
                        {activeRoof.coordinates[0]?.map((pt, idx) => (
                          <div key={idx} className="flex justify-between text-surface-300">
                            <span>Point {idx + 1}:</span>
                            <span>[{pt[0].toFixed(6)}, {pt[1].toFixed(6)}]</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <div className="p-8 flex flex-col items-center justify-center bg-surface-100 rounded-lg border border-surface-200 text-surface-500 text-sm flex-1">
                  No rooftop capture selected.
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {dialogMode && (
        <RoofCaptureDialog
          open={true}
          mode={dialogMode}
          targetSite={selectedSite ?? null}
          initialPlane={editingPlane}
          onClose={() => {
            setDialogMode(null);
            setEditingPlane(null);
          }}
          onSaved={handleDialogSaved}
        />
      )}

      {editSiteOpen && selectedSite && (
        <EditSiteDialog
          open={editSiteOpen}
          site={selectedSite}
          onClose={() => setEditSiteOpen(false)}
          onUpdated={handleSiteMetadataUpdated}
        />
      )}

      <ConfirmDialog
        open={confirmDeleteSiteOpen}
        onOpenChange={setConfirmDeleteSiteOpen}
        title="Delete solar site?"
        description={
          selectedSite
            ? `Permanently delete "${selectedSite.name}" and its ${selectedSite.roofCaptures.length} roof plane(s) from this workspace. This action cannot be undone.`
            : 'Permanently delete this solar site?'
        }
        confirmText="Delete Site"
        cancelText="Cancel"
        variant="destructive"
        isLoading={mutating}
        onConfirm={() => void handleConfirmDeleteSite()}
      />

      <ConfirmDialog
        open={confirmDeletePlane !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDeletePlane(null);
        }}
        title="Delete roof plane?"
        description={
          confirmDeletePlane
            ? `Remove "${confirmDeletePlane.name || 'Rooftop Plane'}" (${confirmDeletePlane.estimatedAreaM2} m²) from "${selectedSite?.name ?? 'this site'}". Total roof area will be recalculated.`
            : 'Remove this roof plane?'
        }
        confirmText="Delete Plane"
        cancelText="Cancel"
        variant="destructive"
        isLoading={mutating}
        onConfirm={() => void handleConfirmDeletePlane()}
      />
    </div>
  );
};
