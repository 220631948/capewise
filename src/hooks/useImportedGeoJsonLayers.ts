/**
 * ============================================================
 * FILE: src/hooks/useImportedGeoJsonLayers.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
 * FILE: src/hooks/useImportedGeoJsonLayers.ts
 * PURPOSE:
 *   Subscribes to tenant-scoped imported GeoJSON layer documents in Firestore
 *   and reconstructs each layer's FeatureCollection from its `features`
 *   subcollection.
 *   Exposes the assembled layers with a loading flag.
 *
 * RESPONSIBILITIES:
 *   - Listen for changes to imported_geojson documents for a tenant
 *   - Fetch each layer's features subcollection and rebuild GeoJSON
 *   - Surface layersLoading state
 *
 * ARCHITECTURE ROLE:
 *   Feeds imported GeoJSON layers into the map rendering pipeline.
 *
 * KEY ELEMENTS:
 *   - ImportedGeoJsonFeature interface
 *   - useImportedGeoJsonLayers(tenantId?)
 *   - returned { importedLayers, layersLoading }
 *
 * DEPENDENCIES:
 *   - firebase/firestore (collection, query, where, onSnapshot)
 *   - @/lib/safeFirestore (getDocs)
 *   - ../lib/firebase (db)
 *
 * DATA FLOW:
 *   Input:
 *     tenantId
 *   Output:
 *     importedLayers with reconstructed FeatureCollection GeoJSON
 *
 * CHANGE NOTES:
 *   - Loads the full features subcollection per layer on each snapshot
 *   - Subscription errors are logged as warnings and treated gracefully
 *
 * AI AGENT NOTES:
 *   - Layer features live in a subcollection, not inline on the layer doc.
 * ============================================================
 */
import { getDocs } from '@/lib/safeFirestore';
import { useState, useEffect } from 'react';
import { db } from '../lib/firebase';
import { collection, query, where, onSnapshot } from 'firebase/firestore';

export interface ImportedGeoJsonFeature {
  id: string;
  geojson: any; // FeatureCollection or Feature
  name?: string;
  features?: any[];
}

export function useImportedGeoJsonLayers(tenantId?: string) {
  const [importedLayers, setImportedLayers] = useState<any[]>([]);
  const [layersLoading, setLayersLoading] = useState(false);

  useEffect(() => {
    if (!tenantId) {
      setImportedLayers([]);
      return;
    }

    setLayersLoading(true);
    const q = query(collection(db, 'imported_geojson'), where('tenantId', '==', tenantId));
    
    const unsubscribe = onSnapshot(q, async (snapshot) => {
      // For each layer, we'll fetch its features subcollection
      const layersPromises = snapshot.docs.map(async (doc) => {
        const layerData = doc.data();
        
        let geojsonFeatures: any[] = [];
        try {
           const featuresSnapshot = await getDocs(collection(db, 'imported_geojson', doc.id, 'features'));
           geojsonFeatures = featuresSnapshot.docs.map(fDoc => {
             const fData = fDoc.data();
             // the geometry is usually stored inside fData.geometry
             // We'll reconstruct the feature
             return {
               type: fData.type || "Feature",
               geometry: fData.geometry,
               properties: fData.properties || {},
               id: fDoc.id
             };
           });
        } catch (e) {
           console.error("Error fetching features for layer", doc.id, e);
        }

        return {
          id: doc.id,
          ...layerData,
          geojson: {
            type: "FeatureCollection",
            features: geojsonFeatures
          }
        };
      });

      const layers = await Promise.all(layersPromises);
      setImportedLayers(layers);
      setLayersLoading(false);
    }, (error) => {
      console.warn("Notice fetching importedGeoJsonLayers:", error?.message || error);
      setLayersLoading(false);
    });

    return () => unsubscribe();
  }, [tenantId]);

  return { importedLayers, layersLoading };
}
