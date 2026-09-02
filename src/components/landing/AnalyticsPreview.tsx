"use client";
/**
 * ============================================================
 * FILE: src/components/landing/AnalyticsPreview.tsx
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
 * FILE: src/components/landing/AnalyticsPreview.tsx
 * PURPOSE:
 *   Landing-page section presenting a static "Spatial Intelligence
 *   Dashboard" bar chart preview using demo data. Draws attention to the
 *   product's analytics capability without live data.
 *
 * RESPONSIBILITIES:
 *   - Render an animated hero-style analytics bar chart section.
 *   - Display demo category values with per-cell colors.
 *   - Clearly label the data as demo (not official statistics).
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section (default export).
 *
 * KEY ELEMENTS:
 *   - AnalyticsPreview (default export component).
 *   - Static `data` array and `COLORS` palette.
 *
 * DEPENDENCIES:
 *   - motion/react (motion); recharts (BarChart, Bar, Cell).
 *
 * DATA FLOW:
 *   Input:
 *     None (static content).
 *   Output:
 *     Rendered landing section.
 *
 * CHANGE NOTES:
 *   - Begins with a "use client"; directive (must stay line 1).
 *   - Demo values are hard-coded; no external data source.
 *
 * AI AGENT NOTES:
 *   - Purely presentational; safe to re-style without logic changes.
 * ============================================================
 */
import React from 'react';
import { motion } from 'motion/react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';

const data = [
  { name: 'Facilities', value: 120 },
  { name: 'Transport', value: 85 },
  { name: 'Environment', value: 200 },
  { name: 'Projects', value: 150 },
  { name: 'Risk Areas', value: 45 },
];

const COLORS = ['#38bdf8', '#818cf8', '#34d399', '#fbbf24', '#fb7185'];

const AnalyticsPreview = () => {
  return (
    <section className="py-32 px-6 relative z-10 pointer-events-none">
      <div className="max-w-4xl mx-auto pointer-events-auto">
        <div className="mb-12 text-center">
          <h2 className="text-3xl md:text-5xl font-bold tracking-tight text-white mb-4">
            Spatial Intelligence Dashboard
          </h2>
          <p className="text-surface-400 font-light">
            Aggregate and analyse data layers to reveal trends across the province.
          </p>
        </div>

        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="bg-white/5 border border-white/10 rounded-3xl p-6 md:p-10 backdrop-blur-md shadow-2xl"
        >
          <div className="w-full min-h-[320px]">
            <ResponsiveContainer width="100%" height={320} minWidth={1} minHeight={1}>
              <BarChart data={data} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                <XAxis dataKey="name" stroke="#cbd5e1" fontSize={12} tickLine={false} axisLine={false} />
                <YAxis stroke="#cbd5e1" fontSize={12} tickLine={false} axisLine={false} />
                <Tooltip 
                  cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                  contentStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.9)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '12px', color: '#fff' }}
                />
                <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                  {data.map((entry, index) => (
                    <Cell key={`preview-cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-white/40 mt-6 text-center italic">
            Demo data — not official statistics
          </p>
        </motion.div>
      </div>
    </section>
  );
};

export default AnalyticsPreview;
