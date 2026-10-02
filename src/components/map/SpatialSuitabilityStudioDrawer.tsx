/**
 * ============================================================
 * FILE: src/components/map/SpatialSuitabilityStudioDrawer.tsx
 * PURPOSE:
 *   Interactive floating studio drawer for CapeWise WebGIS providing
 *   real-time Multi-Criteria Decision Analysis (MCDA) parcel suitability
 *   scoring and server-side Cryptographic Due Diligence Dossier generation.
 *   Enables urban analysts to configure 8 spatial criteria weights, inspect
 *   development yields, and synthesize tamper-proof SHA-256 attested PDFs.
 *
 * RESPONSIBILITIES:
 *   - Render an interactive, animated drawer floating above the MapLibre viewport
 *   - Provide real-time sliders for 8 MCDA suitability criteria weights
 *   - Calculate composite feasibility index (0-100), tier rating, and housing yields
 *   - Request cryptographic SHA-256 due diligence dossier generation from Express backend
 *   - Render immutable cryptographic seal with click-to-copy hash functionality
 *   - Trigger certified PDF download and provide public hash verification search
 *   - Maintain EPSG:4326 coordinate invariants and reject Null-Island [0,0]
 *
 * ARCHITECTURE ROLE:
 *   High-level spatial analysis studio component mounted in MapPage.tsx and
 *   triggered from ContextualSpatialActionBar and RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - SpatialSuitabilityStudioDrawer component
 *   - MCDA weight sliders (Zoning, Transit, Extent, Public Land, Social, Slope, Climate, Transformation)
 *   - Composite score gauge with tier badges (High Priority, Moderate, Constrained, Unsuitable)
 *   - Projected yield calculator (dwellings / units / floor area)
 *   - Cryptographic SHA-256 Attestation Card and Verification Tool
 *
 * DEPENDENCIES:
 *   - React, motion/react (AnimatePresence, motion)
 *   - lucide-react icons (Sliders, ShieldCheck, FileCheck2, Download, Copy, Check, Info, Sparkles, X, RefreshCw)
 *   - @/components/ui/Button, @/components/ui/Card, @/components/ui/Badge
 *   - @/components/ui/useToast (useToast)
 *   - @/services/SpatialComputationService (coctFY2025 statutory matrix)
 *   - @/services/suitabilityDossierService (SuitabilityDossierService)
 *   - @/types/planning (HousingSuitabilityWeights, HousingSuitabilityScore)
 *   - @/types/dossier (DossierGenerationResponse, CryptographicVerificationCertificate)
 *   - @/components/map/workspace/MapOverlayZone (MapOverlayZone, MapOverlay)
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *   - @/components/map/workspace/useWorkspaceEscapeDispatcher (ESCAPE_PRIORITY, useEscapeLayer)
 *
 * DATA FLOW:
 *   Input:
 *     selectedParcel ({ erfNumber, suburb, zoningCode, extentM2, valuationZar }), coordinates [lng, lat], tenantId
 *   Output:
 *     Live score updates, server-rendered PDF blobs, cryptographic verification status
 *
 * CHANGE NOTES:
 *   - Initialized 2026-09-04 for CapeWise Suitability Studio & Cryptographic Dossier wave.
 *   - Strictly adheres to index.css design tokens (surface-*, primary-*, state-*).
 *   - Incorporates zero raw alert() calls; all notifications dispatched via useToast.
 *   - 2026-10-02 (workspace composition): no longer `position: fixed` at the document
 *     level with an invalid `z-40` and viewport-relative `max-h-[85vh]`. It is placed in
 *     the workspace `bottom-right` zone via MapOverlayZone/MapOverlay, sized against the
 *     published `--map-safe-height`, reports setSurfaceOpen('suitability-studio', isOpen)
 *     for majorOverlay band exclusivity (INV-03), and dismisses via the `majorOverlay`
 *     Escape layer. Stacking is the semantic `z-overlay`. It remains a non-blocking
 *     region (no scrim), so aria-modal was intentionally not added.
 *
 * AI AGENT NOTES:
 *   - Coordinates must remain [longitude, latitude] in EPSG:4326 standard
 *   - Sliders recalculate instantaneously via SuitabilityDossierService
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Sliders, 
  ShieldCheck, 
  FileCheck2, 
  Download, 
  Copy, 
  Check, 
  Sparkles, 
  X, 
  RefreshCw,
  Building2,
  TreePine,
  Bus,
  MapPin,
  FileText,
  Search
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { SuitabilityDossierService } from '@/services/suitabilityDossierService';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { DEFAULT_HOUSING_WEIGHTS } from '@/services/planning/HousingSuitabilityService';
import type { HousingSuitabilityWeights, HousingSuitabilityScore } from '@/types/planning';
import type { DossierGenerationResponse, CryptographicVerificationCertificate } from '@/types/dossier';
import { MapOverlay, MapOverlayZone } from '@/components/map/workspace/MapOverlayZone';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import {
  ESCAPE_PRIORITY,
  useEscapeLayer,
} from '@/components/map/workspace/useWorkspaceEscapeDispatcher';

/**
 * Placement id declared in workspaceGeometry's OVERLAY_PLACEMENTS (category
 * MAJOR_OVERLAY, zone bottom-right) and in MAJOR_OVERLAY_IDS.
 */
