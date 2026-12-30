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
 *   - Assessment configuration panel (saved site, system kWp, battery kWh & replacement, azimuth, tilt, tariff class, distributor)
 *   - Load profile: uses synthetic annual load profiles (customer CSV upload deferred)
 *   - Tariff transparency: fetches tariff plans and staleness alerts (STALE_SOON / STALE_EXPIRED)
 *   - Run assessment → POST /api/solar/dispatch/compare & POST /api/solar/financing/calculate
 *   - Results view: two-column CoCT/Eskom diff (causal primary, ceiling secondary)
 *   - Report download: Plain (free) + Sealed (entitlement-gated) via POST /api/solar/reports/dossier
 *   - Provenance badges on every figure (Verified / Modelled / Assumed / Unavailable)
 *   - Compute budget enforced: max 30s/assessment, max 3 concurrent/tenant
 *
 * ARCHITECTURE ROLE:
 *   Insights tab of /app/solar. Paid, authenticated, entitlement-gated.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Loaded tenant solar sites from /api/solar/sites so assessments
 *     and dossier exports include the selected site's coordinates and
 *     estimatedCapexZar, and handled HTTP 402 responses by dispatching
 *     COMMERCIAL_CHECKOUT_EVENT.
 *   - 2026-12-24: Dispatched COMMERCIAL_CHECKOUT_EVENT with feature 'solar_sealed_report'
 *     so sealed-report upgrade clicks route through role-aware self-serve billing, and
 *     updated paywall notice/CTA copy accordingly.
 *   - 2026-12-21: Removed internal ticket IDs from user-facing paywall copy,
 *     enabled the Request Entitlement button when non-entitled, and routed
 *     clicks to /pilot?intent=single_dossier&source=solar_sealed_report.
 * ============================================================
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Zap,
  FileText,
  TrendingUp,
  Download,
  Lock,
  Loader2,
  Compass,
  AlertCircle,
  AlertTriangle,
  Info,
  RefreshCw,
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
import type { Position2D, SolarSite } from '@/types/solar';
import type {
  CustomerTariffClass,
  TariffPlan,
  TwoBranchComparisonResult,
} from '@/types/solarDispatch';
import type {
  BatteryReplacementSpec,
  FinancingSensitivityAnalysis,
} from '@/types/solarFinancing';
import type { TariffStalenessWarning } from '@/types/solarReport';

type Distributor = 'coct' | 'eskom' | 'both';
type SelectableTariffClass = Extract<CustomerTariffClass, 'RESIDENTIAL' | 'COMMERCIAL_SMALL'>;

const DEFAULT_BATTERY_REPLACEMENT_YEAR = 10;
const BATTERY_CAPEX_ZAR_PER_KWH = 6_500;

const TARIFF_CLASS_LABELS: Record<SelectableTariffClass, string> = {
  RESIDENTIAL: 'Residential',
  COMMERCIAL_SMALL: 'Small Commercial',
};

export interface InsightsTabProps {
  selectedSite?: SolarSite | null;
  onSelectSite?: (site: SolarSite | null) => void;
}

interface AssessmentConfig {
  systemKwp: number;
  batteryKwh: number;
  batteryReplacementYear: number;
  batteryReplacementCostZar: number;
  azimuth: number;
  tilt: number;
  distributor: Distributor;
  tariffClass: SelectableTariffClass;
}

interface AssessmentResultState {
  siteId: string;
  siteName: string | null;
  coordinates: Position2D | null;
  comparison: TwoBranchComparisonResult;
  coctFinancing: FinancingSensitivityAnalysis;
  eskomFinancing: FinancingSensitivityAnalysis;
  estimatedCapexZar: number;
}

function estimateBatteryCapexZar(batteryKwh: number): number {
  return Math.round(Math.max(0, batteryKwh) * BATTERY_CAPEX_ZAR_PER_KWH);
}

