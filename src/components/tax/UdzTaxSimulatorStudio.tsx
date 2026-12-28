/**
 * ============================================================
 * FILE: src/components/tax/UdzTaxSimulatorStudio.tsx
 * PURPOSE:
 *   Interactive financial intelligence studio for modeling SARS Section 13quad
 *   Urban Development Zone (UDZ) accelerated tax depreciation allowances, cash tax
 *   savings, and net present value (NPV) for property developments in Cape Town.
 *
 * RESPONSIBILITIES:
 *   - Check and display spatial UDZ eligibility for any selected Erf / coordinate
 *   - Provide interactive project type selectors (Refurbishment, New Erection, Low-Cost Housing)
 *   - Model direct construction vs Section 13quad(3) developer deemed cost acquisitions (55%/30%)
 *   - Enable dynamic capital expenditure, marginal tax rate, and discount rate adjustment
 *   - Render comprehensive annual amortization schedules and tax shelter metrics
 *   - Present statutory SARS compliance guidelines, land exclusion notice, and documentation checklist
 *
 * ARCHITECTURE ROLE:
 *   Mounted in RightDetailDrawer.tsx, PlanningPage.tsx, and PropertyDetailPage.tsx.
 *
 * KEY ELEMENTS:
 *   - UdzTaxSimulatorStudio (React.FC)
 *   - Project type radio toggles, capex preset buttons, and financial KPI summary
 *   - Amortization schedule table with discounted cash flow metrics
 *   - Statutory compliance checklist and s13quad land exclusion warning
 *
 * DEPENDENCIES:
 *   - @/services/tax/UdzTaxService
 *   - @/types/tax (UdzProjectType, UdzAmortizationResult, UdzEligibilityResult, UdzAcquisitionMode)
 *   - @/types/spatial (ErfRecord)
 *   - lucide-react, @/components/ui/Button
 *
 * DATA FLOW:
 *   Input:
 *     feature?: ErfRecord (optional selected parcel context), coord?: [number, number]
 *   Output:
 *     Rendered interactive financial model, statutory badges, and tax advice summaries
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for Antigravity Boost Product Evolution (GAP-09).
 *   - 2026-09-14 (Review Hardening): Replaced non-standard bg-surface-0 with canonical
 *     surface-50/surface-100 tokens; replaced hardcoded text-white with text-surface-50;
 *     added Section 13quad(3) developer deemed cost toggles; added s13quad(1) land cost
 *     exclusion warning; added parcel valuation sync preset; added accessible ARIA labels.
 *   - 2026-09-14 (UDZ Task 2): Added "Indicative boundaries — approximate" text badge
 *     + verify-against-official-cadastre/gazette notice on the eligibility card
 *     (real text, not color-only); surfaces boundaryQuality/provenanceNote trust cues.
 *   - 2026-11-11: s13quat copy corrected to statute (new erection 11 years, low-cost
 *     7 years); money delegated to the shared formatZar; KPI values use a 2-col
 *     money-safe grid at text-base so long Rand figures never clip; the NPV sentence
 *     now lives inside its card; the acquisition and parameter grids use container
 *     queries (@lg) instead of viewport breakpoints so three cards never collide inside
 *     the narrow drawer; classification cards are a true radiogroup (arrow keys,
 *     aria-checked, checkmark) with min-w-0 / flex-wrap / line-clamp so long copy
 *     cannot overflow.
 *   - 2026-12-28 (S13quat Compliance Hardening): Added 4-year low-cost residential
 *     refurbishment card (s13quat(3A)(b)), disabled incompatible s13quat(3B) acquisition
 *     modes with auto-reset to direct_cost, and surfaced the 31 March 2030 sunset notice
 *     and s13quat(1) low-cost unit cost/rental caps.
 *
 * AI AGENT NOTES:
 *   - Complies with WCAG 2.2 AA and Tailwind v4 surface-* tokens.
 *   - Coordinates must be EPSG:4326.
 * ============================================================
 */

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Table, TableHead } from '@/components/ui/Table';
import { ErfRecord } from '@/types/spatial';
import { formatZar } from '@/utils/formatters';
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import { UdzProjectType, UdzEligibilityResult, UdzAcquisitionMode } from '@/types/tax';
import {
  exportUdzCsv,
  exportUdzPdf,
  type UdzScenarioPin,
} from '@/services/proformaExportService';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import {
  Building,
  ShieldCheck,
  AlertTriangle,
  FileText,
  Percent,
  CheckCircle2,
  HelpCircle,
  Clock,
  Sparkles,
  Info,
  Download,
  RefreshCw,
  Trash2,
  GitCompareArrows,
} from 'lucide-react';

const MAX_PINNED_SCENARIOS = 3;

const PROJECT_TYPE_SHORT_LABELS: Record<UdzProjectType, string> = {
  refurbishment: 'Refurbishment (5y)',
  new_erection: 'New Erection (11y)',
  low_cost_residential: 'Low-Cost (7y)',
  low_cost_residential_refurbishment: 'Low-Cost Refurb (4y)',
};

const PROJECT_TYPE_ORDER: UdzProjectType[] = [
  'refurbishment',
  'new_erection',
  'low_cost_residential',
  'low_cost_residential_refurbishment',
];

export interface UdzTaxSimulatorStudioProps {
  feature?: ErfRecord | null;
  coord?: [number, number] | null;
  initialCapexZar?: number;
  initialProjectType?: UdzProjectType;
  onNavigateMapZone?: (zoneId: string) => void;
}

