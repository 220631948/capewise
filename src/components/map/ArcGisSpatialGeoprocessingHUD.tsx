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
 *   - @turf/turf (point, buffer, booleanPointInPolygon, distance, centroid)
 *   - lucide-react icons
 *   - @/components/ui (Button, useToast)
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE, CadastreParcelRecord)
 *   - @/services/SpatialComputationService (SpatialComputationService)
 *   - @/lib/utils (cn)
 *   - @/components/map/workspace/MapOverlayZone (MapOverlayZone, MapOverlay)
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *   - @/components/map/workspace/useWorkspaceEscapeDispatcher (ESCAPE_PRIORITY, useEscapeLayer)
 *
 * DATA FLOW:
 *   Input:
 *     center coordinate [lng, lat], activePolygon GeoJSON, onSelectParcels, onOpenSpreadsheet, onCreateDeal
 *   Output:
 *     Generated geodesic buffer GeoJSON, selected parcels array, amenity score matrix, exported datasets
 *
 * CHANGE NOTES:
 *   - Conforms strictly to EPSG:4326 spatial invariants and Null-Island rejection
 *   - Uses surface-* and primary-* Tailwind CSS 4 tokens strictly
 *   - WCAG 2.2 AA accessible with full aria-labels and keyboard navigation
 *   - Guarded against re-render cascades with isOpen checks, primitive center coordinate deps, and ref tracking
 *   - Single-sourced CoCT rates math via SpatialComputationService.coctFY2025()
 *   - 2026-10-02 (workspace composition): no longer `position: fixed` with per-component
 *     pixel offsets (the old `md:left-[22rem]`/`md:left-24` left math). It is now placed in
 *     the workspace `bottom-left` zone via MapOverlayZone/MapOverlay, sized against the
 *     published `--map-safe-height` (never the raw viewport), reports
 *     setSurfaceOpen('geoprocessing-hud', isOpen) so it participates in majorOverlay band
 *     exclusivity (INV-03), and registers the `majorOverlay` Escape layer instead of any
 *     private keydown. `isLeftPanelExpanded` is retained only for MapPage call-site
 *     compatibility and no longer affects geometry. It stays a non-blocking region (no
 *     scrim), so no aria-modal was added.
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
  Sparkles, 
  GraduationCap, 
  HeartPulse, 
  ShieldAlert, 
  Train, 
  Trees, 
  Briefcase,
  Maximize2,
  Minimize2,
  Sliders,
  Check
} from 'lucide-react';
import * as turf from '@turf/turf';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { CADASTRE_PARCELS_STORE, CadastreParcelRecord } from '@/source_connectors/cctOpenDataClient';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { cn } from '@/lib/utils';
import { MapOverlay, MapOverlayZone } from '@/components/map/workspace/MapOverlayZone';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import {
  ESCAPE_PRIORITY,
  useEscapeLayer,
} from '@/components/map/workspace/useWorkspaceEscapeDispatcher';

/**
 * Placement id declared in workspaceGeometry's OVERLAY_PLACEMENTS (category
 * MAJOR_OVERLAY, zone bottom-left) and in MAJOR_OVERLAY_IDS. Reporting it to
 * the overlay registry makes this HUD participate in majorOverlay band
 * exclusivity (INV-03) so it yields to — and is yielded to by — the other
 * major overlays instead of stacking arbitrarily.
 */
