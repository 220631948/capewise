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
  Sparkles,
  X,
  FastForward,
  Rewind,
  Sliders
} from 'lucide-react';
import { cn } from '@/lib/utils';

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
  { year: 2022, label: '2022 Post-Pandemic', description: 'Semigration trend & high-density zoning reforms' },
  { year: 2026, label: '2026 Present Roll', description: 'Latest Deeds registry & valuation roll' }
];

// Yearly Cape Town aggregated analytics benchmark mock/calculated data
const YEARLY_BENCHMARKS: Record<number, { avgPriceZar: number; volume: number; gvTariff: string; notes: string }> = {
  2000: { avgPriceZar: 450000, volume: 180, gvTariff: '0.0035%', notes: 'Early Southern Suburbs development expansion' },
  2005: { avgPriceZar: 1100000, volume: 340, gvTariff: '0.0042%', notes: 'Coastal property boom across Atlantic Seaboard' },
  2010: { avgPriceZar: 2200000, volume: 510, gvTariff: '0.0051%', notes: 'FIFA 2010 Stadium & Green Point revitalization' },
  2012: { avgPriceZar: 2600000, volume: 480, gvTariff: '0.0053%', notes: 'Commercial hub expansion in Century City' },
  2015: { avgPriceZar: 3400000, volume: 620, gvTariff: '0.0058%', notes: 'Woodstock & Salt River urban regeneration' },
  2018: { avgPriceZar: 4500000, volume: 590, gvTariff: '0.0062%', notes: 'CoCT statutory revaluation roll implementation' },
  2020: { avgPriceZar: 4900000, volume: 410, gvTariff: '0.0063%', notes: 'COVID-19 market shift to suburban work-from-home' },
  2022: { avgPriceZar: 5800000, volume: 730, gvTariff: '0.0063%', notes: 'Semigration wave driving Milnerton & Blouberg demand' },
  2024: { avgPriceZar: 6400000, volume: 820, gvTariff: '0.0064%', notes: 'Mixed-use inclusionary housing developments' },
  2025: { avgPriceZar: 6900000, volume: 890, gvTariff: '0.0065%', notes: 'CoCT general valuation roll update' },
  2026: { avgPriceZar: 7350000, volume: 940, gvTariff: '0.0065%', notes: 'Current spatial intelligence valuation baseline' }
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
  const [isMinimized, setIsMinimized] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const playbackTimerRef = useRef<NodeJS.Timeout | null>(null);

  const activeYearRef = useRef(activeYear);
  activeYearRef.current = activeYear;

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

  // Lookup benchmark details for current year or nearest lower year
  const benchmarkYear = Object.keys(YEARLY_BENCHMARKS)
    .map(Number)
    .reverse()
    .find((y) => y <= activeYear) || MIN_YEAR;
  const benchmark = YEARLY_BENCHMARKS[benchmarkYear] || YEARLY_BENCHMARKS[MIN_YEAR];

  if (!isOpen) return null;

  return (
    <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-30 w-[94%] sm:w-[680px] max-w-full pointer-events-auto">
      <AnimatePresence mode="wait">
        {isMinimized ? (
          // Minimized Compact Chip
          <motion.div
            key="minimized"
            initial={{ opacity: 0, scale: 0.9, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 10 }}
            className="flex items-center justify-between gap-3 bg-slate-950/90 border border-slate-800/90 rounded-full px-4 py-2.5 shadow-2xl backdrop-blur-xl text-white"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-2.5 w-2.5 relative">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-cyan-500"></span>
              </span>
              <Calendar className="w-4 h-4 text-cyan-400" />
              <div className="flex items-center gap-1.5 font-mono text-xs">
                <span className="text-slate-400">Time Filter:</span>
                <span className="font-bold text-cyan-400 text-sm">{activeYear}</span>
                {selectedYear === null && <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded font-sans">Full History</span>}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsPlaying(!isPlaying)}
                className={cn(
                  "p-1.5 rounded-full transition-colors",
                  isPlaying ? "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30" : "bg-slate-800 text-slate-300 hover:text-white"
                )}
                title={isPlaying ? "Pause Timeline" : "Play Timeline"}
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              </button>
              <button
                onClick={() => setIsMinimized(false)}
                className="flex items-center gap-1 text-xs text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700/80 px-2.5 py-1 rounded-full transition-colors border border-slate-700/50"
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
            className="bg-slate-950/95 border border-slate-800/90 rounded-2xl p-4 sm:p-5 shadow-2xl backdrop-blur-2xl text-slate-100 flex flex-col gap-3.5"
          >
            {/* Header / Mode & Controls */}
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3 gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-bold text-white tracking-wide">Spatial Time-Series Filter</h4>
                    <span className="text-[10px] font-mono uppercase tracking-wider bg-cyan-950 text-cyan-300 border border-cyan-800/50 px-2 py-0.5 rounded-full">
                      CoCT Deeds & GIS
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">Filter property transactions & historical urban growth layers by year</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setShowSettings(!showSettings)}
                  className={cn(
                    "p-1.5 rounded-lg border transition-colors text-xs flex items-center gap-1",
                    showSettings ? "bg-cyan-500/20 border-cyan-500/40 text-cyan-300" : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200"
                  )}
                  title="Configure Filter Strategy & Target Mode"
                >
                  <Sliders className="w-3.5 h-3.5" />
                </button>

                <button
                  onClick={() => setIsMinimized(true)}
                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white transition-colors"
                  title="Minimize Overlay"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>

                {onClose && (
                  <button
                    onClick={onClose}
                    className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-rose-400 transition-colors"
                    title="Close Overlay"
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
                  className="overflow-hidden bg-slate-900/90 border border-slate-800 rounded-xl p-3 flex flex-col sm:flex-row gap-3 justify-between text-xs"
                >
                  {/* Mode Selector */}
                  <div className="flex flex-col gap-1.5 flex-1">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">Target Layer:</span>
                    <div className="grid grid-cols-3 gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
                      {(['all', 'transactions', 'urban_layers'] as TimeSeriesTargetMode[]).map((m) => (
                        <button
                          key={m}
                          onClick={() => onModeChange?.(m)}
                          className={cn(
                            "py-1 px-2 rounded-md font-medium text-[11px] capitalize transition-all",
                            mode === m ? "bg-cyan-500 text-slate-950 font-bold shadow-sm" : "text-slate-400 hover:text-slate-200"
                          )}
                        >
                          {m === 'all' ? 'All Data' : m === 'transactions' ? 'Transactions' : 'Satellite GIS'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Filter Strategy */}
                  <div className="flex flex-col gap-1.5 flex-1">
                    <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">Filter Window:</span>
                    <div className="grid grid-cols-3 gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
                      {(['exact', 'cumulative', 'range'] as TimeSeriesFilterStrategy[]).map((s) => (
                        <button
                          key={s}
                          onClick={() => onFilterStrategyChange?.(s)}
                          className={cn(
                            "py-1 px-2 rounded-md font-medium text-[11px] capitalize transition-all",
                            filterStrategy === s ? "bg-cyan-500 text-slate-950 font-bold shadow-sm" : "text-slate-400 hover:text-slate-200"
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
            <div className="flex flex-col gap-2 bg-slate-900/60 border border-slate-800/80 p-3 sm:p-3.5 rounded-xl">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400 font-mono">Selected Era:</span>
                  <span className="text-2xl font-black font-mono text-cyan-400 tracking-tight">{activeYear}</span>
                  {selectedYear === null ? (
                    <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md">
                      Showing All History
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono text-slate-300 bg-slate-800 px-2 py-0.5 rounded-md capitalize">
                      {filterStrategy} Mode
                    </span>
                  )}
                </div>

                {/* Benchmark Mini Badge */}
                <div className="hidden sm:flex items-center gap-3 text-right">
                  <div>
                    <div className="text-[10px] text-slate-400 font-mono">CoCT Avg Sales Index</div>
                    <div className="text-xs font-bold text-emerald-400 font-mono">
                      R {(benchmark.avgPriceZar / 1000000).toFixed(2)}M
                    </div>
                  </div>
                  <div className="h-6 w-px bg-slate-800" />
                  <div>
                    <div className="text-[10px] text-slate-400 font-mono">Registered Deeds</div>
                    <div className="text-xs font-bold text-slate-200 font-mono">
                      {benchmark.volume} / yr
                    </div>
                  </div>
                </div>
              </div>

              {/* Slider Input */}
              <div className="relative pt-2 pb-1">
                <input
                  type="range"
                  min={MIN_YEAR}
                  max={MAX_YEAR}
                  step={1}
                  value={activeYear}
                  onChange={(e) => onYearChange(parseInt(e.target.value, 10))}
                  className="w-full h-2 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/50"
                />

                {/* Ticks for Key Eras */}
                <div className="flex justify-between items-center text-[10px] font-mono text-slate-500 mt-1.5 px-1">
                  {HISTORICAL_EPOCHS.map((epoch) => (
                    <button
                      key={epoch.year}
                      onClick={() => onYearChange(epoch.year)}
                      className={cn(
                        "hover:text-cyan-300 transition-colors cursor-pointer",
                        activeYear === epoch.year ? "text-cyan-400 font-bold underline underline-offset-2" : ""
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
              <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 p-1 rounded-xl justify-center sm:justify-start">
                <button
                  onClick={handleStepBackward}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                  title="Previous Year (-1)"
                >
                  <Rewind className="w-4 h-4" />
                </button>

                <button
                  onClick={() => setIsPlaying(!isPlaying)}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium text-xs transition-all shadow-md",
                    isPlaying
                      ? "bg-amber-500 text-slate-950 font-bold"
                      : "bg-cyan-500 text-slate-950 font-bold hover:bg-cyan-400"
                  )}
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5 fill-current" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Animate</span>
                    </>
                  )}
                </button>

                <button
                  onClick={handleStepForward}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
                  title="Next Year (+1)"
                >
                  <FastForward className="w-4 h-4" />
                </button>

                {/* Speed Toggles */}
                <div className="h-4 w-px bg-slate-800 mx-1" />
                <div className="flex items-center gap-0.5">
                  {[0.5, 1, 2, 4].map((speed) => (
                    <button
                      key={speed}
                      onClick={() => setPlaybackSpeed(speed)}
                      className={cn(
                        "px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors",
                        playbackSpeed === speed
                          ? "bg-slate-800 text-cyan-400 font-bold"
                          : "text-slate-500 hover:text-slate-300"
                      )}
                    >
                      {speed}x
                    </button>
                  ))}
                </div>

                {/* Reset Button */}
                <div className="h-4 w-px bg-slate-800 mx-1" />
                <button
                  onClick={handleReset}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-400 hover:bg-slate-800 transition-colors"
                  title="Reset to All Historical Data"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Epoch Presets */}
              <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0 no-scrollbar">
                {HISTORICAL_EPOCHS.map((epoch) => (
                  <button
                    key={epoch.year}
                    onClick={() => onYearChange(epoch.year)}
                    className={cn(
                      "px-2.5 py-1 rounded-lg text-[11px] font-mono whitespace-nowrap transition-all border",
                      activeYear === epoch.year
                        ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/50 font-semibold"
                        : "bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200 hover:bg-slate-850"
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
              <div className="flex items-center gap-2 text-[11px] text-slate-400 bg-slate-900/40 border border-slate-850 px-3 py-2 rounded-xl">
                <Sparkles className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span className="truncate">
                  <strong className="text-slate-200">{activeYear} Urban Insight:</strong> {benchmark.notes}
                </span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
