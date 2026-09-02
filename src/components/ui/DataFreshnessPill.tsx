/**
 * ============================================================
 * FILE: src/components/ui/DataFreshnessPill.tsx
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
 * FILE: src/components/ui/DataFreshnessPill.tsx
 * PURPOSE:
 *   Small status pill indicating whether the current dataset is
 *   live/connected or not yet connected.
 *
 * RESPONSIBILITIES:
 *   - Render a "Not Yet Connected" pill when isLive is false
 *   - Render a "Live" pill with the last-updated date when connected
 *
 * ARCHITECTURE ROLE:
 *   Lightweight status indicator used inside data/source panels.
 *
 * KEY ELEMENTS:
 *   - DataFreshnessPill component
 *   - DataFreshnessPillProps interface (isLive, className, lastUpdated, status)
 *
 * DEPENDENCIES:
 *   - lucide-react (WifiOff, HardDriveDownload)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     isLive, lastUpdated, className props
 *   Output:
 *     Themed pill span
 *
 * CHANGE NOTES:
 *   - Status prop is currently unused by the render logic
 *
 * AI AGENT NOTES:
 *   - Keep pill accessible (text labels are descriptive on their own)
 * ============================================================
 */
import React from 'react';
import { cn } from '@/lib/utils';
import { WifiOff, HardDriveDownload } from 'lucide-react';

interface DataFreshnessPillProps {
  isLive?: boolean;
  className?: string;
  lastUpdated?: Date;
  status?: string;
}

export const DataFreshnessPill: React.FC<DataFreshnessPillProps> = ({ isLive = false, className, lastUpdated }) => {
  if (!isLive) {
    return (
      <span className={cn("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-surface-100 text-surface-500", className)}>
        <WifiOff className="h-3 w-3" />
        Not Yet Connected
      </span>
    );
  }

  return (
    <span className={cn("inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-700", className)}>
      <HardDriveDownload className="h-3 w-3" />
      {lastUpdated ? `Live - Updated ${lastUpdated.toLocaleDateString()}` : 'Live System'}
    </span>
  );
};
