/**
 * ============================================================
 * FILE: src/types/scenario.ts
 * PURPOSE:
 *   Domain contracts for CapeWise planning scenarios. A Scenario
 *   captures parcel-level modifications (field overrides, geometry
 *   changes) plus tenant-wide visibility, persisted per tenant in
 *   Firestore at `scenarios/{tenantId}`.
 *
 * RESPONSIBILITIES:
 *   - Declare Scenario, ScenarioParcelModification, ScenarioVisibility
 *   - Declare ScenarioEngine state for active scenario toggle
 *   - Support both "as-is" (baseline) and "proposed" scenario comparison
 *
 * ARCHITECTURE ROLE:
 *   Shared domain contracts consumed by the scenario engine hook,
 *   scenario UI components (selector, editor, visibility toggle),
 *   and ActiveVectorLayer rendering (scenario overrides applied to
 *   symbology/config).
 *
 * KEY ELEMENTS:
 *   - Scenario (tenant-scoped, Firestore document)
 *   - ScenarioParcelModification (per-erf field overrides)
 *   - ScenarioVisibility (tenant-wide on/off)
 *   - ScenarioEngineState (active scenario + modifications)
 *
 * DATA FLOW:
 *   Input:
 *     User edits parcel fields / toggles scenario visibility
 *   Output:
 *     Persisted Scenario JSON blob in Firestore; active scenario
 *     applied to map rendering via symbology overrides
 * ============================================================
 */

import type { Feature, Polygon, MultiPolygon } from 'geojson';

export type ScenarioStatus = 'draft' | 'active' | 'archived';

export type ModificationType =
  | 'zoning_change'
  | 'land_use_change'
  | 'valuation_override'
  | 'geometry_override'
  | 'custom_field';

export interface ScenarioParcelModification {
  /** Erf OBJECTID or parcel identifier */
  erfId: string;
  /** Field being modified */
  field: string;
  /** Original value (for diff/revert) */
  originalValue: any;
  /** New value to apply */
  newValue: any;
  /** Type of modification */
  type: ModificationType;
  /** Optional replacement geometry (EPSG:4326 [lng, lat]) */
  geometry?: Feature<Polygon | MultiPolygon>;
}

export interface ScenarioVisibility {
  /** Whether this scenario is visible tenant-wide */
  enabled: boolean;
  /** Tenant ID this scenario applies to */
  tenantId: string;
  /** Visible to specific user IDs (empty = all in tenant) */
  visibleTo?: string[];
}

export interface Scenario {
  id: string;
  name: string;
  description?: string;
  tenantId: string;
  /** Parcels modified by this scenario */
  parcelModifications: ScenarioParcelModification[];
  /** Tenant-wide visibility control */
  visibility: ScenarioVisibility;
  status: ScenarioStatus;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
  updatedByUid: string;
}

export interface ScenarioEngineState {
  /** Currently active scenario (null = baseline/as-is) */
  activeScenario: Scenario | null;
  /** Whether scenario mode is enabled (vs baseline view) */
  scenarioModeEnabled: boolean;
  /** All scenarios for the current tenant */
  scenarios: Scenario[];
  /** Loading state */
  loading: boolean;
  /** Error state */
  error: string | null;
  /** Actions */
  setActiveScenario: (scenario: Scenario | null) => void;
  toggleScenarioMode: (enabled: boolean) => void;
  createScenario: (scenario: Omit<Scenario, 'id' | 'createdAt' | 'updatedAt' | 'createdByUid' | 'updatedByUid'>) => Promise<void>;
  updateScenario: (scenarioId: string, updates: Partial<Scenario>) => Promise<void>;
  deleteScenario: (scenarioId: string) => Promise<void>;
  addParcelModification: (modification: ScenarioParcelModification) => void;
  removeParcelModification: (erfId: string, field: string) => void;
  clearModifications: () => void;
}

export type ScenarioContextValue = ScenarioEngineState;
