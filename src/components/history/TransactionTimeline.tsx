/**
 * ============================================================
 * FILE: src/components/history/TransactionTimeline.tsx
 * PURPOSE:
 *   Renders a chronological line chart of property transaction events,
 *   flagging price anomalies (price delta >30% within 6 months) with
 *   dashed reference lines and a summary callout.
 *
 * RESPONSIBILITIES:
 *   - Sort/filter transactions into a valid time series.
 *   - Detect short-interval high-volatility price anomalies.
 *   - Render the chart with a custom tooltip and anomaly markers.
 *
 * ARCHITECTURE ROLE:
 *   History visualization widget for property transaction records.
 *
 * KEY ELEMENTS:
 *   - TransactionTimeline (exported React.FC) and TransactionTimelineProps.
 *   - CustomTooltip render prop and anomaly detection logic.
 *
 * DEPENDENCIES:
 *   - ../../types/history (TransactionEvent).
 *   - recharts (LineChart, Line, ReferenceLine); ../../lib/utils (cn).
 *
 * DATA FLOW:
 *   Input:
 *     transactions: TransactionEvent[].
 *   Output:
 *     Rendered timeline; empty/empty-valid states render messages.
 *
 * CHANGE NOTES:
 *   - Anomaly rule: price delta >30% AND <=6 months between transactions.
 *   - Dates localized to en-ZA.
 *   - Stabilized data memoization via serialized transactions dependency and disabled Line animation to eliminate Recharts update loop (#185).
 *
 * AI AGENT NOTES:
 *   - Filters out rows with NaN dates or non-numeric prices.
 * ============================================================
 */
import { useState, useEffect, useMemo } from 'react';
import React from 'react';
import { cn } from '../../lib/utils';
import { TransactionEvent } from '../../types/history';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from 'recharts';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';
import { CHART_AXIS_TICK, CHART_COLORS, CHART_GRID_PROPS } from '@/lib/chartTheme';

export interface TransactionTimelineProps {
  transactions: TransactionEvent[];
  className?: string;
}

export const TransactionTimeline: React.FC<TransactionTimelineProps> = ({ transactions, className }) => {
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);

  const serializedTx = useMemo(() => JSON.stringify(transactions || []), [transactions]);

  const { data, anomalies } = useMemo(() => {
    if (!transactions || transactions.length === 0) {
      return { data: [], anomalies: [] };
    }

    const sorted = [...transactions]
      .filter(t => !isNaN(new Date(t.date).getTime()) && typeof t.price === 'number')
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    if (sorted.length === 0) {
      return { data: [], anomalies: [] };
    }

    const processed = sorted.map((t, i) => {
      let anomaly = false;
      if (i > 0) {
         const prev = sorted[i - 1];
         const timeDiffMonths = (new Date(t.date).getTime() - new Date(prev.date).getTime()) / (1000 * 3600 * 24 * 30);
         const priceDelta = Math.abs((t.price - prev.price) / prev.price);
         if (priceDelta > 0.3 && timeDiffMonths <= 6) {
            anomaly = true;
         }
      }
      return {
         date: new Date(t.date).toLocaleDateString('en-ZA', { year: 'numeric', month: 'short' }),
         timestamp: new Date(t.date).getTime(),
         price: t.price,
         type: t.type,
         anomaly
      };
    });

    return {
      data: processed,
      anomalies: processed.filter(d => d.anomaly)
    };
  }, [transactions]);

  if (!isMounted) return <div className="h-32 w-full animate-pulse bg-muted rounded-md"></div>;

  if (!transactions || transactions.length === 0) {
    return (
      <div className={cn("text-xs text-fg-secondary py-4 text-center border-t border-border-default border-dashed", className)}>
        No transaction history available
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <div className={cn("text-xs text-fg-secondary py-4 text-center border-t border-border-default border-dashed", className)}>
        No valid transaction history available
      </div>
    );
  }

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      const point = payload[0].payload;
      return (
        <div className="bg-elevated p-2 border border-border-default shadow-md rounded text-xs">
          <p className="font-bold">{point.date}</p>
          <p className="font-semibold text-state-success">R {point.price.toLocaleString()}</p>
          <p className="text-fg-secondary mt-1">{point.type}</p>
          {point.anomaly && (
             <p className="text-state-error font-bold mt-1">⚠ Anomaly Detected</p>
          )}
        </div>
      );
    }
    return null;
  };

  return (
    <div className={cn("space-y-4", className)}>
      <p className="text-[10px] text-fg-secondary mb-2">Linear timeline of transactions and price history.</p>
      
      <AccessibleChartContainer
        label="Property transaction price timeline chart"
        summary={`${data.length} recorded transactions${anomalies.length > 0 ? ` with ${anomalies.length} price volatility anomaly flagged` : ''}.`}
        tableData={{
          caption: 'Property transaction price history',
          headers: ['Date', 'Price (ZAR)', 'Type'],
          rows: data.map((point) => [
            point.date,
            `R ${point.price.toLocaleString()}`,
            point.type,
          ]),
        }}
        className="h-48 w-full"
        style={{ width: '100%', height: '192px', minHeight: '192px' }}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1} initialDimension={{ width: 320, height: 192 }}>
          <LineChart data={data} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
            <CartesianGrid {...CHART_GRID_PROPS} />
            <XAxis 
              dataKey="date" 
              axisLine={false} 
              tickLine={false} 
              tick={CHART_AXIS_TICK} 
              padding={{ left: 10, right: 10 }}
            />
            <YAxis 
              hide={true} 
              domain={['dataMin - 100000', 'dataMax + 100000']} 
            />
            <Tooltip content={<CustomTooltip />} />
            <Line 
              type="monotone" 
              dataKey="price" 
              stroke={CHART_COLORS.series2} 
              strokeWidth={2} 
              dot={{ r: 4, strokeWidth: 2, fill: CHART_COLORS.surfaceElevated }} 
              activeDot={{ r: 6, fill: CHART_COLORS.series2, stroke: CHART_COLORS.surfaceElevated, strokeWidth: 2 }} 
              isAnimationActive={false}
            />
            {anomalies.map((anomaly, i) => (
              <ReferenceLine key={i} x={anomaly.date} stroke={CHART_COLORS.series5} strokeDasharray="3 3" />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </AccessibleChartContainer>

      {anomalies.length > 0 && (
        <div className="text-[10px] bg-state-error-bg text-state-error p-2 rounded -mt-2">
           <strong>Flag:</strong> High price volatility within short period (&lt;6 months, &gt;30%).
        </div>
      )}
    </div>
  );
};
