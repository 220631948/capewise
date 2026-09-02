/**
 * ============================================================
 * FILE: src/hooks/useTransactionAnomalies.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
 * FILE: src/hooks/useTransactionAnomalies.ts
 * PURPOSE:
 *   Memoized hook that flags anomalous property transactions using the
 *   anomalyService, comparing a transaction history against a local comparable
 *   median price.
 *   Returns null when disabled so callers can skip detection.
 *
 * RESPONSIBILITIES:
 *   - Detect transaction anomalies from history + comparable median
 *   - Memoize the anomaly result across dependency changes
 *
 * ARCHITECTURE ROLE:
 *   Thin analytical wrapper feeding anomaly flags into property views.
 *
 * KEY ELEMENTS:
 *   - useTransactionAnomalies(props)
 *   - returns TransactionAnomalyResult | null
 *
 * DEPENDENCIES:
 *   - react (useMemo)
 *   - ../services/anomalyService (detectTransactionAnomalies)
 *   - ../types/anomaly (TransactionAnomalyResult)
 *
 * DATA FLOW:
 *   Input:
 *     transactionHistory, localComparableMedianPrice, disabled
 *   Output:
 *     TransactionAnomalyResult or null
 *
 * CHANGE NOTES:
 *   - transactionHistory is serialized for deep memo compare
 *
 * AI AGENT NOTES:
 *   - Keep props aligned with detectTransactionAnomalies's signature.
 * ============================================================
 */
import { useMemo } from 'react';
import { detectTransactionAnomalies } from '../services/anomalyService';
import { TransactionAnomalyResult } from '../types/anomaly';

interface UseTransactionAnomaliesProps {
  transactionHistory?: { date: string; price: number; type: string }[];
  localComparableMedianPrice?: number;
  disabled?: boolean;
}

export function useTransactionAnomalies({
  transactionHistory,
  localComparableMedianPrice,
  disabled
}: UseTransactionAnomaliesProps): TransactionAnomalyResult | null {
  return useMemo(() => {
    if (disabled) return null;
    return detectTransactionAnomalies(transactionHistory || [], localComparableMedianPrice);
  }, [
    JSON.stringify(transactionHistory), // Use stringify for array deep compare on primitive properties
    localComparableMedianPrice,
    disabled
  ]);
}
