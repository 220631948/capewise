/**
 * ============================================================
 * FILE: src/components/map/drawer/index.ts
 * PURPOSE:
 *   Barrel export for the decomposed RightDetailDrawer tab system.
 *   Re-exports all 6 tab components, the DrawerTabBar, and shared types.
 *
 * RESPONSIBILITIES:
 *   - Single import point for all drawer tab modules
 *
 * ARCHITECTURE ROLE:
 *   Public API for the drawer tab module, consumed by RightDetailDrawer.tsx.
 *
 * KEY ELEMENTS:
 *   - Re-exports: PropertyTab, ValuationTab, ZoningTab, PlanningTab, EnvironmentTab, IntelligenceTab
 *   - DrawerTabBar
 *   - Shared types (RightDetailDrawerTab, DrawerTab, DrawerTabContext, DrawerTabComponentProps)
 *
 * DEPENDENCIES:
 *   - ./types
 *   - ./DrawerTabBar
 *   - ./PropertyTab, ./ValuationTab, ./ZoningTab, ./PlanningTab, ./EnvironmentTab, ./IntelligenceTab
 *
 * DATA FLOW:
 *   Input: None (barrel exports only)
 *   Output: Re-exported modules
 *
 * CHANGE NOTES:
 *   - 2026-09-16: Created for Phase 3 drawer decomposition.
 * ============================================================
 */

export type { RightDetailDrawerTab, DrawerTab, DrawerTabContext, DrawerTabComponentProps } from './types';
export { DrawerTabBar } from './DrawerTabBar';
export { PropertyTab } from './PropertyTab';
export { ValuationTab } from './ValuationTab';
export { ZoningTab } from './ZoningTab';
export { PlanningTab } from './PlanningTab';
export { EnvironmentTab } from './EnvironmentTab';
export { IntelligenceTab } from './IntelligenceTab';
export { ParcelStatutoryBadgeBar } from './ParcelStatutoryBadgeBar';
export type { ParcelStatutoryBadgeBarProps } from './ParcelStatutoryBadgeBar';
export { FloodWaterTableRiskCard } from './FloodWaterTableRiskCard';
export type { FloodWaterTableRiskCardProps } from './FloodWaterTableRiskCard';

