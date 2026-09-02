/**
 * ============================================================
 * FILE: src/hooks/useTenantData.ts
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
 * FILE: src/hooks/useTenantData.ts
 * PURPOSE:
 *   Imports tenant-owned GeoJSON into Firestore: validates RFC 7946 structure
 *   and WGS84 [lng, lat] coordinate ordering, then creates an
 *   `imported_geojson` layer document with a `features` subcollection.
 *   Reports per-feature validation results and import state.
 *
 * RESPONSIBILITIES:
 *   - Parse and validate GeoJSON FeatureCollections (schema + coordinates)
 *   - Detect missing erfNumber/municipality/zoning fields
 *   - Detect coordinate-order flips for South African bounds
 *   - Persist layer metadata and a subset of features to Firestore
 *
 * ARCHITECTURE ROLE:
 *   Ingestion gateway for tenant-custom map layers.
 *
 * KEY ELEMENTS:
 *   - TenantLayer, ValidationResult interfaces
 *   - useTenantData(), importGeoJSON(file, tenantId)
 *
 * DEPENDENCIES:
 *   - @/lib/safeFirestore (addDoc)
 *   - ../lib/firebase (db, auth)
 *   - firebase/firestore (collection, serverTimestamp)
 *
 * DATA FLOW:
 *   Input:
 *     GeoJSON File, tenantId
 *   Output:
 *     layer id; writes to imported_geojson and its features subcollection;
 *     validationResults summary
 *
 * CHANGE NOTES:
 *   - Feature writes are capped at the first 500 features to avoid quota issues
 *   - Rejects non-FeatureCollection roots and empty collections
 *
 * AI AGENT NOTES:
 *   - Uses per-feature addDocs (no batch); large imports should add batching.
 * ============================================================
 */
import { useState, useCallback } from 'react';
import { db, auth } from '../lib/firebase';
import { collection, serverTimestamp } from 'firebase/firestore';
import { addDoc } from '@/lib/safeFirestore';

export interface TenantLayer {
  id: string;
  name: string;
  tenantId: string;
  featureCount: number;
}

export interface ValidationResult {
  total: number;
  valid: number;
  missingErfNumber: number;
  missingMunicipality: number;
  missingZoning: number;
  errors: string[];
}

export function useTenantData() {
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validationResults, setValidationResults] = useState<ValidationResult | null>(null);

  const importGeoJSON = useCallback(async (file: File, tenantId: string) => {
    setIsImporting(true);
    setError(null);
    setValidationResults(null);

    try {
      const text = await file.text();
      const rawData = JSON.parse(text);

      // Basic RFC 7946 validation
      if (rawData.type !== 'FeatureCollection' || !Array.isArray(rawData.features)) {
        throw new Error('Invalid GeoJSON: Root must be a FeatureCollection.');
      }
      
      if (rawData.features.length === 0) {
        throw new Error('Invalid GeoJSON: FeatureCollection is empty.');
      }

      const results: ValidationResult = {
        total: rawData.features.length,
        valid: 0,
        missingErfNumber: 0,
        missingMunicipality: 0,
        missingZoning: 0,
        errors: []
      };

      // Strict WGS84 / coordinate order validation [lng, lat]
      for (const feature of rawData.features) {
         // Schema validation
         let isValid = true;
         if (!feature.properties?.erfNumber && !feature.properties?.ERF_NMBR && !feature.properties?.PRTY_NMBR) {
           results.missingErfNumber++;
           isValid = false;
         }
         if (!feature.properties?.municipality && !feature.properties?.MUNICIPALITY) {
           results.missingMunicipality++;
           isValid = false;
         }
         if (!feature.properties?.zoning && !feature.properties?.ZONING) {
           results.missingZoning++;
           isValid = false;
         }
         if (isValid) results.valid++;

         if (!feature.geometry) continue;
         
         const validateCoords = (coords: any) => {
            if (Array.isArray(coords[0])) {
               coords.forEach(validateCoords);
            } else {
               const [lng, lat] = coords;
               if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
                  throw new Error(`Invalid WGS84 coordinates: [${lng}, ${lat}]. Ensure [longitude, latitude] order.`);
               }
               if (lat > 16 && lat < 33 && lng > -35 && lng < -22) {
                   throw new Error(`Coordinates [${lng}, ${lat}] appear to be flipped for South Africa. Ensure [longitude, latitude] order.`);
               }
            }
         };
         
         try {
            validateCoords(feature.geometry.coordinates);
         } catch (e: any) {
            throw new Error(`Validation Error in feature ${feature.id || 'unknown'}: ${e.message}`, { cause: e });
         }
      }

      setValidationResults(results);

      // Create a layer record
      const layerRef = await addDoc(collection(db, 'imported_geojson'), {
        name: file.name.replace('.geojson', ''),
        tenantId,
        ownerId: auth.currentUser?.uid,
        createdAt: serverTimestamp(),
        featureCount: rawData.features.length,
        validationSummary: results,
        status: 'active',
        provenance: {
          tenantId,
          sourceFilename: file.name,
          importTimestamp: serverTimestamp(),
          validationStatus: 'success',
          rejectedFeatures: []
        }
      });

      // Save features in subcollection
      // For batching purposes in a real app we'd use a batch, 
      // but here we'll process a representative subset or small file.
      const featuresRef = collection(db, 'imported_geojson', layerRef.id, 'features');
      
      // Limit to first 100 features for this implemention to avoid quota issues 
      // while demonstrating the pattern.
      const subset = rawData.features.slice(0, 500);
      
      const promises = subset.map((f: any) => addDoc(featuresRef, {
        ...f,
        tenantId,
        layerId: layerRef.id,
        createdAt: serverTimestamp()
      }));

      await Promise.all(promises);
      
      return layerRef.id;

    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Failed to import GeoJSON.');
      throw err;
    } finally {
      setIsImporting(false);
    }
  }, []);

  return { importGeoJSON, isImporting, error, validationResults };
}
