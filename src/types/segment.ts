/**
 * ============================================================
 * FILE: src/types/segment.ts
 * PURPOSE:
 *   Defines contracts for market segmentation — classifying a property
 *   into one of the CoCT market segments with confidence and drivers.
 *
 * RESPONSIBILITIES:
 *   - Shape the segment union, segment drivers, and the result.
 *
 * ARCHITECTURE ROLE:
 *   Produced by src/services/segmentService.ts, loaded via
 *   src/hooks/useMarketSegments.ts, and rendered by
 *   src/components/segments/MarketSegmentsPanel.tsx.
 *
 * KEY ELEMENTS:
 *   - MarketSegment union ('High-Density Urban', 'Suburban Family Housing',
 *     'Coastal Premium', 'Mixed-Use Corridor', 'Commercial / Industrial',
 *     'Peri-Urban', 'Rural / Agricultural', 'Uncategorized')
 *   - SegmentDriver (feature, impact)
 *   - MarketSegmentResult (segment, confidence, drivers,
 *     topComparableCluster, evaluatedAt)
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * DATA FLOW:
 *   Input:
 *     segmentService classifies a property into a segment with drivers.
 *   Output:
 *     MarketSegmentsPanel displays segment, confidence, and drivers.
 *
 * CHANGE NOTES:
 *   - Changing the segment union breaks classification logic and labels.
 *   - 'Uncategorized' is the fallback — keep it in the union.
 *
 * AI AGENT NOTES:
 *   - Confidence is 0-100.
 *   - Do not duplicate segment types in service or panel.
 * ============================================================
 */
export type MarketSegment = 
  | 'High-Density Urban'
  | 'Suburban Family Housing'
  | 'Coastal Premium'
  | 'Mixed-Use Corridor'
  | 'Commercial / Industrial'
  | 'Peri-Urban'
  | 'Rural / Agricultural'
  | 'Uncategorized';

export interface SegmentDriver {
  feature: string;
  impact: string;
}

export interface MarketSegmentResult {
  segment: MarketSegment;
  confidence: number; // 0-100
  drivers: SegmentDriver[];
  topComparableCluster: string;
  evaluatedAt: string;
}
