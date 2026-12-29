/**
 * ============================================================
 * FILE: src/pages/app/TenantPermissionsPage.tsx
 * PURPOSE:
 *   Reference page documenting the full 24-permission catalog grouped by
 *   category (Map & Spatial Data, Workspace Administration, and authoritative
 *   dataset CRUD bounds) with accurate per-role grant indicators for the
 *   signed-in user.
 *
 * RESPONSIBILITIES:
 *   - Render all 24 canonical permissions from shared PERMISSION_CATEGORIES
 *   - Reflect accurate per-role grant status for the signed-in user's role
 *   - Explain canonical three-tier role scoping with neutral workspace copy
 *
 * ARCHITECTURE ROLE:
 *   Tenant workspace informational page over @/lib/tenancy and @/lib/roles.
 *
 * KEY ELEMENTS:
 *   - TenantPermissionsPage component (named export)
 *   - PERMISSION_CATEGORIES & getCanonicalRolePermissions from @/lib/tenancy
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (PERMISSION_CATEGORIES, ALL_PERMISSIONS, getCanonicalRolePermissions)
 *   - @/lib/roles (normalizeRole)
 *   - @/contexts/useProfile (useProfile)
 *   - @/utils/displayCopy (formatRoleLabel)
 *   - @/components/ui/InlineAlert
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     profile.role via useProfile; shared PERMISSION_CATEGORIES catalog
 *   Output:
 *     Categorized 24-permission catalog with per-role grant badges
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced the 7 hardcoded stale permissions, static checkmarks,
 *     and Spark Enterprise copy with the shared 24-permission catalog, live
 *     per-role grant indicators, and neutral canonical role-scope guidance.
 *
 * AI AGENT NOTES:
 *   - Keep permission definitions centralized in src/lib/tenancy.ts
 * ============================================================
 */
import React from 'react';
import { Check, Lock, Shield } from 'lucide-react';
import { useProfile } from '@/contexts/useProfile';
import { normalizeRole } from '@/lib/roles';
import {
  ALL_PERMISSIONS,
  PERMISSION_CATEGORIES,
  getCanonicalRolePermissions,
} from '@/lib/tenancy';
import { formatRoleLabel } from '@/utils/displayCopy';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const TenantPermissionsPage: React.FC = () => {
  useRouteMeta({ title: 'Platform Permissions — CapeWise GIS' });
  const { profile } = useProfile();
  const activeRole = normalizeRole(profile?.role);
  const grantedPermissions = new Set(getCanonicalRolePermissions(activeRole));

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-8 font-sans">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-surface-900 mb-2">Platform Permissions</h1>
          <p className="text-surface-500">
            All {ALL_PERMISSIONS.length} canonical platform privileges and your current access level.
          </p>
        </div>
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-100 text-surface-800 text-xs border border-surface-200 self-start sm:self-auto">
          <Shield className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
          <span className="font-semibold">{formatRoleLabel(activeRole)}</span>
          <span className="font-mono text-[11px] bg-surface-50 px-2 py-0.5 rounded border border-surface-200 text-primary-700 font-bold">
            {grantedPermissions.size} / {ALL_PERMISSIONS.length} granted
          </span>
        </div>
      </div>

      <div className="space-y-6">
        {PERMISSION_CATEGORIES.map((category) => (
          <div key={category.id} className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden">
            <h2 className="px-6 py-4 bg-surface-50 border-b border-surface-200 text-xs font-bold uppercase tracking-widest text-surface-500">
              {category.group}
            </h2>
            <div className="divide-y divide-surface-100">
              {category.permissions.map((perm) => {
                const isGranted = grantedPermissions.has(perm.id);
                return (
                  <div key={perm.id} className="p-6 flex items-start justify-between gap-4">
                    <div>
                      <div className="text-sm font-bold text-surface-900 flex items-center gap-2 flex-wrap">
                        <span>{perm.name}</span>
                        <code className="text-[10px] font-mono text-surface-500 bg-surface-100 px-1.5 py-0.5 rounded">
                          {perm.id}
                        </code>
                      </div>
                      <p className="text-xs text-surface-500 mt-1">{perm.description}</p>
                    </div>
                    {isGranted ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-state-success-bg text-state-success border border-state-success-border text-[11px] font-semibold shrink-0">
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Granted
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-100 text-surface-500 border border-surface-200 text-[11px] font-semibold shrink-0">
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        Not granted
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <InlineAlert variant="info" title="Canonical Role Scope" className="p-5 text-sm rounded-2xl">
        Workspace access follows the canonical three-tier role model: Standard User for day-to-day map and read access, Tenant Admin for workspace administration and custom role templates, and Super Admin for platform-wide user role reassignment and statutory registry governance.
      </InlineAlert>
    </div>
  );
};
