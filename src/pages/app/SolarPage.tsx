/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/pages/app/SolarPage.tsx
 * PURPOSE:
 *   Authenticated preview shell for Solar Analysis (/app/solar) with three
 *   tabs (Screen, Sites, Insights) while live tile rendering, rooftop capture
 *   persistence, and backend assessment orchestration are being wired.
 *
 * RESPONSIBILITIES:
 *   - Display an honest preview banner with links back to operational Spatial views
 *   - Mount Tabs primitive with Screen | Sites | Insights preview panels
 *   - Lazy-load Insights tab (code-split) to keep initial bundle small
 *   - Page shell styled with surface-50..900 tokens & WCAG AA contrast
 *   - Mounted at /app/solar inside AppLayout under TenantAuthGuard & RequireAuth
 *
 * ARCHITECTURE ROLE:
 *   Mounted at /app/solar. Hidden from default navigation behind the solar
 *   preview flag while keeping direct URLs and bookmarks resolving cleanly.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Removed internal spec identifiers and contradictory public/no-login
 *     copy, and added an authenticated preview notice with navigation links to
 *     operational Spatial modules.
 * ============================================================
 */

import React, { Suspense, lazy } from 'react';
import { Link } from 'react-router';
import { Sun, Construction, Map, Building2, Landmark, MapPinned } from 'lucide-react';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Badge,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from '@/components/ui';
import { ScreenTab } from '@/components/solar/ScreenTab';
import { SitesTab } from '@/components/solar/SitesTab';
import { useRouteMeta } from '@/hooks/useRouteMeta';

const InsightsTab = lazy(() =>
  import('@/components/solar/InsightsTab').then((mod) => ({ default: mod.InsightsTab }))
);

const OPERATIONAL_SPATIAL_LINKS = [
  { to: '/app/map', label: 'Interactive Map', icon: Map },
  { to: '/app/planning', label: 'Planning Observatory', icon: Building2 },
  { to: '/app/heritage', label: 'Heritage & Environmental', icon: Landmark },
  { to: '/app/suburbs', label: 'Suburbs Comparison', icon: MapPinned },
] as const;

export function SolarPage() {
  useRouteMeta({ title: 'Solar Analysis — CapeWise GIS' });
  return (
    <div className="min-h-screen w-full bg-surface-50 text-surface-900 p-4 sm:p-6 lg:p-8 transition-colors">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Page Header */}
        <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-6 border-b border-surface-200">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="p-1.5 rounded-lg bg-state-warning/10 text-state-warning">
                <Sun className="h-5 w-5" aria-hidden="true" />
              </span>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-surface-900">
                Solar Analysis
              </h1>
              <Badge
                variant="outline"
                className="text-xs bg-state-warning-bg text-state-warning border-state-warning-border"
              >
                Preview · In Development
              </Badge>
            </div>
            <p className="text-sm text-surface-600">
              Authenticated preview of upcoming rooftop solar screening, site capture, and
              feasibility analysis workflows.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Badge
              variant="outline"
              className="text-xs bg-surface-100 text-surface-700 border-surface-200"
            >
              Authenticated Workspace
            </Badge>
          </div>
        </header>

        {/* Preview Notice & Operational Module Links */}
        <Card className="bg-state-warning-bg border border-state-warning-border shadow-sm">
          <CardContent className="p-4 sm:p-5 flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <Construction
                className="h-5 w-5 text-state-warning shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-surface-900">
                  Solar Analysis is currently in development
                </p>
                <p className="text-xs sm:text-sm text-surface-700">
                  Live screening tiles, rooftop polygon saving, and backend feasibility assessments
                  are not yet active on this page. Sample views below are shown for preview only.
                  Use the operational Spatial &amp; Planning modules below for live Cape Town GIS
                  workflows.
                </p>
              </div>
            </div>
            <nav aria-label="Operational Spatial modules" className="flex flex-wrap gap-2">
              {OPERATIONAL_SPATIAL_LINKS.map(({ to, label, icon: Icon }) => (
                <Link
                  key={to}
                  to={to}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-surface-50 text-surface-900 border border-surface-200 hover:bg-surface-100 hover:border-primary-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Icon className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              ))}
            </nav>
          </CardContent>
        </Card>

        {/* Three-Tab Layout */}
        <Tabs defaultValue="screen" className="w-full">
          <TabsList className="grid w-full grid-cols-3 bg-surface-50 rounded-xl p-1 border border-surface-200">
            <TabsTrigger value="screen" className="text-sm font-medium">
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-full bg-state-warning-solid text-white flex items-center justify-center text-[10px]">
                  S
                </span>
                Screen
              </span>
            </TabsTrigger>
            <TabsTrigger value="sites" className="text-sm font-medium">
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-full bg-primary-500 text-white flex items-center justify-center text-[10px]">
                  S
                </span>
                Sites
              </span>
            </TabsTrigger>
            <TabsTrigger value="insights" className="text-sm font-medium">
              <span className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded-full bg-state-warning-solid text-white flex items-center justify-center text-[10px]">
                  I
                </span>
                Insights
              </span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="screen" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm text-surface-900 font-bold">
                  Solar Screening (Preview)
                </CardTitle>
                <CardDescription className="text-xs text-surface-600">
                  Suburb irradiance heatmap and parcel opportunity scores will appear here once
                  pre-computed solar screening tiles are published.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                <ScreenTab />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="sites" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm text-surface-900 font-bold">
                  Solar Sites (Sample Preview)
                </CardTitle>
                <CardDescription className="text-xs text-surface-600">
                  Illustrative tenant-scoped rooftop geometry inspector. Live site creation and
                  polygon capture persistence are not yet enabled.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-4 pt-0">
                <SitesTab />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="insights" className="mt-4">
            <Suspense
              fallback={
                <Card className="bg-surface-100 border-surface-200 shadow-sm">
                  <CardContent className="p-8 flex flex-col items-center justify-center text-surface-500 text-sm">
                    <div className="h-6 w-6 border-4 border-primary-600 border-t-transparent rounded-full animate-spin mb-2" />
                    <span>Loading Insights preview…</span>
                  </CardContent>
                </Card>
              }
            >
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm text-surface-900 font-bold">
                    Insights Workbench (Preview)
                  </CardTitle>
                  <CardDescription className="text-xs text-surface-600">
                    Upcoming solar feasibility workbench for system sizing, tariff comparison, and
                    provenance-backed PDF reporting.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  <InsightsTab />
                </CardContent>
              </Card>
            </Suspense>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
