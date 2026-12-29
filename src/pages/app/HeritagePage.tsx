/**
 * ============================================================
 * FILE: src/pages/app/HeritagePage.tsx
 * PURPOSE:
 *   Statutory Heritage Protection Overlay Zone (HPOZ) screener and
 *   National Heritage Resources Act (NHRA Act 25 of 1999) compliance console.
 *   Resolves live and Tier-2 parcels via `useResolvedStatutoryParcel`, evaluates
 *   live HPOZ overlays via GET /api/planning/heritage/:parcelId and
 *   `HeritageService.checkHeritageStatusLive`, evaluates NHRA Section 34 and
 *   Section 38(1)(a)-(d) triggers, surfaces CoCT ODP_SPLIT_3 metadata and
 *   client-side UDZ refurbishment eligibility (`UdzTaxService`), persists
 *   screenings to the active project, and exports branded vector PDF summaries.
 *
 * RESPONSIBILITIES:
 *   - Resolve Cape Town parcels via shared `useResolvedStatutoryParcel` (`?erf=`).
 *   - Screen parcels against live CoCT ODP_SPLIT_3 HPOZ polygons via Express API
 *     with honest fallback to static promulgated boundaries.
 *   - Surface all five live ODP_SPLIT_3 metadata fields (managementLevel,
 *     statementOfSignificance, specialProvisions, planNumber, fileNumber) in
 *     the UI and exported PDFs.
 *   - Evaluate NHRA Section 34 (60-year structure rule via optional user-entered
 *     construction year) and Section 38(1)(a)-(d) triggers from parcel extent
 *     and optional project-scope toggles.
 *   - Emit structured HWC NID and Section 34 checklist guidance persisted in
 *     existing `statutory_dossiers` payloads while remaining backward-compatible.
 *   - Evaluate `UdzTaxService.checkEligibility` client-side on validated
 *     EPSG:4326 `[lng, lat]` coordinates and link to `UdzTaxSimulatorStudio`
 *     (`/app/planning?tab=tax_udz`) and `/app/map` (`cct-udz-boundary`).
 *   - Never label any parcel as heritage-clear.
 *
 * ARCHITECTURE ROLE:
 *   Specialized heritage intelligence page mounted at /app/heritage.
 * ============================================================
 */

import React, { lazy, Suspense, useState, useEffect, useCallback, useContext, useId, useRef } from 'react';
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
  Percent,
  MapPin,
  ExternalLink,
  CheckCircle2,
  ClipboardList,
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
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import type { UdzEligibilityResult } from '@/types/tax';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';
import {
  DEFAULT_SECTION38_SCOPE,
  NHRA_SECTION38_SCOPE_OPTIONS,
  buildHpozMetadataEntries,
  deriveStatutoryApprovalChecklist,
  evaluateNhraSection38,
  type NhraSection38Evaluation,
  type NhraSection38ScopeInput,
  type NhraSection38TriggerKey,
  type StatutoryApprovalChecklistItem,
} from '@/services/planning/heritageScreeningRules';
import { downloadPdfBytes } from '@/utils/blobDownload';

export type {
  NhraSection38Evaluation,
  NhraSection38ScopeInput,
  StatutoryApprovalChecklistItem,
};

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
  section38Scope?: NhraSection38ScopeInput;
  section38Evaluation?: NhraSection38Evaluation;
  approvalChecklist?: StatutoryApprovalChecklistItem[];
  udzEligibility?: UdzEligibilityResult | null;
}

export const HERITAGE_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: Heritage screenings are non-authoritative indicators compiled from published City of Cape Town HPOZ GIS layers. Outside a mapped HPOZ does NOT mean a parcel is heritage-clear — alteration, demolition, or development affecting any structure older than 60 years requires formal permit application to Heritage Western Cape (HWC) under Section 34 of the NHRA (Act 25 of 1999). Work within an HPOZ requires City of Cape Town Environmental & Heritage Management (E&HM) approval.';