export const UdzTaxSimulatorStudio: React.FC<UdzTaxSimulatorStudioProps> = ({
  feature,
  coord: propCoord,
  initialCapexZar = 10000000,
  initialProjectType = 'refurbishment',
  onNavigateMapZone
}) => {
  // Resolve parcel coordinates: propCoord, feature center, or lngLat
  const effectiveCoord: [number, number] | null = useMemo(() => {
    if (propCoord && Array.isArray(propCoord) && propCoord.length === 2 && Number.isFinite(propCoord[0])) {
      return propCoord;
    }
    const anyFeat = feature as any;
    if (anyFeat?.center && typeof anyFeat.center.lng === 'number' && typeof anyFeat.center.lat === 'number') {
      return [anyFeat.center.lng, anyFeat.center.lat];
    }
    if (anyFeat?.lngLat && Array.isArray(anyFeat.lngLat) && anyFeat.lngLat.length === 2 && Number.isFinite(anyFeat.lngLat[0])) {
      return [anyFeat.lngLat[0], anyFeat.lngLat[1]];
    }
    if (anyFeat?.geometry?.type === 'Point' && Array.isArray(anyFeat.geometry.coordinates)) {
      return anyFeat.geometry.coordinates as [number, number];
    }
    return null;
  }, [propCoord, feature]);

  // Spatial Eligibility Assessment (supports point coordinates or parcel geometry)
  const eligibility: UdzEligibilityResult | null = useMemo(() => {
    const featGeom = (feature as any)?.geometry;
    if (featGeom && (featGeom.type === 'Polygon' || featGeom.type === 'MultiPolygon')) {
      try {
        return UdzTaxService.checkEligibility(feature as any);
      } catch {
        // fallback to coordinate check below
      }
    }

    if (!effectiveCoord) return null;
    try {
      return UdzTaxService.checkEligibility(effectiveCoord);
    } catch {
      return null;
    }
  }, [effectiveCoord, feature]);

  // Financial Modeling State
  const [projectType, setProjectType] = useState<UdzProjectType>(initialProjectType);
  const [radioFocus, setRadioFocus] = useState(() => {
    const idx = PROJECT_TYPE_ORDER.indexOf(initialProjectType);
    return idx === -1 ? 0 : idx;
  });
  const [acquisitionMode, setAcquisitionMode] = useState<UdzAcquisitionMode>('direct_cost');

  const selectProjectType = useCallback((nextType: UdzProjectType, nextFocus?: number) => {
    setProjectType(nextType);
    if (typeof nextFocus === 'number') {
      setRadioFocus(nextFocus);
    } else {
      const idx = PROJECT_TYPE_ORDER.indexOf(nextType);
      if (idx !== -1) setRadioFocus(idx);
    }
    setAcquisitionMode((prevMode) =>
      UdzTaxService.isAcquisitionModeCompatible(nextType, prevMode) ? prevMode : 'direct_cost'
    );
  }, []);

  // Radiogroup keyboard navigation: ArrowLeft/Right cycle, Home/End jump; focus moves with selection
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || !target.closest('[role="radiogroup"]')) return;
      const idx = PROJECT_TYPE_ORDER.indexOf(projectType);
      if (idx === -1) return;
      let next: number;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % PROJECT_TYPE_ORDER.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + PROJECT_TYPE_ORDER.length) % PROJECT_TYPE_ORDER.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = PROJECT_TYPE_ORDER.length - 1;
      else return;
      e.preventDefault();
      selectProjectType(PROJECT_TYPE_ORDER[next], next);
      const radio = target.closest('[role="radiogroup"]')?.querySelectorAll('[role="radio"]')[next];
      if (radio instanceof HTMLElement) radio.focus();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [projectType, selectProjectType]);
  const [capexZar, setCapexZar] = useState<number>(initialCapexZar);
  const [capexInputText, setCapexInputText] = useState<string>(String(initialCapexZar));
  const [taxRatePercent, setTaxRatePercent] = useState<number>(27); // 27% Corporate default
  const [discountRatePercent, setDiscountRatePercent] = useState<number>(10); // 10% Discount rate default
  const [showComplianceDetails, setShowComplianceDetails] = useState<boolean>(false);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [pinnedScenarios, setPinnedScenarios] = useState<UdzScenarioPin[]>([]);
  const { toast } = useToast();

  const capexZarRef = React.useRef(capexZar);
  capexZarRef.current = capexZar;

  // Sync state if initialCapexZar prop updates
  useEffect(() => {
    if (initialCapexZar && initialCapexZar !== capexZarRef.current && capexZarRef.current === 10000000) {
      setCapexZar(initialCapexZar);
      setCapexInputText(String(initialCapexZar));
    }
  }, [initialCapexZar]);

  // Ensure acquisitionMode passed to calculation is always statutorily compatible
  const effectiveAcquisitionMode: UdzAcquisitionMode =
    UdzTaxService.isAcquisitionModeCompatible(projectType, acquisitionMode)
      ? acquisitionMode
      : 'direct_cost';
  const isDeveloperNewCompatible = UdzTaxService.isAcquisitionModeCompatible(projectType, 'developer_new');
  const isDeveloperRefurbCompatible = UdzTaxService.isAcquisitionModeCompatible(projectType, 'developer_refurb');
  const isLowCostSelection =
    projectType === 'low_cost_residential' || projectType === 'low_cost_residential_refurbishment';

  // Amortization Schedule Calculation
  const amortization = useMemo(() => {
    return UdzTaxService.calculateAmortization({
      capexZar,
      projectType,
      acquisitionMode: effectiveAcquisitionMode,
      marginalTaxRatePercent: taxRatePercent,
      discountRatePercent
    });
  }, [capexZar, projectType, effectiveAcquisitionMode, taxRatePercent, discountRatePercent]);

  // Quick Capex Presets
  const capexPresets = [
    { label: 'R 2.5m', value: 2500000 },
    { label: 'R 5m', value: 5000000 },
    { label: 'R 10m', value: 10000000 },
    { label: 'R 25m', value: 25000000 },
    { label: 'R 50m', value: 50000000 }
  ];

  const featureValuation = feature?.lastValuation ?? (feature as any)?.currentValuationZar ?? null;

  const handleZoneNavigation = () => {
    if (onNavigateMapZone && eligibility?.zoneId) {
      onNavigateMapZone(eligibility.zoneId);
    } else {
      window.dispatchEvent(new CustomEvent('map:activate-layer', { detail: { layerId: 'cct-udz-boundary' } }));
    }
  };

  const handleCompareScenario = () => {
    setPinnedScenarios((prev) => {
      if (prev.length >= MAX_PINNED_SCENARIOS) {
        return prev;
      }
      const nextIndex = prev.length + 1;
      const pin: UdzScenarioPin = {
        id: `udz-pin-${Date.now()}-${nextIndex}`,
        label: `Scenario ${nextIndex}: ${PROJECT_TYPE_SHORT_LABELS[projectType]}`,
        projectType,
        acquisitionMode: effectiveAcquisitionMode,
        rawExpenditureZar: amortization.rawExpenditureZar,
        totalQualifyingCapexZar: amortization.totalQualifyingCapexZar,
        marginalTaxRatePercent: amortization.marginalTaxRatePercent,
        discountRatePercent: amortization.discountRatePercent,
        year1TaxShelterZar: amortization.annualSchedule[0]?.taxSavingsZar ?? 0,
        totalTaxSavingsZar: amortization.totalTaxSavingsZar,
        npvTaxSavingsZar: amortization.npvTaxSavingsZar,
        createdAt: new Date().toISOString(),
      };
      return [...prev, pin];
    });
  };

  const handleRemovePinnedScenario = (pinId: string) => {
    setPinnedScenarios((prev) => prev.filter((item) => item.id !== pinId));
  };

  const handleExportCsv = () => {
    try {
      const filename = exportUdzCsv({
        amortization,
        eligibility,
        erfNumber: feature?.erfNumber ?? null,
        suburb: feature?.suburb ?? null,
        pinnedScenarios,
      });
      toast({
        title: 'UDZ Schedule CSV Exported',
        description: `Downloaded ${filename}.`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'CSV Export Failed',
        description: err instanceof Error ? err.message : 'Unable to export UDZ schedule CSV.',
        variant: 'destructive',
      });
    }
  };

  const handleExportPdf = async () => {
    setIsExportingPdf(true);
    try {
      const filename = await exportUdzPdf({
        amortization,
        eligibility,
        erfNumber: feature?.erfNumber ?? null,
        suburb: feature?.suburb ?? null,
        pinnedScenarios,
      });
      toast({
        title: 'UDZ Report PDF Downloaded',
        description: `Saved ${filename}.`,
        variant: 'default',
      });
    } catch (err) {
      toast({
        title: 'PDF Export Failed',
        description: err instanceof Error ? err.message : 'Unable to generate UDZ tax report PDF.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="@container space-y-6 text-fg-primary font-sans">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border-default pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-50 text-primary-700 dark:bg-primary-950/60 dark:text-primary-300 border border-primary-200 dark:border-primary-800">
              <Sparkles className="w-3.5 h-3.5 text-primary-500" />
              SARS Section 13quat
            </span>
            <span className="text-xs text-surface-500 font-medium">Urban Development Zone</span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-state-warning-bg text-state-warning border border-state-warning-border">
              <Clock className="w-3 h-3" aria-hidden="true" />
              Sunset: 31 March 2030
            </span>
          </div>
          <h2 className="text-lg font-bold tracking-tight text-fg-primary mt-1">
            Accelerated Depreciation Tax Simulator
          </h2>
          <p className="text-xs text-fg-secondary mt-0.5">
            Evaluate annual statutory write-offs and tax cash savings for building refurbishments & new erections in CoCT.
          </p>
        </div>
      </div>

      {/* Spatial Eligibility Card */}
      {eligibility && (
        <div className={`p-4 rounded-xl border transition-all ${
          eligibility.isEligible
            ? 'bg-state-success-bg border-state-success-border'
            : 'bg-state-warning-bg border-state-warning-border'
        }`}>
          <div className="flex items-start gap-3">
            <div className={`p-2 rounded-lg mt-0.5 ${
              eligibility.isEligible
                ? 'bg-state-success-bg text-state-success'
                : 'bg-state-warning-bg text-state-warning'
            }`}>
              {eligibility.isEligible ? (
                <ShieldCheck className="w-5 h-5" />
              ) : (
                <AlertTriangle className="w-5 h-5" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge
                  variant={eligibility.isEligible ? 'success' : 'warning'}
                  emphasis="solid"
                  className="font-bold uppercase tracking-wider px-2 py-0.5 rounded"
                >
                  {eligibility.isEligible ? 'Eligible for Section 13quat' : 'Outside UDZ Boundary'}
                </Badge>
                {feature?.erfNumber && (
                  <span className="text-xs font-medium text-fg-secondary">
                    Erf {feature.erfNumber} ({feature.suburb || 'Cape Town'})
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold text-fg-primary mt-1">
                {eligibility.isEligible
                  ? eligibility.zoneName
                  : `Nearest Zone: ${eligibility.nearestZoneName} (${(eligibility.distanceMeters / 1000).toFixed(1)} km away)`}
              </p>
              <p className="text-xs text-fg-secondary mt-1 leading-relaxed">
                {eligibility.isEligible
                  ? 'This property is located inside the promulgated CoCT Urban Development Zone. Qualifying capital expenditure qualifies for accelerated tax write-offs.'
                  : 'Section 13quat tax allowances apply strictly within gazetted UDZ nodes. Developments at this location do not qualify under standard SARS rules.'}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-muted text-fg-secondary border border-border-default">
                  Indicative boundaries — approximate
                </span>
              </div>
              <p className="text-[11px] text-surface-500 mt-1 leading-relaxed">
                Zone polygons are indicative approximations for advisory simulation only — verify against the official cadastre and gazetted demarcation before relying.
              </p>
              {eligibility.isEligible && (
                <button
                  type="button"
                  onClick={handleZoneNavigation}
                  className="mt-2 min-h-6 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  View full zone boundary on map →
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Input Parameters Controls */}
      <div className="grid grid-cols-1 @lg:grid-cols-3 gap-4">
        {/* Project Classification Toggle */}
        <div className="@lg:col-span-3 bg-elevated/60 p-4 rounded-xl border border-border-default space-y-4 @container">
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-surface-500 block mb-2">
              1. Development Project Classification (Section 13quat)
            </label>
            <div role="radiogroup" aria-label="Development project classification (Section 13quat)">
              <div className="grid grid-cols-1 @md:grid-cols-2 @xl:grid-cols-4 gap-3">
                <button
                  type="button"
                  role="radio"
                  aria-checked={projectType === 'refurbishment'}
                  tabIndex={radioFocus === 0 ? 0 : -1}
                  onClick={() => selectProjectType('refurbishment', 0)}
                  className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                    projectType === 'refurbishment'
                      ? 'bg-elevated border-primary-500 ring-2 ring-primary-500/20 shadow-xs'
                      : 'bg-muted/60 border-border-default hover:border-surface-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between mb-1 min-w-0">
                    <span className="text-xs font-bold text-fg-primary flex items-center gap-1.5">
                      <Building className="w-3.5 h-3.5 text-primary-500" />
                      Building Refurbishment
                      {projectType === 'refurbishment' && <span className="ml-1 text-primary-600 dark:text-primary-400">✓</span>}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200">
                      5 Years
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-500 line-clamp-3">
                    20% straight-line per annum for 5 years on existing building conversions or upgrades.
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={projectType === 'new_erection'}
                  tabIndex={radioFocus === 1 ? 0 : -1}
                  onClick={() => selectProjectType('new_erection', 1)}
                  className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                    projectType === 'new_erection'
                      ? 'bg-elevated border-primary-500 ring-2 ring-primary-500/20 shadow-xs'
                      : 'bg-muted/60 border-border-default hover:border-surface-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between mb-1 min-w-0">
                    <span className="text-xs font-bold text-fg-primary flex items-center gap-1.5">
                      <Building className="w-3.5 h-3.5 text-primary-500" />
                      New Building Erection
                      {projectType === 'new_erection' && <span className="ml-1 text-primary-600 dark:text-primary-400">✓</span>}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200">
                      11 Years
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-500 line-clamp-3">
                    20% in Year 1, followed by 8% per annum over the next 10 years (100% over 11 years).
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={projectType === 'low_cost_residential'}
                  tabIndex={radioFocus === 2 ? 0 : -1}
                  onClick={() => selectProjectType('low_cost_residential', 2)}
                  className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                    projectType === 'low_cost_residential'
                      ? 'bg-elevated border-primary-500 ring-2 ring-primary-500/20 shadow-xs'
                      : 'bg-muted/60 border-border-default hover:border-surface-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between mb-1 min-w-0">
                    <span className="text-xs font-bold text-fg-primary flex items-center gap-1.5">
                      <Building className="w-3.5 h-3.5 text-primary-500" />
                      Low-Cost Residential
                      {projectType === 'low_cost_residential' && <span className="ml-1 text-primary-600 dark:text-primary-400">✓</span>}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200">
                      7 Years
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-500 line-clamp-3">
                    25% in Year 1, followed by 13% per annum for 5 years, then 10% in year 7 (100% over 7 years).
                  </p>
                </button>

                <button
                  type="button"
                  role="radio"
                  aria-checked={projectType === 'low_cost_residential_refurbishment'}
                  tabIndex={radioFocus === 3 ? 0 : -1}
                  onClick={() => selectProjectType('low_cost_residential_refurbishment', 3)}
                  className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                    projectType === 'low_cost_residential_refurbishment'
                      ? 'bg-elevated border-primary-500 ring-2 ring-primary-500/20 shadow-xs'
                      : 'bg-muted/60 border-border-default hover:border-surface-300'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between mb-1 min-w-0">
                    <span className="text-xs font-bold text-fg-primary flex items-center gap-1.5">
                      <Building className="w-3.5 h-3.5 text-primary-500" />
                      Low-Cost Refurbishment
                      {projectType === 'low_cost_residential_refurbishment' && <span className="ml-1 text-primary-600 dark:text-primary-400">✓</span>}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200">
                      4 Years
                    </span>
                  </div>
                  <p className="text-[11px] text-surface-500 line-clamp-3">
                    25% straight-line per annum for 4 years on low-cost residential refurbishments (s13quat(3A)(b)).
                  </p>
                </button>
              </div>
            </div>

            {isLowCostSelection && (
              <div className="mt-3 p-3 rounded-lg bg-primary-50/60 dark:bg-primary-950/40 border border-primary-200 dark:border-primary-800 text-xs flex items-start gap-2">
                <Info className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="text-fg-secondary leading-relaxed">
                  <strong className="text-fg-primary">Low-Cost Residential Unit Caps (Section 13quat(1)):</strong>{' '}
                  Qualifying units must not exceed <strong>R350,000</strong> for an apartment or <strong>R300,000</strong> for a freestanding building, and monthly rental may not exceed <strong>1%</strong> of unit cost (plus proportionate land cost).
                </div>
              </div>
            )}
          </div>

          {/* Acquisition Method & Deemed Costs (§13quat(3B)) */}
          <div className="pt-2 border-t border-border-default">
            <label className="text-xs font-bold uppercase tracking-wider text-surface-500 block mb-1.5">
              Acquisition Structure & Deemed Expenditure Ratio (Section 13quat(3B))
            </label>
            <div className="grid grid-cols-1 @md:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setAcquisitionMode('direct_cost')}
                className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                  effectiveAcquisitionMode === 'direct_cost'
                    ? 'bg-elevated border-primary-500 text-fg-primary ring-1 ring-primary-500'
                    : 'bg-muted/40 border-border-default text-fg-secondary'
                }`}
              >
                <div className="font-semibold text-xs flex items-center justify-between">
                  <span>Direct Construction</span>
                  <span className="font-bold text-primary-600 dark:text-primary-400">100% Capex</span>
                </div>
                <p className="text-[10px] text-surface-500 mt-0.5">Developer/owner incurs construction or upgrade costs directly.</p>
              </button>

              <button
                type="button"
                disabled={!isDeveloperNewCompatible}
                aria-disabled={!isDeveloperNewCompatible}
                onClick={() => {
                  if (isDeveloperNewCompatible) setAcquisitionMode('developer_new');
                }}
                className={`p-2.5 rounded-lg border text-left transition-all ${
                  !isDeveloperNewCompatible
                    ? 'bg-muted/30 border-border-default text-surface-400 opacity-50 cursor-not-allowed'
                    : effectiveAcquisitionMode === 'developer_new'
                      ? 'bg-elevated border-primary-500 text-fg-primary ring-1 ring-primary-500 cursor-pointer'
                      : 'bg-muted/40 border-border-default text-fg-secondary cursor-pointer'
                }`}
              >
                <div className="font-semibold text-xs flex items-center justify-between">
                  <span>Bought New from Dev</span>
                  <span className="font-bold text-primary-600 dark:text-primary-400">55% Deemed</span>
                </div>
                <p className="text-[10px] text-surface-500 mt-0.5">
                  {isDeveloperNewCompatible
                    ? 'Section 13quat(3B): 55% of acquisition price deemed erection capex.'
                    : 'Requires New Building Erection or Low-Cost Residential (s13quat(3B)).'}
                </p>
              </button>

              <button
                type="button"
                disabled={!isDeveloperRefurbCompatible}
                aria-disabled={!isDeveloperRefurbCompatible}
                onClick={() => {
                  if (isDeveloperRefurbCompatible) setAcquisitionMode('developer_refurb');
                }}
                className={`p-2.5 rounded-lg border text-left transition-all ${
                  !isDeveloperRefurbCompatible
                    ? 'bg-muted/30 border-border-default text-surface-400 opacity-50 cursor-not-allowed'
                    : effectiveAcquisitionMode === 'developer_refurb'
                      ? 'bg-elevated border-primary-500 text-fg-primary ring-1 ring-primary-500 cursor-pointer'
                      : 'bg-muted/40 border-border-default text-fg-secondary cursor-pointer'
                }`}
              >
                <div className="font-semibold text-xs flex items-center justify-between">
                  <span>Bought Refurbished</span>
                  <span className="font-bold text-primary-600 dark:text-primary-400">30% Deemed</span>
                </div>
                <p className="text-[10px] text-surface-500 mt-0.5">
                  {isDeveloperRefurbCompatible
                    ? 'Section 13quat(3B): 30% of acquisition price deemed refurb capex (20% dev spend min).'
                    : 'Requires Building Refurbishment or Low-Cost Refurbishment (s13quat(3B)).'}
                </p>
              </button>
            </div>
          </div>
        </div>

        {/* Capital Expenditure Input */}
        <div className="bg-elevated/60 p-4 rounded-xl border border-border-default space-y-3">
          <label htmlFor="udz-capex-input" className="text-xs font-bold uppercase tracking-wider text-surface-500 block">
            2. {effectiveAcquisitionMode === 'direct_cost' ? 'Qualifying Capex (ZAR)' : 'Purchase Price (ZAR)'}
          </label>
          <div className="relative">
            <span className="absolute left-3 top-2.5 text-sm font-bold text-surface-400">R</span>
            <input
              id="udz-capex-input"
              type="text"
              inputMode="numeric"
              value={capexInputText}
              onChange={(e) => {
                const val = e.target.value;
                setCapexInputText(val);
                const num = Number(val.replace(/[^0-9]/g, ''));
                if (Number.isFinite(num)) {
                  setCapexZar(num);
                }
              }}
              onBlur={() => {
                const num = Number(capexInputText.replace(/[^0-9]/g, ''));
                const safeNum = Number.isFinite(num) ? Math.max(0, num) : 0;
                setCapexZar(safeNum);
                setCapexInputText(String(safeNum));
              }}
              className="w-full pl-8 pr-3 py-2 text-sm font-semibold rounded-lg bg-elevated border border-border-control text-fg-primary focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {featureValuation && (
              <button
                type="button"
                onClick={() => {
                  setCapexZar(featureValuation);
                  setCapexInputText(String(featureValuation));
                }}
                className="min-h-6 text-[11px] px-2 py-1 rounded border border-primary-300 dark:border-primary-700 bg-primary-50/50 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300 font-semibold cursor-pointer"
                title="Sync with parcel official municipal valuation"
              >
                Parcel Roll ({formatZar(featureValuation)})
              </button>
            )}
            {capexPresets.map(preset => (
              <button
                key={preset.value}
                type="button"
                onClick={() => {
                  setCapexZar(preset.value);
                  setCapexInputText(String(preset.value));
                }}
                className={`min-h-6 text-[11px] px-2 py-1 rounded border transition-colors cursor-pointer ${
                  capexZar === preset.value
                    ? 'bg-primary-50 text-primary-700 border-primary-300 dark:bg-primary-950 dark:text-primary-300 dark:border-primary-800 font-bold'
                    : 'bg-elevated text-fg-secondary border-border-default hover:border-surface-300'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          {effectiveAcquisitionMode !== 'direct_cost' && (
            <p className="text-[11px] text-primary-700 dark:text-primary-300 bg-primary-50/60 dark:bg-primary-950/40 p-2 rounded border border-primary-200 dark:border-primary-800">
              Deemed Qualifying Allowance: <strong>{amortization.deemedQualifyingPercent}%</strong> of purchase = <strong>{formatZar(amortization.totalQualifyingCapexZar)}</strong>.
            </p>
          )}
        </div>

        {/* Investor Marginal Tax Rate */}
        <div className="bg-elevated/60 p-4 rounded-xl border border-border-default space-y-3">
          <label htmlFor="udz-tax-rate" className="text-xs font-bold uppercase tracking-wider text-surface-500 block">
            3. Marginal Tax Rate
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTaxRatePercent(27)}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
                taxRatePercent === 27
                  ? 'bg-primary-50 text-primary-700 border-primary-400 dark:bg-primary-950 dark:text-primary-300'
                  : 'bg-elevated text-fg-secondary border-border-default'
              }`}
            >
              Corporate (27%)
            </button>
            <button
              type="button"
              onClick={() => setTaxRatePercent(45)}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
                taxRatePercent === 45
                  ? 'bg-primary-50 text-primary-700 border-primary-400 dark:bg-primary-950 dark:text-primary-300'
                  : 'bg-elevated text-fg-secondary border-border-default'
              }`}
            >
              Trust / Indiv (45%)
            </button>
          </div>
          <div className="pt-2">
            <div className="flex justify-between text-xs text-surface-500 mb-1">
              <span>Custom Bracket</span>
              <span className="font-semibold text-fg-primary">{taxRatePercent}%</span>
            </div>
            <input
              id="udz-tax-rate"
              type="range"
              min={0}
              max={45}
              value={taxRatePercent}
              aria-label="Investor marginal tax rate percentage"
              aria-valuenow={taxRatePercent}
              aria-valuemin={0}
              aria-valuemax={45}
              onChange={(e) => setTaxRatePercent(Number(e.target.value))}
              className="w-full accent-primary-600 h-1.5 bg-muted rounded-lg cursor-pointer"
            />
          </div>
        </div>

        {/* Discount Rate (Hurdle Rate) */}
        <div className="bg-elevated/60 p-4 rounded-xl border border-border-default space-y-3">
          <label htmlFor="udz-discount-rate" className="text-xs font-bold uppercase tracking-wider text-surface-500 block">
            4. Discount Rate for NPV
          </label>
          <div className="flex items-center justify-between text-xs text-surface-500 pt-1">
            <span>Cost of Capital / Hurdle</span>
            <span className="font-bold text-fg-primary">{discountRatePercent}%</span>
          </div>
          <input
            id="udz-discount-rate"
            type="range"
            min={0}
            max={20}
            step={0.5}
            value={discountRatePercent}
            aria-label="Discount rate percentage for Net Present Value"
            aria-valuenow={discountRatePercent}
            aria-valuemin={0}
            aria-valuemax={20}
            onChange={(e) => setDiscountRatePercent(Number(e.target.value))}
            className="w-full accent-primary-600 h-1.5 bg-muted rounded-lg cursor-pointer mt-3"
          />
        </div>
      </div>

      {/* KPI Financial Summary Cards */}
      <div className="@container">
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-elevated p-4 rounded-xl border border-border-default">
            <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1">
              <Building className="w-3 h-3 text-surface-400" />
              Qualifying Capex
            </span>
            <p className="text-base font-extrabold text-fg-primary mt-1 whitespace-nowrap tabular-nums">
              {formatZar(amortization.totalQualifyingCapexZar)}
            </p>
            <span className="text-[10px] text-surface-500">
              {amortization.deemedQualifyingPercent}% of expenditure
            </span>
          </div>

          <div className="bg-elevated p-4 rounded-xl border border-border-default">
            <span className="text-[10px] font-bold uppercase tracking-wider text-state-success flex items-center gap-1">
              <Percent className="w-3 h-3" />
              Total Tax Savings
            </span>
            <p className="text-base font-extrabold text-state-success mt-1 whitespace-nowrap tabular-nums">
              {formatZar(amortization.totalTaxSavingsZar)}
            </p>
            <span className="text-[10px] text-surface-500">
              {amortization.marginalTaxRatePercent}% Cash Tax Shelter
            </span>
          </div>

          <div className="bg-elevated p-4 rounded-xl border border-border-default">
            <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400 flex items-center gap-1">
              <Sparkles className="w-3 h-3" />
              Year 1 Tax Shelter
            </span>
            <p className="text-base font-extrabold text-primary-600 dark:text-primary-400 mt-1 whitespace-nowrap tabular-nums">
              {formatZar(amortization.annualSchedule[0]?.taxSavingsZar || 0)}
            </p>
            <span className="text-[10px] text-surface-500">
              {amortization.annualSchedule[0]?.ratePercent}% initial deduction
            </span>
          </div>

          <div className="bg-elevated p-4 rounded-xl border border-border-default">
            <span className="text-[10px] font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              NPV of Tax Savings
            </span>
            <p className="text-base font-extrabold text-primary-600 dark:text-primary-400 mt-1 whitespace-nowrap tabular-nums">
              {formatZar(amortization.npvTaxSavingsZar)}
            </p>
            <span className="text-[10px] text-surface-500">
              At {amortization.discountRatePercent}% discount rate — calculates the Net Present Value (NPV) of future tax write-offs in today's Rand terms.
            </span>
          </div>
        </div>
      </div>

      {/* Statutory Land Cost Warning Banner (§13quat(1)) */}
      <div className="p-3.5 rounded-xl bg-state-warning/10 border border-state-warning/20 text-xs flex items-start gap-2.5">
        <Info className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
        <div className="text-fg-secondary leading-relaxed">
          <strong className="text-state-warning">Statutory Land Cost Exclusion (Section 13quat(1)):</strong>{' '}
          Section 13quat accelerated allowances apply solely to the cost of erecting, extending, or refurbishing a building.
          The cost of acquiring the underlying land is <em>strictly non-qualifying</em> and cannot be amortized for tax write-offs.
        </div>
      </div>

      {/* Amortization Schedule Table */}
      <div className="bg-elevated rounded-xl border border-border-default overflow-hidden shadow-xs">
        <div className="p-4 border-b border-border-default flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="udz-amortization-schedule-heading" className="text-sm font-bold text-fg-primary flex items-center gap-2">
              <FileText className="w-4 h-4 text-primary-500" aria-hidden="true" />
              Annual Depreciation Amortization Schedule ({amortization.annualSchedule.length} Years)
            </h3>
            <span className="text-xs text-surface-500 font-medium">
              Section 13quat Schedule
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCompareScenario}
              disabled={pinnedScenarios.length >= MAX_PINNED_SCENARIOS}
              className="text-xs gap-1.5 cursor-pointer"
            >
              <GitCompareArrows className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {pinnedScenarios.length >= MAX_PINNED_SCENARIOS
                  ? `Compare (${MAX_PINNED_SCENARIOS}/${MAX_PINNED_SCENARIOS})`
                  : 'Compare Scenario'}
              </span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportCsv}
              disabled={isExportingPdf}
              className="text-xs gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              className="text-xs gap-1.5 cursor-pointer"
            >
              {isExportingPdf ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isExportingPdf ? 'Building PDF...' : 'Export PDF'}</span>
            </Button>
          </div>
        </div>
        <Table aria-labelledby="udz-amortization-schedule-heading" className="w-full text-xs text-left">
          <thead className="bg-muted/60 text-fg-secondary border-b border-border-default uppercase font-semibold">
            <tr>
              <TableHead className="h-auto py-2.5 px-4 font-semibold text-inherit">Period</TableHead>
              <TableHead className="h-auto py-2.5 px-3 font-semibold text-inherit text-right">Allowance %</TableHead>
              <TableHead className="h-auto py-2.5 px-4 font-semibold text-inherit text-right">Tax Write-Off</TableHead>
              <TableHead className="h-auto py-2.5 px-4 font-semibold text-right text-state-success">Cash Tax Savings</TableHead>
              <TableHead className="h-auto py-2.5 px-4 font-semibold text-inherit text-right">Cumulative Savings</TableHead>
              <TableHead className="h-auto py-2.5 px-4 font-semibold text-right text-primary-600 dark:text-primary-400">NPV Present Value</TableHead>
            </tr>
          </thead>
            <tbody className="divide-y divide-border-default/60">
              {amortization.annualSchedule.map((row) => (
                <tr
                  key={row.year}
                  className={`hover:bg-muted/80 transition-colors ${
                    row.year === 1 ? 'bg-primary-50/30 dark:bg-primary-950/20 font-medium' : ''
                  }`}
                >
                  <td className="py-2 px-4 font-semibold text-fg-primary flex items-center gap-1.5">
                    Year {row.year}
                    {row.year === 1 && (
                      <span className="text-[9px] bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200 px-1 py-0.2 rounded font-bold">
                        Initial
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-3 text-right font-medium text-fg-secondary">
                    {row.ratePercent}%
                  </td>
                  <td className="py-2 px-4 text-right font-medium text-fg-primary">
                    {formatZar(row.writeOffZar)}
                  </td>
                  <td className="py-2 px-4 text-right font-bold text-state-success">
                    {formatZar(row.taxSavingsZar)}
                  </td>
                  <td className="py-2 px-4 text-right text-fg-secondary">
                    {formatZar(row.cumulativeTaxSavingsZar)}
                  </td>
                  <td className="py-2 px-4 text-right font-medium text-primary-600 dark:text-primary-400">
                    {formatZar(row.discountedSavingsZar)}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
      </div>

      {/* Pinned Scenarios Side-by-Side Comparison Table */}
      {pinnedScenarios.length > 0 && (
        <div
          aria-label="Pinned UDZ scenarios comparison"
          className="bg-elevated rounded-xl border border-border-default overflow-hidden shadow-xs"
        >
          <div className="p-4 border-b border-border-default flex items-center justify-between gap-2">
            <div>
              <h3 id="udz-scenario-comparison-heading" className="text-sm font-bold text-fg-primary flex items-center gap-2">
                <GitCompareArrows className="w-4 h-4 text-primary-500" aria-hidden="true" />
                Scenario Comparison ({pinnedScenarios.length}/{MAX_PINNED_SCENARIOS} Pinned)
              </h3>
              <p className="text-[11px] text-surface-500">
                Side-by-side comparison of qualifying capex, Year 1 shelter, total savings, and NPV.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPinnedScenarios([])}
              className="min-h-6 text-xs font-medium text-surface-500 hover:text-state-error transition-colors cursor-pointer"
            >
              Clear All
            </button>
          </div>
          <Table aria-labelledby="udz-scenario-comparison-heading" className="w-full text-xs text-left">
            <thead className="bg-muted/60 text-fg-secondary border-b border-border-default uppercase font-semibold">
              <tr>
                <TableHead className="h-auto py-2.5 px-4 font-semibold text-inherit">Scenario</TableHead>
                <TableHead className="h-auto py-2.5 px-3 font-semibold text-inherit text-right">Qualifying Capex</TableHead>
                <TableHead className="h-auto py-2.5 px-3 font-semibold text-inherit text-right">Year 1 Shelter</TableHead>
                <TableHead className="h-auto py-2.5 px-3 font-semibold text-right text-state-success">Total Savings</TableHead>
                <TableHead className="h-auto py-2.5 px-3 font-semibold text-right text-primary-600 dark:text-primary-400">NPV Savings</TableHead>
                <TableHead className="h-auto py-2.5 px-3 font-semibold text-inherit text-right">Remove</TableHead>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default/60">
              {pinnedScenarios.map((pin) => (
                <tr key={pin.id} className="hover:bg-muted/80 transition-colors">
                  <td className="py-2.5 px-4">
                    <div className="font-semibold text-fg-primary">{pin.label}</div>
                    <div className="text-[10px] text-surface-500">
                      {pin.marginalTaxRatePercent}% tax • {pin.discountRatePercent}% discount
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-medium tabular-nums">
                    {formatZar(pin.totalQualifyingCapexZar)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-medium text-primary-600 dark:text-primary-400 tabular-nums">
                    {formatZar(pin.year1TaxShelterZar)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-state-success tabular-nums">
                    {formatZar(pin.totalTaxSavingsZar)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-primary-600 dark:text-primary-400 tabular-nums">
                    {formatZar(pin.npvTaxSavingsZar)}
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleRemovePinnedScenario(pin.id)}
                      aria-label={`Remove ${pin.label}`}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-surface-400 hover:bg-muted hover:text-state-error transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}

      {/* SARS Statutory Requirements Accordion */}
      <div className="bg-elevated/60 rounded-xl border border-border-default p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-state-success" />
            <span className="text-xs font-bold text-fg-primary">
              SARS Statutory Compliance Requirements (Section 13quat Verification)
            </span>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowComplianceDetails(prev => !prev)}
            className="text-xs cursor-pointer"
          >
            {showComplianceDetails ? 'Hide Checklist' : 'View Checklist'}
          </Button>
        </div>

        {showComplianceDetails && (
          <div className="mt-4 pt-4 border-t border-border-default grid grid-cols-1 sm:grid-cols-2 gap-3 animate-in fade-in">
            {amortization.sarsRequirements.map(req => (
              <div key={req.id} className="p-3 bg-muted rounded-lg border border-border-default">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-fg-primary">{req.title}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted text-fg-secondary">
                    {req.code}
                  </span>
                </div>
                <p className="text-[11px] text-fg-secondary mt-1 leading-relaxed">
                  {req.description}
                </p>
                {req.mandatoryForClaim && (
                  <span className="inline-block mt-2 text-[9px] font-bold uppercase text-state-warning">
                    * Mandatory for annual tax submission
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Statutory Disclaimer */}
      <div className="p-3 rounded-lg bg-muted/70 border border-border-default flex items-start gap-2 text-[11px] text-surface-500 leading-relaxed">
        <HelpCircle className="w-4 h-4 text-surface-400 shrink-0 mt-0.5" />
        <div>
          <strong className="text-fg-secondary">Statutory Notice:</strong> {amortization.disclaimer}
        </div>
      </div>
    </div>
  );
};
