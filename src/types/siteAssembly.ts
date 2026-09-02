/**
 * ============================================================
 * FILE: src/types/siteAssembly.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's types layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/types/siteAssembly.ts
 * PURPOSE:
 *   Defines the domain data contracts, interfaces, and calculation schemas
 *   for multi-parcel cadastral site assembly, statutory bulk FAR modeling,
 *   dual-scenario rezoning comparisons, and Gemini AI planning feasibility reviews.
 *
 * RESPONSIBILITIES:
 *   - Declare AssembledParcel, BulkScenario, and StatutoryFeasibilityReport schemas
 *   - Define SiteAssemblyProject and SiteAssemblyState for cross-session persistence
 *   - Model 3D building envelope extrusion parameters (height, setbacks, FAR)
 *
 * ARCHITECTURE ROLE:
 *   Shared domain contracts for site assembly services, RightDetailDrawer studio tabs,
 *   MapLibre 3D extrusion layers, and PDF planning reports.
 *
 * KEY ELEMENTS:
 *   - AssembledParcel (individual cadastre parcel in assembly)
 *   - BulkScenario (As-Is vs Proposed bulk parameters)
 *   - ScenarioComparison (differential lift metrics)
 *   - StatutoryFeasibilityReport (Gemini AI structured review)
 *   - SiteAssemblyProject (persistent Firestore schema)
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon)
 *
 * DATA FLOW:
 *   Input:
 *     Selected cadastral parcels from MapPage or Erf search
 *   Output:
 *     Typed parameters for calculation engine, UI studio cards, and 3D layers
 *
 * CHANGE NOTES:
 *   - All spatial geometries adhere to EPSG:4326 WGS84 [lng, lat] coordinate standards
 *
 * AI AGENT NOTES:
 *   - Maintain strict typing on statutory calculation fields to prevent NaN or undefined
 * ============================================================
 */

import type { Feature, Polygon, MultiPolygon } from 'geojson';

export interface AssembledParcel {
  id: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  areaSqm: number;
  currentZoning: string;
  currentValuationZar: number;
  geometry: Feature<Polygon | MultiPolygon>;
}

export interface BulkScenario {
  id: string;
  name: string;
  zoningCode: string;
  zoningName: string;
  far: number;
  maxHeightMeters: number;
  maxCoveragePercent: number;
  permissibleGlaSqm: number;
  groundFloorFootprintSqm: number;
  estimatedStoreys: number;
  estimatedResidentialUnits: number;
  requiredParkingBays: number;
  estimatedGdvZar: number;
  monthlyRatesZar: number;
  primaryUses: string[];
  setbacks: {
    street: string;
    side: string;
    rear: string;
  };
}

export interface ScenarioComparison {
  glaDeltaSqm: number;
  glaPercentageLift: number;
  unitsDelta: number;
  gdvDeltaZar: number;
  ratesDeltaZar: number;
  parkingDeltaBays: number;
}

export interface DevelopmentMixItem {
  category: string;
  percentage: number;
  allocatedGlaSqm: number;
}

export interface StatutoryHurdle {
  title: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  byLawReference: string;
  description: string;
  mitigationStrategy: string;
}

export interface StatutoryFeasibilityReport {
  overallFeasibilityScore: number; // 0 - 100
  recommendationRating: 'HIGHLY_FEASIBLE' | 'CONDITIONAL_APPROVAL_LIKELY' | 'HIGH_RISK_REVISE_SCOPE';
  summaryCommentary: string;
  recommendedMix: DevelopmentMixItem[];
  statutoryHurdles: StatutoryHurdle[];
  infrastructureImpact: {
    waterSewerCapacity: string;
    electricalGridSupply: string;
    trafficAndAccessScore: number; // 0 - 100
  };
  projectedGdvZar: number;
  estimatedTimelineMonths: number;
  generatedAt: string;
  isOfflineFallback?: boolean;
}

export interface SiteAssemblyProject {
  id: string;
  tenantId: string;
  projectId?: string;
  title: string;
  description?: string;
  parcels: AssembledParcel[];
  combinedAreaSqm: number;
  combinedPerimeterMeters: number;
  mergedGeometry: Feature<Polygon | MultiPolygon> | null;
  asIsScenario: BulkScenario;
  proposedScenario: BulkScenario;
  comparison: ScenarioComparison;
  feasibilityReport?: StatutoryFeasibilityReport;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}
