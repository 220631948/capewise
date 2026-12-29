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
 *   - 2026-12-26 WCAG 1.4.10: Added flex-wrap, min-w-0, shrink-0 on status icons,
 *     and responsive max-w-full endpoint truncation so rows, badges, and Retry
 *     button reflow cleanly at 320px width and under SC 1.4.12 text spacing.
 *   - 2026-12-28 WCAG 1.4.12 / 1.4.4: Replaced single-line endpoint URL truncation
 *     and hover-only title attribute with whitespace-normal break-all so full
 *     ArcGIS REST endpoint URLs wrap cleanly without clipping.
 *   - Display-only; state is owned by the connection health context
 *
 * AI AGENT NOTES:
 *   - Retry button calls checkAllServices; do not duplicate state locally
 * ============================================================
 */
import React from 'react';
import { useConnectionHealth } from '@/contexts/ConnectionHealthContext';
import { Activity, AlertTriangle, CheckCircle2, XCircle, Clock, RefreshCw } from 'lucide-react';
import { Badge } from './Badge';
import { Button } from './Button';

export const ConnectionDashboard: React.FC = () => {
   const { services, checkAllServices } = useConnectionHealth();

   return (
      <div className="bg-elevated border border-border-default rounded-lg shadow-sm overflow-hidden mb-8">
         <div className="bg-elevated border-b border-border-default p-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-fg-primary flex items-center gap-2">
               <Activity className="h-4 w-4 text-fg-secondary shrink-0" />
               Live System Diagnostics
            </h2>
            <Button variant="outline" size="sm" onClick={checkAllServices} className="min-h-8 h-auto py-1 text-xs max-w-full">
               <RefreshCw className="h-3 w-3 mr-1.5 shrink-0" /> Retry Connections
            </Button>
         </div>
         <div className="divide-y divide-border-default">
            {services.map(service => {
               const badgeLabel =
                  service.status === 'offline'
                     ? service.errorMessage
                        ? `OFFLINE (${service.errorMessage})`
                        : 'OFFLINE'
                     : service.status === 'degraded'
                       ? service.errorMessage
                          ? `DEGRADED (${service.errorMessage})`
                          : 'DEGRADED'
                       : service.status;

               return (
                  <div key={service.id} className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-muted/50 transition-colors">
                     <div className="flex items-center gap-4 min-w-0 flex-1">
                        {service.status === 'operational' ? (
                           <CheckCircle2 className="h-5 w-5 text-state-success shrink-0" />
                        ) : service.status === 'offline' ? (
                           <XCircle className="h-5 w-5 text-state-error shrink-0" />
                        ) : service.status === 'degraded' ? (
                           <AlertTriangle className="h-5 w-5 text-state-warning shrink-0" />
                        ) : (
                           <RefreshCw className="h-5 w-5 text-state-warning animate-spin shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                           <p className="text-sm font-medium text-fg-primary break-words">
                              {service.name}
                           </p>
                           <p className="text-xs text-fg-secondary font-mono mt-0.5 whitespace-normal break-all">
                              {service.endpoint}
                           </p>
                           {(service.status === 'offline' || service.status === 'degraded') && service.errorMessage && (
                              <p
                                 className={`text-xs mt-1 break-words ${
                                    service.status === 'offline' ? 'text-state-error' : 'text-state-warning'
                                 }`}
                              >
                                 {service.errorMessage}
                              </p>
                           )}
                        </div>
                     </div>
                     <div className="text-right flex flex-col items-end gap-1 max-w-full min-w-0">
                        <Badge
                           variant={
                              service.status === 'operational'
                                 ? 'success'
                                 : service.status === 'offline'
                                 ? 'destructive'
                                 : 'warning'
                           }
                           className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 max-w-full whitespace-normal break-words text-left"
                        >
                           {badgeLabel}
                        </Badge>
                        {service.lastChecked && (
                           <span className="text-[10px] text-fg-secondary flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {service.lastChecked.toLocaleTimeString()}
                           </span>
                        )}
                     </div>
                  </div>
               );
            })}
         </div>
      </div>
   );
};
