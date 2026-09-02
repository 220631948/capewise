/**
 * ============================================================
 * FILE: src/services/segmentService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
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
 * FILE: src/services/segmentService.ts
 * PURPOSE:
 *   Classifies a CapeWise parcel into a residential/commercial market
 *   segment using heuristic rules over parcel size, zoning, coastal
 *   proximity, valuation, and municipality.
 *
 * RESPONSIBILITIES:
 *   - Evaluate rule chains (coastal premium, rural/agri, commercial,
 *     mixed-use, high-density, suburban) in priority order.
 *   - Emit a MarketSegment label, a 10-100 confidence score, and the
 *     SegmentDriver features that justify the classification.
 *   - Derive a human-readable topComparableCluster name (optionally
 *     suffixed with municipality).
 *   - Return an explicit 'Uncategorized' result when too little data is
 *     supplied.
 *
 * ARCHITECTURE ROLE:
 *   Pure analytical utility consumed by parcel-inspector and portfolio
 *   analysis panels to label property segments. Stateless and
 *   deterministic; no I/O.
 *
 * KEY ELEMENTS:
 *   - determineMarketSegment(areaSqm?, zoning?, distanceToCoast?,
 *     valuation?, municipality?): MarketSegmentResult.
 *
 * DEPENDENCIES:
 *   - ../types/segment (MarketSegmentResult, MarketSegment, SegmentDriver)
 *
 * DATA FLOW:
 *   Input:
 *     Optional parcel attributes from feature properties or computed
 *     analytics.
 *   Output:
 *     MarketSegmentResult with segment label, confidence, drivers, cluster
 *     name, and evaluatedAt timestamp.
 *
 * CHANGE NOTES:
 *   - Coastal threshold is < 1500m; premium segment additionally requires
 *     valuation > R3m.
 *   - Confidence is decremented for missing zoning (-20), areaSqm (-20),
 *     and valuation (-10), then clamped to [10, 100].
 *   - Default fallback for mid-sized parcels is 'Suburban Family Housing'
 *     at confidence 40.
 *   - Empty inputs return 'Uncategorized' at confidence 10.
 *
 * AI AGENT NOTES:
 *   - Keep the rule ordering stable — earlier branches win over later ones
 *     (coastal > rural > commercial > mixed-use > high-density).
 *   - Segment strings are UI-facing; renaming requires updating type
 *     unions in ../types/segment.
 * ============================================================
 */

import { MarketSegmentResult, MarketSegment, SegmentDriver } from '../types/segment';

export function determineMarketSegment(
  areaSqm?: number,
  zoning?: string,
  distanceToCoast?: number | null,
  valuation?: number,
  municipality?: string
): MarketSegmentResult {
  const timestamp = new Date().toISOString();
  
  if (!areaSqm && !zoning && !municipality) {
    return {
      segment: 'Uncategorized',
      confidence: 10,
      drivers: [{ feature: 'Missing Data', impact: 'Insufficient attributes for segmentation' }],
      topComparableCluster: 'Unknown',
      evaluatedAt: timestamp
    };
  }

  let segment: MarketSegment;
  let confidence: number;
  const drivers: SegmentDriver[] = [];
  let cluster = 'General Municipal';

  const isCoastal = typeof distanceToCoast === 'number' && distanceToCoast < 1500;
  const isLarge = areaSqm && areaSqm > 10000;
  const isSmall = areaSqm && areaSqm < 400;
  const isCommercial = zoning && (zoning.toLowerCase().includes('commer') || zoning.toLowerCase().includes('indus') || zoning.toLowerCase().includes('busin'));
  const isMixedUse = zoning && (zoning.toLowerCase().includes('mixed') || zoning.toLowerCase().includes('mu'));
  const isAgri = zoning && (zoning.toLowerCase().includes('agri') || zoning.toLowerCase().includes('rural'));

  if (isCoastal && valuation && valuation > 3000000) {
    segment = 'Coastal Premium';
    confidence = 85;
    drivers.push({ feature: 'Proximity to Coast', impact: 'Less than 1.5km from coastline' });
    drivers.push({ feature: 'Valuation', impact: 'High municipal or estimated valuation' });
    cluster = 'Beachfront & Coastal Estate';
  } else if (isAgri || (isLarge && !isCommercial)) {
    segment = areaSqm && areaSqm > 50000 ? 'Rural / Agricultural' : 'Peri-Urban';
    confidence = 80;
    drivers.push({ feature: 'Zoning/Size', impact: isAgri ? 'Agricultural zoning' : 'Large parcel size indicative of peri-urban/rural' });
    cluster = 'Farms & Smallholdings';
  } else if (isCommercial) {
    segment = 'Commercial / Industrial';
    confidence = 90;
    drivers.push({ feature: 'Zoning', impact: 'Zoned for commercial, retail, or industrial use' });
    cluster = 'Business Parks & Corridors';
  } else if (isMixedUse) {
    segment = 'Mixed-Use Corridor';
    confidence = 85;
    drivers.push({ feature: 'Zoning', impact: 'Mixed-use zoning classification' });
    cluster = 'Urban Arterial';
  } else if (isSmall) {
    segment = 'High-Density Urban';
    confidence = 75;
    drivers.push({ feature: 'Parcel Size', impact: 'Compact footprint (< 400sqm)' });
    cluster = 'Townhouses & Urban Infill';
  } else if (areaSqm && areaSqm >= 400 && areaSqm <= 2000) {
    segment = 'Suburban Family Housing';
    confidence = 80;
    drivers.push({ feature: 'Parcel Size', impact: 'Standard residential scale (400-2000sqm)' });
    cluster = 'Established Suburbia';
  } else {
    segment = 'Suburban Family Housing'; // Default fallback for mid-sized
    confidence = 40;
    drivers.push({ feature: 'Fallback', impact: 'Defaulted based on general municipal average' });
  }

  if (municipality) {
     cluster = `${cluster} - ${municipality}`;
  }

  // Adjust confidence based on available data
  if (!zoning) confidence -= 20;
  if (!areaSqm) confidence -= 20;
  if (!valuation) confidence -= 10;

  return {
    segment,
    confidence: Math.max(10, Math.min(100, confidence)),
    drivers,
    topComparableCluster: cluster,
    evaluatedAt: timestamp
  };
}
