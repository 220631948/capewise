/**
 * ============================================================
 * FILE: src/hooks/useSourceCatalog.ts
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
 * FILE: src/hooks/useSourceCatalog.ts
 * PURPOSE:
 *   Loads the verified data-source catalog from the Firestore `source_catalog`
 *   collection, falling back to a hardcoded seed list when the collection is
 *   missing or empty.
 *   Exposes lookup-by-id plus loading state for source attribution UI.
 *
 * RESPONSIBILITIES:
 *   - Fetch source records from Firestore
 *   - Fall back to VERIFIED_SOURCES seed data
 *   - Look up a source by id/sourceId
 *
 * ARCHITECTURE ROLE:
 *   Source provenance/attribution registry for the OSINT-verified data layer.
 *
 * KEY ELEMENTS:
 *   - SourceRecord interface
 *   - VERIFIED_SOURCES seed constant
 *   - useSourceCatalog(), fetchSources, getSourceById
 *
 * DEPENDENCIES:
 *   - @/lib/safeFirestore (getDocs)
 *   - @/lib/firebase (db)
 *   - firebase/firestore (collection)
 *
 * DATA FLOW:
 *   Input:
 *     source id for lookups
 *   Output:
 *     sources list (Firestore or seed), isLoading, getSourceById
 *
 * CHANGE NOTES:
 *   - Seed catalog covers Google Maps Platform, CCT open data, WCGP, OSM,
 *     Open-Meteo, SANBI, and registry/market references
 *   - Firestore failures keep the seed list and warn in console
 *
 * AI AGENT NOTES:
 *   - verificationStatus values: verified-integration, pending-integration,
 *     metadata-only.
 * ============================================================
 */
import { getDocs } from '@/lib/safeFirestore';
import { useState, useCallback, useEffect } from 'react';
import { collection } from 'firebase/firestore';
import { db } from '@/lib/firebase';

export interface SourceRecord {
  id: string;
  sourceId: string;
  name: string;
  category: 'cadastre' | 'zoning' | 'contextual' | 'market' | 'registry' | 'imagery';
  websiteUrl: string;
  licenseNote: string;
  coverage: string;
  qualityBadge: string;
  retrievedAt?: any;
  verifiedAt?: any;
  isPublic: boolean;
  purposeDesc: string;
  verificationStatus?: 'verified-integration' | 'pending-integration' | 'metadata-only';
}

