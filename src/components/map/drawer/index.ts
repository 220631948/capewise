/**
 * ============================================================
 * FILE: src/components/map/drawer/index.ts
 * PURPOSE:
 *   Barrel export for the RightDetailDrawer shell primitives and shared types.
 *   Tab components and section wrappers are intentionally NOT re-exported here
 *   so that React.lazy() boundaries in drawer/sections/ stay intact.
 *
 * ARCHITECTURE ROLE:
 *   Public API for drawer shell primitives and types.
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
