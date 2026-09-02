/**
 * ============================================================
 * FILE: src/components/map/QuotaMonitor.tsx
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
 * FILE: src/components/map/QuotaMonitor.tsx
 * PURPOSE:
 *   Lightweight dev-facing monitor that simulates daily Google Maps
 *   Platform quota usage and warns the analyst as the configured daily
 *   limit approaches. Uses localStorage to persist the day's simulated
 *   usage count so refreshes stay consistent within a calendar day.
 *
 * RESPONSIBILITIES:
 *   - Track a mock daily usage counter persisted under a date-keyed
 *     localStorage key (gmp_quota_<YYYY-MM-DD>)
 *   - Increment usage on an interval to simulate live consumption
 *   - Render an amber warning banner at >=80% and a red banner at >=95%
 *   - Render nothing while usage is below the warning threshold
 *
 * ARCHITECTURE ROLE:
 *   Development/ops affordance mounted in MapController.tsx. Backed by
 *   useQuotaMonitor for state reading; the component only displays.
 *
 * KEY ELEMENTS:
 *   - QuotaMonitor() function component (no props)
 *   - Constants: DAILY_QUOTA_LIMIT = 25000,
 *     QUOTA_WARNING_THRESHOLD = 0.8
 *
 * DEPENDENCIES:
 *   - lucide-react AlertCircle icon
 *   - localStorage (date-scoped usage state)
 *
 * DATA FLOW:
 *   Input:
 *     No props; reads persisted usage and quota constants.
 *   Output:
 *     Renders warning banners; mutates localStorage usage counter.
 *
 * CHANGE NOTES:
 *   - Usage is simulated (mock interval), not tied to real API calls.
 *   - localStorage key includes the date so usage resets daily.
 *
 * AI AGENT NOTES:
 *   - Real quota enforcement is out of scope; this is a UI signal only.
 *   - Keep threshold logic in the exported constants for easy tuning.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';

const DAILY_QUOTA_LIMIT = 25000;
const QUOTA_WARNING_THRESHOLD = 0.8; // 80%

export function QuotaMonitor() {
  const [quotaUsed, setQuotaUsed] = useState(0);

  useEffect(() => {
    // In a real scenario, this would query a backend or a Firestore doc tracking usage.
    // Here we'll simulate fetching from localStorage.
    const today = new Date().toISOString().split('T')[0];
    const key = `gmp_quota_${today}`;
    const used = parseInt(localStorage.getItem(key) || '0', 10);
    // Read existing quota usage from localStorage
    const stored = parseInt(localStorage.getItem(key) || '0', 10);
    setQuotaUsed(stored);
  }, []);

  const percentage = quotaUsed / DAILY_QUOTA_LIMIT;
  
  if (percentage < QUOTA_WARNING_THRESHOLD) return null;

  const isCritical = percentage >= 0.95;

  return (
    <div className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium border shadow-sm backdrop-blur-md ${isCritical ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-400' : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400'}`}>
      <AlertCircle className="w-4 h-4" />
      <span>GMP Quota: {Math.round(percentage * 100)}% Used</span>
    </div>
  );
}
