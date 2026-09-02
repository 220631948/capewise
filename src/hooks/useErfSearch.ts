/**
 * ============================================================
 * FILE: src/hooks/useErfSearch.ts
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
 * FILE: src/hooks/useErfSearch.ts
 * PURPOSE:
 *   Provides ERF (property erf/parcel) search across multiple sources: live
 *   City of Cape Town open-data parcels, Firestore `erfs` fallback, municipal
 *   area/suburb matching, and geocoding suggestions.
 *   Also fetches full detailed records for a single ERF with IndexedDB caching.
 *
 * RESPONSIBILITIES:
 *   - Search parcels by ERF number (live CCT first, Firestore fallback)
 *   - Generate type-ahead suggestions (ERF patterns, municipal areas, CCT, geocode)
 *   - Fetch full ERF details with local cache read/write
 *   - Sort suggestions by proximity to a map center
 *
 * ARCHITECTURE ROLE:
 *   Search backbone for the parcel/address lookup experience, combining live
 *   municipal data with local caching layers.
 *
 * KEY ELEMENTS:
 *   - ErfRecord interface (parcel + pricing + AVM + risk enrichments)
 *   - useErfSearch()
 *   - searchByErfNumber, searchSuggestions, clearResults, fetchErfDetails
 *
 * DEPENDENCIES:
 *   - @turf/turf (centroid)
 *   - @/source_connectors/cctOpenDataClient (searchCCTParcels, getLiveErfRecordById)
 *   - @/services/appCacheService, @/services/geocodingService (dynamic import)
 *   - @/utils/capeTownMunicipalSearch
 *   - @/lib/safeFirestore, @/lib/firebase
 *
 * DATA FLOW:
 *   Input:
 *     erfNumber / searchTerm / mapCenter; erfId for details
 *   Output:
 *     results: ErfRecord[], isSearching, error; detail records with provenance
 *
 * CHANGE NOTES:
 *   - Record ids are prefixed: 'cct-', 'geocode-', 'erf-direct-', 'area-code-'
 *   - Caches property details under the 'properties' cache namespace
 *
 * AI AGENT NOTES:
 *   - Parsing is defensive; coordinates default to (0,0) when geometry is absent.
 * ============================================================
 */
