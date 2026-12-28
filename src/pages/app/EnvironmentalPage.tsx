/**
 * ============================================================
 * FILE: src/pages/app/EnvironmentalPage.tsx
 * PURPOSE:
 *   Environmental Assessment Practitioner (EAP) NEMA Multi-Theme
 *   Pre-Screener & Scoping Pack studio mounted at /app/environmental.
 *
 * RESPONSIBILITIES:
 *   - Resolve Western Cape parcels via useResolvedStatutoryParcel (?erf=)
 *   - Support custom GIS boundary and sensitivity overlay uploads (GeoJSON,
 *     KML, KMZ, zipped Shapefile) via lazy-loaded gisImportNormalizer
 *   - Evaluate all 5 themes (Biodiversity, Freshwater, Coastal, Heritage,
 *     Aquifer) deterministically with source provenance and fail-closed
 *     commercial CoCT ODP clearance gating
 *   - Provide an interactive Listing Notice 1 (GN R.983), Listing Notice 2
 *     (GN R.984), and Listing Notice 3 (GN R.985 Western Cape) threshold
 *     checklist with live process-route and competent-authority routing
 *   - Persist and reopen versioned eap_nema_screening dossiers via
 *     /api/projects/:projectId/statutory-dossiers
 *   - Export branded Specialist-Study Scoping Pack PDF and DFFE Screening Tool
 *     footprints (GeoJSON, KML, zipped WGS84 Shapefile) with lazy-loaded modules
 *
 * ARCHITECTURE ROLE:
 *   Specialized EAP environmental screening page mounted at /app/environmental.
 * ============================================================
 */

import React, { useCallback, useContext, useEffect, useId, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  FileArchive,
  FileCode2,
  FileText,
  FolderOpen,
  Info,
  Layers,
  Save,
  Search,
  ShieldAlert,
  Trees,
  Upload,
} from 'lucide-react';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { useProjects } from '@/hooks/useProjects';
import { useResolvedStatutoryParcel } from '@/hooks/useResolvedStatutoryParcel';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { nemaScreeningService } from '@/services/spatial/NemaScreeningService';
import {
  getStatutoryDossier,
  saveStatutoryDossier,
} from '@/services/statutoryDossierClient';
import type {
  NemaChecklistInputs,
  NemaProcessRoute,
  NemaScreeningParcelContext,
  NemaScreeningResult,
  NemaThemeVerdict,
  NemaUserOverlayInput,
} from '@/types/nemaScreening';
import type { ResolvedStatutoryParcel } from '@/source_connectors/cctOpenDataClient';
import { downloadBlob, downloadPdfBytes } from '@/utils/blobDownload';

export interface PersistedEapNemaDossierPayload {
  parcel: NemaScreeningParcelContext;
  checklistOverrides: Partial<NemaChecklistInputs>;
  screening: NemaScreeningResult;
}

function getVerdictBadgeStyle(verdict: NemaThemeVerdict): string {
  switch (verdict) {
    case 'INTERSECTS':
      return 'bg-state-error-bg text-state-error border-state-error/30';
    case 'BUFFER_PROXIMITY':
      return 'bg-state-warning-bg text-state-warning border-state-warning/30';
    case 'NO_MAPPED_INTERSECTION':
      return 'bg-state-info-bg text-state-info border-state-info/30';
    case 'UNKNOWN_COVERAGE':
    default:
      return 'bg-surface-100 text-fg-secondary border-border-default';
  }
}

function getProcessRouteBannerStyle(route: NemaProcessRoute): string {
  switch (route) {
    case 'SCOPING_AND_EIA':
      return 'bg-state-error-bg border-state-error/30 text-state-error';
    case 'BASIC_ASSESSMENT':
      return 'bg-state-warning-bg border-state-warning/30 text-state-warning';
    case 'PRE_APPLICATION_CONSULTATION':
    default:
      return 'bg-state-info-bg border-state-info/30 text-state-info';
  }
}

