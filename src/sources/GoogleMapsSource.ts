import { MapSourceContract } from '../contracts/MapSourceContract';

export const GoogleMapsPlatformSource: MapSourceContract = {
  id: 'google-maps-platform',
  label: 'Google Maps Platform',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: null,
  mapLibreLayers: [],
  
  license: 'Commercial',
  attribution: 'Google',
  coverage: 'Global',
  
  isRenderable: true,
  isQueryable: true,
  
  userMessages: []
};

export const GoogleTrafficSource: MapSourceContract = {
  id: 'google-traffic',
  label: 'Google Maps Live Traffic',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: {
    type: 'raster',
    tiles: [
      'https://mt0.google.com/vt?lyrs=traffic&x={x}&y={y}&z={z}',
      'https://mt1.google.com/vt?lyrs=traffic&x={x}&y={y}&z={z}',
      'https://mt2.google.com/vt?lyrs=traffic&x={x}&y={y}&z={z}',
      'https://mt3.google.com/vt?lyrs=traffic&x={x}&y={y}&z={z}'
    ],
    tileSize: 256,
    attribution: '© Google Traffic'
  },
  mapLibreLayers: [
    {
      id: 'google-traffic-layer',
      type: 'raster',
      source: 'google-traffic',
      paint: {
        'raster-opacity': 0.85
      }
    }
  ],
  
  license: 'Commercial',
  attribution: '© Google Traffic',
  coverage: 'Global / City of Cape Town',
  
  isRenderable: true,
  isQueryable: false,
  
  userMessages: []
};

