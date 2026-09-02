/**
 * ============================================================
 * FILE: src/types/property.ts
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
 * FILE: src/types/property.ts
 * PURPOSE:
 *   Defines the aggregate property container that ties a cadastral record
 *   (id/erf, address, location) to its model outputs (valuation, risk,
 *   forecast, rental, segmentation). The central domain object the
 *   property UI operates on.
 *
 * RESPONSIBILITIES:
 *   - Shape PropertyData and its optional model-output fields, metadata,
 *     and tenant scoping.
 *
 * ARCHITECTURE ROLE:
 *   Imports the shared result types from sibling modules (valuation, risk,
 *   forecast, rental, segment). Consumed by property detail pages/panels
 *   and the backend indexing pipeline that persists property documents.
 *
 * KEY ELEMENTS:
 *   - PropertyData interface (id, erfNumber, address, location, tenantId,
 *     valuation, risk, forecast, rental, segmentation, lastUpdated, status,
 *     propertyType)
 *
 * DEPENDENCIES:
 *   - ./valuation (ValuationResult)
 *   - ./risk (PropertyRiskResult)
 *   - ./forecast (PriceForecastResult)
 *   - ./rental (RentalEstimateResult)
 *   - ./segment (MarketSegmentResult)
 *
 * DATA FLOW:
 *   Input:
 *     Model services (valuationService, riskService, forecastService,
 *     rentalService, segmentService) fill the output fields.
 *   Output:
 *     Property UI and indexing read the aggregated record.
 *
 * CHANGE NOTES:
 *   - Adding/removing a model-output field breaks indexing and every panel
 *     that consumes PropertyData.
 *   - status is 'active' | 'archived'; location is {lat, lng}.
 *
 * AI AGENT NOTES:
 *   - Keep model outputs optional so partial/undervalued records stay valid.
 *   - id is the erf number or internal document ID — document this in code.
 * ============================================================
 */
import { ValuationResult } from './valuation';
import { PropertyRiskResult } from './risk';
import { PriceForecastResult } from './forecast';
import { RentalEstimateResult } from './rental';
import { MarketSegmentResult } from './segment';

export interface PropertyData {
  id: string; // Document ID (usually erf number or internal ID)
  erfNumber?: string;
  address?: string;
  location?: { lat: number; lng: number };
  tenantId?: string; // For multi-tenancy
  
  // Model Outputs
  valuation?: ValuationResult;
  risk?: PropertyRiskResult;
  forecast?: PriceForecastResult;
  rental?: RentalEstimateResult;
  segmentation?: MarketSegmentResult;

  // Metadata
  lastUpdated: string | Date;
  status: 'active' | 'archived';
  propertyType?: string;
}
