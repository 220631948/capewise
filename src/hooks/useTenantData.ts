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
import { addDoc, updateDoc } from '@/lib/safeFirestore';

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
        errors: [],
      };

      // Strict WGS84 / coordinate order validation [lng, lat]
      for (const feature of rawData.features) {
        // Schema validation
        let isValid = true;
        if (
          !feature.properties?.erfNumber &&
          !feature.properties?.ERF_NMBR &&
          !feature.properties?.PRTY_NMBR
        ) {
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
              throw new Error(
                `Invalid WGS84 coordinates: [${lng}, ${lat}]. Ensure [longitude, latitude] order.`
              );
            }
            if (lat > 16 && lat < 33 && lng > -35 && lng < -22) {
              throw new Error(
                `Coordinates [${lng}, ${lat}] appear to be flipped for South Africa. Ensure [longitude, latitude] order.`
              );
            }
          }
        };

        try {
          validateCoords(feature.geometry.coordinates);
        } catch (e: any) {
          throw new Error(`Validation Error in feature ${feature.id || 'unknown'}: ${e.message}`, {
            cause: e,
          });
        }
      }

      setValidationResults(results);

      const subset = rawData.features.slice(0, 500);

      // Create the parent layer record in an importing state first so active
      // snapshot listeners wait until all feature subcollection writes finish.
      const layerRef = await addDoc(collection(db, 'imported_geojson'), {
        name: file.name.replace('.geojson', ''),
        tenantId,
        ownerId: auth.currentUser?.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        featureCount: subset.length,
        validationSummary: results,
        status: 'importing',
        featuresReady: false,
        featuresVersion: 0,
        provenance: {
          tenantId,
          sourceFilename: file.name,
          importTimestamp: serverTimestamp(),
          validationStatus: 'success',
          rejectedFeatures: [],
        },
      });

      // Save features in subcollection, then mark parent layer ready with version marker.
      const featuresRef = collection(db, 'imported_geojson', layerRef.id, 'features');
      try {
        const promises = subset.map((f: any) =>
          addDoc(featuresRef, {
            ...f,
            tenantId,
            layerId: layerRef.id,
            createdAt: serverTimestamp(),
          })
        );

        await Promise.all(promises);

        await updateDoc(layerRef, {
          status: 'active',
          featuresReady: true,
          featuresVersion: 1,
          featuresUpdatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          featureCount: subset.length,
        });
      } catch (writeErr) {
        try {
          await updateDoc(layerRef, {
            status: 'failed',
            featuresReady: false,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Best-effort status update; preserve the original write error.
        }
        throw writeErr;
      }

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
