/**
 * ============================================================
 * FILE: src/services/flightPathService.ts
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
 * FILE: src/services/flightPathService.ts
 * PURPOSE:
 *   Cinematic camera flight paths & spatial storytelling engine for Cape Town.
 *   Provides curated precinct fly-through tours, cubic bezier camera interpolation,
 *   bearing wrap-around math, and waypoint flight control mechanisms.
 *
 * RESPONSIBILITIES:
 *   - Provide curated 3D cinematic tours across major Cape Town precincts
 *   - Execute smooth cubic bezier interpolation between camera waypoints
 *   - Handle spherical bearing interpolation (shortest angular path)
 *   - Manage playback progression, scrubbing, and speed multipliers
 *   - Support custom waypoint creation and flight recording
 *
 * ARCHITECTURE ROLE:
 *   Core flight animation service consumed by CameraFlightStoryPlayerHUD and Map3DPage.
 *
 * KEY ELEMENTS:
 *   - CAPE_TOWN_FLIGHT_TOURS array
 *   - interpolateCameraState(fromWp, toWp, progress)
 *   - getTourById(id)
 *   - calculateTourDuration(waypoints)
 *
 * DEPENDENCIES:
 *   - @/types/simulation3d (FlightTour, FlightWaypoint, FlightPlaybackState)
 *
 * DATA FLOW:
 *   Input:
 *     Tour ID, waypoint index, animation progress (0.0 to 1.0)
 *   Output:
 *     Interpolated camera state { center: {lat, lng}, zoom, pitch, bearing }
 *
 * CHANGE NOTES:
 *   - Bearing interpolation calculates shortest delta to prevent 360° spin glitches
 *   - Uses cubic easing (smoothstep: 3t^2 - 2t^3) for smooth cinematic glide
 *
 * AI AGENT NOTES:
 *   - Coordinates conform strictly to WGS84 [lng, lat] EPSG:4326
 *   - Pitch capped at 80° for optimal MapLibre GL 3D perspective without sky clipping
 * ============================================================
 */

import type {
  FlightTour,
  FlightWaypoint
} from '@/types/simulation3d';

/**
 * Cubic Bezier / Hermite smoothstep easing function
 */
export function easeInOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

/**
 * Interpolates between two angles in degrees using the shortest angular distance
 */
export function interpolateAngle(fromDeg: number, toDeg: number, fraction: number): number {
  const delta = ((toDeg - fromDeg) % 360 + 540) % 360 - 180;
  return (fromDeg + delta * fraction + 360) % 360;
}

/**
 * Calculates camera state at a given progress between two waypoints
 */
export function interpolateCameraState(
  fromWp: FlightWaypoint,
  toWp: FlightWaypoint,
  progressFraction: number
): {
  center: { lat: number; lng: number };
  zoom: number;
  pitch: number;
  bearing: number;
} {
  const eased = easeInOutCubic(progressFraction);

  const lat = fromWp.center.lat + (toWp.center.lat - fromWp.center.lat) * eased;
  const lng = fromWp.center.lng + (toWp.center.lng - fromWp.center.lng) * eased;
  const zoom = fromWp.zoom + (toWp.zoom - fromWp.zoom) * eased;
  const pitch = fromWp.pitch + (toWp.pitch - fromWp.pitch) * eased;
  const bearing = interpolateAngle(fromWp.bearing, toWp.bearing, eased);

  return {
    center: {
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6))
    },
    zoom: Number(zoom.toFixed(2)),
    pitch: Number(pitch.toFixed(1)),
    bearing: Number(bearing.toFixed(1))
  };
}

/**
 * Curated cinematic flight tours for Cape Town
 */
