/**
 * ============================================================
 * FILE: src/components/agent/agentContextTypes.ts
 * PURPOSE:
 *   Shared TypeScript interfaces for passing structured spatial and parcel
 *   context between MapPage, RightDetailDrawer, PropertyTab, MapRightRail,
 *   and UnifiedIntelligenceRail.
 *
 * RESPONSIBILITIES:
 *   - Define SelectedParcelContext for parcel metadata chips and dossier export.
 *   - Define GisAgentQueryDetail for structured capewise:gis-agent:query events
 *     including autoRun support.
 *   - Normalize [lng, lat] or { lng, lat } center inputs safely.
 *
 * ARCHITECTURE ROLE:
 *   Lightweight type-and-helper module imported by map drawers, MapPage,
 *   MapRightRail, and UnifiedIntelligenceRail.
 *
 * KEY ELEMENTS:
 *   - SelectedParcelContext
 *   - GisAgentQueryDetail
 *   - PendingGisAgentQueryPayload
 *   - normalizeParcelCenter
 *
 * DEPENDENCIES:
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *
 * DATA FLOW:
 *   Input: Parcel records and custom event payloads.
 *   Output: Validated spatial context objects.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for structured parcel due diligence and
 *     full spatial context propagation.
 * ============================================================
 */

import { isValidLngLat, NULL_ISLAND_EPSILON_EXACT } from '@/utils/coordinateGuards';

export interface SelectedParcelContext {
  erfNo?: string;
  suburb?: string;
  center?: [number, number];
  sg26Code?: string;
  zoning?: string;
  areaSqm?: number;
  lastValuation?: number;
  address?: string;
}

export interface GisAgentQueryDetail {
  query: string;
  erfNo?: string;
  suburb?: string;
  center?: [number, number] | { lng: number; lat: number };
  sg26Code?: string;
  autoRun?: boolean;
}

export interface PendingGisAgentQueryPayload extends GisAgentQueryDetail {
  requestKey: number;
}

/**
 * Extracts a validated WGS84 [lng, lat] tuple from either [lng, lat] or { lng, lat }.
 */
export function normalizeParcelCenter(
  raw: [number, number] | { lng?: unknown; lat?: unknown } | null | undefined
): [number, number] | undefined {
  if (!raw) return undefined;
  if (Array.isArray(raw) && raw.length >= 2) {
    const lng = Number(raw[0]);
    const lat = Number(raw[1]);
    return isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_EXACT) ? [lng, lat] : undefined;
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const lng = Number(raw.lng);
    const lat = Number(raw.lat);
    return isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_EXACT) ? [lng, lat] : undefined;
  }
  return undefined;
}
