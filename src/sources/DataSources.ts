/**
 * ============================================================
 * FILE: src/sources/DataSources.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's sources layer, contributing to overall system architecture.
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
 * FILE: src/sources/DataSources.ts
 * PURPOSE:
 *   Source descriptors for non-spatial (registry / market) data
 *   sources in the CapeWise catalog. Defines the SA Deeds
 *   Registration registry reference (Department of Agriculture, Land
 *   Reform and Rural Development) and the Property24 commercial market
 *   source. Both are currently declared failed/offline with error user
 *   messages, so they surface as integrations that are not yet live.
 *
 * RESPONSIBILITIES:
 *   - Declare SaDeedsSource as a RegistryReferenceContract
 *   - Declare Property24Source as a CommercialMarketContract
 *     (waitlisted commercial API tier)
 *   - Declare status/health/capabilities and user-facing messaging for
 *     the sources UI
 *
 * ARCHITECTURE ROLE:
 *   Part of the map data-source catalog aggregated by
 *   src/sources/index.ts (ALL_SOURCES) and displayed on SourcesPage /
 *   SourceDetailPage and data-status components. These sources are
 *   queryable-only markers today; no live connector feeds them yet.
 *
 * KEY ELEMENTS:
 *   - SaDeedsSource: id 'deeds-registration', category
 *     'authoritative-registry', status 'failed', user message
 *     "Integration offline."
 *   - Property24Source: id 'property24', category 'commercial-market',
 *     status 'failed', user message "Waitlisted commercial API."
 *
 * DEPENDENCIES:
 *   - ../contracts/SourceExtensions (RegistryReferenceContract,
 *     CommercialMarketContract)
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constants)
 *   Output:
 *     MapSourceContract descriptors consumed by the sources registry
 *     and the sources/data-status UI (isQueryable true, no tiles)
 *
 * CHANGE NOTES:
 *   - Both sources carry isRenderable false and null MapLibre config
 *   - Property24 is a 'commercial-market' source with a pending API;
 *     flip status to 'live' only when a connector is implemented
 *
 * AI AGENT NOTES:
 *   - Keep registry/market sources typed via SourceExtensions; do not
 *     use the base MapSourceContract directly for these two
 * ============================================================
 */
import { RegistryReferenceContract, CommercialMarketContract } from '../contracts/SourceExtensions';

export const SaDeedsSource: RegistryReferenceContract = {
  id: 'deeds-registration',
  label: 'SA Deeds Registration',
  category: 'authoritative-registry',
  status: 'failed',
  health: 'offline',
  
  mapLibreSource: null,
  mapLibreLayers: [],
  
  license: 'Official Registry',
  attribution: 'Department of Agriculture, Land Reform and Rural Development',
  coverage: 'South Africa',
  
  isRenderable: false,
  isQueryable: true,
  
  userMessages: [
    {
      type: 'error',
      text: 'Integration offline.'
    }
  ]
};

export const Property24Source: CommercialMarketContract = {
  id: 'property24',
  label: 'Property24 Market Data',
  category: 'commercial-market',
  status: 'failed',
  health: 'offline',
  
  mapLibreSource: null,
  mapLibreLayers: [],
  
  license: 'Commercial',
  attribution: 'Property24',
  coverage: 'South Africa',
  
  isRenderable: false,
  isQueryable: true,
  
  userMessages: [
    {
      type: 'error',
      text: 'Waitlisted commercial API.'
    }
  ]
};
