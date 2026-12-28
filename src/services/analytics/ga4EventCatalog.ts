/**
 * ============================================================
 * FILE: src/services/analytics/ga4EventCatalog.ts
 * PURPOSE:
 *   Closed GA4 event catalog with fail-closed PII scrubbing. Every
 *   product event must be registered here with its allowed params;
 *   emit() drops anything unregistered or carrying raw identifiers.
 *
 * RESPONSIBILITIES:
 *   - Own PII_PARAM_BLOCKLIST (raw erf/SG/address/coords/query/ids).
 *   - Describe each catalog event and its GA4-safe parameter allow-list.
 *   - Scrub outbound payloads and bucketize continuous values into bands.
 *
 * ARCHITECTURE ROLE:
 *   Policy layer between feature code and ga4AnalyticsHelper.emit().
 *   Features call emit(); the helper consults this catalog first.
 *
 * KEY ELEMENTS:
 *   - PII_PARAM_BLOCKLIST, PARCEL_LINKED_EVENTS, GA4_EVENT_DEFINITIONS
 *   - scrubEventParams(), zoomBand(), radiusBandMeters(), lengthBand()
 *
 * DEPENDENCIES:
 *   - ../../types/analytics (GA4EventName, GA4EventParams)
 *
 * DATA FLOW:
 *   Input: event name + candidate params from feature code.
 *   Output: { ok, params } verdict; ok:false drops the event entirely.
 *
 * CHANGE NOTES:
 *   - Scrub is fail-closed: unknown event or blocklisted key drops all.
 *   - Parcel events require parcel_hash + salt_quarter, never raw refs;
 *     the only exception is the explicit parcel_linked:false fallback
 *     used when the quarterly salt is unreachable (salt outage).
 *   - Continuous values (zoom, radius, lengths) ship as bands only.
 *
 * AI AGENT NOTES:
 *   - Adding an event = GA4EventName + definition here, never ad-hoc.
 *   - Never narrow the blocklist without a privacy review note below.
 * ============================================================
 */

import type { FunnelStageName, GA4EventName, GA4EventParams } from '../../types/analytics';

/** Ordered list of all 7 conversion funnel milestones. */
export const FUNNEL_STAGE_NAMES: readonly FunnelStageName[] = [
  'funnel_landing_entry',
  'funnel_parcel_lookup',
  'funnel_paywall_view',
  'funnel_checkout_start',
  'funnel_payment_complete',
  'funnel_dossier_download',
  'funnel_signup_handoff',
] as const;

const FUNNEL_STAGE_SET: ReadonlySet<string> = new Set(FUNNEL_STAGE_NAMES);

/** Type guard for allowlisted conversion funnel stage names. */
export function isFunnelStageName(value: unknown): value is FunnelStageName {
  return typeof value === 'string' && FUNNEL_STAGE_SET.has(value);
}

/** Raw-identifier keys that must never reach analytics storage or GA4 (case-insensitive). */
export const PII_PARAM_BLOCKLIST: readonly string[] = [
  'address',
  'streetaddress',
  'street_address',
  'erf',
  'erfnumber',
  'erf_number',
  'sgcode',
  'sg_code',
  'sg26',
  'sg26code',
  'sg26_code',
  'suburb',
  'allotmentarea',
  'allotment_area',
  'latitude',
  'longitude',
  'lat',
  'lng',
  'lon',
  'coordinates',
  'coords',
  'valuation',
  'valuationzar',
  'marketvalue',
  'query',
  'querytext',
  'searchtext',
  'email',
  'buyeremail',
  'buyer_email',
  'ip',
  'ipaddress',
  'ip_address',
  'token',
  'entitlementtoken',
  'entitlement_token',
  'paymenttoken',
  'payment_token',
  'pspreference',
  'psp_reference',
  'sessionid',
  'session_id',
  'sealid',
  'seal_id',
  'uid',
  'userid',
  'user_id',
  'tenantid',
  'tenant_id',
  'phone',
  'name',
  'fullname',
  'full_name',
  'ownername',
  'owner_name',
];

