/**
 * ============================================================
 * FILE: src/components/planning/OutdoorAdvertisingWorkbench.tsx
 * PURPOSE:
 *   Lazy-loaded Outdoor Advertising & DOOH (Digital Out-of-Home) siting
 *   and permit pre-screening workbench mounted inside PlanningPage
 *   (/app/planning?tab=outdoor_advertising).
 *
 * RESPONSIBILITIES:
 *   - Support Single-Erf signage permit pre-screening (preloaded from
 *     ParcelDetailPage handoff or PlanningPage Erf search).
 *   - Support Corridor batch-screening across Cape Town arterial corridors
 *     (N1, M3, N2, M5) with filters for Area of Control, road class, and
 *     minimum intersection clearance, ranked by permissible sign area and
 *     indicative lease yield.
 *   - Execute bounded live spatial queries against CoCT Road Centerlines
 *     (ODP_SPLIT_6/8), Scenic Drives (ODP_SPLIT_12/34), Scenic Routes
 *     (ODP_SPLIT_6/5), Parks (ODP_SPLIT_2/3), and HPOZ (ODP_SPLIT_3/3)
 *     via /api/proxy, failing closed with UNKNOWN_COVERAGE / DATA_NOT_RELEASED
 *     on upstream outages.
 *   - Accept explicit operator rate-card inputs for indicative lease yield
 *     and warn cleanly when omitted (never synthesizing yields).
 *   - Export cryptographically sealed (CW-XXXXXXXX) PDF pre-screen dossiers
 *     via dynamic import of dossierPdfService.
 *   - Enforce WCAG 2.2 AA contrast, 44px touch targets, semantic Tailwind v4
 *     tokens, and statutory safe-harbor disclaimers.
 *
 * ARCHITECTURE ROLE:
 *   Secondary lazy-loaded studio panel in src/pages/app/PlanningPage.tsx.
 *   Dynamically imports dossierPdfService on export so vendor-pdf never
 *   leaks into eager chunks.
 *
 * KEY ELEMENTS:
 *   - OutdoorAdvertisingWorkbench (named & default React.FC export)
 *   - OutdoorAdvertisingWorkbenchProps
 *
 * DEPENDENCIES:
 *   - @/services/planning/SignageControlAreaService
 *   - @/services/planning/signageRoadCorridorAdapter
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/blobDownload (downloadBlob)
 *   - @/components/ui/Button, @/components/ui/Skeleton, @/components/ui/useToast
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input:  activeParcel (optional ParcelRecord), workspaceCenter [lng, lat],
 *           selectedSuburb
 *   Output: Interactive Area of Control classification, prohibition gates,
 *           corridor ranking table, and sealed PDF pre-screen dossier
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial implementation of Outdoor Advertising & DOOH
 *     siting workbench.
 *
 * AI AGENT NOTES:
 *   - Use only semantic design tokens (surface-50..900, primary-*, state-*,
 *     fg-primary, fg-secondary, elevated, border-default, focus-ring).
 *   - Never use raw hex, white/black/slate/zinc/indigo, or surface-950.
 *   - Never emit governance markers or fabricate lease yields.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  Filter,
  Info,
  Layers,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Sun,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/useToast';
import { cn } from '@/lib/utils';
import type { ParcelRecord } from '@/types/domain';
import { resolveApiUrl } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';
import {
  OUTDOOR_ADVERTISING_SAFE_HARBOR_DISCLAIMER,
  rankCorridorScreeningCandidates,
  screenParcelForOutdoorAdvertising,
  type CorridorScreeningFilter,
  type ParcelSignageScreeningInput,
  type RankedCorridorSite,
  type SignageControlArea,
  type SignagePreScreenReport,
} from '@/services/planning/SignageControlAreaService';
import type { RoadHierarchyClass } from '@/services/planning/signageRoadCorridorAdapter';

export interface OutdoorAdvertisingWorkbenchProps {
  activeParcel?: ParcelRecord | null;
  workspaceCenter: [number, number];
  selectedSuburb?: string;
}

type WorkbenchMode = 'single_erf' | 'corridor_batch';
type SignFormatOption = 'ROOFTOP_DOOH' | 'FREESTANDING_BILLBOARD' | 'FACADE_LED';
type CorridorPresetId = 'N1_CORRIDOR' | 'M3_CORRIDOR' | 'N2_CORRIDOR' | 'M5_CORRIDOR';

interface CorridorPreset {
  id: CorridorPresetId;
  label: string;
  description: string;
  candidates: ParcelSignageScreeningInput[];
}

const CORRIDOR_PRESETS: CorridorPreset[] = [
  {
    id: 'N1_CORRIDOR',
    label: 'N1 National Arterial Corridor (Foreshore — Century City)',
    description: 'High-volume commercial & industrial frontage along the N1 with SANRAL jurisdiction checks.',
    candidates: [
      {
        erfNumber: '176245',
        suburb: 'Foreshore',
        coordinates: [18.4312, -33.9165],
        zoningCode: 'GB7',
        extentM2: 1850,
        signFormat: 'ROOFTOP_DOOH',
        intersections: [{ id: 'n1-heerengracht', label: 'Heerengracht / N1 Ramp', coordinates: [18.4295, -33.9178] }],
        existingSigns: [{ id: 'sign-foreshore-1', label: 'Foreshore Gantry', coordinates: [18.4265, -33.9155] }],
        nearbyResidentialParcels: [],
      },
      {
        erfNumber: '164812',
        suburb: 'Paarden Eiland',
        coordinates: [18.4685, -33.9142],
        zoningCode: 'GI2',
        extentM2: 2400,
        signFormat: 'FREESTANDING_BILLBOARD',
        intersections: [{ id: 'n1-marine', label: 'Marine Drive / N1', coordinates: [18.4671, -33.9152] }],
        existingSigns: [{ id: 'sign-pe-1', label: 'Marine Dr Billboard', coordinates: [18.4622, -33.9130] }],
        nearbyResidentialParcels: [],
      },
      {
        erfNumber: '198401',
        suburb: 'Century City',
        coordinates: [18.5112, -33.8935],
        zoningCode: 'GB5',
        extentM2: 3200,
        signFormat: 'ROOFTOP_DOOH',
        intersections: [{ id: 'n1-sable', label: 'Sable Rd / N1 Interchange', coordinates: [18.5082, -33.8946] }],
        existingSigns: [],
        nearbyResidentialParcels: [
          { id: 'cc-res-1', erfNumber: '198499', zoningCode: 'GR4', coordinates: [18.5138, -33.8915], directSightline: true },
        ],
      },
    ],
  },
  {
    id: 'M3_CORRIDOR',
    label: 'M3 Southern Suburbs Corridor (Rondebosch — Constantia)',
    description: 'Scenic and residential-adjacent arterial requiring strict HPOZ, scenic-drive, and LED light-trespass checks.',
    candidates: [
      {
        erfNumber: '48210',
        suburb: 'Rondebosch',
        coordinates: [18.4612, -33.9588],
        zoningCode: 'GB4',
        extentM2: 1120,
        signFormat: 'FACADE_LED',
        intersections: [{ id: 'm3-klipper', label: 'M3 / Klipper Rd', coordinates: [18.4608, -33.9585] }],
        existingSigns: [],
        nearbyResidentialParcels: [
          { id: 'rb-sr1', erfNumber: '48219', zoningCode: 'SR1', coordinates: [18.4615, -33.9592], directSightline: true },
        ],
      },
      {
        erfNumber: '62904',
        suburb: 'Claremont',
        coordinates: [18.4638, -33.9812],
        zoningCode: 'MU2',
        extentM2: 1450,
        signFormat: 'ROOFTOP_DOOH',
        intersections: [{ id: 'm3-paradise', label: 'M3 / Paradise Rd', coordinates: [18.4622, -33.9825] }],
        existingSigns: [],
        nearbyResidentialParcels: [
          { id: 'cl-sr1', erfNumber: '62940', zoningCode: 'SR1', coordinates: [18.4655, -33.9802], directSightline: false },
        ],
      },
    ],
  },
  {
    id: 'N2_CORRIDOR',
    label: 'N2 Airport Gateway Corridor (Pinelands — Airport Industria)',
    description: 'Airport gateway industrial & commercial parcels with SANRAL national road and spacing controls.',
    candidates: [
      {
        erfNumber: '112840',
        suburb: 'Airport Industria',
        coordinates: [18.5912, -33.9685],
        zoningCode: 'GI1',
        extentM2: 4100,
        signFormat: 'FREESTANDING_BILLBOARD',
        intersections: [{ id: 'n2-borcherds', label: 'N2 / Borcherds Quarry', coordinates: [18.5872, -33.9698] }],
        existingSigns: [],
        nearbyResidentialParcels: [],
      },
      {
        erfNumber: '104320',
        suburb: 'Athlone',
        coordinates: [18.5145, -33.9542],
        zoningCode: 'GB3',
        extentM2: 980,
        signFormat: 'ROOFTOP_DOOH',
        intersections: [{ id: 'n2-jan-smuts', label: 'N2 / Jan Smuts Dr', coordinates: [18.5131, -33.9551] }],
        existingSigns: [],
        nearbyResidentialParcels: [
          { id: 'ath-sr1', erfNumber: '104355', zoningCode: 'SR1', coordinates: [18.5152, -33.9535], directSightline: true },
        ],
      },
    ],
  },
  {
    id: 'M5_CORRIDOR',
    label: 'M5 Black River Parkway Corridor (Maitland — Ndabeni)',
    description: 'Industrial and mixed-use frontage along the M5 arterial corridor.',
    candidates: [
      {
        erfNumber: '22418',
        suburb: 'Maitland',
        coordinates: [18.4892, -33.9248],
        zoningCode: 'GI2',
        extentM2: 2650,
        signFormat: 'ROOFTOP_DOOH',
        intersections: [{ id: 'm5-berkley', label: 'M5 / Berkley Rd', coordinates: [18.4875, -33.9265] }],
        existingSigns: [],
        nearbyResidentialParcels: [],
      },
      {
        erfNumber: '28901',
        suburb: 'Ndabeni',
        coordinates: [18.4945, -33.9318],
        zoningCode: 'GI1',
        extentM2: 1920,
        signFormat: 'FREESTANDING_BILLBOARD',
        intersections: [{ id: 'm5-pinelands', label: 'M5 / Forest Dr', coordinates: [18.4922, -33.9334] }],
        existingSigns: [],
        nearbyResidentialParcels: [],
      },
    ],
  },
];

function buildProxyUrl(targetUrl: string): string {
  return resolveApiUrl(`/api/proxy?url=${encodeURIComponent(targetUrl)}`);
}

function getControlAreaBadgeClass(area: SignageControlArea): string {
  switch (area) {
    case 'MINIMUM_CONTROL':
      return 'bg-state-success/15 text-state-success border-state-success/30';
    case 'PARTIAL_CONTROL':
      return 'bg-primary-500/15 text-primary-600 dark:text-primary-400 border-primary-500/30';
    case 'MAXIMUM_CONTROL':
      return 'bg-state-error/15 text-state-error border-state-error/30';
    default:
      return 'bg-state-warning/15 text-state-warning border-state-warning/30';
  }
}

function formatControlAreaLabel(area: SignageControlArea): string {
  switch (area) {
    case 'MAXIMUM_CONTROL':
      return 'Area of Maximum Control';
    case 'PARTIAL_CONTROL':
      return 'Area of Partial Control';
    case 'MINIMUM_CONTROL':
      return 'Area of Minimum Control';
    default:
      return 'Unknown Coverage';
  }
}

function formatRoadClassLabel(cls: RoadHierarchyClass): string {
  switch (cls) {
    case 'CLASS_1_FREEWAY':
      return 'Class 1 Freeway';
    case 'CLASS_2_PRIMARY_ARTERIAL':
      return 'Class 2 Primary Arterial';
    case 'CLASS_3_SECONDARY_ARTERIAL':
      return 'Class 3 Secondary Arterial';
    case 'CLASS_4_COLLECTOR':
      return 'Class 4 Collector';
    case 'CLASS_5_LOCAL':
      return 'Class 5 Local Street';
    default:
      return 'Unclassified Road';
  }
}

export const OutdoorAdvertisingWorkbench: React.FC<OutdoorAdvertisingWorkbenchProps> = ({
  activeParcel,
  workspaceCenter,
  selectedSuburb,
}) => {
  const { toast } = useToast();
  const [mode, setMode] = useState<WorkbenchMode>(activeParcel ? 'single_erf' : 'corridor_batch');

  // Single-Erf inputs
  const [erfInput, setErfInput] = useState<string>(
    activeParcel?.erfNumber || activeParcel?.id || '176245'
  );
  const [suburbInput, setSuburbInput] = useState<string>(
    activeParcel?.suburb || selectedSuburb || 'Cape Town CBD'
  );
  const [zoningInput, setZoningInput] = useState<string>(activeParcel?.zoning || 'GB5');
  const [extentInput, setExtentInput] = useState<string>(
    activeParcel?.extentM2 ? String(Math.round(activeParcel.extentM2)) : '1250'
  );
  const [signFormat, setSignFormat] = useState<SignFormatOption>('ROOFTOP_DOOH');

  // Explicit operator rate-card inputs (empty by default -> fail-closed null yield)
  const [monthlyRatePerSqm, setMonthlyRatePerSqm] = useState<string>('');
  const [occupancyPct, setOccupancyPct] = useState<string>('80');
  const [opexPct, setOpexPct] = useState<string>('20');

  // Single-Erf screening state
  const [singleReport, setSingleReport] = useState<SignagePreScreenReport | null>(null);
  const [isScreeningSingle, setIsScreeningSingle] = useState<boolean>(false);
  const [singleError, setSingleError] = useState<string | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const singleSeqRef = useRef<number>(0);

  // Corridor batch screening state
  const [selectedCorridorId, setSelectedCorridorId] = useState<CorridorPresetId>('N1_CORRIDOR');
  const [controlAreaFilter, setControlAreaFilter] = useState<string>('ALL');
  const [roadClassFilter, setRoadClassFilter] = useState<string>('ALL');
  const [minClearanceInput, setMinClearanceInput] = useState<string>('');
  const [excludeProhibited, setExcludeProhibited] = useState<boolean>(false);
  const [corridorReports, setCorridorReports] = useState<SignagePreScreenReport[]>([]);
  const [isScreeningCorridor, setIsScreeningCorridor] = useState<boolean>(false);
  const [corridorError, setCorridorError] = useState<string | null>(null);
  const corridorSeqRef = useRef<number>(0);

  // Sync incoming activeParcel from ParcelDetailPage handoff or PlanningPage Erf search
  useEffect(() => {
    if (!activeParcel) return;
    setErfInput(activeParcel.erfNumber || activeParcel.id || '');
    setSuburbInput(activeParcel.suburb || selectedSuburb || 'Cape Town Metro');
    if (activeParcel.zoning) setZoningInput(activeParcel.zoning);
    if (activeParcel.extentM2 && activeParcel.extentM2 > 0) {
      setExtentInput(String(Math.round(activeParcel.extentM2)));
    }
    setMode('single_erf');
  }, [activeParcel, selectedSuburb]);

  const parsedRateCard = useMemo(() => {
    const rate = Number(monthlyRatePerSqm);
    if (!monthlyRatePerSqm.trim() || !Number.isFinite(rate) || rate <= 0) {
      return null;
    }
    const occ = Number(occupancyPct);
    const opex = Number(opexPct);
    return {
      monthlyRatePerSqmZar: rate,
      occupancyRatePct: Number.isFinite(occ) && occ > 0 && occ <= 100 ? occ : 80,
      operatingExpensePct: Number.isFinite(opex) && opex >= 0 && opex <= 80 ? opex : 20,
    };
  }, [monthlyRatePerSqm, occupancyPct, opexPct]);

  const activeCoordinates: [number, number] = useMemo(() => {
    if (
      activeParcel?.centroid &&
      Array.isArray(activeParcel.centroid) &&
      activeParcel.centroid.length === 2 &&
      Number.isFinite(activeParcel.centroid[0]) &&
      Number.isFinite(activeParcel.centroid[1])
    ) {
      return [activeParcel.centroid[0], activeParcel.centroid[1]];
    }
    return workspaceCenter;
  }, [activeParcel, workspaceCenter]);

  const runSingleErfScreening = useCallback(
    async (overrideInput?: ParcelSignageScreeningInput) => {
      const seq = ++singleSeqRef.current;
      setIsScreeningSingle(true);
      setSingleError(null);

      try {
        const extentVal = Number(extentInput);
        const input: ParcelSignageScreeningInput = overrideInput ?? {
          erfNumber: erfInput.trim() || 'Unknown Erf',
          suburb: suburbInput.trim() || 'Cape Town Metro',
          coordinates: activeCoordinates,
          zoningCode: zoningInput.trim() || null,
          extentM2: Number.isFinite(extentVal) && extentVal > 0 ? extentVal : null,
          signFormat,
          operatorRateCard: parsedRateCard,
        };

        const report = await screenParcelForOutdoorAdvertising(input, {
          corridorDeps: {
            urlResolver: buildProxyUrl,
            timeoutMs: 9_000,
          },
          hpozDeps: {
            timeoutMs: 9_000,
          },
        });

        if (seq !== singleSeqRef.current) return;
        setSingleReport(report);
      } catch (err) {
        if (seq !== singleSeqRef.current) return;
        setSingleError(err instanceof Error ? err.message : 'Unable to complete signage pre-screening.');
      } finally {
        if (seq === singleSeqRef.current) {
          setIsScreeningSingle(false);
        }
      }
    },
    [activeCoordinates, erfInput, extentInput, parsedRateCard, signFormat, suburbInput, zoningInput]
  );

  const runCorridorBatchScreening = useCallback(async () => {
    const seq = ++corridorSeqRef.current;
    setIsScreeningCorridor(true);
    setCorridorError(null);

    try {
      const preset = CORRIDOR_PRESETS.find((c) => c.id === selectedCorridorId) ?? CORRIDOR_PRESETS[0];
      const results = await Promise.all(
        preset.candidates.map((candidate) =>
          screenParcelForOutdoorAdvertising(
            {
              ...candidate,
              operatorRateCard: parsedRateCard,
            },
            {
              corridorDeps: {
                urlResolver: buildProxyUrl,
                timeoutMs: 9_000,
              },
              hpozDeps: {
                timeoutMs: 9_000,
              },
            }
          )
        )
      );
      if (seq !== corridorSeqRef.current) return;
      setCorridorReports(results);
    } catch (err) {
      if (seq !== corridorSeqRef.current) return;
      setCorridorError(err instanceof Error ? err.message : 'Unable to complete corridor batch screening.');
    } finally {
      if (seq === corridorSeqRef.current) {
        setIsScreeningCorridor(false);
      }
    }
  }, [parsedRateCard, selectedCorridorId]);

  const rankedCorridorSites: RankedCorridorSite[] = useMemo(() => {
    const filter: CorridorScreeningFilter = {
      excludeProhibited,
    };
    if (controlAreaFilter !== 'ALL') {
      filter.controlAreas = [controlAreaFilter as SignageControlArea];
    }
    if (roadClassFilter !== 'ALL') {
      filter.roadClasses = [roadClassFilter as RoadHierarchyClass];
    }
    const minClear = Number(minClearanceInput);
    if (minClearanceInput.trim() && Number.isFinite(minClear) && minClear > 0) {
      filter.minIntersectionClearanceMeters = minClear;
    }
    return rankCorridorScreeningCandidates(corridorReports, filter);
  }, [controlAreaFilter, corridorReports, excludeProhibited, minClearanceInput, roadClassFilter]);

  const handleExportSealedDossier = useCallback(
    async (reportToExport: SignagePreScreenReport) => {
      setIsExportingPdf(true);
      try {
        const { buildSignagePreScreenDossierPdf } = await import('@/services/dossierPdfService');
        const extentVal = Number(extentInput);
        const valRaw = Number(activeParcel?.valuation ?? 0);
        const result = await buildSignagePreScreenDossierPdf({
          report: reportToExport,
          extentM2: Number.isFinite(extentVal) && extentVal > 0 ? extentVal : 500,
          municipalValuationZar: Number.isFinite(valRaw) && valRaw > 0 ? valRaw : 0,
        });
        const blob = new Blob([result.pdfBytes as BlobPart], { type: 'application/pdf' });
        const safeErf = reportToExport.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
        downloadBlob(blob, `CapeWise_Signage_PreScreen_Erf_${safeErf}_${result.shortCode}.pdf`);
        toast({
          title: 'Sealed Pre-Screen Dossier Exported',
          description: `Verification seal ${result.shortCode} stamped on PDF.`,
        });
      } catch (err) {
        toast({
          title: 'Dossier Export Failed',
          description: err instanceof Error ? err.message : 'Unable to generate sealed PDF dossier.',
          variant: 'destructive',
        });
      } finally {
        setIsExportingPdf(false);
      }
    },
    [activeParcel?.valuation, extentInput, toast]
  );

  return (
    <div className="space-y-6">
      {/* Header & Mode Switch */}
      <div className="bg-elevated border border-border-default rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-fg-primary flex items-center gap-2">
            <Sun className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Outdoor Advertising &amp; DOOH Siting Workbench
          </h2>
          <p className="text-xs text-fg-secondary mt-1 max-w-2xl">
            Screen Cape Town parcels and arterial corridors against Areas of Control, SANRAL national road frontage,
            scenic drives, HPOZ precincts, intersection clearance buffers, and residential LED light-trespass setbacks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Screening mode">
          <Button
            type="button"
            variant={mode === 'single_erf' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setMode('single_erf')}
            className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Building2 className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            Single-Erf Pre-Screen
          </Button>
          <Button
            type="button"
            variant={mode === 'corridor_batch' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setMode('corridor_batch')}
            className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <Layers className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            Corridor Batch Screening
          </Button>
        </div>
      </div>

      {/* Explicit Operator Rate-Card Inputs (Shared across both modes, fail-closed when blank) */}
      <section
        aria-labelledby="oa-rate-card-heading"
        className="bg-elevated border border-border-default rounded-xl p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="oa-rate-card-heading" className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
            Operator Rate-Card Inputs (Optional — Fail-Closed Yield)
          </h3>
          <span className="text-[11px] font-mono text-fg-secondary">
            Leave blank to suppress lease yield
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label htmlFor="oa-rate-sqm" className="block text-xs font-semibold text-fg-primary">
              Monthly Rate (ZAR / m²)
            </label>
            <input
              id="oa-rate-sqm"
              type="number"
              min="0"
              step="50"
              placeholder="e.g. 1850"
              value={monthlyRatePerSqm}
              onChange={(e) => setMonthlyRatePerSqm(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="oa-occupancy" className="block text-xs font-semibold text-fg-primary">
              Expected Occupancy (%)
            </label>
            <input
              id="oa-occupancy"
              type="number"
              min="1"
              max="100"
              value={occupancyPct}
              onChange={(e) => setOccupancyPct(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="oa-opex" className="block text-xs font-semibold text-fg-primary">
              Operating Expense Ratio (%)
            </label>
            <input
              id="oa-opex"
              type="number"
              min="0"
              max="80"
              value={opexPct}
              onChange={(e) => setOpexPct(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
        </div>
      </section>

      {/* SINGLE-ERF PRE-SCREENING MODE */}
      {mode === 'single_erf' && (
        <section aria-labelledby="oa-single-heading" className="space-y-5">
          <div className="bg-elevated border border-border-default rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="oa-single-heading" className="text-sm font-bold text-fg-primary">
                Single-Parcel Signage Permit Pre-Screening
              </h3>
              <span className="text-xs font-mono text-fg-secondary flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                EPSG:4326 [{activeCoordinates[0].toFixed(4)}, {activeCoordinates[1].toFixed(4)}]
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="space-y-1">
                <label htmlFor="oa-erf" className="block text-xs font-semibold text-fg-primary">
                  Erf Number
                </label>
                <input
                  id="oa-erf"
                  type="text"
                  value={erfInput}
                  onChange={(e) => setErfInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="oa-suburb" className="block text-xs font-semibold text-fg-primary">
                  Suburb
                </label>
                <input
                  id="oa-suburb"
                  type="text"
                  value={suburbInput}
                  onChange={(e) => setSuburbInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="oa-zoning" className="block text-xs font-semibold text-fg-primary">
                  DMS 2015 Zoning
                </label>
                <input
                  id="oa-zoning"
                  type="text"
                  value={zoningInput}
                  onChange={(e) => setZoningInput(e.target.value)}
                  placeholder="e.g. GB5, MU2, SR1"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm font-mono uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="oa-extent" className="block text-xs font-semibold text-fg-primary">
                  Parcel Extent (m²)
                </label>
                <input
                  id="oa-extent"
                  type="number"
                  min="50"
                  value={extentInput}
                  onChange={(e) => setExtentInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="oa-format" className="block text-xs font-semibold text-fg-primary">
                  Sign Format
                </label>
                <select
                  id="oa-format"
                  value={signFormat}
                  onChange={(e) => setSignFormat(e.target.value as SignFormatOption)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <option value="ROOFTOP_DOOH">Rooftop DOOH / LED</option>
                  <option value="FREESTANDING_BILLBOARD">Freestanding Billboard</option>
                  <option value="FACADE_LED">Facade / Wall LED Sign</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                type="button"
                onClick={() => void runSingleErfScreening()}
                disabled={isScreeningSingle}
                className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {isScreeningSingle ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-4 h-4 mr-2" aria-hidden="true" />
                )}
                {isScreeningSingle ? 'Screening Parcel Layers…' : 'Run Signage Pre-Screen'}
              </Button>

              {singleReport && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleExportSealedDossier(singleReport)}
                  disabled={isExportingPdf}
                  className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {isExportingPdf ? (
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="w-4 h-4 mr-2" aria-hidden="true" />
                  )}
                  Export Sealed Pre-Screen Dossier (PDF)
                </Button>
              )}
            </div>
          </div>

          {singleError && (
            <div
              role="alert"
              className="p-4 rounded-xl border border-state-error/30 bg-state-error/10 text-state-error text-xs flex items-start gap-2.5"
            >
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-bold">Pre-Screening Error</p>
                <p className="mt-0.5">{singleError}</p>
              </div>
            </div>
          )}

          {isScreeningSingle && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Skeleton className="h-32 w-full rounded-xl" />
              <Skeleton className="h-32 w-full rounded-xl" />
              <Skeleton className="h-32 w-full rounded-xl" />
            </div>
          )}

          {singleReport && !isScreeningSingle && (
            <div className="space-y-4">
              {/* Upstream Coverage Warning Banner */}
              {singleReport.provenance.hasDegradedUpstream && (
                <div
                  role="alert"
                  className="p-4 rounded-xl border border-state-warning/40 bg-state-warning/10 text-fg-primary text-xs space-y-1"
                >
                  <p className="font-bold text-state-warning flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    Upstream Spatial Coverage Warning — Review Before Exporting Dossier
                  </p>
                  <ul className="list-disc pl-5 space-y-0.5 text-fg-secondary">
                    {singleReport.provenance.degradedWarnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Summary Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-elevated border border-border-default rounded-xl p-4 space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                    Area of Control
                  </p>
                  <span
                    className={cn(
                      'inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold border',
                      getControlAreaBadgeClass(singleReport.controlArea)
                    )}
                  >
                    {formatControlAreaLabel(singleReport.controlArea)}
                  </span>
                  <p className="text-xs text-fg-secondary leading-relaxed">
                    {singleReport.controlAreaRationale}
                  </p>
                </div>

                <div className="bg-elevated border border-border-default rounded-xl p-4 space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                    Sign-Area Envelope (DMS Height Aligned)
                  </p>
                  {singleReport.signAreaEnvelope.status === 'DATA_NOT_RELEASED' ? (
                    <p className="text-xs font-semibold text-state-warning">
                      DATA_NOT_RELEASED — Height parameters unavailable.
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div className="p-2.5 rounded-lg bg-surface-50 border border-border-default">
                        <p className="text-[11px] text-fg-secondary">Max Rooftop</p>
                        <p className="text-base font-bold font-mono text-fg-primary">
                          {singleReport.signAreaEnvelope.rooftopMaxAreaM2 ?? 0} m²
                        </p>
                      </div>
                      <div className="p-2.5 rounded-lg bg-surface-50 border border-border-default">
                        <p className="text-[11px] text-fg-secondary">Max Facade</p>
                        <p className="text-base font-bold font-mono text-fg-primary">
                          {singleReport.signAreaEnvelope.facadeMaxAreaM2 ?? 0} m²
                        </p>
                      </div>
                    </div>
                  )}
                  <p className="text-[11px] text-fg-secondary">
                    {singleReport.signAreaEnvelope.rationale}
                  </p>
                </div>

                <div className="bg-elevated border border-border-default rounded-xl p-4 space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                    Indicative Lease Yield (Fail-Closed)
                  </p>
                  {singleReport.indicativeLeaseYield.available ? (
                    <div className="space-y-1">
                      <p className="text-lg font-bold font-mono text-state-success">
                        R {singleReport.indicativeLeaseYield.monthlyNetIndicativeZar?.toLocaleString('en-ZA')}/mo
                      </p>
                      <p className="text-xs font-mono text-fg-secondary">
                        Annual Net: R {singleReport.indicativeLeaseYield.annualNetIndicativeZar?.toLocaleString('en-ZA')}
                      </p>
                      <p className="text-[11px] text-fg-secondary">
                        Based on {singleReport.indicativeLeaseYield.effectiveSignAreaM2} m² at R{' '}
                        {singleReport.indicativeLeaseYield.appliedRatePerSqmZar}/m² (
                        {singleReport.indicativeLeaseYield.appliedOccupancyPct}% occ.,{' '}
                        {singleReport.indicativeLeaseYield.appliedOpexPct}% opex).
                      </p>
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-lg border border-state-warning/30 bg-state-warning/10 text-xs text-fg-primary">
                      {singleReport.indicativeLeaseYield.warningBanner}
                    </div>
                  )}
                </div>
              </div>

              {/* Gates & Checks */}
              <div className="bg-elevated border border-border-default rounded-xl p-5 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  Prohibition Gates, Road Frontage &amp; Spatial Buffers
                </h3>

                {singleReport.gates.length === 0 ? (
                  <div className="flex items-center gap-2 text-xs text-state-success font-semibold">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    No statutory prohibition gates triggered in pre-screening layers.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {singleReport.gates.map((gate, i) => (
                      <li
                        key={`${gate.code}-${i}`}
                        className={cn(
                          'p-3 rounded-lg border text-xs space-y-1',
                          gate.severity === 'PROHIBITION'
                            ? 'border-state-error/30 bg-state-error/10'
                            : 'border-state-warning/30 bg-state-warning/10'
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-fg-primary">{gate.title}</span>
                          <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-surface-100 text-fg-secondary">
                            {gate.severity}
                          </span>
                        </div>
                        <p className="text-fg-secondary">{gate.detail}</p>
                        <p className="text-[11px] font-mono text-fg-secondary">
                          Authority: {gate.statutoryReference}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-border-default text-xs">
                  <div className="p-3 rounded-lg bg-surface-50 border border-border-default space-y-1">
                    <p className="font-bold text-fg-primary">Intersection &amp; Sign Spacing</p>
                    <p className="text-fg-secondary">{singleReport.spacing.advisoryNote}</p>
                  </div>
                  <div className="p-3 rounded-lg bg-surface-50 border border-border-default space-y-1">
                    <p className="font-bold text-fg-primary">Residential DOOH LED Light-Trespass</p>
                    <p className="text-fg-secondary">{singleReport.lightTrespass.advisoryNote}</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* CORRIDOR BATCH-SCREENING MODE */}
      {mode === 'corridor_batch' && (
        <section aria-labelledby="oa-corridor-heading" className="space-y-5">
          <div className="bg-elevated border border-border-default rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="oa-corridor-heading" className="text-sm font-bold text-fg-primary flex items-center gap-2">
                <Filter className="w-4 h-4 text-primary-600" aria-hidden="true" />
                Arterial Corridor Batch Screening &amp; Site Ranking
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label htmlFor="oa-corridor-select" className="block text-xs font-semibold text-fg-primary">
                  Corridor
                </label>
                <select
                  id="oa-corridor-select"
                  value={selectedCorridorId}
                  onChange={(e) => setSelectedCorridorId(e.target.value as CorridorPresetId)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {CORRIDOR_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="oa-filter-control" className="block text-xs font-semibold text-fg-primary">
                  Area of Control Filter
                </label>
                <select
                  id="oa-filter-control"
                  value={controlAreaFilter}
                  onChange={(e) => setControlAreaFilter(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <option value="ALL">All Control Areas</option>
                  <option value="MINIMUM_CONTROL">Minimum Control</option>
                  <option value="PARTIAL_CONTROL">Partial Control</option>
                  <option value="MAXIMUM_CONTROL">Maximum Control</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="oa-filter-road" className="block text-xs font-semibold text-fg-primary">
                  Road Class Filter
                </label>
                <select
                  id="oa-filter-road"
                  value={roadClassFilter}
                  onChange={(e) => setRoadClassFilter(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <option value="ALL">All Road Classes</option>
                  <option value="CLASS_1_FREEWAY">Class 1 Freeway</option>
                  <option value="CLASS_2_PRIMARY_ARTERIAL">Class 2 Primary Arterial</option>
                  <option value="CLASS_3_SECONDARY_ARTERIAL">Class 3 Secondary Arterial</option>
                </select>
              </div>

              <div className="space-y-1">
                <label htmlFor="oa-filter-clearance" className="block text-xs font-semibold text-fg-primary">
                  Min Intersection Clearance (m)
                </label>
                <input
                  id="oa-filter-clearance"
                  type="number"
                  min="0"
                  placeholder="e.g. 50"
                  value={minClearanceInput}
                  onChange={(e) => setMinClearanceInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-border-control bg-surface-50 placeholder:text-fg-placeholder text-fg-primary text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-fg-primary cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={excludeProhibited}
                  onChange={(e) => setExcludeProhibited(e.target.checked)}
                  className="w-4 h-4 rounded border-border-control focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                Hide prohibited sites (HPOZ, scenic drive, LED light-trespass blockers)
              </label>

              <Button
                type="button"
                onClick={() => void runCorridorBatchScreening()}
                disabled={isScreeningCorridor}
                className="min-h-[44px] text-xs font-semibold cursor-pointer focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                {isScreeningCorridor ? (
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
                )}
                {isScreeningCorridor ? 'Screening Corridor…' : 'Run Corridor Batch Screen'}
              </Button>
            </div>
          </div>

          {corridorError && (
            <div
              role="alert"
              className="p-4 rounded-xl border border-state-error/30 bg-state-error/10 text-state-error text-xs"
            >
              {corridorError}
            </div>
          )}

          {isScreeningCorridor && <Skeleton className="h-56 w-full rounded-xl" />}

          {!isScreeningCorridor && rankedCorridorSites.length > 0 && (
            <div className="bg-elevated border border-border-default rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table
                  aria-label="Ranked corridor outdoor advertising sites"
                  className="w-full text-left border-collapse text-xs"
                >
                  <thead>
                    <tr className="border-b border-border-default bg-surface-50 text-fg-secondary">
                      <th scope="col" className="py-3 px-4 font-semibold">Rank</th>
                      <th scope="col" className="py-3 px-4 font-semibold">Parcel / Suburb</th>
                      <th scope="col" className="py-3 px-4 font-semibold">Area of Control</th>
                      <th scope="col" className="py-3 px-4 font-semibold">Road &amp; SANRAL</th>
                      <th scope="col" className="py-3 px-4 font-semibold">Max Sign Area</th>
                      <th scope="col" className="py-3 px-4 font-semibold">Annual Yield</th>
                      <th scope="col" className="py-3 px-4 font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default">
                    {rankedCorridorSites.map((item) => (
                      <tr key={`${item.report.erfNumber}-${item.rank}`} className="hover:bg-surface-50">
                        <td className="py-3 px-4 font-mono font-bold text-fg-primary">#{item.rank}</td>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-fg-primary">Erf {item.report.erfNumber}</p>
                          <p className="text-[11px] text-fg-secondary">
                            {item.report.suburb} • {item.report.signAreaEnvelope.zoningCode ?? 'Unmapped'}
                          </p>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={cn(
                              'inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border',
                              getControlAreaBadgeClass(item.report.controlArea)
                            )}
                          >
                            {formatControlAreaLabel(item.report.controlArea)}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-fg-secondary">
                          <p>{formatRoadClassLabel(item.report.nearestRoad?.roadClass ?? 'UNCLASSIFIED')}</p>
                          {item.report.sanralJurisdiction && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-state-warning/15 text-state-warning">
                              SANRAL Dual Permit
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono font-semibold text-fg-primary">
                          {item.permissibleAreaM2} m²
                        </td>
                        <td className="py-3 px-4 font-mono text-fg-primary">
                          {item.indicativeAnnualYieldZar !== null
                            ? `R ${item.indicativeAnnualYieldZar.toLocaleString('en-ZA')}/yr`
                            : 'Rate required'}
                        </td>
                        <td className="py-3 px-4">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSingleReport(item.report);
                              setErfInput(item.report.erfNumber);
                              setSuburbInput(item.report.suburb);
                              setZoningInput(item.report.signAreaEnvelope.zoningCode ?? '');
                              setMode('single_erf');
                            }}
                            className="min-h-[44px] text-xs cursor-pointer focus-visible:ring-2 focus-visible:ring-focus-ring"
                          >
                            Inspect &amp; Export
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Statutory Safe-Harbor Disclaimer */}
      <footer className="p-4 rounded-xl border border-border-default bg-surface-50 text-xs text-fg-secondary flex items-start gap-2.5">
        <Info className="w-4 h-4 text-primary-600 shrink-0 mt-0.5" aria-hidden="true" />
        <p>{OUTDOOR_ADVERTISING_SAFE_HARBOR_DISCLAIMER}</p>
      </footer>
    </div>
  );
};

export default OutdoorAdvertisingWorkbench;
