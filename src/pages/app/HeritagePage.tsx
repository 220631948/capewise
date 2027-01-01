/**
 * ============================================================
 * FILE: src/pages/app/HeritagePage.tsx
 * PURPOSE:
 *   Statutory Heritage Protection Overlay Zone (HPOZ) screener and
 *   National Heritage Resources Act (NHRA Act 25 of 1999) compliance console.
 *   Resolves live and Tier-2 parcels via `useResolvedStatutoryParcel`, evaluates
 *   live HPOZ overlays via GET /api/planning/heritage/:parcelId and
 *   `HeritageService.checkHeritageStatusLive`, persists screenings to the active
 *   project, and exports branded vector PDF summaries.
 *
 * RESPONSIBILITIES:
 *   - Resolve Cape Town parcels via shared `useResolvedStatutoryParcel` (`?erf=`).
 *   - Screen parcels against live CoCT ODP_SPLIT_3 HPOZ polygons via Express API
 *     with honest fallback to static promulgated boundaries.
 *   - Evaluate NHRA Section 34 (60-year structure rule via optional user-entered
 *     construction year) and Section 38 (NID threshold > 5000m²).
 *   - Surface verified provenance (`live-cadastre`, `DEMO_FIXTURE_CADASTRE`,
 *     `cct-odp-split3-live`, `cct-hpoz-static-seed`) without fabricating lineage.
 *   - Never label any parcel as heritage-clear.
 *   - Present the R450 PermitWise dossier CTA for every completed screening
 *     (adapting copy for risk-flagged vs unmapped-extent parcels) and gate
 *     full branded PDF export for unauthenticated guests behind a sign-in or
 *     sealed-dossier prompt.
 *   - Persist screenings to `/api/projects/:projectId/statutory-dossiers` and
 *     reopen saved dossiers via `?dossierId=&projectId=`.
 *
 * ARCHITECTURE ROLE:
 *   Specialized heritage intelligence page mounted at /app/heritage.
 * ============================================================
 */

import React, { lazy, Suspense, useState, useEffect, useCallback, useContext, useId } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  Landmark,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  Search,
  FileText,
  Info,
  Save,
  Download,
  FolderOpen,
  Lock,
  ArrowRight,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { useAuth } from '@/contexts/AuthContext';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useResolvedStatutoryParcel } from '@/hooks/useResolvedStatutoryParcel';
import { useProjects } from '@/hooks/useProjects';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import type { HeritageStatusResult } from '@/services/planning/HeritageService';
import type { ResolvedStatutoryParcel } from '@/source_connectors/cctOpenDataClient';
import {
  fetchLiveHeritageScreening,
  getStatutoryDossier,
  saveStatutoryDossier,
} from '@/services/statutoryDossierClient';
import { downloadPdfBytes } from '@/utils/blobDownload';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface HeritageScreeningResult {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  extentM2: number | null;
  coordinates: [number, number];
  parcelProvenance: 'live-cadastre' | 'DEMO_FIXTURE_CADASTRE';
  assessment: HeritageStatusResult;
  section38Trigger: boolean;
  requiredApprovals: string[];
}

export const HERITAGE_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: Heritage screenings are non-authoritative indicators compiled from published City of Cape Town HPOZ GIS layers. Outside a mapped HPOZ does NOT mean a parcel is heritage-clear — alteration, demolition, or development affecting any structure older than 60 years requires formal permit application to Heritage Western Cape (HWC) under Section 34 of the NHRA (Act 25 of 1999). Work within an HPOZ requires City of Cape Town Environmental & Heritage Management (E&HM) approval.';

