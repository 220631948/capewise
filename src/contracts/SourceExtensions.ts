/**
 * ============================================================
 * FILE: src/contracts/SourceExtensions.ts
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
 * FILE: src/contracts/SourceExtensions.ts
 * PURPOSE:
 *   Extends the base MapSourceContract with specialized source
 *   contracts: aerial/analytical imagery, authoritative registry
 *   references and commercial market data, each narrowing the source
 *   category and adding source-specific metadata fields.
 *
 * RESPONSIBILITIES:
 *   - Declare AerialImageryContract (imagery categories)
 *   - Declare RegistryReferenceContract (authoritative-registry)
 *   - Declare CommercialMarketContract (commercial-market, api tier)
 *
 * ARCHITECTURE ROLE:
 *   Contract extension layer building on MapSourceContract for the
 *   map engine and data-source adapters.
 *
 * KEY ELEMENTS:
 *   - AerialImageryContract, RegistryReferenceContract,
 *     CommercialMarketContract
 *
 * DEPENDENCIES:
 *   - ./MapSourceContract (MapSourceContract, SourceCategory)
 *
 * DATA FLOW:
 *   Input:
 *     none (type declarations only)
 *   Output:
 *     Extended contracts consumed by imagery/registry/market connectors
 *
 * CHANGE NOTES:
 *   - None.
 *
 * AI AGENT NOTES:
 *   - CommercialMarketContract adds an apiTier field (free|premium|enterprise).
 * ============================================================
 */
import { MapSourceContract } from './MapSourceContract';

export interface AerialImageryContract extends MapSourceContract {
  category: 'open-contextual' | 'analytical-imagery';
  resolution?: string;
  acquisitionDate?: string;
}

export interface RegistryReferenceContract extends MapSourceContract {
  category: 'authoritative-registry';
  registryId?: string;
}

export interface CommercialMarketContract extends MapSourceContract {
  category: 'commercial-market';
  apiTier?: 'free' | 'premium' | 'enterprise';
}