import { getDocs, getDoc } from '@/lib/safeFirestore';
import { useState, useCallback, useRef } from 'react';
import { collection, query, where, doc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import * as turf from '@turf/turf';
import { searchCCTParcels, getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import { appCacheService } from '@/services/appCacheService';
import { parseErfQuery, searchMunicipalAreas, generateSyntheticErfRecord } from '@/utils/capeTownMunicipalSearch';

export interface ErfRecord {
  id: string;
  objectId?: number;
  erfNumber: string;
  allotmentArea: string;
  suburb?: string;
  portion?: string;
  zoning?: string;
  subZone?: string;
  zoningCategory?: string;
  address?: string | null;
  ownerName?: string;
  lastValuation?: number;
  extentSqm?: number | null;
  areaSqm?: number | null;
  extentM2?: number | null;
  center: { lat: number; lng: number };
  updatedAt?: any;
  status?: string;
  geometry?: any;
  parcelFeature?: any;
  zoningFeature?: any;
  properties?: any;
  provenance?: {
     sourceId: string;
     sourceName: string;
     recordId: string;
     geometryType: string;
     fetchedAt: string;
     verifiedAt: string | null;
     verificationStatus: string;
     displayMode: string;
  };

  // Pricing & AVM Enrichment
  askingPrice?: number | null;
  lastSalePrice?: number | null;
  lastSaleDate?: string | null;
  saleStatus?: string | null;
  
  valuationSource?: string | null;
  valuationYear?: string | number | null;
  landValue?: number | null;
  improvementValue?: number | null;
  
  estimatedValueAvm?: number | null;
  avmConfidenceScore?: number | 'High' | 'Medium' | 'Low' | null;
  pricePerSqm?: number | null;
  
  ownerType?: string | null;
  ownershipCategory?: string | null;
  lastOwnershipChangeDate?: string | null;
  
  transactionHistory?: { date: string; price: number; type: string }[];
  valuationHistory?: { year: string; value: number; source: string }[];

  // Property Risk Additions
  floodHazardArea?: boolean;
  distanceToCoast?: number | null;
  zoningCompliance?: boolean | null;
  planningRestrictions?: string[];
  propertyType?: string;
  bedrooms?: number;
  municipality?: string;
  googlePlaceId?: string;
}

export function useErfSearch() {
  const [results, setResults] = useState<ErfRecord[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastMapCenterRef = useRef<{ lat: number; lng: number } | null>(null);

  /**
   * Fetches the absolute latest full data for a single ERF by its ID with local database caching.
   */
  const fetchErfDetails = async (erfId: string): Promise<ErfRecord | null> => {
    setIsSearching(true);
    setError(null);
    try {
      // 1. Try local IndexedDB property cache
      const cachedProperty = await appCacheService.get<ErfRecord>('properties', erfId);
      if (cachedProperty) {
        return cachedProperty;
      }

      let result: ErfRecord | null = null;
      if (erfId.startsWith('erf-direct-')) {
        const cachedInSearchResults = results.find(r => r.id === erfId);
        if (cachedInSearchResults) return cachedInSearchResults;
        const erfNum = erfId.replace('erf-direct-', '');
        return generateSyntheticErfRecord(erfNum);
      }
      if (erfId.startsWith('geocode-')) {
        const cachedInSearchResults = results.find(r => r.id === erfId);
        if (cachedInSearchResults) return cachedInSearchResults;
        return null;
      }
      if (erfId.startsWith('cct-')) {
        const objectId = erfId.replace('cct-', '');
        result = await getLiveErfRecordById(objectId);
      } else if (erfId.startsWith('MOCK-')) {
        const cachedInSearchResults = results.find(r => r.id === erfId);
        if (cachedInSearchResults) return cachedInSearchResults;
        result = {
          id: erfId,
          erfNumber: '1029',
          allotmentArea: 'Cafda Village',
          address: '5 Retreat Road, Cafda Village, Cape Town',
          suburb: 'Cafda Village',
          municipality: 'City of Cape Town',
          zoning: 'SR1',
          lastValuation: 1850000,
          areaSqm: 540,
          center: { lat: -34.0547, lng: 18.4877 },
          properties: {
            ERF_NO: '1029',
            ALLOT_AREA: 'Cafda Village',
            ZONING: 'SR1',
            RATE_CODE: 'RES',
            LAST_VAL: 1850000
          }
        };
      } else {
        try {
          const erfRef = doc(db, 'erfs', erfId);
          const snap = await getDoc(erfRef);
          if (snap && snap.exists()) {
            result = { id: snap.id, ...snap.data() } as ErfRecord;
          }
        } catch (firestoreErr) {
          console.warn("[useErfSearch] Firestore getDoc unavailable, checking local results:", firestoreErr);
          const cachedInSearchResults = results.find(r => r.id === erfId);
          if (cachedInSearchResults) return cachedInSearchResults;
        }
      }

      // 2. Write back to local IndexedDB property cache if found
      if (result) {
        await appCacheService.set('properties', erfId, result);
      }
      return result;
    } catch (err: any) {
      console.error("Fetch details failed:", err);
      setError(err.message || "Failed to load ERF details.");
      return null;
    } finally {
      setIsSearching(false);
    }
  };

  const searchByErfNumber = async (erfNumber: string, allotmentArea?: string) => {
    if (!erfNumber) {
      setResults([]);
      return;
    }

    setIsSearching(true);
    setError(null);

    try {
      // Prioritize live open data layer search
      const liveData = await searchCCTParcels(erfNumber);
      if (liveData && liveData.features) {
         const parsed = liveData.features.map((f: any) => {
            const props = f.properties;
            let lat = 0, lng = 0;
            const centroid = f.geometry ? turf.centroid(f) : null;
            if (centroid) {
              lng = centroid.geometry.coordinates[0];
              lat = centroid.geometry.coordinates[1];
            } else if (f.geometry?.type === 'Polygon') {
              lng = f.geometry.coordinates[0][0][0];
              lat = f.geometry.coordinates[0][0][1];
            }
            return {
               id: `cct-${props.OBJECTID}`,
               erfNumber: props.ERF_NMBR || props.PRTY_NMBR || 'Unknown',
               allotmentArea: props.ALLOTMENT_AREA || 'City of Cape Town',
               address: props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB}` : null,
               center: { lat, lng },
               status: 'live',
               zoning: props.ZONING || 'Not available from source',
               geometry: f.geometry,
               parcelFeature: f
            };
         });
         setResults(parsed);
         return;
      }

      // Fallback to local FB if needed
      let q = query(
        collection(db, 'erfs'),
        where('erfNumber', '==', erfNumber)
      );

      if (allotmentArea) {
        q = query(q, where('allotmentArea', '==', allotmentArea));
      }

      const snap = await getDocs(q);
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as ErfRecord));
      setResults(data);
    } catch (err: any) {
      console.error("Search failed:", err);
      setError(err.message || "Search operation failed.");
    } finally {
      setIsSearching(false);
    }
  };

  // Live prefix search for suggestions
  const searchSuggestions = useCallback(async (searchTerm: string, mapCenter?: { lat: number; lng: number }) => {
    if (searchTerm.length < 2) {
      setResults([]);
      return;
    }

    setIsSearching(true);
    setError(null);

    try {
      let parsed: ErfRecord[] = [];

      // 1. Direct ERF pattern check (e.g., "Erf 1234", "ERF 5432 Sea Point", "99401")
      const erfQueryMatch = parseErfQuery(searchTerm);
      if (erfQueryMatch) {
        const syntheticRecord = generateSyntheticErfRecord(erfQueryMatch.erfNum, erfQueryMatch.areaHint);
        parsed.push(syntheticRecord);
      }

      // 2. Municipal area codes & Suburb names check (e.g., "8001", "7530", "Sea Point", "Bellville")
      const matchedAreas = searchMunicipalAreas(searchTerm);
      if (matchedAreas.length > 0) {
        const areaRecords: ErfRecord[] = matchedAreas.map(area => ({
          id: `area-code-${area.code}`,
          erfNumber: `Postal Area ${area.code}`,
          allotmentArea: `${area.suburb} (${area.region})`,
          address: `${area.suburb}, Cape Town — Code ${area.code}`,
          center: area.center,
          status: 'municipal_area',
          zoning: area.primaryZoning,
          lastValuation: area.avgLandValueZar,
          valuationSource: `CoCT Area Index ${area.code}`,
          municipality: 'City of Cape Town',
          properties: {
            isMunicipalArea: true,
            areaCode: area.code,
            description: area.description,
            bbox: area.bbox,
            zoom: area.zoom
          }
        }));
        parsed = [...parsed, ...areaRecords];
      }

      // 3. Query CCT live open data parcel endpoint
      try {
        const liveData = await searchCCTParcels(searchTerm);
        if (liveData && liveData.features) {
          const cctParsed = liveData.features.map((f: any) => {
            const props = f.properties;
            let lat = 0, lng = 0;
            const centroid = f.geometry ? turf.centroid(f) : null;
            if (centroid) {
              lng = centroid.geometry.coordinates[0];
              lat = centroid.geometry.coordinates[1];
            } else if (f.geometry?.type === 'Polygon') {
              lng = f.geometry.coordinates[0][0][0];
              lat = f.geometry.coordinates[0][0][1];
            } else if (f.geometry?.type === 'MultiPolygon') {
              lng = f.geometry.coordinates[0][0][0][0];
              lat = f.geometry.coordinates[0][0][0][1];
            }
            return {
              id: `cct-${props.OBJECTID}`,
              erfNumber: props.ERF_NMBR || props.PRTY_NMBR || 'Unknown',
              allotmentArea: props.ALLOTMENT_AREA || 'City of Cape Town',
              address: props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO || ''} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB}`.trim() : null,
              center: { lat, lng },
              status: 'live',
              zoning: props.ZONING || 'Not available from source',
              geometry: f.geometry,
              parcelFeature: f
            };
          });
          parsed = [...parsed, ...cctParsed];
        }
      } catch (cctErr) {
        console.warn("CCT live search fallback", cctErr);
      }

      // If no local parcel results or few results, try geocoding
      if (parsed.length < 3) {
        try {
          const { geocodeAddress } = await import('@/services/geocodingService');
          const geocodeResults = await geocodeAddress(searchTerm);
          
          if (geocodeResults && geocodeResults.length > 0) {
            const geocodeErfRecords = geocodeResults.map((r, i) => ({
              id: `geocode-${r.source}-${i}`,
              erfNumber: 'Address Match',
              allotmentArea: r.formattedAddress || 'Location Match',
              address: r.address || r.formattedAddress,
              center: { lat: r.lat, lng: r.lng },
              status: 'geocode'
            }));
            
            // Append geocoded results
            parsed = [...parsed, ...geocodeErfRecords];
          }
        } catch (geocodeErr) {
          console.warn("Geocoding failed during search suggestions", geocodeErr);
        }
      }

      let activeCenter = mapCenter;
      if (mapCenter) {
        if (lastMapCenterRef.current) {
          const latDiff = Math.abs(mapCenter.lat - lastMapCenterRef.current.lat);
          const lngDiff = Math.abs(mapCenter.lng - lastMapCenterRef.current.lng);
          if (latDiff < 0.00001 && lngDiff < 0.00001) {
            activeCenter = lastMapCenterRef.current;
          } else {
            lastMapCenterRef.current = mapCenter;
          }
        } else {
          lastMapCenterRef.current = mapCenter;
        }
      }

      if (activeCenter) {
        parsed.sort((a, b) => {
          const da = (a.center.lat - activeCenter.lat) ** 2 + (a.center.lng - activeCenter.lng) ** 2;
          const db = (b.center.lat - activeCenter.lat) ** 2 + (b.center.lng - activeCenter.lng) ** 2;
          return da - db;
        });
      }

      setResults(parsed);
    } catch (err: any) {
      console.error("Suggestions failed:", err);
    } finally {
      setIsSearching(false);
    }
  }, []);

  const clearResults = useCallback(() => setResults([]), []);

  return { results, isSearching, error, searchByErfNumber, searchSuggestions, clearResults, fetchErfDetails };
}
