/**
 * ============================================================
 * FILE: src/lib/algolia.ts
 * PURPOSE:
 *   Single Algolia search client for CapeWise property/address search.
 *   Provides one shared lite client with mock fallback via /api/search when
 *   Algolia keys are unconfigured. All search UI must import from this seam —
 *   no duplicate algoliasearch instantiations elsewhere.
 *
 * RESPONSIBILITIES:
 *   - Instantiate the Algolia lite client from env-provided credentials
 *   - Export PROPERTIES_INDEX canonical name (properties_index) aligned to backend
 *   - Provide mock client fallback that proxies through /api/search with tenantId forwarding
 *   - Guard mock activation via import.meta.env.DEV (not hostname sniffing)
 *
 * ARCHITECTURE ROLE:
 *   Sole client-side search client seam; consumed by OmniSearchPalette (Algolia →
 *   Google fallback). Enforces tenantId filter at call sites via helper.
 *
 * KEY ELEMENTS:
 *   - searchClient (exported, singleton)
 *   - PROPERTIES_INDEX (canonical index name, env-overridable, defaults to properties_index)
 *   - buildAlgoliaFilters helper (tenantId isolation)
 *   - buildAuthHeaders helper (Bearer token for verified-identity search)
 *   - mockClient (internal fallback, forwards tenantId when present)
 *
 * DEPENDENCIES:
 *   - algoliasearch/lite
 *   - Env vars: VITE_ALGOLIA_APP_ID, VITE_ALGOLIA_SEARCH_KEY, VITE_ALGOLIA_INDEX_NAME
 *   - Backend /api/search endpoint (mock path, tenantId-aware)
 *
 * DATA FLOW:
 *   Input:
 *     env credentials, tenantId, query string
 *   Output:
 *     configured Algolia search client (real or mock) and filter helper
 *
 * CHANGE NOTES:
 *   - isLocal guard replaced with import.meta.env.DEV per platform convention
 *   - PROPERTIES_INDEX default aligned to properties_index (matches backend)
 *   - buildAlgoliaFilters centralizes tenantId filter enforcement
 *   - isPlaceholderApp check prevents placeholder/dummy App IDs from firing broken 404 requests to Algolia
 *   - 2026-09-06: Suppressed noisy console error when mock search endpoint is unreachable.
 *   - Phase C (Task 1): buildAuthHeaders attaches the Firebase ID token to
 *     /api/search fallback fetches (fail-soft {} for anonymous public path).
 *
 * AI AGENT NOTES:
 *   - Do not hardcode credentials; they come from Vite env only
 *   - Callers must pass tenantId via buildAlgoliaFilters; never search without it when available
 *   - Do not create second algoliasearch clients elsewhere — import searchClient from here
 * ============================================================
 */
import { liteClient as algoliasearch } from 'algoliasearch/lite';

const env = typeof import.meta !== 'undefined' ? import.meta.env : undefined;
const appId = env?.VITE_ALGOLIA_APP_ID || '';
const apiKey = env?.VITE_ALGOLIA_SEARCH_KEY || '';

export const PROPERTIES_INDEX = env?.VITE_ALGOLIA_INDEX_NAME || 'properties_index';

/** Build Algolia filters string with mandatory tenantId isolation when available. */
export function buildAlgoliaFilters(tenantId?: string | null, extra?: string): string {
  const parts: string[] = [];
  if (tenantId) parts.push(`tenantId:${tenantId}`);
  if (extra) parts.push(extra);
  return parts.join(' AND ');
}

/**
 * Phase C (Task 1): attach the signed-in user's Firebase ID token as a
 * Bearer header so /api/search can verify identity for tenant-scoped search.
 * Fail-soft to {} (anonymous public municipal path keeps working).
 */
export async function buildAuthHeaders(): Promise<Record<string, string>> {
  try {
    const { getAuth } = await import('firebase/auth');
    const token = await getAuth().currentUser?.getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

// Mock client that gracefully falls back to empty search results
// when Algolia isn't configured, preventing crashes while letting the UI render.
// Forwards tenantId via /api/search?tenantId= when caller supplies it in params.filters.
const mockClient = {
  search: async (options?: {
    requests: Array<{ query: string; params?: Record<string, string> }>;
  }) => {
    const req = options?.requests?.[0] as any;
    const query = req?.query || '';
    const params = req?.params || {};
    // Extract tenantId from filters if present (e.g., "tenantId:tenant_x")
    let tenantId: string | undefined;
    const filters: string | undefined = params.filters || req?.filters;
    if (filters) {
      const m = String(filters).match(/tenantId:([^\s]+)/);
      if (m) tenantId = m[1];
    }
    try {
      const url = new URL('/api/search', window.location.origin);
      url.searchParams.set('q', query);
      if (tenantId) url.searchParams.set('tenantId', tenantId);
      const res = await fetch(url.toString(), { headers: await buildAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        return {
          results: [
            {
              hits: data.hits || [],
              nbHits: data.hits?.length || 0,
              page: 0,
              nbPages: 1,
              hitsPerPage: 10,
              processingTimeMS: 5,
              query,
            },
          ],
        };
      }
    } catch {
      // Graceful fallback to empty results when mock search endpoint is unreachable
    }
    return {
      results: [
        {
          hits: [],
          nbHits: 0,
          page: 0,
          nbPages: 0,
          hitsPerPage: 0,
          processingTimeMS: 0,
          query: '',
        },
      ],
    };
  },
  searchForFacetValues: async () => [{ facetHits: [] }],
  searchSingleIndex: async () => ({ hits: [] }),
};

const isDev = (import.meta as any).env?.DEV === true;
const isPlaceholderApp = !appId || appId === 'VBESLI6BG1' || appId === 'your_algolia_app_id';
export const searchClient =
  appId && apiKey && !isDev && !isPlaceholderApp
    ? algoliasearch(appId, apiKey)
    : (mockClient as any);
