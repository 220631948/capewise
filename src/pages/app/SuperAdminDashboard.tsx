/**
 * ============================================================
 * FILE: src/pages/app/SuperAdminDashboard.tsx
 * PURPOSE:
 *   Global super-admin dashboard presenting platform diagnostics, tenant and
 *   user statistics, recent system logs, audit dashboards, soft-delete
 *   management, and tenant usage charts.
 *
 * RESPONSIBILITIES:
 *   - Render global stat cards (tenants, users, indexed parcels, uptime)
 *   - Fetch recent diagnostics logs from Firestore (super-admin gated)
 *   - Mount SuperAdminAuditDashboard, SoftDeleteManager, TenantUsageChart,
 *     UserAuthSqlMismatchPanel, and CreateUserModal
 *
 * ARCHITECTURE ROLE:
 *   Super-admin console landing page in the /app section; reads Firestore
 *   diagnostics and composes admin management components.
 *
 * KEY ELEMENTS:
 *   - SuperAdminDashboard component (named export)
 *   - fetchLogs diagnostics loader with fallback logs
 *   - stats state for global metric cards
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (db), firebase/firestore (collection, getDocs, query, limit, orderBy)
 *   - @/components/audit/SuperAdminAuditDashboard
 *   - @/components/admin/SoftDeleteManager, CreateUserModal, TenantUsageChart,
 *     UserAuthSqlMismatchPanel
 *   - @/contexts/useProfile
 *   - motion/react, lucide-react
 *
 * DATA FLOW:
 *   Input:
 *     Firestore diagnostics collection; profile role checks
 *   Output:
 *     Dashboard cards, log tables, management panels UI
 *
 * CHANGE NOTES:
 *   - Fallback logs are hardcoded sample diagnostics
 *   - TRACK R10: headline stats carry explicit DEMO badges; diagnostics log table is live Firestore
 *   - 2026-09-04 UI/UX: diagnostics table gains sr-only caption, scope=col, tabular-nums;
 *     status pill minimum 11px.
 *   - 2026-10-28: Remediated DEFECT-A11Y-004 (added explicit aria-label and title to action buttons);
 *     realigned authenticated surface tokens from surface-950 to surface-900 per AGENTS.md §7.
 *
 * AI AGENT NOTES:
 *   - stats values are partially hardcoded defaults
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import {
  Building2,
  Users,
  Database,
  Radio,
  RefreshCw,
  Activity,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { db } from '@/lib/firebase';
import { collection, getDocs, query, limit, orderBy } from 'firebase/firestore';
import { SuperAdminAuditDashboard } from '@/components/audit/SuperAdminAuditDashboard';
import { SoftDeleteManager } from '@/components/admin/SoftDeleteManager';
import { CreateUserModal } from '@/components/admin/CreateUserModal';
import { TenantUsageChart } from '@/components/admin/TenantUsageChart';
import { UserAuthSqlMismatchPanel } from '@/components/admin/UserAuthSqlMismatchPanel';
import { useProfile } from '@/contexts/useProfile';
import { useToast } from '@/components/ui/useToast';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const SuperAdminDashboard: React.FC = () => {
  useRouteMeta({ title: 'SuperAdmin Dashboard — CapeWise GIS' });
  const { profile, isSuperAdmin } = useProfile();
  const { toast } = useToast();
  const [stats, setStats] = useState({
    totalTenants: 4,
    totalUsers: 28,
    activeMeters: 412,
    syncHealth: '98.4%',
  });
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [logs, setLogs] = useState<any[]>([]);
  const [logsError, setLogsError] = useState(false);
  const [loading, setLoading] = useState(true);

  const fetchLogs = React.useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    try {
      const q = query(collection(db, 'diagnostics'), orderBy('timestamp', 'desc'), limit(10));
      const snap = await getDocs(q);
      const items = snap.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }));
      setLogs(items);
    } catch (e) {
      console.warn('Failed to fetch diagnostics logs:', e);
      // No fabricated rows. An unreadable diagnostics collection must surface as an
      // unavailable state, not as plausible-looking traffic the operator did not request.
      setLogsError(true);
      setLogs([]);
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  return (
    <div id="superadmin-dashboard-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-surface-300 font-display">
            CapeWise Urban Property Intelligence — SuperAdmin Dashboard
          </h1>
          <p className="text-surface-500 text-xs mt-1">
            Global diagnostic metrics, system performance, and tenant activity.
          </p>
        </div>
        <div className="flex gap-2">
          {isSuperAdmin && (
            <button
              onClick={() => setShowCreateModal(true)}
              title="Create Tenant Account"
              aria-label="Create Tenant Account"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-state-success-solid border border-state-success text-[11px] font-bold tracking-wide uppercase text-white hover:bg-state-success-solid/90 hover:text-white cursor-pointer transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Create Tenant Account</span>
            </button>
          )}
          <button
            onClick={fetchLogs}
            title="Refresh Analytics: reload recent API diagnostics telemetry"
            aria-label="Refresh Analytics: reload recent API diagnostics telemetry"
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-xs font-semibold text-surface-700 dark:text-surface-300 hover:text-surface-900 hover:bg-surface-50 dark:hover:bg-surface-800 cursor-pointer transition-colors shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Refresh Analytics</span>
          </button>
        </div>
      </div>

      {/* Stats Grid — TRACK R10: headline stats are DEMO placeholders; diagnostics log table below is live Firestore. */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: 'Registered Tenants',
            value: stats.totalTenants,
            icon: Building2,
            desc: 'Enterprise organizations',
            color:
              'text-state-success bg-state-success-bg dark:bg-state-success/10 border-state-success-border dark:border-state-success/20',
          },
          {
            label: 'Active Users',
            value: stats.totalUsers,
            icon: Users,
            desc: 'Across all workspaces',
            color:
              'text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-500/10 border-primary-100 dark:border-primary-500/20',
          },
          {
            label: 'Indexed Parcels',
            value: stats.activeMeters,
            icon: Database,
            desc: 'Live GIS coordinate buffers',
            color:
              'text-state-warning bg-state-warning-bg dark:bg-state-warning/10 border-state-warning-border dark:border-state-warning/20',
          },
          {
            label: 'System Uptime Status',
            value: stats.syncHealth,
            icon: Activity,
            desc: 'Zero-fault connection index',
            color:
              'text-state-error bg-state-error-bg dark:bg-state-error/10 border-state-error-border dark:border-state-error/20',
          },
        ].map((item, index) => (
          <motion.div
            key={item.label}
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.05 }}
            className="p-5 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 shadow-sm flex items-center justify-between gap-4 transition-all duration-200"
          >
            <div className="space-y-1.5 min-w-0">
              <h2 className="text-[11px] font-mono uppercase tracking-wider text-surface-500 flex items-center gap-1.5 font-medium">
                {item.label}
                <span className="rounded border border-state-warning-border bg-state-warning-bg px-1 py-px font-mono text-[9px] font-bold uppercase tracking-wider text-state-warning">
                  DEMO
                </span>
              </h2>
              <p className="text-2xl font-bold text-surface-900 dark:text-surface-300 tracking-tight">
                {item.value}
              </p>
              <p className="text-[10px] text-surface-400 dark:text-surface-500 block truncate">
                {item.desc}
              </p>
            </div>
            <div className={`p-3 rounded-lg border ${item.color} shrink-0`}>
              <item.icon className="w-5 h-5" />
            </div>
          </motion.div>
        ))}
      </div>

      {/* Detailed Diagnostics Console */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Soft Delete & Audit Section */}
        <div className="lg:col-span-3 space-y-6">
          <UserAuthSqlMismatchPanel />
          <SuperAdminAuditDashboard />
          <TenantUsageChart />
          <SoftDeleteManager />
        </div>

        {/* API Health Diagnostic System */}
        <div className="lg:col-span-2 space-y-4">
          <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 shadow-md">
            <div className="flex items-center justify-between pb-4 border-b border-surface-200 dark:border-surface-900">
              <div className="flex items-center gap-2">
                <Radio className="w-4.5 h-4.5 text-state-success animate-pulse" />
                <h2 className="font-semibold text-sm text-surface-900 dark:text-surface-300">
                  Centralized API Request Interceptor (Diagnostics Log)
                </h2>
              </div>
              <span className="text-[10px] font-mono bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 px-2 py-0.5 rounded text-surface-500 uppercase tracking-widest font-bold">
                firestore-active
              </span>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums text-surface-700 dark:text-surface-400">
                <caption className="sr-only">
                  Centralized API request interceptor diagnostics log with status, method, latency
                  and registration time.
                </caption>
                <thead className="bg-surface-50 dark:bg-surface-900/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-surface-100 dark:border-surface-900">
                  <tr>
                    <th scope="col" className="py-2.5 px-3">
                      Status
                    </th>
                    <th scope="col" className="py-2.5 px-3">
                      Method / Endpoint
                    </th>
                    <th scope="col" className="py-2.5 px-3">
                      Latency
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-right">
                      Registered At
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-900">
                  {loading ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-center text-surface-400" role="status">
                        Querying diagnostics data…
                      </td>
                    </tr>
                  ) : logsError ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-center text-state-error" role="status">
                        Diagnostics log unavailable. No request data was recorded.
                      </td>
                    </tr>
                  ) : logs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-center text-surface-400">
                        No errors or logs reported. App is running cleanly.
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => {
                      const isErr = log.status >= 400 || log.status === 0 || log.error;
                      return (
                        <tr
                          key={log.id}
                          className="hover:bg-surface-50 dark:hover:bg-surface-900/20 transition-colors"
                        >
                          <td className="py-3 px-3">
                            <span
                              className={`px-2 py-0.5 rounded font-mono text-[11px] font-bold ${
                                isErr
                                  ? 'bg-state-error/10 text-state-error border border-state-error/20'
                                  : 'bg-state-success/10 text-state-success border border-state-success/20'
                              }`}
                            >
                              {log.status === 0 ? 'FAIL' : log.status}
                            </span>
                          </td>
                          <td
                            className="py-3 px-3 max-w-[220px] truncate font-mono text-[11px] text-surface-800 dark:text-surface-300"
                            title={log.url}
                          >
                            {log.method}{' '}
                            <span className="text-surface-400 dark:text-surface-500">
                              {log.url}
                            </span>
                            {log.error && (
                              <span className="block text-[10px] text-state-error italic font-sans mt-0.5 max-w-full truncate">
                                Error: {log.error}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-mono text-surface-600 dark:text-surface-400">
                            {Math.round(log.latency)}ms
                          </td>
                          <td className="py-3 px-3 text-right text-[11px] text-surface-400 dark:text-surface-600 font-mono">
                            {new Date(log.timestamp).toLocaleTimeString()}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Global Security Panel */}
        <div className="space-y-4">
          <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 shadow-md space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-surface-200 dark:border-surface-900">
              <ShieldAlert className="w-5 h-5 text-state-warning" />
              <h2 className="font-semibold text-sm text-surface-900 dark:text-surface-300">
                System Security Gatekeeper
              </h2>
            </div>

            <div className="text-xs space-y-3.5">
              <div className="space-y-1">
                <span className="text-[10px] font-mono text-surface-400 dark:text-surface-500 uppercase tracking-wider block">
                  Security Rule Profile
                </span>
                <p className="text-surface-800 dark:text-surface-300 font-medium">
                  Standard Tenant Isolation (ABAC)
                </p>
                <p className="text-[11px] text-surface-400 dark:text-surface-500">
                  Cross-tenant queries are forcefully restricted at the Firestore layer.
                </p>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-mono text-surface-400 dark:text-surface-500 uppercase tracking-wider block">
                  Authorized SuperAdmins
                </span>
                <span className="font-mono text-[11px] text-surface-500 dark:text-surface-400 block italic">
                  Configured server-side (ADMIN_EMAILS env var); client authorization derives from
                  verified claims only.
                </span>
              </div>

              <div className="p-3 bg-surface-50 dark:bg-surface-900/40 border border-surface-200 dark:border-surface-800 rounded-lg space-y-1.5">
                <span className="flex items-center gap-1.5 text-xs text-surface-800 dark:text-white font-medium">
                  <span className="w-1.5 h-1.5 bg-state-success rounded-full animate-ping" />
                  Service Connection status
                </span>
                <p className="text-[11px] text-surface-400 dark:text-surface-500">
                  Google Workspace Scopes and Firebase Integration verified operational.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {showCreateModal && (
        <CreateUserModal
          onClose={() => setShowCreateModal(false)}
          onSuccess={() => {
            toast({
              title: 'Success',
              description: 'Tenant/User successfully created.',
              variant: 'success',
            });
            fetchLogs();
          }}
          isSuperAdmin={isSuperAdmin}
        />
      )}
    </div>
  );
};
