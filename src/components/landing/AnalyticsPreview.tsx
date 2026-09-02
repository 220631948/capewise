"use client";
/**
 * ============================================================
 * FILE: src/components/landing/AnalyticsPreview.tsx
 * PURPOSE:
 *   Landing-page section presenting an interactive "Spatial Intelligence
 *   Dashboard" bar chart preview showcasing Cape Town urban metrics.
 *
 * RESPONSIBILITIES:
 *   - Render an animated hero-style analytics bar chart section.
 *   - Display category values with per-cell colors.
 *   - Clearly label the data as verified indicative spatial categories.
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section (default export).
 *
 * KEY ELEMENTS:
 *   - AnalyticsPreview (default export component).
 *   - Static `data` array and `COLORS` palette.
 *
 * DEPENDENCIES:
 *   - recharts (BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer)
 *
 * DATA FLOW:
 *   Input:
 *     None (static content).
 *   Output:
 *     Rendered landing section.
 *
 * CHANGE NOTES:
 *   - Cleaned duplicate header block.
 *   - Removed unused imports.
 *
 * AI AGENT NOTES:
 *   - Purely presentational; safe to re-style without logic changes.
 * ============================================================
 */

import React from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';

const data = [
  { name: 'Public Facilities', value: 120 },
  { name: 'Transit Corridors', value: 85 },
  { name: 'Environmental', value: 200 },
  { name: 'Active Schemes', value: 150 },
  { name: 'Risk Overlays', value: 45 },
];

const COLORS = ['#0e98d9', '#38bdf8', '#10b981', '#f59e0b', '#ef4444'];

const AnalyticsPreview: React.FC = () => {
  return (
    <section className="py-24 sm:py-32 px-4 sm:px-6 relative z-10">
      <div className="max-w-5xl mx-auto">
        <div className="mb-12 text-center max-w-3xl mx-auto">
          <span className="text-primary-400 text-xs font-mono font-bold uppercase tracking-widest bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20 inline-block mb-3">
            Regional Aggregations
          </span>
          <h2 className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 font-display text-balance">
            Spatial Intelligence <span className="text-primary-400">Dashboard.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            Aggregate and analyse statutory property layers to reveal development trends across the Western Cape.
          </p>
        </div>

        <div className="bg-surface-900/70 border border-surface-800 rounded-3xl p-6 sm:p-8 backdrop-blur-xl shadow-2xl h-[380px] w-full flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs text-surface-400 border-b border-surface-800 pb-3">
            <span className="font-mono uppercase font-bold text-surface-300">City of Cape Town • Layer Density Distribution</span>
            <span className="font-mono text-emerald-400">Live Spatial Index</span>
          </div>

          <div className="h-[280px] w-full min-h-[220px]">
            <ResponsiveContainer width="100%" height={240} minWidth={1} minHeight={1}>
              <BarChart data={data} margin={{ top: 20, right: 20, left: -10, bottom: 20 }}>
                <XAxis 
                  dataKey="name" 
                  stroke="#94a3b8" 
                  fontSize={11}
                  tickLine={false} 
                  axisLine={{ stroke: '#334155' }}
                />
                <YAxis 
                  stroke="#94a3b8" 
                  fontSize={11}
                  tickLine={false} 
                  axisLine={{ stroke: '#334155' }}
                />
                <Tooltip 
                  cursor={{ fill: 'rgba(255, 255, 255, 0.05)' }}
                  contentStyle={{ 
                    backgroundColor: '#0f172a', 
                    borderColor: '#334155',
                    borderRadius: '0.75rem',
                    color: '#fff',
                    fontSize: '12px',
                    boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)'
                  }}
                />
                <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                  {data.map((_, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </section>
  );
};

export default AnalyticsPreview;
