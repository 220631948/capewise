/**
 * ============================================================
 * FILE: src/components/admin/TenantUsageChart.tsx
 * PURPOSE:
 *   Admin telemetry bar chart comparing active users and API calls across
 *   tenants over the last 7 days, currently driven by a static mock
 *   dataset until a live telemetry source is wired in.
 *
 * RESPONSIBILITIES:
 *   - Renders a recharts bar chart with two series (`apiCalls` and
 *     `activeUsers`) per tenant.
 *   - Supplies a memoized mock dataset (CoCT, Stellenbosch, Drakenstein,
 *     Overstrand) as the chart's only data source.
 *
 * ARCHITECTURE ROLE:
 *   Consumed on admin dashboards as a placeholder cross-tenant usage
 *   visualization; intentionally has no data dependencies yet.
 *
 * KEY ELEMENTS:
 *   - `TenantUsageData` (interface) — tenant usage row shape.
 *   - `TenantUsageChart` — React.FC (named export); `mockData` const.
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - recharts (BarChart, Bar, XAxis, YAxis, Tooltip,
 *     ResponsiveContainer, CartesianGrid, Legend)
 *   - motion/react; lucide-react (Activity)
 *
 * DATA FLOW:
 *   Input:
 *     `mockData` (static, memoized).
 *   Output:
 *     Responsive recharts bar chart; no network calls.
 *
 * CHANGE NOTES:
 *   - `mockData` is hardcoded; replace with a real telemetry query when
 *     the source exists.
 *
 * AI AGENT NOTES:
 *   - Do not present this as live production telemetry until a real data
 *     source is connected and the mock is removed.
 * ============================================================
 */

import React, { useMemo } from 'react';
import { 
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend 
} from 'recharts';
import { motion } from 'motion/react';
import { Activity } from 'lucide-react';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';

interface TenantUsageData {
  tenantId: string;
  activeUsers: number;
  apiCalls: number;
}

const mockData: TenantUsageData[] = [
  { tenantId: 'CoCT (Main)', activeUsers: 24, apiCalls: 1250 },
  { tenantId: 'Stellenbosch', activeUsers: 14, apiCalls: 840 },
  { tenantId: 'Drakenstein', activeUsers: 8, apiCalls: 310 },
  { tenantId: 'Overstrand', activeUsers: 5, apiCalls: 120 },
];

export const TenantUsageChart: React.FC = () => {
  const data = useMemo(() => mockData, []);

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      className="p-5 rounded-xl bg-surface-50 border border-surface-200 shadow-md space-y-4"
    >
      <div className="flex items-center gap-2 pb-3 border-b border-surface-200">
        <Activity className="w-5 h-5 text-primary-500" />
        <div>
           <h2 className="font-semibold text-sm text-surface-900">Tenant Usage Telemetry</h2>
           <p className="text-[10px] text-surface-500">Cross-tenant resource utilization over last 7 days.</p>
        </div>
      </div>

      <AccessibleChartContainer
        label="Tenant usage telemetry bar chart"
        summary={`Compares API interactions and active users across ${data.length} tenants over the last 7 days.`}
        tableData={{
          caption: 'Tenant usage telemetry (last 7 days)',
          headers: ['Tenant', 'API Interactions', 'Active Users'],
          rows: data.map((row) => [row.tenantId, row.apiCalls, row.activeUsers]),
        }}
        className="h-64 w-full"
      >
        <ResponsiveContainer width="100%" height={256} minWidth={100} minHeight={200}>
          <BarChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-default)" opacity={0.3} />
            <XAxis 
              dataKey="tenantId" 
              tick={{ fontSize: 10, fill: 'var(--fg-secondary)' }} 
              axisLine={false} 
              tickLine={false} 
            />
            <YAxis 
              tick={{ fontSize: 10, fill: 'var(--fg-secondary)' }} 
              axisLine={false} 
              tickLine={false} 
            />
            <Tooltip 
              cursor={{ fill: 'var(--bg-muted)', fillOpacity: 0.4 }} 
              contentStyle={{ backgroundColor: 'var(--bg-elevated)', border: '1px solid var(--border-default)', borderRadius: '8px', fontSize: '11px', color: 'var(--fg-primary)' }}
              itemStyle={{ color: 'var(--fg-primary)' }}
              labelStyle={{ color: 'var(--fg-secondary)' }}
            />
            <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} />
            <Bar dataKey="apiCalls" name="API Interactions" fill="var(--color-primary-500)" radius={[4, 4, 0, 0]} />
            <Bar dataKey="activeUsers" name="Active Users" fill="var(--state-success)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </AccessibleChartContainer>
    </motion.div>
  );
};
