/**
 * ============================================================
 * FILE: src/backend/indexingTrigger.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's backend layer, contributing to overall system architecture.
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
 * FILE: src/backend/indexingTrigger.ts
 * PURPOSE:
 *   Firestore v2 trigger (`indexPropertyTrigger`) on
 *   `tenants/{tenantId}/properties/{propertyId}` that keeps the
 *   Algolia search indices (full-text + autocomplete) in sync with
 *   property documents. Handles create, update, and delete, writes
 *   failed index operations to a dead-letter queue, and queues
 *   vector-tile recomputation for the affected tenant.
 *
 * RESPONSIBILITIES:
 *   - React to any write on the properties subcollection
 *   - On delete: remove the object from both Algolia indices and queue
 *     a tile recompute
 *   - On create/update: build a sanitized index record (searchText from
 *     name + suburb + city + features, no street/price in text) plus an
 *     autocomplete record carrying search prefixes
 *   - Save both records to Algolia; on failure write a
 *     `dead_letter_queue` entry and rethrow for retry/backoff
 *   - Queue `_jobs` docs of type `tile_recompute` for tile generation
 *
 * ARCHITECTURE ROLE:
 *   The write-side half of the search pipeline (Algolia) and the
 *   vector-tile pipeline. Complements src/backend/searchApi.ts, which
 *   reads the same indices. Part of the src/backend barrel.
 *
 * KEY ELEMENTS:
 *   - indexPropertyTrigger — onDocumentWritten trigger (retry: true)
 *   - queueTileRecomputation — internal async job queuer
 *   - PROPERTIES_INDEX / PROPERTIES_AUTOCOMPLETE (from ./algolia)
 *   - generateSearchPrefixes (from ./algolia)
 *
 * DEPENDENCIES:
 *   - firebase-admin/firestore (FieldValue)
 *   - firebase-functions/v2/firestore (onDocumentWritten)
 *   - ./algolia (getAlgoliaClient, index consts, generateSearchPrefixes)
 *   - ./firebase (getDb)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore write event on tenants/{tenantId}/properties/{propertyId}
 *   Output:
 *     Algolia object upserts/deletes (both indices); dead_letter_queue
 *     docs on failure; `_jobs` tile_recompute docs; console errors.
 *
 * CHANGE NOTES:
 *   - `retry: true` is set so the runtime retries with exponential
 *     backoff; throws are intentional to surface retry.
 *   - Search text deliberately excludes street and price (PII/privacy
 *     boundary) while the index record still stores them for facets.
 *   - Geo coordinates are stored as {lat, lng} on the record and
 *     mirrored to Algolia `_geoloc` for geo search.
 *
 * AI AGENT NOTES:
 *   - Keep the dead-letter-queue write BEFORE the rethrow; it is the
 *     durable record of failed indexing.
 *   - Tile recomputation is queued (not run inline) to avoid slow batch
 *     ingestion; do not make it synchronous without a queue.
 * ============================================================
 */
import { FieldValue } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getAlgoliaClient, PROPERTIES_INDEX, PROPERTIES_AUTOCOMPLETE, generateSearchPrefixes } from './algolia';
import { getDb } from './firebase';

interface PropertyData {
  id: string;
  tenantId: string;
  name?: string;
  address?: {
    street?: string;
    suburb?: string;
    city?: string;
    postcode?: string;
  };
  location?: { lat: number; lng: number };
  price?: number;
  bedrooms?: number;
  bathrooms?: number;
  propertyType?: string;
  features?: string[];
  status?: string;
  updatedAt?: unknown;
}

