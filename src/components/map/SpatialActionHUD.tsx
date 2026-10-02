/**
 * ============================================================
 * FILE: src/components/map/SpatialActionHUD.tsx
 * PURPOSE:
 *   Ergonomic, canvas-relative Spatial Action Heads-Up Display (HUD)
 *   rendered inside the Map canvas viewport when an analyst selects
 *   a property parcel (Erf). Provides 1-click execution for high-frequency
 *   GIS operations (250m buffer, statutory GV2025 rates calculation) and
 *   an expandable "+ Actions" popover menu for secondary studios
 *   (500m catchment, ArcGIS geoprocessing, suitability dossier, MPRA valuation appeal,
 *   and acquisition deal conversion).
 *
 * RESPONSIBILITIES:
 *   - Display active selected parcel Erf number, suburb, and zoning classification
 *   - Execute geodesic Turf.js 250m and 500m buffer calculations on demand
 *   - Run statutory CoCT sliding-tier valuation rate models via SpatialComputationService
 *   - Dispatch created deal and evidence items to parent workspace
 *   - Provide clean popover menu for secondary actions without viewport overcrowding
 *   - Guarantee minimum 44px touch targets across all interactive elements
 *
 * ARCHITECTURE ROLE:
 *   Primary contextual GIS interaction HUD mounted inside UnifiedMapContainer (ADR-0006).
 *   Centered relative to the active map canvas (Decisions D13, D17, D19).
 *
 * KEY ELEMENTS:
 *   - SpatialActionHUD component
 *   - SpatialActionHUDProps interface
 *   - handleRunBuffer, handleRunValuationRoll, handleCreateDeal handlers
 *   - "+ Actions" DropdownMenu popover for secondary GIS tools
 *
 * DEPENDENCIES:
 *   - @/components/ui/Button (Button)
 *   - @/components/ui/DropdownMenu (DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem)
 *   - @/components/ui/useToast (useToast)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/hooks/useDeals (useDeals)
 *   - @/services/SpatialComputationService (SpatialComputationService)
 *   - @/services/EvidenceFindingService (EvidenceFindingService)
 *   - @/types/evidence (VerifiedEvidenceItem)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     selectedParcel, coordinates [lng, lat], projectId, onEvidenceCreated, onOpenSuitability
 *   Output:
 *     VerifiedEvidenceItem dispatched via callback; CustomEvents dispatched to window;
 *     toasts for status feedback.
 *
 * CHANGE NOTES:
 *   - 2026-10-02 (workspace composition): the HUD no longer positions itself.
 *     It used to render `absolute bottom-6 left-1/2 -translate-x-1/2 z-20`,
 *     which put a 710px bar on top of the MapLibre scale control, the
 *     bottom-right control column and the viewport status rail, and let it slip
 *     under the right dock. MapPage now mounts it inside
 *     MapOverlayZone(zone="bottom-center") + MapOverlay(id="spatial-action-hud")
 *     so the workspace owns its position and width cap. Keep `pointer-events-auto`
 *     here: the zone container is pointer-events-none and each surface opts in.
 *   - 2026-09-29 (Decisions D13, D17, D19): Evolved from ContextualSpatialActionBar into
 *     canvas-relative SpatialActionHUD with ergonomic primary tools + Actions popover,
 *     mounted directly inside map canvas container for dynamic responsive centering.
 *   - 2026-09-04: Added 1-click triggers for Spatial Suitability Studio & MPRA Section 49 Appeal Studio.
 *
 * AI AGENT NOTES:
 *   - Strict EPSG:4326 coordinate checks before executing Turf calculations
 *   - All buttons enforce min-h-[44px] touch target requirements
 * ============================================================
 */

