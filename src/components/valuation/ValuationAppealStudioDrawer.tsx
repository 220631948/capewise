/**
 * ============================================================
 * FILE: src/components/valuation/ValuationAppealStudioDrawer.tsx
 * PURPOSE:
 *   Interactive floating and dockable studio drawer for CapeWise WebGIS
 *   providing municipal valuation roll discrepancy detection (GV2022 vs GV2025),
 *   overvaluation anomaly scoring, and automated City of Cape Town MPRA
 *   Section 49 Objection Dossier preparation and certified PDF generation.
 *
 * RESPONSIBILITIES:
 *   - Render a floating, responsive drawer above MapLibre viewport
 *   - Present dual-roll comparison cards (GV2022 vs GV2025) with percentage spike
 *   - Display 0-100 Anomaly Severity Gauge and appeal viability indicator
 *   - Calculate real-time CoCT statutory rates savings (monthly, annual, 5-year cycle)
 *   - Allow interactive selection of MPRA Section 49 statutory grounds
 *   - Provide interactive proposed valuation adjustment with dynamic rate updates
 *   - Select and toggle verified comparable sales evidence schedules
 *   - Collect objector particulars (Owner / Authorized Representative)
 *   - Request certified 2-page MPRA Objection PDF generation from Express backend
 *   - Trigger instant PDF download via HTML5 Blob API
 *
 * ARCHITECTURE ROLE:
 *   Mounted in src/pages/app/MapPage.tsx and triggered from
 *   ContextualSpatialActionBar and RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - ValuationAppealStudioDrawer component
 *   - Anomaly Radar tab (dual-roll cards, severity gauge, 5-year savings)
 *   - Grounds & Evidence tab (Section 49 checkboxes, interactive value slider, comps table)
 *   - Generate & Sign tab (objector details, Form A/B selector, PDF synthesis)
 *
 * DEPENDENCIES:
 *   - React, motion/react (AnimatePresence, motion)
 *   - lucide-react icons
 *   - @/components/ui/Button, @/components/ui/Badge
 *   - @/components/ui/useToast (useToast)
 *   - @/services/SpatialComputationService (coctFY2025 statutory matrix)
 *   - @/services/valuationAppealService (ValuationAppealService)
 *   - @/types/valuationAppeal (domain types)
 *   - @/components/map/workspace/MapOverlayZone (MapOverlayZone, MapOverlay)
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *   - @/components/map/workspace/useWorkspaceEscapeDispatcher (ESCAPE_PRIORITY, useEscapeLayer)
 *
 * DATA FLOW:
 *   Input:
 *     selectedParcel, coordinates [lng, lat] EPSG:4326, tenantId
 *   Output:
 *     Interactive rates analysis, server-rendered MPRA Objection PDF
 *
 * CHANGE NOTES:
 *   - 2026-09-04: Created for Track B Statutory Valuation Anomaly & Appeal Engine wave.
 *   - Strictly utilizes surface-* and primary-* design tokens from index.css.
 *   - Adheres to zero raw alerts policy via useToast.
 *   - 2026-10-02 (workspace composition): no longer `position: fixed` with an invalid
 *     `z-40` and `max-w-[calc(100vw-2rem)]`. Placed in the workspace `top-right` zone via
 *     MapOverlayZone/MapOverlay, sized against `--map-safe-height`, reports
 *     setSurfaceOpen('valuation-appeal', isOpen) for majorOverlay band exclusivity (INV-03),
 *     and dismisses via the `majorOverlay` Escape layer. Stacking is semantic `z-overlay`.
 *     Now carries an accessible name (role=region + aria-label); it is a non-blocking region
 *     (no scrim) so aria-modal was intentionally not added.
 *
 * AI AGENT NOTES:
 *   - Coordinates must adhere to EPSG:4326 standard [longitude, latitude].
 *   - CoCT rate calculations conform to AGENTS.md §5.
 * ============================================================
 */

import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
  Scale,
  TrendingUp,
  AlertTriangle,
  FileCheck2,
  Download,
  Check,
  X,
  RefreshCw,
  Sliders,
  ChevronRight
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import { ValuationAppealService } from '@/services/valuationAppealService';
import type {
  ValuationAnomalyAnalysis,
  MpraObjectionFormType,
  MpraObjectionPacketResponse,
  ComparableAppealEvidence
} from '@/types/valuationAppeal';
import { MapOverlay, MapOverlayZone } from '@/components/map/workspace/MapOverlayZone';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import {
  ESCAPE_PRIORITY,
  useEscapeLayer,
} from '@/components/map/workspace/useWorkspaceEscapeDispatcher';