function deriveRequiredApprovals(
  assessment: HeritageStatusResult,
  section38Trigger: boolean
): string[] {
  const approvals: string[] = [];
  if (assessment.verdict === 'INSIDE_MAPPED_HPOZ') {
    approvals.push('City of Cape Town Environmental & Heritage Management (E&HM) HPOZ consent under MPBL');
    approvals.push('Heritage Western Cape (HWC) consultation / permit review for heritage precinct works');
  } else if (assessment.verdict === 'WITHIN_50M_BUFFER') {
    approvals.push('Visual impact advisory review for works within 50m of a promulgated HPOZ boundary');
  }
  if (assessment.section34.section34Triggered) {
    approvals.push('Heritage Western Cape (HWC) Section 34 Alteration / Demolition Permit (structure >= 60 years)');
  } else if (assessment.section34.source === 'unverified') {
    approvals.push('Verify structure construction date prior to alteration or demolition (NHRA Section 34 applies province-wide)');
  }
  if (section38Trigger) {
    approvals.push('Notice of Intent to Develop (NID) to Heritage Western Cape under NHRA Section 38 (>5,000 m² site extent)');
  }
  if (approvals.length === 0) {
    approvals.push('Standard National Building Regulations (NBR) submission — confirm structure age under NHRA Section 34');
  }
  return approvals;
}

