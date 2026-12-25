/**
 * ============================================================
 * FILE: src/backend/searchApi.ts
 * PURPOSE:
 *   Express request handlers for property search and autocomplete
 *   against Algolia. `searchProperties` runs filtered, paginated,
 *   optionally geo-scoped full-text search; `autocompleteProperties`
 *   serves fast prefix suggestions from the autocomplete index.
 *
 * RESPONSIBILITIES:
 *   - searchProperties: enforce tenantId (multi-tenant isolation),
 *     require a verified identity for tenant scope (401 anonymous,
 *     403 on tenant mismatch; super_admin bypass), validate and escape
 *     Algolia filters from price/bedrooms/propertyType/status (400 on
 *     invalid filter input), post-filter hits by verified tenantId,
 *     apply aroundLatLng/aroundRadius geo search, map cursor -> page,
 *     and emit Cache-Control headers (5 min, private) with paginated hits
 *   - autocompleteProperties: require tenantId and a >=2-char query,
 *     same verified-identity rule, normalize the prefix, filter on
 *     quoted tenantId + searchPrefix, post-filter hits by tenantId,
 *     emit Cache-Control (1 min, private)
 *   - Translate all failures into proper HTTP status codes (400/503/500)
 *
 * ARCHITECTURE ROLE:
 *   Read-side of the search pipeline, consuming the indices produced by
 *   src/backend/indexingTrigger.ts. Mounted on an Express server
 *   (server.ts) as the search/autocomplete endpoints for the client.
 *   Exported via the src/backend barrel.
 *
 * KEY ELEMENTS:
 *   - searchProperties (req, res)
 *   - autocompleteProperties (req, res)
 *   - PROPERTIES_INDEX / PROPERTIES_AUTOCOMPLETE (from ./algolia)
 *   - buildAlgoliaSearchFilters / buildAlgoliaAutocompleteFilter (from ./algolia)
 *   - AuthedRequest identity (from ../server/authGuard, type-only)
 *
 * DEPENDENCIES:
 *   - express (Request, Response)
 *   - ./algolia (getAlgoliaClient, PROPERTIES_INDEX, PROPERTIES_AUTOCOMPLETE,
 *     buildAlgoliaSearchFilters, buildAlgoliaAutocompleteFilter)
 *   - ../server/authGuard (AuthedRequest type only; erased at runtime)
 *
 * DATA FLOW:
 *   Input:
 *     Query params: tenantId (required), q, lat, lng, radius, priceMin,
 *     priceMax, bedrooms, propertyType, status, limit, cursor
 *   Output:
 *     JSON { hits, nbHits, page, nbPages } (search) or { hits }
 *     (autocomplete) with Cache-Control set; errors as JSON + status.
 *
 * CHANGE NOTES:
 *   - tenantId is a hard requirement — missing it returns 400 to keep
 *     cross-tenant leakage impossible.
 *   - Phase C (Task 1): tenant scope additionally requires req.auth identity
 *     (401 without, 403 on non-super mismatch); cache headers are private.
 *   - Filter values are validated and double-quoted via buildAlgoliaSearchFilters
 *     and buildAlgoliaAutocompleteFilter to prevent Algolia filter injection;
 *     returned hits are post-filtered by verified tenantId as defense in depth.
 *   - Autocomplete returns an empty hit list (200) when the query is
 *     shorter than 2 chars rather than erroring.
 *   - Pagination is page-based via the `cursor` param (not Algolia's
 *     cursor API) and defaults hitsPerPage to 20.
 *
 * AI AGENT NOTES:
 *   - Keep the 5-min / 1-min cache headers; they are tuned for search
 *     freshness and cost.
 *   - radius defaults to 5000 m when lat+lng are supplied without one.
 * ============================================================
 */
import { Request, Response } from 'express';
import {
  getAlgoliaClient,
  PROPERTIES_INDEX,
  PROPERTIES_AUTOCOMPLETE,
  buildAlgoliaSearchFilters,
  buildAlgoliaAutocompleteFilter,
} from './algolia';
import type { AuthedRequest } from '../server/authGuard';

export interface SearchApiClientLike {
  searchSingleIndex: (params: {
    indexName: string;
    query?: string;
    searchParams?: Record<string, string | number | string[]>;
  }) => Promise<{
    hits?: unknown[];
    nbHits?: number;
    page?: number;
    nbPages?: number;
  }>;
}

export interface SearchApiOptions {
  client?: SearchApiClientLike | null;
}

function resolveClient(options?: unknown): SearchApiClientLike | null {
  if (options && typeof options === 'object' && 'client' in options) {
    return (options as SearchApiOptions).client ?? null;
  }
  return getAlgoliaClient() as SearchApiClientLike | null;
}

function filterHitsByTenant(rawHits: unknown, tenantId: string): unknown[] {
  if (!Array.isArray(rawHits)) return [];
  return rawHits.filter((hit) => {
    const hitTenant =
      hit && typeof hit === 'object' ? (hit as Record<string, unknown>).tenantId : undefined;
    return hitTenant === tenantId;
  });
}

