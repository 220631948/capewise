/**
 * ============================================================
 * FILE: src/components/map/drawer/index.ts
 * PURPOSE:
 *   Barrel export for the decomposed RightDetailDrawer shell primitives,
 *   DrawerTabBar, and shared types.
 *
 *   IMPORTANT: Do NOT statically re-export lazy tab modules (PropertyTab,
 *   PlanningTab, ValuationTab, EnvironmentTab, DealsTab, etc.) here —
 *   doing so defeats React.lazy() code-splitting in tabRegistry.ts and
 *   collapses lazy chunks into RightDetailDrawer.
 *
 * ARCHITECTURE ROLE:
 *   Public API for drawer shell primitives and shared types.
 * ============================================================
 */

export type {
  RightDetailDrawerTab,
  CanonicalDrawerTab,
  LegacyDrawerTab,
  DrawerTab,
  DrawerTabContext,
  DrawerTabComponentProps,
} from './types';
export { normalizeDrawerTab } from './types';
export { DrawerShell } from './DrawerShell';
export { DrawerTabBar, CANONICAL_DRAWER_TABS } from './DrawerTabBar';
export type { DrawerTabBarProps } from './DrawerTabBar';
