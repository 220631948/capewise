/**
 * ============================================================
 * FILE: src/components/history/TransactionTimeline.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *
 * AI AGENT NOTES:
 *   - Filters out rows with NaN dates or non-numeric prices.
 * ============================================================
 */
import { useState, useEffect } from 'react';
import React from 'react';
import { cn } from '../../lib/utils';
import { TransactionEvent } from '../../types/history';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from 'recharts';

export interface TransactionTimelineProps {
  transactions: TransactionEvent[];
  className?: string;
}

export const TransactionTimeline: React.FC<TransactionTimelineProps> = ({ transactions, className }) => {
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);
  if (!isMounted) return <div className="h-32 w-full animate-pulse bg-surface-100 rounded-md"></div>;

  if (!transactions || transactions.length === 0) {
    return (
      <div className={cn("text-xs text-surface-500 py-4 text-center border-t border-surface-200 border-dashed", className)}>
        No transaction history available
      </div>
    );
  }

  // Filter and sort by oldest to latest for time series
  const sorted = [...transactions]
    .filter(t => !isNaN(new Date(t.date).getTime()) && typeof t.price === 'number')
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  if (sorted.length === 0) {
    return (
      <div className={cn("text-xs text-surface-500 py-4 text-center border-t border-surface-200 border-dashed", className)}>
        No valid transaction history available
      </div>
    );
  }

  const data = sorted.map((t, i) => {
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

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      const point = payload[0].payload;
      return (
        <div className="bg-surface-50 p-2 border border-surface-200 shadow-md rounded text-xs">
          <p className="font-bold">{point.date}</p>
          <p className="font-semibold text-emerald-600">R {point.price.toLocaleString()}</p>
          <p className="text-surface-500 mt-1">{point.type}</p>
          {point.anomaly && (
             <p className="text-rose-600 font-bold mt-1">⚠ Anomaly Detected</p>
          )}
        </div>
      );
    }
    return null;
  };

  const anomalies = data.filter(d => d.anomaly);

  return (
    <div className={cn("space-y-4", className)}>
      <p className="text-[10px] text-surface-500 mb-2">Linear timeline of transactions and price history.</p>
      
      <div className="h-48 w-full" style={{ width: '100%', height: '192px', minHeight: '192px' }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
          <LineChart data={data} margin={{ top: 5, right: 10, left: 10, bottom: 5 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
            <XAxis 
              dataKey="date" 
              axisLine={false} 
              tickLine={false} 
              tick={{ fontSize: 10, fill: '#6B7280' }} 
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
              stroke="#059669" 
              strokeWidth={2} 
              dot={{ r: 4, strokeWidth: 2, fill: '#fff' }} 
              activeDot={{ r: 6, fill: '#059669', stroke: '#fff', strokeWidth: 2 }} 
            />
            {anomalies.map((anomaly, i) => (
              <ReferenceLine key={i} x={anomaly.date} stroke="#e11d48" strokeDasharray="3 3" />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>

      {anomalies.length > 0 && (
        <div className="text-[10px] bg-rose-50 text-rose-700 p-2 rounded -mt-2">
           <strong>Flag:</strong> High price volatility within short period (&lt;6 months, &gt;30%).
        </div>
      )}
    </div>
  );
};
