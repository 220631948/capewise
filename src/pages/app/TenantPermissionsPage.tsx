/**
 * ============================================================
 * FILE: src/pages/app/TenantPermissionsPage.tsx
 * PURPOSE:
 *   Workspace reference page displaying all 24 canonical platform permissions
 *   grouped by category, with live per-role grant indicators derived from the
 *   signed-in user's canonical role and effective permissions.
 *
 * RESPONSIBILITIES:
 *   - Render the unified 24-permission catalog from PERMISSION_CATEGORIES
 *   - Compute granted vs. not-granted state from the signed-in user's canonical
 *     role and explicit permission overrides
 *   - Display optional tenant.tier metadata only when provided by Firestore
 *   - Explain canonical three-tier role scoping with neutral workspace copy
 *
 * ARCHITECTURE ROLE:
 *   Authenticated workspace page under /app/permissions; consumes
 *   @/lib/permissions, @/lib/roles, @/contexts/useProfile, and @/lib/tenancy.
 *
 * KEY ELEMENTS:
 *   - TenantPermissionsPage component (named export)
 *   - PERMISSION_CATEGORIES & getEffectivePermissionsForRole consumption
 *
 * DEPENDENCIES:
 *   - @/lib/permissions (PERMISSION_CATEGORIES, CANONICAL_PERMISSIONS, getEffectivePermissionsForRole)
 *   - @/lib/roles (normalizeRole)
 *   - @/lib/tenancy (getTenant, type Tenant)
 *   - @/contexts/useProfile, @/contexts/AuthContext
 *   - @/utils/displayCopy (formatRoleLabel)
 *   - @/components/ui/InlineAlert
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     Active user role/claims from ProfileContext & AuthContext; optional tenant doc
 *   Output:
 *     Categorized 24-permission matrix with accurate granted/not-granted badges
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced the 7 hardcoded stale permissions, static checkmarks,
 *     and fabricated Spark Enterprise tier copy with the canonical 24-permission
 *     catalog and live role-based grant indicators.
 *
 * AI AGENT NOTES:
 *   - Never fabricate subscription tier strings; render tenant.tier only when
 *     present on the Firestore tenant document.
 * ============================================================
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Check, Lock, ShieldCheck } from 'lucide-react';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useProfile } from '@/contexts/useProfile';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { normalizeRole } from '@/lib/roles';
import {
  PERMISSION_CATEGORIES,
  CANONICAL_PERMISSIONS,
  getEffectivePermissionsForRole,
} from '@/lib/permissions';
import { getTenant, type Tenant } from '@/lib/tenancy';
import { formatRoleLabel } from '@/utils/displayCopy';

export interface TenantPermissionsPageProps {
  loadTenant?: (tenantId: string) => Promise<Tenant | null>;
}

export const TenantPermissionsPage: React.FC<TenantPermissionsPageProps> = ({
  loadTenant = getTenant,
}) => {
  useRouteMeta({ title: 'Platform Permissions — CapeWise GIS' });
  const { profile } = useProfile();
  const authContext = useOptionalAuth();
  const [tenant, setTenant] = useState<Partial<Tenant> | null>(null);

  const rawRole = authContext?.claims?.role ?? profile?.role ?? authContext?.role ?? 'standard_user';
  const canonicalRole = normalizeRole(rawRole);

  const extraPermissions = useMemo(() => {
    const profileCrud = (profile as unknown as { crudPermissions?: unknown } | null)?.crudPermissions;
    return Array.isArray(profileCrud)
      ? profileCrud.filter((item): item is string => typeof item === 'string')
      : undefined;
  }, [profile]);

  const grantedPermissions = useMemo(
    () => getEffectivePermissionsForRole(canonicalRole, extraPermissions),
    [canonicalRole, extraPermissions]
  );

  useEffect(() => {
    let active = true;
    async function fetchTenant() {
      if (!profile?.tenantId) {
        setTenant(null);
        return;
      }
      try {
        const doc = await loadTenant(profile.tenantId);
        if (active) {
          setTenant(doc);
        }
      } catch {
        if (active) {
          setTenant(null);
        }
      }
    }
    fetchTenant();
    return () => {
      active = false;
    };
  }, [profile?.tenantId, loadTenant]);

  const grantedCount = CANONICAL_PERMISSIONS.filter((p) => grantedPermissions.has(p.id)).length;

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-8 font-sans">
      <div className="space-y-3">
        <h1 className="text-3xl font-bold text-surface-900">Platform Permissions</h1>
        <p className="text-surface-500">
          A breakdown of all {CANONICAL_PERMISSIONS.length} canonical workspace privileges and whether they are granted to your current role.
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-100 text-surface-800 border border-surface-200">
            <ShieldCheck className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
            <span className="font-semibold">Active Role:</span>
            <span className="font-mono font-bold text-primary-700">
              {formatRoleLabel(canonicalRole)}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary-50 text-primary-700 border border-primary-100 font-semibold">
            {grantedCount} / {CANONICAL_PERMISSIONS.length} granted
          </span>
          {tenant?.tier && (
            <span
              data-testid="tenant-tier-badge"
              className="inline-flex items-center px-2.5 py-1 rounded-full border border-surface-200 bg-surface-100 text-surface-700 font-semibold uppercase tracking-wide text-[10px]"
            >
              {tenant.tier} tier
            </span>
          )}
        </div>
      </div>

      <div className="space-y-6">
        {PERMISSION_CATEGORIES.map((category) => (
          <section
            key={category.id}
            aria-labelledby={`perm-cat-${category.id}`}
            className="bg-surface-50 rounded-2xl border border-surface-200 overflow-hidden"
          >
            <div className="px-6 py-4 bg-surface-50 border-b border-surface-200">
              <h2
                id={`perm-cat-${category.id}`}
                className="text-xs font-bold uppercase tracking-widest text-surface-500"
              >
                {category.group}
              </h2>
              <p className="text-xs text-surface-500 mt-1">{category.description}</p>
            </div>
            <div className="divide-y divide-surface-100">
              {category.permissions.map((perm) => {
                const isGranted = grantedPermissions.has(perm.id);
                return (
                  <div
                    key={perm.id}
                    data-permission-id={perm.id}
                    data-granted={isGranted ? 'true' : 'false'}
                    className="p-5 px-6 flex items-start justify-between gap-4"
                  >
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
                      <span
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-state-success-bg text-state-success border border-state-success-border text-xs font-semibold shrink-0"
                        aria-label={`${perm.name}: Granted`}
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Granted
                      </span>
                    ) : (
                      <span
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-100 text-surface-500 border border-surface-200 text-xs font-semibold shrink-0"
                        aria-label={`${perm.name}: Not granted`}
                      >
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        Not granted
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <InlineAlert variant="info" title="Canonical Role Scope" className="p-5 text-sm rounded-2xl">
        Workspace access follows the canonical three-tier role model: Standard User for day-to-day map and read access, Tenant Admin for workspace member management, custom role templates, and billing, and Super Admin for platform-wide governance across all workspaces.
      </InlineAlert>
    </div>
  );
};
