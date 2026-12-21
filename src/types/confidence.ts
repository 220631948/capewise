/**
 * ============================================================
 * FILE: src/types/confidence.ts
 * PURPOSE: Data Confidence Tier System
 * ============================================================
 */

export enum DataConfidenceTier {
  VERIFIED = 'VERIFIED',
  COMPUTED = 'COMPUTED',
  ESTIMATED = 'ESTIMATED',
  UNAVAILABLE = 'UNAVAILABLE',
}

export interface DataFieldProvenance {
  tier: DataConfidenceTier;
  source?: string;
  refreshedAt?: string;
  note?: string;
}
