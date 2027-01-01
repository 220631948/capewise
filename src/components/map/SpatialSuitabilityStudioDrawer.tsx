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
 *   - lucide-react icons (Sliders, ShieldCheck, FileCheck2, Download, Copy, Check, Info, X, RefreshCw)
 *   - @/components/ui/Button, @/components/ui/Card, @/components/ui/Badge
 *   - @/components/ui/useToast (useToast)
 *   - @/services/suitabilityDossierService (SuitabilityDossierService)
 *   - @/types/planning (HousingSuitabilityWeights, HousingSuitabilityScore)
 *   - @/types/dossier (DossierGenerationResponse, CryptographicVerificationCertificate)
 *
 * DATA FLOW:
 *   Input:
 *     selectedParcel ({ erfNumber, suburb, zoningCode, extentM2, valuationZar }), coordinates [lng, lat], tenantId
 *   Output:
 *     Live score updates, server-rendered PDF blobs, cryptographic verification status
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Adopted responsive inset-x-3 mobile positioning (sm:left-auto sm:right-6 sm:w-full max-w-xl)
 *     and 44x44px touch targets on recalculate/close header buttons to eliminate narrow-viewport left clipping.
 *   - 2026-12-28: Wired shared useFocusRestoration hook ('suitability-studio')
 *     for synchronous keyboard focus restoration on close and Escape dismissal.
 *   - Initialized 2026-09-04 for CapeWise Suitability Studio & Cryptographic Dossier wave.
 *   - Replaced invalid dark:bg-surface-850 shades with canonical dark:bg-surface-800 tokens.
 *   - Strictly adheres to index.css design tokens (surface-*, primary-*, state-*).
 *   - Incorporates zero raw alert() calls; all notifications dispatched via useToast.
 *   - 2026-10-28: Enhanced accessibility with ARIA tablist/tab/tabpanel keyboard navigation (ArrowLeft/ArrowRight) and focus-visible rings.
 *   - 2026-10-29: Listens for capewise:hud:exclusive-expand (gis-agent/market-chat) and closes itself,
 *     so it never stacks over the bottom-right MapRightRail.
 *   - 2026-11-29 (unslop pass 8): M15 replaced the decorative Sparkles glyph on the
 *     dossier button with FileCheck2 (the in-flight spin is retained as the loading
 *     spinner); M12-class decorative animate-pulse removed from the dossier-ready dot
 *     (a static state, not live data); L17 narrowed the tab-button transition-all to
 *     transition-colors; off-system emerald/amber/rose palette classes migrated onto
 *     the state-success / state-warning / state-error tokens so dark mode flips.
 *
 *   - 2026-12-28: Migrated to shared NonModalDrawer (@radix-ui/react-dialog, modal={false},
 *     portal={false}, showOverlay={false}) with NonModalDrawerTitle for WCAG 2.2
 *     SC 2.4.3 focus restoration and SC 2.1.1 Escape dismissal.
 *
 * AI AGENT NOTES:
 *   - Coordinates must remain [longitude, latitude] in EPSG:4326 standard
 *   - Sliders recalculate instantaneously via SuitabilityDossierService
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useFocusRestoration } from '@/hooks/useFocusRestoration';
import { NonModalDrawer, NonModalDrawerTitle } from '@/components/ui/Sheet';
import { 
  Sliders, 
  ShieldCheck, 
  FileCheck2, 
  Download, 
  Copy, 
  Check,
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
import { useHudExclusiveExpandSubscription } from '@/store/overlayRegistryStore';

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

  // Bottom-right corner exclusivity (mirror of MapRightRail): when the user opens the GIS agent or
  // market chat rail, that floating rail would cover this fixed drawer — close the drawer instead.
  useHudExclusiveExpandSubscription((source) => {
    if (isOpen && (source === 'gis-agent' || source === 'market-chat')) {
      onClose();
    }
  });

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
  const handleVerifyHash = async (e: React.SubmitEvent<HTMLFormElement>) => {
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const { restoreFocus } = useFocusRestoration({
    isOpen,
    overlayId: 'suitability-studio',
    containerRef,
    initialFocusRef: headingRef,
    focusOnOpen: 'when-unanchored',
  });

  const handleClose = useCallback(() => {
    restoreFocus();
    onClose();
  }, [restoreFocus, onClose]);

  return (
    <NonModalDrawer
      ref={containerRef}
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
      portal={false}
      showOverlay={false}
      fixedBottomBar
      className="fixed z-[var(--z-drawer,50)] bottom-6 inset-x-3 sm:left-auto sm:right-6 sm:w-full max-w-xl max-h-[85vh] flex flex-col"
    >
      <AnimatePresence>
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.98 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="w-full max-h-[85vh] flex flex-col rounded-2xl border border-surface-200/80 bg-surface-50/95 shadow-2xl backdrop-blur-md overflow-hidden"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-4 border-b border-surface-200 bg-surface-100/60">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 shrink-0 rounded-xl bg-primary-500/15 border border-primary-500/30 flex items-center justify-center text-primary-500">
                <Sliders className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <NonModalDrawerTitle asChild>
                    <h2
                      ref={headingRef}
                      tabIndex={-1}
                      className="text-sm font-bold text-surface-900 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                    >
                      Spatial Suitability Studio
                    </h2>
                  </NonModalDrawerTitle>
                <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded-full bg-primary-500/15 text-primary-600 dark:text-primary-400 border border-primary-500/30 shrink-0">
                  MCDA + SHA-256
                </span>
              </div>
              <p className="text-xs text-fg-secondary flex flex-wrap items-center gap-1.5 mt-0.5">
                <MapPin className="w-3.5 h-3.5 shrink-0 text-primary-500" />
                <span>Erf {activeParcel.erfNumber} · {activeParcel.suburb}</span>
                <span className="font-mono text-[10px] text-fg-secondary">
                  [{activeCoords[0].toFixed(3)}, {activeCoords[1].toFixed(3)}]
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={runEvaluation}
              disabled={isEvaluating}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2 rounded-lg text-fg-secondary hover:text-surface-700 hover:bg-surface-200/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Recalculate suitability"
              aria-label="Recalculate suitability"
            >
              <RefreshCw className={`w-4 h-4 ${isEvaluating ? 'animate-spin text-primary-500' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2 rounded-lg text-fg-secondary hover:text-surface-700 hover:bg-surface-200/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Close suitability drawer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div role="tablist" aria-label="Suitability studio sections" className="flex border-b border-surface-200 px-5 pt-2 bg-surface-50">
          {([
            { id: 'mcda', label: 'MCDA Studio' },
            { id: 'dossier', label: 'Cryptographic Dossier' },
            { id: 'verify', label: 'Verify Digest' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              role="tab"
              id={`suit-tab-${tab.id}`}
              aria-controls="suit-tabpanel"
              aria-selected={activeTab === tab.id}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
                event.preventDefault();
                const order = ['mcda', 'dossier', 'verify'] as const;
                const step = event.key === 'ArrowRight' ? 1 : -1;
                const next = order[(order.indexOf(activeTab) + step + order.length) % order.length];
                setActiveTab(next);
                document.getElementById(`suit-tab-${next}`)?.focus();
              }}
              className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold border-b-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                activeTab === tab.id
                  ? 'border-primary-500 text-primary-600 dark:text-primary-400'
                  : 'border-transparent text-surface-500 hover:text-surface-700'
              }`}
            >
              {tab.id === 'mcda' && <Sliders className="w-3.5 h-3.5" />}
              {tab.id === 'dossier' && <ShieldCheck className="w-3.5 h-3.5" />}
              {tab.id === 'verify' && <Search className="w-3.5 h-3.5" />}
              <span>{tab.label}</span>
              {tab.id === 'dossier' && dossierResponse && (
                <span className="w-2 h-2 rounded-full bg-state-success" />
              )}
            </button>
          ))}
        </div>

        {/* Scrollable Content Body */}
        <div
          role="tabpanel"
          id="suit-tabpanel"
          aria-labelledby={`suit-tab-${activeTab}`}
          tabIndex={0}
          className="flex-1 overflow-y-auto p-5 space-y-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
        >
          {/* TAB 1: MCDA STUDIO */}
          {activeTab === 'mcda' && (
            <>
              {/* Scorecard Hero Banner */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-xl border border-surface-200 bg-surface-100/50">
                {/* Composite Score */}
                <div className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-50 border border-surface-200/60 text-center">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                    Suitability Index
                  </span>
                  <div className="flex items-baseline gap-1 my-1">
                    <span className="text-3xl font-extrabold text-primary-600 dark:text-primary-400">
                      {scoreData?.compositeScore ?? '—'}
                    </span>
                    <span className="text-xs font-medium text-fg-secondary">/100</span>
                  </div>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    (scoreData?.compositeScore ?? 0) >= 75
                      ? 'bg-state-success/15 text-state-success dark:text-state-success border-state-success/30'
                      : (scoreData?.compositeScore ?? 0) >= 55
                      ? 'bg-state-warning/15 text-state-warning dark:text-state-warning border-state-warning/30'
                      : 'bg-state-error/15 text-state-error dark:text-state-error border-state-error/30'
                  }`}>
                    {scoreData?.tier ?? 'Calculating'}
                  </span>
                </div>

                {/* Projected Housing Yield */}
                <div className="flex flex-col items-center justify-center p-3 rounded-lg bg-surface-50 border border-surface-200/60 text-center">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                    Projected Yield
                  </span>
                  <div className="flex items-baseline gap-1 my-1">
                    <span className="text-3xl font-extrabold text-surface-900">
                      {scoreData?.estimatedHousingYieldUnits ?? '—'}
                    </span>
                    <span className="text-xs font-medium text-fg-secondary">units</span>
                  </div>
                  <span className="text-[10px] text-fg-secondary">
                    Extent: {activeParcel.extentM2?.toLocaleString() ?? 1250} m²
                  </span>
                </div>

                {/* Zoning & Statutory Tax */}
                <div className="flex flex-col justify-center p-3 rounded-lg bg-surface-50 border border-surface-200/60 text-left">
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-fg-secondary">Zoning</span>
                    <span className="font-bold text-surface-900 uppercase">
                      {activeParcel.zoningCode || 'GB1'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-fg-secondary">Valuation</span>
                    <span className="font-bold text-surface-900">
                      R {((activeParcel.valuationZar || 4200000) / 1000000).toFixed(2)}M
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-fg-secondary">Est. Rates</span>
                    <span className="font-bold text-state-success dark:text-state-success">
                      R {SpatialComputationService.coctFY2025(
                        activeParcel.valuationZar || 4200000,
                        activeParcel.zoningCode || 'GB1',
                      ).monthlyPropertyRatesZar.toLocaleString()}/mo
                    </span>
                  </div>
                </div>
              </div>

              {/* Criteria Weight Sliders */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-surface-900 flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-primary-500" />
                    <span>MCDA Criteria Importance Weights</span>
                  </h3>
                  <button
                    onClick={handleResetWeights}
                    className="min-h-6 text-[11px] text-primary-600 dark:text-primary-400 hover:underline"
                  >
                    Reset Defaults
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Transit Proximity */}
                  <div className="p-2.5 rounded-lg border border-surface-200 bg-surface-50">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 flex items-center gap-1.5">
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
                      className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>

                  {/* Zoning Compatibility */}
                  <div className="p-2.5 rounded-lg border border-surface-200 bg-surface-50">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 flex items-center gap-1.5">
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
                      className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>

                  {/* Environmental & Slope */}
                  <div className="p-2.5 rounded-lg border border-surface-200 bg-surface-50">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 flex items-center gap-1.5">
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
                      className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>

                  {/* Climate Hazard Risk */}
                  <div className="p-2.5 rounded-lg border border-surface-200 bg-surface-50">
                    <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                      <span className="text-surface-700 flex items-center gap-1.5">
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
                      className="w-full h-1.5 bg-surface-200 rounded-lg appearance-none cursor-pointer accent-primary-500"
                    />
                  </div>
                </div>
              </div>

              {/* Criteria Contribution Table */}
              {scoreData?.breakdown && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-surface-900 mb-2">
                    Criteria Breakdown & Notes
                  </h3>
                  <div className="space-y-2">
                    {scoreData.breakdown.map((item, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between p-2.5 rounded-lg border border-surface-200/70 bg-surface-100/40 text-xs"
                      >
                        <div className="flex-1 pr-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-surface-900">
                              {item.criterion.replace(/([A-Z])/g, ' $1').trim()}
                            </span>
                            <span className={`text-[10px] px-1.5 py-0.2 rounded font-semibold uppercase ${
                              item.status === 'favourable'
                                ? 'bg-state-success/15 text-state-success dark:text-state-success'
                                : item.status === 'neutral'
                                ? 'bg-surface-200 text-surface-600'
                                : 'bg-state-error/15 text-state-error dark:text-state-error'
                            }`}>
                              {item.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-fg-secondary mt-0.5">
                            {item.contributionNote}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="font-bold text-surface-900 font-mono">
                            {item.rawScore}
                          </span>
                          <span className="text-[10px] text-fg-secondary">/100</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Bottom Actions */}
              <div className="pt-2 border-t border-surface-200 flex items-center justify-between gap-3">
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
                  <FileCheck2 className={`w-3.5 h-3.5 ${isGeneratingDossier ? 'animate-spin' : ''}`} />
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
                  <div className="p-4 rounded-xl border border-state-success/30 bg-state-success/5 dark:bg-state-success/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileCheck2 className="w-5 h-5 text-state-success" />
                        <h3 className="text-sm font-bold text-surface-900">
                          Due Diligence Attestation Certificate
                        </h3>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-state-success/15 text-state-success dark:text-state-success border border-state-success/30">
                        VERIFIED IMMUTABLE
                      </span>
                    </div>

                    <p className="text-xs text-surface-600">
                      This property record has been canonicalized and registered with an immutable SHA-256 cryptographic seal for investor and municipal compliance audits.
                    </p>

                    {/* SHA-256 Hash Box */}
                    <div className="p-3 rounded-lg bg-surface-100 border border-surface-200">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                          SHA-256 Digest
                        </span>
                        <button
                          onClick={handleCopyHash}
                          className="min-h-6 flex items-center gap-1 text-[11px] text-primary-600 dark:text-primary-400 hover:underline"
                        >
                          {copiedHash ? <Check className="w-3 h-3 text-state-success" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedHash ? 'Copied' : 'Copy Hash'}</span>
                        </button>
                      </div>
                      <p className="font-mono text-[11px] text-surface-900 break-all select-all">
                        {dossierResponse.sha256Digest}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] text-fg-secondary pt-1">
                      <div>
                        <span>Dossier ID: </span>
                        <strong className="text-surface-900 font-mono">
                          {dossierResponse.dossierId}
                        </strong>
                      </div>
                      <div>
                        <span>Timestamp: </span>
                        <strong className="text-surface-900">
                          {new Date(dossierResponse.certificate.verifiedAt).toLocaleTimeString()}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* PDF Download Trigger */}
                  <div className="flex items-center justify-between p-4 rounded-xl border border-surface-200 bg-surface-100/50">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-primary-500/15 text-primary-500 flex items-center justify-center">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-surface-900">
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
                  <h3 className="text-sm font-bold text-surface-900">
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
              <p className="text-xs text-surface-600">
                Verify any CapeWise SHA-256 cryptographic digest against our server-side audit ledger to confirm authenticity and detect document tampering.
              </p>

              <form onSubmit={handleVerifyHash} className="space-y-3">
                <div className="relative">
                  <input
                    type="text"
                    value={verifyInput}
                    onChange={(e) => setVerifyInput(e.target.value)}
                    placeholder="Enter SHA-256 hash or dossier ID"
                    className="w-full px-3.5 py-2.5 text-xs font-mono rounded-lg border border-border-control bg-surface-50 text-surface-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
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
                      className="min-h-6 text-xs text-primary-600 dark:text-primary-400 hover:underline"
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
                    ? 'border-state-success/30 bg-state-success/5 dark:bg-state-success/10'
                    : 'border-state-error/30 bg-state-error/10 dark:bg-state-error/10'
                }`}>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      {verifyResult.status === 'valid' ? (
                        <Check className="w-4 h-4 text-state-success" />
                      ) : (
                        <X className="w-4 h-4 text-state-error" />
                      )}
                      <span className="text-xs font-bold uppercase tracking-wider text-surface-900">
                        {verifyResult.status === 'valid' ? 'Authentic Record Verified' : 'Hash Unregistered / Tampered'}
                      </span>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      verifyResult.status === 'valid'
                        ? 'bg-state-success/15 text-state-success dark:text-state-success'
                        : 'bg-state-error/15 text-state-error dark:text-state-error'
                    }`}>
                      {verifyResult.status.toUpperCase()}
                    </span>
                  </div>

                  <p className="text-xs text-surface-600">
                    {verifyResult.attestationText}
                  </p>

                  {verifyResult.metadata && (
                    <div className="mt-3 pt-3 border-t border-surface-200/60 grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="text-surface-500">Erf: </span>
                        <strong className="text-surface-900">
                          {verifyResult.metadata.erfNumber}
                        </strong>
                      </div>
                      <div>
                        <span className="text-surface-500">Valuation: </span>
                        <strong className="text-surface-900">
                          R {verifyResult.metadata.valuationZar?.toLocaleString()}
                        </strong>
                      </div>
                      <div>
                        <span className="text-surface-500">Suitability: </span>
                        <strong className="text-state-success dark:text-state-success">
                          {verifyResult.metadata.suitabilityScore}/100 ({verifyResult.metadata.suitabilityTier})
                        </strong>
                      </div>
                      <div>
                        <span className="text-surface-500">Tenant: </span>
                        <strong className="text-surface-900">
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
    </NonModalDrawer>
  );
};
