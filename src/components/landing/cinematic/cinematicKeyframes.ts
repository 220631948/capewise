/**
 * ============================================================
 * FILE: src/components/landing/cinematic/cinematicKeyframes.ts
 * PURPOSE:
 *   Authoritative camera poses, layer activation triggers, and
 *   normalized timeline coordinates for the CapeWise Cinematic
 *   Geospatial Landing Page Transformation.
 *
 * KEY SCENES:
 *   - 0.00: Act I Discovery (Table Bay Macro, 30,000m orbit)
 *   - 0.18: Act II Mountain Descent (Table Mountain ridge approach)
 *   - 0.38: Act II Fabric & Massing (3D terrain mesh + building extrusions)
 *   - 0.58: Act III Planning Intelligence (Statutory zoning + corridors)
 *   - 0.72: Act IV Sandbox In-Situ (Erf 1029 Gardens, 500m geodesic buffer)
 *   - 0.85: Act V Commercial Settle (Macro Peninsula twilight resting orbit)
 *   - 1.00: Act VI Final Climax (Conversion command horizon)
 *
 * INVARIANTS:
 *   - EPSG:4326 [longitude, latitude] coordinates only
 *   - Pitch clamped to <= 60 degrees (MapLibre hardware limit)
 *   - Monotonically increasing progress values
 * ============================================================
 */

import type { CinematicKeyframe } from './cinematicTypes';

export const CINEMATIC_KEYFRAMES: readonly CinematicKeyframe[] = [
  {
    progress: 0.0,
    actId: 'act-1-macro',
    label: 'Table Bay Macro Orbit',
    camera: {
      lng: 18.4241,
      lat: -33.82,
      zoom: 10.0,
      pitch: 60,
      bearing: -18,
      exaggeration: 1.25,
    },
    layers: {
      terrain: true,
      buildings: false,
      parcels: false,
      flows: true,
      corridors: false,
      analysis: false,
    },
  },
  {
    progress: 0.18,
    actId: 'act-1-macro',
    label: 'Peninsula Approach',
    camera: {
      lng: 18.41,
      lat: -33.91,
      zoom: 11.8,
      pitch: 58,
      bearing: -10,
      exaggeration: 1.25,
    },
    layers: {
      terrain: true,
      buildings: true,
      parcels: false,
      flows: true,
      corridors: false,
      analysis: false,
    },
  },
  {
    progress: 0.38,
    actId: 'act-2-terrain',
    label: 'Table Mountain 3D Terrain & Massing',
    camera: {
      lng: 18.415,
      lat: -33.93,
      zoom: 13.5,
      pitch: 60,
      bearing: 22,
      exaggeration: 1.25,
    },
    layers: {
      terrain: true,
      buildings: true,
      parcels: true,
      flows: false,
      corridors: true,
      analysis: false,
    },
  },
  {
    progress: 0.58,
    actId: 'act-3-intelligence',
    label: 'Bylaw Zoning & Infrastructure Corridors',
    camera: {
      lng: 18.426,
      lat: -33.923,
      zoom: 14.8,
      pitch: 54,
      bearing: -15,
      exaggeration: 1.1,
    },
    layers: {
      terrain: true,
      buildings: true,
      parcels: true,
      flows: false,
      corridors: true,
      analysis: true,
    },
  },
  {
    progress: 0.72,
    actId: 'act-4-sandbox',
    label: 'Erf 1029 Gardens Geodesic Due Diligence',
    camera: {
      lng: 18.415,
      lat: -33.931,
      zoom: 16.2,
      pitch: 48,
      bearing: 0,
      exaggeration: 1.0,
    },
    layers: {
      terrain: true,
      buildings: true,
      parcels: true,
      flows: true,
      corridors: false,
      analysis: true,
    },
  },
  {
    progress: 0.85,
    actId: 'act-5-commercial',
    label: 'Peninsula Twilight Resting Orbit',
    camera: {
      lng: 18.4241,
      lat: -33.96,
      zoom: 11.0,
      pitch: 35,
      bearing: -5,
      exaggeration: 1.2,
    },
    layers: {
      terrain: true,
      buildings: false,
      parcels: false,
      flows: false,
      corridors: false,
      analysis: false,
    },
  },
  {
    progress: 1.0,
    actId: 'act-6-conversion',
    label: 'Final Command Horizon',
    camera: {
      lng: 18.4241,
      lat: -33.96,
      zoom: 10.8,
      pitch: 35,
      bearing: -5,
      exaggeration: 1.2,
    },
    layers: {
      terrain: true,
      buildings: false,
      parcels: false,
      flows: true,
      corridors: false,
      analysis: false,
    },
  },
];
