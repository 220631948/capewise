/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/pages/app/SolarPage.tsx
 * PURPOSE:
 *   Single-entry Solar Insights route (/app/solar) with three progressive-disclosure
 *   tabs: Screen (public, pre-computed tiles), Sites (authenticated, roof capture),
 *   Insights (paid tier, professional workbench).
 *
 * RESPONSIBILITIES:
 *   - Mount Tabs primitive with Screen | Sites | Insights
 *   - Lazy-load Insights tab (code-split) to keep initial bundle small
 *   - Page shell styled with surface-50..900 tokens & WCAG AA contrast
 *   - Mounted at /app/solar inside AppLayout under TenantAuthGuard & RequireAuth
 *
 * ARCHITECTURE ROLE:
 *   Mounted at /app/solar. Consumes ScreenTab, SitesTab, InsightsTab components.
 *   Per D-07: mobile roof drawing is available (photo-to-polygon in SitesTab);
 *   Insights tab hidden/disabled without entitlement.
 * ============================================================
 */

import React, { Suspense, lazy } from 'react';
import { Sun } from 'lucide-react';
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

export function SolarPage() {
  useRouteMeta({ title: 'Solar Insights — CapeWise GIS' });
  return (
    <main
      role="main"
      className="min-h-screen w-full bg-surface-50 text-surface-900 p-4 sm:p-6 lg:p-8 transition-colors"
      aria-label="Solar Insights Layer"
    >
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Page Header */}
        <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-6 border-b border-surface-200">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="p-1.5 rounded-lg bg-state-warning/10 text-state-warning">
                <Sun className="h-5 w-5" aria-hidden="true" />
              </span>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-surface-900">
                Solar Insights Layer
              </h1>
              <Badge
                variant="outline"
                className="text-xs bg-surface-100 text-surface-700 border-surface-200"
              >
                FEAT-SOL-001
              </Badge>
            </div>
            <p className="text-sm text-surface-600">
              Tiered solar intelligence: public screening, authenticated site capture, and
              professional feasibility workbench with provenance-badged figures.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Badge
              variant="outline"
              className="text-xs bg-state-success-bg text-state-success border-state-success-border"
            >
              Public Screening — Free
            </Badge>
            <Badge
              variant="outline"
              className="text-xs bg-primary-50 text-primary-700 border-primary-200"
            >
              Authenticated Sites — Session-Scoped
            </Badge>
            <Badge
              variant="outline"
              className="text-xs bg-state-warning-bg text-state-warning border-state-warning-border"
            >
              Professional Insights — Paid Tier
            </Badge>
          </div>
        </header>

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
                  Solar Screening — Free, Public, No Login
                </CardTitle>
                <CardDescription className="text-[10px] text-surface-500">
                  Suburb heatmap + parcel opportunity scores from pre-computed nightly tiles. Zero
                  live PVGIS calls for anonymous users. Zero Google Solar API dependency.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <ScreenTab />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="sites" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm text-surface-900 font-bold">
                  Solar Sites — Authenticated Roof Capture
                </CardTitle>
                <CardDescription className="text-[10px] text-surface-500">
                  Tenant-scoped site creation, rooftop polygon editor (desktop) and photo-to-polygon
                  flow (mobile). USER_AUTHORED provenance per D-10.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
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
                    <span>Loading Insights workbench…</span>
                  </CardContent>
                </Card>
              }
            >
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm text-surface-900 font-bold">
                    Insights Workbench — Paid Tier
                  </CardTitle>
                  <CardDescription className="text-[10px] text-surface-500">
                    Rooftop layout optimizer, structural screening, electrical single-line, 3D
                    massing + seasonal shading, trends dashboard, two-branch CoCT/Eskom comparison,
                    NPV/IRR + sensitivity, permissions checklist, sealed reports.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  <InsightsTab />
                </CardContent>
              </Card>
            </Suspense>
          </TabsContent>
        </Tabs>
      </div>
    </main>
  );
}
