/**
 * ============================================================
 * FILE: src/components/map/PropertyContextSummary.tsx
 * PURPOSE:
 *   Renders a compact grid of score cards summarizing a property's
 *   context: valuation level, risk posture, nearby amenities count, and
 *   accessibility score. Gives analysts an at-a-glance profile header
 *   for the selected parcel.
 *
 * RESPONSIBILITIES:
 *   - Render four derived metric cards (intelligence score, valuation,
 *     risk, amenities/accessibility)
 *   - Format numeric props into readable ZAR/count values
 *   - Remain responsive across narrow drawer widths
 *
 * ARCHITECTURE ROLE:
 *   Consumed by RightDetailDrawer.tsx as part of the property overview
 *   header. Pure presentation; scores are computed upstream.
 *
 * KEY ELEMENTS:
 *   - PropertyContextSummary (default component)
 *   - Props: valuation, risk, amenitiesCount, accessibilityScore,
 *     countsUnavailable?, className?
 *
 * DEPENDENCIES:
 *   - Card and cn from '@/components/ui' / '@/lib/utils'
 *   - lucide-react icons (Map, Calculator, Activity, ArrowRight)
 *
 * DATA FLOW:
 *   Input:
 *     Pre-computed metrics from the parent drawer.
 *   Output:
 *     Rendered metric cards; no Firestore or API access.
 *
 * CHANGE NOTES:
 *   - Risk and scores arrive pre-normalized; do not recompute here.
 *   - Currency formatting assumes ZAR (en-ZA conventions).
 *   - 2026-09-05 a11y: converted Details div to native button, hid decorative icon.
 *   - 2026-11-08: Added an explicit `countsUnavailable` contract. Previously the
 *     component rendered whatever number it was handed, and its only caller passed
 *     the literals 12 and 85 for amenity count and accessibility score, so an
 *     unsourced placeholder read as real data. With the flag set (or a 0 value)
 *     the accessibility tile shows "Not yet measured" and the amenity line states
 *     that no sourced count exists. Also tokenised the remaining emerald and amber
 *     utilities to state-success / state-warning per the design contract.
 *
 * AI AGENT NOTES:
 *   - Keep on surface-* / primary-* tokens per the design contract.
 *   - Do not move scoring logic into this component.
 * ============================================================
 */
import React from 'react';
import { Map, Calculator, Activity, ArrowRight } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { cn } from '@/lib/utils';

interface PropertyContextSummaryProps {
  valuation: any;
  risk: any;
  amenitiesCount: number;
  accessibilityScore: number;
  /**
   * When true, no sourced amenity/accessibility figure was supplied by the caller.
   * The panel then shows an explicit "not yet measured" state instead of a number.
   * The previous contract silently rendered whatever number was passed in, so a
   * placeholder read to the user as a real accessibility score.
   */
  countsUnavailable?: boolean;
  className?: string;
}

export const PropertyContextSummary: React.FC<PropertyContextSummaryProps> = ({
  valuation,
  risk,
  amenitiesCount,
  accessibilityScore,
  countsUnavailable = false,
  className,
}) => {
  const hasAccessibilityScore = !countsUnavailable && accessibilityScore > 0;
  const hasAmenitiesCount = !countsUnavailable && amenitiesCount > 0;
  return (
    <div className={cn('grid grid-cols-1 md:grid-cols-2 gap-3', className)}>
      <Card className="p-3 border-state-success/30 bg-state-success/10 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-1.5 mb-2">
            <Calculator className="w-3.5 h-3.5 text-state-success" />
            <span className="text-[10px] font-bold text-state-success uppercase tracking-widest leading-none">
              Intelligence Score
            </span>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-2xl font-bold text-state-success">
              {valuation.confidenceScore}
            </span>
            <span className="text-[10px] font-bold text-state-success/50 uppercase">/ 100</span>
          </div>
        </div>
        <p className="text-[10px] text-state-success font-medium mt-2 leading-tight">
          High confidence based on recent local transactions.
        </p>
      </Card>

      <Card className="p-3 border-primary-100 bg-primary-50/30 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-1.5 mb-2">
            <Map className="w-3.5 h-3.5 text-primary-600" />
            <span className="text-[10px] font-bold text-primary-700 uppercase tracking-widest leading-none">
              Accessibility
            </span>
          </div>
          {hasAccessibilityScore ? (
            <div className="flex items-baseline gap-1">
              <span className="text-2xl font-bold text-primary-900">{accessibilityScore}</span>
              <span className="text-[10px] font-bold text-primary-600/50 uppercase">/ 100</span>
            </div>
          ) : (
            <p className="text-xs font-semibold text-primary-800">Not yet measured</p>
          )}
        </div>
        {hasAmenitiesCount ? (
          <p className="text-[10px] text-primary-600 font-medium mt-2 leading-tight">
            Proximate to {amenitiesCount}+ essential urban services.
          </p>
        ) : (
          <p className="text-[10px] text-primary-600 font-medium mt-2 leading-tight">
            No sourced amenity or accessibility count is available for this parcel yet.
          </p>
        )}
      </Card>

      <Card className="p-3 border-state-warning/30 bg-state-warning/10 col-span-full flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-full bg-state-warning/15 border border-state-warning/30 flex items-center justify-center text-state-warning">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-[10px] font-bold text-state-warning uppercase tracking-widest leading-none mb-1">
              Risk Assessment
            </h3>
            <p className="text-xs font-bold text-state-warning capitalize">
              {risk.rating} Risk Exposure
            </p>
          </div>
        </div>
        <button
          type="button"
          className="flex items-center gap-1 text-[10px] font-bold text-state-warning uppercase tracking-wider"
        >
          Details <ArrowRight aria-hidden="true" className="w-3 h-3" />
        </button>
      </Card>
    </div>
  );
};
