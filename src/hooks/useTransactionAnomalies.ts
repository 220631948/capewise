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
  const transactionHistoryKey = JSON.stringify(transactionHistory || []);
  return useMemo(() => {
    if (disabled) return null;
    const parsedHistory = JSON.parse(transactionHistoryKey);
    return detectTransactionAnomalies(parsedHistory, localComparableMedianPrice);
  }, [
    transactionHistoryKey,
    localComparableMedianPrice,
    disabled
  ]);
}
