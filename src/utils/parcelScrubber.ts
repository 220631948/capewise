/**
 * ============================================================
 * FILE: src/utils/parcelScrubber.ts
 * PURPOSE:
 *   Pure PII scrubber for parcel payloads shared between client
 *   (src/services/geminiService.ts) and server (src/server/routes/geminiRoutes.ts)
 *   without pulling browser Firebase SDK imports into Node server routes.
 *
 * RESPONSIBILITIES:
 *   - Strip owner/PII keys from parcel objects before any LLM prompt assembly.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure TypeScript utility consumed by geminiService.scrubParcelData
 *   and server-side areaSummary synthesis.
 *
 * KEY ELEMENTS:
 *   - scrubParcelData<T extends Record<string, unknown>>(parcel: T): T
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: Parcel-shaped object
 *   Output: Shallow-cloned object with owner/PII fields removed
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from geminiService.ts so server resolvers can call
 *     scrubParcelData alongside scrubObject without importing client Firebase.
 *
 * AI AGENT NOTES:
 *   - Keep key list synchronized with src/server/middleware/llmPayloadScrubber.ts.
 * ============================================================
 */

export function scrubParcelData<T extends Record<string, unknown>>(parcel: T): T {
  const cleanData = { ...parcel } as Record<string, unknown>;
  delete cleanData.owner;
  delete cleanData.ownerName;
  delete cleanData.ownerType;
  delete cleanData.ownershipCategory;
  delete cleanData.idNumber;
  return cleanData as T;
}
