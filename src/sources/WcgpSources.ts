import { MapSourceContract } from '../contracts/MapSourceContract';

export const WcgpCadastreSource: MapSourceContract = {
  id: 'wcgp-cadastre-vector',
  label: 'Western Cape Cadastre',
  category: 'cadastre',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: {
    type: 'vector',
    tiles: [
      'https://maptiles.westerncape.gov.za/services/Cadastre/MapServer/tile/{z}/{y}/{x}.pbf'
    ],
    minzoom: 12,
    maxzoom: 20
  },
  
  mapLibreLayers: [
    {
      id: 'wcgp-cadastre-fill',
      type: 'fill',
      source: 'wcgp-cadastre-vector',
      'source-layer': 'Western Cape Cadastre',
      paint: {
        'fill-color': 'rgba(255, 255, 255, 0)',
        'fill-outline-color': 'rgba(100, 116, 139, 0.4)'
      }
    },
    {
      id: 'wcgp-cadastre-line',
      type: 'line',
      source: 'wcgp-cadastre-vector',
      'source-layer': 'Western Cape Cadastre',
      paint: {
        'line-color': '#f43f5e', // rose-500 for a visible outline
        'line-width': 2
      }
    }
  ],
  
  license: 'Western Cape Open Data License',
  attribution: 'Western Cape Department of Agriculture',
  coverage: 'Western Cape Province',
  
  isRenderable: true,
  isQueryable: true,
  
  userMessages: [
    {
      type: 'info',
      text: 'Province-wide cadastral boundaries.'
    }
  ]
};

export const WcgpZoningSource: MapSourceContract = {
  id: 'wcgp-zoning-raster',
  label: 'Western Cape Zoning (Raster)',
  category: 'zoning',
  status: 'live',
  health: 'healthy',
  
  mapLibreSource: {
    type: 'raster',
    tiles: [
      'https://gis.westerncape.gov.za/server/rest/services/DEADP/WC_Provincial_Spatial_Development_Frameworks/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&layers=show:0&size=256,256&format=png32&transparent=true&f=image'
    ],
    tileSize: 256
  },
  
  mapLibreLayers: [
    {
      id: 'wcgp-zoning-raster-layer',
      type: 'raster',
      source: 'wcgp-zoning-raster',
      paint: {
        'raster-opacity': 0.6
      }
    }
  ],
  
  license: 'Western Cape Open Data License',
  attribution: 'Western Cape Department of Environmental Affairs and Development Planning',
  coverage: 'Western Cape Province',
  
  isRenderable: true,
  isQueryable: true,
  
  userMessages: [
    {
      type: 'info',
      text: 'Province-wide zoning information.'
    }
  ]
};



export const WcgpAdminBoundariesSource: MapSourceContract = {
  id: 'wcgp-admin-boundaries',
  label: 'Western Cape Administrative Boundaries',
  category: 'open-contextual',
  status: 'live',
  health: 'healthy',
  mapLibreSource: {
    type: 'raster',
    tiles: [
      'https://gis.westerncape.gov.za/server/rest/services/SpatialDataWarehouse/AfriGIS_MainAdminBoundaries/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&layers=show:0&size=256,256&format=png32&transparent=true&f=image'
    ],
    tileSize: 256,
    attribution: 'Western Cape Government'
  },
  mapLibreLayers: [
    {
      id: 'wcgp-admin-boundaries-raster',
      type: 'raster',
      source: 'wcgp-admin-boundaries',
      layout: {
        visibility: 'visible'
      },
      paint: {
        'raster-opacity': 1.0
      }
    }
  ],
  license: 'Western Cape Open Data License',
  attribution: 'Western Cape Government',
  coverage: 'Western Cape Province',
  isRenderable: true,
  isQueryable: false,
  userMessages: []
};


