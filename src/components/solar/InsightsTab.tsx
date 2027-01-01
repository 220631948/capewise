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

import React, { useState, useEffect, useCallback } from 'react';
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
import { formatZar } from '@/utils/formatters';
import { auth } from '@/lib/firebase';
import type { TwoBranchComparisonResult } from '@/types/solarDispatch';
import type { FinancingSensitivityAnalysis } from '@/types/solarFinancing';
import type { Position2D, SolarSite } from '@/types/solar';
import {
  MIN_SOLAR_RADIATION_KWH_M2_YEAR,
  MAX_SOLAR_RADIATION_KWH_M2_YEAR,
  MIN_BREAKER_RATING_KVA,
  MAX_BREAKER_RATING_KVA,
} from '@/services/solar/solarReportDefaults';

type Distributor = 'coct' | 'eskom' | 'both';

interface AssessmentConfig {
  systemKwp: number;
  batteryKwh: number;
  azimuth: number;
  tilt: number;
  distributor: Distributor;
}

interface AssessmentResultState {
  siteId: string;
  coordinates: Position2D | null;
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

const SOLAR_ZAR_OPTIONS = { spaceAfterSymbol: true } as const;

function formatPayback(years: number | null | undefined): string {
  if (years === null || years === undefined || !Number.isFinite(years)) {
    return 'N/A';
  }
  return `${years.toFixed(1)} yrs`;
}

export const InsightsTab: React.FC = () => {
  const [entitled, setEntitled] = useState(false);
  const [sites, setSites] = useState<SolarSite[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState<string>('');
  const [config, setConfig] = useState<AssessmentConfig>({
    systemKwp: 5,
    batteryKwh: 10,
    azimuth: 0,
    tilt: 15,
    distributor: 'both',
  });
  const [running, setRunning] = useState(false);
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [stageProgress, setStageProgress] = useState<string>('');
  const [assessmentError, setAssessmentError] = useState<string | null>(null);
  const [assessmentResult, setAssessmentResult] = useState<AssessmentResultState | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'results' | 'reports'>('results');
  const [downloadingFormat, setDownloadingFormat] = useState<'plain' | 'sealed' | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [breakerRatingInput, setBreakerRatingInput] = useState<string>('');
  const [solarRadiationInput, setSolarRadiationInput] = useState<string>('');
  const [requireRadiationInput, setRequireRadiationInput] = useState(false);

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

  // Load tenant-scoped solar sites so sealed dossiers bind to verified site coordinates
  useEffect(() => {
    let active = true;
    const loadSites = async () => {
      try {
        const headers = await buildAuthHeaders(false);
        const res = await fetch(resolveApiUrl('/api/solar/sites'), { headers });
        if (!res.ok) return;
        const payload = await res.json().catch(() => ({}));
        const list = Array.isArray(payload?.sites) ? (payload.sites as SolarSite[]) : [];
        if (active) {
          setSites(list);
          setSelectedSiteId((prev) => {
            if (prev && list.some((s) => s.id === prev)) return prev;
            return list[0]?.id ?? '';
          });
        }
      } catch {
        // Non-blocking: plain screening remains available without saved sites
      }
    };

    void loadSites();
    return () => {
      active = false;
    };
  }, [buildAuthHeaders]);

  const selectedSite = sites.find((s) => s.id === selectedSiteId) ?? null;

  // Prefill electrical breaker rating and solar radiation when switching sites
  useEffect(() => {
    setBreakerRatingInput(
      selectedSite?.mainCircuitBreakerRatingKva !== undefined
        ? String(selectedSite.mainCircuitBreakerRatingKva)
        : ''
    );
    setSolarRadiationInput(
      selectedSite?.solarRadiationKwhM2Year !== undefined
        ? String(selectedSite.solarRadiationKwhM2Year)
        : ''
    );
    setRequireRadiationInput(false);
    setDownloadError(null);
    // Intentionally keyed on selectedSite?.id so PATCH updates to the active site
    // do not clobber in-flight error messages or manual radiation prompts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSite?.id]);

  const buildSimulationPayload = useCallback(
    (siteId: string) => ({
      siteId,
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
    }),
    [config]
  );

  const handleRunAssessment = async () => {
    setRunning(true);
    setAssessmentError(null);
    setDownloadError(null);
    const runId = selectedSite?.id || `assessment_${crypto.randomUUID().slice(0, 8)}`;
    const activeCoordinates = selectedSite?.centerCoordinate ?? null;
    setAssessmentId(runId);
    setStageProgress('Running two-branch CoCT & Eskom dispatch simulation…');

    try {
      const headers = await buildAuthHeaders(true);
      const simPayload = buildSimulationPayload(runId);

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
        siteId: runId,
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

    const trimmedBreaker = breakerRatingInput.trim();
    const parsedBreaker = trimmedBreaker === '' ? undefined : Number(trimmedBreaker);
    const trimmedRadiation = solarRadiationInput.trim();
    const parsedRadiation = trimmedRadiation === '' ? undefined : Number(trimmedRadiation);

    if (format === 'sealed') {
      if (parsedBreaker === undefined) {
        setDownloadError(
          `Main circuit breaker rating is required for sealed reports (${MIN_BREAKER_RATING_KVA}–${MAX_BREAKER_RATING_KVA.toLocaleString()} kVA). Enter a value below and try again.`
        );
        return;
      }
      if (
        !Number.isFinite(parsedBreaker) ||
        parsedBreaker < MIN_BREAKER_RATING_KVA ||
        parsedBreaker > MAX_BREAKER_RATING_KVA
      ) {
        setDownloadError(
          `Main circuit breaker rating must be between ${MIN_BREAKER_RATING_KVA} and ${MAX_BREAKER_RATING_KVA.toLocaleString()} kVA.`
        );
        return;
      }
    } else if (
      parsedBreaker !== undefined &&
      (!Number.isFinite(parsedBreaker) ||
        parsedBreaker < MIN_BREAKER_RATING_KVA ||
        parsedBreaker > MAX_BREAKER_RATING_KVA)
    ) {
      setDownloadError(
        `Main circuit breaker rating must be between ${MIN_BREAKER_RATING_KVA} and ${MAX_BREAKER_RATING_KVA.toLocaleString()} kVA.`
      );
      return;
    }

    if (
      parsedRadiation !== undefined &&
      (!Number.isFinite(parsedRadiation) ||
        parsedRadiation < MIN_SOLAR_RADIATION_KWH_M2_YEAR ||
        parsedRadiation > MAX_SOLAR_RADIATION_KWH_M2_YEAR)
    ) {
      setDownloadError(
        `Annual solar radiation must be between ${MIN_SOLAR_RADIATION_KWH_M2_YEAR} and ${MAX_SOLAR_RADIATION_KWH_M2_YEAR.toLocaleString()} kWh/m²/year.`
      );
      return;
    }

    setDownloadingFormat(format);
    setDownloadError(null);
    try {
      const headers = await buildAuthHeaders(true);
      const siteId =
        assessmentResult?.siteId ||
        selectedSite?.id ||
        assessmentId ||
        `assessment_${crypto.randomUUID().slice(0, 8)}`;
      const simPayload = buildSimulationPayload(siteId);
      const estimatedCapexZar =
        assessmentResult?.estimatedCapexZar ??
        estimateSystemCapexZar(config.systemKwp, config.batteryKwh);
      const coordinates = assessmentResult?.coordinates ?? selectedSite?.centerCoordinate ?? null;

      // Persist updated site attributes to the selected site when sealing
      if (format === 'sealed' && selectedSite && siteId === selectedSite.id) {
        const patchBody: Record<string, number> = {};
        if (parsedBreaker !== undefined && parsedBreaker !== selectedSite.mainCircuitBreakerRatingKva) {
          patchBody.mainCircuitBreakerRatingKva = parsedBreaker;
        }
        if (parsedRadiation !== undefined && parsedRadiation !== selectedSite.solarRadiationKwhM2Year) {
          patchBody.solarRadiationKwhM2Year = parsedRadiation;
        }
        if (Object.keys(patchBody).length > 0) {
          const patchRes = await fetch(
            resolveApiUrl(`/api/solar/sites/${encodeURIComponent(selectedSite.id)}`),
            {
              method: 'PATCH',
              headers,
              body: JSON.stringify(patchBody),
            }
          );
          if (patchRes.ok) {
            const patchPayload = await patchRes.json().catch(() => ({}));
            if (patchPayload?.site) {
              setSites((prev) =>
                prev.map((s) => (s.id === selectedSite.id ? (patchPayload.site as SolarSite) : s))
              );
            }
          }
        }
      }

      const response = await fetch(resolveApiUrl('/api/solar/reports/dossier'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...simPayload,
          ...(coordinates ? { coordinates } : {}),
          systemCapexZar: estimatedCapexZar,
          ...(parsedBreaker !== undefined ? { mainCircuitBreakerRatingKva: parsedBreaker } : {}),
          ...(parsedRadiation !== undefined ? { solarRadiationKwhM2Year: parsedRadiation } : {}),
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

      if (response.status === 400 && payload?.code === 'MISSING_SOLAR_RADIATION') {
        setRequireRadiationInput(true);
        setDownloadError(
          payload?.error ||
            `PVGIS meteorological data is unavailable for this site. Enter annual solar radiation (${MIN_SOLAR_RADIATION_KWH_M2_YEAR}–${MAX_SOLAR_RADIATION_KWH_M2_YEAR.toLocaleString()} kWh/m²/year) below and retry.`
        );
        return;
      }

      if (!response.ok || typeof payload?.pdfBase64 !== 'string' || payload.pdfBase64.length === 0) {
        throw new Error(payload?.error || `Report generation failed (HTTP ${response.status}).`);
      }

      setRequireRadiationInput(false);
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
          {sites.length > 0 && (
            <div className="space-y-2">
              <label htmlFor="insights-site-select" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Captured Site
              </label>
              <select
                id="insights-site-select"
                value={selectedSiteId}
                onChange={(e) => setSelectedSiteId(e.target.value)}
                className="w-full p-2 bg-muted border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name} ({site.centerCoordinate[1].toFixed(4)}, {site.centerCoordinate[0].toFixed(4)})
                  </option>
                ))}
              </select>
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
                  onChange={(e) => setConfig({ ...config, systemKwp: Math.max(0, Number(e.target.value) || 0) })}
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
            <div className="space-y-2">
              <label htmlFor="insights-breaker-kva" className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                Main Circuit Breaker (kVA)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="insights-breaker-kva"
                  type="number"
                  min={MIN_BREAKER_RATING_KVA}
                  max={MAX_BREAKER_RATING_KVA}
                  step="any"
                  value={breakerRatingInput}
                  onChange={(e) => setBreakerRatingInput(e.target.value)}
                  placeholder="e.g. 13.8"
                  className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">kVA</span>
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="insights-solar-radiation" className="text-xs font-semibold text-surface-600 uppercase tracking-wider">
                Solar Radiation (kWh/m²/yr)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="insights-solar-radiation"
                  type="number"
                  min={MIN_SOLAR_RADIATION_KWH_M2_YEAR}
                  max={MAX_SOLAR_RADIATION_KWH_M2_YEAR}
                  step="any"
                  value={solarRadiationInput}
                  onChange={(e) => setSolarRadiationInput(e.target.value)}
                  placeholder="Auto via PVGIS"
                  className="w-full p-2 bg-surface-50 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <span className="text-xs text-surface-500">Optional</span>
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
                    <Badge variant="outline" className="text-xs border-primary-tint text-fg-primary-tint bg-primary-tint">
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
                          {formatZar(coctCausal.totalSavingsZar, SOLAR_ZAR_OPTIONS)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>20-Year NPV (Est. CapEx {formatZar(assessmentResult.estimatedCapexZar, SOLAR_ZAR_OPTIONS)})</span>
                        <span className="font-bold text-surface-900 font-mono">
                          {formatZar(assessmentResult.coctFinancing.baseMetrics.netPresentValueZar, SOLAR_ZAR_OPTIONS)}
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
                          {formatZar(eskomCausal.totalSavingsZar, SOLAR_ZAR_OPTIONS)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-surface-600">
                        <span>20-Year NPV (Est. CapEx {formatZar(assessmentResult.estimatedCapexZar, SOLAR_ZAR_OPTIONS)})</span>
                        <span className="font-bold text-surface-900 font-mono">
                          {formatZar(assessmentResult.eskomFinancing.baseMetrics.netPresentValueZar, SOLAR_ZAR_OPTIONS)}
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
                  <span className="text-surface-900 font-semibold font-mono">{formatZar(ceilingHighlight, SOLAR_ZAR_OPTIONS)}/yr</span>
                  <span>
                    vs causal savings{' '}
                    {showCoct && showEskom
                      ? `${formatZar(Math.min(coctCausal.totalSavingsZar, eskomCausal.totalSavingsZar), SOLAR_ZAR_OPTIONS)}–${formatZar(Math.max(coctCausal.totalSavingsZar, eskomCausal.totalSavingsZar), SOLAR_ZAR_OPTIONS)}/yr`
                      : showCoct
                        ? `${formatZar(coctCausal.totalSavingsZar, SOLAR_ZAR_OPTIONS)}/yr`
                        : `${formatZar(eskomCausal.totalSavingsZar, SOLAR_ZAR_OPTIONS)}/yr`}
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
                <CardContent className="space-y-3">
                  <p className="text-xs text-surface-600">
                    Evidence manifest sealed with SHA-256 over source-snapshot bytes for verifiable
                    submissions. Upgrade your workspace plan in self-serve billing to unlock sealed
                    reports.
                  </p>

                  {entitled && (selectedSite?.mainCircuitBreakerRatingKva === undefined || requireRadiationInput) && (
                    <div className="p-3 rounded-lg bg-surface-50 border border-surface-200 space-y-2">
                      <p className="text-xs font-semibold text-surface-800">
                        Required Site Attributes for Sealed Report
                      </p>
                      {selectedSite?.mainCircuitBreakerRatingKva === undefined && (
                        <div className="space-y-1">
                          <label htmlFor="sealed-preflight-breaker" className="text-xs font-medium text-surface-700">
                            Main Circuit Breaker Rating ({MIN_BREAKER_RATING_KVA}–{MAX_BREAKER_RATING_KVA.toLocaleString()} kVA) *
                          </label>
                          <input
                            id="sealed-preflight-breaker"
                            type="number"
                            min={MIN_BREAKER_RATING_KVA}
                            max={MAX_BREAKER_RATING_KVA}
                            step="any"
                            value={breakerRatingInput}
                            onChange={(e) => setBreakerRatingInput(e.target.value)}
                            placeholder="e.g. 13.8 (60A single-phase)"
                            className="w-full px-3 py-1.5 bg-surface-100 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          />
                        </div>
                      )}
                      {requireRadiationInput && (
                        <div className="space-y-1">
                          <label htmlFor="sealed-preflight-radiation" className="text-xs font-medium text-surface-700">
                            Annual Solar Radiation ({MIN_SOLAR_RADIATION_KWH_M2_YEAR}–{MAX_SOLAR_RADIATION_KWH_M2_YEAR.toLocaleString()} kWh/m²/yr) *
                          </label>
                          <input
                            id="sealed-preflight-radiation"
                            type="number"
                            min={MIN_SOLAR_RADIATION_KWH_M2_YEAR}
                            max={MAX_SOLAR_RADIATION_KWH_M2_YEAR}
                            step="any"
                            value={solarRadiationInput}
                            onChange={(e) => setSolarRadiationInput(e.target.value)}
                            placeholder="e.g. 1895"
                            className="w-full px-3 py-1.5 bg-surface-100 border border-border-control rounded-lg text-sm text-surface-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          />
                        </div>
                      )}
                    </div>
                  )}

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
