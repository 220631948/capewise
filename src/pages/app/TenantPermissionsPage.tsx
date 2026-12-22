/**
 * ============================================================
 * FILE: src/pages/app/TenantPermissionsPage.tsx
 * PURPOSE:
 *   Static reference page documenting the full catalog of platform
 *   permissions grouped by category (Map & Data, Analytical Tools,
 *   Administration). Read-only display with no data layer.
 *
 * RESPONSIBILITIES:
 *   - Render categorized permission list with ids and descriptions
 *   - Highlight system-level tier restrictions
 *
 * ARCHITECTURE ROLE:
 *   Tenant workspace informational page; no external dependencies.
 *
 * KEY ELEMENTS:
 *   - TenantPermissionsPage component (named export)
 *   - categories constant array (permission catalog)
 *
 * DEPENDENCIES:
 *   - lucide-react icons only
 *
 * DATA FLOW:
 *   Input:
 *     Static categories constant
 *   Output:
 *     Rendered permission catalog UI
 *
 * CHANGE NOTES:
 *   - Permission list is documentation; keep in sync with role definitions
 *
 * AI AGENT NOTES:
 *   - Update whenever new system permissions are introduced
 * ============================================================
 */
import React from 'react';
import { Check, ShieldAlert } from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const TenantPermissionsPage: React.FC = () => {
  useRouteMeta({ title: 'Platform Permissions — CapeWise GIS' });
  const categories = [
    {
      group: 'Map & Data',
      perms: [
        { id: 'read_map', name: 'View public layers', desc: 'Required for all users.' },
        { id: 'import_geojson', name: 'Import GeoJSON', desc: 'Upload private organization data.' },
        { id: 'export_data', name: 'Export Data', desc: 'Download CSV/GeoJSON from layers.' },
      ]
    },
    {
      group: 'Analytical Tools',
      perms: [
        { id: 'run_analysis', name: 'Environmental Intelligence', desc: 'Run NDWI/NDVI assessments.' },
        { id: 'verify_osint', name: 'Verify OSINT', desc: 'Mark reports as ground-truth.' },
      ]
    },
    {
      group: 'Administration',
      perms: [
        { id: 'manage_users', name: 'Manage Team', desc: 'Invite or remove members.' },
        { id: 'edit_settings', name: 'Edit Workspace', desc: 'Modify org name and domain.' },
      ]
    }
  ];

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-8 font-sans">
      <div>
        <h1 className="text-3xl font-bold text-surface-900 dark:text-surface-50 mb-2">Platform Permissions</h1>
        <p className="text-surface-500">A detailed breakdown of all available system privileges.</p>
      </div>

      <div className="space-y-6">
        {categories.map(cat => (
          <div key={cat.group} className="bg-surface-50 dark:bg-surface-900 rounded-2xl border border-surface-200 dark:border-surface-700 overflow-hidden">
            <h2 className="px-6 py-4 bg-surface-50 dark:bg-surface-900 border-b border-surface-200 dark:border-surface-700 text-xs font-bold uppercase tracking-widest text-surface-500">
              {cat.group}
            </h2>
            <div className="divide-y divide-surface-100 dark:divide-surface-800">
              {cat.perms.map(p => (
                <div key={p.id} className="p-6 flex items-start justify-between">
                  <div>
                    <div className="text-sm font-bold text-surface-900 dark:text-surface-50 flex items-center gap-2">
                       {p.name}
                       <code className="text-[10px] font-mono text-surface-400 bg-surface-50 dark:bg-surface-900 px-1.5 py-0.5 rounded uppercase">{p.id}</code>
                    </div>
                    <p className="text-xs text-surface-500 mt-1">{p.desc}</p>
                  </div>
                  <div className="w-5 h-5 bg-state-success-bg text-state-success rounded flex items-center justify-center">
                    <Check className="w-3.5 h-3.5" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="p-6 bg-state-warning-bg border border-state-warning-border rounded-2xl flex gap-4">
         <ShieldAlert className="w-6 h-6 text-state-warning shrink-0" />
         <div className="text-sm text-state-warning leading-relaxed">
            <p className="font-bold">System Level Restrictions</p>
            <p>Some permissions are hard-coded to your subscription tier (Spark Enterprise) and cannot be assigned to Viewer roles.</p>
         </div>
      </div>
    </div>
  );
};
