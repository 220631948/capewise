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
