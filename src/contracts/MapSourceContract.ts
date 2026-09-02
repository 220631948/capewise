/**
 * ============================================================
 * FILE: src/contracts/MapSourceContract.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's contracts layer, contributing to overall system architecture.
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
 * FILE: src/contracts/MapSourceContract.ts
 * PURPOSE:
 *   Pure TypeScript type contract describing every map data source
 *   the platform can render and query. Defines source categories,
 *   health/status metadata, license and attribution fields, and the
 *   MapLibre source/layer configuration a source must provide.
 *
 * RESPONSIBILITIES:
 *   - Declare SourceCategory, SourceHealth, SourceStatus and related
 *     discriminated-union types
 *   - Declare the MapSourceContract interface used by source connectors
 *
 * ARCHITECTURE ROLE:
 *   Shared contract layer that source connectors implement and the
 *   map engine consumes. No runtime logic.
 *
 * KEY ELEMENTS:
 *   - SourceCategory ('cadastre'|'zoning'|'open-contextual'|...)
 *   - MapSourceContract, SourceHealth, SourceUserMessage
 *   - SourceStatus discriminated union
 *
 * DEPENDENCIES:
 *   - @maplibre/maplibre-gl-style-spec (LayerSpecification, SourceSpecification)
 *
 * DATA FLOW:
 *   Input:
 *     none (type declarations only)
 *   Output:
 *     Types consumed by source connectors and map layer builders
 *
 * CHANGE NOTES:
 *   - Categories extended for analytical imagery and market data.
 *
 * AI AGENT NOTES:
 *   - Do not import this file at runtime; types only.
 * ============================================================
 */
export type SourceCategory = 
  | 'cadastre' 
  | 'zoning' 
  | 'open-contextual' 
  | 'analytical-imagery' 
  | 'authoritative-registry' 
  | 'commercial-market';

export type SourceHealth = 'healthy' | 'degraded' | 'offline';
export type SourceStatus = 'live' | 'pending-integration' | 'metadata-only' | 'failed';

export interface SourceUserMessage {
  type: 'info' | 'warning' | 'error';
  text: string;
}

export interface MapSourceContract {
  id: string;
  label: string;
  category: SourceCategory;
  status: SourceStatus;
  health: SourceHealth;
  
  // MapLibre Specifics
  mapLibreSource: any | null; // Null if no live map source
  mapLibreLayers: any[];      // Array of layer definitions
  
  // Metadata
  license: string;
  attribution: string;
  coverage: string;
  
  // Capabilities
  isRenderable: boolean;
  isQueryable: boolean;
  
  // Dynamic Messaging
  userMessages: SourceUserMessage[];
}
