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
export type { DrawerContextValue } from './DrawerContext';
export { DrawerProvider, useDrawerTab } from './DrawerContext';
// Section components (P2 drawer section split)
export { OverviewSection } from './OverviewSection';
export { PlanningSection } from './PlanningSection';
export { ValuationSection } from './ValuationSection';
export { EnvironmentSection } from './EnvironmentSection';
export { DealsSection } from './DealsSection';
// Backward-compatible aliases: sections previously exported as tabs
export { OverviewSection as PropertyTab } from './OverviewSection';
export { PlanningSection as PlanningTab } from './PlanningSection';
export { ValuationSection as ValuationTab } from './ValuationSection';
export { EnvironmentSection as EnvironmentTab } from './EnvironmentSection';
export { DealsSection as DealsTab } from './DealsSection';
// Legacy / orphaned tabs (kept for backward compatibility; not in canonical tab set)
export { ZoningTab } from './ZoningTab';
export { IntelligenceTab } from './IntelligenceTab';
export { ParcelStatutoryBadgeBar } from './ParcelStatutoryBadgeBar';
export type { ParcelStatutoryBadgeBarProps } from './ParcelStatutoryBadgeBar';
export { FloodWaterTableRiskCard } from './FloodWaterTableRiskCard';
export type { FloodWaterTableRiskCardProps } from './FloodWaterTableRiskCard';
