/**
 * ============================================================
 * FILE: src/lib/algolia.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's lib layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/lib/algolia.ts
 * PURPOSE:
 *   Configures the Algolia search client for CapeWise property/address search.
 *   Falls back to a mock client (optionally proxied through /api/search) when
 *   Algolia keys are unconfigured or the app runs on localhost.
 *
 * RESPONSIBILITIES:
 *   - Instantiate the Algolia lite client from env-provided credentials
 *   - Provide a mock client fallback that returns empty/graceful results
 *
 * ARCHITECTURE ROLE:
 *   Client-side search infrastructure; the exported searchClient is consumed by
 *   the AlgoliaSearch component in the app header.
 *
 * KEY ELEMENTS:
 *   - searchClient (exported)
 *   - mockClient (internal fallback)
 *
 * DEPENDENCIES:
 *   - algoliasearch/lite
 *   - Env vars: VITE_ALGOLIA_APP_ID, VITE_ALGOLIA_SEARCH_KEY
 *   - Backend /api/search endpoint (mock path)
 *
 * DATA FLOW:
 *   Input:
 *     env credentials and window hostname
 *   Output:
 *     configured Algolia search client (real or mock)
 *
 * CHANGE NOTES:
 *   - Mock path is used when keys are absent or host is localhost
 *
 * AI AGENT NOTES:
 *   - Do not hardcode credentials; they come from Vite env only
 * ============================================================
 */
import { liteClient as algoliasearch } from 'algoliasearch/lite';

const appId = import.meta.env.VITE_ALGOLIA_APP_ID || '';
const apiKey = import.meta.env.VITE_ALGOLIA_SEARCH_KEY || '';

// Mock client that gracefully falls back to empty search results 
// when Algolia isn't configured, preventing crashes while letting the UI render.
const mockClient = {
  search: async (options?: { requests: Array<{ query: string }> }) => {
    const query = options?.requests?.[0]?.query || '';
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
      if (res.ok) {
        const data = await res.json();
        return {
          results: [{ hits: data.hits || [], nbHits: data.hits?.length || 0, page: 0, nbPages: 1, hitsPerPage: 10, processingTimeMS: 5, query }]
        };
      }
    } catch (err) {
      console.error('Mock search fetch failed:', err);
    }
    return {
      results: [{ hits: [], nbHits: 0, page: 0, nbPages: 0, hitsPerPage: 0, processingTimeMS: 0, query: '' }]
    };
  },
  searchForFacetValues: async () => ([{ facetHits: [] }]),
  searchSingleIndex: async () => ({ hits: [] }),
};

const isLocal = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
export const searchClient = (appId && apiKey && !isLocal) ? algoliasearch(appId, apiKey) : mockClient as any;

