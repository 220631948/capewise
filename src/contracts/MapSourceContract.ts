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
 *   - 2026-09-05 type fix: SourceStatus gains 'offline' (matches SourceHealth
 *     + real WCGP/offline sources; fixes 3 tsc errors, zero runtime change).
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
// 'offline' is a legitimate lifecycle state (retired/unreachable upstreams,
// e.g. WCGP DEADP rasters); SourceHealth already carries it — status aligns.
export type SourceStatus = 'live' | 'pending-integration' | 'metadata-only' | 'failed' | 'offline';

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