export const indexPropertyTrigger = onDocumentWritten(
  {
    document: 'tenants/{tenantId}/properties/{propertyId}',
    retry: true, // Retry with exponential backoff if fails
  },
  async (event) => {
    const { tenantId, propertyId } = event.params;
    
    const client = getAlgoliaClient();
    
    const snapshotAfter = event.data?.after;
    
    // Check if document was deleted
    if (!snapshotAfter || !snapshotAfter.exists) {
      // Handle Delete
      if (client) {
         try {
            await client.deleteObject({
              indexName: PROPERTIES_INDEX,
              objectID: propertyId
            });
            await client.deleteObject({
              indexName: PROPERTIES_AUTOCOMPLETE,
              objectID: propertyId
            });
         } catch (error) {
            console.error(`Failed to delete index for ${propertyId}:`, error);
            throw error; // Let function runtime handle retry
         }
      }
      
      // Recompute tiles
      await queueTileRecomputation(tenantId);
      return;
    }

    // Handle Create / Update
    const property = snapshotAfter.data() as PropertyData;
    
    // Transform Document (excluding PII like street and price)
    const name = property.name || '';
    const suburb = property.address?.suburb || '';
    const city = property.address?.city || '';
    
    let combinedFeatures: string[] = [];
    if (property.features) {
       combinedFeatures = combinedFeatures.concat(property.features);
    }
    const searchTextParts = [
      name, suburb, city
    ].concat(combinedFeatures).filter(Boolean);
    
    const searchText = searchTextParts.join(' ');
    const searchPrefixes = generateSearchPrefixes(searchText);
    
    const indexRecord = {
      objectID: propertyId,
      tenantId: property.tenantId || tenantId,
      name,
      suburb,
      city,
      bedrooms: property.bedrooms || 0,
      bathrooms: property.bathrooms || 0,
      propertyType: property.propertyType || 'Unknown',
      features: property.features || [],
      status: property.status || 'Active',
      location: property.location ? { lat: property.location.lat, lng: property.location.lng } : null,
      _geoloc: property.location ? { lat: property.location.lat, lng: property.location.lng } : null, // For Algolia Geo search
      searchText,
      updatedAt: property.updatedAt ? ((property.updatedAt as any).toMillis?.() || Date.now()) : Date.now(),
    };
    
    const autocompleteRecord = {
      objectID: propertyId,
      tenantId: property.tenantId || tenantId,
      name,
      suburb,
      city,
      searchPrefix: searchPrefixes,
    };

    if (client) {
      try {
        await client.saveObject({
          indexName: PROPERTIES_INDEX,
          body: indexRecord
        });
        
        await client.saveObject({
          indexName: PROPERTIES_AUTOCOMPLETE,
          body: autocompleteRecord
        });
      } catch (error) {
        console.error(`Failed to index property ${propertyId}:`, error);
        
        // Dead letter queue handling for failed indexing
        try {
          const db = getDb();
          await db.collection('dead_letter_queue').add({
            type: 'algolia_index_failure',
            tenantId,
            propertyId,
            error: String(error),
            createdAt: FieldValue.serverTimestamp(),
            status: 'pending'
          });
        } catch (dlqError) {
          console.error('Failed to write to DLQ:', dlqError);
        }
        
        throw error; // Let it retry via exponential backoff
      }
    }

    // Recompute tiles for this tenant, only for affected area if location exists
    const affectedPoint = property.location ? { lat: property.location.lat, lng: property.location.lng } : undefined;
    await queueTileRecomputation(tenantId, affectedPoint);
  }
);

// Async queuing placeholder for vector tile recomputation
async function queueTileRecomputation(tenantId: string, affectedPoint?: { lat: number, lng: number }) {
  // Option 1: Create a PubSub trigger or Task Queue for tile generation
  // Option 2: Run directly (can be slow during batch ingestion, so queueing preferred)
  console.log(`[Queue] Recomputing tiles for tenant: ${tenantId}`);
  try {
     const db = getDb();
     await db.collection('_jobs').add({
        type: 'tile_recompute',
        tenantId,
        affectedPoint: affectedPoint || null,
        createdAt: FieldValue.serverTimestamp(),
        status: 'pending'
     });
  } catch (e) {
     console.error('Failed to queue tile recompute:', e);
  }
}
