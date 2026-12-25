/**
 * ============================================================
 * FILE: src/components/map/drawer/tabRegistry.ts
 * PURPOSE:
 *   Declarative registry mapping every CanonicalDrawerTab to its
 *   component loader (React.lazy for heavy analytical tabs, eager
 *   ZoningSection for the lightweight zoning screen) and Suspense
 *   skeleton configuration.
 *
 * RESPONSIBILITIES:
 *   - Single source of truth for lazy tab dynamic import boundaries
 *   - Provide per-tab Suspense skeleton bar specs matching layout dimensions
 *   - Keep ZoningSection eager without duplicating lazy wrapper boilerplate
 *   - Export LAZY_DRAWER_TAB_CHUNKS for tests and build verification
 *
 * ARCHITECTURE ROLE:
 *   Consumed by DrawerTabSection.tsx and RightDetailDrawer.tsx.
 *   Must never statically import any lazy tab module (PropertyTab,
 *   PlanningTab, ValuationTab, EnvironmentTab, DealsTab).
 * ============================================================
 */

import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { CanonicalDrawerTab, DrawerTabComponentProps } from './types';
import { ZoningSection, type ZoningSectionProps } from './sections/ZoningSection';

export interface LazyDrawerTabEntry {
  mode: 'lazy';
  tab: CanonicalDrawerTab;
  chunkName: string;
  Component: LazyExoticComponent<ComponentType<DrawerTabComponentProps>>;
  skeletonBars: readonly string[];
}

export interface EagerDrawerTabEntry {
  mode: 'eager';
  tab: CanonicalDrawerTab;
  Component: ComponentType<ZoningSectionProps>;
}

export type DrawerTabRegistryEntry = LazyDrawerTabEntry | EagerDrawerTabEntry;

export const DRAWER_TAB_REGISTRY: Record<CanonicalDrawerTab, DrawerTabRegistryEntry> = {
  overview: {
    mode: 'lazy',
    tab: 'overview',
    chunkName: 'PropertyTab',
    Component: lazy(() =>
      import('@/components/map/drawer/PropertyTab').then((m) => ({ default: m.PropertyTab })),
    ),
    skeletonBars: [
      'h-20 w-full rounded-lg',
      'h-32 w-3/4 rounded-lg',
      'h-12 w-1/2 rounded-lg',
    ],
  },
  planning: {
    mode: 'lazy',
    tab: 'planning',
    chunkName: 'PlanningTab',
    Component: lazy(() =>
      import('@/components/map/drawer/PlanningTab').then((m) => ({ default: m.PlanningTab })),
    ),
    skeletonBars: [
      'h-16 w-full rounded-lg',
      'h-32 w-2/3 rounded-lg',
      'h-16 w-1/2 rounded-lg',
    ],
  },
  zoning: {
    mode: 'eager',
    tab: 'zoning',
    Component: ZoningSection,
  },
  valuation: {
    mode: 'lazy',
    tab: 'valuation',
    chunkName: 'ValuationTab',
    Component: lazy(() =>
      import('@/components/map/drawer/ValuationTab').then((m) => ({ default: m.ValuationTab })),
    ),
    skeletonBars: [
      'h-20 w-full rounded-lg',
      'h-32 w-3/4 rounded-lg',
      'h-16 w-1/2 rounded-lg',
    ],
  },
  environment: {
    mode: 'lazy',
    tab: 'environment',
    chunkName: 'EnvironmentTab',
    Component: lazy(() =>
      import('@/components/map/drawer/EnvironmentTab').then((m) => ({ default: m.EnvironmentTab })),
    ),
    skeletonBars: [
      'h-16 w-full rounded-lg',
      'h-32 w-2/3 rounded-lg',
    ],
  },
  deals: {
    mode: 'lazy',
    tab: 'deals',
    chunkName: 'DealsTab',
    Component: lazy(() =>
      import('@/components/map/drawer/DealsTab').then((m) => ({ default: m.DealsTab })),
    ),
    skeletonBars: [
      'h-16 w-full rounded-lg',
      'h-32 w-2/3 rounded-lg',
    ],
  },
};

export const LAZY_DRAWER_TAB_CHUNKS: readonly string[] = Object.values(DRAWER_TAB_REGISTRY)
  .filter((entry): entry is LazyDrawerTabEntry => entry.mode === 'lazy')
  .map((entry) => entry.chunkName);