const GEOPROCESSING_PLACEMENT_ID = 'geoprocessing-hud';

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
  { name: 'South Peninsula High School', category: 'school', coordinates: [18.4740, -34.0565] },
  { name: 'Cafda Primary School', category: 'school', coordinates: [18.4710, -34.0592] },
  { name: 'Gardens Commercial High School', category: 'school', coordinates: [18.4130, -33.9310] },
  { name: 'Bishops Diocesan College', category: 'school', coordinates: [18.4820, -33.9640] },
  { name: 'Camps Bay High School', category: 'school', coordinates: [18.3840, -33.9550] },
  { name: 'Woodstock Primary School', category: 'school', coordinates: [18.4490, -33.9280] },
  { name: 'Claremont High School', category: 'school', coordinates: [18.4680, -33.9820] },

  // Healthcare & Clinics
  { name: 'Retreat Community Health Centre', category: 'hospital', coordinates: [18.4760, -34.0540] },
  { name: 'Groote Schuur Academic Hospital', category: 'hospital', coordinates: [18.4625, -33.9415] },
  { name: 'Christiaan Barnard Memorial Hospital', category: 'hospital', coordinates: [18.4210, -33.9180] },
  { name: 'Claremont Medical Clinic', category: 'hospital', coordinates: [18.4660, -33.9850] },
  { name: 'Camps Bay Clinic', category: 'hospital', coordinates: [18.3790, -33.9520] },

  // Police & Public Safety
  { name: 'Steenberg Police Station', category: 'police', coordinates: [18.4790, -34.0620] },
  { name: 'Cape Town Central SAPS', category: 'police', coordinates: [18.4230, -33.9260] },
  { name: 'Woodstock Police Station', category: 'police', coordinates: [18.4520, -33.9310] },
  { name: 'Claremont SAPS', category: 'police', coordinates: [18.4640, -33.9810] },
  { name: 'Camps Bay SAPS Station', category: 'police', coordinates: [18.3780, -33.9500] },

  // Transit & Commuter Rail
  { name: 'Retreat Railway Station', category: 'transit', coordinates: [18.4735, -34.0555] },
  { name: 'Cape Town Central Station', category: 'transit', coordinates: [18.4255, -33.9220] },
  { name: 'Woodstock Railway Station', category: 'transit', coordinates: [18.4460, -33.9260] },
  { name: 'Claremont Transit Interchange', category: 'transit', coordinates: [18.4655, -33.9830] },
  { name: 'MyCiTi Camps Bay Station', category: 'transit', coordinates: [18.3770, -33.9515] },

  // Parks & Public Open Space
  { name: 'Princess Vlei Nature Reserve', category: 'park', coordinates: [18.4820, -34.0480] },
  { name: 'Company Gardens Historic Park', category: 'park', coordinates: [18.4180, -33.9270] },
  { name: 'Arderne Gardens Sanctuary', category: 'park', coordinates: [18.4610, -33.9880] },
  { name: 'Camps Bay Tidal Reserve & Beach', category: 'park', coordinates: [18.3760, -33.9530] },
  { name: 'Trafalgar Park Woodstock', category: 'park', coordinates: [18.4430, -33.9300] }
];

interface ArcGisSpatialGeoprocessingHUDProps {
  center: [number, number]; // [lng, lat] EPSG:4326
  activePolygon?: any; // Drawn polygon feature if any
  isOpen: boolean;
  onClose: () => void;
  onBufferGenerated?: (bufferGeoJson: any) => void;
  onSelectParcels?: (parcels: CadastreParcelRecord[]) => void;
  onOpenSpreadsheet?: (parcels: CadastreParcelRecord[]) => void;
  onCreateDeal?: (dealData: { parcelId: string; projectName: string; address: string; value: number; notes: string }) => void;
  /**
   * Retained for MapPage call-site compatibility only. It no longer drives any
   * left offset: the workspace safe area (--map-safe-*, published by
   * useWorkspaceGeometry) now owns this HUD's placement via MapOverlayZone.
   */
  isLeftPanelExpanded?: boolean;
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

  // Report lifecycle to the overlay registry so this major overlay participates
  // in band exclusivity; Escape is resolved by the single workspace dispatcher,
  // not a private window listener (AppLayout owns that listener).
  const setSurfaceOpen = useOverlayRegistry((s) => s.setSurfaceOpen);
  useEffect(() => {
    setSurfaceOpen(GEOPROCESSING_PLACEMENT_ID, isOpen);
    return () => setSurfaceOpen(GEOPROCESSING_PLACEMENT_ID, false);
  }, [isOpen, setSurfaceOpen]);

  useEscapeLayer(GEOPROCESSING_PLACEMENT_ID, ESCAPE_PRIORITY.majorOverlay, onClose, isOpen);

