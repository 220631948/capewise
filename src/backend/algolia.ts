/**
 * ============================================================
 * FILE: src/backend/algolia.ts
 * PURPOSE:
 *   Server-side Algolia integration: client factory, index
 *   configuration (properties + autocomplete), and search-prefix
 *   generation for the property index.
 *
 * RESPONSIBILITIES:
 *   - Create the Algolia client from env credentials (getAlgoliaClient)
 *   - Initialize property indices with settings (initializeAlgoliaIndices)
 *   - Generate prefix variants for autocomplete matching (generateSearchPrefixes)
 *
 * ARCHITECTURE ROLE:
 *   Backend service layer used by search handlers and the indexing
 *   Firestore trigger.
 *
 * KEY ELEMENTS:
 *   - getAlgoliaClient
 *   - initializeAlgoliaIndices
 *   - PROPERTIES_INDEX, PROPERTIES_AUTOCOMPLETE
 *   - generateSearchPrefixes
 *
 * DEPENDENCIES:
 *   - algoliasearch
 *   - env: ALGOLIA_APP_ID, ALGOLIA_ADMIN_KEY
 *
 * DATA FLOW:
 *   Input:
 *     Env credentials, property records to index
 *   Output:
 *     Configured indices, search prefixes for autocomplete
 *
 * CHANGE NOTES:
 *   - Requires valid Algolia app credentials at runtime
 *
 * AI AGENT NOTES:
 *   - Keep index names env-driven; callers should not hardcode them
 * ============================================================
 */
import { algoliasearch } from 'algoliasearch';

let algoliaClient: ReturnType<typeof algoliasearch> | null = null;

export function getAlgoliaClient() {
  if (!algoliaClient) {
    const appId = process.env.ALGOLIA_APP_ID || process.env.VITE_ALGOLIA_APP_ID || (process as any).env?.VITE_ALGOLIA_APP_ID;
    const apiKey = process.env.ALGOLIA_ADMIN_KEY || process.env.VITE_ALGOLIA_WRITE_KEY || process.env.VITE_ALGOLIA_SEARCH_KEY || process.env.ALGOLIA_API_KEY || (process as any).env?.VITE_ALGOLIA_WRITE_KEY;
    
    if (!appId || !apiKey) {
      console.warn('Algolia credentials not found in environment variables. Indexing functions will be skipped or mocked.');
      return null;
    }
    
    // Pass appId and apiKey directly
    algoliaClient = algoliasearch(appId, apiKey);
  }
  return algoliaClient;
}

let isInitialized = false;

export async function initializeAlgoliaIndices() {
  const client = getAlgoliaClient();
  if (!client || isInitialized) return;
  
  try {
     // If the client supports setSettings, configure attributesForFaceting
     if (typeof client.setSettings === 'function') {
         await client.setSettings({
            indexName: PROPERTIES_INDEX,
            indexSettings: {
               attributesForFaceting: [
                  'filterOnly(tenantId)',
                  'propertyType',
                  'status',
                  'bedrooms',
                  'bathrooms'
               ]
            }
         });
         
         await client.setSettings({
            indexName: PROPERTIES_AUTOCOMPLETE,
            indexSettings: {
               attributesForFaceting: [
                  'filterOnly(tenantId)',
                  'filterOnly(searchPrefix)'
               ]
            }
         });
     }
     isInitialized = true;
  } catch (err) {
     console.error('Failed to configure Algolia settings:', err);
  }
}

export const PROPERTIES_INDEX = process.env.ALGOLIA_INDEX_NAME || 'properties_index';
export const PROPERTIES_AUTOCOMPLETE = (process.env.ALGOLIA_INDEX_NAME || 'properties_index') + '_autocomplete';

export const SEARCH_PREFIX_LIMIT = 20;

export function generateSearchPrefixes(text: string): string[] {
  const normalized = text.toLowerCase().trim().replace(/[^a-z0-9 ]/g, '');
  const tokens = normalized.split(/\s+/).filter(t => t.length >= 2);
  const prefixes: string[] = [];
  
  for (const token of tokens) {
    for (let i = 2; i <= token.length && i <= SEARCH_PREFIX_LIMIT; i++) {
        prefixes.push(token.substring(0, i));
    }
  }
  return Array.from(new Set(prefixes));
}
