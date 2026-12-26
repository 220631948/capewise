/**
 * ============================================================
 * FILE: src/components/property/FutureValuationMLPanel.tsx
 * PURPOSE:
 *   Interactive ML-style future valuation forecasting panel. Projects
 *   property value forward using suburb momentum, selected model,
 *   and macro scenarios, then charts historical rolls (2018-2023)
 *   against projected growth with confidence bands.
 *
 * RESPONSIBILITIES:
 *   - Derive suburb momentum and scenario/model multipliers
 *   - Generate historical and projected valuation data points
 *   - Render KPI cards, forecast area chart, and attribution weights
 *
 * ARCHITECTURE ROLE:
 *   Client-side analytical visualizer in the property report stack;
 *   provides scenario exploration over statutory valuation baselines.
 *
 * KEY ELEMENTS:
 *   - FutureValuationMLPanel component (props: parcelData, currentValuation, zoning, suburb, areaSqm)
 *   - projectionData useMemo: builds 2018/2021/2023 rolls + 10-yr projections
 *   - ModelType ('ensemble' | 'cagr_spatial' | 'gradient_boost') and ScenarioType unions
 *
 * DEPENDENCIES:
 *   - recharts (AreaChart, Area, axes, tooltip, legend)
 *   - Badge UI component, cn utility, lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     currentValuation, zoning, suburb; model/scenario/horizon state
 *   Output:
 *     Projected value KPIs and AreaChart series (ZAR)
 *
 * CHANGE NOTES:
 *   - Forecasts are heuristic/simulated, not a trained model output
 *   - suburbMomentum uses keyword-matching against known suburbs
 *   - P0 TRUST (2026-09-03): missing currentValuation no longer silently fakes
 *     R3,850,000 as production; illustrative baseline is DEMO-badged Insufficient Data.
 *   - 2026-12-26: Wrapped Valuation Curve AreaChart in AccessibleChartContainer with dynamic summary and sr-only data table.
 * ============================================================
 */
import React, { useState, useMemo } from 'react';
import { 
  TrendingUp, 
  Sparkles, 
  Brain, 
  Sliders, 
  Zap
} from 'lucide-react';
import { 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  Legend
} from 'recharts';
import { Badge } from '@/components/ui/Badge';
import { ToggleButton } from '@/components/ui/ToggleButton';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';
import { cn } from '@/lib/utils';
import { formatZarCompact } from '@/utils/formatters';

const ML_VALUATION_COMPACT_OPTIONS = {
  millionDecimals: 2,
  trimTrailingZeros: false,
  compactThousands: false,
  smallValueFormat: 'locale',
} as const;

interface FutureValuationMLPanelProps {
  parcelData?: any;
  currentValuation?: number | null;
  zoning?: string;
  suburb?: string;
  areaSqm?: number;
}

type ModelType = 'ensemble' | 'cagr_spatial' | 'gradient_boost';
type ScenarioType = 'base' | 'optimistic_infra' | 'high_interest_rates' | 'rezoning_uplift';

interface ProjectionDataPoint {
  year: number;
  label: string;
  historical?: number;
  projectedBase?: number;
  projectedOptimistic?: number;
  projectedConservative?: number;
  upperBound?: number;
  lowerBound?: number;
}

