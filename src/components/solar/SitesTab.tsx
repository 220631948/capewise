/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/components/solar/SitesTab.tsx
 * PURPOSE:
 *   Authenticated Solar Sites & interactive MapLibre roof polygon studio.
 *   Provides tenant-scoped site and multi-plane roof CRUD, debounced Cape Town
 *   parcel search, interactive polygon/rectangle drawing and vertex editing,
 *   an accessible collapsible coordinate fallback, and direct handoff to Insights.
 *
 * RESPONSIBILITIES:
 *   - Lazy-load SolarRoofMapEditor (MapLibre GL + DrawControl) on demand
 *   - Manage tenant-scoped site creation, metadata editing, and deletion
 *   - Manage multi-plane roof captures (+ Add Roof Plane, edit vertices, delete plane)
 *   - Provide collapsible keyboard-accessible EPSG:4326 coordinate inspector/fallback
 *   - Hand off selected site and active roof plane to Insights via Model in Insights
 *
 * ARCHITECTURE ROLE:
 *   Sites tab of /app/solar. Consumes /api/solar/sites* endpoints and shares
 *   selected-site state with SolarPage and InsightsTab.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useMemo, Suspense, lazy } from 'react';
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
  Pencil,
  Trash2,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Save,
  X,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, Button } from '@/components/ui';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import {
  type Position2D,
  type SolarSite,
  type RoofCapture,
} from '@/types/solar';
import {
  validateRoofPolygonCoordinates,
  parsePolygonVerticesText,
  formatPolygonRingText,
  computeRingCenter,
} from '@/utils/solarGeometry';
import { resolveApiUrl } from '@/utils/apiConfig';
import { auth } from '@/lib/firebase';
import type { ParcelSearchSelection } from './SolarRoofMapEditor';

const SolarRoofMapEditor = lazy(() =>
  import('./SolarRoofMapEditor').then((mod) => ({ default: mod.SolarRoofMapEditor })),
);

const DEFAULT_VERTEX_TEXT = [
  '18.424100, -33.924900',
  '18.424400, -33.924900',
  '18.424400, -33.925100',
  '18.424100, -33.925100',
].join('\n');

function canMountWebGLMap(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof window.URL?.createObjectURL !== 'function') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

