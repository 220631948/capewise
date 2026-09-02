/**
 * ============================================================
 * FILE: src/pages/app/SuperAdminRolesPage.tsx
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
 * FILE: src/pages/app/SuperAdminRolesPage.tsx
 * PURPOSE:
 *   Super-admin reference page documenting the platform role identity
 *   matrices (super_admin, tenant_admin, analyst, user) and their privilege
 *   claim token keys. Read-only display with no data layer.
 *
 * RESPONSIBILITIES:
 *   - Render role cards with scope, description, and permission tokens
 *   - Present custom-claims role documentation statically
 *
 * ARCHITECTURE ROLE:
 *   Super-admin console informational page; no external dependencies.
 *
 * KEY ELEMENTS:
 *   - SuperAdminRolesPage component (named export)
 *   - roles constant array (role matrix data)
 *
 * DEPENDENCIES:
 *   - lucide-react icons only
 *
 * DATA FLOW:
 *   Input:
 *     Static roles constant
 *   Output:
 *     Rendered role matrix UI
 *
 * CHANGE NOTES:
 *   - Roles/permissions are documentation copies; keep in sync with Auth claims logic
 *
 * AI AGENT NOTES:
 *   - Update this page whenever custom claims schema changes
 * ============================================================
 */
import React from 'react';
import { Shield } from 'lucide-react';

export const SuperAdminRolesPage: React.FC = () => {
  const roles = [
    {
      id: 'super_admin',
      name: 'SuperAdmin Representative',
      scope: 'Global System-level Portals',
      desc: 'Deep platform administrator status. Full multi-tenant directory manipulation, global settings override, security diagnostic logs audits, and read-only Tenant session impersonations.',
      permissions: ['read:all_tenants', 'write:all_tenants', 'audit:impersonations', 'bypass:isolation']
    },
    {
      id: 'tenant_admin',
      name: 'Tenant Admin Representative',
      scope: 'Organization-level Container',
      desc: 'Owner of organization workspaces. Manages organizational roles, team registries, custom map server configurations, and general asset deployments inside tenant scope.',
      permissions: ['read:tenant_scope', 'write:tenant_scope', 'invite:team_members', 'impersonate:tenant_users']
    },
    {
      id: 'analyst',
      name: 'GIS Spatial Analyst',
      scope: 'Organization GIS Project',
      desc: 'General technical mapping scope. Computes real-time parcel rates, plots parcel buffers, creates geospatial buffers, and exports structural zoning evaluations and comparisons.',
      permissions: ['read:maps_intelligence', 'create:drawings', 'export:gis_reports']
    },
    {
      id: 'user',
      name: 'Standard User (General)',
      scope: 'Organization GIS Viewer',
      desc: 'Default organizational analyst profile. Accesses basic map visualization tools, toggles built-in layers, and creates localized bookmarks/notes for approved properties.',
      permissions: ['read:maps_intelligence', 'create:notes', 'create:bookmarks']
    }
  ];

  return (
    <div id="superadmin-roles-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-white font-display">
          Identity Matrices & Role Access Control Schemes
        </h1>
        <p className="text-surface-500 text-xs mt-1">
          Review structural custom claims assigned dynamically by Firebase Auth.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {roles.map((role) => (
          <div key={role.id} className="p-5 rounded-xl bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-900 shadow-md space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-surface-200 dark:border-surface-900">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                  <Shield className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-semibold text-surface-900 dark:text-white text-xs">{role.name}</h2>
                  <span className="font-mono text-[9px] uppercase text-surface-400 dark:text-surface-500 tracking-widest block mt-0.5">
                    ID: {role.id}
                  </span>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded text-[9px] font-mono tracking-wide font-bold bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-surface-600 dark:text-surface-300">
                {role.scope}
              </span>
            </div>

            <p className="text-surface-600 dark:text-surface-400 text-xs leading-relaxed">
              {role.desc}
            </p>

            <div className="space-y-1.5 pt-2">
              <span className="text-[9px] font-mono text-surface-400 dark:text-surface-500 uppercase tracking-widest font-bold block">
                Privileges Claim Token Keys
              </span>
              <div className="flex flex-wrap gap-1.5">
                {role.permissions.map((p) => (
                  <span key={p} className="px-2 py-0.5 text-[10px] font-mono rounded bg-surface-50 dark:bg-surface-900 text-surface-600 dark:text-surface-400 border border-surface-100 dark:border-surface-800/65">
                    {p}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