function estimateSystemCapexZar(systemKwp: number, batteryKwh: number): number {
  const pvCost = Math.max(0, systemKwp) * 15_000;
  const batteryCost = estimateBatteryCapexZar(batteryKwh);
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

export const InsightsTab: React.FC<InsightsTabProps> = ({
  selectedSite = null,
  onSelectSite,
}) => {
  const initialPrimaryRoof = selectedSite?.roofCaptures[0];
  const [entitled, setEntitled] = useState(false);
  const [savedSites, setSavedSites] = useState<SolarSite[]>([]);
  const [sitesLoading, setSitesLoading] = useState(true);
  const [sitesError, setSitesError] = useState<string | null>(null);
  const [selectedSiteId, setSelectedSiteId] = useState<string>(selectedSite?.id ?? '');
  const [tariffPlans, setTariffPlans] = useState<TariffPlan[]>([]);
  const [stalenessWarnings, setStalenessWarnings] = useState<TariffStalenessWarning[]>([]);
  const [batteryCostCustom, setBatteryCostCustom] = useState(false);
  const lastPrefilledSiteIdRef = useRef<string | null>(selectedSite?.id ?? null);
  const [config, setConfig] = useState<AssessmentConfig>({
    systemKwp: 5,
    batteryKwh: 10,
    batteryReplacementYear: DEFAULT_BATTERY_REPLACEMENT_YEAR,
    batteryReplacementCostZar: estimateBatteryCapexZar(10),
    azimuth:
      initialPrimaryRoof && Number.isFinite(initialPrimaryRoof.azimuthDegrees)
        ? initialPrimaryRoof.azimuthDegrees
        : 0,
    tilt:
      initialPrimaryRoof && Number.isFinite(initialPrimaryRoof.pitchDegrees)
        ? initialPrimaryRoof.pitchDegrees
        : 15,
    distributor: 'both',
    tariffClass: 'RESIDENTIAL',
  });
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

  const availableSites = useMemo(() => {
    if (!selectedSite) return savedSites;
    if (savedSites.some((site) => site.id === selectedSite.id)) {
      return savedSites;
    }
    return [selectedSite, ...savedSites];
  }, [savedSites, selectedSite]);

  const activeSavedSite = useMemo(
    () => availableSites.find((site) => site.id === selectedSiteId) ?? null,
    [availableSites, selectedSiteId]
  );

  const availableTariffClasses = useMemo<SelectableTariffClass[]>(() => {
    const allowed: SelectableTariffClass[] = ['RESIDENTIAL', 'COMMERCIAL_SMALL'];
    const found = new Set<SelectableTariffClass>();
    for (const plan of tariffPlans) {
      if (plan.tariffClass === 'RESIDENTIAL' || plan.tariffClass === 'COMMERCIAL_SMALL') {
        found.add(plan.tariffClass);
      }
    }
    if (found.size === 0) return allowed;
    return allowed.filter((cls) => found.has(cls));
  }, [tariffPlans]);

  const matchingTariffPlans = useMemo(
    () => tariffPlans.filter((plan) => plan.tariffClass === config.tariffClass),
    [tariffPlans, config.tariffClass]
  );

  // Sync external selected site handoff from SitesTab / SolarPage
  useEffect(() => {
    if (!selectedSite) return;
    setSelectedSiteId(selectedSite.id);
  }, [selectedSite]);

  // Pre-fill roof azimuth/tilt whenever the active saved site changes
  useEffect(() => {
    if (!activeSavedSite) {
      lastPrefilledSiteIdRef.current = null;
      return;
    }
    if (lastPrefilledSiteIdRef.current === activeSavedSite.id) {
      return;
    }
    lastPrefilledSiteIdRef.current = activeSavedSite.id;
    const primaryRoof = activeSavedSite.roofCaptures[0];
    if (primaryRoof) {
      setConfig((prev) => ({
        ...prev,
        azimuth: Number.isFinite(primaryRoof.azimuthDegrees) ? primaryRoof.azimuthDegrees : prev.azimuth,
        tilt: Number.isFinite(primaryRoof.pitchDegrees) ? primaryRoof.pitchDegrees : prev.tilt,
      }));
    }
  }, [activeSavedSite]);

  // Load saved tenant sites, tariff plans, and tariff staleness alerts on mount
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const loadWorkbenchData = async () => {
      setSitesLoading(true);
      setSitesError(null);
      const headers = await buildAuthHeaders(false);

      const [sitesOutcome, plansOutcome, stalenessOutcome] = await Promise.allSettled([
        fetch(resolveApiUrl('/api/solar/sites'), { headers, signal: controller.signal }),
        fetch(resolveApiUrl('/api/solar/tariffs/plans'), { headers, signal: controller.signal }),
        fetch(resolveApiUrl('/api/solar/tariffs/staleness'), { headers, signal: controller.signal }),
      ]);

      if (!active || controller.signal.aborted) return;

      if (sitesOutcome.status === 'fulfilled') {
        const res = sitesOutcome.value;
        const payload = await res.json().catch(() => ({}));
        if (res.ok && Array.isArray(payload?.sites)) {
          const list = payload.sites as SolarSite[];
          setSavedSites(list);
          setSelectedSiteId((prev) => prev || (list[0]?.id ?? ''));
        } else if (!res.ok) {
          setSitesError(payload?.error || `Unable to load saved sites (HTTP ${res.status}).`);
        }
      } else {
        setSitesError('Unable to load saved sites; ad-hoc screening remains available.');
      }
      setSitesLoading(false);

      if (plansOutcome.status === 'fulfilled' && plansOutcome.value.ok) {
        const payload = await plansOutcome.value.json().catch(() => ({}));
        if (Array.isArray(payload?.plans)) {
          setTariffPlans(payload.plans as TariffPlan[]);
        }
      }

      if (stalenessOutcome.status === 'fulfilled' && stalenessOutcome.value.ok) {
        const payload = await stalenessOutcome.value.json().catch(() => ({}));
        if (Array.isArray(payload?.warnings)) {
          const activeWarnings = (payload.warnings as TariffStalenessWarning[]).filter(
            (w) => w.severity === 'STALE_SOON' || w.severity === 'STALE_EXPIRED'
          );
          setStalenessWarnings(activeWarnings);
        }
      }
    };

    void loadWorkbenchData();
    return () => {
      active = false;
      controller.abort();
    };
  }, [buildAuthHeaders]);

  const handleSavedSiteChange = (nextSiteId: string) => {
    setSelectedSiteId(nextSiteId);
    const chosen = availableSites.find((site) => site.id === nextSiteId) ?? null;
    onSelectSite?.(chosen);
    const primaryRoof = chosen?.roofCaptures[0];
    if (primaryRoof) {
      setConfig((prev) => ({
        ...prev,
        azimuth: Number.isFinite(primaryRoof.azimuthDegrees) ? primaryRoof.azimuthDegrees : prev.azimuth,
        tilt: Number.isFinite(primaryRoof.pitchDegrees) ? primaryRoof.pitchDegrees : prev.tilt,
      }));
    }
  };

  const handleBatteryKwhChange = (nextBatteryKwh: number) => {
    const normalizedKwh = Math.max(0, nextBatteryKwh);
    setConfig((prev) => ({
      ...prev,
      batteryKwh: normalizedKwh,
      batteryReplacementCostZar: batteryCostCustom
        ? prev.batteryReplacementCostZar
        : estimateBatteryCapexZar(normalizedKwh),
    }));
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

  const buildBatteryReplacement = useCallback((): BatteryReplacementSpec | null => {
    if (config.batteryKwh <= 0) {
      return null;
    }
    return {
      replacementYear: Math.max(1, Math.min(20, Math.round(config.batteryReplacementYear))),
      replacementCostZar: Math.max(0, Math.round(config.batteryReplacementCostZar)),
    };
  }, [config.batteryKwh, config.batteryReplacementYear, config.batteryReplacementCostZar]);

  const buildSimulationPayload = useCallback(
    (siteId: string) => ({
      siteId,
      tariffClass: config.tariffClass,
      pv: {
        systemCapacityKwp: config.systemKwp,
        derateFactor: 0.85,
        azimuthDegrees: config.azimuth,
        tiltDegrees: config.tilt,
      },
      ...(config.batteryKwh > 0
        ? {
            battery: {
              capacityKwh: config.batteryKwh,
              maxContinuousPowerKw: Math.max(1, Number((config.batteryKwh * 0.5).toFixed(2))),
              roundTripEfficiency: 0.9,
              minSocPercent: 10,
              maxSocPercent: 95,
              initialSocPercent: 50,
            },
          }
        : {}),
    }),
    [config]
  );

  const handleRunAssessment = async () => {
    setRunning(true);
    setAssessmentError(null);
    setDownloadError(null);
    const effectiveSiteId = activeSavedSite
      ? activeSavedSite.id
      : `assessment_${crypto.randomUUID().slice(0, 8)}`;
    const activeCoordinates = activeSavedSite?.centerCoordinate ?? null;
    setAssessmentId(effectiveSiteId);
    setStageProgress('Running two-branch CoCT & Eskom dispatch simulation…');

    try {
      const headers = await buildAuthHeaders(true);
      const simPayload = buildSimulationPayload(effectiveSiteId);
      const batteryReplacement = buildBatteryReplacement();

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
            ...(batteryReplacement ? { batteryReplacement } : {}),
          }),
        }),
        fetch(resolveApiUrl('/api/solar/financing/calculate'), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            systemCapexZar: estimatedCapexZar,
            year1SavingsZar: Math.max(0, comparison.eskomBranch.causalSummary.totalSavingsZar),
            systemLifespanYears: 20,
            ...(batteryReplacement ? { batteryReplacement } : {}),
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
        siteId: effectiveSiteId,
        siteName: activeSavedSite?.name ?? null,
        coordinates: activeCoordinates,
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
    const dispatchCheckoutEvent = () => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
            detail: { feature: 'solar_sealed_report' },
          })
        );
      }
    };

    if (format === 'sealed' && !entitled) {
      dispatchCheckoutEvent();
      return;
    }

    setDownloadingFormat(format);
    setDownloadError(null);
    try {
      const headers = await buildAuthHeaders(true);
      const siteId =
        activeSavedSite?.id ||
        assessmentResult?.siteId ||
        assessmentId ||
        `assessment_${crypto.randomUUID().slice(0, 8)}`;
      const simPayload = buildSimulationPayload(siteId);
      const batteryReplacement = buildBatteryReplacement();
      const estimatedCapexZar =
        assessmentResult?.estimatedCapexZar ??
        estimateSystemCapexZar(config.systemKwp, config.batteryKwh);
      const coordinates =
        activeSavedSite?.centerCoordinate ?? assessmentResult?.coordinates ?? null;

      const response = await fetch(resolveApiUrl('/api/solar/reports/dossier'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...simPayload,
          ...(batteryReplacement ? { batteryReplacement } : {}),
          ...(coordinates ? { coordinates } : {}),
          systemCapexZar: estimatedCapexZar,
          tier: format === 'sealed' ? 'SEALED' : 'PLAIN',
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (response.status === 402) {
        setEntitled(false);
        setDownloadError(
          payload?.error || 'An active paid plan with remaining export quota is required for sealed reports.'
        );
        dispatchCheckoutEvent();
        return;
      }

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

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Entitlement notice */}
      {!entitled && (
        <Card className="p-4 bg-state-warning-bg border border-state-warning-border shadow-sm">
          <div className="flex items-start gap-3">
            <Lock className="h-4 w-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex-1">
              <p className="text-sm text-fg-primary font-medium">Sealed reports require a paid plan</p>
              <p className="text-xs text-fg-secondary mt-1">
                Plain reports are free. Sealed reports bind the evidence manifest with a SHA-256
                cryptographic seal for formal submissions. Upgrade your workspace plan from the
                Reports tab for self-serve access.
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Tariff Staleness Alert Banner */}
      {stalenessWarnings.length > 0 && (
        <Card
          role="alert"
          className={`p-4 shadow-sm border ${
            stalenessWarnings.some((w) => w.severity === 'STALE_EXPIRED')
              ? 'bg-state-error-bg border-state-error-border'
              : 'bg-state-warning-bg border-state-warning-border'
          }`}
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className={`h-4 w-4 shrink-0 mt-0.5 ${
                stalenessWarnings.some((w) => w.severity === 'STALE_EXPIRED')
                  ? 'text-state-error'
                  : 'text-state-warning'
              }`}
              aria-hidden="true"
            />
            <div className="flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-fg-primary">
                  Tariff schedule staleness warning
                </p>
                <Badge
                  variant="outline"
                  className={
                    stalenessWarnings.some((w) => w.severity === 'STALE_EXPIRED')
                      ? 'text-xs bg-state-error-bg text-state-error border-state-error-border'
                      : 'text-xs bg-state-warning-bg text-state-warning border-state-warning-border'
                  }
                >
                  {stalenessWarnings.length} active {stalenessWarnings.length === 1 ? 'alert' : 'alerts'}
                </Badge>
              </div>
              <ul className="space-y-1.5 text-xs text-fg-secondary">
                {stalenessWarnings.map((warning) => (
                  <li key={warning.tariffPlanId} className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant="outline"
                      className={
                        warning.severity === 'STALE_EXPIRED'
                          ? 'text-[10px] bg-state-error-bg text-state-error border-state-error-border'
                          : 'text-[10px] bg-state-warning-bg text-state-warning border-state-warning-border'
                      }
                    >
                      {warning.severity === 'STALE_EXPIRED' ? 'Expired' : 'Expiring soon'}
                    </Badge>
                    <span>{warning.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      )}

      {/* Assessment Configuration */}
      <Card className="bg-elevated border-border-default shadow-sm">
        <CardHeader>
          <CardTitle className="text-lg text-fg-primary font-bold">Assessment Configuration</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Saved Site & Tariff Class Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pb-3 border-b border-border-default">
            <div className="space-y-2">
              <label htmlFor="insights-site-select" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Saved Site
              </label>
              <select
                id="insights-site-select"
                value={selectedSiteId}
                onChange={(e) => handleSavedSiteChange(e.target.value)}
                className="w-full p-2 bg-canvas border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <option value="">
                  {sitesLoading ? 'Loading saved sites… (Ad-hoc mode)' : 'Ad-hoc screening (no saved site)'}
                </option>
                {availableSites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                    {site.erfNumber ? ` (${site.erfNumber})` : ''}
                  </option>
                ))}
              </select>
              {activeSavedSite ? (
                <p className="text-xs text-fg-secondary">
                  Using persisted site <span className="font-mono font-medium text-fg-primary">{activeSavedSite.id}</span>
                  {activeSavedSite.roofCaptures[0]
                    ? ` · Roof pre-filled (${activeSavedSite.roofCaptures[0].azimuthDegrees}° azimuth, ${activeSavedSite.roofCaptures[0].pitchDegrees}° tilt)`
                    : ''}
                </p>
              ) : sitesError ? (
                <p className="text-xs text-fg-secondary">{sitesError}</p>
              ) : (
                <p className="text-xs text-fg-secondary">
                  Select a saved roof site or stay in ad-hoc mode for quick hypothetical screening.
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="insights-tariff-class" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Tariff Class
              </label>
              <select
                id="insights-tariff-class"
                value={config.tariffClass}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    tariffClass: e.target.value as SelectableTariffClass,
                  })
                }
                className="w-full p-2 bg-canvas border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {availableTariffClasses.map((tariffClass) => (
                  <option key={tariffClass} value={tariffClass}>
                    {TARIFF_CLASS_LABELS[tariffClass]}
                  </option>
                ))}
              </select>
              <p className="text-xs text-fg-secondary">
                {matchingTariffPlans.length > 0
                  ? matchingTariffPlans.map((plan) => `${plan.tariffName} (${plan.effectiveFiscalYear})`).join(' · ')
                  : 'Applied across both City of Cape Town and Eskom Direct branches.'}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <label htmlFor="insights-system-kwp" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                System Size (kWp)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="insights-system-kwp"
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={config.systemKwp}
                  onChange={(e) => setConfig({ ...config, systemKwp: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full p-2 bg-canvas border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-fg-secondary">kWp</span>
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="insights-battery-kwh" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Battery (kWh)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="insights-battery-kwh"
                  type="number"
                  min={0}
                  step={1}
                  value={config.batteryKwh}
                  onChange={(e) => handleBatteryKwhChange(Number(e.target.value) || 0)}
                  className="w-full p-2 bg-canvas border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-fg-secondary">kWh</span>
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="insights-azimuth" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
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
                  className="w-full p-2 bg-canvas border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-fg-secondary">0 = North</span>
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="insights-tilt" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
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
                  className="w-full p-2 bg-canvas border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-fg-secondary">0 = flat</span>
              </div>
            </div>
            <div className="space-y-2 flex flex-col justify-end">
              <span className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">Distributor</span>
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

          {/* Battery Replacement Schedule (active when batteryKwh > 0) */}
          {config.batteryKwh > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-border-default">
              <div className="space-y-2">
                <label htmlFor="insights-battery-replacement-year" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                  Battery Replacement Year
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="insights-battery-replacement-year"
                    type="number"
                    min={1}
                    max={20}
                    step={1}
                    value={config.batteryReplacementYear}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        batteryReplacementYear: Math.max(1, Math.min(20, Math.round(Number(e.target.value) || DEFAULT_BATTERY_REPLACEMENT_YEAR))),
                      })
                    }
                    className="w-full p-2 bg-canvas border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <span className="text-xs text-fg-secondary">yr</span>
                </div>
              </div>
              <div className="space-y-2">
                <label htmlFor="insights-battery-replacement-cost" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                  Battery Replacement Cost (ZAR)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="insights-battery-replacement-cost"
                    type="number"
                    min={0}
                    step={1000}
                    value={config.batteryReplacementCostZar}
                    onChange={(e) => {
                      setBatteryCostCustom(true);
                      setConfig({
                        ...config,
                        batteryReplacementCostZar: Math.max(0, Number(e.target.value) || 0),
                      });
                    }}
                    className="w-full p-2 bg-canvas border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <span className="text-xs text-fg-secondary">ZAR</span>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border-default">
            <span className="text-xs text-fg-secondary">
              Runs live two-branch tariff dispatch using a synthetic annual load profile and 20-year NPV/IRR lifecycle modelling.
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
            {/* Synthetic Load Provenance Notice */}
            <Card className="bg-canvas border border-border-default">
              <CardContent className="p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-fg-secondary">
                  <Info className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
                  <Badge variant="outline" className="text-[10px] bg-primary-50 text-primary-700 border-primary-200">
                    Synthetic Annual Load Profile
                  </Badge>
                  <span>
                    Assessments currently use a synthetic 8,760-hour annual load profile. Custom interval CSV load upload is not yet enabled.
                  </span>
                </div>
              </CardContent>
            </Card>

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
                      {assessmentResult.coctFinancing.baseMetrics.assumptions.batteryReplacementIncluded && (
                        <div className="flex justify-between text-xs text-fg-secondary">
                          <span>Battery Replacement</span>
                          <span className="font-semibold text-fg-primary">Included in cash flows</span>
                        </div>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px]">
                      <ProvenanceBadge status="ESTIMATED" citation="Modelled dispatch (synthetic annual load) & 20-year lifecycle financing" />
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
                      {assessmentResult.eskomFinancing.baseMetrics.assumptions.batteryReplacementIncluded && (
                        <div className="flex justify-between text-xs text-fg-secondary">
                          <span>Battery Replacement</span>
                          <span className="font-semibold text-fg-primary">Included in cash flows</span>
                        </div>
                      )}
                    </div>
                    <div className="mt-2 p-2 bg-state-warning-bg border border-state-warning-border rounded-lg">
                      <div className="flex items-center gap-2 text-xs text-state-warning">
                        <span>Eskom tariff schedule applied independently without assuming municipal feed-in credit.</span>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px]">
                      <ProvenanceBadge status="ESTIMATED" citation="Modelled dispatch (synthetic annual load) & 20-year lifecycle financing" />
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
