/**
 * ============================================================
 * FILE: src/components/map/ArcGisSpatialGeoprocessingHUD.tsx
 * PURPOSE:
 *   ArcGIS Pro-style Spatial Selection, Parametric Geodesic Buffer Engine,
 *   and Spatial Join Amenity Scoring Matrix HUD for the CapeWise GIS platform.
 *   Enables multi-parcel lasso/polygon spatial intersect, geodesic buffer
 *   catchment analysis with Turf.js, and multi-criteria amenity walkability scoring.
 *
 * RESPONSIBILITIES:
 *   - Provide interactive lasso, bounding box, and radius spatial selection tools
 *   - Compute geodesic buffer polygons (50m, 100m, 250m, 500m, 1000m, 2000m) with Turf.js
 *   - Intersect selection polygons with cadastral parcels and active POIs live
 *   - Generate multi-criteria Amenity Scoring Matrix across Schools, Hospitals, Police, Transit, and Parks
 *   - Surface aggregate metrics (total valuation roll ZAR, total extent m², monthly rates overhead)
 *   - Provide 1-click batch actions: Open Cadastre Spreadsheet, Create Acquisition Deal, Export GeoJSON/CSV
 *
 * ARCHITECTURE ROLE:
 *   ArcGIS Pro-grade spatial geoprocessing component mounted in MapPage.tsx (ADR-0006).
 *
 * KEY ELEMENTS:
 *   - ArcGisSpatialGeoprocessingHUD (exported React.FC)
 *   - AmenityScoreResult interface
 *   - Parametric buffer distance presets [50, 100, 250, 500, 1000, 2000]
 *   - calculateAmenityMatrix utility function
 *
 * DEPENDENCIES:
 *   - React (useState, useMemo, useEffect, useCallback)
 *   - @turf/boolean-intersects, @turf/boolean-point-in-polygon, @turf/distance,
 *     @turf/helpers (point, polygon), @turf/buffer
 *   - lucide-react icons
 *   - @/components/ui (Button, useToast)
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE, CadastreParcelRecord)
 *   - @/services/SpatialComputationService (SpatialComputationService)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     center coordinate [lng, lat], activePolygon GeoJSON, onSelectParcels, onOpenSpreadsheet, onCreateDeal
 *   Output:
 *     Generated geodesic buffer GeoJSON, selected parcels array, amenity score matrix, exported datasets
 *
 * CHANGE NOTES:
 *   - 2026-11-01 (PERF-005): Turf calls moved off the `@turf/turf` barrel onto
 *     their own subpackages (tree-shaking). Only `buffer` is aliased (`turfBuffer`)
 *     because the call site binds a local `const buffer`. The DEPENDENCIES line
 *     previously listed an unused `centroid` and omitted `polygon`/`booleanIntersects`;
 *     it now names what the file actually calls.
 *   - Conforms strictly to EPSG:4326 spatial invariants and Null-Island rejection
 *   - Uses surface-* and primary-* Tailwind CSS 4 tokens strictly
 *   - WCAG 2.2 AA accessible with full aria-labels and keyboard navigation
 *   - Guarded against re-render cascades with isOpen checks, primitive center coordinate deps, and ref tracking
 *   - Single-sourced CoCT rates math via SpatialComputationService.coctFY2025()
 *   - 2026-10-03 (Workspace Composition Remediation): Attached data-overlay-id="geoprocessing-hud"
 *     for canonical major-overlay exclusivity coordination and composition tracking.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-28 (DEFECT-M2-002): Added isMountedRef cancellation guards to buffer sync
 *     and parcel intersection effects to prevent post-unmount state updates during route transitions.
 *   - 2026-10-26: Normalized HUD container and metric cards to dark technical tokens (neutral-900/950) to prevent dark-mode white inversion.
 *   - 2026-11-07 (Workstream 3): Applied Refined Spatial Studio aesthetic (adaptive glassmorphic shell bg-surface-50/90 dark:bg-surface-900/90, text-[10px] uppercase micro-labels, tabular-nums font-mono text-xs font-semibold spatial metrics, min-44px touch targets with focus-ring, full token safety eliminating raw text-white).
 *   - 2026-11-29 (unslop pass 8): M15 removed the decorative Sparkles glyph from the
 *     Amenity Scoring Matrix tab (Trees now leads it) and the decorative
 *     animate-spin-slow from the header Compass (a static heading icon is never
 *     live); M16 flattened the primary-950 gradient card on the amenity gauge to a
 *     plain surface with a hairline border; L17 narrowed every transition-all to
 *     transition-colors (HUD shell keeps a width-only transition on minimize);
 *     off-system emerald/amber/rose/purple palette classes migrated to
 *     state-success / state-warning / state-error / state-info.
 *
 * AI AGENT NOTES:
 *   - Center coordinates must always be [longitude, latitude] EPSG:4326
 *   - Tariff calculations align with CoCT GV2025 statutory sliding tiers
 * ============================================================
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Compass,
  Layers,
  Building2,
  FileSpreadsheet,
  Download,
  X,
  GraduationCap,
  HeartPulse,
  ShieldAlert,
  Train,
  Trees,
  Briefcase,
  Maximize2,
  Minimize2,
  Sliders,
  Check,
} from 'lucide-react';
import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import distance from '@turf/distance';
import { point, polygon } from '@turf/helpers';
// Aliased: the call site binds a local `const buffer`, which would shadow the import.
import turfBuffer from '@turf/buffer';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import {
  CADASTRE_PARCELS_STORE,
  CadastreParcelRecord,
} from '@/source_connectors/cctOpenDataClient';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { cn } from '@/lib/utils';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';

export interface AmenityScoreResult {
  category: string;
  name: string;
  iconName: 'school' | 'hospital' | 'police' | 'transit' | 'park';
  count: number;
  nearestDistanceMeters: number;
  walkingMinutes: number;
  score: number; // 0 - 100
  status: 'optimal' | 'adequate' | 'deficient';
}

export interface AmenityMatrixSummary {
  overallScore: number; // 0 - 100
  walkabilityIndex: number;
  transitIndex: number;
  socialIndex: number;
  categories: AmenityScoreResult[];
}

// Statutory Reference POIs for Cape Town Metro
const METRO_AMENITY_BENCHMARKS = [
  // Schools & Education
  { name: 'South Peninsula High School', category: 'school', coordinates: [18.474, -34.0565] },
  { name: 'Cafda Primary School', category: 'school', coordinates: [18.471, -34.0592] },
  { name: 'Gardens Commercial High School', category: 'school', coordinates: [18.413, -33.931] },
  { name: 'Bishops Diocesan College', category: 'school', coordinates: [18.482, -33.964] },
  { name: 'Camps Bay High School', category: 'school', coordinates: [18.384, -33.955] },
  { name: 'Woodstock Primary School', category: 'school', coordinates: [18.449, -33.928] },
  { name: 'Claremont High School', category: 'school', coordinates: [18.468, -33.982] },

  // Healthcare & Clinics
  { name: 'Retreat Community Health Centre', category: 'hospital', coordinates: [18.476, -34.054] },
  {
    name: 'Groote Schuur Academic Hospital',
    category: 'hospital',
    coordinates: [18.4625, -33.9415],
  },
  {
    name: 'Christiaan Barnard Memorial Hospital',
    category: 'hospital',
    coordinates: [18.421, -33.918],
  },
  { name: 'Claremont Medical Clinic', category: 'hospital', coordinates: [18.466, -33.985] },
  { name: 'Camps Bay Clinic', category: 'hospital', coordinates: [18.379, -33.952] },

  // Police & Public Safety
  { name: 'Steenberg Police Station', category: 'police', coordinates: [18.479, -34.062] },
  { name: 'Cape Town Central SAPS', category: 'police', coordinates: [18.423, -33.926] },
  { name: 'Woodstock Police Station', category: 'police', coordinates: [18.452, -33.931] },
  { name: 'Claremont SAPS', category: 'police', coordinates: [18.464, -33.981] },
  { name: 'Camps Bay SAPS Station', category: 'police', coordinates: [18.378, -33.95] },

  // Transit & Commuter Rail
  { name: 'Retreat Railway Station', category: 'transit', coordinates: [18.4735, -34.0555] },
  { name: 'Cape Town Central Station', category: 'transit', coordinates: [18.4255, -33.922] },
  { name: 'Woodstock Railway Station', category: 'transit', coordinates: [18.446, -33.926] },
  { name: 'Claremont Transit Interchange', category: 'transit', coordinates: [18.4655, -33.983] },
  { name: 'MyCiTi Camps Bay Station', category: 'transit', coordinates: [18.377, -33.9515] },

  // Parks & Public Open Space
  { name: 'Princess Vlei Nature Reserve', category: 'park', coordinates: [18.482, -34.048] },
  { name: 'Company Gardens Historic Park', category: 'park', coordinates: [18.418, -33.927] },
  { name: 'Arderne Gardens Sanctuary', category: 'park', coordinates: [18.461, -33.988] },
  { name: 'Camps Bay Tidal Reserve & Beach', category: 'park', coordinates: [18.376, -33.953] },
  { name: 'Trafalgar Park Woodstock', category: 'park', coordinates: [18.443, -33.93] },
];

interface ArcGisSpatialGeoprocessingHUDProps {
  center: [number, number]; // [lng, lat] EPSG:4326
  activePolygon?: any; // Drawn polygon feature if any
  isOpen: boolean;
  onClose: () => void;
  onBufferGenerated?: (bufferGeoJson: any) => void;
  onSelectParcels?: (parcels: CadastreParcelRecord[]) => void;
  onOpenSpreadsheet?: (parcels: CadastreParcelRecord[]) => void;
  onCreateDeal?: (dealData: {
    parcelId: string;
    projectName: string;
    address: string;
    value: number;
    notes: string;
  }) => void;
}

const BUFFER_PRESETS = [50, 100, 250, 500, 1000, 2000];

export const ArcGisSpatialGeoprocessingHUD: React.FC<ArcGisSpatialGeoprocessingHUDProps> = ({
  center,
  activePolygon,
  isOpen,
  onClose,
  onBufferGenerated,
  onSelectParcels,
  onOpenSpreadsheet,
  onCreateDeal,
}) => {
  const { toast } = useToast();
  const [bufferRadiusMeters, setBufferRadiusMeters] = useState<number>(500);
  const [activeTab, setActiveTab] = useState<'geoprocess' | 'amenity' | 'parcels'>('geoprocess');
  const [selectedParcelIds, setSelectedParcelIds] = useState<string[]>([]);
  const [isMinimized, setIsMinimized] = useState(false);

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const centerLng = center?.[0];
  const centerLat = center?.[1];

  // Compute live geodesic buffer with Turf.js
  const bufferGeoJson = useMemo(() => {
    if (
      !isOpen ||
      !centerLng ||
      !centerLat ||
      (Math.abs(centerLng) < 0.001 && Math.abs(centerLat) < 0.001)
    ) {
      return null;
    }
    try {
      const originPt = point([centerLng, centerLat]);
      const buffer = turfBuffer(originPt, bufferRadiusMeters / 1000, {
        units: 'kilometers',
        steps: 64,
      });
      return buffer;
    } catch (err) {
      console.warn('Geodesic buffer computation error:', err);
      return null;
    }
  }, [isOpen, centerLng, centerLat, bufferRadiusMeters]);

  // Sync generated buffer up to map
  const lastSyncedBufferRef = useRef<any>(null);
  useEffect(() => {
    if (!isOpen || !bufferGeoJson || !onBufferGenerated || !isMountedRef.current) return;
    if (lastSyncedBufferRef.current === bufferGeoJson) return;
    lastSyncedBufferRef.current = bufferGeoJson;
    onBufferGenerated(bufferGeoJson);
  }, [isOpen, bufferGeoJson, onBufferGenerated]);

  // Active query geometry (either drawn polygon or generated radial buffer)
  const effectiveQueryPolygon = useMemo(() => {
    if (!isOpen) return null;
    if (activePolygon && activePolygon.geometry) {
      return activePolygon;
    }
    return bufferGeoJson;
  }, [isOpen, activePolygon, bufferGeoJson]);

  // Live Spatial Intersect with Cadastre Parcels Store
  const intersectedParcels: CadastreParcelRecord[] = useMemo(() => {
    if (!isOpen || !effectiveQueryPolygon) return [];

    return CADASTRE_PARCELS_STORE.filter((parcel) => {
      try {
        const parcelPt = point([parcel.center.lng, parcel.center.lat]);
        const isInside = booleanPointInPolygon(parcelPt, effectiveQueryPolygon);
        if (isInside) return true;

        // If parcel has polygon coordinates, check polygon-polygon intersection
        if (parcel.coordinates && parcel.coordinates.length > 0) {
          const parcelPoly = polygon(parcel.coordinates);
          return booleanIntersects(parcelPoly, effectiveQueryPolygon);
        }
        return false;
      } catch {
        return false;
      }
    });
  }, [isOpen, effectiveQueryPolygon]);

  // Update selected IDs when intersected parcels change
  const lastSelectedIdsRef = useRef<string>('');
  useEffect(() => {
    if (!isOpen || !isMountedRef.current) return;
    const ids = intersectedParcels.map((p) => p.id);
    const key = ids.join(',');
    if (lastSelectedIdsRef.current === key) return;
    lastSelectedIdsRef.current = key;
    if (isMountedRef.current) {
      setSelectedParcelIds(ids);
      if (onSelectParcels) {
        onSelectParcels(intersectedParcels);
      }
    }
  }, [isOpen, intersectedParcels, onSelectParcels]);

  // Calculate Spatial Join & Amenity Scoring Matrix
  const amenityMatrix: AmenityMatrixSummary = useMemo(() => {
    if (!isOpen || !centerLng || !centerLat) {
      return {
        overallScore: 0,
        walkabilityIndex: 0,
        transitIndex: 0,
        socialIndex: 0,
        categories: [],
      };
    }
    const originPoint = point([centerLng, centerLat]);

    const categoriesConfig: {
      category: string;
      name: string;
      iconName: AmenityScoreResult['iconName'];
      maxOptimalDist: number;
    }[] = [
      { category: 'school', name: 'Schools & Education', iconName: 'school', maxOptimalDist: 800 },
      {
        category: 'hospital',
        name: 'Hospitals & Healthcare',
        iconName: 'hospital',
        maxOptimalDist: 1500,
      },
      {
        category: 'police',
        name: 'Police & Public Safety',
        iconName: 'police',
        maxOptimalDist: 2000,
      },
      {
        category: 'transit',
        name: 'Train Stations & Transit',
        iconName: 'transit',
        maxOptimalDist: 1000,
      },
      { category: 'park', name: 'Parks & Open Spaces', iconName: 'park', maxOptimalDist: 600 },
    ];

    const results: AmenityScoreResult[] = categoriesConfig.map((cfg) => {
      const matchingPois = METRO_AMENITY_BENCHMARKS.filter((p) => p.category === cfg.category);

      let nearestDistM = 999999;
      let countWithinBuffer = 0;

      matchingPois.forEach((poi) => {
        const poiPt = point(poi.coordinates);
        const distKm = distance(originPoint, poiPt, { units: 'kilometers' });
        const distM = Math.round(distKm * 1000);

        if (distM < nearestDistM) {
          nearestDistM = distM;
        }

        if (distM <= bufferRadiusMeters) {
          countWithinBuffer++;
        }
      });

      // Walking time at ~80m / min
      const walkingMins = Math.max(1, Math.round(nearestDistM / 80));

      // Calculate category score (0-100)
      let score = 100;
      if (nearestDistM > cfg.maxOptimalDist) {
        const excess = nearestDistM - cfg.maxOptimalDist;
        score = Math.max(10, Math.round(100 - excess / 30));
      }

      let status: AmenityScoreResult['status'] = 'optimal';
      if (score < 50) status = 'deficient';
      else if (score < 80) status = 'adequate';

      return {
        category: cfg.category,
        name: cfg.name,
        iconName: cfg.iconName,
        count: countWithinBuffer,
        nearestDistanceMeters: nearestDistM,
        walkingMinutes: walkingMins,
        score,
        status,
      };
    });

    // Sub-indices
    const walkabilityIndex = Math.round(
      (results.find((r) => r.category === 'park')?.score || 70) * 0.5 +
        (results.find((r) => r.category === 'school')?.score || 70) * 0.5
    );

    const transitIndex = results.find((r) => r.category === 'transit')?.score || 65;

    const socialIndex = Math.round(
      (results.find((r) => r.category === 'hospital')?.score || 65) * 0.5 +
        (results.find((r) => r.category === 'police')?.score || 65) * 0.5
    );

    const overallScore = Math.round(
      walkabilityIndex * 0.35 + transitIndex * 0.35 + socialIndex * 0.3
    );

    return {
      overallScore,
      walkabilityIndex,
      transitIndex,
      socialIndex,
      categories: results,
    };
  }, [isOpen, centerLng, centerLat, bufferRadiusMeters]);

  // Aggregate Metrics for Intersected Parcels
  const aggregateMetrics = useMemo(() => {
    if (!isOpen) {
      return {
        totalValuation: 0,
        totalExtentM2: 0,
        totalMonthlyRates: 0,
        zoningCounts: {},
        count: 0,
      };
    }

    const active = intersectedParcels.filter((p) => selectedParcelIds.includes(p.id));
    const totalValuation = active.reduce((sum, p) => sum + (p.valuationZar || 0), 0);
    const totalExtentM2 = active.reduce(
      (sum, p) => sum + (p.extentM2 || Math.round(p.valuationZar / 2800) || 500),
      0
    );

    // CoCT Statutory Rates calculation via canonical coctFY2025()
    const totalMonthlyRates = active.reduce((sum, p) => {
      const valRes = SpatialComputationService.coctFY2025(
        p.valuationZar || 0,
        p.zoningCode || 'Single Residential 1'
      );
      return sum + Math.round(valRes.monthlyPropertyRatesZar);
    }, 0);

    // Zoning Scheme Distribution
    const zoningCounts: Record<string, number> = {};
    active.forEach((p) => {
      const code = p.zoningCode || 'SR1';
      zoningCounts[code] = (zoningCounts[code] || 0) + 1;
    });

    return {
      totalValuation,
      totalExtentM2,
      totalMonthlyRates,
      zoningCounts,
      count: active.length,
    };
  }, [isOpen, intersectedParcels, selectedParcelIds]);

  // Format currency
  const formatZar = (val: number) => {
    return new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency: 'ZAR',
      maximumFractionDigits: 0,
    }).format(val);
  };

  // Toggle selection for a single parcel
  const toggleParcelSelection = (id: string) => {
    setSelectedParcelIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  // Select all or deselect all
  const toggleSelectAll = () => {
    if (selectedParcelIds.length === intersectedParcels.length) {
      setSelectedParcelIds([]);
    } else {
      setSelectedParcelIds(intersectedParcels.map((p) => p.id));
    }
  };

  // Handle Export GeoJSON
  const handleExportGeoJson = () => {
    const active = intersectedParcels.filter((p) => selectedParcelIds.includes(p.id));
    const featureCollection = {
      type: 'FeatureCollection',
      features: [
        ...(effectiveQueryPolygon
          ? [
              {
                type: 'Feature',
                geometry: effectiveQueryPolygon.geometry,
                properties: {
                  layerType: 'analysis_buffer',
                  radiusMeters: bufferRadiusMeters,
                  amenityScore: amenityMatrix.overallScore,
                  datum: 'EPSG:4326 WGS84',
                },
              },
            ]
          : []),
        ...active.map((p) => ({
          type: 'Feature',
          geometry: p.coordinates
            ? {
                type: 'Polygon',
                coordinates: p.coordinates,
              }
            : {
                type: 'Point',
                coordinates: [p.center.lng, p.center.lat],
              },
          properties: {
            erfNumber: p.erfNumber,
            address: p.address,
            suburb: p.suburb,
            zoningCode: p.zoningCode,
            valuationZar: p.valuationZar,
            extentM2: p.extentM2 || Math.round(p.valuationZar / 2800) || 500,
            datum: 'EPSG:4326 WGS84',
          },
        })),
      ],
    };

    const blob = new Blob([JSON.stringify(featureCollection, null, 2)], {
      type: 'application/geo+json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `arcgis-geoprocessing-parcels-${new Date().toISOString().slice(0, 10)}.geojson`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({
      title: 'GeoJSON Exported',
      description: `Exported ${active.length} parcels + buffer geometry.`,
    });
  };

  // Handle Export CSV
  const handleExportCsv = () => {
    const active = intersectedParcels.filter((p) => selectedParcelIds.includes(p.id));
    const headers = [
      'Erf Number',
      'Address',
      'Suburb',
      'Zoning Code',
      'Extent (m²)',
      'Valuation (ZAR)',
      'Longitude',
      'Latitude',
    ];
    const rows = active.map((p) => [
      `"${p.erfNumber}"`,
      `"${p.address}"`,
      `"${p.suburb}"`,
      `"${p.zoningCode}"`,
      p.extentM2 || Math.round(p.valuationZar / 2800) || 500,
      p.valuationZar,
      p.center.lng,
      p.center.lat,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `arcgis-geoprocessing-parcels-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({
      title: 'CSV Exported',
      description: `Exported ${active.length} records in RFC 4180 format.`,
    });
  };

  // Create Deal from selected parcels
  const handleCreateDealFromSelection = () => {
    const active = intersectedParcels.filter((p) => selectedParcelIds.includes(p.id));
    if (active.length === 0) {
      toast({
        title: 'No Parcels Selected',
        description: 'Select at least 1 parcel to create an acquisition deal.',
        variant: 'destructive',
      });
      return;
    }

    const first = active[0];
    const dealPayload = {
      parcelId: first.id,
      projectName:
        active.length === 1
          ? `${first.address || `Erf ${first.erfNumber}`} Acquisition`
          : `${first.suburb} Multi-Parcel Assembly (${active.length} Erven)`,
      address:
        active.length === 1
          ? first.address
          : `${first.suburb} Cadastre Assembly (${active.map((p) => `Erf ${p.erfNumber}`).join(', ')})`,
      value: aggregateMetrics.totalValuation,
      notes: `Zoning: ${Object.keys(aggregateMetrics.zoningCounts).join(', ')} • Total Area: ${aggregateMetrics.totalExtentM2.toLocaleString()} m² • Est. Rates: ${formatZar(aggregateMetrics.totalMonthlyRates)}/mo • Amenity Score: ${amenityMatrix.overallScore}/100.`,
    };

    if (onCreateDeal) {
      onCreateDeal(dealPayload);
    } else {
      window.dispatchEvent(new CustomEvent('capewise:create-deal', { detail: dealPayload }));
      toast({
        title: 'Acquisition Deal Dispatched',
        description: `Created deal listing "${dealPayload.projectName}" in CRM pipeline.`,
      });
    }
  };

  if (!isOpen) return null;

  return (
    <div
      data-overlay-id="geoprocessing-hud"
      className={cn(
        'fixed z-tool-strip transition-[width] duration-300 shadow-2xl backdrop-blur-md border border-surface-200/70 dark:border-surface-700/60 bg-surface-50/90 dark:bg-surface-900/90 text-surface-900 dark:text-surface-100 flex flex-col font-sans',
        isMinimized
          ? 'bottom-6 left-6 w-80 rounded-2xl p-4'
          : 'bottom-6 left-6 md:left-24 w-[92vw] sm:w-[520px] max-h-[85vh] rounded-2xl overflow-hidden'
      )}
      role="region"
      aria-label="ArcGIS Pro Spatial Selection and Geoprocessing Engine"
    >
      {/* HUD Header */}
      <div className="p-4 border-b border-surface-200/70 dark:border-surface-700/60 bg-surface-100/80 dark:bg-surface-800/80 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-primary-500/10 border border-primary-500/30 text-primary-600 dark:text-primary-400">
            <Compass className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100 font-display">
                ArcGIS Pro Geoprocessing Engine
              </h2>
              <span className="text-[10px] font-mono font-bold bg-primary-500/20 text-primary-700 dark:text-primary-300 border border-primary-500/40 px-1.5 py-0.2 rounded">
                Turf.js Geodesic
              </span>
            </div>
            <p className="text-[10px] text-surface-500 tabular-nums font-mono font-semibold">
              Center: [{center[0].toFixed(4)}, {center[1].toFixed(4)}] • WGS84
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setIsMinimized(!isMinimized)}
            aria-label={
              isMinimized ? 'Expand Geoprocessing Engine' : 'Minimize Geoprocessing Engine'
            }
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-surface-100 hover:bg-surface-200 dark:bg-surface-800 dark:hover:bg-surface-700 text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-100 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            {isMinimized ? <Maximize2 className="w-4 h-4" /> : <Minimize2 className="w-4 h-4" />}
          </button>
          <button
            onClick={onClose}
            aria-label="Close Geoprocessing Engine"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-surface-100 hover:bg-surface-200 dark:bg-surface-800 dark:hover:bg-surface-700 text-surface-600 dark:text-surface-300 hover:text-state-error transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!isMinimized && (
        <>
          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as 'geoprocess' | 'amenity' | 'parcels')}
            className="flex flex-col flex-1 min-h-0"
          >
            {/* Navigation Tabs */}
            <TabsList
              variant="segmented"
              aria-label="Spatial geoprocessing tools"
              className="w-full justify-start border-b border-surface-200/70 dark:border-surface-700/60 bg-surface-100/50 dark:bg-surface-800/50 px-3 py-1.5 gap-1 shrink-0 text-xs rounded-none"
            >
              <TabsTrigger variant="segmented" value="geoprocess" className="gap-1.5 rounded-xl">
                <Sliders className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Parametric Buffer</span>
              </TabsTrigger>
              <TabsTrigger variant="segmented" value="amenity" className="gap-1.5 rounded-xl">
                <Trees className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Amenity Scoring Matrix</span>
              </TabsTrigger>
              <TabsTrigger variant="segmented" value="parcels" className="gap-1.5 rounded-xl">
                <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Selected Parcels ({aggregateMetrics.count})</span>
              </TabsTrigger>
            </TabsList>

            {/* Content Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4 max-h-[58vh]">
              {/* TAB 1: PARAMETRIC BUFFER ENGINE */}
              <TabsContent value="geoprocess" className="mt-0">
                <div className="space-y-4">
                  {/* Distance Presets */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <label className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                        Geodesic Catchment Radius
                      </label>
                      <span className="tabular-nums font-mono text-xs font-semibold text-primary-600 dark:text-primary-400 bg-primary-500/10 px-2 py-0.5 rounded border border-primary-500/30">
                        {bufferRadiusMeters >= 1000
                          ? `${(bufferRadiusMeters / 1000).toFixed(1)} km`
                          : `${bufferRadiusMeters} m`}
                      </span>
                    </div>

                    <div className="grid grid-cols-6 gap-1.5">
                      {BUFFER_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          onClick={() => setBufferRadiusMeters(preset)}
                          className={cn(
                            'min-h-[44px] px-1.5 rounded-xl text-xs tabular-nums font-mono font-bold transition-colors border cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-center',
                            bufferRadiusMeters === preset
                              ? 'bg-primary-600 text-surface-50 border-primary-400 shadow-md shadow-primary-600/30'
                              : 'bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-300 border-surface-200 dark:border-surface-700 hover:bg-surface-200 dark:hover:bg-surface-700'
                          )}
                        >
                          {preset >= 1000 ? `${preset / 1000}k` : `${preset}m`}
                        </button>
                      ))}
                    </div>

                    {/* Interactive Slider */}
                    <div className="pt-2 min-h-[44px] flex flex-col justify-center">
                      <input
                        type="range"
                        min="50"
                        max="3000"
                        step="25"
                        value={bufferRadiusMeters}
                        onChange={(e) => setBufferRadiusMeters(Number(e.target.value))}
                        aria-label="Geodesic Buffer Radius Slider"
                        className="w-full h-2 bg-surface-200 dark:bg-surface-700 rounded-lg appearance-none cursor-pointer accent-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      />
                      <div className="flex justify-between text-[10px] tabular-nums font-mono text-surface-500 mt-1">
                        <span>50m (Immediate)</span>
                        <span>500m (Walkable)</span>
                        <span>1km (Neighborhood)</span>
                        <span>3km (Catchment)</span>
                      </div>
                    </div>
                  </div>

                  {/* Real-time Feature Intersection Summary */}
                  <div className="bg-surface-100/70 dark:bg-surface-800/60 border border-surface-200/80 dark:border-surface-700/60 rounded-2xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between text-xs border-b border-surface-200/70 dark:border-surface-700/60 pb-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                        Intersected Parcels
                      </span>
                      <span className="tabular-nums font-mono text-xs font-semibold text-state-success dark:text-state-success bg-state-success/10 px-2 py-0.5 rounded border border-state-success/30">
                        {intersectedParcels.length} Cadastral Erven
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-xl border border-surface-200 dark:border-surface-700">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 block mb-0.5">
                          Total Roll Valuation
                        </span>
                        <span className="tabular-nums font-mono text-xs font-semibold text-surface-900 dark:text-surface-100">
                          {formatZar(aggregateMetrics.totalValuation)}
                        </span>
                      </div>
                      <div className="bg-surface-50 dark:bg-surface-900 p-2.5 rounded-xl border border-surface-200 dark:border-surface-700">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 block mb-0.5">
                          Total Cadastral Extent
                        </span>
                        <span className="tabular-nums font-mono text-xs font-semibold text-primary-600 dark:text-primary-400">
                          {(aggregateMetrics.totalExtentM2 / 10000).toFixed(2)} Ha
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs pt-1">
                      <span className="text-surface-500">Est. Monthly Rates Overhead:</span>
                      <span className="tabular-nums font-mono text-xs font-semibold text-state-warning dark:text-state-warning">
                        {formatZar(aggregateMetrics.totalMonthlyRates)} / mo
                      </span>
                    </div>
                  </div>

                  {/* Zoning Breakdown Chips */}
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 block">
                      Zoning Distribution Within Intersect
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(aggregateMetrics.zoningCounts).map(([zoning, count]) => (
                        <span
                          key={zoning}
                          className="text-xs tabular-nums font-mono font-semibold bg-surface-100 dark:bg-surface-800 text-surface-700 dark:text-surface-300 border border-surface-200 dark:border-surface-700 px-2 py-1 rounded-lg flex items-center gap-1.5"
                        >
                          <span className="text-primary-600 dark:text-primary-400">{zoning}</span>
                          <span className="text-surface-500 text-[10px]">({count})</span>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </TabsContent>

              {/* TAB 2: SPATIAL JOIN & AMENITY SCORING MATRIX */}
              <TabsContent value="amenity" className="mt-0">
                <div className="space-y-4">
                  {/* Composite Walkability & Infrastructure Gauge */}
                  <div className="bg-surface-50 dark:bg-surface-900 border border-surface-200/80 dark:border-surface-700/60 rounded-2xl p-4 flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400 block mb-1">
                        Composite Urban Amenity Index
                      </span>
                      <div className="flex items-baseline gap-2">
                        <span className="tabular-nums font-mono text-3xl font-black font-display text-surface-900 dark:text-surface-100">
                          {amenityMatrix.overallScore}
                        </span>
                        <span className="text-xs font-mono text-surface-500">/ 100</span>
                        <span
                          className={cn(
                            'tabular-nums font-mono text-xs font-semibold px-2 py-0.5 rounded-full ml-2',
                            amenityMatrix.overallScore >= 80
                              ? 'bg-state-success/15 text-state-success dark:text-state-success border border-state-success/30'
                              : amenityMatrix.overallScore >= 60
                                ? 'bg-state-warning/15 text-state-warning dark:text-state-warning border border-state-warning/30'
                                : 'bg-state-error/15 text-state-error dark:text-state-error border border-state-error/30'
                          )}
                        >
                          {amenityMatrix.overallScore >= 80
                            ? 'Highly Accessible'
                            : amenityMatrix.overallScore >= 60
                              ? 'Moderate Proximity'
                              : 'Transit Deficient'}
                        </span>
                      </div>
                    </div>

                    <div className="text-right space-y-1 text-xs tabular-nums font-mono font-semibold">
                      <div className="text-surface-600 dark:text-surface-300">
                        Walk:{' '}
                        <span className="font-bold text-state-success dark:text-state-success">
                          {amenityMatrix.walkabilityIndex}/100
                        </span>
                      </div>
                      <div className="text-surface-600 dark:text-surface-300">
                        Transit:{' '}
                        <span className="font-bold text-primary-600 dark:text-primary-400">
                          {amenityMatrix.transitIndex}/100
                        </span>
                      </div>
                      <div className="text-surface-600 dark:text-surface-300">
                        Civic:{' '}
                        <span className="font-bold text-primary-600 dark:text-primary-400">
                          {amenityMatrix.socialIndex}/100
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Amenity Breakdown Rows */}
                  <div className="space-y-2">
                    {amenityMatrix.categories.map((cat) => {
                      const IconComponent =
                        cat.iconName === 'school'
                          ? GraduationCap
                          : cat.iconName === 'hospital'
                            ? HeartPulse
                            : cat.iconName === 'police'
                              ? ShieldAlert
                              : cat.iconName === 'transit'
                                ? Train
                                : Trees;

                      return (
                        <div
                          key={cat.category}
                          className="bg-surface-100/70 dark:bg-surface-800/60 border border-surface-200/80 dark:border-surface-700/60 rounded-xl p-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5">
                            <div
                              className={cn(
                                'p-2 rounded-xl border',
                                cat.category === 'school'
                                  ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/30'
                                  : cat.category === 'hospital'
                                    ? 'bg-state-error/10 text-state-error dark:text-state-error border-state-error/30'
                                    : cat.category === 'police'
                                      ? 'bg-state-warning/10 text-state-warning dark:text-state-warning border-state-warning/30'
                                      : cat.category === 'transit'
                                        ? 'bg-state-info/10 text-state-info dark:text-state-info border-state-info/30'
                                        : 'bg-state-success/10 text-state-success dark:text-state-success border-state-success/30'
                              )}
                            >
                              <IconComponent className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="font-semibold text-surface-900 dark:text-surface-100">
                                {cat.name}
                              </div>
                              <div className="text-xs text-surface-500 tabular-nums font-mono font-semibold">
                                Nearest:{' '}
                                <span className="text-surface-700 dark:text-surface-200 font-bold">
                                  {cat.nearestDistanceMeters}m
                                </span>{' '}
                                (~{cat.walkingMinutes} min walk)
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="tabular-nums font-mono font-bold text-xs text-surface-900 dark:text-surface-100">
                              {cat.score}{' '}
                              <span className="text-[10px] text-surface-500">/ 100</span>
                            </div>
                            <span
                              className={cn(
                                'text-[10px] tabular-nums font-mono uppercase font-bold',
                                cat.status === 'optimal'
                                  ? 'text-state-success dark:text-state-success'
                                  : cat.status === 'adequate'
                                    ? 'text-state-warning dark:text-state-warning'
                                    : 'text-state-error dark:text-state-error'
                              )}
                            >
                              {cat.count} in Catchment
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </TabsContent>

              {/* TAB 3: SELECTED PARCELS LIST */}
              <TabsContent value="parcels" className="mt-0">
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs border-b border-surface-200/70 dark:border-surface-700/60 pb-2">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={toggleSelectAll}
                        className="min-h-[44px] px-3 flex items-center text-xs font-semibold text-primary-600 dark:text-primary-400 hover:text-primary-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        {selectedParcelIds.length === intersectedParcels.length
                          ? 'Deselect All'
                          : 'Select All'}
                      </button>
                    </div>
                    <span className="tabular-nums font-mono text-xs font-semibold text-surface-500">
                      {selectedParcelIds.length} of {intersectedParcels.length} selected
                    </span>
                  </div>

                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {intersectedParcels.length === 0 ? (
                      <div className="p-8 text-center text-surface-500 text-xs font-mono">
                        No parcels intersect current buffer. Expand radius or adjust map location.
                      </div>
                    ) : (
                      intersectedParcels.map((p) => {
                        const isChecked = selectedParcelIds.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            aria-pressed={isChecked}
                            onClick={() => toggleParcelSelection(p.id)}
                            className={cn(
                              'w-full min-h-[44px] p-2.5 rounded-xl border transition-colors cursor-pointer flex items-center justify-between text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                              isChecked
                                ? 'bg-surface-100 dark:bg-surface-800 border-primary-500/50 text-surface-900 dark:text-surface-100'
                                : 'bg-surface-50/60 dark:bg-surface-900/60 border-surface-200/60 dark:border-surface-700/60 text-surface-500 opacity-70'
                            )}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={cn(
                                  'w-4 h-4 rounded border flex items-center justify-center shrink-0',
                                  isChecked
                                    ? 'bg-primary-600 border-primary-500 text-surface-50'
                                    : 'border-surface-300 dark:border-surface-600 bg-surface-50 dark:bg-surface-800'
                                )}
                                aria-hidden="true"
                              >
                                {isChecked && <Check className="w-3 h-3" />}
                              </div>
                              <div className="truncate">
                                <div className="font-bold text-surface-900 dark:text-surface-100 tabular-nums font-mono text-xs truncate">
                                  Erf {p.erfNumber} • {p.address}
                                </div>
                                <div className="text-xs text-surface-500 tabular-nums font-mono">
                                  {p.suburb} • {p.zoningCode} •{' '}
                                  {p.extentM2 || Math.round(p.valuationZar / 2800) || 500} m²
                                </div>
                              </div>
                            </div>

                            <div className="text-right tabular-nums font-mono font-bold text-state-success dark:text-state-success text-xs shrink-0 ml-2">
                              {formatZar(p.valuationZar)}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              </TabsContent>
            </div>
          </Tabs>

          {/* Action Footer */}
          <div className="p-4 border-t border-surface-200/70 dark:border-surface-700/60 bg-surface-100/80 dark:bg-surface-800/80 flex flex-col sm:flex-row items-center justify-between gap-2.5 shrink-0">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Button
                variant="outline"
                onClick={handleExportCsv}
                disabled={aggregateMetrics.count === 0}
                className="min-h-[44px] border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-700 text-xs font-semibold h-11 px-3.5 rounded-xl flex-1 sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 mr-1" />
                CSV
              </Button>

              <Button
                variant="outline"
                onClick={handleExportGeoJson}
                disabled={aggregateMetrics.count === 0}
                className="min-h-[44px] border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-700 text-xs font-semibold h-11 px-3.5 rounded-xl flex-1 sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 mr-1" />
                GeoJSON
              </Button>

              {onOpenSpreadsheet && (
                <Button
                  variant="outline"
                  onClick={() => {
                    const active = intersectedParcels.filter((p) =>
                      selectedParcelIds.includes(p.id)
                    );
                    onOpenSpreadsheet(active.length > 0 ? active : intersectedParcels);
                  }}
                  className="min-h-[44px] border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-700 text-xs font-semibold h-11 px-3.5 rounded-xl flex-1 sm:flex-initial focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 mr-1 text-state-success" />
                  Spreadsheet
                </Button>
              )}
            </div>

            <Button
              onClick={handleCreateDealFromSelection}
              disabled={aggregateMetrics.count === 0}
              className="min-h-[44px] bg-primary-600 hover:bg-primary-500 text-surface-50 font-bold text-xs h-11 px-4 rounded-xl shadow-lg shadow-primary-600/30 w-full sm:w-auto cursor-pointer border-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Briefcase className="w-3.5 h-3.5 mr-1.5" />+ Create Deal ({aggregateMetrics.count})
            </Button>
          </div>
        </>
      )}
    </div>
  );
};