const PII_PARAM_BLOCKLIST_SET: ReadonlySet<string> = new Set(
  PII_PARAM_BLOCKLIST.map((key) => key.toLowerCase()),
);

/** Returns true if a parameter key matches the PII blocklist (case-insensitive). */
export function isBlockedPiiKey(key: string): boolean {
  return PII_PARAM_BLOCKLIST_SET.has(key.toLowerCase());
}

/** Events that must carry parcel_hash + salt_quarter (never raw refs). */
export const PARCEL_LINKED_EVENTS: ReadonlySet<GA4EventName> = new Set([
  'parcel_inspect',
  'buffer_run',
  'zoning_lookup',
  'valuation_view',
  'comparables_view',
  'report_generate',
]);

/** Catalog entry: human description plus the GA4-safe param allow-list. */
export interface GA4EventDefinition {
  description: string;
  params: readonly string[];
}

/** Closed catalog: every emittable event is registered here. */
export const GA4_EVENT_DEFINITIONS: Record<GA4EventName, GA4EventDefinition> = {
  funnel_landing_entry: {
    description: 'Visitor entered the public landing surface.',
    params: ['entry_point', 'surface'],
  },
  funnel_parcel_lookup: {
    description: 'Parcel lookup executed during discovery or pre-checkout.',
    params: ['lookup_status', 'surface', 'parcel_hash', 'salt_quarter', 'parcel_linked'],
  },
  funnel_paywall_view: {
    description: 'Dossier paywall or tier comparison modal viewed.',
    params: ['dossier_tier', 'surface', 'parcel_hash', 'salt_quarter', 'parcel_linked'],
  },
  funnel_checkout_start: {
    description: 'Commercial dossier checkout session initiated.',
    params: ['dossier_tier', 'surface', 'parcel_hash', 'salt_quarter', 'parcel_linked'],
  },
  funnel_payment_complete: {
    description: 'Verified commercial dossier payment completed.',
    params: ['dossier_tier', 'surface', 'parcel_hash', 'salt_quarter', 'parcel_linked'],
  },
  funnel_dossier_download: {
    description: 'Sealed commercial dossier PDF downloaded.',
    params: ['dossier_tier', 'surface', 'parcel_hash', 'salt_quarter', 'parcel_linked'],
  },
  funnel_signup_handoff: {
    description: 'Visitor navigated to or initiated account sign-up handoff.',
    params: ['handoff_source', 'surface'],
  },
  app_open: { description: 'App shell opened.', params: ['entry_point'] },
  sign_in: { description: 'User signed in.', params: ['method'] },
  sign_out: { description: 'User signed out.', params: [] },
  map_view_change: {
    description: 'Map viewport settled (zoom band only, no coords).',
    params: ['zoom_band', 'basemap'],
  },
  parcel_inspect: {
    description: 'Parcel inspector opened for a hashed parcel ref.',
    params: ['parcel_hash', 'salt_quarter', 'parcel_linked'],
  },
  buffer_run: {
    description: 'Spatial buffer executed around a hashed parcel ref.',
    params: ['parcel_hash', 'salt_quarter', 'parcel_linked', 'radius_band_m', 'tool'],
  },
  zoning_lookup: {
    description: 'Zoning schedule resolved for a hashed parcel ref.',
    params: ['parcel_hash', 'salt_quarter', 'parcel_linked', 'zone_code'],
  },
  valuation_view: {
    description: 'Valuation band viewed (band label only, never amounts).',
    params: ['parcel_hash', 'salt_quarter', 'parcel_linked', 'valuation_band'],
  },
  comparables_view: {
    description: 'Comparable sales panel viewed for a hashed parcel ref.',
    params: ['parcel_hash', 'salt_quarter', 'parcel_linked', 'comparable_count'],
  },
  report_generate: {
    description: 'Report or dossier generated for a hashed parcel ref.',
    params: ['parcel_hash', 'salt_quarter', 'parcel_linked', 'report_type'],
  },
  dossier_verify: {
    description: 'Dossier digest verified against the audit ledger.',
    params: ['verify_result'],
  },
  project_create: {
    description: 'Workspace project created.',
    params: ['source'],
  },
  workspace_save: {
    description: 'Workspace view saved.',
    params: ['layer_count_band'],
  },
  drawing_save: {
    description: 'Map drawing saved.',
    params: ['geometry_type'],
  },
  search_query: {
    description: 'Search executed (length band + hits only, never text).',
    params: ['query_length_band', 'result_count', 'search_scope'],
  },
  ai_agent_run: {
    description: 'Agent workflow completed (cost-capped loop outcome).',
    params: ['workflow_id', 'fallback', 'step_count'],
  },
  export_download: {
    description: 'Analytic export downloaded.',
    params: ['export_format'],
  },
};

