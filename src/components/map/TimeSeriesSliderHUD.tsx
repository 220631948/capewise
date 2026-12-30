/**
 * ============================================================
 * FILE: src/components/map/TimeSeriesSliderHUD.tsx
 * PURPOSE:
 *   Time-series filter HUD for the map. Lets an analyst scrub a year
 *   between 2000-2026 to filter property transactions and historical
 *   urban-growth layers, with playback animation, CoCT epoch presets, a
 *   target-mode selector and a filter-strategy picker. Also surfaces a
 *   yearly model benchmark (avg price, deed volume, GV tariff) footer.
 *
 * RESPONSIBILITIES:
 *   - Emit the selectedYear via onYearChange (null = full history)
 *   - Animate the year with play/pause at 0.5x/1x/2x/4x speeds
 *   - Step forward/backward, reset to full history
 *   - Render epoch tick presets (2010/2015/2018/2022/2026) with tooltips
 *   - Toggle target mode (all | transactions | urban_layers) and filter
 *     strategy (exact | cumulative | range)
 *   - Show the nearest lower-year benchmark (avg ZAR, volume, GV tariff
 *     as a model benchmark, insight note)
 *
 * ARCHITECTURE ROLE:
 *   Overlay HUD mounted over the map (bottom center). The parent map owns
 *   the year state and applies it to layer/transaction filters; this
 *   component is the controller + display. Exports its prop/type contract
 *   for the parent.
 *
 * KEY ELEMENTS:
 *   - TimeSeriesSliderHUD (exported React.FC)
 *   - TimeSeriesTargetMode, TimeSeriesFilterStrategy, TimeSeriesSliderHUDProps
 *   - HISTORICAL_EPOCHS, YEARLY_BENCHMARKS (static CoCT data), MIN/MAX_YEAR
 *
 * DEPENDENCIES:
 *   - motion/react (motion, AnimatePresence); lucide-react icons
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     selectedYear + isOpen / mode / filterStrategy props and callbacks.
 *   Output:
 *     onYearChange(year | null), onModeChange(mode), onFilterStrategyChange
 *     (strategy); no storage or network access.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 8): minimized control shell is rounded-xl rather than
 *     rounded-full, and the CoCT Deeds & GIS badge is quiet mono text with normal
 *     tracking (L13). The minimized chip's ping ring is gone - the time filter is
 *     idle, not live (M12). Settings/strategy/playback/epoch buttons transition
 *     named properties (L17).
 *   - activeYear defaults to MAX_YEAR (2026) when selectedYear is null,
 *     but reset() explicitly sends null back to the parent.
 *   - Playback uses a ref (activeYearRef) to avoid stale-closure ticks.
 *   - Benchmark lookup picks the nearest year <= activeYear.
 *   - Layout: Minimized state auto-sizes to compact chip avoiding bottom-dock collisions.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized HUD container and active button tokens to neutral-900/950 / text-neutral-950 to prevent dark-mode white inversion.
 *   - 2026-11-07 (Workstream 3): Applied Refined Spatial Studio aesthetic (adaptive glassmorphic shell bg-surface-50/90 dark:bg-surface-900/90, text-[10px] uppercase micro-labels, tabular-nums font-mono text-xs font-semibold spatial metrics, min-44px touch targets with focus-ring, full token safety eliminating raw text-white).
 *
 * AI AGENT NOTES:
 *   - null vs a year is meaningful (null = "show all history") - preserve it.
 *   - YEARLY_BENCHMARKS is a synthetic model series, not statutory data.
 *     Keep the GV tariff labelled "model benchmark" and expressed as a
 *     percentage (0.63%), never as the 0.0063 factor or a municipal rate.
 *   - Playback interval = 1200ms / playbackSpeed; stop timers on cleanup.
 * ============================================================
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Play,
  Pause,
  RotateCcw,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  X,
  FastForward,
  Rewind,
  Sliders
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  useOverlayRegistry,
  useHudExclusiveExpandSubscription,
} from '@/store/overlayRegistryStore';
import type { SuburbListItem } from '@/types/suburb';

export const GV2025_RESIDENTIAL_RATE_PCT = '0.6996%';
export const GV2025_EFFECTIVE_DATE = '1 July 2026';
export const COCT_SUBURB_ROLL_PROVENANCE =
  'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)';

export interface LiveSuburbRollSummary {
  suburbCount: number;
  totalResidentialProperties: number;
  medianGv2025Zar: number | null;
  estimatedMedianGv2022Zar: number | null;
  avgValueChangePct: number | null;
  source: string;
}

export function summarizeLiveSuburbRoll(
  suburbs: SuburbListItem[],
  source: string = COCT_SUBURB_ROLL_PROVENANCE
): LiveSuburbRollSummary | null {
  if (!Array.isArray(suburbs) || suburbs.length === 0) {
    return null;
  }

  const gv2025Values = suburbs
    .map((s) => s.medianValueZar)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);

  const gv2022DerivedValues = suburbs
    .map((s) => {
      if (
        typeof s.medianValueZar === 'number' &&
        Number.isFinite(s.medianValueZar) &&
        s.medianValueZar > 0 &&
        typeof s.valueChangePct === 'number' &&
        Number.isFinite(s.valueChangePct) &&
        s.valueChangePct > -100
      ) {
        return Math.round(s.medianValueZar / (1 + s.valueChangePct / 100));
      }
      return null;
    })
    .filter((v): v is number => v !== null && v > 0)
    .sort((a, b) => a - b);

  const changePcts = suburbs
    .map((s) => s.valueChangePct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const medianOf = (sorted: number[]): number | null => {
    if (sorted.length === 0) return null;
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
      : sorted[mid];
  };

  const totalResidentialProperties = suburbs.reduce(
    (sum, s) => sum + (typeof s.propertyCount === 'number' && Number.isFinite(s.propertyCount) ? s.propertyCount : 0),
    0
  );

  const avgValueChangePct =
    changePcts.length > 0
      ? Math.round((changePcts.reduce((acc, v) => acc + v, 0) / changePcts.length) * 10) / 10
      : null;

  return {
    suburbCount: suburbs.length,
    totalResidentialProperties,
    medianGv2025Zar: medianOf(gv2025Values),
    estimatedMedianGv2022Zar: medianOf(gv2022DerivedValues),
    avgValueChangePct,
    source: source || COCT_SUBURB_ROLL_PROVENANCE,
  };
}

export type TimeSeriesTargetMode = 'all' | 'transactions' | 'urban_layers';
export type TimeSeriesFilterStrategy = 'exact' | 'cumulative' | 'range';

export interface TimeSeriesSliderHUDProps {
  selectedYear: number | null;
  onYearChange: (year: number | null) => void;
  isOpen?: boolean;
  onClose?: () => void;
  mode?: TimeSeriesTargetMode;
  onModeChange?: (mode: TimeSeriesTargetMode) => void;
  filterStrategy?: TimeSeriesFilterStrategy;
  onFilterStrategyChange?: (strategy: TimeSeriesFilterStrategy) => void;
}

// CoCT Historical Epoch Landmarks for property valuation & spatial development
const HISTORICAL_EPOCHS = [
  { year: 2010, label: '2010 World Cup Infra', description: 'Major transit & stadium development surge' },
  { year: 2015, label: '2015 MyCiTi Corridor', description: 'BRT expansion & urban infill densification' },
  { year: 2018, label: '2018 CoCT GV Cycle', description: 'Statutory municipal valuation & water conservation' },
  { year: 2022, label: '2022 GV2022 Roll', description: 'GV2022 municipal valuation roll cycle' },
  { year: 2026, label: '2026 GV2025 Roll', description: `GV2025 roll (${GV2025_RESIDENTIAL_RATE_PCT} residential rate effective ${GV2025_EFFECTIVE_DATE})` }
];

// Synthetic yearly Cape Town benchmark series (indicative model values, not statutory Deeds data).
// 2025/2026 gvTariff reflects CoCT's GV2025 residential rate of 0.6996% effective 1 July 2026.
export const YEARLY_BENCHMARKS: Record<number, { avgPriceZar: number; volume: number; gvTariff: string; notes: string }> = {
  2000: { avgPriceZar: 450000, volume: 180, gvTariff: '0.35%', notes: 'Early Southern Suburbs development expansion' },
  2005: { avgPriceZar: 1100000, volume: 340, gvTariff: '0.42%', notes: 'Coastal property boom across Atlantic Seaboard' },
  2010: { avgPriceZar: 2200000, volume: 510, gvTariff: '0.51%', notes: 'FIFA 2010 Stadium & Green Point revitalization' },
  2012: { avgPriceZar: 2600000, volume: 480, gvTariff: '0.53%', notes: 'Commercial hub expansion in Century City' },
  2015: { avgPriceZar: 3400000, volume: 620, gvTariff: '0.58%', notes: 'Woodstock & Salt River urban regeneration' },
  2018: { avgPriceZar: 4500000, volume: 590, gvTariff: '0.62%', notes: 'CoCT statutory revaluation roll implementation' },
  2020: { avgPriceZar: 4900000, volume: 410, gvTariff: '0.63%', notes: 'COVID-19 market shift to suburban work-from-home' },
  2022: { avgPriceZar: 5800000, volume: 730, gvTariff: '0.63%', notes: 'GV2022 municipal valuation roll baseline' },
  2024: { avgPriceZar: 6400000, volume: 820, gvTariff: '0.64%', notes: 'Mixed-use inclusionary housing developments' },
  2025: { avgPriceZar: 6900000, volume: 890, gvTariff: GV2025_RESIDENTIAL_RATE_PCT, notes: `CoCT GV2025 general valuation roll (${GV2025_RESIDENTIAL_RATE_PCT} residential rate effective ${GV2025_EFFECTIVE_DATE})` },
  2026: { avgPriceZar: 7350000, volume: 940, gvTariff: GV2025_RESIDENTIAL_RATE_PCT, notes: `CoCT GV2025 roll effective ${GV2025_EFFECTIVE_DATE} (${GV2025_RESIDENTIAL_RATE_PCT} residential rate)` }
};

const MIN_YEAR = 2000;
const MAX_YEAR = 2026;

export const TimeSeriesSliderHUD: React.FC<TimeSeriesSliderHUDProps> = ({
  selectedYear,
  onYearChange,
  isOpen = true,
  onClose,
  mode = 'all',
  onModeChange,
  filterStrategy = 'exact',
  onFilterStrategyChange
}) => {
  const activeYear = selectedYear ?? MAX_YEAR;
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [isMinimized, setIsMinimized] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [liveSuburbRoll, setLiveSuburbRoll] = useState<LiveSuburbRollSummary | null>(null);
  const playbackTimerRef = useRef<NodeJS.Timeout | null>(null);

  const activeYearRef = useRef(activeYear);
  activeYearRef.current = activeYear;

  // Hydrate live GV2022/GV2025 suburb roll aggregates from /api/suburbs (fail-soft)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const controller = new AbortController();

    async function loadLiveSuburbRoll() {
      try {
        const res = await fetch('/api/suburbs?pageSize=100&sort=propertyCount&dir=desc', {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const payload = (await res.json()) as {
          suburbs?: SuburbListItem[];
          source?: string;
        };
        if (cancelled) return;
        const summary = summarizeLiveSuburbRoll(payload.suburbs ?? [], payload.source);
        if (summary) {
          setLiveSuburbRoll(summary);
        }
      } catch {
        // Fail-soft: keep indicative model series clearly labeled
      }
    }

    loadLiveSuburbRoll();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isOpen]);

  // Auto-play interval ticker
  useEffect(() => {
    if (isPlaying) {
      const intervalMs = Math.round(1200 / playbackSpeed);
      playbackTimerRef.current = setInterval(() => {
        const current = activeYearRef.current;
        if (current >= MAX_YEAR) {
          onYearChange(MIN_YEAR);
        } else {
          onYearChange(current + 1);
        }
      }, intervalMs);
    } else if (playbackTimerRef.current) {
      clearInterval(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }

    return () => {
      if (playbackTimerRef.current) {
        clearInterval(playbackTimerRef.current);
      }
    };
  }, [isPlaying, playbackSpeed, onYearChange]);

  const handleStepForward = useCallback(() => {
    onYearChange(Math.min(MAX_YEAR, activeYear + 1));
  }, [activeYear, onYearChange]);

  const handleStepBackward = useCallback(() => {
    onYearChange(Math.max(MIN_YEAR, activeYear - 1));
  }, [activeYear, onYearChange]);

  const handleReset = useCallback(() => {
    setIsPlaying(false);
    onYearChange(null);
  }, [onYearChange]);

  // Exclusive HUD coordination
  useHudExclusiveExpandSubscription((source) => {
    if (source !== 'time-series') {
      setIsMinimized(true);
    }
  });

  // Escape key handling
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isMinimized) {
        setIsMinimized(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMinimized]);

  // Lookup benchmark details for current year or nearest lower year
  const benchmarkYear = Object.keys(YEARLY_BENCHMARKS)
    .map(Number)
    .reverse()
    .find((y) => y <= activeYear) || MIN_YEAR;
  const benchmark = YEARLY_BENCHMARKS[benchmarkYear] || YEARLY_BENCHMARKS[MIN_YEAR];

  if (!isOpen) return null;

  return (
    <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-[var(--z-tool-strip,30)] pointer-events-auto flex flex-col items-center select-none">
      <AnimatePresence mode="wait">
        {isMinimized ? (
          // Minimized Compact Chip
          <motion.div
            key="minimized"
            initial={{ opacity: 0, scale: 0.9, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 10 }}
            className="flex items-center justify-between gap-3 bg-elevated/90 border border-border-default/70 rounded-xl px-4 py-1.5 shadow-2xl backdrop-blur-md text-fg-primary whitespace-nowrap min-h-[44px]"
          >
            <div className="flex items-center gap-2.5">
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-primary-500"></span>
              <Calendar className="w-4 h-4 text-primary-500 dark:text-primary-400" />
              <div className="flex items-center gap-1.5 tabular-nums font-mono text-xs font-semibold">
                <span className="text-fg-secondary">Time Filter:</span>
                <span className="font-bold text-primary-600 dark:text-primary-400 text-sm">{activeYear}</span>
                {selectedYear === null && <span className="text-[10px] text-state-success bg-state-success/10 px-1.5 py-0.5 rounded font-sans font-medium">Full History</span>}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsPlaying(!isPlaying)}
                className={cn(
                  "min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer",
                  isPlaying ? "bg-primary-500/20 text-primary-600 dark:text-primary-400 border border-primary-500/30" : "bg-muted text-fg-secondary hover:text-fg-primary"
                )}
                title={isPlaying ? "Pause Timeline" : "Play Timeline"}
                aria-label={isPlaying ? "Pause Timeline" : "Play Timeline"}
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
              </button>
              <button
                onClick={() => {
                  setIsMinimized(false);
                  useOverlayRegistry.getState().requestHudExclusiveExpand('time-series');
                }}
                className="min-h-[44px] px-3 flex items-center gap-1.5 text-xs font-semibold text-fg-secondary hover:text-fg-primary bg-muted/80 hover:bg-muted/80 rounded-full transition-colors border border-border-default/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                aria-label="Expand HUD — Time-Series"
              >
                <span>Expand HUD</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        ) : (
          // Full Interactive Time-Series HUD Card
          <motion.div
            key="expanded"
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={{ duration: 0.25, ease: 'easeOut' }}
            className="w-[92vw] sm:w-[540px] max-w-lg bg-elevated/90 border border-border-default/70 rounded-2xl p-4 sm:p-5 shadow-2xl backdrop-blur-md text-fg-primary flex flex-col gap-3.5"
          >
            {/* Header / Mode & Controls */}
            <div className="flex items-center justify-between border-b border-border-default/70 pb-3 gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-primary-500/10 border border-primary-500/20 text-primary-600 dark:text-primary-400">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-bold text-fg-primary tracking-wide">Spatial Time-Series Filter</h4>
                    <span className="text-[11px] font-mono tracking-normal bg-state-warning/15 text-state-warning border border-state-warning/30 px-2 py-0.5 rounded-md">
                      Indicative Model Series
                    </span>
                    {liveSuburbRoll && (
                      <span
                        className="text-[11px] font-mono tracking-normal bg-primary-500/10 dark:bg-primary-950 text-primary-700 dark:text-primary-300 border border-primary-500/20 dark:border-primary-800/50 px-2 py-0.5 rounded-md"
                        title={liveSuburbRoll.source}
                      >
                        GV2022/GV2025 Suburb Roll
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-semibold text-fg-secondary">Compare valuation roll cycles & historical urban growth layers by year</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setShowSettings(!showSettings)}
                  className={cn(
                    "min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border transition-colors text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    showSettings ? "bg-primary-500/20 border-primary-500/40 text-primary-600 dark:text-primary-300" : "bg-muted border-border-default text-fg-secondary hover:text-fg-primary"
                  )}
                  title="Configure Filter Strategy & Target Mode"
                  aria-label="Configure Filter Strategy and Target Mode"
                >
                  <Sliders className="w-4 h-4" />
                </button>

                <button
                  onClick={() => setIsMinimized(true)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-muted hover:bg-muted border border-border-default text-fg-secondary hover:text-fg-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                  title="Minimize Overlay"
                  aria-label="Minimize Overlay"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>

                {onClose && (
                  <button
                    onClick={onClose}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-muted hover:bg-muted border border-border-default text-fg-secondary hover:text-state-error transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                    title="Close Overlay"
                    aria-label="Close Overlay"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Quick Settings Panel (Target Mode & Filter Strategy) */}
            <AnimatePresence>
              {showSettings && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden bg-muted/90 border border-border-default/80 rounded-xl p-3 flex flex-col sm:flex-row gap-3 justify-between text-xs"
                >
                  {/* Mode Selector */}
                  <div className="flex flex-col gap-1.5 flex-1">
                    <span className="text-[11px] font-semibold text-fg-secondary">Target layer:</span>
                    <div className="grid grid-cols-3 gap-1 bg-elevated p-1 rounded-xl border border-border-default">
                      {(['all', 'transactions', 'urban_layers'] as TimeSeriesTargetMode[]).map((m) => (
                        <button
                          key={m}
                          onClick={() => onModeChange?.(m)}
                          className={cn(
                            "min-h-[44px] px-2 rounded-lg font-semibold text-xs capitalize transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                            mode === m ? "bg-primary-600 text-fg-on-primary font-bold shadow-sm" : "text-fg-secondary hover:text-fg-primary"
                          )}
                        >
                          {m === 'all' ? 'All Data' : m === 'transactions' ? 'Transactions' : 'Satellite GIS'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Filter Strategy */}
                  <div className="flex flex-col gap-1.5 flex-1">
                    <span className="text-[11px] font-semibold text-fg-secondary">Filter window:</span>
                    <div className="grid grid-cols-3 gap-1 bg-elevated p-1 rounded-xl border border-border-default">
                      {(['exact', 'cumulative', 'range'] as TimeSeriesFilterStrategy[]).map((s) => (
                        <button
                          key={s}
                          onClick={() => onFilterStrategyChange?.(s)}
                          className={cn(
                            "min-h-[44px] px-2 rounded-lg font-semibold text-xs capitalize transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                            filterStrategy === s ? "bg-primary-600 text-fg-on-primary font-bold shadow-sm" : "text-fg-secondary hover:text-fg-primary"
                          )}
                        >
                          {s === 'exact' ? 'Exact Year' : s === 'cumulative' ? 'Up to Year' : '5-Yr Window'}
                        </button>
                      ))}
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Slider Track & Active Year Display */}
            <div className="flex flex-col gap-2 bg-muted/70 border border-border-default/80 p-3 sm:p-3.5 rounded-xl">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-fg-secondary font-mono">Selected Era:</span>
                  <span className="tabular-nums font-mono text-2xl font-black text-primary-600 dark:text-primary-400 tracking-tight">{activeYear}</span>
                  {selectedYear === null ? (
                    <span className="text-[10px] tabular-nums font-mono text-state-success bg-state-success/10 border border-state-success/20 px-2 py-0.5 rounded-md">
                      Showing All History
                    </span>
                  ) : (
                    <span className="text-[10px] tabular-nums font-mono text-fg-secondary bg-muted px-2 py-0.5 rounded-md capitalize">
                      {filterStrategy} Mode
                    </span>
                  )}
                </div>

                {/* Benchmark Mini Badge */}
                <div className="hidden sm:flex items-center gap-3 text-right">
                  {liveSuburbRoll && activeYear >= 2022 ? (
                    <>
                      <div>
                        <div className="text-[11px] font-semibold text-fg-secondary font-mono">
                          {activeYear >= 2025 ? 'GV2025 Suburb Median' : 'GV2022 Suburb Est.'}
                        </div>
                        <div className="tabular-nums font-mono text-xs font-semibold text-state-success">
                          {activeYear >= 2025 && liveSuburbRoll.medianGv2025Zar != null
                            ? `R ${(liveSuburbRoll.medianGv2025Zar / 1000000).toFixed(2)}M`
                            : liveSuburbRoll.estimatedMedianGv2022Zar != null
                              ? `R ${(liveSuburbRoll.estimatedMedianGv2022Zar / 1000000).toFixed(2)}M`
                              : `R ${(benchmark.avgPriceZar / 1000000).toFixed(2)}M`}
                        </div>
                      </div>
                      <div className="h-6 w-px bg-muted" />
                      <div>
                        <div className="text-[11px] font-semibold text-fg-secondary font-mono">
                          GV2022→2025 Roll
                        </div>
                        <div className="tabular-nums font-mono text-xs font-semibold text-fg-secondary">
                          {liveSuburbRoll.avgValueChangePct != null
                            ? `${liveSuburbRoll.avgValueChangePct >= 0 ? '+' : ''}${liveSuburbRoll.avgValueChangePct}% (${liveSuburbRoll.suburbCount} suburbs)`
                            : `${liveSuburbRoll.suburbCount} suburbs`}
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <div className="text-[11px] font-semibold text-fg-secondary font-mono">Indicative Model Avg</div>
                        <div className="tabular-nums font-mono text-xs font-semibold text-state-success">
                          R {(benchmark.avgPriceZar / 1000000).toFixed(2)}M
                        </div>
                      </div>
                      <div className="h-6 w-px bg-muted" />
                      <div>
                        <div className="text-[11px] font-semibold text-fg-secondary font-mono">Model Volume Index</div>
                        <div className="tabular-nums font-mono text-xs font-semibold text-fg-secondary">
                          {benchmark.volume} / yr
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Slider Input with Min-44px container */}
              <div className="relative pt-2 pb-1 min-h-[44px] flex flex-col justify-center">
                <input
                  type="range"
                  min={MIN_YEAR}
                  max={MAX_YEAR}
                  step={1}
                  value={activeYear}
                  onChange={(e) => onYearChange(parseInt(e.target.value, 10))}
                  aria-label={`Timeline year ${activeYear}`}
                  className="w-full h-2 bg-muted rounded-lg appearance-none cursor-pointer accent-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />

                {/* Ticks for Key Eras */}
                <div className="flex justify-between items-center tabular-nums font-mono text-xs font-semibold text-fg-secondary mt-2 px-1">
                  {HISTORICAL_EPOCHS.map((epoch) => (
                    <button
                      key={epoch.year}
                      onClick={() => onYearChange(epoch.year)}
                      className={cn(
                        "hover:text-primary-600 dark:hover:text-primary-300 transition-colors cursor-pointer py-1 px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded",
                        activeYear === epoch.year ? "text-primary-600 dark:text-primary-400 font-bold underline underline-offset-2" : ""
                      )}
                      title={epoch.description}
                    >
                      {epoch.year}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Playback Controls & Preset Badges */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              {/* Playback Button Group */}
              <div className="flex items-center gap-1.5 bg-muted border border-border-default/80 p-1 rounded-xl justify-center sm:justify-start">
                <button
                  onClick={handleStepBackward}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-fg-secondary hover:text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Previous Year (-1)"
                  aria-label="Previous Year (-1)"
                >
                  <Rewind className="w-4 h-4" />
                </button>

                <button
                  onClick={() => setIsPlaying(!isPlaying)}
                  className={cn(
                    "min-h-[44px] px-3.5 flex items-center justify-center gap-1.5 rounded-xl font-bold text-xs transition-colors shadow-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    isPlaying
                      ? "bg-state-warning-solid text-state-warning-on-solid border border-state-warning-border font-bold"
                      : "bg-primary-600 text-fg-on-primary hover:bg-primary-500"
                  )}
                  aria-label={isPlaying ? "Pause timeline animation" : "Animate timeline playback"}
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-4 h-4 fill-current" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      <span>Animate</span>
                    </>
                  )}
                </button>

                <button
                  onClick={handleStepForward}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-fg-secondary hover:text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Next Year (+1)"
                  aria-label="Next Year (+1)"
                >
                  <FastForward className="w-4 h-4" />
                </button>

                {/* Speed Toggles */}
                <div className="h-5 w-px bg-muted mx-1" />
                <div className="flex items-center gap-0.5">
                  {[0.5, 1, 2, 4].map((speed) => (
                    <button
                      key={speed}
                      onClick={() => setPlaybackSpeed(speed)}
                      className={cn(
                        "min-h-[44px] min-w-[32px] px-1.5 flex items-center justify-center rounded-lg text-xs tabular-nums font-mono font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                        playbackSpeed === speed
                          ? "bg-muted text-primary-600 dark:text-primary-400 font-bold shadow-2xs"
                          : "text-fg-secondary hover:text-fg-primary"
                      )}
                      aria-label={`Set playback speed to ${speed}x`}
                    >
                      {speed}x
                    </button>
                  ))}
                </div>

                {/* Reset Button */}
                <div className="h-5 w-px bg-muted mx-1" />
                <button
                  onClick={handleReset}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-fg-secondary hover:text-state-success hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  title="Reset to All Historical Data"
                  aria-label="Reset to All Historical Data"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>

              {/* Epoch Presets */}
              <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0 no-scrollbar">
                {HISTORICAL_EPOCHS.map((epoch) => (
                  <button
                    key={epoch.year}
                    onClick={() => onYearChange(epoch.year)}
                    className={cn(
                      "min-h-[44px] px-3 flex items-center justify-center rounded-xl text-xs tabular-nums font-mono whitespace-nowrap transition-colors border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                      activeYear === epoch.year
                        ? "bg-primary-500/20 text-primary-700 dark:text-primary-300 border-primary-500/50 font-bold"
                        : "bg-muted text-fg-secondary border-border-default hover:text-fg-primary hover:bg-muted"
                    )}
                    title={epoch.description}
                  >
                    {epoch.year}
                  </button>
                ))}
              </div>
            </div>

            {/* Benchmark Insight Footer */}
            {benchmark.notes && (
              <div className="flex items-center gap-2 text-xs text-fg-secondary bg-muted/70 border border-border-default/80 px-3 py-2.5 rounded-xl">
                <span
                  className="shrink-0 tabular-nums font-mono text-[10px] text-fg-secondary bg-muted/80 border border-border-default/70 px-2 py-0.5 rounded font-semibold"
                  title={
                    activeYear >= 2025
                      ? `CoCT GV2025 residential rate ${GV2025_RESIDENTIAL_RATE_PCT} effective ${GV2025_EFFECTIVE_DATE}`
                      : 'Indicative model benchmark, not a statutory municipal tariff'
                  }
                >
                  {activeYear >= 2025
                    ? `GV2025 rate ${GV2025_RESIDENTIAL_RATE_PCT} · eff. ${GV2025_EFFECTIVE_DATE}`
                    : `Indicative tariff ${benchmark.gvTariff} · model series`}
                </span>
                <span className="truncate">
                  <strong className="text-fg-primary">{activeYear} Context:</strong> {benchmark.notes}
                </span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
