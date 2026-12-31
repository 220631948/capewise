/**
 * ============================================================
 * FILE: src/components/planning/OutdoorAdvertisingCorridorPanel.tsx
 * PURPOSE:
 *   Lazy-loaded secondary workbench panel for corridor billboard and DOOH
 *   batch-screening along Cape Town arterial and national road corridors
 *   (N1, M3, M5, R27, or active suburb).
 *
 * RESPONSIBILITIES:
 *   - Allow operators to choose a Cape Town arterial corridor or suburb
 *   - Filter candidate sites by Area of Control, arterial/freeway frontage,
 *     SANRAL jurisdiction, and minimum intersection clearance
 *   - Execute bounded spatial screening via SignageControlAreaService with
 *     fail-closed handling for upstream GIS outages
 *   - Rank qualifying sites by compliance status, permissible sign area,
 *     and estimated lease yield (only when explicit rate-card inputs exist)
 *   - Hand off any shortlisted site into the single-parcel inspector
 *
 * ARCHITECTURE ROLE:
 *   Secondary panel lazy-loaded by OutdoorAdvertisingWorkbench so initial
 *   Single-Parcel Pre-Screening visits remain lightweight.
 *
 * KEY ELEMENTS:
 *   - OutdoorAdvertisingCorridorPanel (named React.FC export)
 *   - CORRIDOR_PRESETS (verified Cape Town EPSG:4326 corridor sample points)
 *
 * DEPENDENCIES:
 *   - @/services/planning/SignageControlAreaService
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - @/utils/formatters (formatZar)
 *   - @/components/ui/Button
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input:  selectedGeography, signFormat, rateCard, onSelectCandidate callback
 *   Output: Ranked corridor screening table with SANRAL & prohibition flags
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial implementation for Outdoor Advertising & DOOH workbench.
 *
 * AI AGENT NOTES:
 *   - Use semantic design tokens only (bg-elevated, text-fg-primary, state-*).
 *   - Enforce min-h-[44px] touch targets and WCAG 2.2 AA contrast.
 *   - Never fabricate lease yields when operator rate-card inputs are absent.
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Filter,
  Loader2,
  Play,
  Route,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  SignageControlAreaService,
  type OperatorRateCardInput,
  type RankedCorridorSite,
  type SignageControlArea,
  type SignageFormatType,
  type SignageScreeningResult,
} from '@/services/planning/SignageControlAreaService';
import { resolveApiUrl } from '@/utils/apiConfig';
import { formatZar } from '@/utils/formatters';
import { cn } from '@/lib/utils';

interface CorridorCandidateSeed {
  id: string;
  erfNumber: string;
  label: string;
  suburb: string;
  zoningCode: string;
  parcelAreaM2: number;
  coordinates: [number, number]; // EPSG:4326 [lng, lat]
  signAzimuthDegrees: number;
}

interface CorridorPreset {
  id: string;
  label: string;
  description: string;
  candidates: CorridorCandidateSeed[];
}

export const CORRIDOR_PRESETS: ReadonlyArray<CorridorPreset> = [
  {
    id: 'n1-arterial',
    label: 'N1 National Corridor (Paarden Eiland → Century City → Bellville)',
    description: 'High-exposure national freeway frontage subject to SANRAL & CoCT dual oversight.',
    candidates: [
      {
        id: 'n1-paarden-eiland',
        erfNumber: '16420',
        label: 'Paarden Eiland Industrial Spine',
        suburb: 'Paarden Eiland',
        zoningCode: 'GI1',
        parcelAreaM2: 2400,
        coordinates: [18.4725, -33.9125],
        signAzimuthDegrees: 220,
      },
      {
        id: 'n1-century-city',
        erfNumber: '19842',
        label: 'Century City Commercial Node',
        suburb: 'Century City',
        zoningCode: 'GB5',
        parcelAreaM2: 3800,
        coordinates: [18.5112, -33.8924],
        signAzimuthDegrees: 180,
      },
      {
        id: 'n1-goodwood-gb4',
        erfNumber: '22105',
        label: 'N1 City / Goodwood Retail Frontage',
        suburb: 'Goodwood',
        zoningCode: 'GB4',
        parcelAreaM2: 2100,
        coordinates: [18.5594, -33.8918],
        signAzimuthDegrees: 170,
      },
      {
        id: 'n1-milnerton-coastal',
        erfNumber: '14008',
        label: 'Woodbridge / Lagoon Approach',
        suburb: 'Milnerton',
        zoningCode: 'GB2',
        parcelAreaM2: 1200,
        coordinates: [18.4902, -33.8904],
        signAzimuthDegrees: 260,
      },
    ],
  },
  {
    id: 'm3-arterial',
    label: 'M3 Arterial Corridor (City Bowl → Rondebosch → Constantia)',
    description: 'Scenic southern arterial with strict HPOZ, scenic-drive, and residential LED sensitivities.',
    candidates: [
      {
        id: 'm3-gardens-mu2',
        erfNumber: '5214',
        label: 'City Bowl Commercial Edge',
        suburb: 'Gardens',
        zoningCode: 'MU2',
        parcelAreaM2: 1450,
        coordinates: [18.4192, -33.9325],
        signAzimuthDegrees: 135,
      },
      {
        id: 'm3-woodstock-mu3',
        erfNumber: '10845',
        label: 'Woodstock / Salt River Spine',
        suburb: 'Woodstock',
        zoningCode: 'MU3',
        parcelAreaM2: 1900,
        coordinates: [18.4562, -33.9278],
        signAzimuthDegrees: 95,
      },
      {
        id: 'm3-claremont-gb5',
        erfNumber: '58412',
        label: 'Claremont Commercial Core',
        suburb: 'Claremont',
        zoningCode: 'GB5',
        parcelAreaM2: 2600,
        coordinates: [18.4648, -33.9806],
        signAzimuthDegrees: 45,
      },
    ],
  },
  {
    id: 'm5-industrial',
    label: 'M5 / Black River Parkway (Ndabeni → Maitland → Epping)',
    description: 'Industrial & mixed-use commuter corridor with Minimum and Partial Control zones.',
    candidates: [
      {
        id: 'm5-maitland-gi2',
        erfNumber: '24110',
        label: 'Maitland Industrial Interchange',
        suburb: 'Maitland',
        zoningCode: 'GI2',
        parcelAreaM2: 3200,
        coordinates: [18.4915, -33.9212],
        signAzimuthDegrees: 280,
      },
      {
        id: 'm5-ndabeni-gi1',
        erfNumber: '26890',
        label: 'Ndabeni Logistics Frontage',
        suburb: 'Ndabeni',
        zoningCode: 'GI1',
        parcelAreaM2: 2800,
        coordinates: [18.4872, -33.9295],
        signAzimuthDegrees: 310,
      },
      {
        id: 'm5-observatory-mu2',
        erfNumber: '27411',
        label: 'Observatory Mixed-Use Corner',
        suburb: 'Observatory',
        zoningCode: 'MU2',
        parcelAreaM2: 1100,
        coordinates: [18.4728, -33.9368],
        signAzimuthDegrees: 15,
      },
    ],
  },
];

export interface OutdoorAdvertisingCorridorPanelProps {
  selectedGeography: string;
  signFormat: SignageFormatType;
  rateCard: OperatorRateCardInput | null;
  onInspectResult: (result: SignageScreeningResult) => void;
}

function controlBadgeTone(control: SignageControlArea): string {
  switch (control) {
    case 'MINIMUM_CONTROL':
      return 'bg-state-success-bg text-state-success border-state-success-border';
    case 'PARTIAL_CONTROL':
      return 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/30';
    case 'MAXIMUM_CONTROL':
      return 'bg-state-error-bg text-state-error border-state-error-border';
    case 'UNKNOWN_COVERAGE':
    default:
      return 'bg-state-warning-bg text-state-warning border-state-warning-border';
  }
}

export const OutdoorAdvertisingCorridorPanel: React.FC<OutdoorAdvertisingCorridorPanelProps> = ({
  selectedGeography,
  signFormat,
  rateCard,
  onInspectResult,
}) => {
  const [corridorId, setCorridorId] = useState<string>(CORRIDOR_PRESETS[0].id);
  const [controlFilter, setControlFilter] = useState<'ALL' | SignageControlArea>('ALL');
  const [requireArterial, setRequireArterial] = useState<boolean>(false);
  const [excludeSanral, setExcludeSanral] = useState<boolean>(false);
  const [minIntersectionClearance, setMinIntersectionClearance] = useState<number>(50);
  const [isScreening, setIsScreening] = useState<boolean>(false);
  const [rawResults, setRawResults] = useState<SignageScreeningResult[]>([]);
  const [screenError, setScreenError] = useState<string | null>(null);

  const activePreset = useMemo(
    () => CORRIDOR_PRESETS.find((c) => c.id === corridorId) ?? CORRIDOR_PRESETS[0],
    [corridorId],
  );

  const rankedSites: RankedCorridorSite[] = useMemo(() => {
    if (rawResults.length === 0) return [];
    return SignageControlAreaService.rankCorridorCandidates(rawResults, {
      allowedControlAreas: controlFilter === 'ALL' ? undefined : [controlFilter],
      requireArterialOrFreeway: requireArterial,
      excludeSanral,
      minIntersectionClearanceMeters: minIntersectionClearance,
    });
  }, [rawResults, controlFilter, requireArterial, excludeSanral, minIntersectionClearance]);

  const handleRunCorridorBatch = async () => {
    setIsScreening(true);
    setScreenError(null);

    try {
      const proxyWrapper = (url: string) =>
        resolveApiUrl(`/api/proxy?url=${encodeURIComponent(url)}`);

      const screened = await Promise.all(
        activePreset.candidates.map((cand) =>
          SignageControlAreaService.screenParcel(
            {
              erfNumber: cand.erfNumber,
              parcelId: cand.id,
              suburb: cand.suburb || selectedGeography,
              address: cand.label,
              coordinates: cand.coordinates,
              zoningCode: cand.zoningCode,
              parcelAreaM2: cand.parcelAreaM2,
              signFormat,
              signAzimuthDegrees: cand.signAzimuthDegrees,
              isIlluminatedLed: true,
              rateCard,
            },
            {
              spatialDeps: { urlTransformer: proxyWrapper },
            },
          ),
        ),
      );
      setRawResults(screened);
    } catch (err) {
      setScreenError(
        err instanceof Error ? err.message : 'Unable to complete corridor batch screening.',
      );
    } finally {
      setIsScreening(false);
    }
  };

  return (
    <section
      aria-label="Corridor billboard and DOOH batch screening"
      className="space-y-4 rounded-xl border border-border-default bg-elevated p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-fg-primary flex items-center gap-2">
            <Route className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden />
            Corridor Batch-Screening &amp; Shortlisting
          </h3>
          <p className="text-xs text-fg-secondary mt-0.5">
            Screen candidate parcels along major Cape Town corridors using bounded municipal road, scenic, and heritage checks.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            void handleRunCorridorBatch();
          }}
          disabled={isScreening}
          className="min-h-[44px] text-xs font-semibold flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {isScreening ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
          ) : (
            <Play className="w-3.5 h-3.5" aria-hidden />
          )}
          <span>{isScreening ? 'Screening Corridor…' : 'Run Corridor Screening'}</span>
        </Button>
      </div>

      {/* Corridor Selector & Filter Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-border-default">
        <div className="space-y-1">
          <label htmlFor="corridor-preset-select" className="block text-xs font-semibold text-fg-primary">
            Arterial Corridor
          </label>
          <select
            id="corridor-preset-select"
            value={corridorId}
            onChange={(e) => {
              setCorridorId(e.target.value);
              setRawResults([]);
            }}
            className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {CORRIDOR_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="corridor-control-filter" className="block text-xs font-semibold text-fg-primary">
            Area of Control Filter
          </label>
          <select
            id="corridor-control-filter"
            value={controlFilter}
            onChange={(e) => setControlFilter(e.target.value as 'ALL' | SignageControlArea)}
            className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <option value="ALL">All Control Areas</option>
            <option value="MINIMUM_CONTROL">Minimum Control Only</option>
            <option value="PARTIAL_CONTROL">Partial Control Only</option>
            <option value="MAXIMUM_CONTROL">Maximum Control Only</option>
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="corridor-min-clearance" className="block text-xs font-semibold text-fg-primary">
            Min. Intersection Clearance (m)
          </label>
          <input
            id="corridor-min-clearance"
            type="number"
            min={0}
            max={500}
            step={10}
            value={minIntersectionClearance}
            onChange={(e) => setMinIntersectionClearance(Math.max(0, Number(e.target.value) || 0))}
            className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border-control bg-elevated text-xs font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          />
        </div>

        <div className="flex flex-col justify-end gap-2">
          <label className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-lg border border-border-default bg-muted/40 text-xs text-fg-primary cursor-pointer">
            <input
              type="checkbox"
              checked={requireArterial}
              onChange={(e) => setRequireArterial(e.target.checked)}
              className="w-4 h-4 accent-primary-600"
            />
            <span>Arterial / Freeway Only</span>
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-secondary">
        <span className="flex items-center gap-1.5">
          <Filter className="w-3.5 h-3.5" aria-hidden />
          {activePreset.description}
        </span>
        <label className="inline-flex items-center gap-2 min-h-[44px] px-3 rounded-lg border border-border-default bg-muted/30 text-xs text-fg-primary cursor-pointer">
          <input
            type="checkbox"
            checked={excludeSanral}
            onChange={(e) => setExcludeSanral(e.target.checked)}
            className="w-4 h-4 accent-primary-600"
          />
          <span>Exclude SANRAL National Roads</span>
        </label>
      </div>

      {screenError && (
        <div
          role="alert"
          className="rounded-lg border border-state-error-border bg-state-error-bg p-3 text-xs text-state-error"
        >
          Corridor screening error: {screenError}
        </div>
      )}

      {rankedSites.length === 0 && !isScreening && (
        <div
          role="status"
          className="rounded-lg border border-dashed border-border-default bg-muted/20 p-5 text-center text-xs text-fg-secondary"
        >
          Select a corridor and choose <strong>Run Corridor Screening</strong> to evaluate and rank qualifying outdoor advertising sites.
        </div>
      )}

      {rankedSites.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border-default">
          <table className="w-full text-left border-collapse text-xs">
            <caption className="sr-only">Ranked Cape Town corridor outdoor advertising screening results</caption>
            <thead>
              <tr className="bg-muted/60 border-b border-border-default text-fg-secondary">
                <th scope="col" className="px-3 py-2.5 font-semibold">Rank</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Site / Erf</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Control Area</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Road &amp; SANRAL</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Max Sign Area</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Monthly Yield</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {rankedSites.map((item) => {
                const r = item.result;
                return (
                  <tr key={r.parcelId ?? r.erfNumber ?? item.rank} className="hover:bg-muted/30">
                    <td className="px-3 py-3 font-mono font-bold text-fg-primary">#{item.rank}</td>
                    <td className="px-3 py-3">
                      <div className="font-semibold text-fg-primary">
                        Erf {r.erfNumber ?? 'N/A'} — {r.suburb ?? 'Cape Town'}
                      </div>
                      <div className="text-fg-secondary">
                        {r.address ?? 'Candidate parcel'} · Zone {r.zoningCode ?? 'Unknown'}
                      </div>
                      {!item.qualifies && item.disqualificationReasons.length > 0 && (
                        <div className="text-state-error mt-1 flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden />
                          <span>{item.disqualificationReasons[0]}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={cn(
                          'inline-flex items-center px-2 py-0.5 rounded border font-mono font-semibold',
                          controlBadgeTone(r.controlArea),
                        )}
                      >
                        {r.controlArea.replace(/_/g, ' ')}
                      </span>
                      {r.hasHardProhibition && (
                        <div className="text-state-error mt-1 flex items-center gap-1">
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden />
                          <span>Prohibition triggered</span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-fg-primary">
                      {r.roadFrontage.status === 'UNKNOWN_COVERAGE' ? (
                        <span className="text-state-warning font-mono">UNKNOWN_COVERAGE</span>
                      ) : (
                        <div className="space-y-0.5">
                          <div>{r.roadFrontage.routeNumber || r.roadFrontage.primaryRoadName || 'Local road'}</div>
                          {r.roadFrontage.sanralJurisdiction ? (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-state-warning-bg text-state-warning border border-state-warning-border font-semibold">
                              SANRAL Approval Required
                            </span>
                          ) : (
                            <span className="text-fg-secondary flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3 text-state-success" aria-hidden />
                              Municipal road
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-fg-primary">
                      {r.sizingAndYield.recommendedFormatAreaM2 !== null
                        ? `${r.sizingAndYield.recommendedFormatAreaM2} m²`
                        : 'DATA_NOT_RELEASED'}
                    </td>
                    <td className="px-3 py-3 font-mono text-fg-primary">
                      {r.sizingAndYield.estimatedMonthlyLeaseYieldZar !== null
                        ? formatZar(r.sizingAndYield.estimatedMonthlyLeaseYieldZar, { spaceAfterSymbol: true })
                        : 'Rate card needed'}
                    </td>
                    <td className="px-3 py-3">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onInspectResult(r)}
                        className="min-h-[44px] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <span>Inspect</span>
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
