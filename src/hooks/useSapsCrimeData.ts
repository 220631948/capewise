import { useState, useEffect } from 'react';
import { SpatialComputationService } from '@/services/SpatialComputationService';

// Mock raw incidents stream (some with null island)
const mockIncidents = {
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { type: 'burglary' }, geometry: { type: 'Point', coordinates: [18.4200, -33.9250] } },
    { type: 'Feature', properties: { type: 'burglary' }, geometry: { type: 'Point', coordinates: [18.4210, -33.9240] } },
    { type: 'Feature', properties: { type: 'contact' }, geometry: { type: 'Point', coordinates: [0, 0] } }, // NULL ISLAND
    { type: 'Feature', properties: { type: 'theft' }, geometry: { type: 'Point', coordinates: [18.4650, -33.9800] } },
    { type: 'Feature', properties: { type: 'burglary' }, geometry: { type: 'Point', coordinates: [18.4600, -33.9600] } },
    // More scattered points...
    ...Array.from({length: 120}).map(() => ({
      type: 'Feature',
      properties: { type: ['burglary', 'contact', 'theft'][Math.floor(Math.random() * 3)] },
      geometry: { type: 'Point', coordinates: [18.4200 + (Math.random() - 0.5) * 0.1, -33.9250 + (Math.random() - 0.5) * 0.1] }
    }))
  ]
};

// Mock Precinct Polygons
const mockPrecincts = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Cape Town Central SAPS' },
      geometry: { type: 'Polygon', coordinates: [[[18.40, -33.90], [18.44, -33.90], [18.44, -33.94], [18.40, -33.94], [18.40, -33.90]]] }
    },
    {
      type: 'Feature',
      properties: { name: 'Claremont SAPS' },
      geometry: { type: 'Polygon', coordinates: [[[18.45, -33.96], [18.48, -33.96], [18.48, -34.00], [18.45, -34.00], [18.45, -33.96]]] }
    }
  ]
};

export function useSapsCrimeData(category: 'burglary' | 'contact' | 'theft') {
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    // Filter incidents by category first
    const filteredIncidents = {
      ...mockIncidents,
      features: mockIncidents.features.filter(f => f.properties.type === category)
    };
    
    // Process using the spatial join
    const processed = SpatialComputationService.processSapsCrimeData(filteredIncidents, mockPrecincts);
    setData(processed);
  }, [category]);

  return data;
}
