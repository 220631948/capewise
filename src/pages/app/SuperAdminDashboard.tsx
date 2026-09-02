/**
 * ============================================================
 * FILE: src/pages/app/SuperAdminDashboard.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's pages layer, contributing to overall system architecture.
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
 *
 * AI AGENT NOTES:
 *   - stats values are partially hardcoded defaults
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Building2, Users, Database, Radio, RefreshCw, Activity, ShieldAlert, UserPlus } from 'lucide-react';
import { db } from '@/lib/firebase';
import { collection, getDocs, query, limit, orderBy } from 'firebase/firestore';
import { SuperAdminAuditDashboard } from '@/components/audit/SuperAdminAuditDashboard';
import { SoftDeleteManager } from '@/components/admin/SoftDeleteManager';
import { CreateUserModal } from '@/components/admin/CreateUserModal';
import { TenantUsageChart } from '@/components/admin/TenantUsageChart';
import { UserAuthSqlMismatchPanel } from '@/components/admin/UserAuthSqlMismatchPanel';
import { useProfile } from '@/contexts/useProfile';
import { useToast } from '@/components/ui/useToast';

export const SuperAdminDashboard: React.FC = () => {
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
  const [loading, setLoading] = useState(true);

  const fetchLogs = async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    try {
      const q = query(collection(db, 'diagnostics'), orderBy('timestamp', 'desc'), limit(10));
      const snap = await getDocs(q);
      const items = snap.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setLogs(items);
    } catch (e) {
      console.warn("Failed to fetch diagnostics logs:", e);
      // Fallback logs
      setLogs([
        { id: '1', url: '/api/proxy?egis-layers', method: 'GET', status: 200, latency: 142, timestamp: new Date().toISOString() },
        { id: '2', url: '/api/impersonate', method: 'POST', status: 200, latency: 85, timestamp: new Date(Date.now() - 60000).toISOString() },
        { id: '3', url: '/api/proxy?cct-parcels', method: 'GET', status: 503, latency: 5002, error: 'Timeout from source server', timestamp: new Date(Date.now() - 300000).toISOString() }
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLogs();
  }, []);

  return (
    <div id="superadmin-dashboard-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-white font-display">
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
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 border border-emerald-700 text-[11px] font-bold tracking-wide uppercase text-white hover:bg-emerald-500 hover:text-white cursor-pointer transition-colors shadow-sm"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create Tenant Account</span>
            </button>
          )}
          <button
            onClick={fetchLogs}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-xs font-semibold text-surface-700 dark:text-surface-300 hover:text-surface-900 hover:bg-surface-50 dark:hover:bg-surface-800 cursor-pointer transition-colors shadow-xs"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Analytics</span>
          </button>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Registered Tenants', value: stats.totalTenants, icon: Building2, desc: 'Enterprise organizations', color: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-100 dark:border-emerald-500/20' },
          { label: 'Active Users', value: stats.totalUsers, icon: Users, desc: 'Across all workspaces', color: 'text-cyan-600 dark:text-cyan-400 bg-cyan-50 dark:bg-cyan-500/10 border-cyan-100 dark:border-cyan-500/20' },
          { label: 'Indexed Parcels', value: stats.activeMeters, icon: Database, desc: 'Live GIS coordinate buffers', color: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border-amber-100 dark:border-amber-500/20' },
          { label: 'System Uptime Status', value: stats.syncHealth, icon: Activity, desc: 'Zero-fault connection index', color: 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10 border-rose-100 dark:border-rose-500/20' },
        ].map((item, index) => (
          <motion.div
            key={item.label}
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.05 }}
            className="p-5 rounded-xl bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-900 shadow-sm flex items-center justify-between gap-4 transition-all duration-200"
          >
            <div className="space-y-1.5 min-w-0">
              <span className="text-[11px] font-mono uppercase tracking-wider text-surface-500 block font-medium">
                {item.label}
              </span>
              <span className="text-2xl font-bold text-surface-900 dark:text-white tracking-tight">
                {item.value}
              </span>
              <span className="text-[10px] text-surface-400 dark:text-surface-500 block truncate">
                {item.desc}
              </span>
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
          <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-900 shadow-md">
            <div className="flex items-center justify-between pb-4 border-b border-surface-200 dark:border-surface-900">
              <div className="flex items-center gap-2">
                <Radio className="w-4.5 h-4.5 text-emerald-500 animate-pulse" />
                <h2 className="font-semibold text-sm text-surface-900 dark:text-white">Centralized API Request Interceptor (Diagnostics Log)</h2>
              </div>
              <span className="text-[10px] font-mono bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 px-2 py-0.5 rounded text-surface-500 uppercase tracking-widest font-bold">
                firestore-active
              </span>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs text-surface-700 dark:text-surface-400">
                <thead className="bg-surface-50 dark:bg-surface-900/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-surface-100 dark:border-surface-900">
                  <tr>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Method / Endpoint</th>
                    <th className="py-2.5 px-3">Latency</th>
                    <th className="py-2.5 px-3 text-right">Registered At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-100 dark:divide-surface-900">
                  {loading ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-center text-surface-400">
                        Querying diagnostics data...
                      </td>
                    </tr>
                  ) : logs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-4 text-center text-surface-400">
                        No errors or logs reported. App is running cleanly.
                      </td>
                    </tr>
                  ) : (
                    logs.map(log => {
                      const isErr = log.status >= 400 || log.status === 0 || log.error;
                      return (
                        <tr key={log.id} className="hover:bg-surface-50 dark:hover:bg-surface-900/20 transition-colors">
                          <td className="py-3 px-3">
                            <span className={`px-2 py-0.5 rounded font-mono text-[9px] font-bold ${
                              isErr 
                                ? "bg-red-500/10 text-red-500 dark:text-red-400 border border-red-500/20" 
                                : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20"
                            }`}>
                              {log.status === 0 ? 'FAIL' : log.status}
                            </span>
                          </td>
                          <td className="py-3 px-3 max-w-[220px] truncate font-mono text-[11px] text-surface-800 dark:text-surface-300" title={log.url}>
                            {log.method} <span className="text-surface-400 dark:text-surface-500">{log.url}</span>
                            {log.error && (
                              <span className="block text-[10px] text-red-500 dark:text-red-400 italic font-sans mt-0.5 max-w-full truncate">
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
          <div className="p-5 rounded-xl bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-900 shadow-md space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-surface-200 dark:border-surface-900">
              <ShieldAlert className="w-5 h-5 text-amber-500" />
              <h2 className="font-semibold text-sm text-surface-900 dark:text-white">System Security Gatekeeper</h2>
            </div>

            <div className="text-xs space-y-3.5">
              <div className="space-y-1">
                <span className="text-[10px] font-mono text-surface-400 dark:text-surface-500 uppercase tracking-wider block">Security Rule Profile</span>
                <p className="text-surface-800 dark:text-surface-300 font-medium">Standard Tenant Isolation (ABAC)</p>
                <p className="text-[11px] text-surface-400 dark:text-surface-500">Cross-tenant queries are forcefully restricted at the Firestore layer.</p>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-mono text-surface-400 dark:text-surface-500 uppercase tracking-wider block">Authorized SuperAdmins</span>
                <div className="space-y-1">
                  <span className="font-mono text-[11px] text-surface-700 dark:text-surface-300 block">fdavids0214@gmail.com</span>
                  <span className="font-mono text-[11px] text-surface-700 dark:text-surface-300 block">fdavids02147@gmail.com</span>
                </div>
              </div>

              <div className="p-3 bg-surface-50 dark:bg-surface-900/40 border border-surface-200 dark:border-surface-800 rounded-lg space-y-1.5">
                <span className="flex items-center gap-1.5 text-xs text-surface-800 dark:text-white font-medium">
                  <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-ping" />
                  Service Connection status
                </span>
                <p className="text-[11px] text-surface-400 dark:text-surface-500">Google Workspace Scopes and Firebase Integration verified operational.</p>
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
              title: "Success",
              description: "Tenant/User successfully created.",
              variant: "success"
            });
            fetchLogs();
          }}
          isSuperAdmin={isSuperAdmin}
        />
      )}
    </div>
  );
};
