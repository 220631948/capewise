/**
 * ============================================================
 * FILE: src/types/anomaly.ts
 * PURPOSE:
 *   Defines contracts for transaction anomaly detection output — how
 *   suspicious property transactions are scored, classified by severity,
 *   and explained.
 *
 * RESPONSIBILITIES:
 *   - Shape severity classification, reason codes, and the scored result.
 *
 * ARCHITECTURE ROLE:
 *   Produced by src/services/anomalyService.ts, surfaced through
 *   src/hooks/useTransactionAnomalies.ts, and rendered by
 *   src/components/transactions/TransactionAnomalyPanel.tsx.
 *
 * KEY ELEMENTS:
 *   - AnomalySeverity ('Low' | 'Medium' | 'High' | 'Critical')
 *   - AnomalyReason (code, description)
 *   - TransactionAnomalyResult (score, severity, reasons, confidence,
 *     evaluatedAt)
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * DATA FLOW:
 *   Input:
 *     anomalyService computes score/severity/reasons for a transaction.
 *   Output:
 *     useTransactionAnomalies loads results into TransactionAnomalyPanel.
 *
 * CHANGE NOTES:
 *   - score and confidence are fixed 0-100 scales — do not rescale without
 *     updating consumers.
 *   - Severity union changes may break severity-colored UI switches.
 *   - Reason codes are used for stable, localizable messaging.
 *
 * AI AGENT NOTES:
 *   - Keep scores on the 0-100 scale and reason codes stable.
 *   - Do not duplicate these shapes in the service or panel.
 * ============================================================
 */
export type AnomalySeverity = 'Low' | 'Medium' | 'High' | 'Critical';

export interface AnomalyReason {
  code: string;
  description: string;
}

export interface TransactionAnomalyResult {
  score: number; // 0-100
  severity: AnomalySeverity;
  reasons: AnomalyReason[];
  confidence: number; // 0-100
  evaluatedAt: string;
}
