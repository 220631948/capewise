/**
 * ============================================================
 * FILE: src/hooks/useSapsCrimeData.ts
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

import { useState, useEffect } from 'react';
import { SpatialComputationService } from '@/services/SpatialComputationService';

// Mock raw incidents stream (some with null island)
const mockIncidents = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { type: 'burglary' },
      geometry: { type: 'Point', coordinates: [18.42, -33.925] },
    },
    {
      type: 'Feature',
      properties: { type: 'burglary' },
      geometry: { type: 'Point', coordinates: [18.421, -33.924] },
    },
    {
      type: 'Feature',
      properties: { type: 'contact' },
      geometry: { type: 'Point', coordinates: [0, 0] },
    }, // NULL ISLAND
    {
      type: 'Feature',
      properties: { type: 'theft' },
      geometry: { type: 'Point', coordinates: [18.465, -33.98] },
    },
    {
      type: 'Feature',
      properties: { type: 'burglary' },
      geometry: { type: 'Point', coordinates: [18.46, -33.96] },
    },
    // More scattered points...
    ...Array.from({ length: 120 }).map(() => ({
      type: 'Feature',
      properties: { type: ['burglary', 'contact', 'theft'][Math.floor(Math.random() * 3)] },
      geometry: {
        type: 'Point',
        coordinates: [18.42 + (Math.random() - 0.5) * 0.1, -33.925 + (Math.random() - 0.5) * 0.1],
      },
    })),
  ],
};

// Mock Precinct Polygons
const mockPrecincts = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Cape Town Central SAPS' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4, -33.9],
            [18.44, -33.9],
            [18.44, -33.94],
            [18.4, -33.94],
            [18.4, -33.9],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { name: 'Claremont SAPS' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.45, -33.96],
            [18.48, -33.96],
            [18.48, -34.0],
            [18.45, -34.0],
            [18.45, -33.96],
          ],
        ],
      },
    },
  ],
};

export function useSapsCrimeData(category: 'burglary' | 'contact' | 'theft') {
  const [data, setData] = useState<any>(null);

  useEffect(() => {
    // Filter incidents by category first
    const filteredIncidents = {
      ...mockIncidents,
      features: mockIncidents.features.filter((f) => f.properties.type === category),
    };

    // Process using the spatial join
    const processed = SpatialComputationService.processSapsCrimeData(
      filteredIncidents,
      mockPrecincts
    );
    setData(processed);
  }, [category]);

  return data;
}
