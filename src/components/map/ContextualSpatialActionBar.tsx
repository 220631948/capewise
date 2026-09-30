/**
 * ============================================================
 * FILE: src/components/map/ContextualSpatialActionBar.tsx
 * PURPOSE:
 *   Compatibility alias exporting SpatialActionHUD as ContextualSpatialActionBar.
 *   Ensures backwards-compatibility for existing consumers while canonical
 *   implementation lives in SpatialActionHUD.tsx (Decisions D13, D17, D19).
 *
 * RESPONSIBILITIES:
 *   - Re-export SpatialActionHUD as ContextualSpatialActionBar
 *   - Re-export SpatialActionHUDProps
 *
 * ARCHITECTURE ROLE:
 *   Compatibility shim bridging legacy imports to SpatialActionHUD.
 *
 * KEY ELEMENTS:
 *   - ContextualSpatialActionBar component alias
 *   - ContextualSpatialActionBarProps type alias
 *
 * DEPENDENCIES:
 *   - ./SpatialActionHUD
 *
 * DATA FLOW:
 *   Direct passthrough to SpatialActionHUD
 *
 * CHANGE NOTES:
 *   - 2026-09-29: Re-exported SpatialActionHUD for CapeWise 2.12.2 canvas hardening.
 *
 * AI AGENT NOTES:
 *   - New call sites should import SpatialActionHUD directly.
 * ============================================================
 */

import { SpatialActionHUD, SpatialActionHUDProps } from './SpatialActionHUD';

export type ContextualSpatialActionBarProps = SpatialActionHUDProps;
export const ContextualSpatialActionBar = SpatialActionHUD;
export default ContextualSpatialActionBar;
