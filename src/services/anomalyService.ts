/**
 * ============================================================
 * FILE: src/services/anomalyService.ts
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
 * FILE: src/services/anomalyService.ts
 * PURPOSE:
 *   Provides transaction anomaly detection logic for property transfers. It identifies
 *   suspicious activities such as rapid flips, rapid markup spikes, and same-day transfers.
 *
 * RESPONSIBILITIES:
 *   - Sort property transactions by date ascending.
 *   - Detect rapid transaction flips occurring under 180 days.
 *   - Evaluate extreme high/low outlier transaction prices relative to local median pricing.
 *   - Compute aggregate anomaly scores, severity ratings, and descriptive reason codes.
 *
 * ARCHITECTURE ROLE:
 *   A pure utility service in the business logic layer, consumed by valuation and spatial workflows.
 *
 * KEY ELEMENTS:
 *   - detectTransactionAnomalies: The main export function running the detection algorithms.
 *   - getUniqueReasons: Internal helper to deduplicate anomaly reason objects.
 *
 * DEPENDENCIES:
 *   - ../types/anomaly (TransactionAnomalyResult, AnomalySeverity, AnomalyReason types)
 *
 * DATA FLOW:
 *   Input:
 *     - transactions: Transaction[]
 *     - localComparableMedianPrice?: number
 *   Output:
 *     - TransactionAnomalyResult | null (containing score, severity, reasons, confidence, evaluatedAt)
 *
 * CHANGE NOTES:
 *   - Relies on pure mathematical and rules-based logic with no side effects.
 *   - Lowers confidence score by 20 if no local comparable median price is supplied.
 *
 * AI AGENT NOTES:
 *   - To add new rules (e.g., suspicious buyer/seller relationships), extend the Transaction interface and getUniqueReasons logic.
 * ============================================================
 */
import { TransactionAnomalyResult, AnomalySeverity, AnomalyReason } from '../types/anomaly';

interface Transaction {
  date: string;
  price: number;
  type: string;
}

export function detectTransactionAnomalies(
  transactions: Transaction[],
  localComparableMedianPrice?: number
): TransactionAnomalyResult | null {
  if (!transactions || transactions.length === 0) {
    return null;
  }

  const timestamp = new Date().toISOString();
  let score = 0;
  const reasons: AnomalyReason[] = [];
  let confidence = 80;

  // Sort transactions by date ascending
  const sorted = [...transactions]
    .filter(t => !!t.date)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  if (sorted.length < 2) {
     if (sorted.length === 1 && localComparableMedianPrice && sorted[0].price > 0) {
        // Just one transaction, check outlier
        const price = sorted[0].price;
        if (price > localComparableMedianPrice * 3) {
           score += 40;
           reasons.push({ code: 'PRICE_EXTREME_HIGH', description: 'Transaction price is significantly higher than local comparables.'});
        } else if (price < localComparableMedianPrice * 0.2) {
           score += 40;
           reasons.push({ code: 'PRICE_EXTREME_LOW', description: 'Transaction price is significantly lower than local market context.'});
        }
     }
     if (reasons.length === 0) return null; // No anomalies for single/zero transactions unless extreme
  }

  // Check rapid flips
  for (let i = 1; i < sorted.length; i++) {
    const t0 = sorted[i - 1];
    const t1 = sorted[i];

    const d0 = new Date(t0.date).getTime();
    const d1 = new Date(t1.date).getTime();
    const daysBetween = (d1 - d0) / (1000 * 60 * 60 * 24);

    if (daysBetween >= 0 && daysBetween < 180) { // Under 6 months
      score += 30;
      reasons.push({ code: 'RAPID_FLIP', description: `Multiple transfers detected within a short period (${Math.round(daysBetween)} days).`});
      
      // Check if price jumped suspiciously during rapid flip
      if (t0.price > 0 && t1.price > t0.price * 1.8) {
         score += 40;
         reasons.push({ code: 'RAPID_FLIP_MARKUP', description: `Value increased disproportionately during a rapid transfer sequence.`});
      }
    }

    if (t0.date === t1.date && t0.type !== t1.type) {
       score += 20;
       reasons.push({ code: 'SAME_DAY_MULTI_TRANSFER', description: 'Multiple conflicting or sequential record types on the same day.'});
    }
  }

  if (score === 0) return null;

  score = Math.min(score, 100);

  let severity: AnomalySeverity = 'Low';
  if (score >= 80) severity = 'Critical';
  else if (score >= 60) severity = 'High';
  else if (score >= 30) severity = 'Medium';

  // Lower confidence if missing local market data
  if (!localComparableMedianPrice) {
     confidence -= 20;
  }

  return {
    score,
    severity,
    reasons: getUniqueReasons(reasons),
    confidence,
    evaluatedAt: timestamp
  };
}

function getUniqueReasons(reasons: AnomalyReason[]): AnomalyReason[] {
  const seen = new Set<string>();
  return reasons.filter(r => {
    if (seen.has(r.code)) return false;
    seen.add(r.code);
    return true;
  });
}