export async function searchProperties(req: Request, res: Response, options?: unknown) {
  try {
    const {
      tenantId,
      q,
      lat,
      lng,
      radius,
      priceMin,
      priceMax,
      bedrooms,
      propertyType,
      status,
      limit,
      cursor,
    } = req.query;

    if (!tenantId) {
      return res.status(400).json({ error: 'tenantId is required for multi-tenant isolation' });
    }

    // Phase C (Task 1): tenant-scoped search needs a verified identity.
    // The /api/search route gate attaches req.auth; direct callers without
    // it are denied here (defense in depth — never trust query tenantId).
    const searchIdentity = (req as Partial<AuthedRequest>).auth?.identity;
    if (!searchIdentity) {
      return res.status(401).json({ error: 'authentication required for tenant-scoped search' });
    }
    if (!searchIdentity.isSuperAdmin && searchIdentity.tenantId !== String(tenantId)) {
      return res.status(403).json({ error: 'requester identity does not match requested tenant' });
    }

    // Use the verified identity's tenantId for non-super-admin callers rather than raw query input.
    const effectiveTenantId = searchIdentity.isSuperAdmin ? tenantId : searchIdentity.tenantId;

    const builtFilters = buildAlgoliaSearchFilters({
      tenantId: effectiveTenantId,
      priceMin,
      priceMax,
      bedrooms,
      propertyType,
      status,
    });
    if (!builtFilters.ok || !builtFilters.tenantId) {
      return res.status(400).json({
        error: builtFilters.error || 'Invalid search filter parameter',
        code: 'INVALID_SEARCH_FILTER',
      });
    }

    const client = resolveClient(options);
    if (!client) {
      return res.status(503).json({ error: 'Search service not configured' });
    }

    const searchParams: {
      indexName: string;
      query: string;
      searchParams: Record<string, string | number | string[]>;
    } = {
      indexName: PROPERTIES_INDEX,
      query: (q as string) || '',
      searchParams: {
        filters: builtFilters.filters || '',
        hitsPerPage: parseInt(limit as string) || 20,
      },
    };

    if (builtFilters.numericFilters && builtFilters.numericFilters.length > 0) {
      searchParams.searchParams.numericFilters = builtFilters.numericFilters;
    }

    if (cursor) {
      searchParams.searchParams.page = parseInt(cursor as string) || 0;
    }

    // Geo Search Options
    if (lat && lng && radius) {
      searchParams.searchParams.aroundLatLng = `${lat}, ${lng}`;
      searchParams.searchParams.aroundRadius = parseInt(radius as string) || 5000; // in meters
    }

    const results = await client.searchSingleIndex(searchParams);
    const rawHits = Array.isArray(results.hits) ? results.hits : [];
    // Defense in depth: re-enforce tenant boundary on returned hits.
    const hits = filterHitsByTenant(rawHits, builtFilters.tenantId);
    const nbHits = hits.length === rawHits.length ? results.nbHits : hits.length;

    // Set Cache-Control for optimized TTL (tenant-scoped: never shared caches)
    res.set('Cache-Control', 'private, max-age=300'); // 5 minute cache
    return res.json({
      hits,
      nbHits,
      page: results.page,
      nbPages: results.nbPages,
    });
  } catch (error) {
    console.error('Search API Error:', error);
    return res.status(500).json({ error: 'Internal search error' });
  }
}

export async function autocompleteProperties(req: Request, res: Response, options?: unknown) {
  try {
    const { tenantId, q, limit } = req.query;

    if (!tenantId) {
      return res.status(400).json({ error: 'tenantId is required' });
    }

    // Phase C (Task 1): same verified-identity rule as searchProperties.
    const searchIdentity = (req as Partial<AuthedRequest>).auth?.identity;
    if (!searchIdentity) {
      return res.status(401).json({ error: 'authentication required for tenant-scoped search' });
    }
    if (!searchIdentity.isSuperAdmin && searchIdentity.tenantId !== String(tenantId)) {
      return res.status(403).json({ error: 'requester identity does not match requested tenant' });
    }

    if (!q || typeof q !== 'string' || q.length < 2) {
      return res.json({ hits: [] });
    }

    const effectiveTenantId = searchIdentity.isSuperAdmin ? tenantId : searchIdentity.tenantId;
    const prefixQuery = q
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9 ]/g, '');
    if (!prefixQuery) {
      return res.json({ hits: [] });
    }

    const builtFilter = buildAlgoliaAutocompleteFilter(effectiveTenantId, prefixQuery);
    if (!builtFilter.ok || !builtFilter.filters || !builtFilter.tenantId) {
      return res.status(400).json({
        error: builtFilter.error || 'Invalid autocomplete filter parameter',
        code: 'INVALID_SEARCH_FILTER',
      });
    }

    const client = resolveClient(options);
    if (!client) {
      return res.status(503).json({ error: 'Search service not configured' });
    }

    const params: {
      indexName: string;
      query: string;
      searchParams: Record<string, string | number>;
    } = {
      indexName: PROPERTIES_AUTOCOMPLETE,
      query: '',
      searchParams: {
        filters: builtFilter.filters,
        hitsPerPage: parseInt(limit as string) || 8,
      },
    };

    const results = await client.searchSingleIndex(params);
    const hits = filterHitsByTenant(results.hits, builtFilter.tenantId);

    // Autocomplete responses should be fast & cached (tenant-scoped: never shared caches)
    res.set('Cache-Control', 'private, max-age=60'); // 1 minute cache
    return res.json({ hits });
  } catch (error) {
    console.error('Autocomplete API Error:', error);
    return res.status(500).json({ error: 'Internal autocomplete error' });
  }
}
