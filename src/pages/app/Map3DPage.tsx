/**
 * ============================================================
 * FILE: src/pages/app/Map3DPage.tsx
 * PURPOSE:
 *   Lightweight launcher and redirect wrapper for /app/map3d that routes
 *   users into the unified 3D mode on /app/map (?view=3d) while preserving
 *   theme-derived basemap selection, SuperAdmin restriction semantics, and
 *   public guest access.
 *
 * RESPONSIBILITIES:
 *   - Enforce SuperAdmin barrier screen (#superadmin-map3d-restriction) when
 *     isSuperAdmin && browseMode !== 'general'
 *   - Redirect permitted visitors to /app/map?view=3d while forwarding
 *     incoming query parameters (erf, viewpoint, tab, base, etc.) and
 *     router location.state without overriding theme-derived basemaps
 *   - Re-export CAPE_TOWN_VIEWPOINTS, Viewpoint, and zoomToRangeMeters from
 *     @/pages/app/map/capeTownViewpoints for backward compatibility
 *
 * ARCHITECTURE ROLE:
 *   Public spatial launcher route mounted at /app/map3d (routeManifest.ts,
 *   appRouteTable.ts). Eliminates the duplicated standalone MapLibre canvas
 *   in favor of the unified 2D/3D MapPage workspace.
 *
 * KEY ELEMENTS:
 *   - Map3DPage component (named export + default export)
 *   - buildUnifiedMap3DRedirectTarget(search) helper
 *   - Re-exported CAPE_TOWN_VIEWPOINTS, Viewpoint, zoomToRangeMeters
 *   - SuperAdmin barrier screen (#superadmin-map3d-restriction)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, Navigate, useLocation)
 *   - lucide-react (ShieldAlert, ArrowLeft, Menu)
 *   - @/contexts/useProfile
 *   - @/hooks/useRouteMeta
 *   - @/components/ui/SectionHeading (HeadingSection, SectionHeading)
 *   - @/pages/app/map/capeTownViewpoints
 *
 * DATA FLOW:
 *   Input: Current URL search params, location.state, and profile browseMode
 *   Output: SuperAdmin barrier screen or <Navigate> into /app/map?view=3d
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed default `base=hybrid` injection so MapPage's
 *     `deriveDefaultBaseMap` governs default basemap selection in 3D mode.
 *   - 2026-12-27: Consolidated standalone 3D Explorer into unified 3D mode on
 *     MapPage.tsx; removed duplicate MapLibre GL instance and maplibre-gl CSS.
 * ============================================================
 */
import React, { useMemo } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { ShieldAlert, ArrowLeft, Menu } from 'lucide-react';
import { useProfile } from '@/contexts/useProfile';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { HeadingSection, SectionHeading } from '@/components/ui/SectionHeading';

export {
  CAPE_TOWN_VIEWPOINTS,
  findCapeTownViewpoint,
  zoomToRangeMeters,
  type Viewpoint,
} from '@/pages/app/map/capeTownViewpoints';

/**
 * Builds the canonical `/app/map` redirect URL for `/app/map3d`, forcing
 * `view=3d` while preserving any incoming query parameters (`base`, `erf`,
 * `viewpoint`, `tab`, `lat`, `lng`, `z`) so `deriveDefaultBaseMap` controls
 * default basemap selection when `base` is omitted.
 */
export function buildUnifiedMap3DRedirectTarget(search: string): string {
  const params = new URLSearchParams(search);
  params.set('view', '3d');
  return `/app/map?${params.toString()}`;
}

export const Map3DPage: React.FC = () => {
  useRouteMeta({ title: '3D Map Explorer — CapeWise GIS' });
  const { isSuperAdmin, browseMode, setBrowseMode } = useProfile();
  const location = useLocation();

  const redirectTarget = useMemo(
    () => buildUnifiedMap3DRedirectTarget(location.search),
    [location.search]
  );

  const openWorkspaceMenu = () => {
    window.dispatchEvent(new CustomEvent('capewise:open-workspace-menu'));
  };

  if (isSuperAdmin && browseMode !== 'general') {
    return (
      <HeadingSection level={1}>
        <div
          id="superadmin-map3d-restriction"
          className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-100 p-6 overflow-y-auto w-full h-full"
        >
          <div className="max-w-xl w-full bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-300 rounded-2xl p-8 shadow-2xl space-y-6 text-center">
            <div className="mx-auto w-16 h-16 bg-state-warning/10 border border-state-warning/20 rounded-full flex items-center justify-center">
              <ShieldAlert className="w-8 h-8 text-state-warning animate-pulse" />
            </div>

            <div className="space-y-2">
              <SectionHeading className="text-xl font-bold tracking-tight text-surface-900 font-display">
                SuperAdmin 3D Map Barrier Mode
              </SectionHeading>
              <p className="text-xs text-surface-500 uppercase tracking-widest font-mono font-bold">
                System Invariant Enforced
              </p>
            </div>

            <p className="text-sm text-surface-600 leading-relaxed">
              The Interactive GIS Photorealistic 3D Map Canvas is restricted for global platform administrators to safeguard spatial buffer calculations, protect multi-tenant organizational isolation, and enforce EPSG geographic boundaries.
            </p>

            <div className="text-xs text-surface-500 bg-surface-50 dark:bg-surface-100 p-3.5 rounded-lg border border-surface-200 dark:border-surface-300 text-left font-mono leading-relaxed space-y-2">
              <div>
                <span className="font-bold text-surface-900 block mb-1">Administrative Guidelines:</span>
                To access client-side map visualizers, 3D explorations, or Cape Town statutory tariff matrices, switch to general browse mode or trigger an impersonation session.
              </div>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setBrowseMode('general')}
                  className="inline-flex min-h-[44px] items-center justify-center px-4 py-2 bg-primary-600 hover:bg-primary-700 text-surface-50 dark:text-surface-900 text-xs font-bold rounded-xl transition-colors shadow-md cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  Switch to General Browse Mode
                </button>
                <Link
                  to="/app/map"
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 px-4 py-2 bg-surface-100 hover:bg-surface-200 text-surface-900 border border-surface-200 dark:border-surface-300 text-xs font-semibold rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Return to 2D Map
                </Link>
                <button
                  type="button"
                  onClick={openWorkspaceMenu}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 px-4 py-2 bg-surface-100 hover:bg-surface-200 text-surface-900 border border-surface-200 dark:border-surface-300 text-xs font-semibold rounded-xl transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  <Menu className="h-4 w-4" aria-hidden="true" />
                  Workspace Menu
                </button>
              </div>
            </div>
          </div>
        </div>
      </HeadingSection>
    );
  }

  return <Navigate to={redirectTarget} state={location.state} replace />;
};

export default Map3DPage;
