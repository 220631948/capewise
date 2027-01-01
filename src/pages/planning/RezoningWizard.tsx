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

import React, { useState, useEffect, useContext, useId, useRef, useMemo } from 'react';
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
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import {
  calculateStatutoryBulk,
  resolveExactDmsZoningParams,
  type StatutoryBulkEnvelope,
} from '@/services/ZoningEnvelopeMassingService';
import { geminiService, type GroundingCitation } from '@/services/geminiService';
import { GroundingCitationsBar } from '@/components/ai/GroundingCitationsBar';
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
import type { RezoningBreakUiMode } from '@/utils/rezoningBreakUiFixtures';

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
  aiDraftedMotivation?: string;
}

export const REZONING_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: This tool is an automated spatial planning pre-screening engine. It does NOT constitute a formal Land Use Planning Application under Section 42 of the City of Cape Town Municipal Planning By-law (MPBL 2015). Statutory applications must be compiled and submitted by an accredited SACPLAN Professional Planner.';

export const SPLUMA_NOT_PROVIDED = '[Not yet provided — complete Step 4]';

export const PRESET_ZONING_OPTIONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'SR1', label: 'Single Residential 1 (SR1)' },
  { code: 'SR2', label: 'Single Residential 2 (SR2)' },
  { code: 'GR1', label: 'General Residential 1 (GR1)' },
  { code: 'GR2', label: 'General Residential 2 (GR2)' },
  { code: 'GB1', label: 'General Business 1 (GB1)' },
  { code: 'MU2', label: 'Mixed Use 2 (MU2)' },
];

export const SPLUMA_FIELDS: ReadonlyArray<{
  key: keyof WizardState['splumaAlignment'];
  label: string;
}> = [
  { key: 'spatialJustice', label: 'Spatial Justice' },
  { key: 'sustainability', label: 'Spatial Sustainability' },
  { key: 'efficiency', label: 'Efficiency' },
  { key: 'resilience', label: 'Spatial Resilience' },
  { key: 'goodAdministration', label: 'Good Administration' },
];

export function validateRezoningInputs(
  state: Pick<
    WizardState,
    | 'extentM2'
    | 'proposedHeightMeters'
    | 'proposedCoveragePercent'
    | 'commonBoundarySetbackMeters'
  >,
  step?: number,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const checkStep1 = step === undefined || step === 1;
  const checkStep2 = step === undefined || step === 2;

  if (checkStep1) {
    if (!Number.isFinite(state.extentM2) || state.extentM2 < 1 || state.extentM2 > 5_000_000) {
      errors.extentM2 = 'Site area must be between 1 and 5,000,000 m².';
    }
  }

  if (checkStep2) {
    if (
      !Number.isFinite(state.proposedHeightMeters) ||
      state.proposedHeightMeters < 0.1 ||
      state.proposedHeightMeters > 200
    ) {
      errors.proposedHeightMeters = 'Proposed height must be between 0.1 and 200 m.';
    }
    if (
      !Number.isFinite(state.proposedCoveragePercent) ||
      state.proposedCoveragePercent < 1 ||
      state.proposedCoveragePercent > 100
    ) {
      errors.proposedCoveragePercent = 'Proposed coverage must be between 1% and 100%.';
    }
    if (
      !Number.isFinite(state.commonBoundarySetbackMeters) ||
      state.commonBoundarySetbackMeters < 0 ||
      state.commonBoundarySetbackMeters > 100
    ) {
      errors.commonBoundarySetbackMeters = 'Common boundary setback must be between 0 and 100 m.';
    }
  }

  return errors;
}

