/**
 * ============================================================
 * FILE: src/agent-core/tools/boundedFetch.ts
 * PURPOSE:
 *   Shared egress guard helpers for CapeWise agent-core tools.
 *   Provides strict response byte-size caps prior to JSON.parse and
 *   AbortSignal composition combining caller cancellation with per-request
 *   timeouts.
 *
 * RESPONSIBILITIES:
 *   - Enforce a default 2 MB response byte limit (aligned with
 *     src/services/planning/developmentPrecedentService.ts) before JSON.parse.
 *   - Reject oversized responses early via Content-Length inspection and
 *     incremental stream reading without buffering unbounded payloads.
 *   - Compose parent AbortSignal with AbortSignal.timeout via AbortSignal.any.
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility inside src/agent-core/tools/ consumed by egress tools
 *   (osm_query, stac_sentinel_ndvi, osm_geocoder). Pure TypeScript with zero
 *   Express/Firebase or global-fetch dependencies.
 *
 * KEY ELEMENTS:
 *   - MAX_RESPONSE_BYTES (2_000_000)
 *   - buildCombinedSignal(timeoutMs, parentSignal?)
 *   - readBoundedJson<T>(response, options?)
 *
 * DEPENDENCIES:
 *   - None (standard Web Fetch / Streams / AbortSignal APIs)
 *
 * DATA FLOW:
 *   Input: Response object + optional byte limit / label, or timeoutMs + parentSignal.
 *   Output: Parsed JSON payload within byte cap, or combined AbortSignal.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Re-exported shared implementation from src/utils/boundedFetch.ts.
 *   - 2026-12-28: Initial shared bounded fetch helper for agent-core egress tools.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of Express, Firebase, and global fetch calls.
 *   - Always enforce byte limits before invoking JSON.parse.
 * ============================================================
 */

export {
  MAX_RESPONSE_BYTES,
  BoundedResponseTooLargeError,
  BoundedJsonParseError,
  buildCombinedSignal,
  createAbortError,
  readBoundedJson,
  type ReadBoundedJsonOptions,
} from '../../utils/boundedFetch';
