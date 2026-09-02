/**
 * ============================================================
 * FILE: src/services/geocodingService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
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
 * FILE: src/services/geocodingService.ts
 * PURPOSE:
 *   Address <-> coordinate geocoding for CapeWise. It resolves street
 *   addresses to lat/lng pairs (and vice versa) using OpenCage Geocoding
 *   as the primary provider and OpenStreetMap Nominatim as an automatic
 *   fallback, with a failure-based circuit breaker.
 *
 * RESPONSIBILITIES:
 *   - Forward geocoding: address text -> up to 5 GeocodeResult candidates.
 *   - Reverse geocoding: lat/lng -> single GeocodeResult address.
 *   - Validate the OpenCage API key from env before use.
 *   - Track consecutive OpenCage failures and trip the provider off after
 *     MAX_OPENCAGE_FAILURES.
 *   - Send a compliant User-Agent header on Nominatim requests.
 *
 * ARCHITECTURE ROLE:
 *   Utility layer used by search components and hooks (e.g., location
 *   search, fly-to-coordinates flows). All network I/O goes through the
 *   shared robustFetch wrapper (../lib/robustFetch) for resilience. It is
 *   stateless aside from the module-level openCageFailedCount counter.
 *
 * KEY ELEMENTS:
 *   - GeocodeResult: output shape (address, lat, lng, source, confidence).
 *   - geocodeAddress(address): forward geocode with OpenCage->Nominatim
 *     fallback and circuit breaker.
 *   - reverseGeocode(lat, lng): reverse geocode with the same fallback.
 *
 * DEPENDENCIES:
 *   - ../lib/robustFetch (fetchJson)
 *   - https://api.opencagedata.com/geocode/v1/json (OpenCage API)
 *   - https://nominatim.openstreetmap.org/search and /reverse (OSM)
 *   - VITE_OPENCAGE_API_KEY (import.meta.env)
 *
 * DATA FLOW:
 *   Input:
 *     Address string, or numeric lat/lng pair.
 *   Output:
 *     GeocodeResult[] (forward) or GeocodeResult | null (reverse);
 *     empty array / null when all providers fail or input is empty.
 *
 * CHANGE NOTES:
 *   - OpenCage is skipped entirely when the key is missing, placeholder,
 *     dummy, or too short — not merely on runtime failure.
 *   - Nominatim confidence is approximated as importance * 10.
 *   - Geocoders return latitude/longitude; downstream consumers must
 *     reorder to [longitude, latitude] for the EPSG:4326 storage boundary.
 *
 * AI AGENT NOTES:
 *   - Keep the User-Agent header on Nominatim calls or the service gets
 *     blocked by OSM usage policy.
 *   - Do not reset openCageFailedCount except inside a successful OpenCage
 *     response path.
 *   - Coordinates returned are WGS84; store as [lng, lat] per platform
 *     convention.
 * ============================================================
 */

import { fetchJson } from '../lib/robustFetch';

export interface GeocodeResult {
  address: string;
  lat: number;
  lng: number;
  formattedAddress?: string;
  source: 'opencage' | 'nominatim';
  confidence?: number;
}

const OPENCAGE_API_KEY = import.meta.env.VITE_OPENCAGE_API_KEY;
let openCageFailedCount = 0;
const MAX_OPENCAGE_FAILURES = 3;

const isOpenCageKeyValid = () => {
  if (!OPENCAGE_API_KEY) return false;
  const k = OPENCAGE_API_KEY.trim().toLowerCase();
  return k.length > 10 && !k.includes('your_') && !k.includes('placeholder') && !k.includes('dummy');
};

const toProxiedUrl = (targetUrl: string) => {
  if (typeof window !== 'undefined') {
    const proxyUrl = new URL('/api/proxy', window.location.origin);
    proxyUrl.searchParams.set('url', targetUrl);
    return proxyUrl.toString();
  }
  return targetUrl;
};

