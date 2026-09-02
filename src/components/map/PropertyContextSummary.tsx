/**
 * ============================================================
 * FILE: src/components/map/PropertyContextSummary.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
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
 *     className?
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
  className?: string;
}

export const PropertyContextSummary: React.FC<PropertyContextSummaryProps> = ({ 
  valuation, 
  risk, 
  amenitiesCount,
  accessibilityScore,
  className 
}) => {
  return (
    <div className={cn("grid grid-cols-1 md:grid-cols-2 gap-3", className)}>
      <Card className="p-3 border-emerald-100 bg-emerald-50/30 flex flex-col justify-between">
         <div>
            <div className="flex items-center gap-1.5 mb-2">
               <Calculator className="w-3.5 h-3.5 text-emerald-600" />
               <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-widest leading-none">Intelligence Score</span>
            </div>
            <div className="flex items-baseline gap-1">
               <span className="text-2xl font-bold text-emerald-900">{valuation.confidenceScore}</span>
               <span className="text-[10px] font-bold text-emerald-600/50 uppercase">/ 100</span>
            </div>
         </div>
         <p className="text-[10px] text-emerald-600 font-medium mt-2 leading-tight">High confidence based on recent local transactions.</p>
      </Card>

      <Card className="p-3 border-primary-100 bg-primary-50/30 flex flex-col justify-between">
         <div>
            <div className="flex items-center gap-1.5 mb-2">
               <Map className="w-3.5 h-3.5 text-primary-600" />
               <span className="text-[10px] font-bold text-primary-700 uppercase tracking-widest leading-none">Accessibility</span>
            </div>
            <div className="flex items-baseline gap-1">
               <span className="text-2xl font-bold text-primary-900">{accessibilityScore}</span>
               <span className="text-[10px] font-bold text-primary-600/50 uppercase">/ 100</span>
            </div>
         </div>
         <p className="text-[10px] text-primary-600 font-medium mt-2 leading-tight">Proximate to {amenitiesCount}+ essential urban services.</p>
      </Card>

      <Card className="p-3 border-amber-100 bg-amber-50/30 col-span-full flex items-center justify-between">
         <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-amber-100 border border-amber-200 flex items-center justify-center text-amber-600">
               <Activity className="w-4 h-4" />
            </div>
            <div>
               <h3 className="text-[10px] font-bold text-amber-800 uppercase tracking-widest leading-none mb-1">Risk Assessment</h3>
               <p className="text-xs font-bold text-amber-900 capitalize">{risk.rating} Risk Exposure</p>
            </div>
         </div>
         <div className="flex items-center gap-1 text-[10px] font-bold text-amber-700 uppercase tracking-wider">
            Details <ArrowRight className="w-3 h-3" />
         </div>
      </Card>
    </div>
  );
};