export const EnvironmentalPage: React.FC = () => {
  useRouteMeta({ title: 'Environmental NEMA Screener — CapeWise GIS' });
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const workspace = useContext(WorkspaceContext);
  const { projects } = useProjects();

  const erfInputId = useId();
  const projectSelectId = useId();
  const footprintUploadId = useId();
  const overlayUploadId = useId();
  const overlayThemeId = useId();
  const extentInputId = useId();
  const clearanceHaInputId = useId();
  const linearKmInputId = useId();
  const structureAgeInputId = useId();

  const urlProjectId = searchParams.get('projectId')?.trim() || '';
  const urlDossierId = searchParams.get('dossierId')?.trim() || '';

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    urlProjectId || workspace?.activeProject?.id || 'proj-default-workspace'
  );
  const [savedDossierId, setSavedDossierId] = useState<string | null>(urlDossierId || null);
  const [savedVersion, setSavedVersion] = useState<number>(1);
  const [saving, setSaving] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [exportingFootprint, setExportingFootprint] = useState<boolean>(false);
  const [importingGis, setImportingGis] = useState<boolean>(false);
  const [overlayTheme, setOverlayTheme] = useState<'biodiversity' | 'freshwater' | 'aquifer'>('biodiversity');
  const [userOverlays, setUserOverlays] = useState<NemaUserOverlayInput[]>([]);
  const [customParcel, setCustomParcel] = useState<NemaScreeningParcelContext | null>(null);
  const [checklistOverrides, setChecklistOverrides] = useState<Partial<NemaChecklistInputs>>({});
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loadingDossier, setLoadingDossier] = useState<boolean>(false);

  useEffect(() => {
    if (!urlProjectId && workspace?.activeProject?.id) {
      setSelectedProjectId(workspace.activeProject.id);
    }
  }, [urlProjectId, workspace?.activeProject?.id]);

  const handleResolvedParcel = useCallback((resolved: ResolvedStatutoryParcel) => {
    setStatusError(null);
    setCustomParcel({
      parcelId: resolved.parcelId,
      erfNumber: resolved.erfNumber,
      suburb: resolved.suburb,
      extentM2: resolved.extentM2,
      coordinates: resolved.coordinates,
      parcelProvenance: resolved.provenance,
      footprintGeometry: null,
    });
    setChecklistOverrides({});
  }, []);

  const {
    erfInput,
    setErfInput,
    isLoading: resolvingParcel,
    error: parcelError,
    resolveErf,
  } = useResolvedStatutoryParcel({
    defaultErf: '1423',
    autoResolveDefault: !urlDossierId,
    onResolved: handleResolvedParcel,
    toasts: {
      success: (resolved, { trigger }) =>
        trigger === 'manual'
          ? {
              title: 'Parcel Resolved for NEMA Screening',
              description: `Loaded Erf ${resolved.erfNumber} (${resolved.suburb}) across 5 environmental themes.`,
            }
          : null,
      notFound: (query) => ({
        title: 'Parcel Not Found',
        description: `No parcel matching Erf '${query}' with valid EPSG:4326 geometry was located.`,
      }),
      error: (msg) => ({
        title: 'Parcel Resolution Failed',
        description: msg,
      }),
    },
  });

  // Hydrate saved eap_nema_screening dossier when navigated with ?projectId=&dossierId=
  useEffect(() => {
    if (!urlProjectId || !urlDossierId) return;
    let cancelled = false;
    (async () => {
      setLoadingDossier(true);
      setStatusError(null);
      try {
        const record = await getStatutoryDossier<PersistedEapNemaDossierPayload>(
          urlProjectId,
          urlDossierId
        );
        if (cancelled) return;
        setSelectedProjectId(record.projectId);
        setSavedDossierId(record.id);
        setSavedVersion(record.version);
        if (record.payload?.parcel) {
          setCustomParcel(record.payload.parcel);
          setErfInput(record.payload.parcel.erfNumber);
        }
        if (record.payload?.checklistOverrides) {
          setChecklistOverrides(record.payload.checklistOverrides);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        setStatusError(
          err instanceof Error ? err.message : 'Failed to load saved NEMA screening dossier.'
        );
      } finally {
        if (!cancelled) setLoadingDossier(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urlProjectId, urlDossierId, setErfInput]);

  const screening: NemaScreeningResult = useMemo(() => {
    return nemaScreeningService.evaluate({
      parcelId: customParcel?.parcelId ?? 'unloaded-parcel',
      erfNumber: customParcel?.erfNumber ?? (erfInput.trim() || 'Unresolved'),
      suburb: customParcel?.suburb ?? 'Western Cape',
      extentM2: customParcel?.extentM2 ?? null,
      coordinates: customParcel?.coordinates ?? null,
      parcelProvenance: customParcel?.parcelProvenance ?? 'DEMO_FIXTURE_CADASTRE',
      footprintGeometry: customParcel?.footprintGeometry ?? null,
      checklistOverrides,
      userOverlays,
    });
  }, [customParcel, erfInput, checklistOverrides, userOverlays]);

  const handleScreenErf = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!erfInput.trim()) return;
    await resolveErf(erfInput.trim());
  };

  const handleUploadFootprint = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingGis(true);
    setStatusError(null);
    try {
      const { parseGisBufferToOverlay, stripGisExtension } = await import(
        '@/utils/gisImportNormalizer'
      );
      const buf = await file.arrayBuffer();
      const parsed = await parseGisBufferToOverlay(buf, file.name);
      const polyFeature = parsed.featureCollection.features.find(
        (f): f is Feature<Polygon | MultiPolygon> =>
          f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon'
      );

      if (!polyFeature) {
        throw new Error(
          'Uploaded GIS file does not contain a Polygon or MultiPolygon boundary feature.'
        );
      }

      const label = stripGisExtension(file.name) || 'Custom Footprint';
      setCustomParcel({
        parcelId: `gis-${label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`,
        erfNumber: label,
        suburb: 'Custom GIS Footprint (Western Cape)',
        extentM2: null,
        coordinates: null,
        parcelProvenance: 'user-uploaded-gis',
        footprintGeometry: polyFeature,
      });
      setChecklistOverrides({});
      toast({
        title: 'Custom GIS Footprint Loaded',
        description: `Normalized ${file.name} (${parsed.sourceCrs} -> EPSG:4326) and evaluated all 5 NEMA themes.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to parse uploaded GIS footprint.';
      setStatusError(msg);
      toast({
        title: 'GIS Footprint Import Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setImportingGis(false);
      e.target.value = '';
    }
  };

  const handleUploadSensitivityOverlay = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingGis(true);
    setStatusError(null);
    try {
      const { parseGisBufferToOverlay, stripGisExtension } = await import(
        '@/utils/gisImportNormalizer'
      );
      const buf = await file.arrayBuffer();
      const parsed = await parseGisBufferToOverlay(buf, file.name);
      const label = stripGisExtension(file.name) || 'Specialist Overlay';
      setUserOverlays((prev) => [
        ...prev,
        {
          theme: overlayTheme,
          label,
          featureCollection: parsed.featureCollection,
        },
      ]);
      toast({
        title: 'Sensitivity Overlay Attached',
        description: `Added ${parsed.featureCount} feature(s) from ${file.name} to ${overlayTheme} screening.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to parse sensitivity overlay.';
      setStatusError(msg);
      toast({
        title: 'Overlay Upload Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setImportingGis(false);
      e.target.value = '';
    }
  };

  const handleSaveDossier = async () => {
    setSaving(true);
    setStatusError(null);
    try {
      const parcelSource =
        screening.parcel.parcelProvenance === 'live-cadastre'
          ? 'live-cadastre'
          : 'DEMO_FIXTURE_CADASTRE';

      const saved = await saveStatutoryDossier<PersistedEapNemaDossierPayload>(selectedProjectId, {
        dossierId: savedDossierId,
        dossierType: 'eap_nema_screening',
        erfNumber: screening.parcel.erfNumber,
        parcelId: screening.parcel.parcelId,
        suburb: screening.parcel.suburb,
        title: `NEMA Environmental Screening — Erf ${screening.parcel.erfNumber} (${screening.parcel.suburb})`,
        provenance: {
          parcelSource,
          heritageSource:
            screening.themes.heritage.provenance.sourcePortal === 'cct-odp-split3-live'
              ? 'cct-odp-split3-live'
              : 'cct-hpoz-static-seed',
          datasetId: 'wcg-wcbsp-cba-esa+wcg-nfeps-wetlands+wcg-aquifer-vulnerability',
          retrievedAt: screening.evaluatedAt,
        },
        payload: {
          parcel: screening.parcel,
          checklistOverrides,
          screening,
        },
      });
      setSavedDossierId(saved.id);
      setSavedVersion(saved.version);
      toast({
        title: 'NEMA Screening Saved',
        description: `Saved v${saved.version} to project ${selectedProjectId}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save NEMA screening dossier.';
      setStatusError(msg);
      toast({
        title: 'Save Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const { buildNemaScopingPackPdf } = await import(
        '@/services/spatial/nemaScopingPdfExporter'
      );
      const { bytes, filename } = await buildNemaScopingPackPdf(screening, {
        projectId: selectedProjectId,
        dossierId: savedDossierId,
        version: savedVersion,
      });
      downloadPdfBytes(bytes, filename);
      toast({
        title: 'Scoping Pack PDF Exported',
        description: `Downloaded ${filename}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to generate NEMA Scoping Pack PDF.';
      toast({
        title: 'PDF Export Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportDffe = async (format: 'geojson' | 'kml' | 'shapefile') => {
    setExportingFootprint(true);
    setStatusError(null);
    try {
      const { buildDffeGeoJson, buildDffeKml, buildDffeShapefileZip } = await import(
        '@/services/spatial/dffeFootprintExporter'
      );
      const input = {
        parcelId: screening.parcel.parcelId,
        erfNumber: screening.parcel.erfNumber,
        suburb: screening.parcel.suburb,
        extentM2: screening.parcel.extentM2,
        coordinates: screening.parcel.coordinates,
        footprintGeometry: screening.parcel.footprintGeometry,
      };

      if (format === 'geojson') {
        const { content, filename } = buildDffeGeoJson(input);
        downloadBlob(new Blob([content], { type: 'application/geo+json' }), filename);
        toast({ title: 'DFFE GeoJSON Exported', description: `Downloaded ${filename}.` });
      } else if (format === 'kml') {
        const { content, filename } = buildDffeKml(input);
        downloadBlob(
          new Blob([content], { type: 'application/vnd.google-earth.kml+xml' }),
          filename
        );
        toast({ title: 'DFFE KML Exported', description: `Downloaded ${filename}.` });
      } else {
        const { bytes, filename } = buildDffeShapefileZip(input);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        downloadBlob(new Blob([copy.buffer], { type: 'application/zip' }), filename);
        toast({
          title: 'DFFE WGS84 Shapefile ZIP Exported',
          description: `Downloaded ${filename} (.shp, .shx, .dbf, .prj).`,
        });
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to export DFFE Screening Tool footprint. Ensure valid EPSG:4326 geometry is loaded.';
      setStatusError(msg);
      toast({
        title: 'DFFE Footprint Export Blocked',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setExportingFootprint(false);
    }
  };

  const updateChecklistField = <K extends keyof NemaChecklistInputs>(
    key: K,
    value: NemaChecklistInputs[K]
  ) => {
    setChecklistOverrides((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const isLoading = resolvingParcel || loadingDossier || importingGis;
  const inputs = screening.checklistInputs;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-border-default pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Trees className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary font-display">
              NEMA Multi-Theme Pre-Screener &amp; Scoping Pack
            </h1>
          </div>
          <p className="text-sm text-fg-secondary">
            Deterministic 5-theme Western Cape environmental screening, Listing Notice 1/2/3 threshold checklist, competent-authority routing, and DFFE-ready footprint exports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <FolderOpen className="w-4 h-4 text-fg-secondary" aria-hidden="true" />
            <label htmlFor={projectSelectId} className="sr-only">
              Target Project
            </label>
            <select
              id={projectSelectId}
              value={selectedProjectId}
              onChange={(e) => {
                setSelectedProjectId(e.target.value);
                setSavedDossierId(null);
              }}
              className="rounded-lg border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary min-h-[44px]"
            >
              {projects.length === 0 && (
                <option value={selectedProjectId}>Default Workspace</option>
              )}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>

          <Button
            type="button"
            variant="outline"
            disabled={saving || isLoading}
            onClick={handleSaveDossier}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>
              {saving ? 'Saving...' : savedDossierId ? `Update v${savedVersion + 1}` : 'Save Screening'}
            </span>
          </Button>

          <Button
            type="button"
            disabled={exportingPdf || isLoading}
            onClick={handleExportPdf}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{exportingPdf ? 'Building PDF...' : 'Scoping Pack PDF'}</span>
          </Button>
        </div>
      </div>

      {/* Commercial CoCT ODP Clearance Notice */}
      {screening.commercialClearanceGate.status === 'FAIL_CLOSED' && (
        <div
          role="status"
          className="rounded-xl border border-state-warning/30 bg-state-warning-bg p-4 flex items-start gap-3 text-xs text-fg-primary"
        >
          <ShieldAlert className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold text-state-warning">
              Commercial CoCT ODP Clearance Pending (Fail-Closed Gate Active)
            </p>
            <p className="text-fg-secondary">{screening.commercialClearanceGate.notice}</p>
          </div>
        </div>
      )}

      {/* Parcel Lookup + GIS Footprint & Overlay Upload */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form
          onSubmit={handleScreenErf}
          className="lg:col-span-6 rounded-xl border border-border-default bg-elevated p-4 space-y-3"
        >
          <h2 className="text-sm font-bold text-fg-primary flex items-center gap-2">
            <Search className="w-4 h-4 text-primary-600" aria-hidden="true" />
            Resolve Western Cape Parcel (Erf / Farm Portion)
          </h2>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="flex-1">
              <label htmlFor={erfInputId} className="block text-xs font-medium text-fg-secondary mb-1">
                Erf Number or SG26 Parcel Key
              </label>
              <input
                id={erfInputId}
                type="text"
                value={erfInput}
                onChange={(e) => setErfInput(e.target.value)}
                placeholder="e.g. 1423 or 104958"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div className="sm:self-end">
              <Button
                type="submit"
                disabled={isLoading}
                className="w-full sm:w-auto min-h-[44px] px-4 text-xs font-semibold cursor-pointer"
              >
                {resolvingParcel ? 'Resolving...' : 'Screen Parcel'}
              </Button>
            </div>
          </div>
          {screening.parcel.coordinates && (
            <p className="text-xs text-fg-secondary font-mono">
              Active: Erf {screening.parcel.erfNumber} ({screening.parcel.suburb}) • EPSG:4326 [
              {screening.parcel.coordinates[0].toFixed(5)}, {screening.parcel.coordinates[1].toFixed(5)}]
              {screening.parcel.extentM2 !== null
                ? ` • ${screening.parcel.extentM2.toLocaleString()} m²`
                : ''}
            </p>
          )}
        </form>

        <div className="lg:col-span-6 rounded-xl border border-border-default bg-elevated p-4 space-y-3">
          <h2 className="text-sm font-bold text-fg-primary flex items-center gap-2">
            <Upload className="w-4 h-4 text-primary-600" aria-hidden="true" />
            Custom GIS Footprint &amp; Specialist Overlays (GeoJSON / KML / KMZ / SHP.ZIP)
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor={footprintUploadId}
                className="block text-xs font-medium text-fg-secondary mb-1"
              >
                1. Upload Development Footprint
              </label>
              <input
                id={footprintUploadId}
                type="file"
                accept=".geojson,.json,.kml,.kmz,.zip"
                onChange={handleUploadFootprint}
                disabled={importingGis}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder file:mr-2 file:rounded file:border-0 file:bg-primary-500/10 file:px-2 file:py-1 file:text-xs file:font-semibold file:text-primary-600"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={overlayUploadId}
                  className="text-xs font-medium text-fg-secondary"
                >
                  2. Add Sensitivity Layer
                </label>
                <label htmlFor={overlayThemeId} className="sr-only">
                  Overlay Theme
                </label>
                <select
                  id={overlayThemeId}
                  value={overlayTheme}
                  onChange={(e) =>
                    setOverlayTheme(e.target.value as 'biodiversity' | 'freshwater' | 'aquifer')
                  }
                  className="rounded border border-border-control bg-elevated px-1.5 py-0.5 text-[11px] text-fg-primary"
                >
                  <option value="biodiversity">Biodiversity</option>
                  <option value="freshwater">Freshwater</option>
                  <option value="aquifer">Aquifer</option>
                </select>
              </div>
              <input
                id={overlayUploadId}
                type="file"
                accept=".geojson,.json,.kml,.kmz,.zip"
                onChange={handleUploadSensitivityOverlay}
                disabled={importingGis}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder file:mr-2 file:rounded file:border-0 file:bg-primary-500/10 file:px-2 file:py-1 file:text-xs file:font-semibold file:text-primary-600"
              />
            </div>
          </div>
          {userOverlays.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-fg-secondary">
              <Layers className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
              <span>Attached overlays:</span>
              {userOverlays.map((ov, idx) => (
                <span
                  key={`${ov.label}-${idx}`}
                  className="rounded bg-surface-100 border border-border-default px-2 py-0.5 font-medium text-fg-primary"
                >
                  {ov.label} ({ov.theme})
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Inline Errors */}
      {(parcelError || statusError) && (
        <div
          role="alert"
          className="rounded-xl border border-state-error/30 bg-state-error-bg p-3.5 flex items-start gap-2.5 text-xs text-state-error"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{statusError || parcelError}</span>
        </div>
      )}

      {/* Five-Theme Sensitivity Verdicts */}
      <section aria-labelledby="nema-themes-heading" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="nema-themes-heading" className="text-base font-bold text-fg-primary">
            1. Five-Theme Statutory Sensitivity Screening
          </h2>
          <span className="text-xs text-fg-secondary">
            Evaluated: {screening.evaluatedAt.slice(0, 19).replace('T', ' ')} UTC
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
          {screening.themeList.map((theme) => (
            <div
              key={theme.theme}
              className="rounded-xl border border-border-default bg-elevated p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-xs font-bold text-fg-primary leading-snug">
                    {theme.label}
                  </h3>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getVerdictBadgeStyle(theme.verdict)}`}
                  >
                    {theme.verdict.replace(/_/g, ' ')}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[11px] text-fg-secondary">
                  <span>
                    Sensitivity: <strong className="text-fg-primary">{theme.sensitivityRating}</strong>
                  </span>
                  {theme.nearestDistanceMeters !== null && (
                    <span className="font-mono">{theme.nearestDistanceMeters} m</span>
                  )}
                </div>

                <p className="text-xs text-fg-secondary leading-relaxed">{theme.summary}</p>
              </div>

              <div className="border-t border-border-default pt-2 space-y-1 text-[10px] text-fg-secondary">
                <p className="font-medium text-fg-primary truncate" title={theme.provenance.datasetTitle}>
                  {theme.provenance.datasetTitle}
                </p>
                <p className="truncate">{theme.provenance.sourcePortal}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Process Route Banner + DFFE Footprint Exports */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div
          className={`lg:col-span-7 rounded-xl border p-4 space-y-2 ${getProcessRouteBannerStyle(screening.processRoute)}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider">
              Deterministic NEMA Process Route
            </span>
            <span className="text-xs font-mono font-semibold">
              {screening.triggeredActivities.length} Trigger
              {screening.triggeredActivities.length === 1 ? '' : 's'}
            </span>
          </div>
          <p className="text-base font-bold">{screening.processRouteLabel}</p>
          <p className="text-xs text-fg-primary leading-relaxed">
            {screening.processRouteRationale}
          </p>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-border-default bg-elevated p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-fg-primary">
              DFFE Screening Tool Footprint Export
            </h2>
            <span className="text-[11px] font-mono text-fg-secondary">EPSG:4326</span>
          </div>
          <p className="text-xs text-fg-secondary">
            Single closed WGS84 polygon ready for national DFFE Screening Tool upload.
          </p>
          <div className="grid grid-cols-3 gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={exportingFootprint}
              onClick={() => handleExportDffe('geojson')}
              className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5"
            >
              <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>GeoJSON</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={exportingFootprint}
              onClick={() => handleExportDffe('kml')}
              className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              <span>KML</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={exportingFootprint}
              onClick={() => handleExportDffe('shapefile')}
              className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5"
            >
              <FileArchive className="w-3.5 h-3.5" aria-hidden="true" />
              <span>SHP ZIP</span>
            </Button>
          </div>
        </div>
      </div>

      {/* Checklist + Triggered Activities + Competent Authorities & Specialist Studies */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Listing Notice 1/2/3 Interactive Checklist */}
        <section
          aria-labelledby="nema-checklist-heading"
          className="lg:col-span-5 rounded-xl border border-border-default bg-elevated p-5 space-y-4"
        >
          <div>
            <h2 id="nema-checklist-heading" className="text-sm font-bold text-fg-primary">
              2. Listing Notice 1, 2 &amp; 3 Threshold Checklist
            </h2>
            <p className="text-xs text-fg-secondary mt-0.5">
              Adjust proposed development parameters to deterministically evaluate GN R.983 (LN1), GN R.984 (LN2), and GN R.985 Western Cape (LN3).
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={extentInputId} className="block text-xs font-medium text-fg-secondary mb-1">
                Parcel / Footprint Extent (m²)
              </label>
              <input
                id={extentInputId}
                type="number"
                min={0}
                step={100}
                value={inputs.parcelExtentM2}
                onChange={(e) =>
                  updateChecklistField('parcelExtentM2', Math.max(0, Number(e.target.value) || 0))
                }
                placeholder="e.g. 6500"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder"
              />
            </div>

            <div>
              <label
                htmlFor={clearanceHaInputId}
                className="block text-xs font-medium text-fg-secondary mb-1"
              >
                Indigenous Veg Clearance (ha)
              </label>
              <input
                id={clearanceHaInputId}
                type="number"
                min={0}
                step={0.1}
                value={inputs.indigenousVegetationClearanceHa}
                onChange={(e) =>
                  updateChecklistField(
                    'indigenousVegetationClearanceHa',
                    Math.max(0, Number(e.target.value) || 0)
                  )
                }
                placeholder="e.g. 1.5"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder"
              />
            </div>

            <div>
              <label
                htmlFor={linearKmInputId}
                className="block text-xs font-medium text-fg-secondary mb-1"
              >
                Linear Infrastructure (km)
              </label>
              <input
                id={linearKmInputId}
                type="number"
                min={0}
                step={0.5}
                value={inputs.linearInfrastructureKm}
                onChange={(e) =>
                  updateChecklistField(
                    'linearInfrastructureKm',
                    Math.max(0, Number(e.target.value) || 0)
                  )
                }
                placeholder="e.g. 2.0"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder"
              />
            </div>

            <div>
              <label
                htmlFor={structureAgeInputId}
                className="block text-xs font-medium text-fg-secondary mb-1"
              >
                Existing Structure Age (years)
              </label>
              <input
                id={structureAgeInputId}
                type="number"
                min={0}
                step={1}
                value={inputs.structureAgeYears ?? ''}
                onChange={(e) =>
                  updateChecklistField(
                    'structureAgeYears',
                    e.target.value.trim() === '' ? null : Math.max(0, Number(e.target.value) || 0)
                  )
                }
                placeholder="Optional (60+ years triggers Heritage Permit)"
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary placeholder:text-fg-placeholder"
              />
            </div>
          </div>

          <div className="space-y-2 pt-1">
            {(
              [
                ['within32mWatercourse', 'Within 32m of a watercourse (LN1 Act 12 & 19)'],
                ['within500mWetland', 'Within 500m of a wetland (National Water Act WULA)'],
                ['within100mHighWaterMark', 'Within 100m of High-Water Mark / Coastal Risk Line'],
                ['inCriticalBiodiversityArea', 'Inside WCBSP CBA / ESA (LN3 WC Act 12)'],
                ['isCrossBoundaryOrNationalPriority', 'National priority or cross-boundary (DFFE CA)'],
                [
                  'involvesCoastalReclamationOrBulkDredging',
                  'Coastal reclamation or bulk marine dredging (LN2)',
                ],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex items-center gap-2.5 min-h-[36px] rounded-lg border border-border-default bg-surface-50 px-3 py-1.5 text-xs text-fg-primary cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={Boolean(inputs[key])}
                  onChange={(e) => updateChecklistField(key, e.target.checked)}
                  className="h-4 w-4 rounded border-border-control text-primary-600 focus:ring-focus-ring"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </section>

        {/* Right Column: Triggered Activities, Competent Authorities, Specialist Studies */}
        <div className="lg:col-span-7 space-y-4">
          {/* Triggered Activities */}
          <section
            aria-labelledby="nema-triggers-heading"
            className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
          >
            <h2 id="nema-triggers-heading" className="text-sm font-bold text-fg-primary">
              3. Triggered Listing Notice &amp; Statutory Activities ({screening.triggeredActivities.length})
            </h2>
            {screening.triggeredActivities.length === 0 ? (
              <p className="text-xs text-fg-secondary">
                No Listing Notice 1, 2, or 3 numerical thresholds are exceeded for the current inputs. Pre-Application Consultation and site verification remain required.
              </p>
            ) : (
              <div className="space-y-2">
                {screening.triggeredActivities.map((act) => (
                  <div
                    key={act.id}
                    className="rounded-lg border border-border-default bg-surface-50 p-3 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-fg-primary">
                        [{act.listingNotice}] {act.activityNumber} — {act.title}
                      </span>
                      <span className="rounded bg-primary-500/10 px-2 py-0.5 text-[10px] font-semibold text-primary-600">
                        {act.governmentNotice}
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary">{act.triggerReason}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Competent Authorities */}
          <section
            aria-labelledby="nema-authorities-heading"
            className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
          >
            <h2
              id="nema-authorities-heading"
              className="text-sm font-bold text-fg-primary flex items-center gap-2"
            >
              <Building2 className="w-4 h-4 text-primary-600" aria-hidden="true" />
              4. Competent &amp; Commenting Authorities ({screening.competentAuthorities.length})
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {screening.competentAuthorities.map((ca) => (
                <div
                  key={ca.code}
                  className="rounded-lg border border-border-default bg-surface-50 p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-fg-primary">{ca.name}</span>
                  </div>
                  <p className="text-[11px] font-semibold text-primary-600">
                    {ca.role} • {ca.statute}
                  </p>
                  <p className="text-xs text-fg-secondary">{ca.reason}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Specialist Studies */}
          <section
            aria-labelledby="nema-studies-heading"
            className="rounded-xl border border-border-default bg-elevated p-5 space-y-3"
          >
            <h2
              id="nema-studies-heading"
              className="text-sm font-bold text-fg-primary flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-primary-600" aria-hidden="true" />
              5. Required Specialist Studies ({screening.specialistStudies.length})
            </h2>
            <div className="space-y-2">
              {screening.specialistStudies.map((study) => (
                <div
                  key={study.id}
                  className="rounded-lg border border-border-default bg-surface-50 p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-fg-primary">{study.discipline}</span>
                    <span className="rounded border border-border-default bg-elevated px-2 py-0.5 text-[10px] font-semibold text-fg-primary">
                      {study.priority}
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary">{study.scopeSummary}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* Statutory Safe-Harbor Disclaimer */}
      <div className="rounded-xl border border-border-default bg-surface-50 p-4 flex items-start gap-3 text-xs text-fg-secondary">
        <Info className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">{screening.statutoryDisclaimer}</p>
      </div>
    </div>
  );
};