async function buildAuthHeaders(includeJson = false): Promise<Record<string, string>> {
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

    const parsed = parsePolygonVerticesText(verticesText);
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
      const headers = await buildAuthHeaders(true);
      const response = await fetch(resolveApiUrl('/api/solar/sites'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: trimmedName,
          address: address.trim() || undefined,
          erfNumber: erfNumber.trim() || undefined,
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
      setVerticesText(DEFAULT_VERTEX_TEXT);
      onClose();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Unable to save roof site.');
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

export interface SitesTabProps {
  selectedSiteId?: string;
  selectedRoofId?: string;
  onSelectSite?: (site: SolarSite | null) => void;
  onSelectRoofId?: (roofId: string) => void;
  onModelInInsights?: (site: SolarSite, roofId?: string) => void;
}

type StudioMode = 'browse' | 'create-site' | 'add-roof' | 'edit-roof';

export const SitesTab: React.FC<SitesTabProps> = ({
  selectedSiteId: controlledSiteId,
  selectedRoofId: controlledRoofId,
  onSelectSite,
  onSelectRoofId,
  onModelInInsights,
}) => {
  const [sites, setSites] = useState<SolarSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [localSiteId, setLocalSiteId] = useState<string>(controlledSiteId ?? '');
  const [localRoofId, setLocalRoofId] = useState<string>(controlledRoofId ?? '');
  const [webglReady] = useState(() => canMountWebGLMap());

  // Studio editing state
  const [studioMode, setStudioMode] = useState<StudioMode>('browse');
  const [draftCoordinates, setDraftCoordinates] = useState<Position2D[][] | null>(null);
  const [draftSiteName, setDraftSiteName] = useState('');
  const [draftAddress, setDraftAddress] = useState('');
  const [draftErfNumber, setDraftErfNumber] = useState('');
  const [draftPlaneName, setDraftPlaneName] = useState('Main North Roof Plane');
  const [draftPitch, setDraftPitch] = useState('20');
  const [draftAzimuth, setDraftAzimuth] = useState('0');
  const [draftVerticesText, setDraftVerticesText] = useState(DEFAULT_VERTEX_TEXT);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [studioNotice, setStudioNotice] = useState<string | null>(null);
  const [mutating, setMutating] = useState(false);

  // Site metadata inline edit & delete confirmations
  const [editingSiteMeta, setEditingSiteMeta] = useState(false);
  const [metaName, setMetaName] = useState('');
  const [metaAddress, setMetaAddress] = useState('');
  const [metaErf, setMetaErf] = useState('');
  const [confirmDeleteSiteId, setConfirmDeleteSiteId] = useState<string | null>(null);
  const [confirmDeleteRoofId, setConfirmDeleteRoofId] = useState<string | null>(null);

  // Collapsible accessible coordinate inspector/fallback
  const [coordInspectorOpen, setCoordInspectorOpen] = useState(!webglReady);

  useEffect(() => {
    if (controlledSiteId !== undefined) {
      setLocalSiteId(controlledSiteId);
    }
  }, [controlledSiteId]);

  useEffect(() => {
    if (controlledRoofId !== undefined) {
      setLocalRoofId(controlledRoofId);
    }
  }, [controlledRoofId]);

  const loadSites = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const headers = await buildAuthHeaders(false);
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
      setLocalSiteId((prev) => {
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
    sites.find((s) => s.id === localSiteId) ?? sites[0];

  const activeRoof: RoofCapture | undefined = selectedSite
    ? selectedSite.roofCaptures.find((r) => r.id === localRoofId) ?? selectedSite.roofCaptures[0]
    : undefined;

  const selectSite = useCallback(
    (site: SolarSite | null) => {
      const nextId = site?.id ?? '';
      const nextRoofId = site?.roofCaptures[0]?.id ?? '';
      setLocalSiteId(nextId);
      setLocalRoofId(nextRoofId);
      setStudioMode('browse');
      setDraftCoordinates(null);
      setStudioError(null);
      setEditingSiteMeta(false);
      setConfirmDeleteSiteId(null);
      setConfirmDeleteRoofId(null);
      onSelectSite?.(site);
      onSelectRoofId?.(nextRoofId);
    },
    [onSelectSite, onSelectRoofId],
  );

  const selectRoof = useCallback(
    (roofId: string) => {
      setLocalRoofId(roofId);
      setConfirmDeleteRoofId(null);
      onSelectRoofId?.(roofId);
    },
    [onSelectRoofId],
  );

  const startCreateSiteMode = useCallback(() => {
    setStudioMode('create-site');
    setDraftCoordinates(null);
    setDraftSiteName('');
    setDraftAddress('');
    setDraftErfNumber('');
    setDraftPlaneName('Main North Roof Plane');
    setDraftPitch('20');
    setDraftAzimuth('0');
    setDraftVerticesText(DEFAULT_VERTEX_TEXT);
    setStudioError(null);
    setStudioNotice(null);
    if (!webglReady) {
      setCoordInspectorOpen(true);
    }
  }, [webglReady]);

  const startAddRoofMode = useCallback(() => {
    if (!selectedSite) {
      startCreateSiteMode();
      return;
    }
    const nextIndex = selectedSite.roofCaptures.length + 1;
    setStudioMode('add-roof');
    setDraftCoordinates(null);
    setDraftPlaneName(`Roof Plane ${nextIndex}`);
    setDraftPitch('20');
    setDraftAzimuth('0');
    setDraftVerticesText(
      activeRoof?.coordinates?.[0]
        ? formatPolygonRingText(activeRoof.coordinates[0])
        : DEFAULT_VERTEX_TEXT,
    );
    setStudioError(null);
    setStudioNotice(null);
    if (!webglReady) {
      setCoordInspectorOpen(true);
    }
  }, [selectedSite, activeRoof, startCreateSiteMode, webglReady]);

  const startEditRoofMode = useCallback(
    (roof?: RoofCapture) => {
      const target = roof ?? activeRoof;
      if (!selectedSite || !target) return;
      setLocalRoofId(target.id);
      onSelectRoofId?.(target.id);
      setStudioMode('edit-roof');
      setDraftCoordinates(target.coordinates);
      setDraftPlaneName(target.name || 'Rooftop Plane');
      setDraftPitch(String(target.pitchDegrees));
      setDraftAzimuth(String(target.azimuthDegrees));
      setDraftVerticesText(formatPolygonRingText(target.coordinates[0] ?? []));
      setStudioError(null);
      setStudioNotice(null);
    },
    [selectedSite, activeRoof, onSelectRoofId],
  );

  const cancelStudioMode = useCallback(() => {
    setStudioMode('browse');
    setDraftCoordinates(null);
    setStudioError(null);
  }, []);

  const handleDraftGeometryChange = useCallback((coords: Position2D[][] | null) => {
    setDraftCoordinates(coords);
    setStudioError(null);
    if (coords?.[0]) {
      setDraftVerticesText(formatPolygonRingText(coords[0]));
    }
  }, []);

  const handleParcelSelected = useCallback(
    (parcel: ParcelSearchSelection) => {
      setDraftAddress(parcel.address);
      setDraftErfNumber(parcel.erfNumber);
      if (!draftSiteName.trim()) {
        setDraftSiteName(parcel.name);
      }
      if (studioMode === 'browse' && !selectedSite) {
        setStudioMode('create-site');
      }
    },
    [draftSiteName, studioMode, selectedSite],
  );

  const handleApplyManualCoordinates = useCallback(() => {
    setStudioError(null);
    const parsed = parsePolygonVerticesText(draftVerticesText);
    if (parsed.error || !parsed.ring) {
      setStudioError(parsed.error || 'Invalid roof polygon coordinates.');
      return;
    }
    setDraftCoordinates([parsed.ring]);
    setStudioNotice(`Validated manual polygon (${parsed.areaM2?.toLocaleString() ?? 0} m² in EPSG:32734).`);
  }, [draftVerticesText]);

  const draftValidation = useMemo(() => {
    if (!draftCoordinates) return null;
    return validateRoofPolygonCoordinates(draftCoordinates);
  }, [draftCoordinates]);

  const handleSaveStudioGeometry = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setStudioError(null);
    setStudioNotice(null);

    // Resolve geometry either from map draft or accessible coordinate fallback textarea
    let resolvedCoords = draftCoordinates;
    if (!resolvedCoords) {
      const parsed = parsePolygonVerticesText(draftVerticesText);
      if (parsed.error || !parsed.ring) {
        setStudioError(parsed.error || 'Draw a roof polygon on the map or enter valid coordinates.');
        return;
      }
      resolvedCoords = [parsed.ring];
    }

    const validation = validateRoofPolygonCoordinates(resolvedCoords);
    if (!validation.valid) {
      setStudioError(validation.error);
      return;
    }

    const pitch = Number(draftPitch);
    const azimuth = Number(draftAzimuth);
    if (!Number.isFinite(pitch) || pitch < 0 || pitch > 90) {
      setStudioError('Pitch must be between 0° and 90°.');
      return;
    }
    if (!Number.isFinite(azimuth) || azimuth < 0 || azimuth > 360) {
      setStudioError('Azimuth must be between 0° and 360°.');
      return;
    }

    setMutating(true);
    try {
      const headers = await buildAuthHeaders(true);

      if (studioMode === 'create-site') {
        const trimmedName = draftSiteName.trim();
        if (!trimmedName) {
          setStudioError('Site name is required.');
          setMutating(false);
          return;
        }
        const center = computeRingCenter(resolvedCoords[0]);
        const res = await fetch(resolveApiUrl('/api/solar/sites'), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: trimmedName,
            address: draftAddress.trim() || undefined,
            erfNumber: draftErfNumber.trim() || undefined,
            primaryCrs: 'EPSG:32734',
            centerCoordinate: center,
            roofCaptures: [
              {
                name: draftPlaneName.trim() || 'Primary Rooftop',
                coordinates: resolvedCoords,
                pitchDegrees: pitch,
                azimuthDegrees: azimuth,
                crs: 'EPSG:32734',
                provenance: 'USER_AUTHORED',
              },
            ],
          }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload?.site) {
          throw new Error(payload?.error || `Failed to save roof site (HTTP ${res.status}).`);
        }
        const created = payload.site as SolarSite;
        setSites((prev) => [created, ...prev]);
        selectSite(created);
        setStudioNotice(`Saved site "${created.name}" (${created.totalRoofAreaM2.toLocaleString()} m²).`);
        return;
      }

      if (studioMode === 'add-roof' && selectedSite) {
        const res = await fetch(resolveApiUrl(`/api/solar/sites/${encodeURIComponent(selectedSite.id)}/roofs`), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            name: draftPlaneName.trim() || `Roof Plane ${selectedSite.roofCaptures.length + 1}`,
            coordinates: resolvedCoords,
            pitchDegrees: pitch,
            azimuthDegrees: azimuth,
            crs: 'EPSG:32734',
            provenance: 'USER_AUTHORED',
          }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload?.site) {
          throw new Error(payload?.error || `Failed to add roof plane (HTTP ${res.status}).`);
        }
        const updatedSite = payload.site as SolarSite;
        const addedRoof = payload.roof as RoofCapture | undefined;
        setSites((prev) => prev.map((s) => (s.id === updatedSite.id ? updatedSite : s)));
        const nextRoofId = addedRoof?.id ?? updatedSite.roofCaptures[updatedSite.roofCaptures.length - 1]?.id ?? '';
        setLocalRoofId(nextRoofId);
        onSelectSite?.(updatedSite);
        onSelectRoofId?.(nextRoofId);
        setStudioMode('browse');
        setDraftCoordinates(null);
        setStudioNotice(`Added roof plane "${addedRoof?.name ?? draftPlaneName}" to ${updatedSite.name}.`);
        return;
      }

      if (studioMode === 'edit-roof' && selectedSite && activeRoof) {
        const res = await fetch(
          resolveApiUrl(
            `/api/solar/sites/${encodeURIComponent(selectedSite.id)}/roofs/${encodeURIComponent(activeRoof.id)}`,
          ),
          {
            method: 'PATCH',
            headers,
            body: JSON.stringify({
              name: draftPlaneName.trim() || activeRoof.name,
              coordinates: resolvedCoords,
              pitchDegrees: pitch,
              azimuthDegrees: azimuth,
              crs: 'EPSG:32734',
              provenance: 'USER_AUTHORED',
            }),
          },
        );
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload?.site) {
          throw new Error(payload?.error || `Failed to update roof plane (HTTP ${res.status}).`);
        }
        const updatedSite = payload.site as SolarSite;
        setSites((prev) => prev.map((s) => (s.id === updatedSite.id ? updatedSite : s)));
        onSelectSite?.(updatedSite);
        setStudioMode('browse');
        setDraftCoordinates(null);
        setStudioNotice(`Updated roof plane "${draftPlaneName.trim() || activeRoof.name}".`);
      }
    } catch (err: unknown) {
      setStudioError(err instanceof Error ? err.message : 'Unable to save roof geometry.');
    } finally {
      setMutating(false);
    }
  };

  const handleStartEditSiteMeta = () => {
    if (!selectedSite) return;
    setMetaName(selectedSite.name);
    setMetaAddress(selectedSite.address ?? '');
    setMetaErf(selectedSite.erfNumber ?? '');
    setEditingSiteMeta(true);
    setStudioError(null);
  };

  const handleSaveSiteMeta = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!selectedSite) return;
    if (!metaName.trim()) {
      setStudioError('Site name is required.');
      return;
    }
    setMutating(true);
    setStudioError(null);
    try {
      const headers = await buildAuthHeaders(true);
      const res = await fetch(resolveApiUrl(`/api/solar/sites/${encodeURIComponent(selectedSite.id)}`), {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          name: metaName.trim(),
          address: metaAddress.trim() || undefined,
          erfNumber: metaErf.trim() || undefined,
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.site) {
        throw new Error(payload?.error || `Failed to update site (HTTP ${res.status}).`);
      }
      const updated = payload.site as SolarSite;
      setSites((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      onSelectSite?.(updated);
      setEditingSiteMeta(false);
      setStudioNotice(`Updated site details for "${updated.name}".`);
    } catch (err: unknown) {
      setStudioError(err instanceof Error ? err.message : 'Unable to update site.');
    } finally {
      setMutating(false);
    }
  };

  const handleDeleteSite = async (siteId: string) => {
    setMutating(true);
    setStudioError(null);
    try {
      const headers = await buildAuthHeaders(false);
      const res = await fetch(resolveApiUrl(`/api/solar/sites/${encodeURIComponent(siteId)}`), {
        method: 'DELETE',
        headers,
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || `Failed to delete site (HTTP ${res.status}).`);
      }
      const remaining = sites.filter((s) => s.id !== siteId);
      setSites(remaining);
      selectSite(remaining[0] ?? null);
      setStudioNotice('Deleted solar site.');
    } catch (err: unknown) {
      setStudioError(err instanceof Error ? err.message : 'Unable to delete site.');
    } finally {
      setMutating(false);
      setConfirmDeleteSiteId(null);
    }
  };

  const handleDeleteRoof = async (siteId: string, roofId: string) => {
    setMutating(true);
    setStudioError(null);
    try {
      const headers = await buildAuthHeaders(false);
      const res = await fetch(
        resolveApiUrl(`/api/solar/sites/${encodeURIComponent(siteId)}/roofs/${encodeURIComponent(roofId)}`),
        {
          method: 'DELETE',
          headers,
        },
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.site) {
        throw new Error(payload?.error || `Failed to delete roof plane (HTTP ${res.status}).`);
      }
      const updatedSite = payload.site as SolarSite;
      setSites((prev) => prev.map((s) => (s.id === updatedSite.id ? updatedSite : s)));
      const nextRoofId = updatedSite.roofCaptures[0]?.id ?? '';
      setLocalRoofId(nextRoofId);
      onSelectSite?.(updatedSite);
      onSelectRoofId?.(nextRoofId);
      if (studioMode === 'edit-roof' && activeRoof?.id === roofId) {
        setStudioMode('browse');
        setDraftCoordinates(null);
      }
      setStudioNotice('Removed roof plane from site.');
    } catch (err: unknown) {
      setStudioError(err instanceof Error ? err.message : 'Unable to delete roof plane.');
    } finally {
      setMutating(false);
      setConfirmDeleteRoofId(null);
    }
  };

  return (
    <div className="flex flex-col gap-5 h-full">
      {/* Site Header */}
      <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-surface-200">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 rounded-lg bg-state-warning-bg text-state-warning">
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
            Search Cape Town parcels, trace or edit multi-plane rooftops on the map, and project metric area in UTM Zone 34S.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-100 border border-surface-200 text-xs font-medium text-surface-700">
            <Layers className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <span>CRS:</span>
            <span className="font-semibold text-surface-900">{selectedSite?.primaryCrs ?? 'EPSG:32734'}</span>
            <span className="text-[10px] text-surface-500">(UTM Zone 34S)</span>
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-state-success-bg border border-state-success-border text-xs font-semibold text-state-success">
            <CheckCircle2 className="h-4 w-4 text-state-success" aria-hidden="true" />
            <span>Cape Town Bounds Validated</span>
          </div>

          <Button type="button" size="sm" onClick={startCreateSiteMode} className="gap-1.5">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Capture Roof Site
          </Button>
        </div>
      </header>

      {/* Studio Status Banners */}
      {studioError && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{studioError}</span>
          </div>
          <button
            type="button"
            onClick={() => setStudioError(null)}
            aria-label="Dismiss error message"
            className="target-min-24 inline-flex items-center justify-center text-state-error hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {studioNotice && (
        <div
          role="status"
          aria-live="polite"
          className="p-3 rounded-lg bg-state-success-bg border border-state-success-border text-xs text-state-success flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{studioNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setStudioNotice(null)}
            aria-label="Dismiss status notice"
            className="target-min-24 inline-flex items-center justify-center text-state-success hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Lazy-Loaded Interactive MapLibre Roof Studio */}
      {webglReady ? (
        <Suspense
          fallback={
            <div className="h-[480px] rounded-xl border border-surface-200 bg-surface-50 flex flex-col items-center justify-center gap-2 text-surface-500 text-xs">
              <Loader2 className="h-6 w-6 text-primary-600 animate-spin" aria-hidden="true" />
              <span>Loading interactive MapLibre roof studio…</span>
            </div>
          }
        >
          <SolarRoofMapEditor
            selectedSite={selectedSite}
            activeRoofId={activeRoof?.id}
            draftCoordinates={draftCoordinates}
            studioMode={studioMode}
            onDraftGeometryChange={handleDraftGeometryChange}
            onSelectRoof={selectRoof}
            onParcelSelected={handleParcelSelected}
            onRequestStartDraw={(mode) => {
              if (mode === 'create-site') startCreateSiteMode();
              else if (mode === 'add-roof') startAddRoofMode();
              else if (mode === 'edit-roof') startEditRoofMode();
            }}
          />
        </Suspense>
      ) : (
        <div className="rounded-xl border border-surface-200 bg-surface-50 p-4 flex items-start gap-2.5 text-xs text-surface-600">
          <AlertCircle className="h-4 w-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold text-surface-900">Accessible Coordinate Studio Active</p>
            <p className="mt-0.5">
              Interactive WebGL map rendering is unavailable in this environment. Use the keyboard-accessible
              Coordinate Inspector below to create and edit Cape Town roof polygons in EPSG:4326.
            </p>
          </div>
        </div>
      )}

      {/* Active Draw / Edit Form Panel */}
      {studioMode !== 'browse' && (
        <Card className="bg-surface-100 border-primary-300 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base text-surface-900 font-bold">
                  {studioMode === 'create-site'
                    ? 'Save New Roof Site'
                    : studioMode === 'add-roof'
                      ? `Add Roof Plane to ${selectedSite?.name ?? 'Site'}`
                      : `Edit Roof Plane — ${activeRoof?.name ?? 'Rooftop Plane'}`}
                </CardTitle>
                <CardDescription className="text-xs text-surface-600">
                  Draw or drag polygon vertices on the map above, or refine coordinates in the accessible inspector below.
                </CardDescription>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={cancelStudioMode} disabled={mutating}>
                Cancel
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveStudioGeometry} className="space-y-4">
              {studioMode === 'create-site' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="solar-site-name" className="text-xs font-semibold text-surface-700">
                      Site Name *
                    </label>
                    <input
                      id="solar-site-name"
                      type="text"
                      required
                      value={draftSiteName}
                      onChange={(e) => setDraftSiteName(e.target.value)}
                      placeholder="e.g. Kloof Street Commercial Roof"
                      className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="solar-site-address" className="text-xs font-semibold text-surface-700">
                      Street Address
                    </label>
                    <input
                      id="solar-site-address"
                      type="text"
                      value={draftAddress}
                      onChange={(e) => setDraftAddress(e.target.value)}
                      placeholder="e.g. 142 Bree Street, Cape Town"
                      className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="solar-site-erf" className="text-xs font-semibold text-surface-700">
                      ERF Number
                    </label>
                    <input
                      id="solar-site-erf"
                      type="text"
                      value={draftErfNumber}
                      onChange={(e) => setDraftErfNumber(e.target.value)}
                      placeholder="e.g. ERF 8921"
                      className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label htmlFor="studio-plane-name" className="text-xs font-semibold text-surface-700">
                    Roof Plane Label
                  </label>
                  <input
                    id="studio-plane-name"
                    type="text"
                    value={draftPlaneName}
                    onChange={(e) => setDraftPlaneName(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="studio-plane-pitch" className="text-xs font-semibold text-surface-700">
                    Pitch (°)
                  </label>
                  <input
                    id="studio-plane-pitch"
                    type="number"
                    min={0}
                    max={90}
                    value={draftPitch}
                    onChange={(e) => setDraftPitch(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="studio-plane-azimuth" className="text-xs font-semibold text-surface-700">
                    Azimuth (°, 0 = North)
                  </label>
                  <input
                    id="studio-plane-azimuth"
                    type="number"
                    min={0}
                    max={360}
                    value={draftAzimuth}
                    onChange={(e) => setDraftAzimuth(e.target.value)}
                    className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-surface-200">
                <div className="text-xs text-surface-600">
                  {draftValidation?.valid ? (
                    <span className="text-state-success font-medium">
                      Ready to save · {draftValidation.areaM2.toLocaleString()} m² (EPSG:32734, USER_AUTHORED)
                    </span>
                  ) : draftValidation && !draftValidation.valid ? (
                    <span className="text-state-error font-medium">{draftValidation.error}</span>
                  ) : (
                    <span>Draw a polygon on the map or use the Coordinate Inspector below.</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={cancelStudioMode} disabled={mutating}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={mutating} className="gap-1.5">
                    {mutating ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        Saving…
                      </>
                    ) : (
                      <>
                        <Save className="h-3.5 w-3.5" aria-hidden="true" />
                        {studioMode === 'create-site'
                          ? 'Save Roof Site'
                          : studioMode === 'add-roof'
                            ? 'Save Roof Plane'
                            : 'Save Plane Changes'}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Main Sites Content */}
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
              Capture your first Cape Town rooftop polygon on the map or via the coordinate fallback to calculate its UTM Zone 34S metric area and save it to your workspace.
            </p>
          </div>
          <Button type="button" size="sm" onClick={startCreateSiteMode} className="gap-1.5 mt-1">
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
                  onClick={() => selectSite(site)}
                  className="text-xs"
                >
                  {site.name}
                </Button>
              ))}
            </div>
          )}

          {/* Site Metadata Card with Edit, Delete, and Model in Insights */}
          <section>
            <Card className="bg-surface-100 border-surface-200 shadow-sm">
              <CardHeader className="pb-3">
                {editingSiteMeta ? (
                  <form onSubmit={handleSaveSiteMeta} className="space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label htmlFor="edit-site-name" className="text-xs font-semibold text-surface-700">
                          Site Name *
                        </label>
                        <input
                          id="edit-site-name"
                          type="text"
                          required
                          value={metaName}
                          onChange={(e) => setMetaName(e.target.value)}
                          className="w-full px-3 py-1.5 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="edit-site-address" className="text-xs font-semibold text-surface-700">
                          Street Address
                        </label>
                        <input
                          id="edit-site-address"
                          type="text"
                          value={metaAddress}
                          onChange={(e) => setMetaAddress(e.target.value)}
                          className="w-full px-3 py-1.5 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="edit-site-erf" className="text-xs font-semibold text-surface-700">
                          ERF Number
                        </label>
                        <input
                          id="edit-site-erf"
                          type="text"
                          value={metaErf}
                          onChange={(e) => setMetaErf(e.target.value)}
                          className="w-full px-3 py-1.5 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditingSiteMeta(false)}
                        disabled={mutating}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" size="sm" disabled={mutating}>
                        Save Site Details
                      </Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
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
                      <div className="text-left lg:text-right">
                        <div className="text-xs text-surface-500">Cumulative Roof Area</div>
                        <div className="text-xl font-extrabold text-surface-900">
                          {selectedSite.totalRoofAreaM2.toLocaleString()} m²
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => onModelInInsights?.(selectedSite, activeRoof?.id)}
                          className="gap-1.5"
                        >
                          Model in Insights
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={handleStartEditSiteMeta}
                          className="gap-1 text-xs"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit Site
                        </Button>
                        {confirmDeleteSiteId === selectedSite.id ? (
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void handleDeleteSite(selectedSite.id)}
                              disabled={mutating}
                              className="text-xs text-state-error border-state-error-border"
                            >
                              Confirm Delete
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setConfirmDeleteSiteId(null)}
                              disabled={mutating}
                              className="text-xs"
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setConfirmDeleteSiteId(selectedSite.id)}
                            aria-label={`Delete site ${selectedSite.name}`}
                            className="gap-1 text-xs text-state-error border-state-error-border"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Delete
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </CardHeader>
            </Card>
          </section>

          {/* Roof Planes Sidebar + Active Plane Details */}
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
                  onClick={startAddRoofMode}
                >
                  <Plus className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                  Add Roof Plane
                </Button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 min-h-0">
                {selectedSite.roofCaptures.length === 0 ? (
                  <div className="p-4 rounded-lg border border-surface-200 bg-surface-50 text-xs text-surface-600">
                    No roof planes yet. Click &quot;Add Roof Plane&quot; to trace a roof section on this site.
                  </div>
                ) : (
                  selectedSite.roofCaptures.map((capture) => {
                    const isSelected = capture.id === activeRoof?.id;
                    return (
                      <div
                        key={capture.id}
                        className={`rounded-lg border transition-all ${
                          isSelected
                            ? 'bg-surface-100 border-primary-500 shadow-sm ring-1 ring-primary-500'
                            : 'bg-surface-100 border-surface-200 hover:border-surface-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => selectRoof(capture.id)}
                          className="w-full text-left p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-t-lg"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-medium text-surface-900">
                              {capture.name || 'Rooftop Plane'}
                            </span>
                            <Badge variant="outline" className="text-[10px] bg-surface-200 text-surface-700">
                              {capture.crs}
                            </Badge>
                          </div>
                          <div className="mt-2 flex items-center justify-between text-xs text-surface-600">
                            <span>Area: {capture.estimatedAreaM2} m²</span>
                            <span>Pitch: {capture.pitchDegrees}° · Az: {capture.azimuthDegrees}°</span>
                          </div>
                        </button>

                        <div className="px-3 pb-2.5 pt-1 border-t border-surface-200/70 flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => startEditRoofMode(capture)}
                            className="h-7 px-2 text-[11px] gap-1"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            Edit Vertices
                          </Button>
                          {confirmDeleteRoofId === capture.id ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => void handleDeleteRoof(selectedSite.id, capture.id)}
                                disabled={mutating}
                                className="h-7 px-2 text-[11px] text-state-error border-state-error-border"
                              >
                                Confirm
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setConfirmDeleteRoofId(null)}
                                disabled={mutating}
                                className="h-7 px-2 text-[11px]"
                              >
                                Cancel
                              </Button>
                            </>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setConfirmDeleteRoofId(capture.id)}
                              aria-label={`Delete roof plane ${capture.name || capture.id}`}
                              className="h-7 px-2 text-[11px] text-state-error border-state-error-border gap-1"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              Remove
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Active Plane Diagnostics */}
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
                      <Badge variant="outline" className="bg-primary-50 text-primary-700 border-primary-200 text-xs">
                        {activeRoof.provenance}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 flex-1 min-h-0">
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

      {/* Collapsible Accessible Coordinate Inspector & Manual Fallback */}
      <section className="rounded-xl border border-surface-200 bg-surface-100 overflow-hidden">
        <button
          type="button"
          onClick={() => setCoordInspectorOpen((prev) => !prev)}
          aria-expanded={coordInspectorOpen}
          aria-controls="solar-coordinate-inspector-panel"
          className="w-full px-4 py-3 flex items-center justify-between text-left bg-surface-50 hover:bg-surface-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <div>
            <span className="text-xs font-semibold text-surface-900">
              Coordinate Inspector &amp; Manual Fallback (EPSG:4326 [lng, lat])
            </span>
            <span className="block text-[11px] text-surface-500">
              Keyboard-accessible vertex editor and read-only exterior ring readout
            </span>
          </div>
          {coordInspectorOpen ? (
            <ChevronUp className="h-4 w-4 text-surface-500" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-surface-500" aria-hidden="true" />
          )}
        </button>

        {coordInspectorOpen && (
          <div id="solar-coordinate-inspector-panel" className="p-4 border-t border-surface-200 space-y-3">
            {studioMode !== 'browse' ? (
              <div className="space-y-2">
                <label
                  htmlFor="solar-fallback-vertices"
                  className="text-xs font-semibold text-surface-700 block"
                >
                  Polygon Vertices (one &quot;longitude, latitude&quot; pair per line; auto-closed)
                </label>
                <textarea
                  id="solar-fallback-vertices"
                  rows={5}
                  value={draftVerticesText}
                  onChange={(e) => setDraftVerticesText(e.target.value)}
                  className="w-full px-3 py-2 bg-surface-50 border border-border-control rounded-lg text-xs font-mono text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-surface-500">
                    Rejects Null Island [0, 0], self-intersections, unclosed rings, and coordinates outside Cape Town bounds.
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleApplyManualCoordinates}
                    className="text-xs"
                  >
                    Validate &amp; Preview Coordinates
                  </Button>
                </div>
              </div>
            ) : activeRoof ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-surface-600">
                  <span>Exterior Ring Vertices for {activeRoof.name || 'Rooftop Plane'}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => startEditRoofMode(activeRoof)}
                    className="h-7 text-xs gap-1"
                  >
                    <Pencil className="h-3 w-3" aria-hidden="true" />
                    Edit Coordinates
                  </Button>
                </div>
                <div className="p-3 rounded-lg bg-surface-900 text-surface-100 font-mono text-xs max-h-40 overflow-y-auto space-y-1">
                  {activeRoof.coordinates[0]?.map((pt, idx) => (
                    <div key={idx} className="flex justify-between text-surface-300">
                      <span>Point {idx + 1}:</span>
                      <span>
                        [{pt[0].toFixed(6)}, {pt[1].toFixed(6)}]
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-surface-600">
                Select &quot;Capture Roof Site&quot; above to enter roof polygon coordinates via keyboard.
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
