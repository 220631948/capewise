/**
 * ============================================================
 * FILE: src/components/solar/InsightsTab.tsx
 * PURPOSE:
 *   Paid tier professional solar insights workbench. Rooftop layout
 *   optimizer, structural screening, electrical single-line diagram,
 *   3D massing + seasonal shading, trends dashboard, two-branch CoCT/Eskom
 *   comparison (causal + ceiling), load import → NPV/IRR + sensitivity,
 *   permissions checklist (PROPOSED rules + official links), evidence
 *   manifest, plain report + sealed report (entitlement-gated).
 *
 * RESPONSIBILITIES:
 *   - Assessment configuration panel (system kWp, battery kWh, azimuth, tilt, distributor)
 *   - Load import: CSV drag-drop → LoadImportService validation → derived intervals preview
 *   - Run assessment → POST /api/solar/assessments → SSE stream progress
 *   - Results view: two-column CoCT/Eskom diff (causal primary, ceiling secondary)
 *   - Trends sub-tab: adoption / tariff ROI / capex LCOE / grid constraints
 *   - Report download: Plain (free) + Sealed (entitlement-gated)
 *   - Provenance badges on every figure (Verified / Modelled / Assumed / Unavailable)
 *   - Compute budget enforced: max 30s/assessment, max 3 concurrent/tenant
 *
 * ARCHITECTURE ROLE:
 *   Insights tab of /app/solar. Paid, authenticated, entitlement-gated.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Dispatched COMMERCIAL_CHECKOUT_EVENT with feature 'solar_sealed_report'
 *     so sealed-report upgrade clicks route through role-aware self-serve billing, and
 *     updated paywall notice/CTA copy accordingly.
 *   - 2026-12-21: Removed internal ticket IDs from user-facing paywall copy,
 *     enabled the Request Entitlement button when non-entitled, and routed
 *     clicks to /pilot?intent=single_dossier&source=solar_sealed_report.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Zap,
  FileText,
  TrendingUp,
  Download,
  Lock,
  Loader2,
  Compass,
  AlertCircle,
  RefreshCw,
  Upload,
  AlertTriangle,
  CheckCircle2,
  X,
  MapPin,
} from 'lucide-react';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Badge,
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from '@/components/ui';
import { ProvenanceBadge } from '@/components/ui/SourceBadge';
import { COMMERCIAL_CHECKOUT_EVENT } from '@/layouts/useCommercialCheckoutRouting';
import { resolveApiUrl } from '@/utils/apiConfig';
import { auth } from '@/lib/firebase';
import {
  SsegPermissionsCard,
  buildPermissionsPayload,
  type SsegPermissionsFormState,
} from '@/components/solar/SsegPermissionsCard';
import type { SolarSite } from '@/types/solar';
import type {
  CustomerTariffClass,
  IntervalDispatchInput,
  TariffPlan,
  TwoBranchComparisonResult,
} from '@/types/solarDispatch';
import type {
  FinancingSensitivityAnalysis,
  LoadIntervalRecord,
  LoadParseError,
  LoadProfileSummary,
} from '@/types/solarFinancing';
import type {
  SolarPermissionsChecklist,
  TariffStalenessWarning,
} from '@/types/solarReport';

type Distributor = 'coct' | 'eskom' | 'both';

interface AssessmentConfig {
  systemKwp: number;
  batteryKwh: number;
  azimuth: number;
  tilt: number;
  distributor: Distributor;
  tariffClass: CustomerTariffClass;
}

export interface InsightsTabProps {
  sites?: SolarSite[];
  selectedSite?: SolarSite | null;
  onSelectSite?: (site: SolarSite | null) => void;
  onSitesLoaded?: (sites: SolarSite[]) => void;
}

interface AssessmentResultState {
  siteId: string;
  comparison: TwoBranchComparisonResult;
  coctFinancing: FinancingSensitivityAnalysis;
  eskomFinancing: FinancingSensitivityAnalysis;
  estimatedCapexZar: number;
}

function estimateSystemCapexZar(systemKwp: number, batteryKwh: number): number {
  const pvCost = Math.max(0, systemKwp) * 15_000;
  const batteryCost = Math.max(0, batteryKwh) * 6_500;
  return Math.max(10_000, Math.round(pvCost + batteryCost));
}

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function formatZar(value: number): string {
  return `R ${Math.round(value).toLocaleString()}`;
}

function formatPayback(years: number | null | undefined): string {
  if (years === null || years === undefined || !Number.isFinite(years)) {
    return 'N/A';
  }
  return `${years.toFixed(1)} yrs`;
}

function estimateHourlyPvYieldKwh(hourOfDay: number, month: number, systemKwp: number): number {
  if (hourOfDay < 6 || hourOfDay > 18 || systemKwp <= 0) {
    return 0;
  }
  const scale = systemKwp / 5;
  const peak = (month >= 5 && month <= 8 ? 2.8 : 4.2) * scale;
  const angle = ((hourOfDay - 6) / 12) * Math.PI;
  return Number(Math.max(0, Math.sin(angle) * peak).toFixed(4));
}

export const InsightsTab: React.FC<InsightsTabProps> = ({
  sites: sharedSites,
  selectedSite: sharedSelectedSite = null,
  onSelectSite,
  onSitesLoaded,
}) => {
  const [entitled, setEntitled] = useState(false);
  const [savedSites, setSavedSites] = useState<SolarSite[]>(sharedSites ?? []);
  const [selectedSiteId, setSelectedSiteId] = useState<string>(sharedSelectedSite?.id ?? '');
  const [tariffPlans, setTariffPlans] = useState<TariffPlan[]>([]);
  const [stalenessWarnings, setStalenessWarnings] = useState<TariffStalenessWarning[]>([]);
  const [stalenessCheckedAt, setStalenessCheckedAt] = useState<string | null>(null);

  const [config, setConfig] = useState<AssessmentConfig>({
    systemKwp: 5,
    batteryKwh: 10,
    azimuth: sharedSelectedSite?.roofCaptures[0]?.azimuthDegrees ?? 0,
    tilt: sharedSelectedSite?.roofCaptures[0]?.pitchDegrees ?? 15,
    distributor: 'both',
    tariffClass: 'RESIDENTIAL',
  });

  // In-memory derived load intervals (raw CSV text is never persisted or kept in state)
  const [loadIntervalUnit, setLoadIntervalUnit] = useState<'KWH' | 'KW'>('KWH');
  const [loadFileName, setLoadFileName] = useState<string | null>(null);
  const [loadParsing, setLoadParsing] = useState(false);
  const [loadIntervals, setLoadIntervals] = useState<LoadIntervalRecord[] | null>(null);
  const [loadSummary, setLoadSummary] = useState<LoadProfileSummary | null>(null);
  const [loadErrors, setLoadErrors] = useState<LoadParseError[]>([]);
  const [loadRequestError, setLoadRequestError] = useState<string | null>(null);
  const loadFileInputRef = useRef<HTMLInputElement | null>(null);

  // Interactive SSEG & Heritage pre-check state (propagated into PDF dossiers)
  const [inverterKvaTouched, setInverterKvaTouched] = useState(false);
  const [permissionsForm, setPermissionsForm] = useState<SsegPermissionsFormState>({
    suburb: sharedSelectedSite?.address ?? '',
    inverterCapacityKva: 5,
    mainCircuitBreakerRatingKva: 13.8,
    exportIntended: true,
    offGrid: false,
    heritageProtectionZone: false,
    structureAgeYears: '',
    distributor: 'CITY_OF_CAPE_TOWN',
  });
  const [permissionsChecklist, setPermissionsChecklist] = useState<SolarPermissionsChecklist | null>(null);

  const [running, setRunning] = useState(false);
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [stageProgress, setStageProgress] = useState<string>('');
  const [assessmentError, setAssessmentError] = useState<string | null>(null);
  const [assessmentResult, setAssessmentResult] = useState<AssessmentResultState | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'results' | 'reports'>('results');
  const [downloadingFormat, setDownloadingFormat] = useState<'plain' | 'sealed' | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const buildAuthHeaders = useCallback(async (includeJson = false): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
    }
    const idToken = await auth.currentUser?.getIdToken().catch(() => null);
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }
    return headers;
  }, []);

  const applySiteDefaults = useCallback((site: SolarSite | null) => {
    if (!site) return;
    const primaryRoof = site.roofCaptures[0];
    if (primaryRoof) {
      setConfig((prev) => ({
        ...prev,
        tilt: primaryRoof.pitchDegrees,
        azimuth: primaryRoof.azimuthDegrees,
      }));
    }
    if (site.address) {
      setPermissionsForm((prev) => (prev.suburb.trim() ? prev : { ...prev, suburb: site.address ?? '' }));
    }
  }, []);

  // Sync shared sites list from SolarPage when updated in SitesTab
  useEffect(() => {
    if (sharedSites && sharedSites.length > 0) {
      setSavedSites(sharedSites);
    }
  }, [sharedSites]);

  // Sync selected site passed from SolarPage / SitesTab
  useEffect(() => {
    if (sharedSelectedSite) {
      setSelectedSiteId(sharedSelectedSite.id);
      applySiteDefaults(sharedSelectedSite);
    }
  }, [sharedSelectedSite, applySiteDefaults]);

  const sharedSitesRef = useRef<SolarSite[] | undefined>(sharedSites);
  const sharedSelectedSiteRef = useRef<SolarSite | null>(sharedSelectedSite);
  sharedSitesRef.current = sharedSites;
  sharedSelectedSiteRef.current = sharedSelectedSite;

  // Load saved tenant sites, tariff plans, and tariff staleness metadata on mount
  useEffect(() => {
    let active = true;
    const loadWorkbenchMetadata = async () => {
      const headers = await buildAuthHeaders(false);

      const sitesPromise = (async () => {
        if (sharedSitesRef.current && sharedSitesRef.current.length > 0) return;
        try {
          const res = await fetch(resolveApiUrl('/api/solar/sites'), { headers });
          if (!res.ok) return;
          const payload = await res.json().catch(() => ({}));
          const list = Array.isArray(payload?.sites) ? (payload.sites as SolarSite[]) : [];
          if (!active) return;
          setSavedSites(list);
          onSitesLoaded?.(list);
          if (!sharedSelectedSiteRef.current && list.length > 0) {
            const first = list[0];
            setSelectedSiteId(first.id);
            applySiteDefaults(first);
            onSelectSite?.(first);
          }
        } catch {
          // Non-blocking: allow ad-hoc assessment if sites endpoint is unavailable
        }
      })();

      const plansPromise = (async () => {
        try {
          const res = await fetch(resolveApiUrl('/api/solar/tariffs/plans'), { headers });
          if (!res.ok) return;
          const payload = await res.json().catch(() => ({}));
          if (active && Array.isArray(payload?.plans)) {
            setTariffPlans(payload.plans as TariffPlan[]);
          }
        } catch {
          // Non-blocking fallback
        }
      })();

      const stalenessPromise = (async () => {
        try {
          const res = await fetch(resolveApiUrl('/api/solar/tariffs/staleness'), { headers });
          if (!res.ok) return;
          const payload = await res.json().catch(() => ({}));
          if (!active) return;
          if (Array.isArray(payload?.warnings)) {
            setStalenessWarnings(payload.warnings as TariffStalenessWarning[]);
          }
          if (typeof payload?.checkedAt === 'string') {
            setStalenessCheckedAt(payload.checkedAt);
          }
        } catch {
          // Non-blocking fallback
        }
      })();

      await Promise.all([sitesPromise, plansPromise, stalenessPromise]);
    };

    void loadWorkbenchMetadata();
    return () => {
      active = false;
    };
  }, [applySiteDefaults, buildAuthHeaders, onSelectSite, onSitesLoaded]);

  const activeSite: SolarSite | null =
    savedSites.find((s) => s.id === selectedSiteId) ??
    (sharedSelectedSite && sharedSelectedSite.id === selectedSiteId ? sharedSelectedSite : null);

  const handleSiteSelectionChange = (nextSiteId: string) => {
    setSelectedSiteId(nextSiteId);
    const chosen = savedSites.find((s) => s.id === nextSiteId) ?? null;
    applySiteDefaults(chosen);
    onSelectSite?.(chosen);
  };

  const handleLoadCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoadParsing(true);
    setLoadFileName(file.name);
    setLoadErrors([]);
    setLoadRequestError(null);

    try {
      // Read CSV into a local variable only; discarded immediately after parse request completes
      const csvContent = await file.text();
      const headers = await buildAuthHeaders(true);
      const response = await fetch(resolveApiUrl('/api/solar/load/parse'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          csvContent,
          intervalUnit: loadIntervalUnit,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.valid === false) {
        setLoadIntervals(null);
        setLoadSummary(null);
        if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
          setLoadErrors(payload.errors as LoadParseError[]);
        } else {
          setLoadRequestError(payload?.error || `Load CSV parsing failed (HTTP ${response.status}).`);
        }
        return;
      }

      const parsedIntervals = Array.isArray(payload?.intervals)
        ? (payload.intervals as LoadIntervalRecord[])
        : [];
      setLoadIntervals(parsedIntervals);
      setLoadSummary((payload?.summary as LoadProfileSummary | undefined) ?? null);
      setLoadErrors([]);
    } catch (err: unknown) {
      setLoadIntervals(null);
      setLoadSummary(null);
      setLoadRequestError(err instanceof Error ? err.message : 'Unable to parse customer load CSV.');
    } finally {
      setLoadParsing(false);
      if (loadFileInputRef.current) {
        loadFileInputRef.current.value = '';
      }
    }
  };

  const handleClearLoadCsv = () => {
    setLoadFileName(null);
    setLoadIntervals(null);
    setLoadSummary(null);
    setLoadErrors([]);
    setLoadRequestError(null);
    if (loadFileInputRef.current) {
      loadFileInputRef.current.value = '';
    }
  };

  // Resolve sealed-report entitlement from workspace billing subscription
  useEffect(() => {
    let active = true;
    const resolveEntitlement = async () => {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) {
        if (active) setEntitled(false);
        return;
      }
      try {
        const res = await fetch(resolveApiUrl('/api/billing/subscription'), {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!res.ok) {
          if (active) setEntitled(false);
          return;
        }
        const payload = await res.json().catch(() => ({}));
        const sub = payload?.subscription;
        const isPaidActive =
          Boolean(sub) &&
          sub.status === 'active' &&
          typeof sub.planId === 'string' &&
          sub.planId !== 'free';
        const quotaExhausted =
          typeof sub?.exportsUsed === 'number' &&
          typeof sub?.exportQuota === 'number' &&
          sub.exportQuota > 0 &&
          sub.exportsUsed >= sub.exportQuota;
        if (active) {
          setEntitled(isPaidActive && !quotaExhausted);
        }
      } catch {
        if (active) setEntitled(false);
      }
    };

    void resolveEntitlement();
    return () => {
      active = false;
    };
  }, []);

  const buildSimulationPayload = useCallback(
    (siteId: string) => {
      const mappedIntervals: IntervalDispatchInput[] | undefined =
        loadIntervals && loadIntervals.length > 0
          ? loadIntervals.map((rec) => ({
              timestamp: rec.timestamp,
              hourOfDay: rec.hourOfDay,
              dayOfWeek: rec.dayOfWeek,
              month: rec.month,
              pvYieldKwh: estimateHourlyPvYieldKwh(rec.hourOfDay, rec.month, config.systemKwp),
              loadKwh: rec.consumptionKwh,
            }))
          : undefined;

      return {
        siteId,
        tariffClass: config.tariffClass,
        ...(mappedIntervals ? { intervals: mappedIntervals } : {}),
        pv: {
          systemCapacityKwp: config.systemKwp,
          derateFactor: 0.85,
          azimuthDegrees: config.azimuth,
          tiltDegrees: config.tilt,
        },
        battery:
          config.batteryKwh > 0
            ? {
                capacityKwh: config.batteryKwh,
                maxContinuousPowerKw: Math.max(1, Number((config.batteryKwh * 0.5).toFixed(2))),
                roundTripEfficiency: 0.9,
                minSocPercent: 10,
                maxSocPercent: 95,
                initialSocPercent: 50,
              }
            : undefined,
      };
    },
    [config, loadIntervals]
  );

  const handleRunAssessment = async () => {
    setRunning(true);
    setAssessmentError(null);
    setDownloadError(null);
    const runSiteId = activeSite?.id || `assessment_${crypto.randomUUID().slice(0, 8)}`;
    setAssessmentId(runSiteId);
    setStageProgress('Running two-branch CoCT & Eskom dispatch simulation…');

    try {
      const headers = await buildAuthHeaders(true);
      const simPayload = buildSimulationPayload(runSiteId);

      const dispatchRes = await fetch(resolveApiUrl('/api/solar/dispatch/compare'), {
        method: 'POST',
        headers,
        body: JSON.stringify(simPayload),
      });
      const dispatchData = await dispatchRes.json().catch(() => ({}));
      if (!dispatchRes.ok) {
        throw new Error(dispatchData?.error || `Dispatch simulation failed (HTTP ${dispatchRes.status}).`);
      }

      const comparison = dispatchData as TwoBranchComparisonResult;
      const estimatedCapexZar = estimateSystemCapexZar(config.systemKwp, config.batteryKwh);

      setStageProgress('Calculating 20-year NPV, IRR, and payback sensitivity…');

      const [coctFinRes, eskomFinRes] = await Promise.all([
        fetch(resolveApiUrl('/api/solar/financing/calculate'), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            systemCapexZar: estimatedCapexZar,
            year1SavingsZar: Math.max(0, comparison.coctBranch.causalSummary.totalSavingsZar),
            systemLifespanYears: 20,
          }),
        }),
        fetch(resolveApiUrl('/api/solar/financing/calculate'), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            systemCapexZar: estimatedCapexZar,
            year1SavingsZar: Math.max(0, comparison.eskomBranch.causalSummary.totalSavingsZar),
            systemLifespanYears: 20,
          }),
        }),
      ]);

      const [coctFinData, eskomFinData] = await Promise.all([
        coctFinRes.json().catch(() => ({})),
        eskomFinRes.json().catch(() => ({})),
      ]);

      if (!coctFinRes.ok) {
        throw new Error(coctFinData?.error || `CoCT financing calculation failed (HTTP ${coctFinRes.status}).`);
      }
      if (!eskomFinRes.ok) {
        throw new Error(eskomFinData?.error || `Eskom financing calculation failed (HTTP ${eskomFinRes.status}).`);
      }

      setAssessmentResult({
        siteId: runSiteId,
        comparison,
        coctFinancing: coctFinData as FinancingSensitivityAnalysis,
        eskomFinancing: eskomFinData as FinancingSensitivityAnalysis,
        estimatedCapexZar,
      });
      setStageProgress(`Assessment complete (${comparison.computeDurationMs ?? 0} ms)`);
    } catch (err: unknown) {
      setAssessmentError(err instanceof Error ? err.message : 'Unable to complete solar feasibility assessment.');
      setStageProgress('Assessment failed');
    } finally {
      setRunning(false);
    }
  };

  const downloadReport = async (format: 'plain' | 'sealed') => {
    if (format === 'sealed' && !entitled) {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
            detail: { feature: 'solar_sealed_report' },
          })
        );
      }
      return;
    }

    setDownloadingFormat(format);
    setDownloadError(null);
    try {
      const headers = await buildAuthHeaders(true);
      const siteId =
        activeSite?.id ||
        assessmentResult?.siteId ||
        assessmentId ||
        `assessment_${crypto.randomUUID().slice(0, 8)}`;
      const simPayload = buildSimulationPayload(siteId);

      const response = await fetch(resolveApiUrl('/api/solar/reports/dossier'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...simPayload,
          tier: format === 'sealed' ? 'SEALED' : 'PLAIN',
          permissionsInput: buildPermissionsPayload(permissionsForm),
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok || typeof payload?.pdfBase64 !== 'string' || payload.pdfBase64.length === 0) {
        throw new Error(payload?.error || `Report generation failed (HTTP ${response.status}).`);
      }

      const pdfBytes = decodeBase64ToUint8Array(payload.pdfBase64);
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `capewise-solar-dossier-${format}-${siteId}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
    } catch (err: unknown) {
      setDownloadError(err instanceof Error ? err.message : 'Unable to download PDF dossier.');
    } finally {
      setDownloadingFormat(null);
    }
  };

  const showCoct = config.distributor === 'coct' || config.distributor === 'both';
  const showEskom = config.distributor === 'eskom' || config.distributor === 'both';

  const coctCausal = assessmentResult?.comparison.coctBranch.causalSummary;
  const coctCeiling = assessmentResult?.comparison.coctBranch.perfectForesightSummary;
  const coctPlan = assessmentResult?.comparison.coctBranch.tariffPlan;
  const eskomCausal = assessmentResult?.comparison.eskomBranch.causalSummary;
  const eskomCeiling = assessmentResult?.comparison.eskomBranch.perfectForesightSummary;
  const eskomPlan = assessmentResult?.comparison.eskomBranch.tariffPlan;

  const ceilingHighlight =
    coctCeiling && eskomCeiling
      ? Math.max(coctCeiling.totalSavingsZar, eskomCeiling.totalSavingsZar)
      : coctCeiling?.totalSavingsZar ?? eskomCeiling?.totalSavingsZar ?? 0;

  const matchingPlansForClass = tariffPlans.filter((p) => p.tariffClass === config.tariffClass);
  const activePlanIds = new Set(matchingPlansForClass.map((p) => p.id));
  const relevantStalenessWarnings =
    activePlanIds.size > 0
      ? stalenessWarnings.filter((w) => activePlanIds.has(w.tariffPlanId))
      : stalenessWarnings;
  const effectivePermissionsSiteId =
    activeSite?.id || assessmentResult?.siteId || assessmentId || 'ad-hoc-site';

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Entitlement notice */}
      {!entitled && (
        <Card className="p-4 bg-state-warning-bg border border-state-warning-border shadow-sm">
          <div className="flex items-start gap-3">
            <Lock className="h-4 w-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex-1">
              <p className="text-sm text-surface-800 font-medium">Sealed reports require a paid plan</p>
              <p className="text-xs text-surface-600 mt-1">
                Plain reports are free. Sealed reports bind the evidence manifest with a SHA-256
                cryptographic seal for formal submissions. Upgrade your workspace plan from the
                Reports tab for self-serve access.
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Assessment Configuration */}
      <Card className="bg-surface-100 border-surface-200 shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg text-surface-900 font-bold">Assessment Configuration</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Saved Site & Tariff Class Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pb-3 border-b border-surface-200">
            <div className="space-y-2">
              <label htmlFor="insights-saved-site" className="text-xs font-semibold text-surface-600 uppercase tracking-wider flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                <span>Saved Solar Site</span>
              </label>
              <select
                id="insights-saved-site"
                value={selectedSiteId}
                onChange={(e) => handleSiteSelectionChange(e.target.value)}
                className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <option value="">Ad-hoc assessment (no saved site)</option>
                {savedSites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                    {site.roofCaptures[0]
                      ? ` · ${site.totalRoofAreaM2} m² (tilt ${site.roofCaptures[0].pitchDegrees}°, az ${site.roofCaptures[0].azimuthDegrees}°)`
                      : ''}
                  </option>
                ))}
              </select>
              {activeSite ? (
                <p className="text-[11px] text-surface-600">
                  Using site <span className="font-mono font-semibold text-surface-900">{activeSite.id}</span>
                  {activeSite.address ? ` · ${activeSite.address}` : ''}
                </p>
              ) : (
                <p className="text-[11px] text-surface-500">
                  Select a saved rooftop from Sites to prefill site ID, tilt, and azimuth.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="insights-tariff-class" className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                Tariff Class
              </label>
              <select
                id="insights-tariff-class"
                value={config.tariffClass}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    tariffClass: e.target.value as CustomerTariffClass,
                  })
                }
                className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <option value="RESIDENTIAL">Residential (CoCT Home User / Eskom Homepower)</option>
                <option value="COMMERCIAL_SMALL">Commercial Small TOU (CoCT Small Power TOU / Eskom Miniflex)</option>
              </select>
              {matchingPlansForClass.length > 0 && (
                <p className="text-[11px] text-surface-600">
                  Active schedules:{' '}
                  {matchingPlansForClass
                    .map((p) => `${p.tariffName} (${p.effectiveFiscalYear})`)
                    .join(' · ')}
                </p>
              )}
            </div>
          </div>

          {/* Tariff Freshness / Staleness Status */}
          {stalenessCheckedAt && (
            <div
              className={`p-2.5 rounded-lg border text-xs flex items-start gap-2 ${
                relevantStalenessWarnings.length > 0
                  ? 'bg-state-warning-bg border-state-warning-border text-surface-800'
                  : 'bg-state-success-bg border-state-success-border text-surface-800'
              }`}
            >
              {relevantStalenessWarnings.length > 0 ? (
                <AlertTriangle className="h-4 w-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="space-y-0.5">
                <div className="font-semibold text-surface-900">
                  {relevantStalenessWarnings.length > 0
                    ? `Tariff schedule freshness notice (${relevantStalenessWarnings.length} schedule${relevantStalenessWarnings.length === 1 ? '' : 's'} require review)`
                    : 'Tariff schedules are within their active effective window'}
                </div>
                {relevantStalenessWarnings.length > 0 && (
                  <p className="text-[11px] text-surface-700">
                    {relevantStalenessWarnings[0].message}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <label htmlFor="insights-system-kwp" className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                System Size (kWp)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="insights-system-kwp"
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={config.systemKwp}
                  onChange={(e) => {
                    const nextKwp = Math.max(0, Number(e.target.value) || 0);
                    setConfig({ ...config, systemKwp: nextKwp });
                    if (!inverterKvaTouched && nextKwp > 0) {
                      setPermissionsForm((prev) => ({ ...prev, inverterCapacityKva: nextKwp }));
                    }
                  }}
                  className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">kWp</span>
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="insights-battery-kwh" className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                Battery (kWh)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="insights-battery-kwh"
                  type="number"
                  min={0}
                  step={1}
                  value={config.batteryKwh}
                  onChange={(e) => setConfig({ ...config, batteryKwh: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">kWh</span>
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="insights-azimuth" className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                Azimuth (°)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="insights-azimuth"
                  type="number"
                  min={0}
                  max={360}
                  value={config.azimuth}
                  onChange={(e) => setConfig({ ...config, azimuth: Math.max(0, Math.min(360, Number(e.target.value) || 0)) })}
                  className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">0 = North</span>
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="insights-tilt" className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                Tilt (°)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="insights-tilt"
                  type="number"
                  min={0}
                  max={90}
                  value={config.tilt}
                  onChange={(e) => setConfig({ ...config, tilt: Math.max(0, Math.min(90, Number(e.target.value) || 0)) })}
                  className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">0 = flat</span>
              </div>
            </div>
            <div className="space-y-2 flex flex-col justify-end">
              <span className="text-xs font-semibold text-surface-600 uppercase tracking-wider">Distributor</span>
              <div className="flex gap-2" role="group" aria-label="Distributor branch selection">
                {(['coct', 'eskom', 'both'] as const).map((d) => (
                  <Button
                    key={d}
                    type="button"
                    variant={config.distributor === d ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setConfig({ ...config, distributor: d })}
                    className="flex-1 text-xs uppercase tracking-wider font-medium"
                  >
                    {d.toUpperCase()}
                  </Button>
                ))}
              </div>
            </div>
          </div>

          {/* Customer Load CSV Import (in-memory only) */}
          <div className="p-3 rounded-lg bg-surface-50 border border-surface-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-primary-600" aria-hidden="true" />
                <div>
                  <div className="text-xs font-semibold text-surface-800">
                    Customer Load Profile (CSV)
                  </div>
                  <p className="text-[11px] text-surface-500">
                    Upload 15-, 30-, or 60-minute meter CSVs. Parsed in memory only — raw CSV files are discarded immediately.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="insights-load-unit" className="text-[11px] font-medium text-surface-600">
                  Column unit
                </label>
                <select
                  id="insights-load-unit"
                  value={loadIntervalUnit}
                  onChange={(e) => setLoadIntervalUnit(e.target.value as 'KWH' | 'KW')}
                  className="px-2 py-1 bg-surface-100 border border-border-control rounded-md text-xs text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <option value="KWH">kWh</option>
                  <option value="KW">kW</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="insights-load-csv" className="sr-only">
                Upload customer load CSV file
              </label>
              <input
                ref={loadFileInputRef}
                id="insights-load-csv"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void handleLoadCsvFile(e)}
                disabled={loadParsing}
                className="text-xs text-surface-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-border-control file:text-xs file:font-medium file:bg-surface-100 file:text-surface-800 hover:file:bg-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-lg"
              />
              {loadParsing && (
                <span className="text-xs text-surface-600 flex items-center gap-1">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Parsing CSV…
                </span>
              )}
              {(loadSummary || loadErrors.length > 0 || loadRequestError) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleClearLoadCsv}
                  className="text-xs gap-1 ml-auto"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear CSV
                </Button>
              )}
            </div>

            {loadSummary && (
              <div className="space-y-2 pt-2 border-t border-surface-200">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-state-success flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Loaded {loadFileName || 'customer load CSV'} ({loadSummary.intervalCount.toLocaleString()} hourly intervals · {loadSummary.intervalResolutionMinutes}-min source)
                  </span>
                  <Badge variant="outline" className="text-[10px] bg-surface-100 text-surface-700 border-surface-300">
                    DERIVED_CUSTOMER_LOAD
                  </Badge>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2 rounded-md bg-surface-100 border border-surface-200">
                    <div className="text-[10px] text-surface-500 uppercase font-bold">Total Energy</div>
                    <div className="font-mono font-semibold text-surface-900">
                      {loadSummary.totalAnnualConsumptionKwh.toLocaleString()} kWh
                    </div>
                  </div>
                  <div className="p-2 rounded-md bg-surface-100 border border-surface-200">
                    <div className="text-[10px] text-surface-500 uppercase font-bold">Avg Daily</div>
                    <div className="font-mono font-semibold text-surface-900">
                      {loadSummary.averageDailyConsumptionKwh.toLocaleString()} kWh/day
                    </div>
                  </div>
                  <div className="p-2 rounded-md bg-surface-100 border border-surface-200">
                    <div className="text-[10px] text-surface-500 uppercase font-bold">Peak Demand</div>
                    <div className="font-mono font-semibold text-surface-900">
                      {loadSummary.peakDemandKw.toLocaleString()} kW
                    </div>
                  </div>
                  <div className="p-2 rounded-md bg-surface-100 border border-surface-200">
                    <div className="text-[10px] text-surface-500 uppercase font-bold">Base Demand</div>
                    <div className="font-mono font-semibold text-surface-900">
                      {loadSummary.baseDemandKw.toLocaleString()} kW
                    </div>
                  </div>
                </div>
              </div>
            )}

            {loadRequestError && (
              <div role="alert" className="p-2.5 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{loadRequestError}</span>
              </div>
            )}

            {loadErrors.length > 0 && (
              <div role="alert" className="p-2.5 rounded-lg bg-state-error-bg border border-state-error-border text-xs text-state-error space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Load CSV validation failed ({loadErrors.length} issue{loadErrors.length === 1 ? '' : 's'})</span>
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                  {loadErrors.slice(0, 5).map((err, idx) => (
                    <li key={idx}>
                      Row {err.row} ({err.field}): {err.reason}
                    </li>
                  ))}
                  {loadErrors.length > 5 && (
                    <li>…and {loadErrors.length - 5} more row error(s).</li>
                  )}
                </ul>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-surface-200">
            <span className="text-xs text-surface-500">
              Runs live two-branch tariff dispatch and 20-year NPV/IRR lifecycle modelling.
            </span>
            <Button
              type="button"
              onClick={() => void handleRunAssessment()}
              disabled={running || config.systemKwp <= 0}
              className="flex items-center gap-2"
            >
              {running ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Running Assessment…</span>
                </>
              ) : (
                <>
                  <Zap className="h-4 w-4" aria-hidden="true" />
                  <span>Run Assessment</span>
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Interactive SSEG & Heritage Pre-Check */}
      <SsegPermissionsCard
        siteId={effectivePermissionsSiteId}
        value={permissionsForm}
        onChange={(next) => {
          if (next.inverterCapacityKva !== permissionsForm.inverterCapacityKva) {
            setInverterKvaTouched(true);
          }
          setPermissionsForm(next);
        }}
        checklist={permissionsChecklist}
        onChecklistChange={setPermissionsChecklist}
        buildAuthHeaders={buildAuthHeaders}
      />

      {/* Assessment Error */}
      {assessmentError && (
        <Card className="p-4 bg-state-error-bg border border-state-error-border shadow-sm" role="alert">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-surface-900">Assessment failed</p>
                <p className="text-xs text-surface-700 mt-0.5">{assessmentError}</p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleRunAssessment()}
              disabled={running}
              className="gap-1.5 shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </Button>
          </div>
        </Card>
      )}

      {/* Assessment Progress */}
      {assessmentId && !assessmentError && (
        <Card className="bg-surface-100 border-surface-200 shadow-sm">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg text-surface-900 font-bold">Assessment {assessmentId}</CardTitle>
              <Badge variant={running ? 'default' : 'outline'} className="text-xs">
                {running ? 'Running…' : 'Completed'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <div className="flex justify-between text-xs mb-1">
                <span className="text-surface-500">Status</span>
                <span className="text-surface-900 font-medium">{stageProgress || 'Idle'}</span>
              </div>
              <div className="h-2 bg-surface-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary-600 transition-all duration-500"
                  style={{ width: running ? '60%' : '100%' }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-surface-500">
                <span className="flex items-center gap-1">
                  <Zap className="h-3 w-3 text-state-success" aria-hidden="true" /> Dispatch Engine
                </span>
                <span className="flex items-center gap-1">
                  <FileText className="h-3 w-3 text-primary-600" aria-hidden="true" /> Financing Engine
                </span>
                <span className="flex items-center gap-1">
                  <Download className="h-3 w-3 text-surface-500" aria-hidden="true" /> PDF Dossier Generator
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Results / Reports Tabs */}
      {assessmentResult && coctCausal && eskomCausal && (
        <Tabs
          value={activeSubTab}
          onValueChange={(value) => setActiveSubTab(value as 'results' | 'reports')}
          className="w-full"
        >
          <TabsList className="grid w-full grid-cols-2 bg-surface-50 rounded-xl p-1 border border-surface-200">
            <TabsTrigger value="results" onClick={() => setActiveSubTab('results')} className="text-xs font-medium">
              <TrendingUp className="h-3 w-3 mr-1" aria-hidden="true" /> Results
            </TabsTrigger>
            <TabsTrigger value="reports" onClick={() => setActiveSubTab('reports')} className="text-xs font-medium">
              <Download className="h-3 w-3 mr-1" aria-hidden="true" /> Reports
            </TabsTrigger>
          </TabsList>

          <TabsContent value="results" className="mt-4 space-y-4">
            <div className={`grid grid-cols-1 ${showCoct && showEskom ? 'md:grid-cols-2' : ''} gap-4`}>
              {/* CoCT Branch */}
              {showCoct && (
                <Card className="bg-surface-100 border-surface-200 shadow-sm">
                  <CardHeader className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-sm text-surface-900 font-bold">City of Cape Town</CardTitle>
                      <CardDescription className="text-xs text-surface-500">
                        {coctPlan?.tariffName || 'CoCT Residential Tariff'} · {coctPlan?.effectiveFiscalYear || 'Current'}
                      </CardDescription>
                    </div>
                    <Badge variant="outline" className="text-xs border-primary-500 text-primary-600 bg-primary-50/50">
                      Causal Primary
                    </Badge>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3 bg-surface-50 rounded-lg border border-surface-200 text-center">
                        <div className="text-[10px] text-surface-500 uppercase tracking-wider font-bold">Annual Yield</div>
                        <div className="text-lg font-bold text-surface-900 font-mono">
                          {Math.round(coctCausal.totalPvYieldKwh).toLocaleString()} kWh/yr
                        </div>
                      </div>
                      <div className="p-3 bg-surface-50 rounded-lg border border-surface-200 text-center">
                        <div className="text-[10px] text-surface-500 uppercase tracking-wider font-bold">Simple Payback</div>
                        <div className="text-lg font-bold text-surface-900 font-mono">
                          {formatPayback(assessmentResult.coctFinancing.baseMetrics.simplePaybackYears)}
                        </div>
                      </div>
                    </div>
                    <div className="p-3 bg-surface-50 rounded-lg border border-surface-200 space-y-1.5">
                      <div className="text-[10px] text-surface-500 uppercase tracking-wider font-bold mb-1">
                        Dispatch &amp; Lifecycle Summary
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>Self-Consumption</span>
                        <span className="font-bold text-surface-900">{coctCausal.selfConsumptionPercent.toFixed(1)}%</span>
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>Grid Export</span>
                        <span className="font-bold text-surface-900">
                          {Math.round(coctCausal.totalGridExportKwh).toLocaleString()} kWh
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>Year-1 Net Savings</span>
                        <span className="font-bold text-surface-900 font-mono">
                          {formatZar(coctCausal.totalSavingsZar)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>20-Year NPV (Est. CapEx {formatZar(assessmentResult.estimatedCapexZar)})</span>
                        <span className="font-bold text-surface-900 font-mono">
                          {formatZar(assessmentResult.coctFinancing.baseMetrics.netPresentValueZar)}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px]">
                      <ProvenanceBadge status="ESTIMATED" citation="Modelled dispatch & 20-year lifecycle financing" />
                      <ProvenanceBadge status="SOURCE-BACKED" citation={coctPlan?.sourceCitation || 'City of Cape Town tariff schedule'} />
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Eskom Branch */}
              {showEskom && (
                <Card className="bg-surface-100 border-surface-200 shadow-sm">
                  <CardHeader className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-sm text-surface-900 font-bold">Eskom Direct</CardTitle>
                      <CardDescription className="text-xs text-surface-500">
                        {eskomPlan?.tariffName || 'Eskom Direct Tariff'} · {eskomPlan?.effectiveFiscalYear || 'Current'}
                      </CardDescription>
                    </div>
                    <Badge variant="outline" className="text-xs border-surface-300 text-surface-700 bg-surface-50">
                      Independent Branch
                    </Badge>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3 bg-surface-50 rounded-lg border border-surface-200 text-center">
                        <div className="text-[10px] text-surface-500 uppercase tracking-wider font-bold">Annual Yield</div>
                        <div className="text-lg font-bold text-surface-900 font-mono">
                          {Math.round(eskomCausal.totalPvYieldKwh).toLocaleString()} kWh/yr
                        </div>
                      </div>
                      <div className="p-3 bg-surface-50 rounded-lg border border-surface-200 text-center">
                        <div className="text-[10px] text-surface-500 uppercase tracking-wider font-bold">Simple Payback</div>
                        <div className="text-lg font-bold text-surface-900 font-mono">
                          {formatPayback(assessmentResult.eskomFinancing.baseMetrics.simplePaybackYears)}
                        </div>
                      </div>
                    </div>
                    <div className="p-3 bg-surface-50 rounded-lg border border-surface-200 space-y-1.5">
                      <div className="text-[10px] text-surface-500 uppercase tracking-wider font-bold mb-1">
                        Dispatch &amp; Lifecycle Summary
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>Self-Consumption</span>
                        <span className="font-bold text-surface-900">{eskomCausal.selfConsumptionPercent.toFixed(1)}%</span>
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>Grid Export</span>
                        <span className="font-bold text-surface-900">
                          {Math.round(eskomCausal.totalGridExportKwh).toLocaleString()} kWh
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>Year-1 Net Savings</span>
                        <span className="font-bold text-surface-900 font-mono">
                          {formatZar(eskomCausal.totalSavingsZar)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>20-Year NPV (Est. CapEx {formatZar(assessmentResult.estimatedCapexZar)})</span>
                        <span className="font-bold text-surface-900 font-mono">
                          {formatZar(assessmentResult.eskomFinancing.baseMetrics.netPresentValueZar)}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 p-2 bg-state-warning-bg border border-state-warning-border rounded-lg">
                      <div className="flex items-center gap-2 text-xs text-state-warning">
                        <span>Eskom tariff schedule applied independently without assuming municipal feed-in credit.</span>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px]">
                      <ProvenanceBadge status="ESTIMATED" citation="Modelled dispatch & 20-year lifecycle financing" />
                      <ProvenanceBadge status="SOURCE-BACKED" citation={eskomPlan?.sourceCitation || 'Eskom tariff schedule'} />
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>

            {/* Perfect-foresight ceiling note */}
            <Card className="bg-surface-50 border border-surface-200">
              <CardContent className="p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-surface-600">
                  <Compass className="h-3.5 w-3.5 text-surface-500" aria-hidden="true" />
                  <span className="font-medium text-surface-700">Perfect-foresight upper bound:</span>
                  <span className="text-surface-900 font-semibold font-mono">{formatZar(ceilingHighlight)}/yr</span>
                  <span>
                    vs causal savings{' '}
                    {showCoct && showEskom
                      ? `${formatZar(Math.min(coctCausal.totalSavingsZar, eskomCausal.totalSavingsZar))}–${formatZar(Math.max(coctCausal.totalSavingsZar, eskomCausal.totalSavingsZar))}/yr`
                      : showCoct
                        ? `${formatZar(coctCausal.totalSavingsZar)}/yr`
                        : `${formatZar(eskomCausal.totalSavingsZar)}/yr`}
                  </span>
                  <span className="ml-auto text-[11px] italic text-surface-500">
                    Upper bound shown as secondary reference only
                  </span>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="reports" className="mt-4 space-y-4">
            {downloadError && (
              <Card className="p-3 bg-state-error-bg border border-state-error-border" role="alert">
                <div className="flex items-center gap-2 text-xs text-state-error">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{downloadError}</span>
                </div>
              </Card>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Card className="bg-surface-100 border-surface-200 shadow-sm">
                <CardHeader className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-sm text-surface-900 font-bold">Plain Report</CardTitle>
                    <CardDescription className="text-xs text-surface-500">Included · downloadable PDF</CardDescription>
                  </div>
                  <Badge variant="outline" className="text-xs bg-state-success-bg text-state-success border-state-success-border">
                    Included
                  </Badge>
                </CardHeader>
                <CardContent>
                  <p className="text-xs text-surface-600 mb-3">
                    Dated screening report with methodology, source provenance, and caveats.
                    Economics not sealed — for informational use only.
                  </p>
                  <Button
                    type="button"
                    onClick={() => void downloadReport('plain')}
                    disabled={downloadingFormat !== null}
                    className="w-full"
                  >
                    {downloadingFormat === 'plain' ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                        Generating PDF…
                      </>
                    ) : (
                      <>
                        <Download className="h-4 w-4 mr-2" aria-hidden="true" />
                        Download Plain Report (PDF)
                      </>
                    )}
                  </Button>
                </CardContent>
              </Card>

              <Card className="bg-surface-100 border-surface-200 shadow-sm">
                <CardHeader className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-sm text-surface-900 font-bold">Sealed Report</CardTitle>
                    <CardDescription className="text-xs text-surface-500">Paid · entitlement-gated</CardDescription>
                  </div>
                  <Badge variant="outline" className="text-xs bg-surface-100 text-surface-500 border-surface-200">
                    Paid
                  </Badge>
                </CardHeader>
                <CardContent>
                  <p className="text-xs text-surface-600 mb-3">
                    Evidence manifest sealed with SHA-256 over source-snapshot bytes for verifiable
                    submissions. Upgrade your workspace plan in self-serve billing to unlock sealed
                    reports.
                  </p>
                  <Button
                    type="button"
                    onClick={() => void downloadReport('sealed')}
                    disabled={downloadingFormat !== null}
                    className="w-full"
                  >
                    {downloadingFormat === 'sealed' ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" />
                        Generating Sealed PDF…
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 mr-2" aria-hidden="true" />
                        {entitled ? 'Download Sealed Report (PDF)' : 'Upgrade for Sealed Report'}
                      </>
                    )}
                  </Button>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
};
