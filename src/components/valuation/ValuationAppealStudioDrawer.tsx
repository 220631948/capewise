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
 *   - 2026-12-28: Wired shared useFocusRestoration hook ('valuation-appeal')
 *     for synchronous keyboard focus restoration on close and Escape dismissal.
 *   - 2026-09-04: Created for Track B Statutory Valuation Anomaly & Appeal Engine wave.
 *   - Strictly utilizes surface-* and primary-* design tokens from index.css.
 *   - Adheres to zero raw alerts policy via useToast.
 *   - 2026-12-21: Removed placeholder objector defaults, added useAuth pre-fill,
 *     explicit label bindings, and shared MPRA Section 49 validation guards.
 *   - 2026-12-24: Refactored objector form state and fieldset JSX to shared
 *     useObjectorParticularsForm hook and ObjectorParticularsFieldset component.
 *   - 2026-12-28: Migrated to shared NonModalDrawer (@radix-ui/react-dialog, modal={false},
 *     portal={false}, showOverlay={false}) with NonModalDrawerTitle for WCAG 2.2
 *     SC 2.4.3 focus restoration and SC 2.1.1 Escape dismissal.
 *
 * AI AGENT NOTES:
 *   - Coordinates must adhere to EPSG:4326 standard [longitude, latitude].
 *   - CoCT rate calculations conform to AGENTS.md §5.
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useId, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useFocusRestoration } from '@/hooks/useFocusRestoration';
import { NonModalDrawer, NonModalDrawerTitle } from '@/components/ui/Sheet';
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
import { IconButton } from '@/components/ui/IconButton';
import { useToast } from '@/components/ui/useToast';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { ObjectorParticularsFieldset } from '@/components/valuation/ObjectorParticularsFieldset';
import { useObjectorParticularsForm } from '@/components/valuation/useObjectorParticularsForm';
import { VerifiedComparablesEditor } from '@/components/valuation/VerifiedComparablesEditor';
import { validateSection49EvidenceGate } from '@/lib/comparableEvidenceValidation';
import { ValuationAppealService } from '@/services/valuationAppealService';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import type {
  ValuationAnomalyAnalysis,
  MpraObjectionFormType,
  MpraObjectionPacketResponse,
  ComparableAppealEvidence,
  SuburbRollBenchmark,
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
  const gv2022InputId = useId();

  const [activeTab, setActiveTab] = useState<'radar' | 'grounds' | 'packet'>('radar');
  const [formType, setFormType] = useState<MpraObjectionFormType>('FORM_A_RESIDENTIAL');
  const [manualGv2022BaselineZar, setManualGv2022BaselineZar] = useState<number | null>(null);
  const [proposedValueInput, setProposedValueInput] = useState<number | null>(null);
  const [selectedGrounds, setSelectedGrounds] = useState<string[]>(['OVERSTATED_MARKET_VALUE']);
  const [motivationText, setMotivationText] = useState<string>('');
  const [comparables, setComparables] = useState<ComparableAppealEvidence[]>([]);
  const [suburbBenchmark, setSuburbBenchmark] = useState<SuburbRollBenchmark | null>(null);
  const [suburbBenchmarkNotice, setSuburbBenchmarkNotice] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generatedPacket, setGeneratedPacket] = useState<MpraObjectionPacketResponse | null>(null);

  const objectorForm = useObjectorParticularsForm({
    parcelAddress: selectedParcel?.address,
  });

  // Fetch live CoCT suburb roll benchmark when selectedParcel changes
  useEffect(() => {
    if (!selectedParcel?.suburb) {
      setSuburbBenchmark(null);
      setSuburbBenchmarkNotice(null);
      return;
    }
    const controller = new AbortController();
    (async () => {
      try {
        const res = await ValuationAppealService.fetchSuburbBenchmark(selectedParcel.suburb, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setSuburbBenchmark(res.matched);
        setSuburbBenchmarkNotice(res.unavailableReason);
      } catch (err: unknown) {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
        setSuburbBenchmark(null);
        setSuburbBenchmarkNotice(
          err instanceof Error
            ? err.message
            : 'Live City of Cape Town suburb benchmark is temporarily unavailable.'
        );
      }
    })();
    return () => controller.abort();
  }, [selectedParcel?.suburb]);

  const effectiveRollValuationZar = selectedParcel
    ? (selectedParcel.valuationZar || selectedParcel.lastValuation || null)
    : null;

  const effectiveGv2022BaselineZar =
    manualGv2022BaselineZar !== null && manualGv2022BaselineZar > 0
      ? manualGv2022BaselineZar
      : (selectedParcel?.historicValuations?.['GV2022'] ??
          selectedParcel?.historicValuations?.['2022'] ??
          null);

  const currentRollRecord = useMemo(() => {
    if (!selectedParcel || !effectiveRollValuationZar || effectiveRollValuationZar <= 0) return null;
    return ValuationAppealService.computeValuationRollRecord(
      'GV2025',
      effectiveRollValuationZar,
      selectedParcel.extentM2 ?? 500,
      selectedParcel.zoningCode ?? 'SR1'
    );
  }, [selectedParcel, effectiveRollValuationZar]);

  // 1. Compute Anomaly Analysis when both GV2025 roll value and GV2022 baseline are present
  const analysis: ValuationAnomalyAnalysis | null = useMemo(() => {
    if (
      !selectedParcel ||
      !effectiveRollValuationZar ||
      effectiveRollValuationZar <= 0 ||
      !effectiveGv2022BaselineZar ||
      effectiveGv2022BaselineZar <= 0
    ) {
      return null;
    }
    const parcelRecord = {
      erfNumber: selectedParcel.erfNumber,
      suburb: selectedParcel.suburb,
      address: selectedParcel.address,
      allotmentArea: selectedParcel.allotmentArea,
      zoning: selectedParcel.zoningCode,
      areaSqm: selectedParcel.extentM2,
      valuation: effectiveRollValuationZar,
      historicValuations: selectedParcel.historicValuations,
      coordinates: coordinates || undefined
    };
    return ValuationAppealService.analyzeParcelValuationAnomaly(
      parcelRecord,
      effectiveGv2022BaselineZar,
      proposedValueInput || undefined,
      {
        suburbMedianPercentageChange: suburbBenchmark?.valueChangePct ?? null,
        suburbBenchmarkSource: suburbBenchmark?.provenanceBadge ?? null,
        verifiedComparables: comparables,
      }
    );
  }, [
    selectedParcel,
    effectiveRollValuationZar,
    effectiveGv2022BaselineZar,
    coordinates,
    proposedValueInput,
    suburbBenchmark,
    comparables,
  ]);

  const evidenceGate = useMemo(
    () =>
      validateSection49EvidenceGate({
        selectedGrounds,
        comparables,
        gv2022BaselineZar: effectiveGv2022BaselineZar,
      }),
    [selectedGrounds, comparables, effectiveGv2022BaselineZar]
  );

  // Sync state when parcel changes
  useEffect(() => {
    if (!selectedParcel) return;
    const historic =
      selectedParcel.historicValuations?.['GV2022'] ??
      selectedParcel.historicValuations?.['2022'] ??
      null;
    setManualGv2022BaselineZar(historic && historic > 0 ? historic : null);
    setProposedValueInput(null);
    setComparables([]);
    setGeneratedPacket(null);
    const rollVal = selectedParcel.valuationZar || selectedParcel.lastValuation || 0;
    const isComm = /^(GB|MU|GI|B|C|IN)/i.test((selectedParcel.zoningCode || 'SR1').trim());
    setFormType(isComm ? 'FORM_B_COMMERCIAL' : 'FORM_A_RESIDENTIAL');
    setSelectedGrounds(['OVERSTATED_MARKET_VALUE']);
    setMotivationText(
      rollVal > 0
        ? `Formal Objection under Section 49 of the Local Government: Municipal Property Rates Act (Act 6 of 2004) against the GV2025 valuation of R ${rollVal.toLocaleString()}. Supported by user-supplied verified comparable sales and statutory ground particulars.`
        : 'Formal Objection under Section 49 of the Local Government: Municipal Property Rates Act (Act 6 of 2004).'
    );
  }, [selectedParcel]);

  const toggleGround = (code: string) => {
    setSelectedGrounds(prev =>
      prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]
    );
  };

  const handleGeneratePacket = async () => {
    if (!selectedParcel || !currentRollRecord) return;
    if (!evidenceGate.isComplete) {
      toast({
        title: 'Supporting Evidence Incomplete',
        description: evidenceGate.missingReasons[0],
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

    setIsGenerating(true);
    try {
      const activeCoords: [number, number] = coordinates && coordinates[0] !== 0 && coordinates[1] !== 0
        ? coordinates
        : [18.4241, -33.9249];

      const effectiveProposed =
        proposedValueInput || analysis?.fairMarketEstimateZar || currentRollRecord.marketValueZar;

      const payload = {
        formType,
        erfNumber: selectedParcel.erfNumber,
        suburb: selectedParcel.suburb,
        allotmentArea: selectedParcel.allotmentArea || selectedParcel.suburb,
        streetAddress: selectedParcel.address || `${selectedParcel.erfNumber} Main Road, ${selectedParcel.suburb}`,
        objector: objectorForm.sanitized,
        previousValuationZar: effectiveGv2022BaselineZar,
        rollValuationZar: currentRollRecord.marketValueZar,
        proposedValuationZar: effectiveProposed,
        currentRatesMonthlyZar: currentRollRecord.monthlyRatesZar,
        proposedRatesMonthlyZar: SpatialComputationService.coctMonthlyRates(
          effectiveProposed,
          currentRollRecord.isCommercial
        ),
        suburbMedianPercentageChange: suburbBenchmark?.valueChangePct ?? null,
        suburbBenchmarkSource: suburbBenchmark?.provenanceBadge ?? null,
        selectedGrounds,
        motivationNarrative: motivationText,
        selectedComparables: evidenceGate.validSelectedComparables,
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const { restoreFocus } = useFocusRestoration({
    isOpen,
    overlayId: 'valuation-appeal',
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
      className="fixed top-16 right-4 bottom-8 w-[540px] max-w-[calc(100vw-2rem)] z-40 flex flex-col"
    >
      <AnimatePresence>
        <motion.div
          initial={{ opacity: 0, x: 380 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 380 }}
          transition={{ type: 'spring', damping: 26, stiffness: 280 }}
          className="w-full h-full bg-elevated/95 backdrop-blur-md rounded-xl border border-border-default shadow-2xl flex flex-col overflow-hidden text-fg-primary"
        >
          {/* Header */}
          <div className="p-4 border-b border-border-default bg-muted/70 flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <div className="p-2 rounded-lg bg-primary-500/10 text-primary-500 dark:text-primary-400">
                <Scale className="w-5 h-5" />
              </div>
              <div>
                <NonModalDrawerTitle asChild>
                  <h2
                    ref={headingRef}
                    tabIndex={-1}
                    className="text-sm font-semibold tracking-tight text-fg-primary flex items-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                  >
                    Valuation Anomaly & Appeal Studio
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-300 font-bold">
                      MPRA §49
                    </span>
                  </h2>
                </NonModalDrawerTitle>
              <p className="text-xs text-fg-secondary">
                {selectedParcel
                  ? `Erf ${selectedParcel.erfNumber} · ${selectedParcel.suburb} (GV2022 vs GV2025)`
                  : 'Select a parcel to evaluate statutory valuation anomalies'}
              </p>
            </div>
          </div>
          <IconButton
            type="button"
            size="compact"
            icon={X}
            label="Close Appeal Studio"
            onClick={handleClose}
            iconClassName="w-5 h-5"
            className="rounded-lg text-fg-secondary hover:text-fg-primary hover:bg-muted/50"
          />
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
            className="bg-muted/40 px-3 pt-2 gap-1 text-xs"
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
            {!selectedParcel || !currentRollRecord ? (
              <TabsContent value={activeTab} className="mt-0">
                <div className="flex flex-col items-center justify-center h-64 text-center text-fg-secondary">
                  <Scale className="w-10 h-10 text-fg-secondary mb-2 opacity-50" />
                  <p className="text-sm font-medium">No Parcel Selected</p>
                  <p className="text-xs text-fg-secondary mt-1 max-w-xs">
                    Click any cadastral parcel on the map or select from property search to evaluate valuation discrepancies.
                  </p>
                </div>
              </TabsContent>
            ) : (
              <>
                {/* TAB 1: ANOMALY RADAR */}
                <TabsContent value="radar" className="mt-0">
                  <div className="space-y-4">
                  {/* Manual GV2022 Baseline Input */}
                  <div className="p-3 rounded-lg border border-border-default bg-muted/50 space-y-1.5">
                    <label htmlFor={gv2022InputId} className="text-[11px] font-semibold text-fg-primary block">
                      Certified GV2022 Baseline Valuation (ZAR)
                    </label>
                    <input
                      id={gv2022InputId}
                      type="number"
                      min={50000}
                      step={25000}
                      value={manualGv2022BaselineZar ?? ''}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setManualGv2022BaselineZar(Number.isFinite(val) && val > 0 ? val : null);
                      }}
                      placeholder="Enter prior GV2022 roll value (e.g. 3400000)"
                      className="w-full rounded border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    />
                    <p className="text-[10px] text-fg-secondary">
                      CapeWise never estimates GV2022 baselines. Enter the value from your prior CoCT valuation notice.
                    </p>
                  </div>

                  {/* Live Suburb Benchmark Notice */}
                  {suburbBenchmark && suburbBenchmark.valueChangePct !== null ? (
                    <div className="p-2.5 rounded-lg border border-primary-500/30 bg-primary-500/5 text-[11px] text-fg-secondary">
                      <span className="font-semibold text-fg-primary">Live CoCT Suburb Benchmark ({suburbBenchmark.suburb}):</span>{' '}
                      {suburbBenchmark.valueChangePct >= 0 ? '+' : ''}{suburbBenchmark.valueChangePct}% median change (GV2022 → GV2025)
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-lg border border-state-warning/40 bg-state-warning/10 text-[11px] text-fg-secondary">
                      {suburbBenchmarkNotice || `Live City of Cape Town suburb benchmark unavailable for ${selectedParcel.suburb}.`}
                    </div>
                  )}

                  {/* Dual Roll Comparison Cards */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg border border-border-default bg-muted/50">
                      <div className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider">
                        GV2022 Certified Roll
                      </div>
                      <div className="text-base font-semibold text-fg-primary mt-1">
                        {analysis
                          ? `R ${analysis.previousRoll.marketValueZar.toLocaleString()}`
                          : 'Not entered'}
                      </div>
                      <div className="text-[10px] text-fg-secondary mt-0.5">
                        {analysis
                          ? `Rates: R ${analysis.previousRoll.monthlyRatesZar.toLocaleString()}/mo`
                          : 'Enter baseline above'}
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-state-error-border bg-state-error-bg">
                      <div className="text-[10px] uppercase font-bold text-state-error tracking-wider flex items-center justify-between">
                        <span>GV2025 Certified Roll</span>
                        {analysis && (
                          <span className="text-caption px-1.5 py-0.5 rounded bg-state-error-bg text-state-error font-bold">
                            {analysis.percentageChange >= 0 ? '+' : ''}{analysis.percentageChange}%
                          </span>
                        )}
                      </div>
                      <div className="text-base font-semibold text-state-error mt-1">
                        R {currentRollRecord.marketValueZar.toLocaleString()}
                      </div>
                      <div className="text-[10px] text-state-error/80 dark:text-state-error mt-0.5">
                        Rates: R {currentRollRecord.monthlyRatesZar.toLocaleString()}/mo
                      </div>
                    </div>
                  </div>

                  {/* Anomaly Severity Gauge */}
                  {analysis && (
                  <div className="p-4 rounded-xl border border-border-default bg-muted/50">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-fg-primary flex items-center gap-1.5">
                        <AlertTriangle className={`w-4 h-4 ${analysis.anomalySeverity === 'CRITICAL' ? 'text-state-error' : 'text-state-warning'}`} />
                        Overvaluation Severity Index
                      </span>
                      <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                        analysis.anomalySeverity === 'CRITICAL'
                          ? 'bg-state-error-bg text-state-error'
                          : analysis.anomalySeverity === 'HIGH'
                          ? 'bg-state-warning-bg text-state-warning'
                          : 'bg-state-success-bg text-state-success'
                      }`}>
                        {analysis.anomalySeverity} ({analysis.anomalyScore}/100)
                      </span>
                    </div>

                    <div className="w-full h-2.5 rounded-full bg-muted overflow-hidden mb-2">
                      <div
                        className={`h-full transition-all duration-500 rounded-full ${
                          analysis.anomalyScore > 75 ? 'bg-state-error' : analysis.anomalyScore > 50 ? 'bg-state-warning' : 'bg-state-success'
                        }`}
                        style={{ width: `${analysis.anomalyScore}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-fg-secondary">
                      <span>
                        Suburb Median Growth:{' '}
                        {analysis.suburbMedianPercentageChange !== null
                          ? `${analysis.suburbMedianPercentageChange >= 0 ? '+' : ''}${analysis.suburbMedianPercentageChange}%`
                          : 'Unavailable'}
                      </span>
                      <span className="font-semibold text-fg-secondary">
                        {analysis.relativeAnomalyDelta !== null
                          ? `Relative Variance: ${analysis.relativeAnomalyDelta >= 0 ? '+' : ''}${analysis.relativeAnomalyDelta}% pts`
                          : `Parcel Change: ${analysis.percentageChange >= 0 ? '+' : ''}${analysis.percentageChange}%`}
                      </span>
                    </div>
                  </div>
                  )}

                  {/* Cumulative Financial Savings Hero Card */}
                  {analysis && (
                  <div className="p-4 rounded-xl border border-state-success-border bg-state-success-bg">
                    <div className="text-[10px] uppercase font-bold text-state-success tracking-wider flex items-center justify-between">
                      <span>Potential Statutory Rates Relief</span>
                      <span className="text-caption px-2 py-0.5 rounded-full bg-state-success-bg text-state-success font-bold">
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
                        <span className="text-fg-secondary text-[10px] block">Monthly Rates Relief</span>
                        <span className="font-semibold text-fg-primary">
                          R {analysis.potentialMonthlySavingsZar.toLocaleString()} / mo
                        </span>
                      </div>
                      <div>
                        <span className="text-fg-secondary text-[10px] block">Annual Rates Relief</span>
                        <span className="font-semibold text-fg-primary">
                          R {analysis.potentialAnnualSavingsZar.toLocaleString()} / yr
                        </span>
                      </div>
                    </div>
                  </div>
                  )}

                  {/* Summary Cadastral Facts */}
                  <div className="p-3 rounded-lg border border-border-default bg-muted/40 text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-fg-secondary">Zoning Code</span>
                      <span className="font-mono font-medium">{currentRollRecord.zoningCode}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-fg-secondary">Extent</span>
                      <span>{currentRollRecord.extentM2.toLocaleString()} m²</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-fg-secondary">CoCT Rate Factor</span>
                      <span className="font-mono">{currentRollRecord.rateFactor} ({currentRollRecord.ratingCategory})</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-fg-secondary">Statutory Rebate</span>
                      <span>R {currentRollRecord.exemptValueZar.toLocaleString()}</span>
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
                  <div className="p-4 rounded-xl border border-border-default bg-muted/50">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-xs font-semibold text-fg-primary">
                        Proposed Fair Market Value
                      </span>
                      <span className="text-xs font-bold text-primary-600 dark:text-primary-400 font-mono">
                        R {(proposedValueInput || analysis?.fairMarketEstimateZar || currentRollRecord.marketValueZar).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[11px] text-fg-secondary mb-3">
                      Adjust your proposed valuation as of 1 July 2025 to re-simulate rates impact.
                    </p>

                    <input
                      type="range"
                      min={Math.round((analysis?.previousRoll.marketValueZar ?? currentRollRecord.marketValueZar * 0.5) * 0.9)}
                      max={currentRollRecord.marketValueZar}
                      step={50000}
                      value={proposedValueInput || analysis?.fairMarketEstimateZar || currentRollRecord.marketValueZar}
                      onChange={(e) => setProposedValueInput(Number(e.target.value))}
                      className="w-full accent-primary-500 cursor-pointer"
                    />

                    <div className="flex justify-between text-[10px] text-fg-secondary mt-1">
                      <span>
                        Baseline: R {(analysis?.previousRoll.marketValueZar ?? Math.round(currentRollRecord.marketValueZar * 0.5)).toLocaleString()}
                      </span>
                      <span>Roll: R {currentRollRecord.marketValueZar.toLocaleString()}</span>
                    </div>
                  </div>

                  {/* Statutory Grounds Checkboxes */}
                  <div className="space-y-2">
                    <span className="text-xs font-semibold text-fg-primary block">
                      Select MPRA Section 49 Grounds
                    </span>
                    {(analysis?.statutoryGrounds ?? [
                      {
                        code: 'OVERSTATED_MARKET_VALUE',
                        label: 'Overstated Market Value (Section 49(1)(a))',
                        strength: 'MODERATE',
                        description: 'Object to the GV2025 market valuation with a verified GV2022 baseline and comparable sales.',
                      },
                      {
                        code: 'INCORRECT_CATEGORY',
                        label: 'Rating Category Misclassification (Section 49(1)(b))',
                        strength: 'EVIDENTIARY',
                        description: 'Challenge an incorrect residential or commercial rating category.',
                      },
                      {
                        code: 'EXTENT_MISMATCH',
                        label: 'Extent / Cadastral Boundary Discrepancy (Section 49(1)(c))',
                        strength: 'EVIDENTIARY',
                        description: 'Challenge a municipal roll extent mismatch against the Surveyor-General diagram.',
                      },
                      {
                        code: 'ADVERSE_ENCUMBRANCE',
                        label: 'Adverse Physical Encumbrances & Overlays (Section 49(1)(d))',
                        strength: 'MODERATE',
                        description: 'Cite servitudes, heritage overlays, or flood line restrictions not deducted in mass appraisal.',
                      },
                    ]).map((ground) => {
                      const isChecked = selectedGrounds.includes(ground.code);
                      return (
                        <label
                          key={ground.code}
                          className={`block p-3 rounded-lg border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-focus-ring ${
                            isChecked
                              ? 'border-primary-500 bg-primary-500/5 dark:bg-primary-950/20'
                              : 'border-border-default bg-muted/40'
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
                              <div className="font-semibold text-fg-primary flex items-center justify-between">
                                <span>{ground.label}</span>
                                <span className="text-caption px-1.5 py-0.2 rounded bg-muted font-mono">
                                  {ground.strength}
                                </span>
                              </div>
                              <p className="text-[11px] text-fg-secondary mt-0.5 leading-relaxed">
                                {ground.description}
                              </p>
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  {/* Manual Verified Comparable Sales Editor */}
                  <VerifiedComparablesEditor
                    comparables={comparables}
                    onChange={setComparables}
                    defaultSuburb={selectedParcel.suburb}
                    subjectRollValuationZar={currentRollRecord.marketValueZar}
                    requiresMarketEvidence={selectedGrounds.includes('OVERSTATED_MARKET_VALUE')}
                    density="compact"
                  />

                  {/* Motivation Statement */}
                  <div className="space-y-1.5">
                    <span className="text-xs font-semibold text-fg-primary block">
                      Statement of Reasons & Motivation
                    </span>
                    <textarea
                      rows={4}
                      value={motivationText}
                      onChange={(e) => setMotivationText(e.target.value)}
                      className="w-full text-xs p-2.5 rounded-lg border border-border-control bg-elevated text-fg-primary focus:outline-none focus:ring-1 focus:ring-primary-500"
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
                  <div className="p-3 rounded-lg border border-border-default bg-muted/40">
                    <span className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider block mb-2">
                      Statutory Form Category (MPRA Section 49 / 50)
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setFormType('FORM_A_RESIDENTIAL')}
                        className={`py-2 px-3 rounded-md text-xs font-semibold border transition-colors ${
                          formType === 'FORM_A_RESIDENTIAL'
                            ? 'border-primary-500 bg-primary-fill text-fg-on-primary'
                            : 'border-border-default bg-elevated text-fg-secondary'
                        }`}
                      >
                        Form A: Residential
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormType('FORM_B_COMMERCIAL')}
                        className={`py-2 px-3 rounded-md text-xs font-semibold border transition-colors ${
                          formType === 'FORM_B_COMMERCIAL'
                            ? 'border-primary-500 bg-primary-fill text-fg-on-primary'
                            : 'border-border-default bg-elevated text-fg-secondary'
                        }`}
                      >
                        Form B: Commercial
                      </button>
                    </div>
                  </div>

                  {/* Objector Particulars Form */}
                  <ObjectorParticularsFieldset form={objectorForm} density="compact" />

                  {/* Summary & Action */}
                  <div className="p-3 rounded-lg border border-border-default bg-muted/40 text-xs space-y-1.5">
                    <div className="flex justify-between font-semibold">
                      <span>Certified Roll Valuation:</span>
                      <span className="text-state-error">R {currentRollRecord.marketValueZar.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span>Proposed Fair Value:</span>
                      <span className="text-state-success">
                        R {(proposedValueInput || analysis?.fairMarketEstimateZar || currentRollRecord.marketValueZar).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span>Projected 5-Yr Tax Relief:</span>
                      <span className="text-state-success">
                        R {(analysis?.potentialFiveYearCycleSavingsZar ?? 0).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between text-fg-secondary text-[11px]">
                      <span>Evidence Attached:</span>
                      <span>{evidenceGate.validSelectedComparables.length} Verified Comparable Sales · {selectedGrounds.length} Grounds</span>
                    </div>
                  </div>

                  {(!objectorForm.isValid || !evidenceGate.isComplete) && (
                    <div
                      role="status"
                      className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-2.5 text-[11px] text-fg-secondary space-y-1"
                    >
                      <p className="font-semibold text-fg-primary">Complete before assembling packet:</p>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {evidenceGate.missingReasons.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                        {!objectorForm.isValid && (
                          <li>Complete all required objector particulars above.</li>
                        )}
                      </ul>
                    </div>
                  )}

                  <Button
                    variant="default"
                    className="w-full py-2.5 flex items-center justify-center gap-2 bg-primary-fill hover:bg-primary-700 text-fg-on-primary font-medium"
                    onClick={handleGeneratePacket}
                    disabled={isGenerating || !objectorForm.isValid || !evidenceGate.isComplete}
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
                        className="w-full flex items-center justify-center gap-2 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid"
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
    </NonModalDrawer>
  );
};
