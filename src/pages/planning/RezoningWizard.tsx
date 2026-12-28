/**
 * ============================================================
 * FILE: src/pages/planning/RezoningWizard.tsx
 * PURPOSE:
 *   Statutory Planning & Land Use Departure Wizard for Cape Town parcels.
 *   Resolves live and Tier-2 parcels via `useResolvedStatutoryParcel`, evaluates
 *   MPBL 2015 departures and SPLUMA Section 7 alignment, persists versioned
 *   rezoning dossiers to the user's project backend, and exports branded vector
 *   PDF summaries via `dossierPdfService.ts`.
 *
 * RESPONSIBILITIES:
 *   - Step 1: Baseline Cadastre & Current Zoning (`?erf=` deep-link + live lookup).
 *   - Step 2: Proposed Rights & Departure Assessment (Coverage %, FAR, Height, Setbacks).
 *   - Step 3: Statutory Departure Gap Analysis.
 *   - Step 4: SPLUMA 2013 Section 7 Evaluation (5 core planning principles).
 *   - Step 5: Non-Authoritative AI Motivation Drafting (Labeled ADVISORY, cites DMS clauses).
 *   - Persistence: Save/resume versioned `WizardState` via `/api/projects/:projectId/statutory-dossiers`.
 *   - Export: Persist first (with honest error reporting on failure), then export PDF via `dossierPdfService`.
 *
 * ARCHITECTURE ROLE:
 *   Dedicated statutory workflow mounted under /app/rezoning-wizard or /app/planning/wizard.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useContext, useEffect, useId, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Compass,
  Building,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Scale,
  Save,
  Download,
  FolderOpen,
  MapPin,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { useToast } from '@/components/ui/useToast';
import {
  calculateStatutoryBulk,
  type StatutoryBulkEnvelope,
} from '@/services/ZoningEnvelopeMassingService';
import { geminiService } from '@/services/geminiService';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useResolvedStatutoryParcel } from '@/hooks/useResolvedStatutoryParcel';
import { useProjects } from '@/hooks/useProjects';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import {
  getStatutoryDossier,
  listStatutoryDossiers,
  saveStatutoryDossier,
} from '@/services/statutoryDossierClient';
import type { StatutoryDossierRecord, StatutoryParcelSource } from '@/types/statutoryDossier';
import { downloadPdfBytes } from '@/utils/blobDownload';
import { REZONING_STATUTORY_DISCLAIMER } from '@/services/permitwise/statutoryDisclaimers';
import type {
  Section82BufferMode,
  Section82ComputationResult,
  Section82DataProvenance,
} from '@/services/permitwise/Section82NotificationService';

export { REZONING_STATUTORY_DISCLAIMER };

const Section82NoticeDrawer = lazy(() =>
  import('@/components/planning/permitwise/Section82NoticeDrawer').then((m) => ({
    default: m.Section82NoticeDrawer,
  }))
);

export interface Section82WizardSummary {
  mode: Section82BufferMode;
  bufferRadiusMeters: number;
  totalAffected: number;
  abuttingCount: number;
  acrossStreetCount: number;
  withinRadiusCount: number;
  provenance: Section82DataProvenance;
  computedAt: string;
}

export interface WizardState {
  erfNumber: string;
  parcelId: string;
  suburb: string;
  extentM2: number;
  currentZoning: string;
  proposedZoning: string;
  proposedCoveragePercent: number;
  proposedHeightMeters: number;
  proposedFar: number;
  proposedParkingBays: number;
  streetSetbackMeters: number;
  commonBoundarySetbackMeters: number;
  coordinates: [number, number];
  parcelProvenance: StatutoryParcelSource;
  splumaAlignment: {
    spatialJustice: string;
    sustainability: string;
    efficiency: string;
    resilience: string;
    goodAdministration: string;
  };
  section82Summary?: Section82WizardSummary | null;
  aiDraftedMotivation?: string;
}

export function compileRezoningSummaryText(
  state: Pick<
    WizardState,
    | 'erfNumber'
    | 'suburb'
    | 'extentM2'
    | 'currentZoning'
    | 'proposedZoning'
    | 'proposedCoveragePercent'
    | 'proposedHeightMeters'
    | 'commonBoundarySetbackMeters'
    | 'splumaAlignment'
    | 'aiDraftedMotivation'
  >,
  currentBulk: StatutoryBulkEnvelope,
  proposedBulk: StatutoryBulkEnvelope,
): string {
  const heightDeparture = state.proposedHeightMeters > currentBulk.maxPermissibleHeightMeters;
  const coverageDeparture = state.proposedCoveragePercent > currentBulk.maxCoveragePercent;
  const setbackDeparture = state.commonBoundarySetbackMeters < 3.0;

  const lines = [
    'CAPEWISE STATUTORY PLANNING — REZONING & DEPARTURE SUMMARY (ADVISORY)',
    '======================================================================',
    '',
    '1. PARCEL BASELINE',
    `   Erf Number:      ${state.erfNumber}`,
    `   Suburb:          ${state.suburb}`,
    `   Site Extent:     ${state.extentM2} m²`,
    `   Current Zoning:  ${state.currentZoning}`,
    `   Current Rights:  Max Height ${currentBulk.maxPermissibleHeightMeters}m | Max Coverage ${currentBulk.maxCoveragePercent}% | Floor Factor ${currentBulk.floorFactor}`,
    '',
    '2. PROPOSED RIGHTS & DEPARTURE SCHEDULE',
    `   Proposed Zoning: ${state.proposedZoning} (Ref Height ${proposedBulk.maxPermissibleHeightMeters}m | Ref Coverage ${proposedBulk.maxCoveragePercent}% | Ref FAR ${proposedBulk.floorFactor})`,
    `   Height:          ${state.proposedHeightMeters}m (${heightDeparture ? `Departure Required: +${(state.proposedHeightMeters - currentBulk.maxPermissibleHeightMeters).toFixed(1)}m` : 'Within Permitted Envelope'})`,
    `   Coverage:        ${state.proposedCoveragePercent}% (${coverageDeparture ? `Departure Required: +${state.proposedCoveragePercent - currentBulk.maxCoveragePercent}%` : 'Within Permitted Envelope'})`,
    `   Common Setback:  ${state.commonBoundarySetbackMeters}m (${setbackDeparture ? 'Departure Required (< 3.0m)' : 'Compliant'})`,
    '',
    '3. SPLUMA ACT 16 OF 2013 SECTION 7 ALIGNMENT',
    `   - Spatial Justice:        ${state.splumaAlignment.spatialJustice}`,
    `   - Spatial Sustainability: ${state.splumaAlignment.sustainability}`,
    `   - Efficiency:             ${state.splumaAlignment.efficiency}`,
    `   - Spatial Resilience:     ${state.splumaAlignment.resilience}`,
    `   - Good Administration:    ${state.splumaAlignment.goodAdministration}`,
    '',
    '4. PLANNING MOTIVATION BRIEF',
    state.aiDraftedMotivation?.trim()
      ? state.aiDraftedMotivation.trim()
      : `Proposed rezoning of Erf ${state.erfNumber}, ${state.suburb} from ${state.currentZoning} to ${state.proposedZoning} with proposed height ${state.proposedHeightMeters}m, coverage ${state.proposedCoveragePercent}%, and common boundary setback ${state.commonBoundarySetbackMeters}m.`,
    '',
    REZONING_STATUTORY_DISCLAIMER,
    '',
  ];

  return lines.join('\n');
}

export const RezoningWizard: React.FC = () => {
  useRouteMeta({ title: 'Rezoning Wizard — CapeWise GIS' });
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const workspace = useContext(WorkspaceContext);
  const { projects } = useProjects();

  const projectSelectId = useId();
  const savedDraftSelectId = useId();

  const urlProjectId = searchParams.get('projectId')?.trim() || '';
  const urlDossierId = searchParams.get('dossierId')?.trim() || '';

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    urlProjectId || workspace?.activeProject?.id || 'proj-default-workspace'
  );
  const [savedDossierId, setSavedDossierId] = useState<string | null>(urlDossierId || null);
  const [savedVersion, setSavedVersion] = useState<number>(1);
  const [savedDrafts, setSavedDrafts] = useState<StatutoryDossierRecord<WizardState>[]>([]);
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [isPersisting, setIsPersisting] = useState<boolean>(false);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);

  const [state, setState] = useState<WizardState>({
    erfNumber: '2415',
    parcelId: 'erf-2415',
    suburb: 'Claremont',
    extentM2: 650,
    currentZoning: 'SR1',
    proposedZoning: 'GR2',
    proposedCoveragePercent: 60,
    proposedHeightMeters: 12.0,
    proposedFar: 1.0,
    proposedParkingBays: 4,
    streetSetbackMeters: 3.5,
    commonBoundarySetbackMeters: 1.5,
    coordinates: [18.4654, -33.9806],
    parcelProvenance: 'DEMO_FIXTURE_CADASTRE',
    splumaAlignment: {
      spatialJustice: 'Infill residential units near public transit corridor promote spatial equity.',
      sustainability: 'Higher density reduces urban sprawl onto agricultural fringe land.',
      efficiency: 'Optimizes existing municipal water, sewage, and electrical feeder lines.',
      resilience: 'Compact building envelope incorporates permeable surfaces and solar orientation.',
      goodAdministration:
        'Pending MPBL Section 82 notification buffer calculation — run Step 4 (Section 82 Notices) to populate verified buffer parameters, affected-parcel counts, and notice pack provenance.',
    },
    section82Summary: null,
  });

  const handleSection82PackComputed = useCallback((result: Section82ComputationResult) => {
    const summaryText =
      `MPBL Section 82 notification buffer computed (${result.mode}, ${result.bufferRadiusMeters}m): ` +
      `${result.counts.total} affected erven identified around Erf ${result.subject.erfNumber} (${result.subject.suburb}) ` +
      `[${result.counts.abutting} abutting, ${result.counts.acrossStreet} across-street, ${result.counts.withinRadius} within radius]. ` +
      `POPIA-scrubbed register, 30-day notice letter template, A1 notice board spec, and locality map generated ` +
      `(source: ${result.provenance}; advisory pre-screening pending SACPLAN verification).`;

    setState((prev) => {
      const nextSummary: Section82WizardSummary = {
        mode: result.mode,
        bufferRadiusMeters: result.bufferRadiusMeters,
        totalAffected: result.counts.total,
        abuttingCount: result.counts.abutting,
        acrossStreetCount: result.counts.acrossStreet,
        withinRadiusCount: result.counts.withinRadius,
        provenance: result.provenance,
        computedAt: result.computedAt,
      };
      if (
        prev.splumaAlignment.goodAdministration === summaryText &&
        prev.section82Summary?.mode === nextSummary.mode &&
        prev.section82Summary?.totalAffected === nextSummary.totalAffected
      ) {
        return prev;
      }
      return {
        ...prev,
        section82Summary: nextSummary,
        splumaAlignment: {
          ...prev.splumaAlignment,
          goodAdministration: summaryText,
        },
      };
    });
  }, []);

  const section82Subject = useMemo(
    () => ({
      id: state.parcelId,
      erfNumber: state.erfNumber,
      suburb: state.suburb,
      zoningCode: state.currentZoning,
      extentM2: state.extentM2,
      center: state.coordinates,
      provenance: state.parcelProvenance,
    }),
    [
      state.parcelId,
      state.erfNumber,
      state.suburb,
      state.currentZoning,
      state.extentM2,
      state.coordinates,
      state.parcelProvenance,
    ]
  );

  useEffect(() => {
    if (!urlProjectId && workspace?.activeProject?.id) {
      setSelectedProjectId(workspace.activeProject.id);
    }
  }, [urlProjectId, workspace?.activeProject?.id]);

  const {
    isLoading: isLookingUpErf,
    error: parcelError,
    resolveErf,
  } = useResolvedStatutoryParcel({
    defaultErf: '2415',
    autoResolveDefault: false,
    onResolved: (resolved) => {
      setState((prev) => ({
        ...prev,
        erfNumber: resolved.erfNumber,
        parcelId: resolved.parcelId,
        suburb: resolved.suburb || prev.suburb,
        extentM2: resolved.extentM2 ?? prev.extentM2,
        currentZoning: resolved.zoningCode || prev.currentZoning,
        coordinates: resolved.coordinates,
        parcelProvenance: resolved.provenance,
      }));
    },
    toasts: {
      success: (resolved) => ({
        title: 'Cadastral Erf Resolved',
        description: `Resolved Erf ${resolved.erfNumber} in ${resolved.suburb} (${resolved.provenance}).`,
      }),
      notFound: (query) => ({
        title: 'Erf Not Found',
        description: `No parcel matching Erf '${query}' with valid EPSG:4326 geometry was found.`,
      }),
      error: (msg) => ({
        title: 'Erf Lookup Failed',
        description: msg,
      }),
    },
  });

  // Load saved rezoning drafts for the selected project
  useEffect(() => {
    if (!selectedProjectId) return;
    let cancelled = false;
    (async () => {
      try {
        const list = await listStatutoryDossiers(selectedProjectId, { dossierType: 'rezoning' });
        if (!cancelled) {
          setSavedDrafts(list as unknown as StatutoryDossierRecord<WizardState>[]);
        }
      } catch {
        if (!cancelled) setSavedDrafts([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedProjectId]);

  // Hydrate saved rezoning dossier from ?projectId=...&dossierId=...
  useEffect(() => {
    if (!urlProjectId || !urlDossierId) return;
    let cancelled = false;
    (async () => {
      try {
        const record = await getStatutoryDossier<WizardState>(urlProjectId, urlDossierId);
        if (cancelled) return;
        setSelectedProjectId(record.projectId);
        setSavedDossierId(record.id);
        setSavedVersion(record.version);
        if (record.payload) {
          setState((prev) => ({
            ...prev,
            ...record.payload,
            parcelId: record.payload.parcelId || record.parcelId,
            erfNumber: record.payload.erfNumber || record.erfNumber,
            parcelProvenance: record.provenance?.parcelSource ?? prev.parcelProvenance,
          }));
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to hydrate saved rezoning dossier.';
        setPersistenceError(msg);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [urlProjectId, urlDossierId]);

  const currentBulk = calculateStatutoryBulk({
    parcelAreaM2: Math.max(state.extentM2, 10),
    zoningCode: state.currentZoning,
  });

  // Departures calculation
  const heightDeparture = state.proposedHeightMeters > currentBulk.maxPermissibleHeightMeters;
  const coverageDeparture = state.proposedCoveragePercent > currentBulk.maxCoveragePercent;
  const setbackDeparture = state.commonBoundarySetbackMeters < (currentBulk.setbacks?.commonBoundaryMeters ?? 3.0);

  const handleErfLookup = async () => {
    if (!state.erfNumber.trim()) return;
    await resolveErf(state.erfNumber.trim());
  };

  const handleResumeDraft = (dossierId: string) => {
    const match = savedDrafts.find((d) => d.id === dossierId);
    if (!match) return;
    setSavedDossierId(match.id);
    setSavedVersion(match.version);
    setPersistenceError(null);
    if (match.payload) {
      setState((prev) => ({
        ...prev,
        ...match.payload,
        parcelId: match.payload.parcelId || match.parcelId,
        erfNumber: match.payload.erfNumber || match.erfNumber,
        parcelProvenance: match.provenance?.parcelSource ?? prev.parcelProvenance,
      }));
    }
    toast({
      title: 'Rezoning Draft Restored',
      description: `Loaded "${match.title}" (v${match.version}).`,
    });
  };

  const persistWizardState = async (): Promise<StatutoryDossierRecord<WizardState>> => {
    const retrievedAt = new Date().toISOString();
    const saved = await saveStatutoryDossier<WizardState>(selectedProjectId, {
      dossierId: savedDossierId,
      dossierType: 'rezoning',
      erfNumber: state.erfNumber.trim() || 'Unknown',
      parcelId: state.parcelId || `erf-${state.erfNumber.trim()}`,
      suburb: state.suburb.trim() || 'Cape Town',
      title: `Rezoning ${state.currentZoning} to ${state.proposedZoning} — Erf ${state.erfNumber}`,
      provenance: {
        parcelSource: state.parcelProvenance,
        heritageSource: null,
        datasetId: state.parcelProvenance === 'live-cadastre' ? 'cct-property-featureserver' : 'capewise-demo-cadastre',
        retrievedAt,
      },
      payload: state,
    });
    setSavedDossierId(saved.id);
    setSavedVersion(saved.version);
    setSavedDrafts((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)]);
    return saved;
  };

  const handleSaveDraft = async () => {
    setIsPersisting(true);
    setPersistenceError(null);
    try {
      const saved = await persistWizardState();
      toast({
        title: 'Rezoning Draft Persisted',
        description: `Saved v${saved.version} to project ${selectedProjectId}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save rezoning dossier to server.';
      setPersistenceError(msg);
      toast({
        title: 'Persistence Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsPersisting(false);
    }
  };

  const handleCompleteAndExport = async () => {
    setIsPersisting(true);
    setPersistenceError(null);
    try {
      // 1. Persist to server FIRST — fail honestly if backend save fails
      const saved = await persistWizardState();

      // 2. Build vector PDF summary with dynamic pdf-lib import & verified provenance
      const { buildStatutorySummaryPdf } = await import('@/services/dossierPdfService');
      const pdfBytes = await buildStatutorySummaryPdf({
        dossierType: 'rezoning',
        title: `Rezoning & Departure Application Summary (${state.currentZoning} to ${state.proposedZoning})`,
        erfNumber: saved.erfNumber,
        parcelId: saved.parcelId,
        suburb: saved.suburb,
        projectId: saved.projectId,
        dossierId: saved.id,
        version: saved.version,
        coordinates: state.coordinates,
        provenance: saved.provenance,
        sections: [
          {
            heading: 'Baseline Cadastre & Proposed Rights',
            rows: [
              { label: 'Site Extent', value: `${state.extentM2.toLocaleString()} m²` },
              { label: 'Current Zoning (DMS 2015)', value: state.currentZoning },
              { label: 'Target / Proposed Zoning', value: state.proposedZoning },
              {
                label: 'Proposed Height',
                value: `${state.proposedHeightMeters} m (As-of-right: ${currentBulk.maxPermissibleHeightMeters} m${heightDeparture ? ' — DEPARTURE REQUIRED' : ''})`,
              },
              {
                label: 'Proposed Coverage',
                value: `${state.proposedCoveragePercent}% (As-of-right: ${currentBulk.maxCoveragePercent}%${coverageDeparture ? ' — DEPARTURE REQUIRED' : ''})`,
              },
              {
                label: 'Common Boundary Setback',
                value: `${state.commonBoundarySetbackMeters} m (Statutory: ${currentBulk.setbacks?.commonBoundaryMeters ?? 3.0} m${setbackDeparture ? ' — DEPARTURE REQUIRED' : ''})`,
              },
            ],
          },
          {
            heading: 'SPLUMA Act 16 of 2013 Section 7 Alignment',
            rows: [
              { label: 'Spatial Justice', value: state.splumaAlignment.spatialJustice },
              { label: 'Spatial Sustainability', value: state.splumaAlignment.sustainability },
              { label: 'Efficiency', value: state.splumaAlignment.efficiency },
              { label: 'Spatial Resilience', value: state.splumaAlignment.resilience },
              { label: 'Good Administration', value: state.splumaAlignment.goodAdministration },
            ],
          },
          ...(state.section82Summary
            ? [
                {
                  heading: 'MPBL Section 82 Public Participation Buffer',
                  rows: [
                    { label: 'Buffer Mode', value: `${state.section82Summary.mode} (${state.section82Summary.bufferRadiusMeters}m)` },
                    {
                      label: 'Affected Erven Count',
                      value: `${state.section82Summary.totalAffected} total (${state.section82Summary.abuttingCount} abutting, ${state.section82Summary.acrossStreetCount} across-street, ${state.section82Summary.withinRadiusCount} within radius)`,
                    },
                    { label: 'Cadastre Provenance', value: state.section82Summary.provenance },
                  ],
                },
              ]
            : []),
        ],
        narrative: state.aiDraftedMotivation || null,
        disclaimer: REZONING_STATUTORY_DISCLAIMER,
      });

      downloadPdfBytes(
        pdfBytes,
        `capewise-rezoning-dossier-erf-${saved.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}-v${saved.version}.pdf`
      );

      toast({
        title: 'Rezoning Dossier Saved & Exported',
        description: `Persisted v${saved.version} to project and downloaded PDF summary.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to persist rezoning dossier.';
      setPersistenceError(msg);
      toast({
        title: 'Save & Export Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setIsPersisting(false);
    }
  };

  const handleGenerateAiMotivation = async () => {
    setLoading(true);
    const deterministicTemplate = `STATUTORY PLANNING MOTIVATION (ADVISORY DRAFT)
PROPOSED APPLICATION IN TERMS OF SECTION 42(A) & 42(B) OF THE CITY OF CAPE TOWN MUNICIPAL PLANNING BY-LAW (2015)
PROPERTY: ERF ${state.erfNumber}, ${state.suburb.toUpperCase()}

1. EXECUTIVE SUMMARY & PROPOSAL
Application is made on behalf of the registered owner of Erf ${state.erfNumber}, ${state.suburb} for:
- Rezoning from ${state.currentZoning} to ${state.proposedZoning} in terms of Section 42(a) of the MPBL.
- Regulation departures in terms of Section 42(b) for:
  * Relaxation of the common boundary setback from ${currentBulk.setbacks?.commonBoundaryMeters ?? 3.0}m to ${state.commonBoundarySetbackMeters}m.
  * Relaxation of maximum height from ${currentBulk.maxPermissibleHeightMeters}m to ${state.proposedHeightMeters}m.
  * Relaxation of coverage to ${state.proposedCoveragePercent}%.

2. SPATIAL PLANNING AND LAND USE MANAGEMENT ACT (SPLUMA ACT 16 OF 2013) ALIGNMENT
The proposal is evaluated against the statutory development principles set out in Section 7 of SPLUMA:
- Spatial Justice: ${state.splumaAlignment.spatialJustice || 'Promotes spatial integration through residential densification.'}
- Spatial Sustainability: ${state.splumaAlignment.sustainability || 'Maximizes existing infrastructure capacity and protects natural resources.'}
- Efficiency: ${state.splumaAlignment.efficiency || 'Optimizes land use within designated urban inner-core zones.'}
- Spatial Resilience: ${state.splumaAlignment.resilience || 'Enhances adaptive socioeconomic and built-environment capacity.'}
- Good Administration: ${state.splumaAlignment.goodAdministration || 'Follows transparent, evidence-based participatory planning procedures.'}

3. MUNICIPAL PLANNING BY-LAW SECTION 99 ADJUDICATION CRITERIA
The proposed land use aligns with the City of Cape Town Municipal Spatial Development Framework (MSDF) and will not place unmitigated burden on municipal engineering services, transport networks, or surrounding amenity.

[STATUTORY ADVISORY: Non-authoritative advisory draft generated by CapeWise decision-support engine. Must be reviewed, amended, and submitted by an accredited SACPLAN Professional Planner.]`;

    try {
      const prompt = `Draft an evidence-based South African statutory planning motivation under Section 42(a) & 42(b) of the City of Cape Town Municipal Planning By-Law (MPBL 2015) for:
Erf: ${state.erfNumber}, Suburb: ${state.suburb}, Extent: ${state.extentM2}m²
Current Zoning: ${state.currentZoning}
Proposed Zoning: ${state.proposedZoning}
Proposed Height: ${state.proposedHeightMeters}m (Current as-of-right: ${currentBulk.maxPermissibleHeightMeters}m)
Proposed Coverage: ${state.proposedCoveragePercent}%
Proposed Common Boundary Setback: ${state.commonBoundarySetbackMeters}m
SPLUMA Section 7 alignment:
- Spatial Justice: ${state.splumaAlignment.spatialJustice}
- Spatial Sustainability: ${state.splumaAlignment.sustainability}
- Efficiency: ${state.splumaAlignment.efficiency}
- Spatial Resilience: ${state.splumaAlignment.resilience}
- Good Administration: ${state.splumaAlignment.goodAdministration}

Ground every point in actual DMS 2015 and MPBL Section 99 criteria. Include explicit disclaimers that CapeWise is a decision-support engine, not a statutory authority or SACPLAN planner.`;

      const aiResult = await geminiService.generateText(prompt);
      if (aiResult && aiResult.trim().length > 50) {
        setState((prev) => ({ ...prev, aiDraftedMotivation: aiResult }));
        toast({
          title: 'Planning Motivation Drafted (Gemini AI)',
          description: 'Server-mediated draft generated with DMS 2015 and SPLUMA citations.',
        });
      } else {
        setState((prev) => ({ ...prev, aiDraftedMotivation: deterministicTemplate }));
        toast({
          title: 'Planning Motivation Drafted (Deterministic Fallback)',
          description: 'Generated using rule-based statutory template (AI unavailable or unauthenticated).',
        });
      }
    } catch {
      setState((prev) => ({ ...prev, aiDraftedMotivation: deterministicTemplate }));
      toast({
        title: 'Planning Motivation Drafted (Fallback)',
        description: 'Generated using rule-based statutory template.',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      {/* Title & Project Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border-default pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Compass className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary font-display">
              Rezoning &amp; Statutory Departure Wizard
            </h1>
          </div>
          <p className="text-sm text-fg-secondary">
            Guided 6-step departure and MPBL Section 82 notification workflow under the City of Cape Town MPBL 2015 and SPLUMA Act 16 of 2013.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

          {savedDrafts.length > 0 && (
            <div>
              <label htmlFor={savedDraftSelectId} className="sr-only">
                Resume Saved Rezoning Draft
              </label>
              <select
                id={savedDraftSelectId}
                value={savedDossierId || ''}
                onChange={(e) => handleResumeDraft(e.target.value)}
                className="rounded-lg border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary min-h-[44px]"
              >
                <option value="">Resume Saved Draft ({savedDrafts.length})</option>
                {savedDrafts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} (v{d.version})
                  </option>
                ))}
              </select>
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            disabled={isPersisting}
            onClick={handleSaveDraft}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>{isPersisting ? 'Saving...' : savedDossierId ? `Save v${savedVersion + 1}` : 'Save Draft'}</span>
          </Button>
        </div>
      </div>

      {/* Provenance & Persistence Status */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-1 font-semibold ${
            state.parcelProvenance === 'DEMO_FIXTURE_CADASTRE'
              ? 'bg-state-warning/15 text-state-warning'
              : 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
          }`}
        >
          Parcel Source: {state.parcelProvenance}
        </span>
        {savedDossierId && (
          <span className="inline-flex items-center rounded-full px-2.5 py-1 font-semibold bg-state-success/15 text-state-success">
            Persisted Dossier v{savedVersion}
          </span>
        )}
      </div>

      {(parcelError || persistenceError) && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-state-error/30 bg-state-error/10 text-xs text-state-error space-y-1"
        >
          <span className="font-bold block">Error</span>
          {parcelError && <p>{parcelError}</p>}
          {persistenceError && <p>{persistenceError}</p>}
        </div>
      )}

      {/* Stepper Progress */}
      <div className="flex items-center justify-between gap-2 overflow-x-auto pb-2">
        {[
          { num: 1, label: 'Cadastre & Baseline' },
          { num: 2, label: 'Proposed Rights' },
          { num: 3, label: 'Departure Analysis' },
          { num: 4, label: 'Section 82 Notices' },
          { num: 5, label: 'SPLUMA Principles' },
          { num: 6, label: 'AI Motivation Draft' },
        ].map((s) => (
          <button
            key={s.num}
            type="button"
            onClick={() => setCurrentStep(s.num)}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[44px] transition-all cursor-pointer ${
              currentStep === s.num
                ? 'bg-primary-600 text-surface-50 shadow-xs'
                : currentStep > s.num
                ? 'bg-primary-50 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300'
                : 'bg-muted text-fg-secondary'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-surface-900/15 flex items-center justify-center text-[10px]">
              {s.num}
            </span>
            <span>{s.label}</span>
          </button>
        ))}
      </div>

      {/* Step 1: Cadastre & Baseline */}
      {currentStep === 1 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Building className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Step 1: Baseline Cadastre &amp; Current Zoning
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="erf-input" className="text-xs font-semibold text-fg-secondary">
                Erf Number
              </label>
              <div className="flex gap-2">
                <input
                  id="erf-input"
                  type="text"
                  value={state.erfNumber}
                  onChange={(e) => setState({ ...state, erfNumber: e.target.value })}
                  className="flex-1 px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isLookingUpErf}
                  onClick={handleErfLookup}
                  className="min-h-[44px] text-xs"
                >
                  {isLookingUpErf ? 'Resolving...' : 'Lookup'}
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="suburb-input" className="text-xs font-semibold text-fg-secondary">
                Suburb / Planning District
              </label>
              <input
                id="suburb-input"
                type="text"
                value={state.suburb}
                onChange={(e) => setState({ ...state, suburb: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="extent-input" className="text-xs font-semibold text-fg-secondary">
                Site Area (Extent m²)
              </label>
              <input
                id="extent-input"
                type="number"
                value={state.extentM2}
                onChange={(e) => setState({ ...state, extentM2: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="zoning-select" className="text-xs font-semibold text-fg-secondary">
                Current Zoning (DMS 2015)
              </label>
              <select
                id="zoning-select"
                value={state.currentZoning}
                onChange={(e) => setState({ ...state, currentZoning: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
              >
                <option value="SR1">Single Residential 1 (SR1)</option>
                <option value="SR2">Single Residential 2 (SR2)</option>
                <option value="GR1">General Residential 1 (GR1)</option>
                <option value="GR2">General Residential 2 (GR2)</option>
                <option value="GB1">General Business 1 (GB1)</option>
                <option value="MU2">Mixed Use 2 (MU2)</option>
              </select>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-muted/60 border border-border-default text-xs space-y-1">
            <span className="font-bold text-fg-primary">Current Statutory Rights:</span>
            <p>
              Max Height: {currentBulk.maxPermissibleHeightMeters}m | Max Coverage: {currentBulk.maxCoveragePercent}% | Floor Factor: {currentBulk.floorFactor}
            </p>
          </div>
        </div>
      )}

      {/* Step 2: Proposed Rights */}
      {currentStep === 2 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Building className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Step 2: Proposed Rights &amp; Development Scope
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="proposed-zoning-select" className="text-xs font-semibold text-fg-secondary">
                Target / Proposed Zoning
              </label>
              <select
                id="proposed-zoning-select"
                value={state.proposedZoning}
                onChange={(e) => setState({ ...state, proposedZoning: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
              >
                <option value="GR2">General Residential 2 (GR2)</option>
                <option value="GR4">General Residential 4 (GR4)</option>
                <option value="GB1">General Business 1 (GB1)</option>
                <option value="GB4">General Business 4 (GB4)</option>
                <option value="MU2">Mixed Use 2 (MU2)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-height-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Building Height (Meters)
              </label>
              <input
                id="proposed-height-input"
                type="number"
                step="0.5"
                value={state.proposedHeightMeters}
                onChange={(e) => setState({ ...state, proposedHeightMeters: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-coverage-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Ground Coverage (%)
              </label>
              <input
                id="proposed-coverage-input"
                type="number"
                value={state.proposedCoveragePercent}
                onChange={(e) => setState({ ...state, proposedCoveragePercent: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-setback-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Common Boundary Setback (m)
              </label>
              <input
                id="proposed-setback-input"
                type="number"
                step="0.1"
                value={state.commonBoundarySetbackMeters}
                onChange={(e) => setState({ ...state, commonBoundarySetbackMeters: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
              />
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Departure Analysis */}
      {currentStep === 3 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Scale className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Step 3: Statutory Departure Gap Analysis
          </h2>

          <div className="space-y-3">
            <div className="p-4 rounded-xl border border-border-default bg-muted/50 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-fg-primary block">Height Departure</span>
                <span className="text-xs text-surface-500">
                  Current allowable: {currentBulk.maxPermissibleHeightMeters}m | Proposed: {state.proposedHeightMeters}m
                </span>
              </div>
              {heightDeparture ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning">
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Departure Required (+{(state.proposedHeightMeters - currentBulk.maxPermissibleHeightMeters).toFixed(1)}m)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Within Permitted Envelope
                </span>
              )}
            </div>

            <div className="p-4 rounded-xl border border-border-default bg-muted/50 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-fg-primary block">Coverage Departure</span>
                <span className="text-xs text-surface-500">
                  Current allowable: {currentBulk.maxCoveragePercent}% | Proposed: {state.proposedCoveragePercent}%
                </span>
              </div>
              {coverageDeparture ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning">
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Departure Required (+{(state.proposedCoveragePercent - currentBulk.maxCoveragePercent)}%)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Within Permitted Envelope
                </span>
              )}
            </div>

            <div className="p-4 rounded-xl border border-border-default bg-muted/50 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-fg-primary block">Common Boundary Setback</span>
                <span className="text-xs text-surface-500">
                  Current statutory requirement: {currentBulk.setbacks?.commonBoundaryMeters ?? 3.0}m | Proposed: {state.commonBoundarySetbackMeters}m
                </span>
              </div>
              {setbackDeparture ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning">
                  <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Departure Required (Relaxation to {state.commonBoundarySetbackMeters}m)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Compliant
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Step 4: MPBL Section 82 Buffer & Notice Pack */}
      {currentStep === 4 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <MapPin className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Step 4: MPBL Section 82 Public Participation &amp; Notice Pack
          </h2>
          <p className="text-xs text-fg-secondary">
            Compute affected abutting, across-street, or surrounding erven to populate the SPLUMA
            Section 7 Good Administration record with verified buffer parameters and export your
            POPIA-safe notice pack alongside this rezoning dossier.
          </p>

          <Suspense
            fallback={
              <div className="space-y-3" role="status" aria-busy="true" aria-label="Loading Section 82 notice pack">
                <SkeletonBlock className="h-14 w-full rounded-lg" />
                <SkeletonBlock className="h-28 w-full rounded-lg" />
              </div>
            }
          >
            <Section82NoticeDrawer
              subject={section82Subject}
              initialMode="radius_50m"
              applicationType={`Section 42(a) Rezoning (${state.currentZoning} to ${state.proposedZoning}) & Section 42(b) Departures`}
              proposedZoning={state.proposedZoning}
              proposedDescription={`Proposed rezoning of Erf ${state.erfNumber}, ${state.suburb} from ${state.currentZoning} to ${state.proposedZoning} (height ${state.proposedHeightMeters}m, coverage ${state.proposedCoveragePercent}%, common boundary setback ${state.commonBoundarySetbackMeters}m).`}
              onPackComputed={handleSection82PackComputed}
            />
          </Suspense>
        </div>
      )}

      {/* Step 5: SPLUMA Principles */}
      {currentStep === 5 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Scale className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Step 5: SPLUMA Act 16 of 2013 Alignment Principles
          </h2>

          <div className="space-y-4">
            {Object.entries(state.splumaAlignment).map(([key, text]) => (
              <div key={key} className="space-y-1">
                <label className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  {key.replace(/([A-Z])/g, ' $1')}
                </label>
                <textarea
                  rows={2}
                  value={text}
                  onChange={(e) =>
                    setState({
                      ...state,
                      splumaAlignment: { ...state.splumaAlignment, [key]: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-border-control bg-muted text-fg-primary"
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 6: AI Motivation Draft */}
      {currentStep === 6 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-primary-600" aria-hidden="true" />
              Step 6: Non-Authoritative Planning Motivation Draft
            </h2>
            <Button
              type="button"
              onClick={handleGenerateAiMotivation}
              disabled={loading}
              className="min-h-[44px] text-xs font-semibold cursor-pointer"
            >
              {loading ? 'Drafting with AI...' : 'Draft Motivation with AI'}
            </Button>
          </div>

          {state.aiDraftedMotivation ? (
            <div className="space-y-3">
              <div className="p-4 rounded-xl border border-border-default bg-muted font-mono text-xs whitespace-pre-wrap max-h-96 overflow-y-auto text-fg-primary">
                {state.aiDraftedMotivation}
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard.writeText(state.aiDraftedMotivation || '');
                    toast({ title: 'Copied to Clipboard' });
                  }}
                  className="min-h-[44px] text-xs cursor-pointer"
                >
                  Copy Motivation
                </Button>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center text-xs text-surface-500 border border-dashed border-border-default rounded-xl">
              Click &quot;Draft Motivation with AI&quot; to compile your statutory proposal into a structured SPLUMA &amp; MPBL motivation brief.
            </div>
          )}
        </div>
      )}

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-4 border-t border-border-default">
        <Button
          type="button"
          variant="outline"
          disabled={currentStep === 1}
          onClick={() => setCurrentStep((prev) => Math.max(1, prev - 1))}
          className="min-h-[44px] text-xs font-semibold cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 mr-1.5" aria-hidden="true" /> Previous
        </Button>

        {currentStep < 6 ? (
          <Button
            type="button"
            variant="default"
            onClick={() => setCurrentStep((prev) => Math.min(6, prev + 1))}
            className="min-h-[44px] text-xs font-semibold cursor-pointer"
          >
            Next <ArrowRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="default"
            disabled={isPersisting}
            onClick={handleCompleteAndExport}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{isPersisting ? 'Persisting & Generating PDF...' : 'Complete & Export Summary'}</span>
          </Button>
        )}
      </div>

      {/* Statutory Disclaimer */}
      <div className="p-4 rounded-xl border border-border-default bg-muted/60 text-xs text-fg-secondary space-y-1">
        <span className="font-bold text-fg-primary block">
          Statutory Planning Disclaimer
        </span>
        <p>{REZONING_STATUTORY_DISCLAIMER}</p>
      </div>
    </div>
  );
};
