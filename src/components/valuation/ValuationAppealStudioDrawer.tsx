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
 *   - @/services/valuationAppealService (ValuationAppealService)
 *   - @/types/valuationAppeal (domain types)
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
 *   - 2026-12-21: Removed placeholder objector defaults, added useAuth pre-fill,
 *     explicit label bindings, and shared MPRA Section 49 validation guards.
 *   - 2026-12-24: Refactored objector form state and fieldset JSX to shared
 *     useObjectorParticularsForm hook and ObjectorParticularsFieldset component.
 *
 * AI AGENT NOTES:
 *   - Coordinates must adhere to EPSG:4326 standard [longitude, latitude].
 *   - CoCT rate calculations conform to AGENTS.md §5.
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useId } from 'react';
import { motion, AnimatePresence } from 'motion/react';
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
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { ObjectorParticularsFieldset } from '@/components/valuation/ObjectorParticularsFieldset';
import { useObjectorParticularsForm } from '@/components/valuation/useObjectorParticularsForm';
import { ComparableSalesEvidenceEditor } from '@/components/valuation/ComparableSalesEvidenceEditor';
import { ValuationAppealService } from '@/services/valuationAppealService';
import type {
  ValuationAnomalyAnalysis,
  MpraObjectionFormType,
  MpraObjectionPacketResponse,
  ComparableAppealEvidence
} from '@/types/valuationAppeal';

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
  const gv2025InputId = useId();
  const gv2022InputId = useId();
  const proposedSliderId = useId();
  const motivationTextareaId = useId();
  const attestationCheckboxId = useId();

  const [activeTab, setActiveTab] = useState<'radar' | 'grounds' | 'packet'>('radar');
  const [formType, setFormType] = useState<MpraObjectionFormType>('FORM_A_RESIDENTIAL');
  const [manualGv2025Input, setManualGv2025Input] = useState<string>('');
  const [manualGv2022Input, setManualGv2022Input] = useState<string>('');
  const [proposedValueInput, setProposedValueInput] = useState<number | null>(null);
  const [selectedGrounds, setSelectedGrounds] = useState<string[]>(['OVERSTATED_MARKET_VALUE']);
  const [motivationText, setMotivationText] = useState<string>('');
  const [comparables, setComparables] = useState<ComparableAppealEvidence[]>([]);
  const [evidenceAttested, setEvidenceAttested] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generatedPacket, setGeneratedPacket] = useState<MpraObjectionPacketResponse | null>(null);

  const objectorForm = useObjectorParticularsForm({
    parcelAddress: selectedParcel?.address,
  });

  const parsedManualGv2025 = useMemo(() => {
    const cleaned = manualGv2025Input.replace(/[^0-9.]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  }, [manualGv2025Input]);

  const parsedManualGv2022 = useMemo(() => {
    const cleaned = manualGv2022Input.replace(/[^0-9.]/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  }, [manualGv2022Input]);

  const parcelProvidedGv2025 = useMemo(() => {
    const raw = selectedParcel?.valuationZar ?? selectedParcel?.lastValuation;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
  }, [selectedParcel]);

  const effectiveGv2025Zar = parcelProvidedGv2025 ?? parsedManualGv2025;
  const isRollValuationMissing = effectiveGv2025Zar === null;

  const effectiveGv2022Zar = useMemo(() => {
    if (parsedManualGv2022 !== null) return parsedManualGv2022;
    const raw =
      selectedParcel?.historicValuations?.['GV2022'] ??
      selectedParcel?.historicValuations?.['2022'];
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
  }, [parsedManualGv2022, selectedParcel]);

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
      valuation: effectiveGv2025Zar ?? undefined,
      historicValuations: selectedParcel.historicValuations,
      coordinates: coordinates || undefined
    };
    return ValuationAppealService.analyzeParcelValuationAnomaly(
      parcelRecord,
      effectiveGv2022Zar ?? undefined,
      proposedValueInput ?? undefined
    );
  }, [selectedParcel, coordinates, effectiveGv2025Zar, effectiveGv2022Zar, proposedValueInput]);

  const effectiveProposedValue = proposedValueInput ?? analysis?.fairMarketEstimateZar ?? 0;

  // Reset all parcel-scoped state cleanly whenever the selected parcel changes
  const parcelKey = selectedParcel
    ? `${selectedParcel.erfNumber}|${selectedParcel.suburb}|${selectedParcel.address ?? ''}`
    : null;

  useEffect(() => {
    setManualGv2025Input('');
    setManualGv2022Input('');
    setProposedValueInput(null);
    setComparables([]);
    setGeneratedPacket(null);
    setEvidenceAttested(false);

    if (!selectedParcel) {
      setSelectedGrounds(['OVERSTATED_MARKET_VALUE']);
      setMotivationText('');
      setFormType('FORM_A_RESIDENTIAL');
      return;
    }

    const baseRollVal =
      typeof selectedParcel.valuationZar === 'number' && selectedParcel.valuationZar > 0
        ? selectedParcel.valuationZar
        : typeof selectedParcel.lastValuation === 'number' && selectedParcel.lastValuation > 0
          ? selectedParcel.lastValuation
          : 0;
    const baseGv2022Val =
      selectedParcel.historicValuations?.['GV2022'] ??
      selectedParcel.historicValuations?.['2022'];

    const freshAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: selectedParcel.erfNumber,
        suburb: selectedParcel.suburb,
        address: selectedParcel.address,
        allotmentArea: selectedParcel.allotmentArea,
        zoning: selectedParcel.zoningCode,
        areaSqm: selectedParcel.extentM2,
        valuation: baseRollVal || undefined,
        historicValuations: selectedParcel.historicValuations,
        coordinates: coordinates || undefined,
      },
      baseGv2022Val
    );

    setSelectedGrounds(
      freshAnalysis.statutoryGrounds.filter((g) => g.selected).map((g) => g.code)
    );
    setFormType(freshAnalysis.currentRoll.isCommercial ? 'FORM_B_COMMERCIAL' : 'FORM_A_RESIDENTIAL');
    setMotivationText(
      baseRollVal > 0
        ? `Formal Objection under Section 49 of the Local Government: Municipal Property Rates Act (Act 6 of 2004) regarding the GV2025 valuation of R ${baseRollVal.toLocaleString()} for Erf ${freshAnalysis.erfNumber} (${freshAnalysis.suburb}).`
        : `Formal Objection under Section 49 of the Local Government: Municipal Property Rates Act (Act 6 of 2004) for Erf ${freshAnalysis.erfNumber} (${freshAnalysis.suburb}).`
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcelKey]);

  const toggleGround = (code: string) => {
    setSelectedGrounds(prev =>
      prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]
    );
  };

  const handleGeneratePacket = async () => {
    if (!analysis || !selectedParcel) return;
    if (isRollValuationMissing) {
      toast({
        title: 'Roll Valuation Required',
        description: 'Enter the certified GV2025 roll valuation before assembling the MPRA Section 49 packet.',
        variant: 'destructive'
      });
      return;
    }
    if (!objectorForm.attemptSubmit()) {
      toast({
        title: 'Objector Particulars Incomplete',
        description: 'Complete all required MPRA Section 49 objector fields before generating the packet.',
        variant: 'destructive'
      });
      return;
    }
    if (!evidenceAttested) {
      toast({
        title: 'Accuracy Confirmation Required',
        description: 'Confirm that manually entered roll values and comparable sales match your official rates statement or Deeds Office records.',
        variant: 'destructive'
      });
      return;
    }

    setIsGenerating(true);
    try {
      const activeCoords: [number, number] = coordinates && coordinates[0] !== 0 && coordinates[1] !== 0
        ? coordinates
        : [18.4241, -33.9249];

      const activeComps = comparables.filter(c => c.selected);
      const proposedRoll = ValuationAppealService.computeValuationRollRecord(
        'GV2025',
        effectiveProposedValue,
        analysis.cadastralExtentM2,
        analysis.zoningActual
      );

      const payload = {
        formType,
        erfNumber: analysis.erfNumber,
        suburb: analysis.suburb,
        allotmentArea: selectedParcel.allotmentArea || analysis.suburb,
        streetAddress: selectedParcel.address || '',
        objector: objectorForm.sanitized,
        previousValuationZar: analysis.previousRoll?.marketValueZar ?? null,
        rollValuationZar: analysis.currentRoll.marketValueZar,
        proposedValuationZar: effectiveProposedValue,
        currentRatesMonthlyZar: analysis.currentRoll.monthlyRatesZar,
        proposedRatesMonthlyZar: proposedRoll.monthlyRatesZar,
        selectedGrounds,
        motivationNarrative: motivationText,
        selectedComparables: activeComps,
        evidenceAttestationConfirmed: evidenceAttested,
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
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, x: 380 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 380 }}
        transition={{ type: 'spring', damping: 26, stiffness: 280 }}
        className="fixed top-16 right-4 bottom-8 w-[540px] max-w-[calc(100vw-2rem)] z-40 bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md rounded-xl border border-surface-200 dark:border-surface-700 shadow-2xl flex flex-col overflow-hidden text-surface-900 dark:text-surface-100"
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

        {/* Tab Navigation & Body */}
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as 'radar' | 'grounds' | 'packet')}
          className="flex flex-col flex-1 min-h-0"
        >
          <TabsList
            variant="underline"
            aria-label="Valuation appeal studio steps"
            className="bg-surface-100/40 dark:bg-surface-800/40 px-3 pt-2 gap-1 text-xs"
          >
            <TabsTrigger variant="underline" value="radar" className="gap-1.5">
              <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
              Anomaly Radar
            </TabsTrigger>
            <TabsTrigger variant="underline" value="grounds" className="gap-1.5">
              <Sliders className="w-3.5 h-3.5" aria-hidden="true" />
              Grounds & Evidence
            </TabsTrigger>
            <TabsTrigger variant="underline" value="packet" className="gap-1.5">
              <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
              Generate Packet
            </TabsTrigger>
          </TabsList>

          {/* Drawer Body */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {!analysis ? (
              <TabsContent value={activeTab} className="mt-0">
                <div className="flex flex-col items-center justify-center h-64 text-center text-surface-500">
                  <Scale className="w-10 h-10 text-surface-400 mb-2 opacity-50" />
                  <p className="text-sm font-medium">No Parcel Selected</p>
                  <p className="text-xs text-surface-400 mt-1 max-w-xs">
                    Click any cadastral parcel on the map or select from property search to evaluate valuation discrepancies.
                  </p>
                </div>
              </TabsContent>
            ) : (
              <>
                {/* TAB 1: ANOMALY RADAR */}
                <TabsContent value="radar" className="mt-0">
                  <div className="space-y-4">
                  {/* Manual Municipal Roll Valuation Inputs */}
                  <div className="p-3 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100/50 dark:bg-surface-800/40 space-y-2.5">
                    <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">
                      Municipal Roll Figures (Rates Statement)
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {parcelProvidedGv2025 === null && (
                        <div>
                          <label htmlFor={gv2025InputId} className="block text-[10px] font-medium text-surface-600 dark:text-surface-400 mb-0.5">
                            GV2025 Roll Valuation (ZAR) <span className="text-state-error">*</span>
                          </label>
                          <input
                            id={gv2025InputId}
                            type="number"
                            min={100000}
                            step={50000}
                            value={manualGv2025Input}
                            onChange={(e) => {
                              setManualGv2025Input(e.target.value);
                              setProposedValueInput(null);
                            }}
                            placeholder="e.g. 3200000"
                            className="w-full rounded border border-surface-300 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 px-2 py-1.5 text-xs text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          />
                        </div>
                      )}
                      <div>
                        <label htmlFor={gv2022InputId} className="block text-[10px] font-medium text-surface-600 dark:text-surface-400 mb-0.5">
                          GV2022 Roll Valuation (ZAR, optional)
                        </label>
                        <input
                          id={gv2022InputId}
                          type="number"
                          min={100000}
                          step={50000}
                          value={manualGv2022Input}
                          onChange={(e) => {
                            setManualGv2022Input(e.target.value);
                            setProposedValueInput(null);
                          }}
                          placeholder="From 2022 rates statement"
                          className="w-full rounded border border-surface-300 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 px-2 py-1.5 text-xs text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Dual Roll Comparison Cards */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100/50 dark:bg-surface-800/40">
                      <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">
                        GV2022 Certified Roll
                      </div>
                      <div className="text-base font-semibold text-surface-800 dark:text-surface-100 mt-1">
                        {analysis.previousRoll === null
                          ? 'Not provided'
                          : `R ${analysis.previousRoll.marketValueZar.toLocaleString()}`}
                      </div>
                      <div className="text-[10px] text-surface-500 mt-0.5">
                        {analysis.previousRoll === null
                          ? 'Optional rates statement baseline'
                          : `Rates: R ${analysis.previousRoll.monthlyRatesZar.toLocaleString()}/mo`}
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-state-error-border bg-state-error-bg">
                      <div className="text-[10px] uppercase font-bold text-state-error tracking-wider flex items-center justify-between">
                        <span>GV2025 Certified Roll</span>
                        {!isRollValuationMissing && analysis.percentageChange !== null && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-state-error-bg text-state-error font-bold">
                            {analysis.percentageChange >= 0 ? '+' : ''}{analysis.percentageChange}%
                          </span>
                        )}
                      </div>
                      <div className="text-base font-semibold text-state-error mt-1">
                        {isRollValuationMissing
                          ? 'Not provided'
                          : `R ${analysis.currentRoll.marketValueZar.toLocaleString()}`}
                      </div>
                      <div className="text-[10px] text-state-error/80 dark:text-state-error mt-0.5">
                        {isRollValuationMissing
                          ? 'Enter GV2025 value above'
                          : `Rates: R ${analysis.currentRoll.monthlyRatesZar.toLocaleString()}/mo`}
                      </div>
                    </div>
                  </div>

                  {/* Anomaly Severity Gauge */}
                  <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100/50 dark:bg-surface-800/40">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-surface-900 dark:text-surface-100 flex items-center gap-1.5">
                        <AlertTriangle className={`w-4 h-4 ${analysis.anomalySeverity === 'CRITICAL' ? 'text-state-error' : 'text-state-warning'}`} />
                        Overvaluation Severity Index
                      </span>
                      <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                        analysis.anomalyScore === null
                          ? 'bg-surface-200 dark:bg-surface-700 text-surface-600 dark:text-surface-300'
                          : analysis.anomalySeverity === 'CRITICAL'
                          ? 'bg-state-error-bg text-state-error'
                          : analysis.anomalySeverity === 'HIGH'
                          ? 'bg-state-warning-bg text-state-warning'
                          : 'bg-state-success-bg text-state-success'
                      }`}>
                        {analysis.anomalyScore === null
                          ? 'BASELINE NEEDED'
                          : `${analysis.anomalySeverity} (${analysis.anomalyScore}/100)`}
                      </span>
                    </div>

                    <div className="w-full h-2.5 rounded-full bg-surface-200 dark:bg-surface-700 overflow-hidden mb-2">
                      <div
                        className={`h-full transition-all duration-500 rounded-full ${
                          (analysis.anomalyScore ?? 0) > 75
                            ? 'bg-state-error'
                            : (analysis.anomalyScore ?? 0) > 50
                              ? 'bg-state-warning'
                              : 'bg-state-success'
                        }`}
                        style={{ width: `${analysis.anomalyScore ?? 0}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-surface-500">
                      <span>Suburb Median Growth: +{analysis.suburbMedianPercentageChange}%</span>
                      <span className="font-semibold text-surface-700 dark:text-surface-300">
                        {analysis.relativeAnomalyDelta === null
                          ? 'Enter GV2022 to calculate variance'
                          : `Variance vs Median: ${analysis.relativeAnomalyDelta >= 0 ? '+' : ''}${analysis.relativeAnomalyDelta} pts`}
                      </span>
                    </div>
                  </div>

                  {/* Cumulative Financial Savings Hero Card */}
                  <div className="p-4 rounded-xl border border-state-success-border bg-state-success-bg">
                    <div className="text-[10px] uppercase font-bold text-state-success tracking-wider flex items-center justify-between">
                      <span>Potential Statutory Rates Relief</span>
                      <span className="text-[9px] px-2 py-0.5 rounded-full bg-state-success-bg text-state-success font-bold">
                        Viability: {analysis.appealViability}
                      </span>
                    </div>

                    <div className="text-2xl font-bold text-state-success mt-1">
                      R {analysis.potentialFiveYearCycleSavingsZar.toLocaleString()} ZAR
                    </div>
                    <div className="text-xs text-state-success font-medium mt-0.5">
                      Cumulative 5-Year General Valuation Cycle Savings
                    </div>

                    <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-state-success/60 dark:border-state-success-border text-xs">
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
              </TabsContent>

              {/* TAB 2: GROUNDS & EVIDENCE */}
              <TabsContent value="grounds" className="mt-0">
                <div className="space-y-4">
                  {/* Proposed Market Value Adjustment Slider */}
                  <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-100/50 dark:bg-surface-800/40">
                    <div className="flex justify-between items-center mb-1">
                      <label htmlFor={proposedSliderId} className="text-xs font-semibold text-surface-900 dark:text-surface-100">
                        Proposed Fair Market Value
                      </label>
                      <span className="text-xs font-bold text-primary-600 dark:text-primary-400 font-mono">
                        {isRollValuationMissing ? '—' : `R ${effectiveProposedValue.toLocaleString()}`}
                      </span>
                    </div>
                    <p className="text-[11px] text-surface-500 mb-3">
                      Adjust your proposed valuation as of 1 July 2025 to re-simulate rates impact.
                    </p>

                    {(() => {
                      const sliderMin = analysis.previousRoll
                        ? Math.max(100000, Math.round(analysis.previousRoll.marketValueZar * 0.9))
                        : Math.max(100000, Math.round(analysis.currentRoll.marketValueZar * 0.5));
                      const sliderMax = Math.max(sliderMin + 50000, analysis.currentRoll.marketValueZar);
                      const sliderVal = Math.min(sliderMax, Math.max(sliderMin, effectiveProposedValue));
                      return (
                        <>
                          <input
                            id={proposedSliderId}
                            type="range"
                            min={sliderMin}
                            max={sliderMax}
                            step={50000}
                            disabled={isRollValuationMissing}
                            value={sliderVal}
                            onChange={(e) => setProposedValueInput(Number(e.target.value))}
                            className="w-full accent-primary-500 cursor-pointer disabled:opacity-50"
                          />
                          <div className="flex justify-between text-[10px] text-surface-500 mt-1">
                            <span>
                              {analysis.previousRoll
                                ? `GV2022: R ${analysis.previousRoll.marketValueZar.toLocaleString()}`
                                : `Min: R ${sliderMin.toLocaleString()}`}
                            </span>
                            <span>Roll: R {analysis.currentRoll.marketValueZar.toLocaleString()}</span>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  {/* Statutory Grounds Checkboxes */}
                  <div className="space-y-2">
                    <span className="text-xs font-semibold text-surface-900 dark:text-surface-100 block">
                      Select MPRA Section 49 Grounds
                    </span>
                    {analysis.statutoryGrounds.map((ground) => {
                      const isChecked = selectedGrounds.includes(ground.code);
                      return (
                        <label
                          key={ground.code}
                          className={`block p-3 rounded-lg border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-focus-ring ${
                            isChecked
                              ? 'border-primary-500 bg-primary-500/5 dark:bg-primary-950/20'
                              : 'border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/30'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleGround(ground.code)}
                              className="mt-0.5 accent-primary-500 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
                        </label>
                      );
                    })}
                  </div>

                  {/* Comparable Sales Evidence Editor */}
                  <ComparableSalesEvidenceEditor
                    subjectParcel={{
                      erfNumber: analysis.erfNumber,
                      suburb: analysis.suburb,
                      coordinates: coordinates ?? analysis.coordinates,
                      areaSqm: analysis.cadastralExtentM2,
                      zoning: analysis.zoningActual,
                      municipalValuationZar: effectiveGv2025Zar,
                    }}
                    comparables={comparables}
                    onChange={setComparables}
                    density="compact"
                  />

                  {/* Motivation Statement */}
                  <div className="space-y-1.5">
                    <label htmlFor={motivationTextareaId} className="text-xs font-semibold text-surface-900 dark:text-surface-100 block">
                      Statement of Reasons & Motivation
                    </label>
                    <textarea
                      id={motivationTextareaId}
                      rows={4}
                      value={motivationText}
                      onChange={(e) => setMotivationText(e.target.value)}
                      className="w-full text-xs p-2.5 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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
              </TabsContent>

              {/* TAB 3: GENERATE & SIGN PACKET */}
              <TabsContent value="packet" className="mt-0">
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
                  <ObjectorParticularsFieldset form={objectorForm} density="compact" />

                  {/* Summary & Action */}
                  <div className="p-3 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100/40 dark:bg-surface-800/30 text-xs space-y-1.5">
                    <div className="flex justify-between font-semibold">
                      <span>GV2022 Roll Baseline:</span>
                      <span className="text-surface-700 dark:text-surface-300">
                        {analysis.previousRoll === null
                          ? 'Not provided'
                          : `R ${analysis.previousRoll.marketValueZar.toLocaleString()}`}
                      </span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span>Certified Roll Valuation:</span>
                      <span className="text-state-error">
                        {isRollValuationMissing
                          ? 'Not provided'
                          : `R ${analysis.currentRoll.marketValueZar.toLocaleString()}`}
                      </span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span>Proposed Fair Value:</span>
                      <span className="text-state-success">
                        {isRollValuationMissing ? '—' : `R ${effectiveProposedValue.toLocaleString()}`}
                      </span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span>Projected 5-Yr Tax Relief:</span>
                      <span className="text-state-success">R {analysis.potentialFiveYearCycleSavingsZar.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between text-surface-500 text-[11px]">
                      <span>Evidence Attached:</span>
                      <span>{comparables.filter(c => c.selected).length} Comparable Sales · {selectedGrounds.length} Grounds</span>
                    </div>
                  </div>

                  {/* Data Accuracy Attestation */}
                  <label
                    htmlFor={attestationCheckboxId}
                    className="flex cursor-pointer items-start gap-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900/50 p-2.5 text-[11px] text-surface-700 dark:text-surface-300"
                  >
                    <input
                      id={attestationCheckboxId}
                      type="checkbox"
                      checked={evidenceAttested}
                      onChange={(e) => setEvidenceAttested(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-surface-300 accent-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                    <span>
                      I confirm that manually entered roll valuations (GV2022/GV2025) and comparable sales match my official City of Cape Town rates statement or Deeds Office records.
                    </span>
                  </label>

                  {isRollValuationMissing && (
                    <p className="text-[11px] text-state-warning font-medium">
                      Enter the certified GV2025 roll valuation in Anomaly Radar before assembling the packet.
                    </p>
                  )}

                  {!objectorForm.isValid && (
                    <p className="text-[11px] text-surface-600 dark:text-surface-400">
                      Complete all required objector particulars above before assembling the Section 49 packet.
                    </p>
                  )}

                  {!evidenceAttested && (
                    <p className="text-[11px] text-surface-600 dark:text-surface-400">
                      Confirm the records accuracy attestation above before assembling the PDF.
                    </p>
                  )}

                  <Button
                    variant="default"
                    className="w-full py-2.5 flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 text-surface-50 font-medium"
                    onClick={handleGeneratePacket}
                    disabled={isGenerating || isRollValuationMissing || !objectorForm.isValid || !evidenceAttested}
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
                      className="p-4 rounded-xl border border-state-success-border bg-state-success-bg space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-state-success flex items-center gap-1.5">
                          <Check className="w-4 h-4 text-state-success" />
                          Objection Dossier Ready
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-state-success-border bg-state-success-bg text-state-success">
                          {generatedPacket.objectionNumber}
                        </span>
                      </div>

                      <p className="text-[11px] text-state-success/90 dark:text-state-success">
                        2-page certified MPRA Section 49 Objection notice generated with comparative sales schedule, statutory ground citations, and signature schedule.
                      </p>

                      <Button
                        variant="default"
                        className="w-full flex items-center justify-center gap-2 bg-state-success-solid hover:bg-state-success-solid/90 text-white"
                        onClick={handleDownloadPdf}
                      >
                        <Download className="w-4 h-4" />
                        <span>Download Certified Objection Form (PDF)</span>
                      </Button>
                    </motion.div>
                  )}
                </div>
              </TabsContent>
            </>
          )}
        </div>
        </Tabs>
      </motion.div>
    </AnimatePresence>
  );
};