/** Fail-closed scrub verdict for an outbound event payload. */
export interface ScrubVerdict {
  ok: boolean;
  params: GA4EventParams;
  reason?: string;
}

/**
 * Scrub an outbound payload: reject unknown events, blocklisted keys,
 * off-catalog params, non-primitive values, and parcel events missing their hashed linkage.
 */
export function scrubEventParams(
  event: GA4EventName,
  params: GA4EventParams,
): ScrubVerdict {
  const definition = GA4_EVENT_DEFINITIONS[event];
  if (!definition) {
    return { ok: false, params: {}, reason: `unregistered event: ${event}` };
  }
  const cleaned: GA4EventParams = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (isBlockedPiiKey(key)) {
      return { ok: false, params: {}, reason: `blocked PII key: ${key}` };
    }
    if (!definition.params.includes(key)) {
      return { ok: false, params: {}, reason: `off-catalog param: ${key}` };
    }
    if (
      typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean'
    ) {
      return { ok: false, params: {}, reason: `non-primitive param: ${key}` };
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      return { ok: false, params: {}, reason: `non-finite numeric param: ${key}` };
    }
    cleaned[key] = value;
  }
  if (PARCEL_LINKED_EVENTS.has(event)) {
    if (cleaned.parcel_linked === false) {
      // Explicit unlinkable fallback (salt outage): no hash is required,
      // but the marker must be present so funnels stay auditable.
      return { ok: true, params: cleaned };
    }
    if (typeof cleaned.parcel_hash !== 'string' || !cleaned.parcel_hash) {
      return { ok: false, params: {}, reason: 'parcel event missing parcel_hash' };
    }
    if (typeof cleaned.salt_quarter !== 'string' || !cleaned.salt_quarter) {
      return { ok: false, params: {}, reason: 'parcel event missing salt_quarter' };
    }
  }
  return { ok: true, params: cleaned };
}

/** Bucketize map zoom so raw viewport state never leaves the client. */
export function zoomBand(zoom: number): string {
  if (!Number.isFinite(zoom)) return 'unknown';
  if (zoom < 10) return '0-9';
  if (zoom < 14) return '10-13';
  if (zoom < 17) return '14-16';
  return '17+';
}

/** Bucketize buffer radii in metres (bands only, never exact values). */
export function radiusBandMeters(radiusM: number): string {
  if (!Number.isFinite(radiusM)) return 'unknown';
  if (radiusM <= 100) return '0-100m';
  if (radiusM <= 500) return '101-500m';
  if (radiusM <= 1000) return '501-1000m';
  return '1000m+';
}

/** Bucketize text lengths (query text itself is never transmitted). */
export function lengthBand(length: number): string {
  if (!Number.isFinite(length)) return 'unknown';
  if (length <= 0) return 'empty';
  if (length <= 10) return '1-10';
  if (length <= 30) return '11-30';
  return '31+';
}