export function buildDepartureBullets(
  state: Pick<
    WizardState,
    'proposedHeightMeters' | 'proposedCoveragePercent' | 'commonBoundarySetbackMeters'
  >,
  currentBulk: StatutoryBulkEnvelope,
): string[] {
  const bullets: string[] = [];
  const requiredSetback = currentBulk.setbacks?.commonBoundaryMeters ?? 3.0;
  if (state.commonBoundarySetbackMeters < requiredSetback) {
    bullets.push(
      `Relaxation of the common boundary setback from ${requiredSetback}m to ${state.commonBoundarySetbackMeters}m.`,
    );
  }
  if (state.proposedHeightMeters > currentBulk.maxPermissibleHeightMeters) {
    bullets.push(
      `Relaxation of maximum height from ${currentBulk.maxPermissibleHeightMeters}m to ${state.proposedHeightMeters}m.`,
    );
  }
  if (
    currentBulk.maxCoveragePercent !== null &&
    state.proposedCoveragePercent > currentBulk.maxCoveragePercent
  ) {
    bullets.push(
      `Relaxation of coverage from ${currentBulk.maxCoveragePercent}% to ${state.proposedCoveragePercent}%.`,
    );
  }
  return bullets;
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
  const requiredSetback = currentBulk.setbacks?.commonBoundaryMeters ?? 3.0;
  const heightDeparture = state.proposedHeightMeters > currentBulk.maxPermissibleHeightMeters;
  const coverageDeparture =
    currentBulk.maxCoveragePercent !== null &&
    state.proposedCoveragePercent > currentBulk.maxCoveragePercent;
  const setbackDeparture = state.commonBoundarySetbackMeters < requiredSetback;
  const currentCoverageLabel =
    currentBulk.maxCoveragePercent !== null ? `${currentBulk.maxCoveragePercent}%` : 'N/a (no cap)';
  const proposedCoverageLabel =
    proposedBulk.maxCoveragePercent !== null ? `${proposedBulk.maxCoveragePercent}%` : 'N/a (no cap)';

  const lines = [
    'CAPEWISE STATUTORY PLANNING — REZONING & DEPARTURE SUMMARY (ADVISORY)',
    '======================================================================',
    '',
    '1. PARCEL BASELINE',
    `   Erf Number:      ${state.erfNumber}`,
    `   Suburb:          ${state.suburb}`,
    `   Site Extent:     ${state.extentM2} m²`,
    `   Current Zoning:  ${state.currentZoning}`,
    `   Current Rights:  Max Height ${currentBulk.maxPermissibleHeightMeters}m | Max Coverage ${currentCoverageLabel} | Floor Factor ${currentBulk.floorFactor}`,
    '',
    '2. PROPOSED RIGHTS & DEPARTURE SCHEDULE',
    `   Proposed Zoning: ${state.proposedZoning} (Ref Height ${proposedBulk.maxPermissibleHeightMeters}m | Ref Coverage ${proposedCoverageLabel} | Ref FAR ${proposedBulk.floorFactor})`,
    `   Height:          ${state.proposedHeightMeters}m (${heightDeparture ? `Departure Required: +${(state.proposedHeightMeters - currentBulk.maxPermissibleHeightMeters).toFixed(1)}m` : 'Within Permitted Envelope'})`,
    `   Coverage:        ${state.proposedCoveragePercent}% (${coverageDeparture && currentBulk.maxCoveragePercent !== null ? `Departure Required: +${state.proposedCoveragePercent - currentBulk.maxCoveragePercent}%` : currentBulk.maxCoveragePercent === null ? 'No Statutory Coverage Cap (DMS Item 22)' : 'Within Permitted Envelope'})`,
    `   Common Setback:  ${state.commonBoundarySetbackMeters}m (${setbackDeparture ? `Departure Required (< ${requiredSetback}m)` : 'Compliant'})`,
    '',
    '3. SPLUMA ACT 16 OF 2013 SECTION 7 ALIGNMENT',
    `   - Spatial Justice:        ${state.splumaAlignment.spatialJustice.trim() || SPLUMA_NOT_PROVIDED}`,
    `   - Spatial Sustainability: ${state.splumaAlignment.sustainability.trim() || SPLUMA_NOT_PROVIDED}`,
    `   - Efficiency:             ${state.splumaAlignment.efficiency.trim() || SPLUMA_NOT_PROVIDED}`,
    `   - Spatial Resilience:     ${state.splumaAlignment.resilience.trim() || SPLUMA_NOT_PROVIDED}`,
    `   - Good Administration:    ${state.splumaAlignment.goodAdministration.trim() || SPLUMA_NOT_PROVIDED}`,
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
  const [motivationCitations, setMotivationCitations] = useState<GroundingCitation[]>([]);
  const [motivationSource, setMotivationSource] = useState<'gemini' | 'fallback' | null>(null);
  const [savedVersion, setSavedVersion] = useState<number>(1);
  const [savedDrafts, setSavedDrafts] = useState<StatutoryDossierRecord<WizardState>[]>([]);
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [isPersisting, setIsPersisting] = useState<boolean>(false);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [breakMode, setBreakMode] = useState<RezoningBreakUiMode>('demo');
  const lastSavedSnapshotRef = useRef<string | null>(null);
  const demoBaselineRef = useRef<WizardState | null>(null);
  const hasEnteredBreakFixtureRef = useRef<boolean>(false);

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
      goodAdministration: 'Complies with procedural notice requirements under MPBL Section 82.',
    },
  });

  useEffect(() => {
    if (!urlProjectId && workspace?.activeProject?.id) {
      setSelectedProjectId(workspace.activeProject.id);
    }
  }, [urlProjectId, workspace?.activeProject?.id]);

  const {
    isLoading: isLookingUpErf,
    error: parcelError,
    resolveErf,
    clearError,
  } = useResolvedStatutoryParcel({
    defaultErf: '2415',
    autoResolveDefault: false,
    onResolved: (resolved) => {
      const normalizedZoning = resolved.zoningCode
        ? (() => {
            const matchedCode = resolveExactDmsZoningParams(resolved.zoningCode)?.code;
            const isPreset = PRESET_ZONING_OPTIONS.some((z) => z.code === matchedCode);
            return isPreset && matchedCode ? matchedCode : resolved.zoningCode;
          })()
        : undefined;
      setState((prev) => ({
        ...prev,
        erfNumber: resolved.erfNumber,
        parcelId: resolved.parcelId,
        suburb: resolved.suburb || prev.suburb,
        extentM2: resolved.extentM2 ?? prev.extentM2,
        currentZoning: normalizedZoning || prev.currentZoning,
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

  useEffect(() => {
    if (!import.meta.env?.DEV) return;
    let active = true;
    void import('@/utils/rezoningBreakUiFixtures')
      .then((mod) => {
        if (!active) return;
        const initial = mod.readRezoningBreakUiMode();
        if (initial !== 'demo') {
          setBreakMode(initial);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!import.meta.env?.DEV) return;
    if (breakMode === 'demo') {
      if (hasEnteredBreakFixtureRef.current && demoBaselineRef.current) {
        hasEnteredBreakFixtureRef.current = false;
        setState(demoBaselineRef.current);
      }
      return;
    }
    if (!hasEnteredBreakFixtureRef.current) {
      demoBaselineRef.current = state;
      hasEnteredBreakFixtureRef.current = true;
    }
    let active = true;
    void import('@/utils/rezoningBreakUiFixtures')
      .then((mod) => {
        if (!active) return;
        const preset = mod.getRezoningBreakUiPreset(breakMode);
        if (preset) {
          setState(preset);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [breakMode]);

  const currentBulk = calculateStatutoryBulk({
    parcelAreaM2: Math.max(Number.isFinite(state.extentM2) ? state.extentM2 : 10, 10),
    zoningCode: state.currentZoning,
  });

  const requiredSetbackM = currentBulk.setbacks?.commonBoundaryMeters ?? 3.0;
  // Departures calculation
  const heightDeparture = state.proposedHeightMeters > currentBulk.maxPermissibleHeightMeters;
  const coverageDeparture =
    currentBulk.maxCoveragePercent !== null &&
    state.proposedCoveragePercent > currentBulk.maxCoveragePercent;
  const setbackDeparture = state.commonBoundarySetbackMeters < requiredSetbackM;

  const fieldErrors = useMemo(() => validateRezoningInputs(state), [state]);
  const stepErrors = useMemo(() => validateRezoningInputs(state, currentStep), [state, currentStep]);
  const hasEmptySplumaFields = useMemo(
    () => SPLUMA_FIELDS.some((f) => !state.splumaAlignment[f.key]?.trim()),
    [state.splumaAlignment],
  );
  const currentSnapshot = useMemo(
    () => JSON.stringify({ savedDossierId, selectedProjectId, state }),
    [savedDossierId, selectedProjectId, state],
  );

  const handleStepChange = (nextStep: number) => {
    if (nextStep > currentStep) {
      const currentCheck = validateRezoningInputs(state, currentStep);
      if (Object.keys(currentCheck).length > 0) {
        toast({
          title: 'Fix invalid inputs first',
          description: Object.values(currentCheck)[0],
          variant: 'destructive',
        });
        return;
      }
    }
    clearError();
    setCurrentStep(nextStep);
  };

  const handleErfLookup = async () => {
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
    lastSavedSnapshotRef.current = JSON.stringify({ savedDossierId: saved.id, selectedProjectId, state });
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
    if (Object.keys(fieldErrors).length > 0) {
      toast({
        title: 'Cannot export invalid parameters',
        description: Object.values(fieldErrors)[0],
        variant: 'destructive',
      });
      return;
    }
    setIsPersisting(true);
    setPersistenceError(null);
    try {
      // 1. Persist to server FIRST unless snapshot is unchanged from last persisted save
      const existingDraft = savedDossierId
        ? savedDrafts.find((d) => d.id === savedDossierId)
        : undefined;
      const saved =
        existingDraft && lastSavedSnapshotRef.current === currentSnapshot
          ? existingDraft
          : await persistWizardState();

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
                value: `${state.proposedCoveragePercent}% (As-of-right: ${currentBulk.maxCoveragePercent !== null ? `${currentBulk.maxCoveragePercent}%` : 'N/a'}${coverageDeparture ? ' — DEPARTURE REQUIRED' : ''})`,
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
    const departureBullets = buildDepartureBullets(state, currentBulk);
    const departuresBlock =
      departureBullets.length > 0
        ? `- Regulation departures in terms of Section 42(b) for:\n${departureBullets.map((b) => `  * ${b}`).join('\n')}`
        : '- No regulation departures required — all proposed parameters fall within the current DMS 2015 envelope.';
    const deterministicTemplate = `STATUTORY PLANNING MOTIVATION (ADVISORY DRAFT)
PROPOSED APPLICATION IN TERMS OF SECTION 42(A)${departureBullets.length > 0 ? ' & 42(B)' : ''} OF THE CITY OF CAPE TOWN MUNICIPAL PLANNING BY-LAW (2015)
PROPERTY: ERF ${state.erfNumber}, ${state.suburb.toUpperCase()}

1. EXECUTIVE SUMMARY & PROPOSAL
Application is made on behalf of the registered owner of Erf ${state.erfNumber}, ${state.suburb} for:
- Rezoning from ${state.currentZoning} to ${state.proposedZoning} in terms of Section 42(a) of the MPBL.
${departuresBlock}

2. SPATIAL PLANNING AND LAND USE MANAGEMENT ACT (SPLUMA ACT 16 OF 2013) ALIGNMENT
The proposal is evaluated against the statutory development principles set out in Section 7 of SPLUMA:
- Spatial Justice: ${state.splumaAlignment.spatialJustice.trim() || SPLUMA_NOT_PROVIDED}
- Spatial Sustainability: ${state.splumaAlignment.sustainability.trim() || SPLUMA_NOT_PROVIDED}
- Efficiency: ${state.splumaAlignment.efficiency.trim() || SPLUMA_NOT_PROVIDED}
- Spatial Resilience: ${state.splumaAlignment.resilience.trim() || SPLUMA_NOT_PROVIDED}
- Good Administration: ${state.splumaAlignment.goodAdministration.trim() || SPLUMA_NOT_PROVIDED}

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

      let capturedCitations: GroundingCitation[] = [];
      const aiResult = await geminiService.generateText(prompt, undefined, undefined, {
        ragContext: {
          enabled: true,
          erfNumber: state.erfNumber,
          suburb: state.suburb,
          currentZoning: state.currentZoning,
          proposedZoning: state.proposedZoning,
          zoningCodes: [state.currentZoning, state.proposedZoning],
          sectionRef: 'Section 99',
          query: `MPBL Section 42 Section 99 rezoning ${state.currentZoning} to ${state.proposedZoning} departure height ${state.proposedHeightMeters}m coverage ${state.proposedCoveragePercent}% setback ${state.commonBoundarySetbackMeters}m SPLUMA`,
          includeBylaws: true,
          includeWorkspaceNotes: true,
          limit: 6,
        },
        onGroundingCitations: (citations) => {
          capturedCitations = citations;
        },
      });
      if (aiResult && aiResult.trim().length > 50) {
        setState((prev) => ({ ...prev, aiDraftedMotivation: aiResult }));
        setMotivationCitations(capturedCitations);
        setMotivationSource('gemini');
        toast({
          title: 'Planning Motivation Drafted (Gemini AI)',
          description: 'Server-mediated draft generated with DMS 2015 and SPLUMA citations.',
        });
      } else {
        setState((prev) => ({ ...prev, aiDraftedMotivation: deterministicTemplate }));
        setMotivationCitations([]);
        setMotivationSource('fallback');
        toast({
          title: 'Planning Motivation Drafted (Deterministic Fallback)',
          description: 'Generated using rule-based statutory template (AI unavailable or unauthenticated).',
        });
      }
    } catch {
      setState((prev) => ({ ...prev, aiDraftedMotivation: deterministicTemplate }));
      setMotivationCitations([]);
      setMotivationSource('fallback');
      toast({
        title: 'Planning Motivation Drafted (Fallback)',
        description: 'Generated using rule-based statutory template.',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-5xl w-full min-w-0 mx-auto space-y-6 overflow-x-hidden">
      {/* Title & Project Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border-default pb-5 min-w-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1 min-w-0">
            <Compass className="w-6 h-6 text-primary-600 shrink-0" aria-hidden="true" />
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-fg-primary font-display break-words">
              Rezoning &amp; Statutory Departure Wizard
            </h1>
          </div>
          <p className="text-sm text-fg-secondary">
            Guided 5-step departure evaluation under the City of Cape Town MPBL 2015 and SPLUMA Act 16 of 2013.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto min-w-0">
          <div className="flex items-center gap-1.5 w-full sm:w-auto min-w-0">
            <FolderOpen className="w-4 h-4 text-surface-500 shrink-0" aria-hidden="true" />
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
              className="w-full sm:w-auto sm:max-w-[240px] min-w-0 truncate rounded-lg border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary min-h-[44px]"
            >
              {projects.length === 0 && (
                <option value={selectedProjectId}>Default Workspace</option>
              )}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title || 'Untitled Workspace'}
                </option>
              ))}
            </select>
          </div>

          {savedDrafts.length > 0 && (
            <div className="w-full sm:w-auto min-w-0">
              <label htmlFor={savedDraftSelectId} className="sr-only">
                Resume Saved Rezoning Draft
              </label>
              <select
                id={savedDraftSelectId}
                value={savedDossierId || ''}
                onChange={(e) => handleResumeDraft(e.target.value)}
                className="w-full sm:w-auto sm:max-w-[260px] min-w-0 truncate rounded-lg border border-border-control bg-elevated px-2.5 py-2 text-xs text-fg-primary min-h-[44px]"
              >
                <option value="">{`Resume Saved Draft (${savedDrafts.length})`}</option>
                {savedDrafts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {`${d.title} (v${d.version})`}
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
            className="min-h-[44px] shrink-0 text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Save className="w-4 h-4 shrink-0" aria-hidden="true" />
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
          className="p-4 rounded-xl border border-state-error/30 bg-state-error/10 text-xs text-state-error flex items-start justify-between gap-2"
        >
          <div className="min-w-0 space-y-1">
            <span className="font-bold block">Error</span>
            {parcelError && <p className="break-words">{parcelError}</p>}
            {persistenceError && <p className="break-words">{persistenceError}</p>}
          </div>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => {
              clearError();
              setPersistenceError(null);
            }}
            className="shrink-0 min-h-[44px] min-w-[44px] -my-2 -mr-2 inline-flex items-center justify-center rounded-lg hover:bg-state-error/15 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Stepper Progress */}
      <div className="flex items-center justify-between gap-2 overflow-x-auto pb-2 min-w-0 max-w-full">
        {[
          { num: 1, label: 'Cadastre & Baseline' },
          { num: 2, label: 'Proposed Rights' },
          { num: 3, label: 'Departure Analysis' },
          { num: 4, label: 'SPLUMA Principles' },
          { num: 5, label: 'AI Motivation Draft' },
        ].map((s) => (
          <button
            key={s.num}
            type="button"
            onClick={() => handleStepChange(s.num)}
            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[44px] shrink-0 transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer ${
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
                  onChange={(e) => {
                    clearError();
                    setState({ ...state, erfNumber: e.target.value });
                  }}
                  className="flex-1 min-w-0 px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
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
                min={1}
                max={5000000}
                aria-invalid={Boolean(fieldErrors.extentM2)}
                aria-describedby={fieldErrors.extentM2 ? 'extent-error' : undefined}
                value={Number.isFinite(state.extentM2) ? state.extentM2 : ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  setState({ ...state, extentM2: raw === '' ? Number.NaN : Number(raw) });
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary tabular-nums"
              />
              {fieldErrors.extentM2 && (
                <p id="extent-error" role="alert" className="text-[11px] text-state-error">
                  {fieldErrors.extentM2}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="zoning-select" className="text-xs font-semibold text-fg-secondary">
                Current Zoning (DMS 2015)
              </label>
              <select
                id="zoning-select"
                value={state.currentZoning}
                onChange={(e) => setState({ ...state, currentZoning: e.target.value })}
                className="w-full min-w-0 px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary"
              >
                {PRESET_ZONING_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
                {!PRESET_ZONING_OPTIONS.some((opt) => opt.code === state.currentZoning) && (
                  <option value={state.currentZoning}>{state.currentZoning}</option>
                )}
              </select>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-muted/60 border border-border-default text-xs space-y-1">
            <span className="font-bold text-fg-primary">Current Statutory Rights:</span>
            <p>
              Max Height: {currentBulk.maxPermissibleHeightMeters}m | Max Coverage: {currentBulk.maxCoveragePercent !== null ? `${currentBulk.maxCoveragePercent}%` : 'N/a'} | Floor Factor: {currentBulk.floorFactor}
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
                min={0.1}
                max={200}
                aria-invalid={Boolean(fieldErrors.proposedHeightMeters)}
                aria-describedby={fieldErrors.proposedHeightMeters ? 'height-error' : undefined}
                value={Number.isFinite(state.proposedHeightMeters) ? state.proposedHeightMeters : ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  setState({ ...state, proposedHeightMeters: raw === '' ? Number.NaN : Number(raw) });
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary tabular-nums"
              />
              {fieldErrors.proposedHeightMeters && (
                <p id="height-error" role="alert" className="text-[11px] text-state-error">
                  {fieldErrors.proposedHeightMeters}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-coverage-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Ground Coverage (%)
              </label>
              <input
                id="proposed-coverage-input"
                type="number"
                min={1}
                max={100}
                aria-invalid={Boolean(fieldErrors.proposedCoveragePercent)}
                aria-describedby={fieldErrors.proposedCoveragePercent ? 'coverage-error' : undefined}
                value={Number.isFinite(state.proposedCoveragePercent) ? state.proposedCoveragePercent : ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  setState({ ...state, proposedCoveragePercent: raw === '' ? Number.NaN : Number(raw) });
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary tabular-nums"
              />
              {fieldErrors.proposedCoveragePercent && (
                <p id="coverage-error" role="alert" className="text-[11px] text-state-error">
                  {fieldErrors.proposedCoveragePercent}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="proposed-setback-input" className="text-xs font-semibold text-fg-secondary">
                Proposed Common Boundary Setback (m)
              </label>
              <input
                id="proposed-setback-input"
                type="number"
                step="0.1"
                min={0}
                max={100}
                aria-invalid={Boolean(fieldErrors.commonBoundarySetbackMeters)}
                aria-describedby={fieldErrors.commonBoundarySetbackMeters ? 'setback-error' : undefined}
                value={Number.isFinite(state.commonBoundarySetbackMeters) ? state.commonBoundarySetbackMeters : ''}
                onChange={(e) => {
                  const raw = e.target.value;
                  setState({ ...state, commonBoundarySetbackMeters: raw === '' ? Number.NaN : Number(raw) });
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-border-control bg-muted text-fg-primary tabular-nums"
              />
              {fieldErrors.commonBoundarySetbackMeters && (
                <p id="setback-error" role="alert" className="text-[11px] text-state-error">
                  {fieldErrors.commonBoundarySetbackMeters}
                </p>
              )}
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
            <div className="p-4 rounded-xl border border-border-default bg-muted/50 flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <span className="text-xs font-bold text-fg-primary block">Height Departure</span>
                <span className="text-xs text-surface-500 tabular-nums">
                  Current allowable: {currentBulk.maxPermissibleHeightMeters}m | Proposed: {state.proposedHeightMeters}m
                </span>
              </div>
              {heightDeparture ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning shrink-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" /> Departure Required (+{(state.proposedHeightMeters - currentBulk.maxPermissibleHeightMeters).toFixed(1)}m)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success shrink-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" /> Within Permitted Envelope
                </span>
              )}
            </div>

            <div className="p-4 rounded-xl border border-border-default bg-muted/50 flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <span className="text-xs font-bold text-fg-primary block">Coverage Departure</span>
                <span className="text-xs text-surface-500 tabular-nums">
                  Current allowable: {currentBulk.maxCoveragePercent !== null ? `${currentBulk.maxCoveragePercent}%` : 'N/a (no cap)'} | Proposed: {state.proposedCoveragePercent}%
                </span>
              </div>
              {coverageDeparture && currentBulk.maxCoveragePercent !== null ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning shrink-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" /> Departure Required (+{(state.proposedCoveragePercent - currentBulk.maxCoveragePercent)}%)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success shrink-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" /> Within Permitted Envelope
                </span>
              )}
            </div>

            <div className="p-4 rounded-xl border border-border-default bg-muted/50 flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <span className="text-xs font-bold text-fg-primary block">Common Boundary Setback</span>
                <span className="text-xs text-surface-500 tabular-nums">
                  Current statutory requirement: {requiredSetbackM}m | Proposed: {state.commonBoundarySetbackMeters}m
                </span>
              </div>
              {setbackDeparture ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-warning shrink-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" /> Departure Required (Relaxation to {state.commonBoundarySetbackMeters}m)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-state-success shrink-0">
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" /> Compliant
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Step 4: SPLUMA Principles */}
      {currentStep === 4 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Scale className="w-5 h-5 text-primary-600" aria-hidden="true" />
            Step 4: SPLUMA Act 16 of 2013 Alignment Principles
          </h2>

          {hasEmptySplumaFields && (
            <div className="p-3 rounded-lg border border-state-warning/30 bg-state-warning/10 text-xs text-state-warning flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>One or more SPLUMA principles are blank and will appear as &ldquo;{SPLUMA_NOT_PROVIDED}&rdquo; in drafts.</span>
            </div>
          )}

          <div className="space-y-4">
            {SPLUMA_FIELDS.map(({ key, label }) => {
              const fieldId = `spluma-${key}`;
              return (
                <div key={key} className="space-y-1">
                  <label htmlFor={fieldId} className="text-xs font-semibold text-fg-secondary">
                    {label}
                  </label>
                  <textarea
                    id={fieldId}
                    rows={2}
                    value={state.splumaAlignment[key]}
                    onChange={(e) =>
                      setState({
                        ...state,
                        splumaAlignment: { ...state.splumaAlignment, [key]: e.target.value },
                      })
                    }
                    placeholder={`Explain how the proposal aligns with ${label}.`}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-border-control bg-muted text-fg-primary"
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Step 5: AI Motivation Draft */}
      {currentStep === 5 && (
        <div className="p-6 rounded-2xl border border-border-default bg-elevated space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-fg-primary flex items-center gap-2 min-w-0">
              <Sparkles className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>Step 5: Non-Authoritative Planning Motivation Draft</span>
            </h2>
            <Button
              type="button"
              onClick={handleGenerateAiMotivation}
              disabled={loading}
              className="min-h-[44px] shrink-0 text-xs font-semibold cursor-pointer"
            >
              {loading ? 'Drafting with AI...' : 'Draft Motivation with AI'}
            </Button>
          </div>

          {hasEmptySplumaFields && (
            <div className="p-3 rounded-lg border border-state-warning/30 bg-state-warning/10 text-xs text-state-warning flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Some SPLUMA principles from Step 4 are empty and will be flagged as not provided.</span>
            </div>
          )}

          {state.aiDraftedMotivation ? (
            <div className="space-y-3">
              <div className="p-4 rounded-xl border border-border-default bg-muted font-mono text-xs whitespace-pre-wrap break-words text-fg-primary">
                {state.aiDraftedMotivation}
              </div>
              <GroundingCitationsBar
                citations={motivationCitations}
                isFallback={motivationSource === 'fallback'}
                fallbackLabel="Deterministic MPBL & SPLUMA Fallback Mode — Generated from rule-based template"
              />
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
      <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-border-default">
        <Button
          type="button"
          variant="outline"
          disabled={currentStep === 1}
          onClick={() => handleStepChange(Math.max(1, currentStep - 1))}
          className="min-h-[44px] text-xs font-semibold cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 mr-1.5" aria-hidden="true" /> Previous
        </Button>

        {currentStep < 5 ? (
          <Button
            type="button"
            variant="default"
            disabled={Object.keys(stepErrors).length > 0}
            onClick={() => handleStepChange(Math.min(5, currentStep + 1))}
            className="min-h-[44px] text-xs font-semibold cursor-pointer"
          >
            Next <ArrowRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            variant="default"
            disabled={isPersisting || Object.keys(fieldErrors).length > 0}
            onClick={handleCompleteAndExport}
            className="min-h-[44px] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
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

      {import.meta.env?.DEV && (
        <div
          role="group"
          aria-label="Dev-only break-ui fixture toggle"
          className="fixed bottom-3 left-1/2 -translate-x-1/2 z-[var(--z-toast,50)] inline-flex items-center gap-1 rounded-full border border-border-default bg-elevated p-1 shadow-lg text-xs"
        >
          {(['demo', 'worst', 'empty'] as ReadonlyArray<RezoningBreakUiMode>).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={breakMode === mode}
              onClick={() => setBreakMode(mode)}
              className={`min-h-[32px] px-3 rounded-full font-medium capitalize cursor-pointer transition-[background-color,color] duration-150 ${
                breakMode === mode
                  ? 'bg-primary-fill text-fg-on-primary'
                  : 'text-fg-secondary hover:text-fg-primary'
              }`}
            >
              {mode === 'worst' ? 'Worst case' : mode === 'empty' ? 'Empty' : 'Demo'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
