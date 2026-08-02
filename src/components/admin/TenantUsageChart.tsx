import React, { useMemo } from 'react';
import { 
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend 
} from 'recharts';
import { motion } from 'motion/react';
import { Activity } from 'lucide-react';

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
      className="p-5 rounded-xl bg-white dark:bg-zinc-950 border border-surface-200 dark:border-zinc-900 shadow-md space-y-4"
    >
      <div className="flex items-center gap-2 pb-3 border-b border-surface-200 dark:border-zinc-900">
        <Activity className="w-5 h-5 text-indigo-500" />
        <div>
           <h3 className="font-semibold text-sm text-surface-900 dark:text-white">Tenant Usage Telemetry</h3>
           <p className="text-[10px] text-surface-500">Cross-tenant resource utilization over last 7 days.</p>
        </div>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#3f3f46" opacity={0.3} />
            <XAxis 
              dataKey="tenantId" 
              tick={{ fontSize: 10, fill: '#71717a' }} 
              axisLine={false} 
              tickLine={false} 
            />
            <YAxis 
              tick={{ fontSize: 10, fill: '#71717a' }} 
              axisLine={false} 
              tickLine={false} 
            />
            <Tooltip 
              cursor={{ fill: 'rgba(255,255,255,0.05)' }} 
              contentStyle={{ backgroundColor: '#18181b', border: '1px solid #27272a', borderRadius: '8px', fontSize: '11px', color: '#fff' }}
              itemStyle={{ color: '#fff' }}
            />
            <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} />
            <Bar dataKey="apiCalls" name="API Interactions" fill="#4f46e5" radius={[4, 4, 0, 0]} />
            <Bar dataKey="activeUsers" name="Active Users" fill="#10b981" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </motion.div>
  );
};
