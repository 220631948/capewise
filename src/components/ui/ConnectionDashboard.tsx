/**
 * ============================================================
 * FILE: src/components/ui/ConnectionDashboard.tsx
 * PURPOSE:
 *   Live system diagnostics panel that renders the health/status of
 *   each connected external GIS service and lets the user re-run
 *   connection checks.
 *
 * RESPONSIBILITIES:
 *   - Read service statuses from the connection health context
 *   - Render per-service rows with operational/offline/checking states
 *   - Trigger checkAllServices via a retry button
 *
 * ARCHITECTURE ROLE:
 *   Status surface for the data-source layer; visualizes state owned by
 *   ConnectionHealthContext.
 *
 * KEY ELEMENTS:
 *   - ConnectionDashboard component
 *
 * DEPENDENCIES:
 *   - @/contexts/ConnectionHealthContext (useConnectionHealth)
 *   - lucide-react (Activity, CheckCircle2, XCircle, Clock, RefreshCw)
 *   - ./Button
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     services + checkAllServices from useConnectionHealth()
 *   Output:
 *     Rendered diagnostics card with per-service status badges
 *
 * CHANGE NOTES:
 *   - 2026-10-07 WCAG: Retry button got `dark:text-surface-700`; inside the
 *     PublicLayout non-root `.dark` scope surface tokens resolve to light
 *     values, so the inherited `dark:text-surface-200` landed ~1.17:1 on the
 *     `bg-surface-50` card header. Hover stays readable via existing
 *     `dark:hover:bg-surface-800` + `dark:hover:text-white`.
 *   - Display-only; state is owned by the connection health context
 *
 * AI AGENT NOTES:
 *   - Retry button calls checkAllServices; do not duplicate state locally
 * ============================================================
 */
import React from 'react';
import { useConnectionHealth } from '@/contexts/ConnectionHealthContext';
import { Activity, CheckCircle2, XCircle, Clock, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from './Button';

export const ConnectionDashboard: React.FC = () => {
   const { services, checkAllServices } = useConnectionHealth();

   return (
      <div className="bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-lg shadow-sm overflow-hidden mb-8">
         <div className="bg-surface-50 dark:bg-surface-900 border-b border-surface-200 dark:border-surface-800 p-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-surface-900 dark:text-surface-50 flex items-center gap-2">
               <Activity className="h-4 w-4 text-surface-500 dark:text-surface-400" />
               Live System Diagnostics
            </h2>
            <Button variant="outline" size="sm" onClick={checkAllServices} className="h-8 text-xs">
               <RefreshCw className="h-3 w-3 mr-1.5" /> Retry Connections
            </Button>
         </div>
         <div className="divide-y divide-surface-100 dark:divide-surface-800">
            {services.map(service => (
               <div key={service.id} className="p-4 flex items-center justify-between hover:bg-surface-100 dark:hover:bg-surface-800/60 transition-colors">
                  <div className="flex items-center gap-4">
                     {service.status === 'operational' ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                     ) : service.status === 'offline' ? (
                        <XCircle className="h-5 w-5 text-rose-500" />
                     ) : (
                        <RefreshCw className="h-5 w-5 text-amber-500 animate-spin" />
                     )}
                     <div>
                        <p className="text-sm font-medium text-surface-900 dark:text-surface-50">
                           {service.name}
                        </p>
                        <p className="text-xs text-surface-500 dark:text-surface-400 font-mono mt-0.5 truncate max-w-[280px] sm:max-w-md">
                           {service.endpoint}
                        </p>
                     </div>
                  </div>
                  <div className="text-right flex flex-col items-end gap-1">
                     <span className={cn(
                        "text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full inline-flex",
                        service.status === 'operational' ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" :
                        service.status === 'offline' ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300" :
                        "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                     )}>
                        {service.status === 'offline' && service.errorMessage ? `OFFLINE (${service.errorMessage})` : service.status}
                     </span>
                     {service.lastChecked && (
                        <span className="text-[10px] text-surface-600 dark:text-surface-300 flex items-center gap-1">
                           <Clock className="h-3 w-3" />
                           {service.lastChecked.toLocaleTimeString()}
                        </span>
                     )}
                  </div>
               </div>
            ))}
         </div>
      </div>
   );
};
