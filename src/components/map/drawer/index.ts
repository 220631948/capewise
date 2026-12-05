/**
 * ============================================================
 * FILE: src/components/map/drawer/index.ts
 * PURPOSE:
 *   Barrel export for the decomposed RightDetailDrawer tab system.
 *   Re-exports all tab components, the DrawerTabBar, and shared types.
 *
 * ARCHITECTURE ROLE:
 *   Public API for the drawer tab module, consumed by RightDetailDrawer.tsx.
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
export { PropertyTab } from './PropertyTab';
export { ValuationTab } from './ValuationTab';
export { ZoningTab } from './ZoningTab';
export { PlanningTab } from './PlanningTab';
export { EnvironmentTab } from './EnvironmentTab';
export { DealsTab } from './DealsTab';
export { IntelligenceTab } from './IntelligenceTab';
export { SectionalUnitsTab } from './SectionalUnitsTab';
export type { SectionalScheme, SectionalUnit, ExclusiveUseArea } from './SectionalUnitsTab';
export { ParcelStatutoryBadgeBar } from './ParcelStatutoryBadgeBar';
export type { ParcelStatutoryBadgeBarProps } from './ParcelStatutoryBadgeBar';
export { FloodWaterTableRiskCard } from './FloodWaterTableRiskCard';
export type { FloodWaterTableRiskCardProps } from './FloodWaterTableRiskCard';
export {
  OverviewSection,
  PlanningSection,
  ZoningSection,
  ValuationSection,
  EnvironmentSection,
  DealsSection,
} from './sections';
