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
 *     403 on tenant mismatch; super_admin bypass), compose Algolia
 *     filters from price/bedrooms/propertyType/status,
 *     apply aroundLatLng/aroundRadius geo search, map cursor -> page,
 *     and emit Cache-Control headers (5 min, private) with paginated hits
 *   - autocompleteProperties: require tenantId and a >=2-char query,
 *     same verified-identity rule, normalize the prefix, filter on
 *     tenantId + searchPrefix, emit Cache-Control (1 min, private)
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
 *   - AuthedRequest identity (from ../server/authGuard, type-only)
 *
 * DEPENDENCIES:
 *   - express (Request, Response)
 *   - ./algolia (getAlgoliaClient, PROPERTIES_INDEX, PROPERTIES_AUTOCOMPLETE)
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
import { getAlgoliaClient, PROPERTIES_INDEX, PROPERTIES_AUTOCOMPLETE } from './algolia';
import type { AuthedRequest } from '../server/authGuard';

export async function searchProperties(req: Request, res: Response) {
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

    const client = getAlgoliaClient();
    if (!client) {
      return res.status(503).json({ error: 'Search service not configured' });
    }

    // Build Search Filters
    const filters: string[] = [`tenantId:${tenantId}`];

    if (priceMin) filters.push(`price >= ${priceMin}`);
    if (priceMax) filters.push(`price <= ${priceMax}`);
    if (bedrooms) filters.push(`bedrooms >= ${bedrooms}`);
    if (propertyType) filters.push(`propertyType:${propertyType}`);
    if (status) filters.push(`status:${status}`);

    const filterString = filters.join(' AND ');

    const searchParams: {
      indexName: string;
      query: string;
      searchParams: Record<string, string | number>;
    } = {
      indexName: PROPERTIES_INDEX,
      query: (q as string) || '',
      searchParams: {
        filters: filterString,
        hitsPerPage: parseInt(limit as string) || 20,
      },
    };

    if (cursor) {
      searchParams.searchParams.page = parseInt(cursor as string) || 0;
    }

    // Geo Search Options
    if (lat && lng && radius) {
      searchParams.searchParams.aroundLatLng = `${lat}, ${lng}`;
      searchParams.searchParams.aroundRadius = parseInt(radius as string) || 5000; // in meters
    }

    const results = await client.searchSingleIndex(searchParams);

    // Set Cache-Control for optimized TTL (tenant-scoped: never shared caches)
    res.set('Cache-Control', 'private, max-age=300'); // 5 minute cache
    return res.json({
      hits: results.hits,
      nbHits: results.nbHits,
      page: results.page,
      nbPages: results.nbPages,
    });
  } catch (error) {
    console.error('Search API Error:', error);
    return res.status(500).json({ error: 'Internal search error' });
  }
}

export async function autocompleteProperties(req: Request, res: Response) {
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

    if (!q || (q as string).length < 2) {
      return res.json({ hits: [] });
    }

    const client = getAlgoliaClient();
    if (!client) {
      return res.status(503).json({ error: 'Search service not configured' });
    }

    const prefixQuery = (q as string)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9 ]/g, '');

    const params: {
      indexName: string;
      query: string;
      searchParams: Record<string, string | number>;
    } = {
      indexName: PROPERTIES_AUTOCOMPLETE,
      query: '',
      searchParams: {
        filters: `tenantId:${tenantId} AND searchPrefix:${prefixQuery}`,
        hitsPerPage: parseInt(limit as string) || 8,
      },
    };

    const results = await client.searchSingleIndex(params);

    // Autocomplete responses should be fast & cached (tenant-scoped: never shared caches)
    res.set('Cache-Control', 'private, max-age=60'); // 1 minute cache
    return res.json({ hits: results.hits });
  } catch (error) {
    console.error('Autocomplete API Error:', error);
    return res.status(500).json({ error: 'Internal autocomplete error' });
  }
}