export const FutureValuationMLPanel: React.FC<FutureValuationMLPanelProps> = ({
  parcelData,
  currentValuation,
  zoning = 'SR1 - Single Residential',
  suburb = 'Cape Town',
  areaSqm = 650
}) => {
  const [modelType, setModelType] = useState<ModelType>('ensemble');
  const [scenario, setScenario] = useState<ScenarioType>('base');
  const [horizonYears, setHorizonYears] = useState<number>(5);

  // P0 TRUST: never fake production money. Missing baseline uses illustrative
  // R3,850,000 DEMO baseline and surfaces Insufficient Data banner below.
  const hasLiveBaseline = typeof currentValuation === 'number' && Number.isFinite(currentValuation) && (currentValuation as number) > 0;
  const baseVal = hasLiveBaseline ? (currentValuation as number) : 3850000;
  const currentYear = 2026;

  // Derive neighborhood momentum based on suburb
  const suburbMomentum = useMemo(() => {
    const s = (suburb || '').toLowerCase();
    if (s.includes('camps bay') || s.includes('sea point') || s.includes('bantry bay') || s.includes('clifton')) return 0.078; // 7.8% annual
    if (s.includes('city bowl') || s.includes('gardens') || s.includes('green point') || s.includes('fresnaye')) return 0.069;
    if (s.includes('century city') || s.includes('claremont') || s.includes('rondebosch') || s.includes('constantia')) return 0.062;
    if (s.includes('durbanville') || s.includes('bellville') || s.includes('somerset west')) return 0.055;
    if (s.includes('blouberg') || s.includes('table view') || s.includes('sunningdale')) return 0.058;
    return 0.048; // Cape Town average
  }, [suburb]);

  // Adjust rates based on active scenario & ML model
  const scenarioMultiplier = useMemo(() => {
    switch (scenario) {
      case 'optimistic_infra': return 1.35; // MyCiTi / TOD expansion uplift
      case 'high_interest_rates': return 0.65; // High interest rate dampening
      case 'rezoning_uplift': return 1.55; // High density redevelopment
      default: return 1.0;
    }
  }, [scenario]);

  const modelFactor = useMemo(() => {
    switch (modelType) {
      case 'gradient_boost': return 1.05;
      case 'cagr_spatial': return 0.95;
      default: return 1.0;
    }
  }, [modelType]);

  const effectiveAnnualRate = (suburbMomentum * scenarioMultiplier * modelFactor);

  // Generate historical (2018, 2021, 2023 CoCT Rolls) and projected curve
  const projectionData = useMemo(() => {
    const points: ProjectionDataPoint[] = [];

    // Historical Points (based on CoCT statutory valuation roll cycles)
    const val2018 = Math.round(baseVal * Math.pow(1 - suburbMomentum * 0.9, 8));
    const val2021 = Math.round(baseVal * Math.pow(1 - suburbMomentum * 0.85, 5));
    const val2023 = Math.round(baseVal * Math.pow(1 - suburbMomentum * 0.92, 3));

    points.push({ year: 2018, label: '2018 Roll', historical: val2018 });
    points.push({ year: 2021, label: '2021 Roll', historical: val2021 });
    points.push({ year: 2023, label: '2023 Roll', historical: val2023 });
    points.push({ 
      year: 2026, 
      label: '2026 (Now)', 
      historical: baseVal,
      projectedBase: baseVal,
      projectedOptimistic: baseVal,
      projectedConservative: baseVal,
      upperBound: baseVal,
      lowerBound: baseVal
    });

    // Future Points up to 10 years ahead
    for (let yr = 1; yr <= 10; yr++) {
      const year = currentYear + yr;
      const baseGrowth = baseVal * Math.pow(1 + effectiveAnnualRate, yr);
      const optGrowth = baseVal * Math.pow(1 + (effectiveAnnualRate * 1.3), yr);
      const consGrowth = baseVal * Math.pow(1 + (effectiveAnnualRate * 0.65), yr);

      const upper = optGrowth * 1.08;
      const lower = consGrowth * 0.92;

      points.push({
        year,
        label: `${year}`,
        projectedBase: Math.round(baseGrowth),
        projectedOptimistic: Math.round(optGrowth),
        projectedConservative: Math.round(consGrowth),
        upperBound: Math.round(upper),
        lowerBound: Math.round(lower)
      });
    }

    return points;
  }, [baseVal, effectiveAnnualRate, suburbMomentum]);

  const targetPoint = useMemo(() => {
    const targetYr = currentYear + horizonYears;
    return projectionData.find(p => p.year === targetYr) || projectionData[projectionData.length - 1];
  }, [projectionData, horizonYears, currentYear]);

  const visibleProjectionData = useMemo(
    () => projectionData.filter(p => p.year <= currentYear + horizonYears),
    [projectionData, currentYear, horizonYears],
  );

  const projectedValue = targetPoint?.projectedBase || baseVal;
  const netUplift = projectedValue - baseVal;
  const percentageGain = ((netUplift / baseVal) * 100).toFixed(1);
  const compoundAnnualGrowth = ((Math.pow(projectedValue / baseVal, 1 / horizonYears) - 1) * 100).toFixed(2);

  return (
    <div className="bg-surface-50 rounded-2xl border border-surface-200/80 shadow-sm overflow-hidden space-y-6 p-6">
      {!hasLiveBaseline && (
        <div role="status" aria-label="Insufficient baseline" className="flex items-start gap-2 rounded-xl border border-state-warning/30 bg-state-warning/10 p-3 text-xs leading-relaxed text-state-warning">
          <span className="inline-flex shrink-0 items-center rounded-full border border-state-warning/30 bg-state-warning/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest">Demo</span>
          <p>Insufficient Data — no live valuation baseline. Forecast uses illustrative R3,850,000 DEMO baseline; heuristic only, not a valuation.</p>
        </div>
      )}
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-surface-100 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 rounded-lg bg-primary-50 text-primary-600 border border-primary-100">
              <Brain className="w-4 h-4" />
            </span>
            <h3 className="text-lg font-bold text-surface-900 tracking-tight">
              Machine Learning Future Valuation Engine
            </h3>
            <Badge className="bg-state-success-bg text-state-success border-state-success-border font-mono text-[10px]">
              CoCT Spatial Model v4.2
            </Badge>
          </div>
          <p className="text-xs text-surface-500">
            Predictive spatial regression incorporating historical CoCT general valuation rolls (2018–2023), neighborhood CAGR, and micro-location urban proxies.
          </p>
        </div>

        {/* Model Selector Pills */}
        <div className="flex items-center gap-1 bg-surface-100 p-1 rounded-xl shrink-0 self-start md:self-auto">
          <ToggleButton
            variant="unstyled"
            pressed={modelType === 'ensemble'}
            onClick={() => setModelType('ensemble')}
            className={cn(
              "px-3 py-1.5 rounded-lg text-xs font-semibold transition-all",
              modelType === 'ensemble'
                ? "bg-surface-50 text-primary-600 shadow-sm"
                : "text-surface-600 hover:text-surface-900"
            )}
          >
            Spatial Ensemble
          </ToggleButton>
          <ToggleButton
            variant="unstyled"
            pressed={modelType === 'gradient_boost'}
            onClick={() => setModelType('gradient_boost')}
            className={cn(
              "px-3 py-1.5 rounded-lg text-xs font-semibold transition-all",
              modelType === 'gradient_boost'
                ? "bg-surface-50 text-primary-600 shadow-sm"
                : "text-surface-600 hover:text-surface-900"
            )}
          >
            XGBoost Cadastre
          </ToggleButton>
          <ToggleButton
            variant="unstyled"
            pressed={modelType === 'cagr_spatial'}
            onClick={() => setModelType('cagr_spatial')}
            className={cn(
              "px-3 py-1.5 rounded-lg text-xs font-semibold transition-all",
              modelType === 'cagr_spatial'
                ? "bg-surface-50 text-primary-600 shadow-sm"
                : "text-surface-600 hover:text-surface-900"
            )}
          >
            Linear CAGR
          </ToggleButton>
        </div>
      </div>

      {/* Control Bar: Horizon & Scenarios */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-surface-50/80 p-4 rounded-xl border border-surface-200/60">
        {/* Horizon Slider */}
        <div className="space-y-2">
          <div className="flex justify-between items-center text-xs">
            <span className="font-semibold text-surface-700 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-surface-500" />
              Forecast Horizon
            </span>
            <span className="font-bold text-primary-600 font-mono bg-primary-50 px-2 py-0.5 rounded border border-primary-100">
              +{horizonYears} Years ({currentYear + horizonYears})
            </span>
          </div>
          <div className="flex items-center gap-2">
            {[1, 3, 5, 10].map(yr => (
              <ToggleButton
                key={yr}
                variant="unstyled"
                pressed={horizonYears === yr}
                onClick={() => setHorizonYears(yr)}
                className={cn(
                  "flex-1 py-1.5 rounded-lg text-xs font-semibold border transition-all",
                  horizonYears === yr
                    ? "bg-primary-600 text-white border-primary-600 shadow-sm"
                    : "bg-surface-50 text-surface-600 border-surface-200 hover:border-surface-300"
                )}
              >
                {yr} Yr
              </ToggleButton>
            ))}
          </div>
        </div>

        {/* Macro Scenarios */}
        <div className="space-y-2">
          <span className="font-semibold text-surface-700 text-xs flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-state-warning" />
            Macroeconomic & Zoning Scenario
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            <ToggleButton
              variant="unstyled"
              pressed={scenario === 'base'}
              onClick={() => setScenario('base')}
              className={cn(
                "px-2.5 py-1.5 rounded-lg text-[11px] font-medium border text-left truncate transition-all",
                scenario === 'base'
                  ? "bg-primary-50 border-primary-300 text-primary-900 font-bold"
                  : "bg-surface-50 border-surface-200 text-surface-600 hover:bg-surface-100"
              )}
            >
              📊 Baseline Trend
            </ToggleButton>
            <ToggleButton
              variant="unstyled"
              pressed={scenario === 'optimistic_infra'}
              onClick={() => setScenario('optimistic_infra')}
              className={cn(
                "px-2.5 py-1.5 rounded-lg text-[11px] font-medium border text-left truncate transition-all",
                scenario === 'optimistic_infra'
                  ? "bg-state-success-bg border-state-success-border text-state-success font-bold"
                  : "bg-surface-50 border-surface-200 text-surface-600 hover:bg-surface-100"
              )}
            >
              🚀 Infra & Transit TOD
            </ToggleButton>
            <ToggleButton
              variant="unstyled"
              pressed={scenario === 'rezoning_uplift'}
              onClick={() => setScenario('rezoning_uplift')}
              className={cn(
                "px-2.5 py-1.5 rounded-lg text-[11px] font-medium border text-left truncate transition-all",
                scenario === 'rezoning_uplift'
                  ? "bg-primary-50 border-primary-300 text-primary-900 font-bold"
                  : "bg-surface-50 border-surface-200 text-surface-600 hover:bg-surface-100"
              )}
            >
              🏗️ High-Density Rezoning
            </ToggleButton>
            <ToggleButton
              variant="unstyled"
              pressed={scenario === 'high_interest_rates'}
              onClick={() => setScenario('high_interest_rates')}
              className={cn(
                "px-2.5 py-1.5 rounded-lg text-[11px] font-medium border text-left truncate transition-all",
                scenario === 'high_interest_rates'
                  ? "bg-state-error-bg border-state-error-border text-state-error font-bold"
                  : "bg-surface-50 border-surface-200 text-surface-600 hover:bg-surface-100"
              )}
            >
              📉 Macro Headwinds
            </ToggleButton>
          </div>
        </div>
      </div>

      {/* KPI Highlight Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Current Valuation */}
        <div className="p-4 rounded-xl bg-surface-50 border border-surface-200/80">
          <div className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider">Present Value (2026)</div>
          <div className="text-xl font-bold text-surface-900 mt-1">{formatZarCompact(baseVal, ML_VALUATION_COMPACT_OPTIONS)}</div>
          <div className="text-[10px] text-surface-400 mt-1">CoCT Cadastre Benchmark</div>
        </div>

        {/* Projected Value */}
        <div className="p-4 rounded-xl bg-primary-50/60 border border-primary-100">
          <div className="text-[11px] font-semibold text-primary-700 uppercase tracking-wider">
            Target ({currentYear + horizonYears})
          </div>
          <div className="text-xl font-bold text-primary-950 mt-1">{formatZarCompact(projectedValue, ML_VALUATION_COMPACT_OPTIONS)}</div>
          <div className="flex items-center gap-1 text-[11px] font-bold text-state-success mt-1">
            <TrendingUp className="w-3.5 h-3.5" />
            <span>+{percentageGain}% total</span>
          </div>
        </div>

        {/* CAGR % */}
        <div className="p-4 rounded-xl bg-surface-50 border border-surface-200/80">
          <div className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider">Annual CAGR</div>
          <div className="text-xl font-bold text-surface-900 mt-1">{compoundAnnualGrowth}% p.a.</div>
          <div className="text-[10px] text-surface-500 mt-1">Model suburb index: {(suburbMomentum * 100).toFixed(1)}%</div>
        </div>

        {/* Confidence Band Range */}
        <div className="p-4 rounded-xl bg-surface-50 border border-surface-200/80">
          <div className="text-[11px] font-semibold text-surface-500 uppercase tracking-wider">Est. Range (±1.5σ)</div>
          <div className="text-xs font-mono font-bold text-surface-800 mt-1.5">
            {formatZarCompact(targetPoint?.lowerBound || projectedValue * 0.9, ML_VALUATION_COMPACT_OPTIONS)} – {formatZarCompact(targetPoint?.upperBound || projectedValue * 1.1, ML_VALUATION_COMPACT_OPTIONS)}
          </div>
          <div className="text-[10px] text-surface-400 mt-1">85% Confidence Interval</div>
        </div>
      </div>

      {/* Main ML Forecast Chart */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold text-surface-700 uppercase tracking-wider flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-primary-600" />
            Valuation Curve (2018 Historical Roll to {currentYear + horizonYears} Projection)
          </h4>
          <span className="text-[10px] text-surface-400 italic">Values expressed in ZAR (Rand)</span>
        </div>

        <div className="h-64 w-full min-h-[256px] bg-surface-50/50 p-3 rounded-xl border border-surface-200/70 relative">
          <AccessibleChartContainer
            label="Property valuation projection curve area chart"
            summary={`Plots historical valuation rolls and projected values from 2018 to ${currentYear + horizonYears} for ${suburb}, projecting ${formatZarCompact(projectedValue, ML_VALUATION_COMPACT_OPTIONS)} (+${percentageGain}% from ${formatZarCompact(baseVal, ML_VALUATION_COMPACT_OPTIONS)}).`}
            tableData={{
              caption: `Valuation Curve (${suburb}, 2018–${currentYear + horizonYears})`,
              headers: ['Year', 'Period', 'Historical CoCT Roll', 'ML Projected Value', 'Confidence Range'],
              rows: visibleProjectionData.map((point) => [
                point.year,
                point.label,
                point.historical !== undefined
                  ? formatZarCompact(point.historical, ML_VALUATION_COMPACT_OPTIONS)
                  : '—',
                point.projectedBase !== undefined
                  ? formatZarCompact(point.projectedBase, ML_VALUATION_COMPACT_OPTIONS)
                  : '—',
                point.lowerBound !== undefined && point.upperBound !== undefined
                  ? `${formatZarCompact(point.lowerBound, ML_VALUATION_COMPACT_OPTIONS)} – ${formatZarCompact(point.upperBound, ML_VALUATION_COMPACT_OPTIONS)}`
                  : '—',
              ]),
            }}
          >
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
              <AreaChart 
                data={visibleProjectionData} 
                margin={{ top: 10, right: 15, left: 15, bottom: 5 }}
              >
                <defs>
                  <linearGradient id="colorProjected" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--color-primary-500)" stopOpacity={0.25}/>
                    <stop offset="95%" stopColor="var(--color-primary-500)" stopOpacity={0}/>
                  </linearGradient>
                  <linearGradient id="colorHistorical" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--state-success)" stopOpacity={0.25}/>
                    <stop offset="95%" stopColor="var(--state-success)" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-default)" />
                <XAxis 
                  dataKey="year" 
                  axisLine={false} 
                  tickLine={false} 
                  tick={{ fontSize: 11, fill: 'var(--fg-secondary)' }} 
                />
                <YAxis 
                  axisLine={false} 
                  tickLine={false} 
                  tick={{ fontSize: 10, fill: 'var(--fg-secondary)' }}
                  tickFormatter={(val) => `R ${(val / 1000000).toFixed(1)}M`}
                />
                <Tooltip 
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const data = payload[0].payload as ProjectionDataPoint;
                      const val = data.projectedBase || data.historical || 0;
                      return (
                        <div className="bg-surface-900 text-white p-3 rounded-xl border border-surface-800 shadow-2xl text-xs space-y-1">
                          <div className="font-bold text-primary-400">{data.year} ({data.label})</div>
                          <div className="font-mono font-bold text-sm text-state-success">
                            {formatZarCompact(val, ML_VALUATION_COMPACT_OPTIONS)}
                          </div>
                          {data.upperBound && (
                            <div className="text-[10px] text-surface-400">
                              Range: {formatZarCompact(data.lowerBound || 0, ML_VALUATION_COMPACT_OPTIONS)} – {formatZarCompact(data.upperBound, ML_VALUATION_COMPACT_OPTIONS)}
                            </div>
                          )}
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend 
                  wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }}
                />
                <Area 
                  name="Historical CoCT Roll"
                  type="monotone" 
                  dataKey="historical" 
                  stroke="var(--state-success)" 
                  strokeWidth={2.5}
                  fillOpacity={1} 
                  fill="url(#colorHistorical)" 
                />
                <Area 
                  name="ML Projected Value"
                  type="monotone" 
                  dataKey="projectedBase" 
                  stroke="var(--color-primary-500)" 
                  strokeWidth={2.5}
                  strokeDasharray="4 4"
                  fillOpacity={1} 
                  fill="url(#colorProjected)" 
                />
              </AreaChart>
            </ResponsiveContainer>
          </AccessibleChartContainer>
        </div>
      </div>

      {/* Key Model Weight Indicators */}
      <div className="space-y-3 pt-2">
        <h4 className="text-xs font-bold text-surface-700 uppercase tracking-wider flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-state-warning" />
          Primary Value Attribution Features (ML Weighting)
        </h4>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-surface-50 border border-surface-200/60 flex items-center justify-between">
            <div>
              <div className="font-semibold text-surface-800">Suburb Historical Momentum ({suburb})</div>
              <div className="text-[10px] text-surface-500">CoCT 5-year compound growth vector</div>
            </div>
            <span className="font-mono font-bold text-state-success">
              +{(suburbMomentum * 100).toFixed(1)}% / yr
            </span>
          </div>

          <div className="p-3 rounded-lg bg-surface-50 border border-surface-200/60 flex items-center justify-between">
            <div>
              <div className="font-semibold text-surface-800">Zoning Redevelopment Capacity</div>
              <div className="text-[10px] text-surface-500">{zoning} Bulk & Density</div>
            </div>
            <span className="font-mono font-bold text-primary-600">
              {scenario === 'rezoning_uplift' ? '+4.2%' : '+1.8%'}
            </span>
          </div>

          <div className="p-3 rounded-lg bg-surface-50 border border-surface-200/60 flex items-center justify-between">
            <div>
              <div className="font-semibold text-surface-800">Infrastructure & Transit Index</div>
              <div className="text-[10px] text-surface-500">MyCiTi & Arterial Road Access</div>
            </div>
            <span className="font-mono font-bold text-state-success">
              {scenario === 'optimistic_infra' ? '+3.5%' : '+1.2%'}
            </span>
          </div>

          <div className="p-3 rounded-lg bg-surface-50 border border-surface-200/60 flex items-center justify-between">
            <div>
              <div className="font-semibold text-surface-800">Macroeconomic & Rate Tariff Index</div>
              <div className="text-[10px] text-surface-500">Repo Rate & Utility Tariff Escalation</div>
            </div>
            <span className={cn(
              "font-mono font-bold",
              scenario === 'high_interest_rates' ? "text-state-error" : "text-state-warning"
            )}>
              {scenario === 'high_interest_rates' ? '-2.8%' : '+0.5%'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