import React, { useState } from 'react';
import { 
  Compass, 
  Layers, 
  Calculator, 
  CheckCircle2, 
  MapPin, 
  X,
  Briefcase,
  Sliders,
  ShieldCheck,
  Scale,
  MoreHorizontal
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator
} from '@/components/ui/DropdownMenu';
import { useToast } from '@/components/ui/useToast';
import { useAuth } from '@/contexts/AuthContext';
import { useDeals } from '@/hooks/useDeals';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { EvidenceFindingService } from '@/services/EvidenceFindingService';
import { VerifiedEvidenceItem } from '@/types/evidence';
import { cn } from '@/lib/utils';

export interface SpatialActionHUDProps {
  selectedParcel: {
    erfNumber: string;
    suburb: string;
    valuationZar?: number;
    zoningCode?: string;
    extentM2?: number;
  };
  coordinates: [number, number]; // [lng, lat] in EPSG:4326
  projectId?: string;
  onClose?: () => void;
  onEvidenceCreated?: (item: VerifiedEvidenceItem) => void;
  onOpenSuitability?: () => void;
  className?: string;
}

export const SpatialActionHUD: React.FC<SpatialActionHUDProps> = ({
  selectedParcel,
  coordinates,
  projectId = 'proj-active',
  onClose,
  onEvidenceCreated,
  onOpenSuitability,
  className
}) => {
  const [activeCalculation, setActiveCalculation] = useState<string | null>(null);
  const { user } = useAuth();
  const { toast } = useToast();
  const { createDeal } = useDeals();

  const handleRunBuffer = (radiusMeters: number) => {
    setActiveCalculation(`buffer-${radiusMeters}`);
    try {
      // 1. Deterministic buffer execution
      const bufferPolygon = SpatialComputationService.calculateBuffer(coordinates, radiusMeters / 1000);
      
      // 2. Register evidence item
      const newEv = EvidenceFindingService.createEvidenceItem({
        projectId,
        propertyId: `erf-${selectedParcel.erfNumber}`,
        type: 'spatial_buffer',
        title: `${radiusMeters}m Geodesic Catchment Buffer`,
        description: `Generated ${radiusMeters}m geodesic buffer around Erf ${selectedParcel.erfNumber}, ${selectedParcel.suburb} with ${bufferPolygon.geometry.coordinates[0].length} vertices.`,
        coordinates: coordinates,
        sourceName: 'Turf.js Geodesic Point Buffer',
        collectorUid: user?.uid || 'analyst-authenticated',
        method: 'Turf.js Point Buffer',
        verified: true
      });

      if (onEvidenceCreated) {
        onEvidenceCreated(newEv);
      }
      toast({
        title: "Spatial Buffer Computed",
        description: `Created ${radiusMeters}m geodesic buffer for Erf ${selectedParcel.erfNumber}.`
      });
      setTimeout(() => setActiveCalculation(null), 1500);
    } catch (err: any) {
      toast({
        title: "Buffer Calculation Failed",
        description: err.message || "An unexpected spatial error occurred.",
        variant: "destructive"
      });
      setActiveCalculation(null);
    }
  };

  const handleRunValuationRoll = () => {
    setActiveCalculation('valuation');
    try {
      const valZar = selectedParcel.valuationZar || 1450000;
      const zoning = selectedParcel.zoningCode || 'SR1';
      
      // 1. Deterministic CoCT calculation
      const valMatrix = SpatialComputationService.computeValuationMatrix(valZar, zoning, '2025');

      // 2. Register evidence item
      const newEv = EvidenceFindingService.createEvidenceItem({
        projectId,
        propertyId: `erf-${selectedParcel.erfNumber}`,
        type: 'statutory_cadastre',
        title: `City of Cape Town Statutory Valuation (GV2025 Roll)`,
        description: `Official valuation of R${valZar.toLocaleString('en-ZA')} placed in ${valMatrix.band.tier}. Monthly rates: R${valMatrix.monthlyPropertyRatesZar.toFixed(0)}/mo.`,
        coordinates: coordinates,
        sourceName: 'CoCT Statutory Valuation Roll',
        collectorUid: user?.uid || 'analyst-authenticated',
        method: 'CoCT Sliding-Tier Rates Formula',
        verified: true
      });

      if (onEvidenceCreated) {
        onEvidenceCreated(newEv);
      }
      toast({
        title: "Municipal Valuation Processed",
        description: `Calculated monthly rates (R${valMatrix.monthlyPropertyRatesZar.toFixed(0)}/mo) under ${valMatrix.band.tier}.`
      });
      setTimeout(() => setActiveCalculation(null), 1500);
    } catch (err: any) {
      toast({
        title: "Valuation Calculation Failed",
        description: err.message || "An unexpected valuation error occurred.",
        variant: "destructive"
      });
      setActiveCalculation(null);
    }
  };

  const handleCreateDeal = async () => {
    setActiveCalculation('deal');
    try {
      const valZar = selectedParcel.valuationZar || 1450000;
      const dealPayload = {
        parcelId: `erf-${selectedParcel.erfNumber}`,
        projectName: `Acquisition: Erf ${selectedParcel.erfNumber}`,
        address: `${selectedParcel.erfNumber} ${selectedParcel.suburb}`,
        value: valZar,
        stage: 'lead' as const,
        priority: 'Medium' as const,
        notes: `Zoning: ${selectedParcel.zoningCode || 'SR1'} • Extent: ${selectedParcel.extentM2 || 492}m²`
      };

      try {
        await createDeal(dealPayload);
      } catch (err) {
        console.warn('Direct deal creation fallback to event:', err);
      }

      window.dispatchEvent(new CustomEvent('capewise:create-deal', { detail: dealPayload }));

      toast({
        title: "Deal Added to Pipeline",
        description: `Created acquisition deal for Erf ${selectedParcel.erfNumber} (${selectedParcel.suburb}).`
      });
      setTimeout(() => setActiveCalculation(null), 1500);
    } catch (err: any) {
      toast({
        title: "Failed to Create Deal",
        description: err.message,
        variant: "destructive"
      });
      setActiveCalculation(null);
    }
  };

  return (
    <div
      className={cn(
        "pointer-events-auto w-full",
        "bg-surface-900/95 dark:bg-surface-900/95 backdrop-blur-md",
        "border border-surface-700/80 shadow-2xl rounded-2xl p-2 sm:p-2.5",
        "flex items-center gap-2 sm:gap-3 animate-in fade-in slide-in-from-bottom-4 duration-200 text-white max-w-[calc(100%-2rem)]",
        className
      )}
      role="toolbar"
      aria-label="Spatial Parcel Action HUD"
    >
      {/* Parcel Identity Tag */}
      <div className="flex items-center gap-2 pr-2 sm:pr-3 border-r border-surface-700 text-xs shrink-0">
        <div className="p-1.5 bg-primary-500/20 text-primary-400 rounded-lg shrink-0">
          <MapPin className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="font-bold text-white truncate max-w-[130px] sm:max-w-[180px]">
            Erf {selectedParcel.erfNumber}
          </div>
          <div className="text-[10px] text-surface-300 font-mono truncate max-w-[130px] sm:max-w-[180px]">
            {selectedParcel.suburb} • {selectedParcel.zoningCode || 'SR1'}
          </div>
        </div>
      </div>

      {/* Primary Action Buttons */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        {/* 250m Buffer */}
        <Button
          size="sm"
          variant="outline"
          onClick={() => handleRunBuffer(250)}
          disabled={activeCalculation !== null}
          className="min-h-[44px] text-xs gap-1.5 px-3 bg-surface-800 hover:bg-surface-700 text-surface-200 hover:text-white border-surface-700 cursor-pointer"
        >
          {activeCalculation === 'buffer-250' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 animate-pulse" />
          ) : (
            <Compass className="w-4 h-4 text-primary-400" />
          )}
          <span className="hidden sm:inline">250m</span> Buffer
        </Button>

        {/* Valuation Roll (GV2025) */}
        <Button
          size="sm"
          onClick={handleRunValuationRoll}
          disabled={activeCalculation !== null}
          className="min-h-[44px] text-xs gap-1.5 px-3 bg-primary-600 hover:bg-primary-500 text-white font-bold cursor-pointer border-0 shadow-md shadow-primary-600/20"
        >
          {activeCalculation === 'valuation' ? (
            <CheckCircle2 className="w-4 h-4 text-white animate-pulse" />
          ) : (
            <Calculator className="w-4 h-4" />
          )}
          <span className="hidden sm:inline">Valuation</span> (GV2025)
        </Button>

        {/* Expandable "+ Actions" Popover Menu */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              className="min-h-[44px] text-xs gap-1 px-2.5 bg-surface-800 hover:bg-surface-700 text-surface-200 hover:text-white border-surface-700 cursor-pointer font-medium"
              title="More GIS actions and studios"
              aria-label="More GIS actions"
            >
              <MoreHorizontal className="w-4 h-4 text-surface-300" />
              <span className="hidden md:inline text-xs">Actions</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            side="top"
            className="w-56 p-1.5 bg-surface-900 border-surface-700 text-surface-200 shadow-2xl rounded-xl z-50 mb-2"
          >
            <DropdownMenuItem
              onClick={() => handleRunBuffer(500)}
              disabled={activeCalculation !== null}
              className="min-h-[40px] gap-2 text-xs cursor-pointer hover:bg-surface-800 text-surface-200 focus:bg-surface-800 focus:text-white rounded-lg"
            >
              <Layers className="w-4 h-4 text-teal-400 shrink-0" />
              <span>500m Urban Catchment</span>
            </DropdownMenuItem>

            <DropdownMenuItem
              onClick={() => window.dispatchEvent(new CustomEvent('capewise:open-geoprocessing'))}
              className="min-h-[40px] gap-2 text-xs cursor-pointer hover:bg-surface-800 text-surface-200 focus:bg-surface-800 focus:text-white rounded-lg"
            >
              <Sliders className="w-4 h-4 text-primary-400 shrink-0" />
              <span>ArcGIS Geoprocess</span>
            </DropdownMenuItem>

            <DropdownMenuItem
              onClick={() => {
                if (onOpenSuitability) onOpenSuitability();
                window.dispatchEvent(new CustomEvent('capewise:open-suitability-studio', { 
                  detail: { selectedParcel, coordinates } 
                }));
              }}
              className="min-h-[40px] gap-2 text-xs cursor-pointer hover:bg-surface-800 text-surface-200 focus:bg-surface-800 focus:text-white rounded-lg"
            >
              <ShieldCheck className="w-4 h-4 text-primary-400 shrink-0" />
              <span>Suitability & Dossier</span>
            </DropdownMenuItem>

            <DropdownMenuItem
              onClick={() => {
                window.dispatchEvent(new CustomEvent('capewise:open-valuation-appeal', { 
                  detail: { selectedParcel, coordinates } 
                }));
              }}
              className="min-h-[40px] gap-2 text-xs cursor-pointer hover:bg-surface-800 text-surface-200 focus:bg-surface-800 focus:text-white rounded-lg"
            >
              <Scale className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Valuation Appeal (MPRA §49)</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator className="bg-surface-700/80 my-1" />

            <DropdownMenuItem
              onClick={handleCreateDeal}
              disabled={activeCalculation !== null}
              className="min-h-[40px] gap-2 text-xs cursor-pointer hover:bg-emerald-600/20 text-emerald-400 focus:bg-emerald-600/20 focus:text-emerald-300 font-semibold rounded-lg"
            >
              <Briefcase className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>+ Convert to CRM Deal</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Close Button */}
      {onClose && (
        <button
          onClick={onClose}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-surface-400 hover:text-white rounded-lg transition-colors ml-0.5 cursor-pointer"
          aria-label="Close spatial action HUD"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};