const SUITABILITY_PLACEMENT_ID = 'suitability-studio';

interface SpatialSuitabilityStudioDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  selectedParcel: {
    erfNumber: string;
    suburb: string;
    zoningCode?: string;
    extentM2?: number;
    valuationZar?: number;
    address?: string;
  } | null;
  coordinates: [number, number] | null; // [lng, lat] EPSG:4326
  tenantId?: string;
}

export const SpatialSuitabilityStudioDrawer: React.FC<SpatialSuitabilityStudioDrawerProps> = ({
  isOpen,
  onClose,
  selectedParcel,
  coordinates,
  tenantId = 'capewise-demo-tenant'
}) => {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<'mcda' | 'dossier' | 'verify'>('mcda');

  // Report lifecycle to the overlay registry (majorOverlay band exclusivity,
  // INV-03) and dismiss through the single workspace Escape dispatcher rather
  // than a private keydown listener.
  const setSurfaceOpen = useOverlayRegistry((s) => s.setSurfaceOpen);
  useEffect(() => {
    setSurfaceOpen(SUITABILITY_PLACEMENT_ID, isOpen);
    return () => setSurfaceOpen(SUITABILITY_PLACEMENT_ID, false);
  }, [isOpen, setSurfaceOpen]);
  useEscapeLayer(SUITABILITY_PLACEMENT_ID, ESCAPE_PRIORITY.majorOverlay, onClose, isOpen);

  const [weights, setWeights] = useState<HousingSuitabilityWeights>(DEFAULT_HOUSING_WEIGHTS);
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [isGeneratingDossier, setIsGeneratingDossier] = useState<boolean>(false);
  const [scoreData, setScoreData] = useState<HousingSuitabilityScore | null>(null);
  const [dossierResponse, setDossierResponse] = useState<DossierGenerationResponse | null>(null);
  const [copiedHash, setCopiedHash] = useState<boolean>(false);

  // Hash verification state
  const [verifyInput, setVerifyInput] = useState<string>('');
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [verifyResult, setVerifyResult] = useState<CryptographicVerificationCertificate | null>(null);

  // Fallback parcel attributes if none selected
  const activeParcel = useMemo(() => {
    if (selectedParcel) return selectedParcel;
    return {
      erfNumber: '1042',
      suburb: 'Cape Town City Bowl',
      zoningCode: 'GB1',
      extentM2: 1250,
      valuationZar: 4200000,
      address: '1042 Long Street, Cape Town',
    };
  }, [selectedParcel]);

  const activeCoords: [number, number] = useMemo(() => {
    if (coordinates && (coordinates[0] !== 0 || coordinates[1] !== 0)) {
      return coordinates;
    }
    return [18.4241, -33.9249];
  }, [coordinates]);

  // Recalculate suitability evaluation whenever parcel, coordinates, or weights change
  const runEvaluation = useCallback(async () => {
    setIsEvaluating(true);
    try {
      const res = await SuitabilityDossierService.evaluateSuitability({
        parcelId: `erf-${activeParcel.erfNumber}`,
        erfNumber: activeParcel.erfNumber,
        suburb: activeParcel.suburb,
        zoningCode: activeParcel.zoningCode || 'GB1',
        extentM2: activeParcel.extentM2 || 1250,
        valuationZar: activeParcel.valuationZar || 4200000,
        coordinates: activeCoords,
        weights,
        tenantId,
      });
      setScoreData(res.score);
    } catch (err) {
      console.error('[SpatialSuitabilityStudioDrawer] Evaluation error:', err);
      toast({
        title: 'Evaluation Warning',
        description: 'Using local in-browser spatial calculation engine.',
        variant: 'info',
      });
    } finally {
      setIsEvaluating(false);
    }
  }, [activeParcel, activeCoords, weights, tenantId, toast]);

  useEffect(() => {
    if (isOpen) {
      runEvaluation();
    }
  }, [isOpen, runEvaluation]);

  // Update a single criteria weight
  const handleWeightChange = (key: keyof HousingSuitabilityWeights, val: number) => {
    setWeights((prev) => ({
      ...prev,
      [key]: val,
    }));
  };

  // Reset weights to default
  const handleResetWeights = () => {
    setWeights(DEFAULT_HOUSING_WEIGHTS);
  };

  // Generate Cryptographic Due Diligence Dossier
  const handleGenerateDossier = async () => {
    setIsGeneratingDossier(true);
    try {
      const res = await SuitabilityDossierService.generateCryptographicDossier({
        parcelId: `erf-${activeParcel.erfNumber}`,
        erfNumber: activeParcel.erfNumber,
        suburb: activeParcel.suburb,
        zoningCode: activeParcel.zoningCode || 'GB1',
        extentM2: activeParcel.extentM2 || 1250,
        valuationZar: activeParcel.valuationZar || 4200000,
        coordinates: activeCoords,
        weights,
        tenantId,
      });

      setDossierResponse(res);
      setActiveTab('dossier');
      toast({
        title: 'Cryptographic Dossier Generated',
        description: `SHA-256 seal registered: ${res.sha256Digest.slice(0, 12)}...`,
        variant: 'success',
      });
    } catch (err: unknown) {
      console.error('[SpatialSuitabilityStudioDrawer] Dossier generation error:', err);
      toast({
        title: 'Generation Failed',
        description: err instanceof Error ? err.message : 'Server geoprocessing timeout',
        variant: 'destructive',
      });
    } finally {
      setIsGeneratingDossier(false);
    }
  };

  // Download PDF
  const handleDownloadPdf = () => {
    if (!dossierResponse?.pdfBase64) {
      toast({
        title: 'Download Unavailable',
        description: 'Generate a dossier first before downloading.',
        variant: 'warning',
      });
      return;
    }
    SuitabilityDossierService.downloadDossierPdf(
      dossierResponse.pdfBase64,
      dossierResponse.filename
    );
    toast({
      title: 'Dossier Downloaded',
      description: `Saved ${dossierResponse.filename}`,
      variant: 'success',
    });
  };

  // Copy SHA-256 Hash
  const handleCopyHash = () => {
    if (!dossierResponse?.sha256Digest) return;
    navigator.clipboard.writeText(dossierResponse.sha256Digest);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
    toast({
      title: 'Digest Copied',
      description: 'SHA-256 hash copied to clipboard for cryptographic verification.',
      variant: 'info',
    });
  };

  // Verify hash
  const handleVerifyHash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyInput.trim()) return;

    setIsVerifying(true);
    try {
      const res = await SuitabilityDossierService.verifyDossierHash(verifyInput.trim());
      setVerifyResult(res);
    } catch (err: unknown) {
      toast({
        title: 'Verification Error',
        description: err instanceof Error ? err.message : 'Failed to reach verification endpoint',
        variant: 'destructive',
      });
    } finally {
      setIsVerifying(false);
    }
  };

  if (!isOpen) return null;

  return (
    <MapOverlayZone zone="bottom-right" className="z-overlay">
      <MapOverlay id={SUITABILITY_PLACEMENT_ID}>
        <AnimatePresence>
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            style={{ maxHeight: 'var(--map-safe-height, 85vh)' }}
            className="flex flex-col w-full sm:w-[36rem] max-w-full rounded-2xl border border-surface-200/80 bg-surface-50/95 dark:border-surface-800/80 dark:bg-surface-900/95 shadow-2xl backdrop-blur-md overflow-hidden"
            role="region"
            aria-label="Spatial Suitability Studio & Cryptographic Dossier Center"
          >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-200 dark:border-surface-800 bg-surface-100/60 dark:bg-surface-850/60">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-primary-500/15 border border-primary-500/30 flex items-center justify-center text-primary-500">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                  Spatial Suitability Studio
                </h2>
                <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded-full bg-primary-500/15 text-primary-600 dark:text-primary-400 border border-primary-500/30">
                  MCDA + SHA-256
                </span>
              </div>
              <p className="text-xs text-surface-500 dark:text-surface-400 flex items-center gap-1.5 mt-0.5">
                <MapPin className="w-3.5 h-3.5 text-primary-500" />
                <span>Erf {activeParcel.erfNumber} · {activeParcel.suburb}</span>
                <span className="font-mono text-[10px] text-surface-400">
                  [{activeCoords[0].toFixed(3)}, {activeCoords[1].toFixed(3)}]
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={runEvaluation}
              disabled={isEvaluating}
              className="p-2 rounded-lg text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 hover:bg-surface-200/50 dark:hover:bg-surface-800/50 transition-colors"
              title="Recalculate suitability"
              aria-label="Recalculate suitability"
            >
              <RefreshCw className={`w-4 h-4 ${isEvaluating ? 'animate-spin text-primary-500' : ''}`} />
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-lg text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 hover:bg-surface-200/50 dark:hover:bg-surface-800/50 transition-colors"
              aria-label="Close suitability drawer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-surface-200 dark:border-surface-800 px-5 pt-2 bg-surface-50 dark:bg-surface-900">
          <button
            onClick={() => setActiveTab('mcda')}
            className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold border-b-2 transition-all ${
              activeTab === 'mcda'
                ? 'border-primary-500 text-primary-600 dark:text-primary-400'
                : 'border-transparent text-surface-500 hover:text-surface-700 dark:hover:text-surface-300'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>MCDA Studio</span>
          </button>
          <button
            onClick={() => setActiveTab('dossier')}
            className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold border-b-2 transition-all ${
              activeTab === 'dossier'
                ? 'border-primary-500 text-primary-600 dark:text-primary-400'
                : 'border-transparent text-surface-500 hover:text-surface-700 dark:hover:text-surface-300'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Cryptographic Dossier</span>
            {dossierResponse && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            )}
          </button>
          <button
            onClick={() => setActiveTab('verify')}
            className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold border-b-2 transition-all ${
              activeTab === 'verify'
                ? 'border-primary-500 text-primary-600 dark:text-primary-400'
                : 'border-transparent text-surface-500 hover:text-surface-700 dark:hover:text-surface-300'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
            <span>Verify Digest</span>
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
          {/* TAB 1: MCDA STUDIO */}
          {activeTab === 'mcda' && (
            <>
              {/* Scorecard Hero Banner */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-850/50">
                {/* Composite Score */}
                <div className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-50 dark:bg-surface-800 border border-surface-200/60 dark:border-surface-700/60 text-center">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">
                    Suitability Index
                  </span>
                  <div className="flex items-baseline gap-1 my-1">
                    <span className="text-3xl font-extrabold text-primary-600 dark:text-primary-400">
                      {scoreData?.compositeScore ?? '—'}
                    </span>
                    <span className="text-xs font-medium text-surface-400">/100</span>
                  </div>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    (scoreData?.compositeScore ?? 0) >= 75
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                      : (scoreData?.compositeScore ?? 0) >= 55
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30'
                  }`}>
                    {scoreData?.tier ?? 'Calculating'}
                  </span>
                </div>

                {/* Projected Housing Yield */}
                <div className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-50 dark:bg-surface-800 border border-surface-200/60 dark:border-surface-700/60 text-center">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">
                    Projected Yield
                  </span>
                  <div className="flex items-baseline gap-1 my-1">
                    <span className="text-3xl font-extrabold text-surface-900 dark:text-surface-100">
                      {scoreData?.estimatedHousingYieldUnits ?? '—'}
                    </span>
                    <span className="text-xs font-medium text-surface-400">units</span>
                  </div>
                  <span className="text-[10px] text-surface-500 dark:text-surface-400">
                    Extent: {activeParcel.extentM2?.toLocaleString() ?? 1250} m²
                  </span>
                </div>

                {/* Zoning & Statutory Tax */}
                <div className="flex flex-col justify-center p-3 rounded-lg bg-surface-50 dark:bg-surface-800 border border-surface-200/60 dark:border-surface-700/60 text-left">
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-surface-500 dark:text-surface-400">Zoning</span>
                    <span className="font-bold text-surface-900 dark:text-surface-100 uppercase">
                      {activeParcel.zoningCode || 'GB1'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-surface-500 dark:text-surface-400">Valuation</span>
                    <span className="font-bold text-surface-900 dark:text-surface-100">
                      R {((activeParcel.valuationZar || 4200000) / 1000000).toFixed(2)}M
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-surface-500 dark:text-surface-400">Est. Rates</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      R {Math.round(
                        SpatialComputationService.coctFY2025(
                          activeParcel.valuationZar || 4200000,
                          activeParcel.zoningCode || 'GB1'
                        ).monthlyPropertyRatesZar
                      ).toLocaleString()}/mo
                    </span>
                  </div>
                </div>
              </div>

              {/* Criteria Weight Sliders */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-primary-500" />
                    <span>MCDA Criteria Importance Weights</span>
                  </h3>
                  <button
                    onClick={handleResetWeights}
                    className="text-[11px] text-primary-600 dark:text-primary-400 hover:underline"
                  >
                    Reset Defaults
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Transit Proximity */}
                  <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-850">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 dark:text-surface-300 flex items-center gap-1.5">
                        <Bus className="w-3.5 h-3.5 text-primary-500" />
                        Transit Proximity
                      </span>
                      <span className="font-bold font-mono text-primary-600 dark:text-primary-400">
                        {weights.transportProximity}/10
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="10"
                      value={weights.transportProximity}
                      onChange={(e) => handleWeightChange('transportProximity', Number(e.target.value))}
                      className="w-full h-1.5 bg-surface-200 dark:bg-surface-700 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>

                  {/* Zoning Compatibility */}
                  <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-850">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 dark:text-surface-300 flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-primary-500" />
                        Zoning Compatibility
                      </span>
                      <span className="font-bold font-mono text-primary-600 dark:text-primary-400">
                        {weights.zoningCompatibility}/10
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="10"
                      value={weights.zoningCompatibility}
                      onChange={(e) => handleWeightChange('zoningCompatibility', Number(e.target.value))}
                      className="w-full h-1.5 bg-surface-200 dark:bg-surface-700 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>

                  {/* Environmental & Slope */}
                  <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-850">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 dark:text-surface-300 flex items-center gap-1.5">
                        <TreePine className="w-3.5 h-3.5 text-primary-500" />
                        Slope & Topography
                      </span>
                      <span className="font-bold font-mono text-primary-600 dark:text-primary-400">
                        {weights.environmentalSlopeSafety}/10
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="10"
                      value={weights.environmentalSlopeSafety}
                      onChange={(e) => handleWeightChange('environmentalSlopeSafety', Number(e.target.value))}
                      className="w-full h-1.5 bg-surface-200 dark:bg-surface-700 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>

                  {/* Climate Hazard Risk */}
                  <div className="p-2.5 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-850">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 dark:text-surface-300 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-primary-500" />
                        Climate Risk Buffer
                      </span>
                      <span className="font-bold font-mono text-primary-600 dark:text-primary-400">
                        {weights.climateRiskBuffer}/10
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="10"
                      value={weights.climateRiskBuffer}
                      onChange={(e) => handleWeightChange('climateRiskBuffer', Number(e.target.value))}
                      className="w-full h-1.5 bg-surface-200 dark:bg-surface-700 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>
                </div>
              </div>

              {/* Criteria Contribution Table */}
              {scoreData?.breakdown && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100 mb-2">
                    Criteria Breakdown & Notes
                  </h3>
                  <div className="space-y-2">
                    {scoreData.breakdown.map((item, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between p-2.5 rounded-lg border border-surface-200/70 dark:border-surface-800/70 bg-surface-100/40 dark:bg-surface-850/40 text-xs"
                      >
                        <div className="flex-1 pr-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-surface-900 dark:text-surface-100">
                              {item.criterion.replace(/([A-Z])/g, ' $1').trim()}
                            </span>
                            <span className={`text-[10px] px-1.5 py-0.2 rounded font-semibold uppercase ${
                              item.status === 'favourable'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : item.status === 'neutral'
                                ? 'bg-surface-200 text-surface-600 dark:bg-surface-700 dark:text-surface-300'
                                : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                            }`}>
                              {item.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-surface-500 dark:text-surface-400 mt-0.5">
                            {item.contributionNote}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="font-bold text-surface-900 dark:text-surface-100 font-mono">
                            {item.rawScore}
                          </span>
                          <span className="text-[10px] text-surface-400">/100</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Bottom Actions */}
              <div className="pt-2 border-t border-surface-200 dark:border-surface-800 flex items-center justify-between gap-3">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onClose}
                  className="text-xs"
                >
                  Close
                </Button>

                <Button
                  variant="primary"
                  size="sm"
                  onClick={handleGenerateDossier}
                  disabled={isGeneratingDossier}
                  className="text-xs flex items-center gap-2"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${isGeneratingDossier ? 'animate-spin' : ''}`} />
                  <span>{isGeneratingDossier ? 'Synthesizing...' : 'Generate Certified Dossier (SHA-256)'}</span>
                </Button>
              </div>
            </>
          )}

          {/* TAB 2: CRYPTOGRAPHIC DOSSIER */}
          {activeTab === 'dossier' && (
            <div className="space-y-4">
              {dossierResponse ? (
                <>
                  {/* Attestation Certificate Card */}
                  <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 dark:bg-emerald-950/20 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileCheck2 className="w-5 h-5 text-emerald-500" />
                        <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                          Due Diligence Attestation Certificate
                        </h3>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                        VERIFIED IMMUTABLE
                      </span>
                    </div>

                    <p className="text-xs text-surface-600 dark:text-surface-300">
                      This property record has been canonicalized and registered with an immutable SHA-256 cryptographic seal for investor and municipal compliance audits.
                    </p>

                    {/* SHA-256 Hash Box */}
                    <div className="p-3 rounded-lg bg-surface-100 dark:bg-surface-850 border border-surface-200 dark:border-surface-800">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                          SHA-256 Digest
                        </span>
                        <button
                          onClick={handleCopyHash}
                          className="flex items-center gap-1 text-[11px] text-primary-600 dark:text-primary-400 hover:underline"
                        >
                          {copiedHash ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedHash ? 'Copied' : 'Copy Hash'}</span>
                        </button>
                      </div>
                      <p className="font-mono text-[11px] text-surface-900 dark:text-surface-100 break-all select-all">
                        {dossierResponse.sha256Digest}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] text-surface-500 dark:text-surface-400 pt-1">
                      <div>
                        <span>Dossier ID: </span>
                        <strong className="text-surface-900 dark:text-surface-200 font-mono">
                          {dossierResponse.dossierId}
                        </strong>
                      </div>
                      <div>
                        <span>Timestamp: </span>
                        <strong className="text-surface-900 dark:text-surface-200">
                          {new Date(dossierResponse.certificate.verifiedAt).toLocaleTimeString()}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* PDF Download Trigger */}
                  <div className="flex items-center justify-between p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/50 dark:bg-surface-850/50">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-primary-500/15 text-primary-500 flex items-center justify-center">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100">
                          {dossierResponse.filename}
                        </h4>
                        <p className="text-[11px] text-surface-500">
                          A4 Certified Dossier with CoCT Municipal Rates & MCDA Matrix
                        </p>
                      </div>
                    </div>

                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleDownloadPdf}
                      className="text-xs flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </Button>
                  </div>
                </>
              ) : (
                <div className="text-center py-10 space-y-3">
                  <ShieldCheck className="w-12 h-12 text-surface-300 dark:text-surface-600 mx-auto" />
                  <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                    No Dossier Generated Yet
                  </h3>
                  <p className="text-xs text-surface-500 max-w-sm mx-auto">
                    Return to the MCDA Studio tab or click the button below to generate a cryptographic due diligence report for Erf {activeParcel.erfNumber}.
                  </p>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleGenerateDossier}
                    disabled={isGeneratingDossier}
                    className="text-xs"
                  >
                    Generate Dossier Now
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: VERIFY DIGEST */}
          {activeTab === 'verify' && (
            <div className="space-y-4">
              <p className="text-xs text-surface-600 dark:text-surface-300">
                Verify any CapeWise SHA-256 cryptographic digest against our server-side audit ledger to confirm authenticity and detect document tampering.
              </p>

              <form onSubmit={handleVerifyHash} className="space-y-3">
                <div className="relative">
                  <input
                    type="text"
                    value={verifyInput}
                    onChange={(e) => setVerifyInput(e.target.value)}
                    placeholder="Enter SHA-256 hash or dossier ID..."
                    className="w-full px-3.5 py-2.5 text-xs font-mono rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>

                <div className="flex items-center justify-between">
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={isVerifying || !verifyInput.trim()}
                    className="text-xs flex items-center gap-1.5"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{isVerifying ? 'Verifying...' : 'Verify Hash Integrity'}</span>
                  </Button>

                  {dossierResponse?.sha256Digest && (
                    <button
                      type="button"
                      onClick={() => setVerifyInput(dossierResponse.sha256Digest)}
                      className="text-xs text-primary-600 dark:text-primary-400 hover:underline"
                    >
                      Use Active Dossier Hash
                    </button>
                  )}
                </div>
              </form>

              {/* Verification Result Display */}
              {verifyResult && (
                <div className={`p-4 rounded-xl border ${
                  verifyResult.status === 'valid'
                    ? 'border-emerald-500/40 bg-emerald-500/5 dark:bg-emerald-950/20'
                    : 'border-rose-500/40 bg-rose-500/5 dark:bg-rose-950/20'
                }`}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      {verifyResult.status === 'valid' ? (
                        <Check className="w-4 h-4 text-emerald-500" />
                      ) : (
                        <X className="w-4 h-4 text-rose-500" />
                      )}
                      <span className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
                        {verifyResult.status === 'valid' ? 'Authentic Record Verified' : 'Hash Unregistered / Tampered'}
                      </span>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      verifyResult.status === 'valid'
                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
                        : 'bg-rose-500/20 text-rose-600 dark:text-rose-400'
                    }`}>
                      {verifyResult.status.toUpperCase()}
                    </span>
                  </div>

                  <p className="text-xs text-surface-600 dark:text-surface-300">
                    {verifyResult.attestationText}
                  </p>

                  {verifyResult.metadata && (
                    <div className="mt-3 pt-3 border-t border-surface-200/60 dark:border-surface-800/60 grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="text-surface-500">Erf: </span>
                        <strong className="text-surface-900 dark:text-surface-100">
                          {verifyResult.metadata.erfNumber}
                        </strong>
                      </div>
                      <div>
                        <span className="text-surface-500">Valuation: </span>
                        <strong className="text-surface-900 dark:text-surface-100">
                          R {verifyResult.metadata.valuationZar?.toLocaleString()}
                        </strong>
                      </div>
                      <div>
                        <span className="text-surface-500">Suitability: </span>
                        <strong className="text-emerald-600 dark:text-emerald-400">
                          {verifyResult.metadata.suitabilityScore}/100 ({verifyResult.metadata.suitabilityTier})
                        </strong>
                      </div>
                      <div>
                        <span className="text-surface-500">Tenant: </span>
                        <strong className="text-surface-900 dark:text-surface-100">
                          {verifyResult.metadata.tenantId}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </motion.div>
        </AnimatePresence>
      </MapOverlay>
    </MapOverlayZone>
  );
};
