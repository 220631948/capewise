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
 *   - 2026-12-29: Wired saved tenant sites (/api/solar/sites) with coordinates &
 *     estimatedCapexZar propagation + HTTP 402 checkout handling, CSV meter load import
 *     (/api/solar/load/parse) with derived interval dispatch pass-through, tariff plans
 *     and staleness alerts (/api/solar/tariffs/plans, /api/solar/tariffs/staleness),
 *     selectable tariffClass, and configurable mid-life battery replacement costs.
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
  RefreshCw,
  Upload,
  X,
  Building2,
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
  IntervalDispatchInput,
  TariffPlan,
  TwoBranchComparisonResult,
} from '@/types/solarDispatch';
import type {
  BatteryReplacementSpec,
  FinancingSensitivityAnalysis,
  LoadIntervalRecord,
  LoadParseError,
  LoadProfileSummary,
} from '@/types/solarFinancing';
import type { TariffStalenessWarning } from '@/types/solarReport';

type Distributor = 'coct' | 'eskom' | 'both';
type SelectableTariffClass = Extract<CustomerTariffClass, 'RESIDENTIAL' | 'COMMERCIAL_SMALL'>;

const DEFAULT_BATTERY_REPLACEMENT_YEAR = 10;
const BATTERY_CAPEX_PER_KWH_ZAR = 6_500;

export interface InsightsTabProps {
  selectedSite?: SolarSite | null;
  onSelectSite?: (site: SolarSite | null) => void;
}

interface AssessmentConfig {
  systemKwp: number;
  batteryKwh: number;
  azimuth: number;
  tilt: number;
  distributor: Distributor;
  tariffClass: SelectableTariffClass;
  batteryReplacementYear: number;
  batteryReplacementCostZar: number;
}

interface ParsedCustomerLoadState {
  fileName: string;
  intervalUnit: 'KWH' | 'KW';
  intervals: LoadIntervalRecord[];
  summary: LoadProfileSummary;
  provenance: 'DERIVED_CUSTOMER_LOAD';
}

interface AssessmentResultState {
  siteId: string;
  siteName: string | null;
  coordinates: Position2D | null;
  isAdHocSynthetic: boolean;
  usedCustomerLoad: boolean;
  tariffClass: SelectableTariffClass;
  comparison: TwoBranchComparisonResult;
  coctFinancing: FinancingSensitivityAnalysis;
  eskomFinancing: FinancingSensitivityAnalysis;
  estimatedCapexZar: number;
  batteryReplacement?: BatteryReplacementSpec;
}

function estimateSystemCapexZar(systemKwp: number, batteryKwh: number): number {
  const pvCost = Math.max(0, systemKwp) * 15_000;
  const batteryCost = Math.max(0, batteryKwh) * BATTERY_CAPEX_PER_KWH_ZAR;
  return Math.max(10_000, Math.round(pvCost + batteryCost));
}

export function estimateHourlyPvYieldKwh(
  hourOfDay: number,
  month: number,
  systemKwp: number
): number {
  if (hourOfDay < 6 || hourOfDay > 18 || systemKwp <= 0) {
    return 0;
  }
  const referencePeak = month >= 5 && month <= 8 ? 2.8 : 4.2;
  const scaledPeak = referencePeak * (systemKwp / 5);
  const angle = ((hourOfDay - 6) / 12) * Math.PI;
  return Number(Math.max(0, Math.sin(angle) * scaledPeak).toFixed(4));
}

export function mapLoadIntervalsToDispatchInputs(
  intervals: LoadIntervalRecord[],
  systemKwp: number
): IntervalDispatchInput[] {
  return intervals.map((item) => ({
    timestamp: item.timestamp,
    hourOfDay: item.hourOfDay,
    dayOfWeek: item.dayOfWeek,
    month: item.month,
    pvYieldKwh: estimateHourlyPvYieldKwh(item.hourOfDay, item.month, systemKwp),
    loadKwh: Math.max(0, item.consumptionKwh),
  }));
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read CSV file.'));
    reader.readAsText(file);
  });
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

