/**
 * ============================================================
 * FILE: src/pages/app/HeritagePage.tsx
 * PURPOSE:
 *   Full Cape Town Heritage Adaptive Reuse & Heritage Western Cape (HWC)
 *   compliance workbench. Resolves live and fixture parcels via
 *   `useResolvedStatutoryParcel`, evaluates live CoCT ODP_SPLIT_3 HPOZ
 *   precincts (DATA-022) and individual-erf Heritage Inventory Gradings
 *   (DATA-031), evaluates all NHRA Section 34 and Section 38(1)(a)-(d)
 *   triggers, manages HWC NID / Section 34 submission checklists and
 *   conservation-body consultations, integrates `UdzTaxService` SARS
 *   Section 13quat refurbishment schedules, and exports branded PDFs.
 *
 * RESPONSIBILITIES:
 *   - Render all five live ODP_SPLIT_3 HPOZ fields (managementLevel,
 *     statementOfSignificance, specialProvisions, planNumber, fileNumber)
 *     in the UI and PDF exports.
 *   - Display individual-erf CoCT Heritage Inventory Grading (Grade I-IIIC)
 *     outside HPOZ boundaries with honest unavailable/unverified fallback.
 *   - Evaluate all NHRA Section 38(1)(a)-(d) triggers dynamically and update
 *     required approvals in real time.
 *   - Persist and reload versioned HWC submission packages and conservation-body
 *     consultation logs under `/api/projects/:projectId/heritage-submissions`.
 *   - Integrate `UdzTaxService.checkEligibility` and `calculateAmortization`
 *     (5-year 20%/yr refurbishment schedule) with direct navigation to
 *     `UdzTaxSimulatorStudio` and `cct-udz-boundary` map layer activation.
 *   - Never label any parcel as heritage-clear.
 *
 * ARCHITECTURE ROLE:
 *   Specialized heritage adaptive reuse & HWC workbench mounted at /app/heritage.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useContext, useId, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  Landmark,
  ShieldAlert,
  AlertTriangle,
  Search,
  FileText,
  Info,
  Save,
  Download,
  FolderOpen,
  Scale,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useResolvedStatutoryParcel } from '@/hooks/useResolvedStatutoryParcel';
import { useProjects } from '@/hooks/useProjects';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import type { HeritageStatusResult } from '@/services/planning/HeritageService';
import type { ResolvedStatutoryParcel } from '@/source_connectors/cctOpenDataClient';
import {
  evaluateNhraSection38,
  deriveRequiredHeritageApprovals,
  type NhraSection38Evaluation,
  type NhraSection38Input,
} from '@/services/planning/nhraSection38Evaluator';
import {
  fetchLiveHeritageScreening,
  getStatutoryDossier,
  saveStatutoryDossier,
} from '@/services/statutoryDossierClient';
import {
  listHeritageSubmissions,
  saveHeritageSubmission,
} from '@/services/heritageSubmissionClient';
import {
  createDefaultHwcChecklist,
  type ConservationBodyConsultation,
  type ConservationConsultationStatus,
  type HwcChecklistItem,
  type HwcSubmissionRecord,
  type HwcSubmissionStatus,
  type HwcSubmissionType,
} from '@/types/heritageSubmission';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import type { UdzAmortizationResult, UdzEligibilityResult } from '@/types/tax';
import { HwcSubmissionPanel } from '@/components/heritage/HwcSubmissionPanel';
import { HeritageUdzPanel } from '@/components/heritage/HeritageUdzPanel';
import { downloadPdfBytes } from '@/utils/blobDownload';

export interface HeritageScreeningResult {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  extentM2: number | null;
  coordinates: [number, number];
  parcelProvenance: 'live-cadastre' | 'DEMO_FIXTURE_CADASTRE';
  assessment: HeritageStatusResult;
  section38Trigger: boolean;
  section38Evaluation: NhraSection38Evaluation;
  requiredApprovals: string[];
}

export const HERITAGE_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: Heritage screenings are non-authoritative indicators compiled from published City of Cape Town HPOZ and Heritage Inventory GIS layers. Outside a mapped HPOZ or unlisted in the inventory does NOT mean a parcel is heritage-clear — alteration, demolition, or development affecting any structure older than 60 years requires formal permit application to Heritage Western Cape (HWC) under Section 34 of the NHRA (Act 25 of 1999). Work within an HPOZ requires City of Cape Town Environmental & Heritage Management (E&HM) approval.';

export function deriveRequiredApprovals(
  assessment: HeritageStatusResult,
  section38: boolean | NhraSection38Evaluation
): string[] {
  if (typeof section38 === 'boolean') {
    const syntheticEval = evaluateNhraSection38({ siteExtentM2: section38 ? 5001 : 0 });
    return deriveRequiredHeritageApprovals(assessment, syntheticEval);
  }
  return deriveRequiredHeritageApprovals(assessment, section38);
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export const HeritagePage: React.FC = () => {
  useRouteMeta({ title: 'Heritage Adaptive Reuse & HWC Workbench — CapeWise GIS' });
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const workspace = useContext(WorkspaceContext);
  const { projects } = useProjects();

  const erfInputId = useId();
  const yearBuiltInputId = useId();
  const projectSelectId = useId();
  const linearInputId = useId();
  const bridgeInputId = useId();
  const ervenCountInputId = useId();
  const rezoningExtentInputId = useId();

  const urlProjectId = searchParams.get('projectId')?.trim() || '';
  const urlDossierId = searchParams.get('dossierId')?.trim() || '';

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    urlProjectId || workspace?.activeProject?.id || 'proj-default-workspace'
  );
  const [savedDossierId, setSavedDossierId] = useState<string | null>(urlDossierId || null);
  const [savedVersion, setSavedVersion] = useState<number>(1);
  const [yearBuiltInput, setYearBuiltInput] = useState<string>('');

  // NHRA Section 38(1)(a)-(d) project scope inputs
  const [linearMetersInput, setLinearMetersInput] = useState<string>('');
  const [bridgeMetersInput, setBridgeMetersInput] = useState<string>('');
  const [ervenCountInput, setErvenCountInput] = useState<string>('');
  const [isRezoningScope, setIsRezoningScope] = useState<boolean>(false);
  const [rezoningExtentInput, setRezoningExtentInput] = useState<string>('');
  const [scheduledCategoryD, setScheduledCategoryD] = useState<boolean>(false);

  // Screening & statutory dossier state
  const [screeningLoading, setScreeningLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [exportingBrief, setExportingBrief] = useState<boolean>(false);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [result, setResult] = useState<HeritageScreeningResult | null>(null);

  // HWC submission workflow state
  const [hwcSubmissionId, setHwcSubmissionId] = useState<string | null>(null);
  const [hwcSubmissionVersion, setHwcSubmissionVersion] = useState<number>(1);
  const [hwcSubmissionType, setHwcSubmissionType] = useState<HwcSubmissionType>('section_34');
  const [hwcSubmissionStatus, setHwcSubmissionStatus] = useState<HwcSubmissionStatus>('draft');
  const [hwcChecklist, setHwcChecklist] = useState<HwcChecklistItem[]>(() =>
    createDefaultHwcChecklist('section_34')
  );
  const [hwcConsultations, setHwcConsultations] = useState<ConservationBodyConsultation[]>([]);
  const [savedHwcSubmissions, setSavedHwcSubmissions] = useState<HwcSubmissionRecord[]>([]);
  const [savingHwc, setSavingHwc] = useState<boolean>(false);
  const [loadingHwcList, setLoadingHwcList] = useState<boolean>(false);
  const [hwcError, setHwcError] = useState<string | null>(null);

  // UDZ refurbishment CapEx input
  const [udzCapexZar, setUdzCapexZar] = useState<number>(5_000_000);

  useEffect(() => {
    if (!urlProjectId && workspace?.activeProject?.id) {
      setSelectedProjectId(workspace.activeProject.id);
    }
  }, [urlProjectId, workspace?.activeProject?.id]);

  // Live NHRA Section 38(1)(a)-(d) evaluation recomputed synchronously on scope or parcel change
  const liveSection38Evaluation = useMemo<NhraSection38Evaluation>(() => {
    const scopeInput: NhraSection38Input = {
      siteExtentM2: result?.extentM2 ?? null,
      linearDevelopmentMeters: parseOptionalNumber(linearMetersInput),
      bridgeLengthMeters: parseOptionalNumber(bridgeMetersInput),
      ervenCount: parseOptionalNumber(ervenCountInput),
      isRezoning: isRezoningScope,
      rezoningExtentM2: parseOptionalNumber(rezoningExtentInput),
      involvesScheduledHeritageActivity: scheduledCategoryD,
    };
    return evaluateNhraSection38(scopeInput);
  }, [
    result?.extentM2,
    linearMetersInput,
    bridgeMetersInput,
    ervenCountInput,
    isRezoningScope,
    rezoningExtentInput,
    scheduledCategoryD,
  ]);

  const liveRequiredApprovals = useMemo<string[]>(() => {
    if (!result) return [];
    return deriveRequiredApprovals(result.assessment, liveSection38Evaluation);
  }, [result, liveSection38Evaluation]);

  // Live UDZ eligibility & 5-year 20%/yr refurbishment schedule
  const udzEligibility = useMemo<UdzEligibilityResult | null>(() => {
    if (!result?.coordinates) return null;
    try {
      return UdzTaxService.checkEligibility(result.coordinates);
    } catch {
      return null;
    }
  }, [result?.coordinates]);

  const udzAmortization = useMemo<UdzAmortizationResult | null>(() => {
    if (!udzEligibility) return null;
    return UdzTaxService.calculateAmortization({
      capexZar: udzCapexZar,
      projectType: 'refurbishment',
      marginalTaxRatePercent: 27,
      discountRatePercent: 10,
      acquisitionMode: 'direct_cost',
    });
  }, [udzEligibility, udzCapexZar]);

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

        const initialSection38 = evaluateNhraSection38({
          siteExtentM2: resolvedParcel.extentM2,
        });

        setResult({
          parcelId: resolvedParcel.parcelId,
          erfNumber: resolvedParcel.erfNumber,
          suburb: resolvedParcel.suburb,
          extentM2: resolvedParcel.extentM2,
          coordinates: resolvedParcel.coordinates,
          parcelProvenance: resolvedParcel.provenance,
          assessment,
          section38Trigger: initialSection38.nidRequired,
          section38Evaluation: initialSection38,
          requiredApprovals: deriveRequiredApprovals(assessment, initialSection38),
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
              description: `Evaluated Erf ${resolved.erfNumber} (${resolved.suburb}) via live HPOZ & Heritage Inventory engines.`,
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

  // Hydrate saved heritage dossier if navigated with ?projectId=...&dossierId=...
  useEffect(() => {
    if (!urlProjectId || !urlDossierId) return;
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
          const hydratedSection38 =
            record.payload.section38Evaluation ??
            evaluateNhraSection38({ siteExtentM2: record.payload.extentM2 ?? null });
          setResult({
            ...record.payload,
            section38Evaluation: hydratedSection38,
          });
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
  }, [urlProjectId, urlDossierId, setErfInput]);

  const handleScreenErf = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!erfInput.trim()) return;
    await resolveErf(erfInput.trim());
  };

  const handleSaveToProject = async () => {
    if (!result) return;
    setSaving(true);
    setPersistenceError(null);
    try {
      const payloadToSave: HeritageScreeningResult = {
        ...result,
        section38Trigger: liveSection38Evaluation.nidRequired,
        section38Evaluation: liveSection38Evaluation,
        requiredApprovals: liveRequiredApprovals,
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

  const buildHeritagePdfSections = (includeHwcWorkflow: boolean) => {
    if (!result) return [];
    const erfGrading = result.assessment.erfGrading;
    const sections = [
      {
        heading: 'HPOZ Spatial Verdict & Precinct Metadata (ODP_SPLIT_3)',
        rows: [
          { label: 'Canonical Verdict', value: result.assessment.verdict },
          {
            label: 'HPOZ Precinct',
            value: result.assessment.zoneName || 'Outside mapped HPOZ extent (not heritage-clear)',
          },
          {
            label: 'Precinct Grading',
            value: result.assessment.grade || 'Not graded in mapped HPOZ layer',
          },
          {
            label: 'Protection Tier',
            value: result.assessment.protectionTier || 'General NHRA Section 34',
          },
          {
            label: 'Management Level',
            value: result.assessment.managementLevel || 'Not specified in current source',
          },
          {
            label: 'Plan Number',
            value: result.assessment.planNumber || 'Not specified in current source',
          },
          {
            label: 'File Number',
            value: result.assessment.fileNumber || 'Not specified in current source',
          },
          {
            label: 'Statement of Significance',
            value: result.assessment.statementOfSignificance || 'Not specified in current source',
          },
          {
            label: 'Special Provisions',
            value: result.assessment.specialProvisions || 'Not specified in current source',
          },
          {
            label: 'Distance to HPOZ',
            value:
              result.assessment.distanceMeters >= 0
                ? `${result.assessment.distanceMeters} m`
                : 'Unavailable',
          },
          { label: 'Gazette Reference', value: result.assessment.proclamationGazette || 'N/A' },
        ],
      },
      {
        heading: 'Individual-Erf CoCT Heritage Inventory Grading (DATA-031)',
        rows: [
          {
            label: 'Inventory Status',
            value: erfGrading?.status ?? 'UNAVAILABLE',
          },
          {
            label: 'Individual Erf Grade',
            value:
              erfGrading?.status === 'MATCHED' && erfGrading.grade
                ? erfGrading.grade
                : erfGrading?.status === 'NOT_LISTED'
                  ? 'Not listed in CoCT Heritage Inventory (not heritage-clear)'
                  : 'Unverified — live CoCT Heritage Inventory service unavailable',
          },
          {
            label: 'Inventory Advisory',
            value:
              erfGrading?.advisoryNotice ??
              'Individual-erf grading not verified. Confirm with CoCT E&HM.',
          },
        ],
      },
      {
        heading: 'NHRA Statutory Triggers (Section 34 & Section 38(1)(a)-(d))',
        rows: [
          {
            label: 'Section 34 (60-Year Rule)',
            value: result.assessment.section34.advisoryNotice,
          },
          {
            label: 'Section 38 NID Verdict',
            value: liveSection38Evaluation.summary,
          },
          ...liveSection38Evaluation.allCriteria.map((c) => ({
            label: `Section ${c.clause}`,
            value: `${c.triggered ? 'TRIGGERED' : 'Not triggered'} — ${c.label} (${c.observedValue}; threshold ${c.threshold})`,
          })),
          {
            label: 'Required Approvals',
            value: liveRequiredApprovals.join('; '),
          },
        ],
      },
    ];

    if (udzEligibility && udzAmortization) {
      sections.push({
        heading: 'Adaptive Reuse UDZ Tax Incentive (SARS Section 13quat)',
        rows: [
          {
            label: 'UDZ Spatial Eligibility',
            value: udzEligibility.isEligible
              ? `Eligible — ${udzEligibility.zoneName}`
              : `Outside indicative UDZ (${udzEligibility.distanceMeters.toLocaleString()} m from ${udzEligibility.nearestZoneName})`,
          },
          {
            label: 'Refurbishment Schedule',
            value: `5-Year 20%/yr on R ${udzCapexZar.toLocaleString('en-ZA')} CapEx — Total Tax Savings R ${udzAmortization.totalTaxSavingsZar.toLocaleString('en-ZA')} (NPV R ${udzAmortization.npvTaxSavingsZar.toLocaleString('en-ZA')})`,
          },
        ],
      });
    }

    if (includeHwcWorkflow) {
      const completedCount = hwcChecklist.filter((i) => i.completed).length;
      sections.push({
        heading: `HWC Submission Package (${hwcSubmissionType === 'nid' ? 'NID — Section 38' : 'Section 34 Permit'})`,
        rows: [
          { label: 'Workflow Status', value: `${hwcSubmissionStatus} (v${hwcSubmissionVersion})` },
          {
            label: 'Checklist Completion',
            value: `${completedCount} of ${hwcChecklist.length} items completed`,
          },
          ...hwcChecklist.map((item) => ({
            label: `[${item.completed ? 'DONE' : 'OPEN'}] ${item.statutoryRef}`,
            value: `${item.label}${item.notes ? ` — ${item.notes}` : ''}`,
          })),
        ],
      });

      sections.push({
        heading: 'Registered Conservation-Body Consultation Log',
        rows:
          hwcConsultations.length === 0
            ? [{ label: 'Consultations Logged', value: 'None recorded yet (30-day statutory comment period required before HWC submission).' }]
            : hwcConsultations.map((c) => ({
                label: c.bodyName,
                value: `Notice: ${c.noticeDate || 'N/A'} | 30-Day Deadline: ${c.commentDeadlineDate || 'N/A'} | Status: ${c.responseStatus}${c.responseSummary ? ` | ${c.responseSummary}` : ''}`,
              })),
      });
    }

    return sections;
  };

  const handleExportPdf = async () => {
    if (!result) return;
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
        sections: buildHeritagePdfSections(false),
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

  const handleExportHeritageImpactBrief = async () => {
    if (!result) return;
    setExportingBrief(true);
    try {
      const { buildStatutorySummaryPdf } = await import('@/services/dossierPdfService');
      const bytes = await buildStatutorySummaryPdf({
        dossierType: 'heritage',
        title: `Heritage Impact Brief & HWC ${hwcSubmissionType === 'nid' ? 'NID' : 'Section 34'} Package`,
        erfNumber: result.erfNumber,
        parcelId: result.parcelId,
        suburb: result.suburb,
        projectId: selectedProjectId,
        dossierId: hwcSubmissionId ?? savedDossierId,
        version: hwcSubmissionVersion,
        coordinates: result.coordinates,
        provenance: {
          parcelSource: result.parcelProvenance,
          heritageSource: result.assessment.dataSource ?? 'cct-hpoz-static-seed',
          datasetId: result.assessment.datasetId,
          retrievedAt: result.assessment.retrievedAt,
        },
        sections: buildHeritagePdfSections(true),
        narrative: [
          result.assessment.provenanceNote,
          result.assessment.statementOfSignificance
            ? `Statement of Significance: ${result.assessment.statementOfSignificance}`
            : null,
          result.assessment.specialProvisions
            ? `Special Provisions: ${result.assessment.specialProvisions}`
            : null,
        ]
          .filter(Boolean)
          .join('\n\n'),
        disclaimer: HERITAGE_STATUTORY_DISCLAIMER,
      });

      downloadPdfBytes(
        bytes,
        `capewise-hwc-impact-brief-erf-${result.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
      );
      toast({
        title: 'Heritage Impact Brief Exported',
        description: `Downloaded structured HWC brief for Erf ${result.erfNumber}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to export Heritage Impact Brief.';
      toast({
        title: 'Brief Export Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setExportingBrief(false);
    }
  };

  // HWC submission handlers
  const handleChangeHwcType = (nextType: HwcSubmissionType) => {
    setHwcSubmissionType(nextType);
    setHwcSubmissionId(null);
    setHwcSubmissionVersion(1);
    setHwcChecklist(createDefaultHwcChecklist(nextType));
  };

  const handleToggleChecklistItem = (itemId: string) => {
    const nowIso = new Date().toISOString();
    setHwcChecklist((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? { ...item, completed: !item.completed, updatedAt: nowIso }
          : item
      )
    );
  };

  const handleUpdateChecklistNotes = (itemId: string, notes: string) => {
    setHwcChecklist((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, notes } : item))
    );
  };

  const handleAddConsultation = (entry: ConservationBodyConsultation) => {
    setHwcConsultations((prev) => [...prev, entry]);
  };

  const handleUpdateConsultationStatus = (
    id: string,
    status: ConservationConsultationStatus,
    summary: string
  ) => {
    setHwcConsultations((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, responseStatus: status, responseSummary: summary } : c
      )
    );
  };

  const handleRemoveConsultation = (id: string) => {
    setHwcConsultations((prev) => prev.filter((c) => c.id !== id));
  };

  const handleRefreshHwcSubmissions = async () => {
    if (!result) return;
    setLoadingHwcList(true);
    setHwcError(null);
    try {
      const records = await listHeritageSubmissions(selectedProjectId, {
        erfNumber: result.erfNumber,
      });
      setSavedHwcSubmissions(records);
      if (records.length === 0) {
        toast({
          title: 'No Saved HWC Packages',
          description: `No HWC submission packages found for Erf ${result.erfNumber} in project ${selectedProjectId}.`,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to load saved HWC submissions.';
      setHwcError(msg);
    } finally {
      setLoadingHwcList(false);
    }
  };

  const handleLoadHwcSubmission = (record: HwcSubmissionRecord) => {
    setHwcSubmissionId(record.id);
    setHwcSubmissionVersion(record.version);
    setHwcSubmissionType(record.submissionType);
    setHwcSubmissionStatus(record.status);
    setHwcChecklist(record.checklist);
    setHwcConsultations(record.consultations);
    setHwcError(null);
  };

  const handleSaveHwcSubmission = async () => {
    if (!result) return;
    setSavingHwc(true);
    setHwcError(null);
    try {
      const saved = await saveHeritageSubmission(selectedProjectId, {
        submissionId: hwcSubmissionId,
        erfNumber: result.erfNumber,
        parcelId: result.parcelId,
        suburb: result.suburb,
        submissionType: hwcSubmissionType,
        status: hwcSubmissionStatus,
        title: `HWC ${hwcSubmissionType === 'nid' ? 'NID' : 'Section 34'} Package — Erf ${result.erfNumber} (${result.suburb})`,
        checklist: hwcChecklist,
        consultations: hwcConsultations,
        notes: liveSection38Evaluation.summary,
      });
      setHwcSubmissionId(saved.id);
      setHwcSubmissionVersion(saved.version);
      setSavedHwcSubmissions((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
      toast({
        title: 'HWC Submission Package Saved',
        description: `Saved v${saved.version} to project ${selectedProjectId}.`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save HWC submission package.';
      setHwcError(msg);
      toast({
        title: 'HWC Save Failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setSavingHwc(false);
    }
  };

  const isLoading = resolvingParcel || screeningLoading;
  const verdict = result?.assessment.verdict ?? null;
  const erfGrading = result?.assessment.erfGrading ?? null;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Page Title */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border-default pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Landmark className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-fg-primary font-display">
              Heritage Adaptive Reuse &amp; HWC Workbench
            </h1>
          </div>
          <p className="text-sm text-fg-secondary">
            Live CoCT HPOZ precincts (ODP_SPLIT_3), individual-erf heritage grading, NHRA Section 34/38 screening, HWC submission prep, and SARS Section 13quat UDZ refurbishment modeling.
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
                setHwcSubmissionId(null);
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
              className="w-full pl-9 pr-4 py-2.5 text-sm rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring shadow-2xs"
            />
          </div>
        </div>

        <div className="md:col-span-4 space-y-1">
          <label htmlFor={yearBuiltInputId} className="text-xs font-semibold text-fg-secondary">
            Structure Construction Year (Optional, NHRA Section 34)
          </label>
          <input
            id={yearBuiltInputId}
            type="number"
            min={1652}
            max={new Date().getFullYear()}
            value={yearBuiltInput}
            onChange={(e) => setYearBuiltInput(e.target.value)}
            placeholder="e.g. 1924 (leave blank if unknown)"
            className="w-full px-3 py-2.5 text-sm rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring shadow-2xs"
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
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-1 font-semibold ${
              erfGrading?.status === 'UNAVAILABLE'
                ? 'bg-state-warning/15 text-state-warning'
                : 'bg-muted text-fg-secondary'
            }`}
          >
            Erf Inventory: {erfGrading?.dataSource ?? 'unavailable'}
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

          {/* Screening Breakdown Cards (4 cards: HPOZ Precinct, Individual-Erf Grading, Section 34, Section 38) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                HPOZ Precinct Grading
              </span>
              <span className="text-xl font-bold text-fg-primary block">
                {result.assessment.grade || 'Outside Mapped HPOZ'}
              </span>
              <p className="text-xs text-surface-500">
                {result.assessment.protectionTier
                  ? `Protection Tier: ${result.assessment.protectionTier}`
                  : 'No HPOZ precinct matched at centroid.'}
              </p>
              {result.assessment.managementLevel && (
                <p className="text-xs text-fg-secondary">
                  <strong>Management Level:</strong> {result.assessment.managementLevel}
                </p>
              )}
            </div>

            <div className="p-4 rounded-xl border border-border-default bg-elevated space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                Individual-Erf Grading (DATA-031)
              </span>
              {erfGrading?.status === 'MATCHED' && erfGrading.grade ? (
                <>
                  <span className="text-xl font-bold text-state-warning block">
                    {erfGrading.grade}
                  </span>
                  <p className="text-xs text-fg-secondary">
                    {erfGrading.siteName ? `${erfGrading.siteName} — ` : ''}
                    {erfGrading.advisoryNotice}
                  </p>
                </>
              ) : erfGrading?.status === 'NOT_LISTED' ? (
                <>
                  <span className="text-sm font-bold text-fg-primary block">
                    Unlisted in CoCT Inventory
                  </span>
                  <p className="text-xs text-surface-500">{erfGrading.advisoryNotice}</p>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Unverified (Service Unavailable)
                  </span>
                  <p className="text-xs text-surface-500">
                    {erfGrading?.advisoryNotice ||
                      'Individual-erf grading could not be verified — do not treat parcel as heritage-clear.'}
                  </p>
                </>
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
                NHRA Section 38 (NID Triggers)
              </span>
              <div className="flex items-center gap-1.5">
                {liveSection38Evaluation.nidRequired ? (
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" /> NID Required ({liveSection38Evaluation.triggeredClauses.length} Trigger{liveSection38Evaluation.triggeredClauses.length === 1 ? '' : 's'})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-fg-primary font-bold text-sm">
                    <Info className="w-4 h-4" aria-hidden="true" />
                    {result.extentM2 !== null
                      ? `No Triggers (${result.extentM2.toLocaleString()} m²)`
                      : 'Site Extent Not Available'}
                  </span>
                )}
              </div>
              <p className="text-xs text-surface-500">
                {liveSection38Evaluation.summary}
              </p>
            </div>
          </div>

          {/* Live ODP_SPLIT_3 Statutory Precinct Metadata Card */}
          {(result.assessment.managementLevel ||
            result.assessment.statementOfSignificance ||
            result.assessment.specialProvisions ||
            result.assessment.planNumber ||
            result.assessment.fileNumber) && (
            <section
              aria-label="HPOZ Precinct Statutory Metadata"
              className="p-5 rounded-2xl border border-border-default bg-elevated space-y-3"
            >
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-primary-600" aria-hidden="true" />
                <h3 className="text-sm font-bold text-fg-primary">
                  CoCT HPOZ Statutory Metadata (ODP_SPLIT_3)
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-xl border border-border-default bg-muted/30 space-y-0.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-surface-500 block">
                    Management Level
                  </span>
                  <span className="font-semibold text-fg-primary">
                    {result.assessment.managementLevel || 'Not specified'}
                  </span>
                </div>
                <div className="p-3 rounded-xl border border-border-default bg-muted/30 space-y-0.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-surface-500 block">
                    Plan Number
                  </span>
                  <span className="font-mono font-semibold text-fg-primary">
                    {result.assessment.planNumber || 'Not specified'}
                  </span>
                </div>
                <div className="p-3 rounded-xl border border-border-default bg-muted/30 space-y-0.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-surface-500 block">
                    File Number
                  </span>
                  <span className="font-mono font-semibold text-fg-primary">
                    {result.assessment.fileNumber || 'Not specified'}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl border border-border-default bg-muted/30 space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-surface-500 block">
                    Statement of Significance
                  </span>
                  <p className="text-fg-secondary leading-relaxed">
                    {result.assessment.statementOfSignificance || 'No statement of significance recorded in current feed.'}
                  </p>
                </div>
                <div className="p-3 rounded-xl border border-border-default bg-muted/30 space-y-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-surface-500 block">
                    Special Provisions
                  </span>
                  <p className="text-fg-secondary leading-relaxed">
                    {result.assessment.specialProvisions || 'No special provisions recorded in current feed.'}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* NHRA Section 38(1)(a)-(d) Project Scope & Trigger Evaluator */}
          <section
            aria-label="NHRA Section 38 Project Scope Evaluator"
            className="p-5 rounded-2xl border border-border-default bg-elevated space-y-4"
          >
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-primary-600" aria-hidden="true" />
              <h3 className="text-sm font-bold text-fg-primary">
                NHRA Section 38(1)(a)-(d) Development Scope Evaluator
              </h3>
            </div>
            <p className="text-xs text-fg-secondary">
              Enter proposed project parameters to evaluate all statutory Notice of Intent to Develop (NID) triggers dynamically.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label htmlFor={linearInputId} className="text-xs font-semibold text-fg-secondary block">
                  Linear Dev Length (m) [&gt;300m]
                </label>
                <input
                  id={linearInputId}
                  type="number"
                  min={0}
                  value={linearMetersInput}
                  onChange={(e) => setLinearMetersInput(e.target.value)}
                  placeholder="e.g. 350"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor={bridgeInputId} className="text-xs font-semibold text-fg-secondary block">
                  Bridge Structure Length (m) [&gt;50m]
                </label>
                <input
                  id={bridgeInputId}
                  type="number"
                  min={0}
                  value={bridgeMetersInput}
                  onChange={(e) => setBridgeMetersInput(e.target.value)}
                  placeholder="e.g. 60"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor={ervenCountInputId} className="text-xs font-semibold text-fg-secondary block">
                  Consolidation / Subdivision Erven [&gt;=3]
                </label>
                <input
                  id={ervenCountInputId}
                  type="number"
                  min={0}
                  step={1}
                  value={ervenCountInput}
                  onChange={(e) => setErvenCountInput(e.target.value)}
                  placeholder="e.g. 3"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor={rezoningExtentInputId} className="text-xs font-semibold text-fg-secondary block">
                  Rezoning Extent (m²) [&gt;10,000m²]
                </label>
                <input
                  id={rezoningExtentInputId}
                  type="number"
                  min={0}
                  value={rezoningExtentInput}
                  onChange={(e) => setRezoningExtentInput(e.target.value)}
                  placeholder={result.extentM2 ? `Site: ${result.extentM2}` : 'e.g. 12000'}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder focus:outline-none focus:ring-2 focus:ring-focus-ring"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer min-h-[32px]">
                <input
                  type="checkbox"
                  checked={isRezoningScope}
                  onChange={(e) => setIsRezoningScope(e.target.checked)}
                  className="h-4 w-4 rounded border border-border-control text-primary-600 focus:ring-2 focus:ring-focus-ring"
                />
                <span className="text-fg-primary font-medium">Project includes rezoning (Section 38(1)(c)(iii))</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer min-h-[32px]">
                <input
                  type="checkbox"
                  checked={scheduledCategoryD}
                  onChange={(e) => setScheduledCategoryD(e.target.checked)}
                  className="h-4 w-4 rounded border border-border-control text-primary-600 focus:ring-2 focus:ring-focus-ring"
                />
                <span className="text-fg-primary font-medium">Scheduled heritage-affecting category (Section 38(1)(d))</span>
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {liveSection38Evaluation.allCriteria.map((criterion) => (
                <div
                  key={criterion.clause}
                  className={`p-3 rounded-xl border space-y-1 ${
                    criterion.triggered
                      ? 'border-state-warning/40 bg-state-warning/10 text-state-warning'
                      : 'border-border-default bg-muted/30 text-fg-secondary'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold">Section {criterion.clause}</span>
                    <span className="text-[11px] font-semibold">
                      {criterion.triggered ? 'TRIGGERED' : 'Clear of threshold'}
                    </span>
                  </div>
                  <p className="font-semibold text-fg-primary">{criterion.label}</p>
                  <p className="text-[11px] opacity-90">
                    Observed: {criterion.observedValue} · Threshold: {criterion.threshold}
                  </p>
                </div>
              ))}
            </div>
          </section>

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
                {liveRequiredApprovals.map((app, i) => (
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
                {result.assessment.planNumber && (
                  <p><strong>Plan Number:</strong> <span className="font-mono">{result.assessment.planNumber}</span></p>
                )}
                {result.assessment.fileNumber && (
                  <p><strong>File Number:</strong> <span className="font-mono">{result.assessment.fileNumber}</span></p>
                )}
                {result.assessment.managementLevel && (
                  <p><strong>Management Level:</strong> {result.assessment.managementLevel}</p>
                )}
                {erfGrading && (
                  <p>
                    <strong>Erf Grading Source:</strong>{' '}
                    <span className="font-mono">{erfGrading.dataSource}</span> ({erfGrading.datasetId})
                  </p>
                )}
                {result.assessment.liveFallbackReason && (
                  <p className="text-state-warning">
                    <strong>Fallback Note:</strong> Live ODP_SPLIT_3 unavailable ({result.assessment.liveFallbackReason}); evaluated against promulgated static HPOZ boundaries.
                  </p>
                )}
                {erfGrading?.status === 'UNAVAILABLE' && erfGrading.unavailableReason && (
                  <p className="text-state-warning">
                    <strong>Erf Grading Fallback:</strong> Live CoCT Heritage Inventory unavailable ({erfGrading.unavailableReason}); individual-erf grading is unverified.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Adaptive Reuse UDZ Tax Incentive Preview */}
          <HeritageUdzPanel
            parcelId={result.parcelId}
            erfNumber={result.erfNumber}
            suburb={result.suburb}
            eligibility={udzEligibility}
            amortization={udzAmortization}
            capexZar={udzCapexZar}
            onChangeCapexZar={setUdzCapexZar}
            onOpenParcelUdzStudio={() =>
              navigate(`/app/parcel/${encodeURIComponent(result.parcelId)}?tab=tax_udz`, {
                state: { initialTab: 'tax_udz', erfNumber: result.erfNumber },
              })
            }
            onOpenPlanningUdzStudio={() =>
              navigate('/app/planning?tab=tax_udz', {
                state: {
                  initialTab: 'tax_udz',
                  selectedErf: {
                    id: result.parcelId,
                    erfNumber: result.erfNumber,
                    suburb: result.suburb,
                    allotmentArea: result.suburb,
                    center: { lng: result.coordinates[0], lat: result.coordinates[1] },
                    extentM2: result.extentM2 ?? undefined,
                  },
                },
              })
            }
            onActivateUdzMapLayer={() =>
              navigate('/app/map', {
                state: {
                  activateLayers: [
                    'cct-udz-boundary',
                    'heritage_protection',
                    'heritage_inventory_grading',
                  ],
                },
              })
            }
          />

          {/* HWC Submission Package & Conservation-Body Workflow */}
          <HwcSubmissionPanel
            erfNumber={result.erfNumber}
            suburb={result.suburb}
            projectId={selectedProjectId}
            submissionId={hwcSubmissionId}
            submissionVersion={hwcSubmissionVersion}
            submissionType={hwcSubmissionType}
            submissionStatus={hwcSubmissionStatus}
            checklist={hwcChecklist}
            consultations={hwcConsultations}
            savedSubmissions={savedHwcSubmissions}
            saving={savingHwc}
            loadingList={loadingHwcList}
            exportingBrief={exportingBrief}
            errorMessage={hwcError}
            onChangeType={handleChangeHwcType}
            onChangeStatus={setHwcSubmissionStatus}
            onToggleChecklistItem={handleToggleChecklistItem}
            onUpdateChecklistNotes={handleUpdateChecklistNotes}
            onAddConsultation={handleAddConsultation}
            onUpdateConsultationStatus={handleUpdateConsultationStatus}
            onRemoveConsultation={handleRemoveConsultation}
            onSaveSubmission={handleSaveHwcSubmission}
            onLoadSubmission={handleLoadHwcSubmission}
            onRefreshSaved={handleRefreshHwcSubmissions}
            onExportBriefPdf={handleExportHeritageImpactBrief}
          />

          {/* Statutory Disclaimer */}
          <div className="p-4 rounded-xl border border-border-default bg-muted/60 text-xs text-fg-secondary space-y-1">
            <span className="font-bold text-fg-primary block">
              Statutory Heritage Notice
            </span>
            <p>{HERITAGE_STATUTORY_DISCLAIMER}</p>
          </div>
        </div>
      )}
    </div>
  );
};