function evaluateUdzEligibilitySafely(
  coords: [number, number] | null | undefined
): UdzEligibilityResult | null {
  if (!coords || !Array.isArray(coords) || coords.length !== 2) return null;
  const valid = extractValidLngLat(coords, NULL_ISLAND_EPSILON_1E4);
  if (!valid) return null;
  try {
    return UdzTaxService.checkEligibility(valid);
  } catch {
    return null;
  }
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
  const [section38Scope, setSection38Scope] = useState<NhraSection38ScopeInput>(
    DEFAULT_SECTION38_SCOPE
  );
  const section38ScopeRef = useRef<NhraSection38ScopeInput>(section38Scope);
  section38ScopeRef.current = section38Scope;

  const [screeningLoading, setScreeningLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [savedDossierRequiresSignIn, setSavedDossierRequiresSignIn] = useState<boolean>(false);
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [result, setResult] = useState<HeritageScreeningResult | null>(null);

  useEffect(() => {
    if (!urlProjectId && workspace?.activeProject?.id) {
      setSelectedProjectId(workspace.activeProject.id);
    }
  }, [urlProjectId, workspace?.activeProject?.id]);

  const runHeritageScreening = useCallback(
    async (resolvedParcel: ResolvedStatutoryParcel, yearBuiltStr: string) => {
      setScreeningLoading(true);
      setPersistenceError(null);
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

        const activeScope = section38ScopeRef.current;
        const section38Evaluation = evaluateNhraSection38(
          resolvedParcel.extentM2,
          activeScope
        );
        const approvalChecklist = deriveStatutoryApprovalChecklist(
          assessment,
          section38Evaluation
        );
        const udzEligibility = evaluateUdzEligibilitySafely(resolvedParcel.coordinates);

        setResult({
          parcelId: resolvedParcel.parcelId,
          erfNumber: resolvedParcel.erfNumber,
          suburb: resolvedParcel.suburb,
          extentM2: resolvedParcel.extentM2,
          coordinates: resolvedParcel.coordinates,
          parcelProvenance: resolvedParcel.provenance,
          assessment,
          section38Trigger: section38Evaluation.triggered,
          requiredApprovals: approvalChecklist.map((item) => item.title),
          section38Scope: { ...activeScope },
          section38Evaluation,
          approvalChecklist,
          udzEligibility,
        });
      } finally {
        setScreeningLoading(false);
      }
    },
    []
  );

  const handleToggleSection38Scope = useCallback((key: NhraSection38TriggerKey) => {
    setSection38Scope((prevScope) => {
      const nextScope: NhraSection38ScopeInput = {
        ...prevScope,
        [key]: !prevScope[key],
      };
      section38ScopeRef.current = nextScope;

      setResult((prevResult) => {
        if (!prevResult) return prevResult;
        const section38Evaluation = evaluateNhraSection38(
          prevResult.extentM2,
          nextScope
        );
        const approvalChecklist = deriveStatutoryApprovalChecklist(
          prevResult.assessment,
          section38Evaluation
        );
        return {
          ...prevResult,
          section38Scope: { ...nextScope },
          section38Evaluation,
          section38Trigger: section38Evaluation.triggered,
          approvalChecklist,
          requiredApprovals: approvalChecklist.map((item) => item.title),
        };
      });

      return nextScope;
    });
  }, []);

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
          const hydratedScope: NhraSection38ScopeInput = record.payload.section38Scope
            ? { ...DEFAULT_SECTION38_SCOPE, ...record.payload.section38Scope }
            : { ...DEFAULT_SECTION38_SCOPE };
          setSection38Scope(hydratedScope);
          section38ScopeRef.current = hydratedScope;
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

  // Backward-compatible derived views for both enriched and legacy saved dossiers
  const effectiveSection38: NhraSection38Evaluation | null = result
    ? result.section38Evaluation ??
      evaluateNhraSection38(
        result.extentM2 ?? null,
        result.section38Scope ?? {
          ...DEFAULT_SECTION38_SCOPE,
          siteExtentOver5000m2: Boolean(result.section38Trigger),
        }
      )
    : null;

  const effectiveChecklist: StatutoryApprovalChecklistItem[] =
    result && effectiveSection38
      ? result.approvalChecklist && result.approvalChecklist.length > 0
        ? result.approvalChecklist
        : deriveStatutoryApprovalChecklist(result.assessment, effectiveSection38)
      : [];

  const effectiveUdzEligibility: UdzEligibilityResult | null = result
    ? result.udzEligibility !== undefined
      ? result.udzEligibility
      : evaluateUdzEligibilitySafely(result.coordinates)
    : null;

  const hpozMetadataEntries = result ? buildHpozMetadataEntries(result.assessment) : [];

  const handleSaveToProject = async () => {
    if (!result || !effectiveSection38) return;
    if (isGuest) {
      redirectToSignInForHeritage(false);
      return;
    }
    setSaving(true);
    setPersistenceError(null);
    try {
      const payloadToSave: HeritageScreeningResult = {
        ...result,
        section38Trigger: effectiveSection38.triggered,
        section38Scope: { ...section38Scope },
        section38Evaluation: effectiveSection38,
        approvalChecklist: effectiveChecklist,
        requiredApprovals: effectiveChecklist.map((item) => item.title),
        udzEligibility: effectiveUdzEligibility,
      };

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
        payload: payloadToSave,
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
    if (!result || !effectiveSection38) return;
    setExportingPdf(true);
    try {
      const { buildStatutorySummaryPdf } = await import('@/services/dossierPdfService');

      const hpozRows: Array<{ label: string; value: string }> = [
        { label: 'Canonical Verdict', value: result.assessment.verdict },
        {
          label: 'HPOZ Precinct',
          value:
            result.assessment.zoneName ||
            'Outside mapped HPOZ extent (not heritage-clear)',
        },
        {
          label: 'Heritage Grading',
          value: result.assessment.grade || 'Not graded in mapped HPOZ layer',
        },
        {
          label: 'Protection Tier',
          value: result.assessment.protectionTier || 'General NHRA Section 34',
        },
        {
          label: 'Distance to HPOZ',
          value:
            result.assessment.distanceMeters >= 0
              ? `${result.assessment.distanceMeters} m`
              : 'Unavailable',
        },
        {
          label: 'Gazette Reference',
          value: result.assessment.proclamationGazette || 'N/A',
        },
        ...hpozMetadataEntries.map((entry) => ({
          label: entry.label,
          value: entry.value,
        })),
      ];

      const nhraRows: Array<{ label: string; value: string }> = [
        {
          label: 'Section 34 (60-Year Rule)',
          value: result.assessment.section34.advisoryNotice,
        },
        {
          label: 'Section 38(1)(a)-(d) NID',
          value: effectiveSection38.summary,
        },
      ];

      if (effectiveSection38.triggeredClauses.length > 0) {
        nhraRows.push({
          label: 'Triggered Section 38 Clauses',
          value: effectiveSection38.triggeredClauses
            .map((clause) => `${clause.clause}: ${clause.label}`)
            .join('; '),
        });
      }

      nhraRows.push({
        label: 'Required Approvals',
        value: result.requiredApprovals.join('; '),
      });

      if (effectiveChecklist.length > 0) {
        nhraRows.push({
          label: 'Structured Checklist Guidance',
          value: effectiveChecklist
            .map((item) => `[${item.clause}] ${item.authority} — ${item.guidance}`)
            .join(' | '),
        });
      }

      const udzRows: Array<{ label: string; value: string }> = effectiveUdzEligibility
        ? [
            {
              label: 'UDZ Zone Status',
              value: effectiveUdzEligibility.isEligible
                ? `Eligible — ${effectiveUdzEligibility.zoneName} (Indicative boundary)`
                : `Outside mapped UDZ (${effectiveUdzEligibility.distanceMeters.toLocaleString()} m to ${effectiveUdzEligibility.nearestZoneName})`,
            },
            {
              label: 'SARS Section 13quat Refurbishment',
              value:
                '5-year accelerated depreciation at 20%/year (100% write-off over 5 years) for qualifying building refurbishments; excludes land cost and requires a municipal UDZ certificate.',
            },
            {
              label: 'Boundary Provenance',
              value: effectiveUdzEligibility.provenanceNote,
            },
          ]
        : [
            {
              label: 'UDZ Zone Status',
              value: 'Unavailable (valid EPSG:4326 parcel coordinates required)',
            },
          ];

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
            heading: 'HPOZ Spatial Verdict & Precinct Metadata',
            rows: hpozRows,
          },
          {
            heading: 'NHRA Statutory Triggers & HWC Checklist',
            rows: nhraRows,
          },
          {
            heading: 'Urban Development Zone (SARS Section 13quat)',
            rows: udzRows,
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
  const cadastreExceeds5000 =
    result?.extentM2 !== null &&
    result?.extentM2 !== undefined &&
    Number.isFinite(result.extentM2) &&
    result.extentM2 > 5000;
  const hasRenovationRiskWarning = Boolean(
    result &&
      (result.assessment.verdict === 'INSIDE_MAPPED_HPOZ' ||
        result.assessment.verdict === 'WITHIN_50M_BUFFER' ||
        result.assessment.section34.section34Triggered ||
        result.assessment.section34.source === 'unverified')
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
            Live CoCT HPOZ spatial screening (ODP_SPLIT_3), NHRA Section 34/38 triggers, UDZ refurbishment incentives, and project-linked due-diligence persistence.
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
            <Download className="w-4 h-4" aria-hidden="true" />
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

      {/* Optional NHRA Section 38(1)(a)-(d) Project Scope Toggles */}
      <section
        aria-label="NHRA Section 38 project scope triggers"
        className="p-4 rounded-xl border border-border-default bg-elevated space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-primary-600" aria-hidden="true" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-fg-primary">
              NHRA Section 38(1)(a)–(d) Project Scope (Optional NID Triggers)
            </h2>
          </div>
          <span className="text-[11px] text-fg-secondary">
            Toggle any applicable development scope to update NID triggers, approvals, saved dossier, and PDF.
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {NHRA_SECTION38_SCOPE_OPTIONS.map((opt) => {
            const isAutoDetected = opt.triggerId === 'siteExtentOver5000m2' && cadastreExceeds5000;
            const checked = isAutoDetected || section38Scope[opt.triggerId];
            return (
              <label
                key={opt.triggerId}
                className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors min-h-[44px] ${
                  checked
                    ? 'border-state-warning/40 bg-state-warning/10 text-fg-primary'
                    : 'border-border-control bg-muted/40 text-fg-secondary hover:bg-muted/70'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={isAutoDetected}
                  onChange={() => handleToggleSection38Scope(opt.triggerId)}
                  aria-label={`${opt.label} (${opt.clause})`}
                  className="mt-0.5 h-4 w-4 rounded border-border-control text-primary-600 focus:ring-2 focus:ring-focus-ring shrink-0"
                />
                <span className="space-y-0.5 leading-snug">
                  <span className="font-semibold text-fg-primary block">{opt.label}</span>
                  <span className="font-mono text-[10px] text-surface-500 block">
                    {opt.clause}
                    {isAutoDetected ? ' · auto-detected' : ''}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </section>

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
      {result && effectiveSection38 && (
        <div className="space-y-6">
          {/* Canonical Verdict Banner (Never labels any parcel "heritage-clear") */}
          <div
            className={`p-5 rounded-2xl border flex items-start gap-4 ${
              verdict === 'INSIDE_MAPPED_HPOZ'
                ? 'bg-state-warning/10 border-state-warning/30 text-state-warning'
                : verdict === 'WITHIN_50M_BUFFER'
                  ? 'bg-state-warning/10 border-state-warning/30 text-state-warning'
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
              <p className="text-xs opacity-90">{result.assessment.provenanceNote}</p>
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
              {result.assessment.managementLevel && (
                <p className="text-xs text-fg-secondary pt-1 border-t border-border-default">
                  <strong>Management Level:</strong> {result.assessment.managementLevel}
                </p>
              )}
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
                {effectiveSection38.triggered ? (
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                    NID Triggered ({effectiveSection38.triggeredClauses.length}{' '}
                    {effectiveSection38.triggeredClauses.length === 1 ? 'clause' : 'clauses'})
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
              <p className="text-xs text-surface-500">{effectiveSection38.summary}</p>
              {effectiveSection38.triggeredClauses.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {effectiveSection38.triggeredClauses.map((c) => (
                    <span
                      key={c.triggerId}
                      className="inline-flex items-center rounded bg-state-warning/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-state-warning"
                    >
                      {c.clause}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Live CoCT ODP_SPLIT_3 HPOZ Precinct Metadata */}
          {hpozMetadataEntries.length > 0 && (
            <section
              aria-label="CoCT HPOZ precinct metadata"
              className="p-5 rounded-xl border border-border-default bg-elevated space-y-3"
            >
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-primary-600" aria-hidden="true" />
                <h3 className="text-sm font-bold text-fg-primary">
                  CoCT HPOZ Precinct Metadata (ODP_SPLIT_3)
                </h3>
              </div>
              <dl className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {hpozMetadataEntries.map((entry) => (
                  <div
                    key={entry.key}
                    className={`p-3 rounded-lg bg-muted/40 border border-border-default space-y-1 ${
                      entry.key === 'statementOfSignificance' || entry.key === 'specialProvisions'
                        ? 'md:col-span-2'
                        : ''
                    }`}
                  >
                    <dt className="font-semibold text-surface-500 uppercase tracking-wider text-[11px]">
                      {entry.label}
                    </dt>
                    <dd className="text-fg-primary whitespace-pre-line">{entry.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {/* Urban Development Zone (UDZ) & Adaptive Reuse Tax Incentive Card */}
          <section
            aria-label="Urban Development Zone refurbishment eligibility"
            className="p-5 rounded-xl border border-border-default bg-elevated space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Percent className="w-4 h-4 text-primary-600" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-fg-primary">
                    Urban Development Zone (UDZ) &amp; Adaptive Reuse Tax Incentive
                  </h3>
                  {effectiveUdzEligibility ? (
                    effectiveUdzEligibility.isEligible ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-state-success/15 px-2.5 py-0.5 text-[11px] font-semibold text-state-success">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        UDZ Eligible — {effectiveUdzEligibility.zoneName}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-semibold text-fg-secondary">
                        Outside Mapped UDZ ({effectiveUdzEligibility.distanceMeters.toLocaleString()} m to{' '}
                        {effectiveUdzEligibility.nearestZoneName})
                      </span>
                    )
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-semibold text-fg-secondary">
                      UDZ Status Unavailable
                    </span>
                  )}
                </div>
                <p className="text-xs text-fg-secondary">
                  <strong>SARS Section 13quat Refurbishment Callout:</strong> Qualifying building refurbishments inside a demarcated UDZ qualify for an accelerated <strong>5-year, 20%/year</strong> straight-line tax depreciation allowance (100% write-off over 5 years, excluding land cost and subject to a municipal UDZ location certificate).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => navigate('/app/planning?tab=tax_udz')}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open UDZ Tax Simulator</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    navigate('/app/map', {
                      state: { activateLayers: ['cct-udz-boundary'] },
                    })
                  }
                  className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
                >
                  <MapPin className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                  <span>View UDZ Layer on Map</span>
                </Button>
              </div>
            </div>

            {effectiveUdzEligibility && (
              <p className="text-[11px] text-surface-500 pt-2 border-t border-border-default">
                {effectiveUdzEligibility.provenanceNote}
              </p>
            )}
          </section>

          {/* Required Approvals Checklist & Verified Provenance */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-xl border border-border-default bg-elevated space-y-3">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary-600" aria-hidden="true" />
                <h3 className="text-sm font-bold text-fg-primary">
                  Required Statutory Actions &amp; HWC Checklist
                </h3>
              </div>
              <ul className="space-y-3 text-xs text-fg-secondary">
                {effectiveChecklist.map((item) => (
                  <li
                    key={item.id}
                    className="p-3 rounded-lg border border-border-default bg-muted/40 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          item.severity === 'mandatory'
                            ? 'bg-state-warning/15 text-state-warning'
                            : item.severity === 'conditional'
                              ? 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
                              : 'bg-muted text-fg-secondary'
                        }`}
                      >
                        {item.clause}
                      </span>
                      <span className="text-[11px] font-semibold text-surface-500">
                        {item.authority}
                      </span>
                    </div>
                    <p className="font-semibold text-fg-primary">{item.title}</p>
                    <p className="text-fg-secondary">{item.guidance}</p>
                    {item.requiredDocuments.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-surface-500">
                        {item.requiredDocuments.map((doc) => (
                          <li key={doc}>{doc}</li>
                        ))}
                      </ul>
                    )}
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
                {result.assessment.planNumber && (
                  <p><strong>Plan Number:</strong> <span className="font-mono">{result.assessment.planNumber}</span></p>
                )}
                {result.assessment.fileNumber && (
                  <p><strong>File Number:</strong> <span className="font-mono">{result.assessment.fileNumber}</span></p>
                )}
                {result.assessment.liveFallbackReason && (
                  <p className="text-state-warning">
                    <strong>Fallback Note:</strong> Live ODP_SPLIT_3 unavailable ({result.assessment.liveFallbackReason}); evaluated against promulgated static HPOZ boundaries.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Eddy-Style Renovation Deal-Killer Conversion Card */}
          {hasRenovationRiskWarning && (
            <section
              aria-labelledby="heritage-dossier-cta-heading"
              className="p-5 rounded-2xl border border-primary-500/30 bg-elevated shadow-xs space-y-4"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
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
          )}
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