/**
 * Placement id declared in workspaceGeometry's OVERLAY_PLACEMENTS (category
 * MAJOR_OVERLAY, zone top-right) and in MAJOR_OVERLAY_IDS.
 */
const VALUATION_APPEAL_PLACEMENT_ID = 'valuation-appeal';

interface ValuationAppealStudioDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  selectedParcel: {
    erfNumber: string;
    suburb: string;
    address?: string;
    allotmentArea?: string;
    zoningCode?: string;
    extentM2?: number;
    valuationZar?: number;
    lastValuation?: number;
    historicValuations?: Record<string, number>;
  } | null;
  coordinates: [number, number] | null; // [lng, lat] EPSG:4326
  tenantId?: string;
}

export const ValuationAppealStudioDrawer: React.FC<ValuationAppealStudioDrawerProps> = ({
  isOpen,
  onClose,
  selectedParcel,
  coordinates,
  tenantId = 'capewise-demo-tenant'
}) => {
  const { toast } = useToast();

  // Report lifecycle to the overlay registry (majorOverlay band exclusivity,
  // INV-03) and dismiss through the single workspace Escape dispatcher.
  const setSurfaceOpen = useOverlayRegistry((s) => s.setSurfaceOpen);
  useEffect(() => {
    setSurfaceOpen(VALUATION_APPEAL_PLACEMENT_ID, isOpen);
    return () => setSurfaceOpen(VALUATION_APPEAL_PLACEMENT_ID, false);
  }, [isOpen, setSurfaceOpen]);
  useEscapeLayer(VALUATION_APPEAL_PLACEMENT_ID, ESCAPE_PRIORITY.majorOverlay, onClose, isOpen);

  const [activeTab, setActiveTab] = useState<'radar' | 'grounds' | 'packet'>('radar');
  const [formType, setFormType] = useState<MpraObjectionFormType>('FORM_A_RESIDENTIAL');
  const [proposedValueInput, setProposedValueInput] = useState<number | null>(null);
  const [selectedGrounds, setSelectedGrounds] = useState<string[]>(['OVERSTATED_MARKET_VALUE']);
  const [motivationText, setMotivationText] = useState<string>('');
  const [comparables, setComparables] = useState<ComparableAppealEvidence[]>([]);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generatedPacket, setGeneratedPacket] = useState<MpraObjectionPacketResponse | null>(null);

  // Objector Contact State
  const [objectorName, setObjectorName] = useState('Registered Property Owner');
  const [objectorId, setObjectorId] = useState('8501015024088');
  const [objectorRole, setObjectorRole] = useState<'OWNER' | 'AUTHORIZED_REPRESENTATIVE' | 'TENANT'>('OWNER');
  const [objectorPhone, setObjectorPhone] = useState('+27 (0)21 400 1111');
  const [objectorEmail, setObjectorEmail] = useState('rates-appeal@capewise.co.za');
  const [objectorAddress, setObjectorAddress] = useState('');

  // 1. Compute Anomaly Analysis
  const analysis: ValuationAnomalyAnalysis | null = useMemo(() => {
    if (!selectedParcel) return null;
    const parcelRecord = {
      erfNumber: selectedParcel.erfNumber,
      suburb: selectedParcel.suburb,
      address: selectedParcel.address,
      allotmentArea: selectedParcel.allotmentArea,
      zoning: selectedParcel.zoningCode,
      areaSqm: selectedParcel.extentM2,
      valuation: selectedParcel.valuationZar || selectedParcel.lastValuation,
      historicValuations: selectedParcel.historicValuations,
      coordinates: coordinates || undefined
    };
    return ValuationAppealService.analyzeParcelValuationAnomaly(
      parcelRecord,
      undefined,
      proposedValueInput || undefined
    );
  }, [selectedParcel, coordinates, proposedValueInput]);

  // Sync state when parcel changes
  useEffect(() => {
    if (analysis) {
      if (!proposedValueInput) {
        setProposedValueInput(analysis.fairMarketEstimateZar);
      }
      setComparables(analysis.comparableEvidence);
      setSelectedGrounds(
        analysis.statutoryGrounds.filter(g => g.selected).map(g => g.code)
      );
      setMotivationText(
        `Formal Objection under Section 49 of the Local Government: Municipal Property Rates Act (Act 6 of 2004). The GV2025 certified valuation of R ${analysis.currentRoll.marketValueZar.toLocaleString()} represents an unjustified spike of +${analysis.percentageChange}% over the previous roll cycle, exceeding the suburb median growth of +${analysis.suburbMedianPercentageChange}%. Verified comparable sales within the catchment demonstrate that fair arm's length market value as of 1 July 2025 does not exceed R ${(proposedValueInput || analysis.fairMarketEstimateZar).toLocaleString()}.`
      );
      if (selectedParcel?.address) {
        setObjectorAddress(selectedParcel.address);
      }
      // Auto-set commercial form if zoning is commercial
      if (analysis.currentRoll.isCommercial) {
        setFormType('FORM_B_COMMERCIAL');
      } else {
        setFormType('FORM_A_RESIDENTIAL');
      }
    }
  }, [selectedParcel]);

  const toggleGround = (code: string) => {
    setSelectedGrounds(prev =>
      prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]
    );
  };

  const toggleComparable = (id: string) => {
    setComparables(prev =>
      prev.map(c => c.id === id ? { ...c, selected: !c.selected } : c)
    );
  };

  const handleGeneratePacket = async () => {
    if (!analysis || !selectedParcel) return;
    setIsGenerating(true);
    try {
      const activeCoords: [number, number] = coordinates && coordinates[0] !== 0 && coordinates[1] !== 0
        ? coordinates
        : [18.4241, -33.9249];

      const activeComps = comparables.filter(c => c.selected);

      const payload = {
        formType,
        erfNumber: analysis.erfNumber,
        suburb: analysis.suburb,
        allotmentArea: selectedParcel.allotmentArea || analysis.suburb,
        streetAddress: selectedParcel.address || `${analysis.erfNumber} Main Road, ${analysis.suburb}`,
        objector: {
          fullName: objectorName,
          idOrRegistrationNumber: objectorId,
          role: objectorRole,
          contactPhone: objectorPhone,
          emailAddress: objectorEmail,
          postalAddress: objectorAddress || selectedParcel.address || `${analysis.erfNumber} Main Road, ${analysis.suburb}`
        },
        rollValuationZar: analysis.currentRoll.marketValueZar,
        proposedValuationZar: proposedValueInput || analysis.fairMarketEstimateZar,
        currentRatesMonthlyZar: analysis.currentRoll.monthlyRatesZar,
        proposedRatesMonthlyZar: Math.round(
          SpatialComputationService.coctFY2025(
            proposedValueInput || analysis.fairMarketEstimateZar,
            analysis.currentRoll.isCommercial ? 'GB1' : 'SR1'
          ).monthlyPropertyRatesZar
        ),
        selectedGrounds,
        motivationNarrative: motivationText,
        selectedComparables: activeComps,
        coordinates: activeCoords,
        tenantId
      };

      const result = await ValuationAppealService.generateMpraObjectionPacket(payload);
      setGeneratedPacket(result);

      toast({
        title: 'MPRA Objection Packet Assembled',
        description: `Ref: ${result.objectionNumber} · Projected 5-yr savings: R ${result.summary.projectedFiveYearSavingsZar.toLocaleString()}`,
        variant: 'default'
      });
    } catch (err: any) {
      toast({
        title: 'Objection Packet Generation Failed',
        description: err.message || 'Could not synthesize MPRA PDF packet',
        variant: 'destructive'
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadPdf = () => {
    if (!generatedPacket) return;
    ValuationAppealService.downloadObjectionPdf(
      generatedPacket.pdfBase64,
      generatedPacket.filename
    );
    toast({
      title: 'PDF Downloaded',
      description: generatedPacket.filename,
      variant: 'default'
    });
  };

  if (!isOpen) return null;

  return (
    <MapOverlayZone zone="top-right" className="z-overlay">
      <MapOverlay id={VALUATION_APPEAL_PLACEMENT_ID}>
        <AnimatePresence>
          <motion.div
            initial={{ opacity: 0, x: 380 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 380 }}
            transition={{ type: 'spring', damping: 26, stiffness: 280 }}
            style={{ maxHeight: 'var(--map-safe-height, 85vh)' }}
            className="flex flex-col w-[540px] max-w-full bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md rounded-xl border border-surface-200 dark:border-surface-700 shadow-2xl overflow-hidden text-surface-900 dark:text-surface-100"
            role="region"
            aria-label="Valuation Anomaly and MPRA Section 49 Appeal Studio"
          >
        {/* Header */}
        <div className="p-4 border-b border-surface-200 dark:border-surface-700 bg-surface-100/70 dark:bg-surface-800/70 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-primary-500/10 text-primary-500 dark:text-primary-400">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-surface-900 dark:text-surface-50 flex items-center gap-1.5">
                Valuation Anomaly & Appeal Studio
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-300 font-bold">
                  MPRA §49
                </span>
              </h2>
              <p className="text-xs text-surface-500 dark:text-surface-400">
                {selectedParcel
                  ? `Erf ${selectedParcel.erfNumber} · ${selectedParcel.suburb} (GV2022 vs GV2025)`
                  : 'Select a parcel to evaluate statutory valuation anomalies'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-surface-400 hover:text-surface-600 dark:hover:text-surface-200 hover:bg-surface-200/50 dark:hover:bg-surface-700/50 transition-colors"
            aria-label="Close Appeal Studio"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/40 px-3 pt-2 gap-1 text-xs">
          <button
            onClick={() => setActiveTab('radar')}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-t-md font-medium transition-colors border-b-2 ${
              activeTab === 'radar'
                ? 'border-primary-500 text-primary-600 dark:text-primary-400 bg-surface-50 dark:bg-surface-900'
                : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            Anomaly Radar
          </button>
          <button
            onClick={() => setActiveTab('grounds')}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-t-md font-medium transition-colors border-b-2 ${
              activeTab === 'grounds'
                ? 'border-primary-500 text-primary-600 dark:text-primary-400 bg-surface-50 dark:bg-surface-900'
                : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Grounds & Evidence
          </button>
          <button
            onClick={() => setActiveTab('packet')}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-t-md font-medium transition-colors border-b-2 ${
              activeTab === 'packet'
                ? 'border-primary-500 text-primary-600 dark:text-primary-400 bg-surface-50 dark:bg-surface-900'
                : 'border-transparent text-surface-500 hover:text-surface-800 dark:hover:text-surface-200'
            }`}
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            Generate Packet
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
          {!analysis ? (
            <div className="flex flex-col items-center justify-center h-64 text-center text-surface-500">
              <Scale className="w-10 h-10 text-surface-400 mb-2 opacity-50" />
              <p className="text-sm font-medium">No Parcel Selected</p>
              <p className="text-xs text-surface-400 mt-1 max-w-xs">
                Click any cadastral parcel on the map or select from property search to evaluate valuation discrepancies.
              </p>
            </div>
          ) : (
            <>
              {/* TAB 1: ANOMALY RADAR */}
              {activeTab === 'radar' && (
                <div className="space-y-4">
                  {/* Dual Roll Comparison Cards */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100/50 dark:bg-surface-800/40">
                      <div className="text-[10px] uppercase font-bold text-surface-400 tracking-wider">
                        GV2022 Certified Roll
                      </div>
                      <div className="text-base font-semibold text-surface-800 dark:text-surface-100 mt-1">
                        R {analysis.previousRoll.marketValueZar.toLocaleString()}
                      </div>
                      <div className="text-[10px] text-surface-500 mt-0.5">
                        Rates: R {analysis.previousRoll.monthlyRatesZar.toLocaleString()}/mo
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50/50 dark:bg-red-950/20">
                      <div className="text-[10px] uppercase font-bold text-red-500 tracking-wider flex items-center justify-between">
                        <span>GV2025 Certified Roll</span>
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-300 font-bold">
                          +{analysis.percentageChange}%
                        </span>
                      </div>
                      <div className="text-base font-semibold text-red-700 dark:text-red-300 mt-1">
                        R {analysis.currentRoll.marketValueZar.toLocaleString()}
                      </div>
                      <div className="text-[10px] text-red-600/80 dark:text-red-400 mt-0.5">
                        Rates: R {analysis.currentRoll.monthlyRatesZar.toLocaleString()}/mo
                      </div>
                    </div>
                  </div>

                  {/* Anomaly Severity Gauge */}
                  <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100/50 dark:bg-surface-800/40">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
                        <AlertTriangle className={`w-4 h-4 ${analysis.anomalySeverity === 'CRITICAL' ? 'text-red-500' : 'text-amber-500'}`} />
                        Overvaluation Severity Index
                      </span>
                      <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                        analysis.anomalySeverity === 'CRITICAL'
                          ? 'bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-300'
                          : analysis.anomalySeverity === 'HIGH'
                          ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300'
                          : 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
                      }`}>
                        {analysis.anomalySeverity} ({analysis.anomalyScore}/100)
                      </span>
                    </div>

                    <div className="w-full h-2.5 rounded-full bg-surface-200 dark:bg-surface-700 overflow-hidden mb-2">
                      <div
                        className={`h-full transition-all duration-500 rounded-full ${
                          analysis.anomalyScore > 75 ? 'bg-red-500' : analysis.anomalyScore > 50 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${analysis.anomalyScore}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-surface-500">
                      <span>Suburb Median Growth: +{analysis.suburbMedianPercentageChange}%</span>
                      <span className="font-semibold text-surface-700 dark:text-surface-300">
                        Excess Spike: +{analysis.relativeAnomalyDelta}% pts
                      </span>
                    </div>
                  </div>

                  {/* Cumulative Financial Savings Hero Card */}
                  <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20">
                    <div className="text-[10px] uppercase font-bold text-emerald-600 dark:text-emerald-400 tracking-wider flex items-center justify-between">
                      <span>Potential Statutory Rates Relief</span>
                      <span className="text-[9px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 font-bold">
                        Viability: {analysis.appealViability}
                      </span>
                    </div>

                    <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-300 mt-1">
                      R {analysis.potentialFiveYearCycleSavingsZar.toLocaleString()} ZAR
                    </div>
                    <div className="text-xs text-emerald-600 dark:text-emerald-400 font-medium mt-0.5">
                      Cumulative 5-Year General Valuation Cycle Savings
                    </div>

                    <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-emerald-200/60 dark:border-emerald-900/60 text-xs">
                      <div>
                        <span className="text-surface-500 text-[10px] block">Monthly Rates Relief</span>
                        <span className="font-semibold text-surface-800 dark:text-surface-100">
                          R {analysis.potentialMonthlySavingsZar.toLocaleString()} / mo
                        </span>
                      </div>
                      <div>
                        <span className="text-surface-500 text-[10px] block">Annual Rates Relief</span>
                        <span className="font-semibold text-surface-800 dark:text-surface-100">
                          R {analysis.potentialAnnualSavingsZar.toLocaleString()} / yr
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Summary Cadastral Facts */}
                  <div className="p-3 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/30 text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-surface-500">Zoning Code</span>
                      <span className="font-mono font-medium">{analysis.currentRoll.zoningCode}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-surface-500">Extent</span>
                      <span>{analysis.cadastralExtentM2.toLocaleString()} m²</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-surface-500">CoCT Rate Factor</span>
                      <span className="font-mono">{analysis.currentRoll.rateFactor} ({analysis.currentRoll.ratingCategory})</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-surface-500">Statutory Rebate</span>
                      <span>R {analysis.currentRoll.exemptValueZar.toLocaleString()}</span>
                    </div>
                  </div>

                  <Button
                    variant="default"
                    className="w-full flex items-center justify-center gap-2"
                    onClick={() => setActiveTab('grounds')}
                  >
                    <span>Configure Objection Grounds & Evidence</span>
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              )}

              {/* TAB 2: GROUNDS & EVIDENCE */}
              {activeTab === 'grounds' && (
                <div className="space-y-4">
                  {/* Proposed Market Value Adjustment Slider */}
                  <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100/50 dark:bg-surface-800/40">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-xs font-semibold text-surface-900 dark:text-surface-100">
                        Proposed Fair Market Value
                      </span>
                      <span className="text-xs font-bold text-primary-600 dark:text-primary-400 font-mono">
                        R {(proposedValueInput || analysis.fairMarketEstimateZar).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-surface-500 mb-3">
                      Adjust your proposed valuation as of 1 July 2025 to re-simulate rates impact.
                    </p>

                    <input
                      type="range"
                      min={Math.round(analysis.previousRoll.marketValueZar * 0.9)}
                      max={analysis.currentRoll.marketValueZar}
                      step={50000}
                      value={proposedValueInput || analysis.fairMarketEstimateZar}
                      onChange={(e) => setProposedValueInput(Number(e.target.value))}
                      className="w-full accent-primary-500 cursor-pointer"
                    />

                    <div className="flex justify-between text-[10px] text-surface-400 mt-1">
                      <span>Baseline: R {analysis.previousRoll.marketValueZar.toLocaleString()}</span>
                      <span>Roll: R {analysis.currentRoll.marketValueZar.toLocaleString()}</span>
                    </div>
                  </div>

                  {/* Statutory Grounds Checkboxes */}
                  <div className="space-y-2">
                    <span className="text-xs font-semibold text-surface-900 dark:text-surface-100 block">
                      Select MPRA Section 49 Grounds
                    </span>
                    {analysis.statutoryGrounds.map((ground) => {
                      const isChecked = selectedGrounds.includes(ground.code);
                      return (
                        <div
                          key={ground.code}
                          onClick={() => toggleGround(ground.code)}
                          className={`p-3 rounded-lg border cursor-pointer transition-all ${
                            isChecked
                              ? 'border-primary-500 bg-primary-500/5 dark:bg-primary-950/20'
                              : 'border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/30'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {}}
                              className="mt-0.5 accent-primary-500 rounded"
                            />
                            <div className="flex-1 text-xs">
                              <div className="font-semibold text-surface-900 dark:text-surface-100 flex items-center justify-between">
                                <span>{ground.label}</span>
                                <span className="text-[9px] px-1.5 py-0.2 rounded bg-surface-200 dark:bg-surface-700 font-mono">
                                  {ground.strength}
                                </span>
                              </div>
                              <p className="text-[11px] text-surface-500 mt-0.5 leading-relaxed">
                                {ground.description}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Comparable Sales Schedule */}
                  <div className="space-y-2">
                    <span className="text-xs font-semibold text-surface-900 dark:text-surface-100 block">
                      Verified Comparable Sales Evidence Schedule
                    </span>
                    <div className="space-y-1.5">
                      {comparables.map((c) => (
                        <div
                          key={c.id}
                          onClick={() => toggleComparable(c.id)}
                          className={`p-2.5 rounded-lg border cursor-pointer text-xs flex items-center justify-between ${
                            c.selected
                              ? 'border-primary-500 bg-primary-500/5 dark:bg-primary-950/20'
                              : 'border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/30'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={c.selected}
                              onChange={() => {}}
                              className="accent-primary-500 rounded"
                            />
                            <div>
                              <div className="font-semibold text-surface-900 dark:text-surface-100">
                                Erf {c.erfNumber} · {c.address}
                              </div>
                              <div className="text-[10px] text-surface-500">
                                Sale: {c.saleDate} · {c.extentM2} m² · {c.distanceMeters}m away
                              </div>
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="font-mono font-semibold text-surface-800 dark:text-surface-100">
                              R {c.salePriceZar.toLocaleString()}
                            </div>
                            <div className="text-[10px] text-surface-500 font-mono">
                              R {c.ratePerM2Zar.toLocaleString()}/m²
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Motivation Statement */}
                  <div className="space-y-1.5">
                    <span className="text-xs font-semibold text-surface-900 dark:text-surface-100 block">
                      Statement of Reasons & Motivation
                    </span>
                    <textarea
                      rows={4}
                      value={motivationText}
                      onChange={(e) => setMotivationText(e.target.value)}
                      className="w-full text-xs p-2.5 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-1 focus:ring-primary-500"
                    />
                  </div>

                  <Button
                    variant="default"
                    className="w-full flex items-center justify-center gap-2"
                    onClick={() => setActiveTab('packet')}
                  >
                    <span>Proceed to Generate MPRA Form</span>
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              )}

              {/* TAB 3: GENERATE & SIGN PACKET */}
              {activeTab === 'packet' && (
                <div className="space-y-4">
                  {/* Form Type Selector */}
                  <div className="p-3 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/30">
                    <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider block mb-2">
                      Statutory Form Category (MPRA Section 49 / 50)
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setFormType('FORM_A_RESIDENTIAL')}
                        className={`py-2 px-3 rounded-md text-xs font-semibold border transition-colors ${
                          formType === 'FORM_A_RESIDENTIAL'
                            ? 'border-primary-500 bg-primary-500 text-white'
                            : 'border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-700 dark:text-surface-300'
                        }`}
                      >
                        Form A: Residential
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormType('FORM_B_COMMERCIAL')}
                        className={`py-2 px-3 rounded-md text-xs font-semibold border transition-colors ${
                          formType === 'FORM_B_COMMERCIAL'
                            ? 'border-primary-500 bg-primary-500 text-white'
                            : 'border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-700 dark:text-surface-300'
                        }`}
                      >
                        Form B: Commercial
                      </button>
                    </div>
                  </div>

                  {/* Objector Particulars Form */}
                  <div className="space-y-2.5 p-3 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/30 text-xs">
                    <span className="font-semibold text-surface-900 dark:text-surface-100 block">
                      Objector / Representative Particulars
                    </span>

                    <div>
                      <label className="text-[10px] text-surface-500 block mb-0.5">Full Legal Name</label>
                      <input
                        type="text"
                        value={objectorName}
                        onChange={(e) => setObjectorName(e.target.value)}
                        className="w-full p-2 rounded border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 text-xs"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-surface-500 block mb-0.5">ID / Registration #</label>
                        <input
                          type="text"
                          value={objectorId}
                          onChange={(e) => setObjectorId(e.target.value)}
                          className="w-full p-2 rounded border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-surface-500 block mb-0.5">Legal Capacity</label>
                        <select
                          value={objectorRole}
                          onChange={(e) => setObjectorRole(e.target.value as any)}
                          className="w-full p-2 rounded border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 text-xs"
                        >
                          <option value="OWNER">Registered Owner</option>
                          <option value="AUTHORIZED_REPRESENTATIVE">Authorized Agent</option>
                          <option value="TENANT">Liable Tenant</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-surface-500 block mb-0.5">Contact Phone</label>
                        <input
                          type="text"
                          value={objectorPhone}
                          onChange={(e) => setObjectorPhone(e.target.value)}
                          className="w-full p-2 rounded border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-surface-500 block mb-0.5">Email Address</label>
                        <input
                          type="email"
                          value={objectorEmail}
                          onChange={(e) => setObjectorEmail(e.target.value)}
                          className="w-full p-2 rounded border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] text-surface-500 block mb-0.5">Postal Address</label>
                      <input
                        type="text"
                        value={objectorAddress}
                        onChange={(e) => setObjectorAddress(e.target.value)}
                        className="w-full p-2 rounded border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 text-xs"
                      />
                    </div>
                  </div>

                  {/* Summary & Action */}
                  <div className="p-3 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/30 text-xs space-y-1.5">
                    <div className="flex justify-between font-semibold">
                      <span>Certified Roll Valuation:</span>
                      <span className="text-red-500">R {analysis.currentRoll.marketValueZar.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span>Proposed Fair Value:</span>
                      <span className="text-emerald-500">R {(proposedValueInput || analysis.fairMarketEstimateZar).toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span>Projected 5-Yr Tax Relief:</span>
                      <span className="text-emerald-500">R {analysis.potentialFiveYearCycleSavingsZar.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between text-surface-500 text-[11px]">
                      <span>Evidence Attached:</span>
                      <span>{comparables.filter(c => c.selected).length} Comparable Sales · {selectedGrounds.length} Grounds</span>
                    </div>
                  </div>

                  <Button
                    variant="default"
                    className="w-full py-2.5 flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 text-white font-medium"
                    onClick={handleGeneratePacket}
                    disabled={isGenerating}
                  >
                    {isGenerating ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Synthesizing Certified MPRA PDF...</span>
                      </>
                    ) : (
                      <>
                        <FileCheck2 className="w-4 h-4" />
                        <span>Assemble Official Section 49 Packet (PDF)</span>
                      </>
                    )}
                  </Button>

                  {/* Generated Result Card */}
                  {generatedPacket && (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                          <Check className="w-4 h-4 text-emerald-500" />
                          Objection Dossier Ready
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-200/60 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200">
                          {generatedPacket.objectionNumber}
                        </span>
                      </div>

                      <p className="text-[11px] text-emerald-700/90 dark:text-emerald-400">
                        2-page certified MPRA Section 49 Objection notice generated with comparative sales schedule, statutory ground citations, and signature schedule.
                      </p>

                      <Button
                        variant="default"
                        className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white"
                        onClick={handleDownloadPdf}
                      >
                        <Download className="w-4 h-4" />
                        <span>Download Certified Objection Form (PDF)</span>
                      </Button>
                    </motion.div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </motion.div>
        </AnimatePresence>
      </MapOverlay>
    </MapOverlayZone>
  );
};