export const HeritagePage: React.FC = () => {
  useRouteMeta({ title: 'Heritage Overlay Screener — CapeWise GIS' });
  const { toast } = useToast();
  const { user, isAuthReady } = useAuth();
  const isGuest = !user;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const workspace = useContext(WorkspaceContext);
  const { projects } = useProjects();

  const erfInputId = useId();
  const yearBuiltInputId = useId();
  const projectSelectId = useId();

  const urlProjectId = searchParams.get('projectId')?.trim() || '';
  const urlDossierId = searchParams.get('dossierId')?.trim() || '';

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    urlProjectId || workspace?.activeProject?.id || 'proj-default-workspace'
  );
  const [savedDossierId, setSavedDossierId] = useState<string | null>(urlDossierId || null);
  const [savedVersion, setSavedVersion] = useState<number>(1);
  const [yearBuiltInput, setYearBuiltInput] = useState<string>('');
  const [screeningLoading, setScreeningLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [savedDossierRequiresSignIn, setSavedDossierRequiresSignIn] = useState<boolean>(false);
  const [guestExportPromptOpen, setGuestExportPromptOpen] = useState<boolean>(false);
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [result, setResult] = useState<HeritageScreeningResult | null>(null);

  useEffect(() => {
    if (!urlProjectId && workspace?.activeProject?.id) {
      setSelectedProjectId(workspace.activeProject.id);
    }
  }, [urlProjectId, workspace?.activeProject?.id]);

  useEffect(() => {
    if (!isGuest) {
      setGuestExportPromptOpen(false);
    }
  }, [isGuest]);

  const runHeritageScreening = useCallback(
    async (resolvedParcel: ResolvedStatutoryParcel, yearBuiltStr: string) => {
      setScreeningLoading(true);
      setPersistenceError(null);
      setGuestExportPromptOpen(false);
      try {
        const parsedYear = yearBuiltStr.trim() ? Number(yearBuiltStr.trim()) : undefined;
        const yearBuilt =
          parsedYear !== undefined && Number.isFinite(parsedYear) && parsedYear > 1600
            ? Math.floor(parsedYear)
            : undefined;

        const assessment = await fetchLiveHeritageScreening(
          resolvedParcel.parcelId,
          resolvedParcel.coordinates,
          yearBuilt !== undefined ? { yearBuilt, source: 'user-entered' } : undefined
        );

        const section38Trigger =
          resolvedParcel.extentM2 !== null && resolvedParcel.extentM2 > 5000;

        setResult({
          parcelId: resolvedParcel.parcelId,
          erfNumber: resolvedParcel.erfNumber,
          suburb: resolvedParcel.suburb,
          extentM2: resolvedParcel.extentM2,
          coordinates: resolvedParcel.coordinates,
          parcelProvenance: resolvedParcel.provenance,
          assessment,
          section38Trigger,
          requiredApprovals: deriveRequiredApprovals(assessment, section38Trigger),
        });
      } finally {
        setScreeningLoading(false);
      }
    },
    []
  );

  const {
    parcel,
    erfInput,
    setErfInput,
    isLoading: resolvingParcel,
    error: parcelError,
    resolveErf,
  } = useResolvedStatutoryParcel({
    defaultErf: '1423',
    autoResolveDefault: !urlDossierId,
    onResolved: (resolved) => runHeritageScreening(resolved, yearBuiltInput),
    toasts: {
      success: (resolved, { trigger }) =>
        trigger === 'manual'
          ? {
              title: 'Heritage Screening Complete',
              description: `Evaluated Erf ${resolved.erfNumber} (${resolved.suburb}) via live HPOZ engine.`,
            }
          : null,
      notFound: (query) => ({
        title: 'Parcel Not Found',
        description: `No parcel matching Erf '${query}' with valid EPSG:4326 geometry was located.`,
      }),
      error: (msg) => ({
        title: 'Heritage Screening Failed',
        description: msg,
      }),
    },
  });

  const redirectToSignInForHeritage = useCallback(
    (preserveCurrentSearch = false) => {
      const activeErf = (result?.erfNumber || erfInput).trim();
      const search = preserveCurrentSearch
        ? location.search
        : activeErf
          ? `?erf=${encodeURIComponent(activeErf)}`
          : '';
      navigate('/sign-in', {
        state: {
          from: {
            pathname: '/app/heritage',
            search,
            hash: '',
          },
        },
      });
    },
    [erfInput, location.search, navigate, result?.erfNumber]
  );

  // Hydrate saved heritage dossier if navigated with ?projectId=...&dossierId=...
  useEffect(() => {
    if (!urlProjectId || !urlDossierId) {
      setSavedDossierRequiresSignIn(false);
      return;
    }
    if (!isAuthReady) return;
    if (!user) {
      setSavedDossierRequiresSignIn(true);
      setPersistenceError(null);
      return;
    }
    setSavedDossierRequiresSignIn(false);
    let cancelled = false;
    (async () => {
      setScreeningLoading(true);
      try {
        const record = await getStatutoryDossier<HeritageScreeningResult>(urlProjectId, urlDossierId);
        if (cancelled) return;
        setSelectedProjectId(record.projectId);
        setSavedDossierId(record.id);
        setSavedVersion(record.version);
        if (record.payload?.erfNumber) {
          setErfInput(record.payload.erfNumber);
          setResult(record.payload);
          const yr = record.payload.assessment?.section34?.yearBuilt;
          if (yr) setYearBuiltInput(String(yr));
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Failed to load saved heritage screening.';
        setPersistenceError(msg);
      } finally {
        if (!cancelled) setScreeningLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthReady, setErfInput, urlDossierId, urlProjectId, user]);

  const handleScreenErf = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!erfInput.trim()) return;
    await resolveErf(erfInput.trim());
  };

  const handleSaveToProject = async () => {
    if (!result) return;
    if (isGuest) {
      redirectToSignInForHeritage(false);
      return;
    }
    setSaving(true);
    setPersistenceError(null);
    try {
      const saved = await saveStatutoryDossier<HeritageScreeningResult>(selectedProjectId, {
        dossierId: savedDossierId,
        dossierType: 'heritage',
        erfNumber: result.erfNumber,
        parcelId: result.parcelId,
        suburb: result.suburb,
        title: `Heritage Screening — Erf ${result.erfNumber} (${result.suburb})`,
        provenance: {
          parcelSource: result.parcelProvenance,
          heritageSource: result.assessment.dataSource ?? 'cct-hpoz-static-seed',
          datasetId: result.assessment.datasetId,
          retrievedAt: result.assessment.retrievedAt,
        },
        payload: result,
      });
      setSavedDossierId(saved.id);
      setSavedVersion(saved.version);
      toast({
        title: 'Heritage Screening Saved',
        description: `Saved v${saved.version} to project ${selectedProjectId}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to persist heritage screening to project.';
      setPersistenceError(msg);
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
    if (!result) return;
    if (isGuest) {
      setGuestExportPromptOpen(true);
      return;
    }
    setExportingPdf(true);
    try {
      const { buildStatutorySummaryPdf } = await import('@/services/dossierPdfService');
      const bytes = await buildStatutorySummaryPdf({
        dossierType: 'heritage',
        title: 'Heritage Overlay & NHRA Compliance Screening',
        erfNumber: result.erfNumber,
        parcelId: result.parcelId,
        suburb: result.suburb,
        projectId: selectedProjectId,
        dossierId: savedDossierId,
        version: savedVersion,
        coordinates: result.coordinates,
        provenance: {
          parcelSource: result.parcelProvenance,
          heritageSource: result.assessment.dataSource ?? 'cct-hpoz-static-seed',
          datasetId: result.assessment.datasetId,
          retrievedAt: result.assessment.retrievedAt,
        },
        sections: [
          {
            heading: 'HPOZ Spatial Verdict',
            rows: [
              { label: 'Canonical Verdict', value: result.assessment.verdict },
              { label: 'HPOZ Precinct', value: result.assessment.zoneName || 'Outside mapped HPOZ extent (not heritage-clear)' },
              { label: 'Heritage Grading', value: result.assessment.grade || 'Not graded in mapped HPOZ layer' },
              { label: 'Protection Tier', value: result.assessment.protectionTier || 'General NHRA Section 34' },
              { label: 'Distance to HPOZ', value: result.assessment.distanceMeters >= 0 ? `${result.assessment.distanceMeters} m` : 'Unavailable' },
              { label: 'Gazette Reference', value: result.assessment.proclamationGazette || 'N/A' },
            ],
          },
          {
            heading: 'NHRA Statutory Triggers',
            rows: [
              {
                label: 'Section 34 (60-Year Rule)',
                value: result.assessment.section34.advisoryNotice,
              },
              {
                label: 'Section 38 (NID >5,000 m²)',
                value:
                  result.extentM2 === null
                    ? 'Site extent not available from cadastre'
                    : result.section38Trigger
                      ? `Triggered (${result.extentM2.toLocaleString()} m²)`
                      : `Below 5,000 m² threshold (${result.extentM2.toLocaleString()} m²)`,
              },
              {
                label: 'Required Approvals',
                value: result.requiredApprovals.join('; '),
              },
            ],
          },
        ],
        narrative: result.assessment.provenanceNote,
        disclaimer: HERITAGE_STATUTORY_DISCLAIMER,
      });

      downloadPdfBytes(
        bytes,
        `capewise-heritage-screening-erf-${result.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
      );
      toast({
        title: 'Heritage PDF Exported',
        description: `Downloaded branded screening summary for Erf ${result.erfNumber}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to generate heritage PDF.';
      toast({
        title: 'PDF Export Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setExportingPdf(false);
    }
  };

  const isLoading = resolvingParcel || screeningLoading;
  const verdict = result?.assessment.verdict ?? null;
  const hasRenovationRiskWarning = Boolean(
    result &&
      (result.assessment.verdict === 'INSIDE_MAPPED_HPOZ' ||
        result.assessment.verdict === 'WITHIN_50M_BUFFER' ||
        result.assessment.section34.section34Triggered ||
        result.assessment.section34.source === 'unverified' ||
        result.section38Trigger)
  );
  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const renovationRiskSignals: string[] = [];
  if (result) {
    if (result.assessment.verdict === 'INSIDE_MAPPED_HPOZ') {
      renovationRiskSignals.push(
        `Inside mapped HPOZ (${result.assessment.zoneName}) — City of Cape Town E&HM heritage consent applies before exterior alterations or demolition.`
      );
    } else if (result.assessment.verdict === 'WITHIN_50M_BUFFER') {
      renovationRiskSignals.push(
        `Within 50m advisory buffer of ${result.assessment.zoneName} (${result.assessment.distanceMeters}m) — visual impact review may be required.`
      );
    }
    if (result.assessment.section34.section34Triggered) {
      renovationRiskSignals.push(
        'NHRA Section 34 triggered (structure 60 years or older) — formal Heritage Western Cape permit required prior to alteration or demolition.'
      );
    } else if (result.assessment.section34.source === 'unverified') {
      renovationRiskSignals.push(
        'Structure age unverified — NHRA Section 34 applies province-wide to any building 60 years or older.'
      );
    }
    if (result.section38Trigger) {
      renovationRiskSignals.push(
        'Site extent exceeds 5,000 m² — Notice of Intent to Develop (NID) required under NHRA Section 38.'
      );
    }
  }

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Page Title */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border-default pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Landmark className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary font-display">
              Heritage Overlay &amp; NHRA Compliance Screener
            </h1>
          </div>
          <p className="text-sm text-fg-secondary">
            Live CoCT HPOZ spatial screening (ODP_SPLIT_3), NHRA Section 34/38 triggers, and project-linked due-diligence persistence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isGuest ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => redirectToSignInForHeritage(false)}
              className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
            >
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span>Sign in to Save to Project</span>
            </Button>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-surface-500" aria-hidden="true" />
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
                disabled={!result || saving}
                onClick={handleSaveToProject}
                className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>{saving ? 'Saving...' : savedDossierId ? `Update v${savedVersion + 1}` : 'Save to Project'}</span>
              </Button>
            </>
          )}
          <Button
            type="button"
            disabled={!result || exportingPdf}
            onClick={handleExportPdf}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            {isGuest ? (
              <Lock className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Download className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{exportingPdf ? 'Exporting...' : 'Export PDF'}</span>
          </Button>
        </div>
      </div>

      {/* Erf Search Form */}
      <form onSubmit={handleScreenErf} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-6 space-y-1">
          <label htmlFor={erfInputId} className="text-xs font-semibold text-fg-secondary">
            Erf Number (Live Cadastre or Demo Fixture)
          </label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400" aria-hidden="true" />
            <input
              id={erfInputId}
              type="text"
              value={erfInput}
              onChange={(e) => setErfInput(e.target.value)}
              placeholder="Enter Erf number (e.g. 1423, 2045)..."
              className="w-full pl-9 pr-4 py-2.5 text-sm rounded-xl border border-border-control bg-elevated text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring shadow-2xs"
            />
          </div>
        </div>

        <div className="md:col-span-4 space-y-1">
          <label htmlFor={yearBuiltInputId} className="text-xs font-semibold text-fg-secondary">
            Structure Construction Year (Optional, NHRA §34)
          </label>
          <input
            id={yearBuiltInputId}
            type="number"
            min={1652}
            max={new Date().getFullYear()}
            value={yearBuiltInput}
            onChange={(e) => setYearBuiltInput(e.target.value)}
            placeholder="e.g. 1954 (leave blank if unknown)"
            className="w-full px-3 py-2.5 text-sm rounded-xl border border-border-control bg-elevated text-fg-primary focus:outline-none focus:ring-2 focus:ring-focus-ring shadow-2xs"
          />
        </div>

        <div className="md:col-span-2">
          <Button
            type="submit"
            disabled={isLoading}
            className="w-full min-h-[44px] px-5 text-xs font-semibold cursor-pointer"
          >
            {isLoading ? 'Screening...' : 'Screen Erf'}
          </Button>
        </div>
      </form>

      {/* Guest Sign-in / Sealed Dossier Prompt for Branded PDF Export */}
      {isGuest && guestExportPromptOpen && result && (
        <div
          role="status"
          className="p-4 rounded-xl border border-primary-500/30 bg-primary-500/10 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
        >
          <div className="space-y-0.5 text-xs text-fg-primary">
            <span className="font-bold block">Sign in to export the branded PDF summary</span>
            <p className="text-fg-secondary">
              Full branded PDF exports require a signed-in workspace account, or you can order a one-time cryptographically sealed PermitWise dossier for Erf {result.erfNumber} ({result.suburb}) without signing in.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => redirectToSignInForHeritage(false)}
              className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
            >
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span>Sign in to Export PDF</span>
            </Button>
            <Button
              type="button"
              onClick={() => {
                setGuestExportPromptOpen(false);
                setCheckoutOpen(true);
              }}
              className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
            >
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              <span>Order Sealed Dossier (R{tier2Spec.priceZar})</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setGuestExportPromptOpen(false)}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {/* Guest Sign-in Prompt for Saved Project Dossiers */}
      {savedDossierRequiresSignIn && (
        <div
          role="status"
          className="p-4 rounded-xl border border-primary-500/30 bg-primary-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="space-y-0.5 text-xs text-fg-primary">
            <span className="font-bold block">Sign in to open saved project dossier</span>
            <p className="text-fg-secondary">
              Saved project heritage screenings require a signed-in workspace account. You can sign in now or run a fresh Erf screening below.
            </p>
          </div>
          <Button
            type="button"
            onClick={() => redirectToSignInForHeritage(true)}
            className="min-h-[44px] shrink-0 text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Lock className="w-4 h-4" aria-hidden="true" />
            <span>Sign in to Open Dossier</span>
          </Button>
        </div>
      )}

      {/* Errors */}
      {(parcelError || persistenceError) && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-state-error/30 bg-state-error/10 text-xs text-state-error space-y-1"
        >
          <span className="font-bold block">Action Required</span>
          {parcelError && <p>{parcelError}</p>}
          {persistenceError && <p>{persistenceError}</p>}
        </div>
      )}

      {/* Provenance Strip */}
      {result && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-1 font-semibold ${
              result.parcelProvenance === 'DEMO_FIXTURE_CADASTRE'
                ? 'bg-state-warning/15 text-state-warning'
                : 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
            }`}
          >
            Parcel Source: {result.parcelProvenance}
          </span>
          <span className="inline-flex items-center rounded-full px-2.5 py-1 font-semibold bg-muted text-fg-secondary">
            HPOZ Source: {result.assessment.dataSource || 'cct-hpoz-static-seed'}
          </span>
          <span className="inline-flex items-center rounded-full px-2.5 py-1 font-mono bg-muted text-fg-secondary">
            EPSG:4326 [{result.coordinates[0].toFixed(5)}, {result.coordinates[1].toFixed(5)}]
          </span>
          {savedDossierId && (
            <span className="inline-flex items-center rounded-full px-2.5 py-1 font-semibold bg-state-success/15 text-state-success">
              Saved Dossier v{savedVersion}
            </span>
          )}
          {parcel?.isDemoFixture && (
            <span className="text-[11px] text-surface-500">
              Demo fixture parcel — search any live Cape Town Erf for live cadastre geometry.
            </span>
          )}
        </div>
      )}

      {/* Results View */}
      {result && (
        <div className="space-y-6">
          {/* Canonical Verdict Banner (Never labels any parcel "heritage-clear") */}
          <div
            className={`p-5 rounded-2xl border flex items-start gap-4 ${
              verdict === 'INSIDE_MAPPED_HPOZ'
                ? 'bg-state-warning-bg border-state-warning-border text-state-warning'
                : verdict === 'WITHIN_50M_BUFFER'
                  ? 'bg-state-warning-bg border-state-warning-border text-state-warning'
                  : 'bg-primary-500/10 border-primary-500/30 text-primary-700 dark:text-primary-300'
            }`}
          >
            {verdict === 'INSIDE_MAPPED_HPOZ' || verdict === 'WITHIN_50M_BUFFER' ? (
              <ShieldAlert className="w-6 h-6 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <Info className="w-6 h-6 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-1 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold">
                  {verdict === 'INSIDE_MAPPED_HPOZ'
                    ? `Inside Mapped Heritage Protection Overlay (${result.assessment.zoneName})`
                    : verdict === 'WITHIN_50M_BUFFER'
                      ? `Within 50m Advisory Buffer of ${result.assessment.zoneName} (${result.assessment.distanceMeters}m)`
                      : verdict === 'UNKNOWN_COVERAGE'
                        ? 'Heritage Coverage Unknown — Coordinate Verification Required'
                        : 'Outside Mapped HPOZ Extent (Not Heritage-Clear)'}
                </h2>
                <span className="rounded bg-muted/80 px-2 py-0.5 font-mono text-[11px]">
                  {result.assessment.verdict}
                </span>
              </div>
              <p className="text-xs">{result.assessment.provenanceNote}</p>
            </div>
          </div>

          {/* Screening Breakdown Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                HPOZ Grading &amp; Tier
              </span>
              <span className="text-xl font-bold text-fg-primary block">
                {result.assessment.grade || 'Unlisted in Mapped HPOZ'}
              </span>
              <p className="text-xs text-surface-500">
                {result.assessment.protectionTier
                  ? `Protection Tier: ${result.assessment.protectionTier}`
                  : 'No HPOZ precinct grading matched at centroid.'}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                NHRA Section 34 (60-Year Rule)
              </span>
              <div className="flex items-center gap-1.5">
                {result.assessment.section34.section34Triggered ? (
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Review Triggered (&gt;=60 Years)
                  </span>
                ) : result.assessment.section34.source === 'unverified' ? (
                  <span className="inline-flex items-center gap-1 text-primary-700 dark:text-primary-300 font-bold text-sm">
                    <Info className="w-4 h-4" aria-hidden="true" /> Structure Age Unverified
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-fg-primary font-bold text-sm">
                    <Info className="w-4 h-4" aria-hidden="true" /> Below 60-Year Threshold ({result.assessment.section34.ageYears} yrs)
                  </span>
                )}
              </div>
              <p className="text-xs text-surface-500">
                {result.assessment.section34.advisoryNotice}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                NHRA Section 38 (NID)
              </span>
              <div className="flex items-center gap-1.5">
                {result.section38Trigger ? (
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" /> NID Threshold Exceeded (&gt;5,000 m²)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-fg-primary font-bold text-sm">
                    <Info className="w-4 h-4" aria-hidden="true" />
                    {result.extentM2 !== null
                      ? `Extent ${result.extentM2.toLocaleString()} m² (<=5,000 m²)`
                      : 'Site Extent Not Available'}
                  </span>
                )}
              </div>
              <p className="text-xs text-surface-500">
                Notice of Intent to Develop threshold assessment under NHRA Section 38(1).
              </p>
            </div>
          </div>

          {/* Required Approvals & Verified Provenance */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-xl border border-border-default bg-elevated space-y-3">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary-600" aria-hidden="true" />
                <h3 className="text-sm font-bold text-fg-primary">
                  Required Statutory Actions &amp; Approvals
                </h3>
              </div>
              <ul className="space-y-2 text-xs text-fg-secondary">
                {result.requiredApprovals.map((app, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary-600 mt-1.5 shrink-0" />
                    <span>{app}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-5 rounded-xl border border-border-default bg-elevated space-y-3">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-primary-600" aria-hidden="true" />
                <h3 className="text-sm font-bold text-fg-primary">
                  Verified Source Provenance
                </h3>
              </div>
              <div className="space-y-1.5 text-xs text-fg-secondary">
                <p><strong>Erf / Suburb:</strong> Erf {result.erfNumber}, {result.suburb}</p>
                <p><strong>Parcel Source:</strong> <span className="font-mono">{result.parcelProvenance}</span></p>
                <p><strong>HPOZ Data Source:</strong> <span className="font-mono">{result.assessment.dataSource || 'cct-hpoz-static-seed'}</span></p>
                <p><strong>Dataset ID:</strong> <span className="font-mono">{result.assessment.datasetId}</span></p>
                <p><strong>Dataset Version Date:</strong> {result.assessment.datasetVersionDate}</p>
                <p><strong>Retrieved At:</strong> {result.assessment.retrievedAt}</p>
                {result.assessment.proclamationGazette && (
                  <p><strong>Gazette Ref:</strong> {result.assessment.proclamationGazette}</p>
                )}
                {result.assessment.liveFallbackReason && (
                  <p className="text-state-warning">
                    <strong>Fallback Note:</strong> Live ODP_SPLIT_3 unavailable ({result.assessment.liveFallbackReason}); evaluated against promulgated static HPOZ boundaries.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* PermitWise Tier 2 Sealed Dossier Conversion Card (Always rendered for completed screenings) */}
          <section
            aria-labelledby="heritage-dossier-cta-heading"
            className="p-5 rounded-2xl border border-primary-500/30 bg-elevated shadow-xs space-y-4"
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-2 flex-1">
                {hasRenovationRiskWarning ? (
                  <>
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-state-warning/15 px-2.5 py-1 text-xs font-semibold text-state-warning">
                      <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Renovation &amp; Permit Deal-Killer Check</span>
                    </div>
                    <h3
                      id="heritage-dossier-cta-heading"
                      className="text-base font-bold text-fg-primary"
                    >
                      Flagged Heritage Risk on Erf {result.erfNumber} ({result.suburb}) — Verify Full Permit Blockers Before Renovating
                    </h3>
                    <p className="text-xs text-fg-secondary">
                      {tier2Spec.title} combines HPOZ overlays, DMS 2015 zoning envelopes, environmental hazards, Section 42 departure deltas, and hard-blocker checks in a cryptographically sealed PDF report.
                    </p>
                    <ul className="space-y-1.5 text-xs text-fg-secondary pt-1">
                      {renovationRiskSignals.map((signal, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{signal}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-primary-500/15 px-2.5 py-1 text-xs font-semibold text-primary-700 dark:text-primary-300">
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Pre-Renovation Statutory Due Diligence</span>
                    </div>
                    <h3
                      id="heritage-dossier-cta-heading"
                      className="text-base font-bold text-fg-primary"
                    >
                      Verify Full Permit &amp; Zoning Constraints for Erf {result.erfNumber} ({result.suburb})
                    </h3>
                    <p className="text-xs text-fg-secondary">
                      Outside mapped HPOZ boundaries does not clear a parcel of zoning, environmental, or permit constraints. {tier2Spec.title} combines DMS 2015 zoning envelopes, environmental hazards, Section 42 departure deltas, and hard-blocker checks in a cryptographically sealed PDF report.
                    </p>
                    <ul className="space-y-1.5 text-xs text-fg-secondary pt-1">
                      <li className="flex items-start gap-2">
                        <ShieldCheck className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>Verify DMS 2015 setbacks, coverage, floor factor, and secondary dwelling rights before submitting plans.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <ShieldCheck className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>Screen floodlines, coastal setbacks, wildfire exposure, and statutory departure triggers in one dossier.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <ShieldCheck className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>Receive a cryptographically sealed verification record documenting live HPOZ and NHRA Section 34 screening status.</span>
                      </li>
                    </ul>
                  </>
                )}
              </div>

              <div className="lg:w-72 shrink-0 p-4 rounded-xl border border-border-default bg-muted/50 space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-fg-secondary">
                    {tier2Spec.shortLabel}
                  </span>
                  <span className="text-xl font-bold font-mono text-fg-primary">
                    R{tier2Spec.priceZar}
                  </span>
                </div>
                <p className="text-xs text-fg-secondary">
                  One-time sealed PermitWise dossier for Erf {result.erfNumber}, {result.suburb}. No subscription required.
                </p>
                <Button
                  type="button"
                  onClick={() => setCheckoutOpen(true)}
                  className="w-full min-h-[44px] text-xs font-semibold cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Order Sealed Dossier (R{tier2Spec.priceZar})</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Statutory Disclaimer & POPIA Notice (Always visible for guests and signed-in users) */}
      <div className="p-4 rounded-xl border border-border-default bg-muted/60 text-xs text-fg-secondary space-y-2">
        <span className="font-bold text-fg-primary block">
          Statutory Heritage &amp; POPIA Notice
        </span>
        <p>{HERITAGE_STATUTORY_DISCLAIMER}</p>
        <p className="border-t border-border-default pt-2 text-fg-secondary">
          {getPopiaWarrantyNotice()}
        </p>
      </div>

      {/* Lazy-Loaded R450 Tier 2 PermitWise Checkout Modal */}
      {checkoutOpen && result && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            erfNumber={result.erfNumber}
            suburb={result.suburb}
            user={user ? { email: user.email } : null}
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}
    </div>
  );
};