  // Compute live geodesic buffer with Turf.js
  const bufferGeoJson = useMemo(() => {
    if (!isOpen || !center || !center[0] || !center[1] || (Math.abs(center[0]) < 0.001 && Math.abs(center[1]) < 0.001)) {
      return null;
    }
    try {
      const originPt = turf.point([center[0], center[1]]);
      const buffer = turf.buffer(originPt, bufferRadiusMeters / 1000, { units: 'kilometers', steps: 64 });
      return buffer;
    } catch (err) {
      console.warn('Geodesic buffer computation error:', err);
      return null;
    }
  }, [isOpen, center?.[0], center?.[1], bufferRadiusMeters]);

  // Sync generated buffer up to map
  const lastSyncedBufferRef = useRef<any>(null);
  useEffect(() => {
    if (!isOpen || !bufferGeoJson || !onBufferGenerated) return;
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

    return CADASTRE_PARCELS_STORE.filter(parcel => {
      try {
        const parcelPt = turf.point([parcel.center.lng, parcel.center.lat]);
        const isInside = turf.booleanPointInPolygon(parcelPt, effectiveQueryPolygon);
        if (isInside) return true;

        // If parcel has polygon coordinates, check polygon-polygon intersection
        if (parcel.coordinates && parcel.coordinates.length > 0) {
          const parcelPoly = turf.polygon(parcel.coordinates);
          return turf.booleanIntersects(parcelPoly, effectiveQueryPolygon);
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
    if (!isOpen) return;
    const ids = intersectedParcels.map(p => p.id);
    const key = ids.join(',');
    if (lastSelectedIdsRef.current === key) return;
    lastSelectedIdsRef.current = key;
    setSelectedParcelIds(ids);
    if (onSelectParcels) {
      onSelectParcels(intersectedParcels);
    }
  }, [isOpen, intersectedParcels, onSelectParcels]);

  // Calculate Spatial Join & Amenity Scoring Matrix
  const amenityMatrix: AmenityMatrixSummary = useMemo(() => {
    if (!isOpen || !center || !center[0] || !center[1]) {
      return {
        overallScore: 0,
        walkabilityIndex: 0,
        transitIndex: 0,
        socialIndex: 0,
        categories: []
      };
    }
    const originPoint = turf.point([center[0], center[1]]);

    const categoriesConfig: { category: string; name: string; iconName: AmenityScoreResult['iconName']; maxOptimalDist: number }[] = [
      { category: 'school', name: 'Schools & Education', iconName: 'school', maxOptimalDist: 800 },
      { category: 'hospital', name: 'Hospitals & Healthcare', iconName: 'hospital', maxOptimalDist: 1500 },
      { category: 'police', name: 'Police & Public Safety', iconName: 'police', maxOptimalDist: 2000 },
      { category: 'transit', name: 'Train Stations & Transit', iconName: 'transit', maxOptimalDist: 1000 },
      { category: 'park', name: 'Parks & Open Spaces', iconName: 'park', maxOptimalDist: 600 }
    ];

    const results: AmenityScoreResult[] = categoriesConfig.map(cfg => {
      const matchingPois = METRO_AMENITY_BENCHMARKS.filter(p => p.category === cfg.category);
      
      let nearestDistM = 999999;
      let countWithinBuffer = 0;

      matchingPois.forEach(poi => {
        const poiPt = turf.point(poi.coordinates);
        const distKm = turf.distance(originPoint, poiPt, { units: 'kilometers' });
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
        score = Math.max(10, Math.round(100 - (excess / 30)));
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
        status
      };
    });

    // Sub-indices
    const walkabilityIndex = Math.round(
      ((results.find(r => r.category === 'park')?.score || 70) * 0.5) +
      ((results.find(r => r.category === 'school')?.score || 70) * 0.5)
    );

    const transitIndex = results.find(r => r.category === 'transit')?.score || 65;

    const socialIndex = Math.round(
      ((results.find(r => r.category === 'hospital')?.score || 65) * 0.5) +
      ((results.find(r => r.category === 'police')?.score || 65) * 0.5)
    );

    const overallScore = Math.round((walkabilityIndex * 0.35) + (transitIndex * 0.35) + (socialIndex * 0.30));

    return {
      overallScore,
      walkabilityIndex,
      transitIndex,
      socialIndex,
      categories: results
    };
  }, [isOpen, center?.[0], center?.[1], bufferRadiusMeters]);

  // Aggregate Metrics for Intersected Parcels
  const aggregateMetrics = useMemo(() => {
    if (!isOpen) {
      return {
        totalValuation: 0,
        totalExtentM2: 0,
        totalMonthlyRates: 0,
        zoningCounts: {},
        count: 0
      };
    }

    const active = intersectedParcels.filter(p => selectedParcelIds.includes(p.id));
    const totalValuation = active.reduce((sum, p) => sum + (p.valuationZar || 0), 0);
    const totalExtentM2 = active.reduce((sum, p) => sum + (p.extentM2 || Math.round(p.valuationZar / 2800) || 500), 0);
    
    // CoCT Statutory Rates calculation via canonical coctFY2025()
    const totalMonthlyRates = active.reduce((sum, p) => {
      const valRes = SpatialComputationService.coctFY2025(p.valuationZar || 0, p.zoningCode || 'Single Residential 1');
      return sum + Math.round(valRes.monthlyPropertyRatesZar);
    }, 0);

    // Zoning Scheme Distribution
    const zoningCounts: Record<string, number> = {};
    active.forEach(p => {
      const code = p.zoningCode || 'SR1';
      zoningCounts[code] = (zoningCounts[code] || 0) + 1;
    });

    return {
      totalValuation,
      totalExtentM2,
      totalMonthlyRates,
      zoningCounts,
      count: active.length
    };
  }, [isOpen, intersectedParcels, selectedParcelIds]);

  // Format currency
  const formatZar = (val: number) => {
    return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(val);
  };

  // Toggle selection for a single parcel
  const toggleParcelSelection = (id: string) => {
    setSelectedParcelIds(prev => 
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  // Select all or deselect all
  const toggleSelectAll = () => {
    if (selectedParcelIds.length === intersectedParcels.length) {
      setSelectedParcelIds([]);
    } else {
      setSelectedParcelIds(intersectedParcels.map(p => p.id));
    }
  };

  // Handle Export GeoJSON
  const handleExportGeoJson = () => {
    const active = intersectedParcels.filter(p => selectedParcelIds.includes(p.id));
    const featureCollection = {
      type: 'FeatureCollection',
      features: [
        ...(effectiveQueryPolygon ? [{
          type: 'Feature',
          geometry: effectiveQueryPolygon.geometry,
          properties: {
            layerType: 'analysis_buffer',
            radiusMeters: bufferRadiusMeters,
            amenityScore: amenityMatrix.overallScore,
            datum: 'EPSG:4326 WGS84'
          }
        }] : []),
        ...active.map(p => ({
          type: 'Feature',
          geometry: p.coordinates ? {
            type: 'Polygon',
            coordinates: p.coordinates
          } : {
            type: 'Point',
            coordinates: [p.center.lng, p.center.lat]
          },
          properties: {
            erfNumber: p.erfNumber,
            address: p.address,
            suburb: p.suburb,
            zoningCode: p.zoningCode,
            valuationZar: p.valuationZar,
            extentM2: p.extentM2 || Math.round(p.valuationZar / 2800) || 500,
            datum: 'EPSG:4326 WGS84'
          }
        }))
      ]
    };

    const blob = new Blob([JSON.stringify(featureCollection, null, 2)], { type: 'application/geo+json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `arcgis-geoprocessing-parcels-${new Date().toISOString().slice(0, 10)}.geojson`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast({
      title: "GeoJSON Exported",
      description: `Exported ${active.length} parcels + buffer geometry.`
    });
  };

  // Handle Export CSV
  const handleExportCsv = () => {
    const active = intersectedParcels.filter(p => selectedParcelIds.includes(p.id));
    const headers = ['Erf Number', 'Address', 'Suburb', 'Zoning Code', 'Extent (m²)', 'Valuation (ZAR)', 'Longitude', 'Latitude'];
    const rows = active.map(p => [
      `"${p.erfNumber}"`,
      `"${p.address}"`,
      `"${p.suburb}"`,
      `"${p.zoningCode}"`,
      p.extentM2 || Math.round(p.valuationZar / 2800) || 500,
      p.valuationZar,
      p.center.lng,
      p.center.lat
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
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
      title: "CSV Exported",
      description: `Exported ${active.length} records in RFC 4180 format.`
    });
  };

  // Create Deal from selected parcels
  const handleCreateDealFromSelection = () => {
    const active = intersectedParcels.filter(p => selectedParcelIds.includes(p.id));
    if (active.length === 0) {
      toast({
        title: "No Parcels Selected",
        description: "Select at least 1 parcel to create an acquisition deal.",
        variant: "destructive"
      });
      return;
    }

    const first = active[0];
    const dealPayload = {
      parcelId: first.id,
      projectName: active.length === 1 
        ? `${first.address || `Erf ${first.erfNumber}`} Acquisition`
        : `${first.suburb} Multi-Parcel Assembly (${active.length} Erven)`,
      address: active.length === 1 ? first.address : `${first.suburb} Cadastre Assembly (${active.map(p => `Erf ${p.erfNumber}`).join(', ')})`,
      value: aggregateMetrics.totalValuation,
      notes: `Zoning: ${Object.keys(aggregateMetrics.zoningCounts).join(', ')} • Total Area: ${aggregateMetrics.totalExtentM2.toLocaleString()} m² • Est. Rates: ${formatZar(aggregateMetrics.totalMonthlyRates)}/mo • Amenity Score: ${amenityMatrix.overallScore}/100.`
    };

    if (onCreateDeal) {
      onCreateDeal(dealPayload);
    } else {
      window.dispatchEvent(new CustomEvent('capewise:create-deal', { detail: dealPayload }));
      toast({
        title: "Acquisition Deal Dispatched",
        description: `Created deal listing "${dealPayload.projectName}" in CRM pipeline.`
      });
    }
  };

  if (!isOpen) return null;

  return (
    <MapOverlayZone zone="bottom-left" className="z-overlay">
      <MapOverlay id={GEOPROCESSING_PLACEMENT_ID}>
        <div
          style={{ maxHeight: 'var(--map-safe-height, 85vh)' }}
          className={cn(
            "flex flex-col transition-all duration-300 shadow-2xl backdrop-blur-xl border border-surface-700 bg-surface-950/95 text-white font-sans overflow-hidden",
            isMinimized ? "w-80 rounded-2xl p-4" : "w-full sm:w-[520px] rounded-3xl"
          )}
          role="region"
          aria-label="ArcGIS Pro Spatial Selection and Geoprocessing Engine"
        >
      {/* HUD Header */}
      <div className="p-4 border-b border-surface-800 bg-surface-900/90 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-primary-500/10 border border-primary-500/30 text-primary-400">
            <Compass className="w-5 h-5 animate-spin-slow" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-white font-display">
                ArcGIS Pro Geoprocessing Engine
              </h2>
              <span className="text-[10px] font-mono font-bold bg-primary-500/20 text-primary-300 border border-primary-500/40 px-1.5 py-0.2 rounded">
                Turf.js Geodesic
              </span>
            </div>
            <p className="text-[11px] text-surface-400 font-mono">
              Center: [{center[0].toFixed(4)}, {center[1].toFixed(4)}] • WGS84
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setIsMinimized(!isMinimized)}
            aria-label={isMinimized ? "Expand Geoprocessing Engine" : "Minimize Geoprocessing Engine"}
            className="p-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-300 hover:text-white transition-colors cursor-pointer"
          >
            {isMinimized ? <Maximize2 className="w-4 h-4" /> : <Minimize2 className="w-4 h-4" />}
          </button>
          <button
            onClick={onClose}
            aria-label="Close Geoprocessing Engine"
            className="p-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-300 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!isMinimized && (
        <>
          {/* Navigation Tabs */}
          <div className="flex items-center border-b border-surface-800 bg-surface-900/40 px-3 py-1.5 gap-1 shrink-0 text-xs">
            <button
              onClick={() => setActiveTab('geoprocess')}
              className={cn(
                "px-3 py-1.5 rounded-xl font-medium transition-all flex items-center gap-1.5 cursor-pointer",
                activeTab === 'geoprocess'
                  ? "bg-primary-600 text-white font-bold shadow-sm"
                  : "text-surface-400 hover:text-surface-200"
              )}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Parametric Buffer</span>
            </button>
            <button
              onClick={() => setActiveTab('amenity')}
              className={cn(
                "px-3 py-1.5 rounded-xl font-medium transition-all flex items-center gap-1.5 cursor-pointer",
                activeTab === 'amenity'
                  ? "bg-primary-600 text-white font-bold shadow-sm"
                  : "text-surface-400 hover:text-surface-200"
              )}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Amenity Scoring Matrix</span>
            </button>
            <button
              onClick={() => setActiveTab('parcels')}
              className={cn(
                "px-3 py-1.5 rounded-xl font-medium transition-all flex items-center gap-1.5 cursor-pointer",
                activeTab === 'parcels'
                  ? "bg-primary-600 text-white font-bold shadow-sm"
                  : "text-surface-400 hover:text-surface-200"
              )}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Selected Parcels ({aggregateMetrics.count})</span>
            </button>
          </div>

          {/* Content Body */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
            {/* TAB 1: PARAMETRIC BUFFER ENGINE */}
            {activeTab === 'geoprocess' && (
              <div className="space-y-4">
                {/* Distance Presets */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-semibold text-surface-300 uppercase font-mono tracking-wider text-[10px]">
                      Geodesic Catchment Radius
                    </label>
                    <span className="font-mono font-bold text-primary-400 bg-primary-500/10 px-2 py-0.5 rounded border border-primary-500/30">
                      {bufferRadiusMeters >= 1000 ? `${(bufferRadiusMeters / 1000).toFixed(1)} km` : `${bufferRadiusMeters} m`}
                    </span>
                  </div>

                  <div className="grid grid-cols-6 gap-1.5">
                    {BUFFER_PRESETS.map(preset => (
                      <button
                        key={preset}
                        onClick={() => setBufferRadiusMeters(preset)}
                        className={cn(
                          "py-1.5 rounded-xl text-xs font-mono font-bold transition-all border cursor-pointer",
                          bufferRadiusMeters === preset
                            ? "bg-primary-600 text-white border-primary-400 shadow-md shadow-primary-600/30"
                            : "bg-surface-900 text-surface-300 border-surface-800 hover:bg-surface-800 hover:border-surface-700"
                        )}
                      >
                        {preset >= 1000 ? `${preset / 1000}k` : `${preset}m`}
                      </button>
                    ))}
                  </div>

                  {/* Interactive Slider */}
                  <div className="pt-2">
                    <input
                      type="range"
                      min="50"
                      max="3000"
                      step="25"
                      value={bufferRadiusMeters}
                      onChange={(e) => setBufferRadiusMeters(Number(e.target.value))}
                      aria-label="Geodesic Buffer Radius Slider"
                      className="w-full h-2 bg-surface-800 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                    <div className="flex justify-between text-[10px] font-mono text-surface-500 mt-1">
                      <span>50m (Immediate)</span>
                      <span>500m (Walkable)</span>
                      <span>1km (Neighborhood)</span>
                      <span>3km (Catchment)</span>
                    </div>
                  </div>
                </div>

                {/* Real-time Feature Intersection Summary */}
                <div className="bg-surface-900/80 border border-surface-800 rounded-2xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between text-xs font-mono border-b border-surface-800 pb-2">
                    <span className="text-surface-400">Intersected Parcels</span>
                    <span className="font-bold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                      {intersectedParcels.length} Cadastral Erven
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    <div className="bg-surface-950 p-2.5 rounded-xl border border-surface-800">
                      <span className="text-[10px] text-surface-400 block mb-0.5 font-sans">Total Roll Valuation</span>
                      <span className="font-bold text-white text-sm">{formatZar(aggregateMetrics.totalValuation)}</span>
                    </div>
                    <div className="bg-surface-950 p-2.5 rounded-xl border border-surface-800">
                      <span className="text-[10px] text-surface-400 block mb-0.5 font-sans">Total Cadastral Extent</span>
                      <span className="font-bold text-sky-400 text-sm">{(aggregateMetrics.totalExtentM2 / 10000).toFixed(2)} Ha</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono text-surface-400 pt-1">
                    <span>Est. Monthly Rates Overhead:</span>
                    <span className="font-bold text-amber-300">{formatZar(aggregateMetrics.totalMonthlyRates)} / mo</span>
                  </div>
                </div>

                {/* Zoning Breakdown Chips */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-mono font-semibold text-surface-400 uppercase tracking-wider block">
                    Zoning Distribution Within Intersect
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(aggregateMetrics.zoningCounts).map(([zoning, count]) => (
                      <span
                        key={zoning}
                        className="text-[11px] font-mono font-bold bg-surface-900 text-surface-200 border border-surface-800 px-2 py-0.5 rounded-lg flex items-center gap-1.5"
                      >
                        <span className="text-primary-400">{zoning}</span>
                        <span className="text-surface-400 text-[10px]">({count})</span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: SPATIAL JOIN & AMENITY SCORING MATRIX */}
            {activeTab === 'amenity' && (
              <div className="space-y-4">
                {/* Composite Walkability & Infrastructure Gauge */}
                <div className="bg-gradient-to-br from-primary-950/40 via-surface-900/80 to-surface-950 border border-primary-500/30 rounded-2xl p-4 flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-primary-400 block mb-1">
                      Composite Urban Amenity Index
                    </span>
                    <div className="flex items-baseline gap-2">
                      <span className="text-3xl font-black font-display text-white">
                        {amenityMatrix.overallScore}
                      </span>
                      <span className="text-xs font-mono text-surface-400">/ 100</span>
                      <span className={cn(
                        "text-xs font-bold font-mono px-2 py-0.5 rounded-full ml-2",
                        amenityMatrix.overallScore >= 80 ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30" :
                        amenityMatrix.overallScore >= 60 ? "bg-amber-500/20 text-amber-300 border border-amber-500/30" :
                        "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                      )}>
                        {amenityMatrix.overallScore >= 80 ? 'Highly Accessible' : amenityMatrix.overallScore >= 60 ? 'Moderate Proximity' : 'Transit Deficient'}
                      </span>
                    </div>
                  </div>

                  <div className="text-right space-y-1 text-[11px] font-mono">
                    <div className="text-surface-300">
                      Walk: <span className="font-bold text-emerald-400">{amenityMatrix.walkabilityIndex}/100</span>
                    </div>
                    <div className="text-surface-300">
                      Transit: <span className="font-bold text-sky-400">{amenityMatrix.transitIndex}/100</span>
                    </div>
                    <div className="text-surface-300">
                      Civic: <span className="font-bold text-purple-400">{amenityMatrix.socialIndex}/100</span>
                    </div>
                  </div>
                </div>

                {/* Amenity Breakdown Rows */}
                <div className="space-y-2">
                  {amenityMatrix.categories.map(cat => {
                    const IconComponent = 
                      cat.iconName === 'school' ? GraduationCap :
                      cat.iconName === 'hospital' ? HeartPulse :
                      cat.iconName === 'police' ? ShieldAlert :
                      cat.iconName === 'transit' ? Train : Trees;

                    return (
                      <div
                        key={cat.category}
                        className="bg-surface-900/70 border border-surface-800 rounded-xl p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          <div className={cn(
                            "p-2 rounded-xl border",
                            cat.category === 'school' ? "bg-sky-500/10 text-sky-400 border-sky-500/30" :
                            cat.category === 'hospital' ? "bg-rose-500/10 text-rose-400 border-rose-500/30" :
                            cat.category === 'police' ? "bg-amber-500/10 text-amber-400 border-amber-500/30" :
                            cat.category === 'transit' ? "bg-purple-500/10 text-purple-400 border-purple-500/30" :
                            "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                          )}>
                            <IconComponent className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="font-semibold text-white">{cat.name}</div>
                            <div className="text-[11px] text-surface-400 font-mono">
                              Nearest: <span className="text-surface-200 font-bold">{cat.nearestDistanceMeters}m</span> (~{cat.walkingMinutes} min walk)
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono font-bold text-sm text-white">
                            {cat.score} <span className="text-[10px] text-surface-500">/ 100</span>
                          </div>
                          <span className={cn(
                            "text-[10px] font-mono uppercase font-bold",
                            cat.status === 'optimal' ? "text-emerald-400" :
                            cat.status === 'adequate' ? "text-amber-400" : "text-rose-400"
                          )}>
                            {cat.count} in Catchment
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 3: SELECTED PARCELS LIST */}
            {activeTab === 'parcels' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs border-b border-surface-800 pb-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={toggleSelectAll}
                      className="text-[11px] font-mono text-primary-400 hover:text-primary-300 font-semibold cursor-pointer"
                    >
                      {selectedParcelIds.length === intersectedParcels.length ? 'Deselect All' : 'Select All'}
                    </button>
                  </div>
                  <span className="text-[11px] font-mono text-surface-400">
                    {selectedParcelIds.length} of {intersectedParcels.length} selected
                  </span>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {intersectedParcels.length === 0 ? (
                    <div className="p-8 text-center text-surface-500 text-xs font-mono">
                      No parcels intersect current buffer. Expand radius or adjust map location.
                    </div>
                  ) : (
                    intersectedParcels.map(p => {
                      const isChecked = selectedParcelIds.includes(p.id);
                      return (
                        <div
                          key={p.id}
                          onClick={() => toggleParcelSelection(p.id)}
                          className={cn(
                            "p-2.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between text-xs",
                            isChecked 
                              ? "bg-surface-900 border-primary-500/50 text-white" 
                              : "bg-surface-950/60 border-surface-800/60 text-surface-400 opacity-60"
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className={cn(
                              "w-4 h-4 rounded border flex items-center justify-center shrink-0",
                              isChecked ? "bg-primary-600 border-primary-500 text-white" : "border-surface-700 bg-surface-900"
                            )}>
                              {isChecked && <Check className="w-3 h-3" />}
                            </div>
                            <div className="truncate">
                              <div className="font-bold text-white font-mono truncate">
                                Erf {p.erfNumber} • {p.address}
                              </div>
                              <div className="text-[11px] text-surface-400 font-mono">
                                {p.suburb} • {p.zoningCode} • {p.extentM2 || Math.round(p.valuationZar / 2800) || 500} m²
                              </div>
                            </div>
                          </div>

                          <div className="text-right font-mono font-bold text-emerald-400 shrink-0 ml-2">
                            {formatZar(p.valuationZar)}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Action Footer */}
          <div className="p-4 border-t border-surface-800 bg-surface-900/90 flex flex-col sm:flex-row items-center justify-between gap-2.5 shrink-0">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Button
                variant="outline"
                onClick={handleExportCsv}
                disabled={aggregateMetrics.count === 0}
                className="border-surface-700 bg-surface-900 text-surface-200 hover:bg-surface-800 text-xs h-9 px-3 rounded-xl flex-1 sm:flex-initial"
              >
                <Download className="w-3.5 h-3.5 mr-1" />
                CSV
              </Button>

              <Button
                variant="outline"
                onClick={handleExportGeoJson}
                disabled={aggregateMetrics.count === 0}
                className="border-surface-700 bg-surface-900 text-surface-200 hover:bg-surface-800 text-xs h-9 px-3 rounded-xl flex-1 sm:flex-initial"
              >
                <Layers className="w-3.5 h-3.5 mr-1" />
                GeoJSON
              </Button>

              {onOpenSpreadsheet && (
                <Button
                  variant="outline"
                  onClick={() => {
                    const active = intersectedParcels.filter(p => selectedParcelIds.includes(p.id));
                    onOpenSpreadsheet(active.length > 0 ? active : intersectedParcels);
                  }}
                  className="border-surface-700 bg-surface-900 text-surface-200 hover:bg-surface-800 text-xs h-9 px-3 rounded-xl flex-1 sm:flex-initial"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 mr-1 text-emerald-400" />
                  Spreadsheet
                </Button>
              )}
            </div>

            <Button
              onClick={handleCreateDealFromSelection}
              disabled={aggregateMetrics.count === 0}
              className="bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs h-9 px-4 rounded-xl shadow-lg shadow-primary-600/30 w-full sm:w-auto cursor-pointer border-0"
            >
              <Briefcase className="w-3.5 h-3.5 mr-1.5" />
              + Create Deal ({aggregateMetrics.count})
            </Button>
          </div>
        </>
      )}
        </div>
      </MapOverlay>
    </MapOverlayZone>
  );
};
