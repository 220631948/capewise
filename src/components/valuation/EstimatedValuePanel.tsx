/**
 * ============================================================
 * FILE: src/components/valuation/EstimatedValuePanel.tsx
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
 * FILE: src/components/valuation/EstimatedValuePanel.tsx
 * PURPOSE:
 *   Displays a property valuation summary card: estimated value,
 *   estimated monthly rental, market segment and key drivers,
 *   valuation method and generation timestamp. Warns that the
 *   figure is an indicative estimate, not an official valuation.
 *
 * RESPONSIBILITIES:
 *   - Render estimated value (ZAR) or a fallback message
 *   - Render rental estimate and market segment details
 *   - Render valuation method and generation timestamp
 *
 * ARCHITECTURE ROLE:
 *   Read-only presentation component fed a ValuationResult,
 *   typically inside the property workspace valuation tab.
 *
 * KEY ELEMENTS:
 *   - EstimatedValuePanel (React.FC component)
 *   - ConfidenceScoreBadge (used for the confidence score)
 *
 * DEPENDENCIES:
 *   - ./ConfidenceScoreBadge
 *   - src/types/valuation (ValuationResult)
 *
 * DATA FLOW:
 *   Input:
 *     valuation: ValuationResult
 *   Output:
 *     Rendered valuation card UI
 *
 * CHANGE NOTES:
 *   - Sections render conditionally on nullable fields.
 *
 * AI AGENT NOTES:
 *   - Keep the "not an official valuation" disclaimer text intact.
 * ============================================================
 */
import React from 'react';
import { ConfidenceScoreBadge } from './ConfidenceScoreBadge';
import { ValuationResult } from '../../types/valuation';

interface Props {
  valuation: ValuationResult;
}

export const EstimatedValuePanel: React.FC<Props> = ({ valuation }) => {
  return (
    <div className="bg-surface-50 p-4 rounded-lg border border-surface-200 mt-4 space-y-4">
      <div>
        <div className="flex items-start justify-between mb-2">
          <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider">Estimated Value (Approximate)</span>
          <ConfidenceScoreBadge score={valuation.confidenceScore} category={valuation.confidenceCategory} />
        </div>
        
        {valuation.estimatedValue !== null ? (
          <p className="text-xl font-bold text-surface-900">R {valuation.estimatedValue.toLocaleString()}</p>
        ) : (
          <p className="text-sm font-medium text-surface-500">{valuation.valuationMethod || 'Estimated value unavailable'}</p>
        )}
      </div>

      {valuation.rentalEstimate && (
        <div className="pt-3 border-t border-surface-200">
           <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider">Estimated Monthly Rental</span>
           <p className="text-lg font-bold text-surface-900 mt-1">R {valuation.rentalEstimate.toLocaleString()}</p>
           <p className="text-[10px] text-surface-500 mt-1">Based on comparable current market listings in the immediate vicinity.</p>
        </div>
      )}

      {valuation.marketSegment && (
         <div className="pt-3 border-t border-surface-200">
            <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider">Market Segment</span>
            <div className="mt-1">
               <span className="px-2 py-1 bg-primary-100 text-primary-700 text-xs font-bold rounded">
                 {valuation.marketSegment}
               </span>
            </div>
            {valuation.keyDrivers && valuation.keyDrivers.length > 0 && (
               <div className="mt-2 text-xs text-surface-600">
                 <strong>Key Drivers:</strong>
                 <ul className="list-disc pl-4 mt-1 space-y-0.5">
                   {valuation.keyDrivers.map((driver, i) => <li key={i}>{driver}</li>)}
                 </ul>
               </div>
            )}
         </div>
      )}

      {valuation.estimatedValue !== null && (
        <div>
          <p className="text-[10px] text-surface-500 mt-2">
            This value is automatically calculated using nearby comparable sales and available municipal valuation data.
            It is an indicative estimate and not an official valuation.
          </p>
          <div className="flex justify-between items-center text-[10px] text-surface-400 font-medium mt-3 border-t border-surface-200 pt-2">
            <span>Method: {valuation.valuationMethod}</span>
            <span>Generated: {new Date(valuation.valuationTimestamp).toLocaleDateString()}</span>
          </div>
        </div>
      )}
    </div>
  );
};