// Fallback seed data so the UI remains robust regardless of Firestore being seeded.
export const VERIFIED_SOURCES: SourceRecord[] = [
  {
    id: 'google_maps_platform',
    sourceId: 'google_maps_platform',
    name: 'Google Maps Platform',
    category: 'imagery',
    websiteUrl: 'https://mapsplatform.google.com/',
    licenseNote: 'Google Maps Platform Terms of Service',
    coverage: 'Global',
    qualityBadge: 'Primary Engine',
    isPublic: true,
    purposeDesc: 'Primary GIS ecosystem providing high-resolution satellite imagery, road networks, and elevation data.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'google_places_api',
    sourceId: 'google_places_api',
    name: 'Google Places API',
    category: 'contextual',
    websiteUrl: 'https://developers.google.com/maps/documentation/places/web-service/overview',
    licenseNote: 'Google Maps Platform Terms of Service',
    coverage: 'Global',
    qualityBadge: 'Authoritative',
    isPublic: true,
    purposeDesc: 'Standard for local POI intelligence, autocomplete, and place details.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'google_street_view',
    sourceId: 'google_street_view',
    name: 'Google Street View Static API',
    category: 'imagery',
    websiteUrl: 'https://developers.google.com/maps/documentation/streetview/overview',
    licenseNote: 'Google Maps Platform Terms of Service',
    coverage: 'Global (Extensive)',
    qualityBadge: 'Primary Perspective',
    isPublic: true,
    purposeDesc: 'Static 360° panoramas for frontage verification and site context.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'google_solar_api',
    sourceId: 'google_solar_api',
    name: 'Google Solar (Project Sunroof)',
    category: 'imagery',
    websiteUrl: 'https://developers.google.com/maps/documentation/solar/overview',
    licenseNote: 'Google Maps Platform Terms of Service',
    coverage: 'Metros (Select)',
    qualityBadge: 'Primary Energy Intel',
    isPublic: true,
    purposeDesc: 'Highly granular rooftop solar potential and environmental intelligence.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'cct_open_data_portal',
    sourceId: 'cct_open_data_portal',
    name: 'City of Cape Town Open Data Portal',
    category: 'contextual',
    websiteUrl: 'https://odp.capetown.gov.za/',
    licenseNote: 'City of Cape Town Open Data License',
    coverage: 'Cape Town Metro',
    qualityBadge: 'Authoritative',
    isPublic: true,
    purposeDesc: 'Authoritative public municipal data catalog for spatial base layers.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'cct_zoning',
    sourceId: 'cct_zoning',
    name: 'City of Cape Town Zoning',
    category: 'zoning',
    websiteUrl: 'https://odp.capetown.gov.za/',
    licenseNote: 'City of Cape Town Open Data License',
    coverage: 'Cape Town Metro',
    qualityBadge: 'Authoritative',
    isPublic: true,
    purposeDesc: 'Zoning layer reference to determine permissible land uses.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'cct_land_parcels',
    sourceId: 'cct_land_parcels',
    name: 'City of Cape Town Land Parcels',
    category: 'cadastre',
    websiteUrl: 'https://odp.capetown.gov.za/',
    licenseNote: 'City of Cape Town Open Data License',
    coverage: 'Cape Town Metro',
    qualityBadge: 'Authoritative',
    isPublic: true,
    purposeDesc: 'Cadastre/parcel layer reference for geographical boundaries.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'wcgp-cadastre-vector',
    sourceId: 'wcgp-cadastre-vector',
    name: 'Western Cape Government Open Data',
    category: 'cadastre',
    websiteUrl: 'https://westerncape.gov.za/',
    licenseNote: 'Western Cape Open Data License',
    coverage: 'Western Cape Province',
    qualityBadge: 'Authoritative',
    isPublic: true,
    purposeDesc: 'Province-wide cadastral and contextual layers.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'wcgp-zoning',
    sourceId: 'wcgp-zoning',
    name: 'Western Cape Zoning',
    category: 'zoning',
    websiteUrl: 'https://westerncape.gov.za/',
    licenseNote: 'Western Cape Open Data License',
    coverage: 'Western Cape Province',
    qualityBadge: 'Authoritative',
    isPublic: true,
    purposeDesc: 'Province-wide zoning information.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'osm_overpass_transit_amenities',
    sourceId: 'osm_overpass_transit_amenities',
    name: 'OSM Overpass API (Cape Town Transit & Public Amenities)',
    category: 'contextual',
    websiteUrl: 'https://overpass-api.de/',
    licenseNote: 'OpenStreetMap Contributors (ODbL)',
    coverage: 'Cape Town Metro (Transit points & public spaces)',
    qualityBadge: 'Real-Time Transit',
    isPublic: true,
    purposeDesc: 'Client-side Overpass QL bounding box spatial query stream for railway stations, transit hubs, and public amenities.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'open_meteo_flood_risk',
    sourceId: 'open_meteo_flood_risk',
    name: 'Open-Meteo Real-Time Weather & Torrential Flood Risk Score',
    category: 'imagery',
    websiteUrl: 'https://open-meteo.com/',
    licenseNote: 'Creative Commons Attribution 4.0 International',
    coverage: 'Global Grid (CoCT Centroids)',
    qualityBadge: 'Environmental Intel',
    isPublic: true,
    purposeDesc: 'Captures centroid coordinates of active property polygons on-the-fly to calculate real-time precipitation, moisture vectors, and flash-flood index ratings.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'sanbi_bgis_biodiversity',
    sourceId: 'sanbi_bgis_biodiversity',
    name: 'SANBI BGIS (Western Cape Critical Biodiversity Areas)',
    category: 'zoning',
    websiteUrl: 'https://bgis.sanbi.org/',
    licenseNote: 'SANBI Intellectual Property & Open Access Framework',
    coverage: 'Western Cape Province',
    qualityBadge: 'Critical Biodiversity Overlay',
    isPublic: true,
    purposeDesc: 'WMS Raster Tile Source integrating high-performance biodiversity buffers and ecological protection scheme rules natively with the client map canvas.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'coct_municipal_infrastructure',
    sourceId: 'coct_municipal_infrastructure',
    name: 'CoCT Municipal Infrastructure, Clinics & Wards Portal',
    category: 'contextual',
    websiteUrl: 'https://odp.capetown.gov.za/',
    licenseNote: 'City of Cape Town Open Data License',
    coverage: 'Cape Town Metro',
    qualityBadge: 'Proxied Infrastructure',
    isPublic: true,
    purposeDesc: 'Proxied ArcGIS REST FeatureServer queries serving cached spatial collections to client symbol maps, dodging municipal CORS blocks and system timeouts.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'wcg_spatial_portal_facilities',
    sourceId: 'wcg_spatial_portal_facilities',
    name: 'Western Cape Government Facilities WFS Index (Health & Schools)',
    category: 'contextual',
    websiteUrl: 'https://gis.westerncape.gov.za/',
    licenseNote: 'WCG Open Spatial Data Agreement',
    coverage: 'Western Cape Province',
    qualityBadge: 'Provincial Facility Clusters',
    isPublic: true,
    purposeDesc: 'Server-side aggregated, client-side clustered diagnostic facility points compiled via Web Feature Service responses for extreme rendering fidelity.',
    verificationStatus: 'verified-integration'
  },
  {
    id: 'deeds_registration',
    sourceId: 'deeds_registration',
    name: 'SA Deeds Registration',
    category: 'registry',
    websiteUrl: 'https://deeds.gov.za/',
    licenseNote: 'Official Registry / Regulated',
    coverage: 'South Africa',
    qualityBadge: 'Authoritative',
    isPublic: true,
    purposeDesc: 'Official registry reference for future lawful verification workflows.',
    verificationStatus: 'metadata-only'
  },
  {
    id: 'property24_property_data',
    sourceId: 'property24_property_data',
    name: 'Property24 Index',
    category: 'market',
    websiteUrl: 'https://www.property24.com/',
    licenseNote: 'Commercial License Required',
    coverage: 'South Africa',
    qualityBadge: 'Commercial / Reference',
    isPublic: false,
    purposeDesc: 'Commercial market-data reference for contextual analysis.',
    verificationStatus: 'metadata-only'
  },
  {
    id: 'property24_development_api',
    sourceId: 'property24_development_api',
    name: 'Property24 Dev Sandbox',
    category: 'market',
    websiteUrl: 'https://www.property24.com/',
    licenseNote: 'Commercial License Required',
    coverage: 'South Africa',
    qualityBadge: 'Sandbox Environment',
    isPublic: false,
    purposeDesc: 'Integration sandbox for commercial development API.',
    verificationStatus: 'pending-integration'
  }
];

export function useSourceCatalog() {
  const [sources, setSources] = useState<SourceRecord[]>(VERIFIED_SOURCES);
  const [isLoading, setIsLoading] = useState(false);

  const fetchSources = useCallback(async () => {
    setIsLoading(true);
    try {
      const snap = await getDocs(collection(db, 'source_catalog'));
      if (!snap.empty) {
         setSources(snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as SourceRecord)));
      }
    } catch (err: any) {
      console.warn("Using fallback source layout. Firestore collection missing or empty:", err.message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSources();
  }, [fetchSources]);

  const getSourceById = (id: string) => {
    return sources.find(s => s.sourceId === id || s.id === id);
  };

  return { sources, isLoading, fetchSources, getSourceById };
}