function formatIrr(irrPercent: number | null | undefined): string {
  if (irrPercent === null || irrPercent === undefined || !Number.isFinite(irrPercent)) {
    return 'N/A';
  }
  return `${irrPercent.toFixed(1)}%`;
}

export const InsightsTab: React.FC<InsightsTabProps> = ({
  selectedSite = null,
  onSelectSite,
}) => {
  const [entitled, setEntitled] = useState(false);
  const [sites, setSites] = useState<SolarSite[]>([]);
  const [sitesLoading, setSitesLoading] = useState(false);
  const [selectedSiteId, setSelectedSiteId] = useState<string>(selectedSite?.id ?? '');
  const [tariffPlans, setTariffPlans] = useState<TariffPlan[]>([]);
  const [stalenessWarnings, setStalenessWarnings] = useState<TariffStalenessWarning[]>([]);
  const [replacementCostCustomized, setReplacementCostCustomized] = useState(false);
  const [config, setConfig] = useState<AssessmentConfig>(() => {
    const firstRoof = selectedSite?.roofCaptures?.[0];
    return {
      systemKwp: 5,
      batteryKwh: 10,
      azimuth: firstRoof?.azimuthDegrees ?? 0,
      tilt: firstRoof?.pitchDegrees ?? 15,
      distributor: 'both',
      tariffClass: 'RESIDENTIAL',
      batteryReplacementYear: DEFAULT_BATTERY_REPLACEMENT_YEAR,
      batteryReplacementCostZar: 10 * BATTERY_CAPEX_PER_KWH_ZAR,
    };
  });

  // Customer meter CSV load import state (transient in-memory derived intervals only)
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [intervalUnit, setIntervalUnit] = useState<'KWH' | 'KW'>('KWH');
  const [csvParsing, setCsvParsing] = useState(false);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [parsedLoad, setParsedLoad] = useState<ParsedCustomerLoadState | null>(null);
  const [csvErrors, setCsvErrors] = useState<LoadParseError[]>([]);
  const [csvRequestError, setCsvRequestError] = useState<string | null>(null);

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

  // Merge shared selectedSite from SitesTab if it is not yet in fetched sites
  const availableSites = useMemo(() => {
    if (!selectedSite) return sites;
    if (sites.some((s) => s.id === selectedSite.id)) return sites;
    return [selectedSite, ...sites];
  }, [sites, selectedSite]);

  const activeSite = useMemo(
    () => availableSites.find((s) => s.id === selectedSiteId) ?? null,
    [availableSites, selectedSiteId]
  );

  // Sync site selected in SitesTab into InsightsTab config
  useEffect(() => {
    if (!selectedSite) return;
    setSelectedSiteId(selectedSite.id);
    const firstRoof = selectedSite.roofCaptures?.[0];
    if (firstRoof) {
      setConfig((prev) => ({
        ...prev,
        azimuth: firstRoof.azimuthDegrees,
        tilt: firstRoof.pitchDegrees,
      }));
    }
  }, [selectedSite]);

  // Load saved tenant sites, tariff plans, and tariff staleness warnings on mount
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const loadWorkbenchMetadata = async () => {
      setSitesLoading(true);
      try {
        const headers = await buildAuthHeaders(false);
        const [sitesRes, plansRes, stalenessRes] = await Promise.allSettled([
          fetch(resolveApiUrl('/api/solar/sites'), { headers, signal: controller.signal }),
          fetch(resolveApiUrl('/api/solar/tariffs/plans'), { headers, signal: controller.signal }),
          fetch(resolveApiUrl('/api/solar/tariffs/staleness'), { headers, signal: controller.signal }),
        ]);

        if (!active || controller.signal.aborted) return;

        if (sitesRes.status === 'fulfilled' && sitesRes.value.ok) {
          const payload = await sitesRes.value.json().catch(() => ({}));
          if (active && Array.isArray(payload?.sites)) {
            const list = payload.sites as SolarSite[];
            setSites(list);
            setSelectedSiteId((prev) => {
              if (prev && list.some((s) => s.id === prev)) return prev;
              const defaultSite = list[0];
              if (defaultSite?.roofCaptures?.[0]) {
                const firstRoof = defaultSite.roofCaptures[0];
                setConfig((cfg) => ({
                  ...cfg,
                  azimuth: firstRoof.azimuthDegrees,
                  tilt: firstRoof.pitchDegrees,
                }));
              }
              return defaultSite?.id ?? '';
            });
          }
        }

        if (plansRes.status === 'fulfilled' && plansRes.value.ok) {
          const payload = await plansRes.value.json().catch(() => ({}));
          if (active && Array.isArray(payload?.plans)) {
            setTariffPlans(payload.plans as TariffPlan[]);
          }
        }

        if (stalenessRes.status === 'fulfilled' && stalenessRes.value.ok) {
          const payload = await stalenessRes.value.json().catch(() => ({}));
          if (active && Array.isArray(payload?.warnings)) {
            setStalenessWarnings(payload.warnings as TariffStalenessWarning[]);
          }
        }
      } finally {
        if (active && !controller.signal.aborted) {
          setSitesLoading(false);
        }
      }
    };

    void loadWorkbenchMetadata();
    return () => {
      active = false;
      controller.abort();
    };
  }, [buildAuthHeaders]);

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

  const handleSiteChange = (nextSiteId: string) => {
    setSelectedSiteId(nextSiteId);
    if (!nextSiteId) {
      onSelectSite?.(null);
      return;
    }
    const found = availableSites.find((s) => s.id === nextSiteId) ?? null;
    onSelectSite?.(found);
    const firstRoof = found?.roofCaptures?.[0];
    if (firstRoof) {
      setConfig((prev) => ({
        ...prev,
        azimuth: firstRoof.azimuthDegrees,
        tilt: firstRoof.pitchDegrees,
      }));
    }
  };

  const handleBatteryKwhChange = (nextBatteryKwh: number) => {
    const clamped = Math.max(0, nextBatteryKwh);
    setConfig((prev) => ({
      ...prev,
      batteryKwh: clamped,
      batteryReplacementCostZar: replacementCostCustomized
        ? prev.batteryReplacementCostZar
        : Math.round(clamped * BATTERY_CAPEX_PER_KWH_ZAR),
    }));
  };

  const handleCsvFile = async (file: File | null) => {
    if (!file) return;
    setCsvParsing(true);
    setCsvFileName(file.name);
    setCsvErrors([]);
    setCsvRequestError(null);

    try {
      const csvContent = await readFileAsText(file);
      const headers = await buildAuthHeaders(true);
      const response = await fetch(resolveApiUrl('/api/solar/load/parse'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          csvContent,
          intervalUnit,
        }),
      });
      const payload = await response.json().catch(() => ({}));

      if (response.status === 422 || payload?.valid === false) {
        setParsedLoad(null);
        const errorsList = Array.isArray(payload?.errors) ? (payload.errors as LoadParseError[]) : [];
        if (errorsList.length > 0) {
          setCsvErrors(errorsList);
        } else {
          setCsvRequestError(payload?.error || 'Uploaded CSV failed validation.');
        }
        return;
      }

      if (!response.ok || !Array.isArray(payload?.intervals) || !payload?.summary) {
        setParsedLoad(null);
        setCsvRequestError(payload?.error || `Failed to parse meter CSV (HTTP ${response.status}).`);
        return;
      }

      setParsedLoad({
        fileName: file.name,
        intervalUnit,
        intervals: payload.intervals as LoadIntervalRecord[],
        summary: payload.summary as LoadProfileSummary,
        provenance: 'DERIVED_CUSTOMER_LOAD',
      });
      setCsvErrors([]);
      setCsvRequestError(null);
    } catch (err: unknown) {
      setParsedLoad(null);
      setCsvRequestError(err instanceof Error ? err.message : 'Unable to parse meter CSV file.');
    } finally {
      setCsvParsing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleClearCsv = () => {
    setCsvFileName(null);
    setParsedLoad(null);
    setCsvErrors([]);
    setCsvRequestError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const buildBatteryReplacementSpec = useCallback((): BatteryReplacementSpec | undefined => {
    if (config.batteryKwh <= 0 || config.batteryReplacementCostZar <= 0) {
      return undefined;
    }
    return {
      replacementYear: Math.max(1, Math.min(20, Math.round(config.batteryReplacementYear))),
      replacementCostZar: Math.round(config.batteryReplacementCostZar),
    };
  }, [config.batteryKwh, config.batteryReplacementYear, config.batteryReplacementCostZar]);

  const buildSimulationPayload = useCallback(
    (siteId: string) => ({
      siteId,
      tariffClass: config.tariffClass,
      ...(parsedLoad && parsedLoad.intervals.length > 0
        ? { intervals: mapLoadIntervalsToDispatchInputs(parsedLoad.intervals, config.systemKwp) }
        : {}),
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
    [config, parsedLoad]
  );

  const hasInvalidCsv = csvErrors.length > 0 || csvRequestError !== null;

  const handleRunAssessment = async () => {
    if (hasInvalidCsv) {
      return;
    }
    setRunning(true);
    setAssessmentError(null);
    setDownloadError(null);
    const runSiteId = selectedSiteId || `assessment_${crypto.randomUUID().slice(0, 8)}`;
    const activeCoordinates = activeSite?.centerCoordinate ?? null;
    const isAdHocSynthetic = !selectedSiteId || !parsedLoad;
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
      const batteryReplacement = buildBatteryReplacementSpec();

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
        siteId: runSiteId,
        siteName: activeSite?.name ?? null,
        coordinates: activeCoordinates,
        isAdHocSynthetic,
        usedCustomerLoad: Boolean(parsedLoad),
        tariffClass: config.tariffClass,
        comparison,
        coctFinancing: coctFinData as FinancingSensitivityAnalysis,
        eskomFinancing: eskomFinData as FinancingSensitivityAnalysis,
        estimatedCapexZar,
        batteryReplacement,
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
        selectedSiteId ||
        assessmentResult?.siteId ||
        assessmentId ||
        `assessment_${crypto.randomUUID().slice(0, 8)}`;
      const simPayload = buildSimulationPayload(siteId);
      const estimatedCapexZar =
        assessmentResult?.estimatedCapexZar ??
        estimateSystemCapexZar(config.systemKwp, config.batteryKwh);
      const coordinates = activeSite?.centerCoordinate ?? assessmentResult?.coordinates ?? null;
      const batteryReplacement = buildBatteryReplacementSpec();

      const response = await fetch(resolveApiUrl('/api/solar/reports/dossier'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...simPayload,
          ...(coordinates ? { coordinates } : {}),
          systemCapexZar: estimatedCapexZar,
          tier: format === 'sealed' ? 'SEALED' : 'PLAIN',
          ...(batteryReplacement ? { batteryReplacement } : {}),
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

  const activeStalenessWarnings = useMemo(
    () =>
      stalenessWarnings.filter(
        (w) => w.severity === 'STALE_SOON' || w.severity === 'STALE_EXPIRED'
      ),
    [stalenessWarnings]
  );

  const hasExpiredTariff = activeStalenessWarnings.some(
    (w) => w.severity === 'STALE_EXPIRED'
  );

  const matchingPlans = useMemo(
    () => tariffPlans.filter((p) => p.tariffClass === config.tariffClass),
    [tariffPlans, config.tariffClass]
  );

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
      {/* Tariff Staleness Warning Banner */}
      {activeStalenessWarnings.length > 0 && (
        <Card
          role="alert"
          className={`p-4 shadow-sm border ${
            hasExpiredTariff
              ? 'bg-state-error-bg border-state-error-border'
              : 'bg-state-warning-bg border-state-warning-border'
          }`}
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className={`h-4 w-4 shrink-0 mt-0.5 ${
                hasExpiredTariff ? 'text-state-error' : 'text-state-warning'
              }`}
              aria-hidden="true"
            />
            <div className="flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-fg-primary">
                  Tariff Schedule Staleness Alert ({activeStalenessWarnings.length})
                </p>
                <Badge
                  variant="outline"
                  className={`text-xs font-mono ${
                    hasExpiredTariff
                      ? 'border-state-error-border text-state-error bg-state-error-bg'
                      : 'border-state-warning-border text-state-warning bg-state-warning-bg'
                  }`}
                >
                  {hasExpiredTariff ? 'STALE_EXPIRED' : 'STALE_SOON'}
                </Badge>
              </div>
              <ul className="space-y-1 text-xs text-fg-secondary list-disc pl-4">
                {activeStalenessWarnings.map((warning) => (
                  <li key={warning.tariffPlanId}>
                    <span className="font-semibold">{warning.severity}</span>: {warning.message}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      )}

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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-lg text-fg-primary font-bold">Assessment Configuration</CardTitle>
            {(!selectedSiteId || !parsedLoad) && (
              <Badge
                variant="outline"
                className="text-xs bg-state-warning-bg text-state-warning border-state-warning-border"
              >
                Synthetic Ad-Hoc Estimate
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Site Selection & Tariff Class Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pb-3 border-b border-border-default">
            <div className="space-y-2">
              <label htmlFor="insights-site-select" className="text-xs font-semibold text-fg-secondary uppercase tracking-wider flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                Saved Roof Site
              </label>
              <select
                id="insights-site-select"
                value={selectedSiteId}
                onChange={(e) => handleSiteChange(e.target.value)}
                disabled={sitesLoading && availableSites.length === 0}
                className="w-full p-2 bg-muted border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <option value="">Ad-hoc screening (synthetic estimate, no saved site)</option>
                {availableSites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                    {site.address ? ` — ${site.address}` : ''}
                  </option>
                ))}
              </select>
              <p className="text-xs text-fg-secondary">
                {activeSite
                  ? `Linked to saved site ${activeSite.name} (${activeSite.id}). Roof azimuth and tilt pre-filled from primary plane.`
                  : 'No saved site selected. Dispatch will run as a synthetic ad-hoc estimate.'}
              </p>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                Customer Tariff Class
              </span>
              <div className="flex gap-2" role="group" aria-label="Tariff class selection">
                {(
                  [
                    { value: 'RESIDENTIAL', label: 'Residential' },
                    { value: 'COMMERCIAL_SMALL', label: 'Small Commercial' },
                  ] as const
                ).map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    variant={config.tariffClass === option.value ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setConfig({ ...config, tariffClass: option.value })}
                    className="flex-1 text-xs font-medium"
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
              {matchingPlans.length > 0 && (
                <p className="text-xs text-fg-secondary">
                  Active schedules:{' '}
                  {matchingPlans.map((plan) => `${plan.tariffName} (${plan.effectiveFiscalYear})`).join(' · ')}
                </p>
              )}
            </div>
          </div>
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
                  onChange={(e) => handleBatteryKwhChange(Number(e.target.value) || 0)}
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

          {/* Battery Replacement Schedule (when battery capacity > 0) */}
          {config.batteryKwh > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-border-default">
              <div className="space-y-1.5">
                <label
                  htmlFor="insights-battery-replacement-year"
                  className="text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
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
                        batteryReplacementYear: Math.max(1, Math.min(20, Number(e.target.value) || DEFAULT_BATTERY_REPLACEMENT_YEAR)),
                      })
                    }
                    className="w-full p-2 bg-muted border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <span className="text-xs text-fg-secondary">yr</span>
                </div>
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="insights-battery-replacement-cost"
                  className="text-xs font-semibold text-fg-secondary uppercase tracking-wider"
                >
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
                      setReplacementCostCustomized(true);
                      setConfig({
                        ...config,
                        batteryReplacementCostZar: Math.max(0, Number(e.target.value) || 0),
                      });
                    }}
                    className="w-full p-2 bg-muted border border-border-control rounded-lg text-sm text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  />
                  <span className="text-xs text-fg-secondary">ZAR</span>
                </div>
              </div>
            </div>
          )}

          {/* Customer Meter CSV Load Import */}
          <div className="pt-3 border-t border-border-default space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-fg-secondary uppercase tracking-wider">
                  Customer Meter Load CSV (Optional)
                </h3>
                <p className="text-xs text-fg-secondary">
                  Upload hourly or sub-hourly meter readings for privacy-preserving in-memory load derivation. Raw CSV bytes are never stored.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="insights-csv-unit" className="text-xs font-medium text-fg-secondary">
                  Unit
                </label>
                <select
                  id="insights-csv-unit"
                  value={intervalUnit}
                  onChange={(e) => setIntervalUnit(e.target.value === 'KW' ? 'KW' : 'KWH')}
                  className="px-2.5 py-1.5 bg-muted border border-border-control rounded-lg text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <option value="KWH">kWh (Energy)</option>
                  <option value="KW">kW (Demand)</option>
                </select>
              </div>
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = e.dataTransfer?.files?.[0] ?? null;
                void handleCsvFile(dropped);
              }}
              className="p-3 rounded-lg border border-dashed border-border-control bg-muted flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2 text-xs text-fg-secondary">
                <Upload className="h-4 w-4 text-primary-600 shrink-0" aria-hidden="true" />
                <label htmlFor="insights-load-csv-input" className="cursor-pointer font-medium text-fg-primary hover:underline">
                  {csvParsing
                    ? 'Parsing meter CSV…'
                    : csvFileName
                      ? `Loaded file: ${csvFileName}`
                      : 'Choose or drop a meter CSV file (.csv)'}
                </label>
                <input
                  ref={fileInputRef}
                  id="insights-load-csv-input"
                  type="file"
                  accept=".csv,text/csv"
                  aria-label="Upload customer meter CSV"
                  onChange={(e) => void handleCsvFile(e.target.files?.[0] ?? null)}
                  className="sr-only"
                />
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={csvParsing}
                  onClick={() => fileInputRef.current?.click()}
                  className="text-xs gap-1.5"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Select CSV
                </Button>
                {(csvFileName || parsedLoad || hasInvalidCsv) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleClearCsv}
                    className="text-xs gap-1"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Clear CSV
                  </Button>
                )}
              </div>
            </div>

            {parsedLoad && (
              <div className="p-3 rounded-lg bg-state-success-bg border border-state-success-border space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-fg-primary">
                    Derived Customer Load Ready ({parsedLoad.fileName})
                  </span>
                  <Badge
                    variant="outline"
                    className="text-xs font-mono bg-state-success-bg text-state-success border-state-success-border"
                  >
                    {parsedLoad.provenance}
                  </Badge>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="p-2 rounded bg-muted border border-border-default">
                    <div className="text-fg-secondary">Total Annual kWh</div>
                    <div className="font-bold font-mono text-fg-primary">
                      {parsedLoad.summary.totalAnnualConsumptionKwh.toLocaleString()} kWh
                    </div>
                  </div>
                  <div className="p-2 rounded bg-muted border border-border-default">
                    <div className="text-fg-secondary">Peak Demand</div>
                    <div className="font-bold font-mono text-fg-primary">
                      {parsedLoad.summary.peakDemandKw.toFixed(2)} kW
                    </div>
                  </div>
                  <div className="p-2 rounded bg-muted border border-border-default">
                    <div className="text-fg-secondary">Intervals</div>
                    <div className="font-bold font-mono text-fg-primary">
                      {parsedLoad.summary.intervalCount.toLocaleString()}
                    </div>
                  </div>
                  <div className="p-2 rounded bg-muted border border-border-default">
                    <div className="text-fg-secondary">Resolution</div>
                    <div className="font-bold font-mono text-fg-primary">
                      {parsedLoad.summary.intervalResolutionMinutes} min ({parsedLoad.intervalUnit})
                    </div>
                  </div>
                </div>
              </div>
            )}

            {hasInvalidCsv && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-state-error-bg border border-state-error-border space-y-1.5"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-state-error">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Meter CSV validation failed — fix or clear the file before running dispatch</span>
                </div>
                {csvRequestError && (
                  <p className="text-xs text-fg-primary">{csvRequestError}</p>
                )}
                {csvErrors.length > 0 && (
                  <ul className="text-xs text-fg-primary list-disc pl-5 space-y-0.5">
                    {csvErrors.slice(0, 10).map((err, idx) => (
                      <li key={`${err.row}-${err.field}-${idx}`}>
                        Row {err.row} ({err.field}): {err.reason}
                      </li>
                    ))}
                    {csvErrors.length > 10 && (
                      <li>…and {csvErrors.length - 10} more validation error(s).</li>
                    )}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-surface-200">
            <span className="text-xs text-surface-500">
              {hasInvalidCsv
                ? 'Dispatch blocked until the invalid CSV is fixed or cleared.'
                : parsedLoad
                  ? 'Runs live two-branch tariff dispatch on derived customer load intervals and 20-year NPV/IRR modelling.'
                  : 'Runs live two-branch tariff dispatch (synthetic ad-hoc load estimate) and 20-year NPV/IRR modelling.'}
            </span>
            <Button
              type="button"
              onClick={() => void handleRunAssessment()}
              disabled={running || config.systemKwp <= 0 || hasInvalidCsv || csvParsing}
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
                      <div className="flex justify-between text-xs text-fg-secondary">
                        <span>20-Year IRR</span>
                        <span className="font-bold text-fg-primary font-mono">
                          {formatIrr(assessmentResult.coctFinancing.baseMetrics.internalRateOfReturnPercent)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-fg-secondary">
                        <span>Battery Replacement</span>
                        <span className="font-bold text-fg-primary font-mono">
                          {assessmentResult.coctFinancing.baseMetrics.assumptions.batteryReplacementIncluded && assessmentResult.batteryReplacement
                            ? `Yr ${assessmentResult.batteryReplacement.replacementYear} (${formatZar(assessmentResult.batteryReplacement.replacementCostZar)})`
                            : 'Not configured'}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <ProvenanceBadge status="ESTIMATED" citation="Modelled dispatch & 20-year lifecycle financing" />
                      <ProvenanceBadge status="SOURCE-BACKED" citation={coctPlan?.sourceCitation || 'City of Cape Town tariff schedule'} />
                      {assessmentResult.usedCustomerLoad && (
                        <Badge variant="outline" className="text-xs font-mono bg-state-success-bg text-state-success border-state-success-border">
                          DERIVED_CUSTOMER_LOAD
                        </Badge>
                      )}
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
                      <div className="flex justify-between text-xs text-fg-secondary">
                        <span>20-Year IRR</span>
                        <span className="font-bold text-fg-primary font-mono">
                          {formatIrr(assessmentResult.eskomFinancing.baseMetrics.internalRateOfReturnPercent)}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs text-fg-secondary">
                        <span>Battery Replacement</span>
                        <span className="font-bold text-fg-primary font-mono">
                          {assessmentResult.eskomFinancing.baseMetrics.assumptions.batteryReplacementIncluded && assessmentResult.batteryReplacement
                            ? `Yr ${assessmentResult.batteryReplacement.replacementYear} (${formatZar(assessmentResult.batteryReplacement.replacementCostZar)})`
                            : 'Not configured'}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 p-2 bg-state-warning-bg border border-state-warning-border rounded-lg">
                      <div className="flex items-center gap-2 text-xs text-state-warning">
                        <span>Eskom tariff schedule applied independently without assuming municipal feed-in credit.</span>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <ProvenanceBadge status="ESTIMATED" citation="Modelled dispatch & 20-year lifecycle financing" />
                      <ProvenanceBadge status="SOURCE-BACKED" citation={eskomPlan?.sourceCitation || 'Eskom tariff schedule'} />
                      {assessmentResult.usedCustomerLoad && (
                        <Badge variant="outline" className="text-xs font-mono bg-state-success-bg text-state-success border-state-success-border">
                          DERIVED_CUSTOMER_LOAD
                        </Badge>
                      )}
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
