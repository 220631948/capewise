/**
 * ============================================================
 * FILE: src/services/permitwise/epcAdvisoryDisclaimer.ts
 * PURPOSE:
 *   Zero-dependency canonical advisory disclaimer for DMRE GN 700
 *   Energy Performance Certificate (EPC), SANS 1544, SANS 10400-XA,
 *   and EDGE screenings and EPC_COMPLIANCE_PACK checkout flows.
 *
 * RESPONSIBILITIES:
 *   - Export EPC_ADVISORY_DISCLAIMER as a lightweight leaf constant
 *     without pulling in epcComplianceScreener, geminiService, or Firebase
 *
 * ARCHITECTURE ROLE:
 *   Leaf constant module imported by CommercialSnapshotCheckoutModal.tsx
 *   so the lazy checkout modal stays lightweight and fast to load without
 *   initializing Firestore or Gemini AI on import.
 *
 * KEY ELEMENTS:
 *   - EPC_ADVISORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - None (zero runtime imports)
 *
 * DATA FLOW:
 *   Input:  None
 *   Output: Canonical DMRE EPC / SANS 1544 / SANS 10400-XA advisory disclaimer string
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Created as a zero-dependency leaf module mirroring
 *     liquorStatutoryDisclaimer.ts so CommercialSnapshotCheckoutModal does
 *     not transitively import geminiService/firebase via epcComplianceScreener.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of runtime imports so lazy checkout chunks do not
 *     pull in Firebase/Firestore or solar/massing services.
 *   - Keep wording byte-identical to EPC_ADVISORY_DISCLAIMER in
 *     src/services/permitwise/epcComplianceScreener.ts.
 * ============================================================
 */

export const EPC_ADVISORY_DISCLAIMER =
  'Indicative advisory screening only. This output is NOT a legal Energy Performance Certificate (EPC) issued by a SANAS-accredited inspection body under SANS 1544 and does not constitute formal SANS 10400-XA or EDGE certification.';