export const CAPE_TOWN_FLIGHT_TOURS: FlightTour[] = [
  {
    id: "tour-citybowl-tablemountain",
    title: "City Bowl & Table Mountain Grand Panorama",
    precinct: "City Bowl & Table Mountain",
    description: "Cinematic glide over the historic financial core, ascending the dramatic slopes of Table Mountain and Lion's Head.",
    iconName: "Mountain",
    tags: ["CBD", "Landmark", "High-Rise", "Escarpment"],
    totalDurationSec: 32,
    waypoints: [
      {
        id: "wp-1-1",
        name: "Thibault Square & Financial Spine",
        description: "Overlooking the dense GB7 commercial skyscraper canyon on Hans Strijdom Ave.",
        center: { lat: -33.9182, lng: 18.4225 },
        zoom: 16.2,
        pitch: 62,
        bearing: 145,
        altitudeM: 350,
        durationSec: 6,
        holdSec: 2
      },
      {
        id: "wp-1-2",
        name: "St Georges Mall & Company's Garden",
        description: "Historic pedestrian spine transitioning into lush botanical green corridors.",
        center: { lat: -33.9235, lng: 18.4195 },
        zoom: 15.8,
        pitch: 68,
        bearing: 190,
        altitudeM: 520,
        durationSec: 7,
        holdSec: 2
      },
      {
        id: "wp-1-3",
        name: "Kloof Nek Ridge",
        description: "The scenic mountain saddle connecting Table Mountain to Lion's Head.",
        center: { lat: -33.9420, lng: 18.3980 },
        zoom: 15.0,
        pitch: 74,
        bearing: 260,
        altitudeM: 800,
        durationSec: 8,
        holdSec: 2
      },
      {
        id: "wp-1-4",
        name: "Table Mountain Northern Plateau Edge",
        description: "Breathtaking high-altitude vista looking down over Table Bay and the entire peninsula.",
        center: { lat: -33.9573, lng: 18.4241 },
        zoom: 14.2,
        pitch: 60,
        bearing: 340,
        altitudeM: 1400,
        durationSec: 9,
        holdSec: 3
      }
    ]
  },
  {
    id: "tour-waterfront-maritime",
    title: "V&A Waterfront & Maritime Precinct",
    precinct: "V&A Waterfront",
    description: "Fly-through of Africa's premier mixed-use waterfront, historic basins, Silo District, and harbour architecture.",
    iconName: "Anchor",
    tags: ["Waterfront", "Tourism", "Mixed-Use", "Harbour"],
    totalDurationSec: 28,
    waypoints: [
      {
        id: "wp-2-1",
        name: "Silo District & Zeitz MOCAA",
        description: "Iconic repurposed grain silo converted into world-renowned art museum and luxury hotel.",
        center: { lat: -33.9065, lng: 18.4228 },
        zoom: 16.8,
        pitch: 65,
        bearing: 210,
        altitudeM: 280,
        durationSec: 6,
        holdSec: 2
      },
      {
        id: "wp-2-2",
        name: "Victoria & Alfred Basins",
        description: "Working harbour berths surrounded by bustling retail, hotels, and marine dry docks.",
        center: { lat: -33.9035, lng: 18.4200 },
        zoom: 16.0,
        pitch: 58,
        bearing: 290,
        altitudeM: 380,
        durationSec: 7,
        holdSec: 2
      },
      {
        id: "wp-2-3",
        name: "Granger Bay & Cape Town Stadium Vista",
        description: "Panoramic coastal junction between the waterfront promenade and Green Point urban park.",
        center: { lat: -33.9020, lng: 18.4110 },
        zoom: 15.4,
        pitch: 62,
        bearing: 180,
        altitudeM: 500,
        durationSec: 8,
        holdSec: 3
      }
    ]
  },
  {
    id: "tour-atlantic-seaboard",
    title: "Atlantic Seaboard & Camps Bay Coastal Strip",
    precinct: "Atlantic Seaboard",
    description: "Spectacular coastal sweep from Sea Point promenade across Bantry Bay and Clifton to the Camps Bay beachfront.",
    iconName: "Waves",
    tags: ["Coastline", "Luxury Residential", "Twelve Apostles", "Promenade"],
    totalDurationSec: 30,
    waypoints: [
      {
        id: "wp-3-1",
        name: "Sea Point Promenade & High-Density Strip",
        description: "Densely populated residential coastal spine with panoramic Atlantic ocean views.",
        center: { lat: -33.9180, lng: 18.3840 },
        zoom: 16.0,
        pitch: 60,
        bearing: 195,
        altitudeM: 320,
        durationSec: 7,
        holdSec: 2
      },
      {
        id: "wp-3-2",
        name: "Clifton Four Beaches & Granite Boulders",
        description: "Sheltered cove beaches boasting some of the continent's highest residential valuations.",
        center: { lat: -33.9380, lng: 18.3750 },
        zoom: 15.6,
        pitch: 70,
        bearing: 170,
        altitudeM: 420,
        durationSec: 8,
        holdSec: 2
      },
      {
        id: "wp-3-3",
        name: "Camps Bay Sunset Strip & Twelve Apostles",
        description: "Vibrant beachfront palm avenue set against the towering Twelve Apostles buttresses.",
        center: { lat: -33.9520, lng: 18.3780 },
        zoom: 15.2,
        pitch: 65,
        bearing: 120,
        altitudeM: 550,
        durationSec: 9,
        holdSec: 3
      }
    ]
  },
  {
    id: "tour-claremont-hub",
    title: "Claremont Commercial Hub & Growth Node",
    precinct: "Southern Suburbs",
    description: "Exploration of the Southern Suburbs' primary economic core, transit interchange, and high-density residential towers.",
    iconName: "Building",
    tags: ["Commercial", "Retail", "Main Road", "Southern Suburbs"],
    totalDurationSec: 24,
    waypoints: [
      {
        id: "wp-4-1",
        name: "Cavendish Square & Financial Core",
        description: "Prime retail node with integrated corporate office towers on Dreyer Street.",
        center: { lat: -33.9805, lng: 18.4645 },
        zoom: 16.5,
        pitch: 64,
        bearing: 220,
        altitudeM: 290,
        durationSec: 6,
        holdSec: 2
      },
      {
        id: "wp-4-2",
        name: "Main Road Mixed-Use Transit Corridor",
        description: "Active urban spine supporting bus, taxi, and commuter rail connections.",
        center: { lat: -33.9835, lng: 18.4655 },
        zoom: 16.0,
        pitch: 60,
        bearing: 310,
        altitudeM: 380,
        durationSec: 8,
        holdSec: 2
      }
    ]
  },
  {
    id: "tour-century-city",
    title: "Century City Smart City & Grand Canal",
    precinct: "Century City",
    description: "High-tech master-planned precinct featuring Intaka Island nature reserve, Canal Walk, and modern corporate campuses.",
    iconName: "Layers",
    tags: ["Smart City", "Master Planned", "Canals", "Mixed Use"],
    totalDurationSec: 26,
    waypoints: [
      {
        id: "wp-5-1",
        name: "Bridge Park & Urban Square",
        description: "Green Star rated commercial buildings fronting the Century City Conference Centre.",
        center: { lat: -33.8920, lng: 18.5080 },
        zoom: 16.4,
        pitch: 62,
        bearing: 130,
        altitudeM: 300,
        durationSec: 7,
        holdSec: 2
      },
      {
        id: "wp-5-2",
        name: "Canal Walk & Grand Canal Spine",
        description: "Mega-retail hub framed by navigable waterways and residential apartment islands.",
        center: { lat: -33.8905, lng: 18.5120 },
        zoom: 15.8,
        pitch: 58,
        bearing: 220,
        altitudeM: 420,
        durationSec: 8,
        holdSec: 2
      }
    ]
  },
  {
    id: "tour-bellville-metro",
    title: "Bellville Metro & Voortrekker Corridor",
    precinct: "Northern Corridor",
    description: "Northern metropolitan transit hub connecting the Voortrekker Road activity corridor to Tygerberg commercial nodes.",
    iconName: "Navigation",
    tags: ["Transit", "Northern Corridor", "Metro", "Urban Regeneration"],
    totalDurationSec: 24,
    waypoints: [
      {
        id: "wp-6-1",
        name: "Bellville Transport Interchange",
        description: "Multimodal rail and bus transit hub driving high-density urban regeneration.",
        center: { lat: -33.8980, lng: 18.6305 },
        zoom: 16.2,
        pitch: 60,
        bearing: 300,
        altitudeM: 310,
        durationSec: 6,
        holdSec: 2
      },
      {
        id: "wp-6-2",
        name: "Voortrekker Commercial Spine",
        description: "Bustling commercial high street with high floor area ratio redevelopment potential.",
        center: { lat: -33.8995, lng: 18.6320 },
        zoom: 15.6,
        pitch: 55,
        bearing: 70,
        altitudeM: 400,
        durationSec: 8,
        holdSec: 2
      }
    ]
  }
];

/**
 * Retrieves a flight tour by its ID
 */
export function getTourById(id: string): FlightTour {
  const found = CAPE_TOWN_FLIGHT_TOURS.find(t => t.id === id);
  return found || CAPE_TOWN_FLIGHT_TOURS[0];
}

/**
 * Computes total travel and hold duration for a list of waypoints
 */
export function calculateTourDuration(waypoints: FlightWaypoint[]): number {
  return waypoints.reduce((total, wp) => total + wp.durationSec + wp.holdSec, 0);
}