/**
 * Geocode an address to coordinates using OpenCage (if key exists) or Nominatim fallback.
 */
export async function geocodeAddress(address: string): Promise<GeocodeResult[]> {
  if (!address || address.trim().length === 0) {
    return [];
  }

  // Use OpenCage if API key is provided and valid, and circuit-breaker is not triggered
  if (isOpenCageKeyValid() && openCageFailedCount < MAX_OPENCAGE_FAILURES) {
    try {
      const url = new URL('https://api.opencagedata.com/geocode/v1/json');
      url.searchParams.append('q', address);
      url.searchParams.append('key', OPENCAGE_API_KEY!);
      url.searchParams.append('limit', '5');
      url.searchParams.append('no_annotations', '1');

      const data = await fetchJson(toProxiedUrl(url.toString()));
      if (data && data.results) {
        openCageFailedCount = 0; // Reset failures on success
        return data.results.map((result: any) => ({
          address: address,
          lat: result.geometry.lat,
          lng: result.geometry.lng,
          formattedAddress: result.formatted,
          source: 'opencage',
          confidence: result.confidence
        }));
      } else {
        openCageFailedCount++;
      }
    } catch (e) {
      openCageFailedCount++;
      console.warn("OpenCage geocoding failed, falling back to Nominatim", e);
    }
  }

  // Fallback to Nominatim API (OpenStreetMap)
  try {
    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.append('q', address);
    url.searchParams.append('format', 'json');
    url.searchParams.append('limit', '5');

    const data = await fetchJson(toProxiedUrl(url.toString()), {
      headers: {
        // Nominatim requests require a User-Agent identifying the application
        'User-Agent': 'ReactGISApp/1.0'
      }
    });

    if (data && Array.isArray(data)) {
      return data.map((result: any) => ({
        address: address,
        lat: parseFloat(result.lat),
        lng: parseFloat(result.lon),
        formattedAddress: result.display_name,
        source: 'nominatim',
        confidence: result.importance ? result.importance * 10 : undefined // Normalized approx
      }));
    }
  } catch (e) {
    console.error("Nominatim geocoding failed", e);
  }

  return [];
}

/**
 * Reverse geocode coordinates to an address
 */
export async function reverseGeocode(lat: number, lng: number): Promise<GeocodeResult | null> {
  if (isOpenCageKeyValid() && openCageFailedCount < MAX_OPENCAGE_FAILURES) {
    try {
      const url = new URL('https://api.opencagedata.com/geocode/v1/json');
      url.searchParams.append('q', `${lat},${lng}`);
      url.searchParams.append('key', OPENCAGE_API_KEY!);
      url.searchParams.append('limit', '1');
      url.searchParams.append('no_annotations', '1');

      const data = await fetchJson(toProxiedUrl(url.toString()));
      if (data && data.results && data.results.length > 0) {
        openCageFailedCount = 0; // Reset failures on success
        const result = data.results[0];
        return {
          address: result.formatted,
          lat: result.geometry.lat,
          lng: result.geometry.lng,
          formattedAddress: result.formatted,
          source: 'opencage',
          confidence: result.confidence
        };
      } else {
        openCageFailedCount++;
      }
    } catch (e) {
      openCageFailedCount++;
      console.warn("OpenCage reverse geocoding failed, falling back to Nominatim", e);
    }
  }

  try {
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.append('lat', lat.toString());
    url.searchParams.append('lon', lng.toString());
    url.searchParams.append('format', 'json');

    const data = await fetchJson(toProxiedUrl(url.toString()), {
      headers: {
        'User-Agent': 'ReactGISApp/1.0'
      }
    });

    if (data && data.display_name) {
      return {
        address: data.display_name,
        lat: parseFloat(data.lat),
        lng: parseFloat(data.lon),
        formattedAddress: data.display_name,
        source: 'nominatim'
      };
    }
  } catch (e) {
    console.error("Nominatim reverse geocoding failed", e);
  }

  return null;
}
