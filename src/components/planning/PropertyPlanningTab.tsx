/**
 * ============================================================
 * FILE: src/components/planning/PropertyPlanningTab.tsx
 * PURPOSE:
 *   Alias re-export wrapper for ParcelPlanningTab (PBI-013 Phase 2).
 *   Maintains backwards compatibility across drawer and planning surfaces.
 * ============================================================
 */

export {
  ParcelPlanningTab as PropertyPlanningTab,
  ParcelPlanningTab,
  type ParcelPlanningTabProps,
  type ParcelPlanningTabProps as PropertyPlanningTabProps,
} from './ParcelPlanningTab';

export { ParcelPlanningTab as default } from './ParcelPlanningTab';
