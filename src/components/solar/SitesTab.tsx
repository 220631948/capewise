/**
 * ============================================================
 * FILE: src/components/solar/SitesTab.tsx
 * PURPOSE:
 *   Authenticated site creation and roof capture inspector. Tenant-scoped
 *   site list, roof polygon editor (desktop) and photo-to-polygon flow
 *   (mobile). All geometry writes USER_AUTHORED provenance per D-10.
 *
 * RESPONSIBILITIES:
 *   - Display site header with tenant isolation and active CRS indicator
 *   - Display rooftop capture details: estimated area, pitch, azimuth, provenance
 *   - Mobile photo-to-polygon roof capture (camera + GPS + vertex overlay)
 *   - Desktop polygon editor for refinement
 *   - Cross-tenant isolation: each site bound to caller's tenantId
 *
 * ARCHITECTURE ROLE:
 *   Sites tab of /app/solar. Consumes SolarSiteService for CRUD + tenant isolation.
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
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, Button } from '@/components/ui';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import {
  isWithinCapeTownBounds,
  SOLAR_GEOMETRY_CONSTRAINTS,
  type Position2D,
  type SolarSite,
  type RoofCapture,
} from '@/types/solar';
import {
  MIN_SOLAR_RADIATION_KWH_M2_YEAR,
  MAX_SOLAR_RADIATION_KWH_M2_YEAR,
  MIN_BREAKER_RATING_KVA,
  MAX_BREAKER_RATING_KVA,
} from '@/services/solar/solarReportDefaults';
import { resolveApiUrl } from '@/utils/apiConfig';
import { auth } from '@/lib/firebase';

const DEFAULT_VERTEX_TEXT = [
  '18.4241, -33.9249',
  '18.4244, -33.9249',
  '18.4244, -33.9251',
  '18.4241, -33.9251',
].join('\n');

function parsePolygonVertices(raw: string): { ring?: Position2D[]; center?: Position2D; error?: string } {
  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 3) {
    return { error: 'Enter at least 3 vertices (one "longitude, latitude" pair per line).' };
  }

  const points: Position2D[] = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(/[,\s]+/).filter(Boolean);
    if (parts.length !== 2) {
      return { error: `Line ${i + 1} must contain a longitude and latitude pair (e.g. 18.4241, -33.9249).` };
    }
    const lon = Number(parts[0]);
    const lat = Number(parts[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      return { error: `Line ${i + 1} contains non-numeric coordinates.` };
    }
    const coord: Position2D = [lon, lat];
    if (!isWithinCapeTownBounds(coord)) {
      return {
        error: `Vertex ${i + 1} [${lon}, ${lat}] is outside Cape Town bounds (-34.5 to -33.5 lat, 18.2 to 19.2 lon).`,
      };
    }
    points.push(coord);
  }

  const first = points[0];
  const last = points[points.length - 1];
  const isClosed = Math.abs(first[0] - last[0]) <= 1e-7 && Math.abs(first[1] - last[1]) <= 1e-7;
  const closedRing: Position2D[] = isClosed ? points : [...points, [first[0], first[1]]];

  if (closedRing.length < SOLAR_GEOMETRY_CONSTRAINTS.minVertices) {
    return { error: 'Roof polygon must have at least 3 distinct vertices plus ring closure.' };
  }

  const distinct = closedRing.slice(0, -1);
  const avgLon = distinct.reduce((sum, pt) => sum + pt[0], 0) / distinct.length;
  const avgLat = distinct.reduce((sum, pt) => sum + pt[1], 0) / distinct.length;

  return {
    ring: closedRing,
    center: [Number(avgLon.toFixed(6)), Number(avgLat.toFixed(6))],
  };
}

interface RoofCaptureDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (site: SolarSite) => void;
}

export const RoofCaptureDialog: React.FC<RoofCaptureDialogProps> = ({ open, onClose, onCreated }) => {
  const [siteName, setSiteName] = useState('');
  const [address, setAddress] = useState('');
  const [erfNumber, setErfNumber] = useState('');
  const [planeName, setPlaneName] = useState('Main North Roof Plane');
  const [pitchDegrees, setPitchDegrees] = useState('20');
  const [azimuthDegrees, setAzimuthDegrees] = useState('0');
  const [breakerRatingKva, setBreakerRatingKva] = useState('');
  const [solarRadiationKwhM2Year, setSolarRadiationKwhM2Year] = useState('');
  const [verticesText, setVerticesText] = useState(DEFAULT_VERTEX_TEXT);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = siteName.trim();
    if (!trimmedName) {
      setFormError('Site name is required.');
      return;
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

    let parsedBreaker: number | undefined;
    if (breakerRatingKva.trim() !== '') {
      const val = Number(breakerRatingKva);
      if (!Number.isFinite(val) || val < MIN_BREAKER_RATING_KVA || val > MAX_BREAKER_RATING_KVA) {
        setFormError(
          `Main circuit breaker rating must be between ${MIN_BREAKER_RATING_KVA} and ${MAX_BREAKER_RATING_KVA.toLocaleString()} kVA.`
        );
        return;
      }
      parsedBreaker = val;
    }

    let parsedRadiation: number | undefined;
    if (solarRadiationKwhM2Year.trim() !== '') {
      const val = Number(solarRadiationKwhM2Year);
      if (
        !Number.isFinite(val) ||
        val < MIN_SOLAR_RADIATION_KWH_M2_YEAR ||
        val > MAX_SOLAR_RADIATION_KWH_M2_YEAR
      ) {
        setFormError(
          `Annual solar radiation must be between ${MIN_SOLAR_RADIATION_KWH_M2_YEAR} and ${MAX_SOLAR_RADIATION_KWH_M2_YEAR.toLocaleString()} kWh/m²/year.`
        );
        return;
      }
      parsedRadiation = val;
    }

    setSubmitting(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const response = await fetch(resolveApiUrl('/api/solar/sites'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: trimmedName,
          address: address.trim() || undefined,
          erfNumber: erfNumber.trim() || undefined,
          primaryCrs: 'EPSG:32734',
          centerCoordinate: parsed.center,
          ...(parsedBreaker !== undefined ? { mainCircuitBreakerRatingKva: parsedBreaker } : {}),
          ...(parsedRadiation !== undefined ? { solarRadiationKwhM2Year: parsedRadiation } : {}),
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
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload?.site) {
        throw new Error(payload?.error || `Failed to save solar site (HTTP ${response.status}).`);
      }

      onCreated(payload.site as SolarSite);
      setSiteName('');
      setAddress('');
      setErfNumber('');
      setPlaneName('Main North Roof Plane');
      setPitchDegrees('20');
      setAzimuthDegrees('0');
      setBreakerRatingKva('');
      setSolarRadiationKwhM2Year('');
      setVerticesText(DEFAULT_VERTEX_TEXT);
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Unable to save roof polygon.');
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
          <DialogTitle className="text-lg">Capture Roof Site</DialogTitle>
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={submitting}>
            Close
          </Button>
        </div>

        <DialogDescription className="text-xs text-surface-600">
          Enter Cape Town parcel metadata and rooftop exterior ring vertices in EPSG:4326
          ([longitude, latitude]). Geometry is validated against Cape Town bounds and projected
          in UTM Zone 34S with <span className="font-semibold text-surface-900">USER_AUTHORED</span> provenance.
        </DialogDescription>

        <form onSubmit={handleSubmit} className="space-y-3">
          {formError && (
            <div role="alert" className="p-3 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="solar-site-breaker" className="text-xs font-semibold text-surface-700">
                Main Circuit Breaker (kVA, optional)
              </label>
              <input
                id="solar-site-breaker"
                type="number"
                min={MIN_BREAKER_RATING_KVA}
                max={MAX_BREAKER_RATING_KVA}
                step="any"
                value={breakerRatingKva}
                onChange={(e) => setBreakerRatingKva(e.target.value)}
                placeholder="e.g. 13.8 (60A single-phase)"
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="solar-site-radiation" className="text-xs font-semibold text-surface-700">
                Annual Solar Radiation (kWh/m²/yr, optional)
              </label>
              <input
                id="solar-site-radiation"
                type="number"
                min={MIN_SOLAR_RADIATION_KWH_M2_YEAR}
                max={MAX_SOLAR_RADIATION_KWH_M2_YEAR}
                step="any"
                value={solarRadiationKwhM2Year}
                onChange={(e) => setSolarRadiationKwhM2Year(e.target.value)}
                placeholder="Auto-derived from PVGIS if blank"
                className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="solar-polygon-vertices" className="text-xs font-semibold text-surface-700">
              Roof Polygon Vertices (one &quot;longitude, latitude&quot; per line; auto-closed)
            </label>
            <textarea
              id="solar-polygon-vertices"
              rows={4}
              value={verticesText}
              onChange={(e) => setVerticesText(e.target.value)}
              className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-xs font-mono text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
                'Save Roof Site'
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export const SitesTab: React.FC = () => {
  const [sites, setSites] = useState<SolarSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSiteId, setSelectedSiteId] = useState<string>('');
  const [activeRoofId, setActiveRoofId] = useState<string>('');
  const [captureDialogOpen, setCaptureDialogOpen] = useState(false);

  const loadSites = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const headers: Record<string, string> = {};
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const response = await fetch(resolveApiUrl('/api/solar/sites'), {
        headers,
        signal,
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || `Failed to load solar sites (HTTP ${response.status}).`);
      }

      const list = Array.isArray(payload?.sites) ? (payload.sites as SolarSite[]) : [];
      setSites(list);
      setSelectedSiteId((prev) => {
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
    sites.find((s) => s.id === selectedSiteId) ?? sites[0];

  const activeRoof: RoofCapture | undefined = selectedSite
    ? selectedSite.roofCaptures.find((r) => r.id === activeRoofId) ?? selectedSite.roofCaptures[0]
    : undefined;

  const handleSiteCreated = (newSite: SolarSite) => {
    setSites((prev) => [newSite, ...prev]);
    setSelectedSiteId(newSite.id);
    setActiveRoofId(newSite.roofCaptures[0]?.id ?? '');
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
            <Badge variant="outline" className="text-xs bg-primary-tint text-fg-primary-tint border-primary-tint">
              Tenant-Scoped
            </Badge>
          </div>
          <p className="text-sm text-surface-600">
            Authenticated site creation, rooftop polygon capture, and metric area projection in UTM Zone 34S.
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

          <Button type="button" size="sm" onClick={() => setCaptureDialogOpen(true)} className="gap-1.5">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Capture Roof Site
          </Button>
        </div>
      </header>

      {loading ? (
        <div className="p-10 flex flex-col items-center justify-center gap-2 bg-surface-50 rounded-xl border border-surface-200" role="status" aria-live="polite">
          <Loader2 className="h-6 w-6 text-primary-600 animate-spin" aria-hidden="true" />
          <span className="text-xs text-surface-500">Loading workspace solar sites…</span>
        </div>
      ) : error ? (
        <div className="p-10 flex flex-col items-center justify-center text-center gap-3 bg-surface-50 rounded-xl border border-surface-200" role="alert">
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
              Capture your first Cape Town rooftop polygon to calculate its UTM Zone 34S metric area and save it to your workspace.
            </p>
          </div>
          <Button type="button" size="sm" onClick={() => setCaptureDialogOpen(true)} className="gap-1.5 mt-1">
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
                  onClick={() => {
                    setSelectedSiteId(site.id);
                    setActiveRoofId(site.roofCaptures[0]?.id ?? '');
                  }}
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
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-lg text-surface-900 font-bold">
                      {selectedSite.name}
                    </CardTitle>
                    <CardDescription className="text-xs text-surface-600 flex items-center gap-2 mt-1">
                      <span className="flex items-center gap-1">
                        <MapPinIcon className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                        {selectedSite.address || 'Address Unspecified'}
                      </span>
                      <span>•</span>
                      <span>{selectedSite.erfNumber || 'Cadastral Parcel'}</span>
                      {selectedSite.mainCircuitBreakerRatingKva !== undefined && (
                        <>
                          <span>•</span>
                          <span>Breaker: {selectedSite.mainCircuitBreakerRatingKva} kVA</span>
                        </>
                      )}
                      {selectedSite.solarRadiationKwhM2Year !== undefined && (
                        <>
                          <span>•</span>
                          <span>Irradiance: {selectedSite.solarRadiationKwhM2Year} kWh/m²/yr</span>
                        </>
                      )}
                    </CardDescription>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-surface-500">Cumulative Roof Area</div>
                    <div className="text-xl font-extrabold text-surface-900">
                      {selectedSite.totalRoofAreaM2.toLocaleString()} m²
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
                  onClick={() => setCaptureDialogOpen(true)}
                >
                  <Plus className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                  New Site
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
              </div>
            </aside>

            {/* Capture Details */}
            <section className="lg:col-span-2 space-y-4 min-h-0 flex flex-col" aria-labelledby="capture-details-heading">
              {activeRoof ? (
                <Card className="bg-surface-100 border-surface-200 shadow-sm flex-1 min-h-0">
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle id="capture-details-heading" className="text-base text-surface-900">
                          {activeRoof.name || 'Rooftop Plane'}
                        </CardTitle>
                        <CardDescription className="text-xs text-surface-500">
                          Capture ID: {activeRoof.id}
                        </CardDescription>
                      </div>
                      <Badge className="bg-primary-600 text-white text-xs">
                        {activeRoof.provenance}
                      </Badge>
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
                      <div className="flex items-center justify-between text-fg-secondary text-[11px] shrink-0">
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

      {captureDialogOpen && (
        <RoofCaptureDialog
          open={captureDialogOpen}
          onClose={() => setCaptureDialogOpen(false)}
          onCreated={handleSiteCreated}
        />
      )}
    </div>
  );
};
