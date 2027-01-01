/**
 * ============================================================
 * FILE: src/components/planning/permitwise/parcelSimulatorKey.ts
 * PURPOSE:
 *   Pure deterministic parcel identity key helper shared by
 *   ParcelPlanningTab and DepartureDeltaSimulator so fallback empty
 *   keys cannot leak simulator state across unrelated parcels while
 *   keeping DepartureDeltaSimulator inside its lazy chunk.
 *
 * RESPONSIBILITIES:
 *   - Derive a stable non-empty identity key from parcel id, SG26 code,
 *     erf number, or deterministic spatial/address fallback attributes
 *   - Deliberately exclude mutable zoning and heritage metadata so
 *     in-place parcel updates preserve user edits inside the simulator
 *
 * ARCHITECTURE ROLE:
 *   Lightweight pure utility imported by ParcelPlanningTab (eager) and
 *   DepartureDeltaSimulator (lazy) without collapsing lazy chunk boundaries.
 *
 * KEY ELEMENTS:
 *   - getParcelSimulatorIdentityKey(parcel)
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *
 * DATA FLOW:
 *   Input: ErfRecord
 *   Output: Deterministic non-empty parcel identity key string
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to ensure deterministic keying for DepartureDeltaSimulator
 *     without breaking lazy chunk boundaries.
 * ============================================================
 */

import type { ErfRecord } from '@/types/spatial';

export function getParcelSimulatorIdentityKey(parcel: ErfRecord): string {
  const properties = parcel.properties as Record<string, unknown> | undefined;
  const primaryCandidate =
    parcel.id ||
    properties?.['SG26'] ||
    properties?.['sg26Code'] ||
    parcel.erfNumber;

  if (
    primaryCandidate !== undefined &&
    primaryCandidate !== null &&
    String(primaryCandidate).trim() !== ''
  ) {
    return String(primaryCandidate).trim();
  }

  const fallbackParts = [
    parcel.suburb || parcel.allotmentArea || '',
    parcel.address || '',
    parcel.center && Number.isFinite(parcel.center.lng) && Number.isFinite(parcel.center.lat)
      ? `${parcel.center.lng},${parcel.center.lat}`
      : '',
  ]
    .map((part) => String(part).trim())
    .filter(Boolean);

  return fallbackParts.length > 0 ? `fallback:${fallbackParts.join('|')}` : 'parcel:unknown';
}
