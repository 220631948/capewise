/**
 * ============================================================
 * FILE: src/components/audit/SuperAdminAuditDashboard.tsx
 * PURPOSE:
 *   Platform-wide audit dashboard reserved for super_admin users.
 *   Reads the latest 100 platform audit entries and aggregates them by
 *   action type so platform operators can spot sensitive activity
 *   (impersonations, deletions, privilege changes) across all tenants.
 *
 * RESPONSIBILITIES:
 *   - Query /platform/auditLogs/entries ordered by timestamp desc
 *     (limit 100)
 *   - Aggregate counts by log.action and render a Recharts bar chart
 *   - Render the most recent raw entries below the chart
 *   - Gate rendering on the isSuperAdmin role (returns null otherwise)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by SuperAdminDashboard.tsx as the operational audit
 *   surface. Distinct from AuditTrail.tsx, which is tenant-scoped.
 *
 * KEY ELEMENTS:
 *   - SuperAdminAuditDashboard (default component)
 *   - Firestore collection: /platform/auditLogs/entries
 *   - Recharts BarChart fed by action-count aggregations
 *
 * DEPENDENCIES:
 *   - db from '@/lib/firebase'
 *   - useProfile for isSuperAdmin
 *   - Recharts (BarChart, Bar, XAxis, YAxis, Tooltip)
 *   - Card, lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     Authenticated super_admin profile.
 *   Output:
 *     Fetches platform audit docs; derives action counts for the chart;
 *     renders the trailing event list. No writes.
 *
 * CHANGE NOTES:
 *   - Chart keys off the audit entry 'action' field; unknown actions fall
 *     into an 'Other' bucket.
 *   - 100-doc cap means the chart reflects only recent activity.
 *   - 2026-12-25: Migrated deprecated Recharts Cell usage to Rectangle shape prop.
 *
 * AI AGENT NOTES:
 *   - This is a domain-global surface; keep it locked to super_admin.
 *   - Do not widen the query to tenant collections from this component.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { db } from '@/lib/firebase';
import { collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
import { useProfile } from '@/contexts/useProfile';
import { Loader2, ServerCrash, Terminal, Globe, Calendar, Activity } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';

// Since Recharts is requested typically via recharts library context
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Rectangle,
  type BarShapeProps,
} from 'recharts';

export const renderAuditEventBarShape = (props: BarShapeProps) => {
  const eventName = typeof props.payload?.name === 'string' ? props.payload.name : '';
  const fill = eventName.includes('delete') || eventName.includes('quota') ? '#ef4444' : '#6366f1';
  return <Rectangle {...props} fill={fill} />;
};

export const SuperAdminAuditDashboard = () => {
  const { isSuperAdmin } = useProfile();
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [chartData, setChartData] = useState<any[]>([]);

  useEffect(() => {
    let isMounted = true;
    async function loadGlobalLogs() {
      if (!isSuperAdmin) return;
      setLoading(true);
      try {
        const logsRef = collection(db, 'platform', 'auditLogs', 'entries');
        const q = query(logsRef, orderBy('timestamp', 'desc'), limit(100));
        const snap = await getDocs(q);
        if (isMounted) {
          const fetched: any[] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          setLogs(fetched);

          // Aggregate for chart
          const counts: Record<string, number> = {};
          fetched.forEach((log) => {
            const action = log.action || 'unknown';
            counts[action] = (counts[action] || 0) + 1;
          });
          const mappedChart = Object.keys(counts).map((key) => ({
            name: key.replace(/_/g, ' '),
            count: counts[key],
          }));
          setChartData(mappedChart);
        }
      } catch (err) {
        console.warn('[SuperAdminAuditDashboard] Failed to load platform logs', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    loadGlobalLogs();
    return () => {
      isMounted = false;
    };
  }, [isSuperAdmin]);

  if (!isSuperAdmin) return null;

  return (
    <div className="space-y-6">
      {/* Analytics Chart Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="bg-surface-900 border-surface-800 lg:col-span-2 shadow-xl">
          <CardHeader className="border-b border-surface-800 bg-surface-900 px-6 py-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-primary-500/10 border border-primary-500/20 flex items-center justify-center">
                <Activity className="w-5 h-5 text-primary-400" />
              </div>
              <div>
                <CardTitle className="text-white text-base">Global Event Analytics</CardTitle>
                <p className="text-xs text-surface-400 font-mono">
                  Cross-tenant frequency distribution
                </p>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-6 h-64">
            {loading ? (
              <div className="w-full h-full flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
              </div>
            ) : chartData.length > 0 ? (
              <AccessibleChartContainer
                label="Global event analytics bar chart"
                summary={`Cross-tenant frequency distribution across ${chartData.length} event types.`}
                tableData={{
                  caption: 'Global audit event frequency distribution',
                  headers: ['Event Type', 'Count'],
                  rows: chartData.map((entry) => [entry.name, entry.count]),
                }}
              >
                <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
                  <BarChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 9, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#64748B' }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <RechartsTooltip
                      cursor={{ fill: '#1E293B' }}
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: '1px solid #1E293B',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#fff',
                      }}
                    />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} shape={renderAuditEventBarShape} />
                  </BarChart>
                </ResponsiveContainer>
              </AccessibleChartContainer>
            ) : (
              <div className="w-full h-full flex items-center justify-center text-surface-500 text-xs">
                No chart data to display
              </div>
            )}
          </CardContent>
        </Card>

        {/* Global Stats Summary */}
        <Card className="bg-surface-900 border-surface-800 shadow-xl flex flex-col">
          <CardHeader className="border-b border-surface-800 bg-surface-900 px-6 py-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-state-error/10 border border-state-error/20 flex items-center justify-center">
                <ServerCrash className="w-5 h-5 text-state-error" />
              </div>
              <div>
                <CardTitle className="text-white text-base">Key Metrics</CardTitle>
                <p className="text-xs text-surface-400 font-mono">Platform integrity health</p>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-6 flex-1 flex flex-col justify-center gap-6">
            <div className="flex items-center justify-between">
              <span className="text-xs text-surface-400 font-medium font-sans">
                Total Tracked Events
              </span>
              <span className="text-xl font-bold text-white font-mono">{logs.length}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-surface-400 font-medium font-sans">
                Active Impersonations
              </span>
              <span className="text-xl font-bold text-state-warning font-mono">
                {logs.filter((l) => l.action === 'impersonation_start').length -
                  logs.filter((l) => l.action === 'impersonation_end').length}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-surface-400 font-medium font-sans">User Deletions</span>
              <span className="text-xl font-bold text-state-error font-mono">
                {logs.filter((l) => l.action === 'user_soft_deleted').length}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Unified Multi-Tenant Log View */}
      <Card className="bg-surface-900 border-surface-800 text-surface-200">
        <CardHeader className="border-b border-surface-800 bg-surface-900 px-6 py-4 flex flex-row items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-surface-800 border border-surface-700 flex items-center justify-center">
              <Terminal className="w-5 h-5 text-surface-300" />
            </div>
            <div>
              <CardTitle className="text-white text-base">Terminal Log Feed</CardTitle>
              <p className="text-xs text-surface-400 font-mono">Raw global event stream</p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0 max-h-96 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="w-6 h-6 animate-spin text-surface-500" />
            </div>
          ) : logs.length === 0 ? (
            <div className="text-center py-10 bg-surface-800/20 border-b border-surface-800">
              <Globe className="w-6 h-6 text-surface-600 mx-auto mb-2" />
              <p className="text-sm font-medium text-surface-400">Platform is quiet.</p>
            </div>
          ) : (
            <div className="divide-y divide-surface-800/50 flex flex-col">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="p-4 hover:bg-surface-800/30 transition-colors flex flex-col sm:flex-row gap-4 sm:items-center justify-between"
                >
                  {/* Left block */}
                  <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-sm border ${log.action?.includes('delete') ? 'bg-state-error/10 border-state-error/20 text-state-error' : 'bg-primary-500/10 border-primary-500/20 text-primary-400'}`}
                      >
                        {log.action}
                      </span>
                      <span className="text-[10px] text-surface-400 flex items-center gap-1 font-mono">
                        <Calendar className="w-3 h-3" />
                        {log.timestamp?.toDate
                          ? log.timestamp.toDate().toLocaleString()
                          : new Date().toLocaleString()}
                      </span>
                    </div>
                    <span className="text-xs text-surface-300 truncate">
                      Actor <strong className="text-white">{log.actorEmail}</strong> [
                      {log.actorRole}] performed operation on{' '}
                      <strong>{log.targetTenant || 'PLATFORM'}</strong>
                    </span>
                  </div>

                  {/* Right block / details */}
                  <div className="flex flex-col gap-1 shrink-0 w-full sm:w-1/3">
                    <span className="text-[10px] uppercase font-mono text-surface-500">
                      Target ID: {log.targetId || 'N/A'}
                    </span>
                    {log.justification && (
                      <span className="text-[10px] font-mono text-state-warning bg-state-warning-bg border border-state-warning-border px-2 py-1 rounded truncate">
                        Note: {log.justification}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
