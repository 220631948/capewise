/**
 * ============================================================
 * FILE: src/components/valuation/ValuationAppealStudioDrawer.tsx
 * PURPOSE:
 *   Interactive floating and dockable studio drawer for CapeWise WebGIS
 *   providing municipal valuation roll discrepancy detection (GV2022 vs GV2025),
 *   overvaluation anomaly scoring, and City of Cape Town MPRA (Act 6 of 2004)
 *   Sections 50(1)(c), 52, 54, and 78 appeal dossier preparation and PDF export.
 *
 * RESPONSIBILITIES:
 *   - Render a floating, responsive drawer above MapLibre viewport
 *   - Present dual-roll comparison cards (GV2022 vs GV2025) with percentage spike
 *   - Display 0-100 Anomaly Severity Gauge and appeal viability indicator
 *   - Calculate real-time CoCT statutory rates savings (monthly, annual, 3-year CoCT cycle capped at 4 years per MPRA s32(1)(b)(i))
 *   - Enforce GV2025 closed general objection window gating (closed 2026-04-30) and route post-deadline users to s78 (SV01/GV2025) or s54
 *   - Surface automatic MPRA Section 52 compulsory Valuation Appeal Board review notice & checklist when adjustment exceeds 10%
 *   - Support Section 78(1) triggers + CoCT Revaluation Register (valuations@capetown.gov.za) handoff and Section 54 30-day deadline calculation
 *   - Collect objector particulars (Owner / Authorized Representative)
 *   - Request certified 2-page MPRA Dossier PDF generation from Express backend
 *   - Trigger instant PDF download via HTML5 Blob API
 *
 * ARCHITECTURE ROLE:
 *   Mounted in src/pages/app/MapPage.tsx and triggered from
 *   ContextualSpatialActionBar and RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - ValuationAppealStudioDrawer component
 *   - Anomaly Radar tab (dual-roll cards, severity gauge, 3-year cycle savings, s52 notice)
 *   - Grounds & Evidence tab (pathway selector, s78 triggers / s54 decision date / s50 grounds, value slider, comps table)
 *   - Generate Packet tab (objector details, Form A/B selector, closed-window gate, PDF synthesis)
 *
 * DEPENDENCIES:
 *   - React, motion/react (AnimatePresence, motion)
 *   - lucide-react icons
 *   - @/components/ui/Button, @/components/ui/IconButton, @/components/ui/Tabs
 *   - @/components/ui/useToast (useToast)
 *   - @/services/valuationAppealService (ValuationAppealService)
 *   - @/types/valuationAppeal (domain types & MPRA workflow helpers)
 *
 * DATA FLOW:
 *   Input:
 *     selectedParcel, coordinates [lng, lat] EPSG:4326, tenantId
 *   Output:
 *     Interactive rates analysis, server-rendered MPRA Appeal PDF
 *
 * CHANGE NOTES:
 *   - 2026-09-04: Created for Track B Statutory Valuation Anomaly & Appeal Engine wave.
 *   - 2026-12-21: Removed placeholder objector defaults, added useAuth pre-fill,
 *     explicit label bindings, and shared MPRA Section 50 validation guards.
 *   - 2026-12-24: Refactored objector form state and fieldset JSX to shared
 *     useObjectorParticularsForm hook and ObjectorParticularsFieldset component.
 *   - 2026-12-28: Aligned with MPRA Sections 50(1)(c), 52, 54, 78, roll-window
 *     gating, and 3-year CoCT valuation cycle (4-year MPRA s32(1)(b)(i) cap).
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
  ChevronRight,
  Clock,
  Mail,
  ShieldAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { useToast } from '@/components/ui/useToast';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { ObjectorParticularsFieldset } from '@/components/valuation/ObjectorParticularsFieldset';
import { useObjectorParticularsForm } from '@/components/valuation/useObjectorParticularsForm';
import { ValuationAppealService } from '@/services/valuationAppealService';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import {
  COCT_DEFAULT_CYCLE_YEARS,
  COCT_REVALUATION_REGISTER_EMAIL,
  MPRA_MAX_METRO_CYCLE_YEARS,
  MPRA_SECTION_78_TRIGGERS,
  clampCycleYears,
  evaluateSection52Review,
  evaluateSection54Deadline,
  isGeneralRollWindowOpen,
  type ValuationAnomalyAnalysis,
  type MpraAppealPathway,
  type MpraObjectionFormType,
  type MpraObjectionPacketResponse,
  type ComparableAppealEvidence,
  type Section78TriggerCode,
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
  const decisionDateId = useId();

  const rollWindow = useMemo(() => isGeneralRollWindowOpen('GV2025'), []);

  const [activeTab, setActiveTab] = useState<'radar' | 'grounds' | 'packet'>('radar');
  const [pathway, setPathway] = useState<MpraAppealPathway>(() =>
    rollWindow.isOpen ? 's50_general' : 's78_supplementary'
  );
  const [cycleYears, setCycleYears] = useState<number>(COCT_DEFAULT_CYCLE_YEARS);
  const [section78Triggers, setSection78Triggers] = useState<Section78TriggerCode[]>([
    'MATERIAL_VALUE_CHANGE',
  ]);
  const [decisionNoticeDate, setDecisionNoticeDate] = useState<string>('');
  const [formType, setFormType] = useState<MpraObjectionFormType>('FORM_A_RESIDENTIAL');
  const [proposedValueInput, setProposedValueInput] = useState<number | null>(null);
  const [selectedGrounds, setSelectedGrounds] = useState<string[]>(['OVERSTATED_MARKET_VALUE']);
  const [motivationText, setMotivationText] = useState<string>('');
  const [comparables, setComparables] = useState<ComparableAppealEvidence[]>([]);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generatedPacket, setGeneratedPacket] = useState<MpraObjectionPacketResponse | null>(null);

  const objectorForm = useObjectorParticularsForm({
    parcelAddress: selectedParcel?.address,
  });

  const effectiveCycleYears = clampCycleYears(cycleYears);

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
      proposedValueInput || undefined,
      effectiveCycleYears
    );
  }, [selectedParcel, coordinates, proposedValueInput, effectiveCycleYears]);

  const effectiveProposedValue = analysis
    ? (proposedValueInput || analysis.fairMarketEstimateZar)
    : 0;

  const section52Review = useMemo(() => {
    if (!analysis) return null;
    return evaluateSection52Review(analysis.currentRoll.marketValueZar, effectiveProposedValue);
  }, [analysis, effectiveProposedValue]);

  const section54Deadline = useMemo(
    () => evaluateSection54Deadline(decisionNoticeDate),
    [decisionNoticeDate]
  );

  const isGeneralWindowBlocked = pathway === 's50_general' && !rollWindow.isOpen;

  const analysisRef = React.useRef(analysis);
  analysisRef.current = analysis;
  const proposedValueInputRef = React.useRef(proposedValueInput);
  proposedValueInputRef.current = proposedValueInput;

  // Sync state when parcel changes
  useEffect(() => {
    const currentAnalysis = analysisRef.current;
    const currentProposedValue = proposedValueInputRef.current;
    if (currentAnalysis) {
      if (!currentProposedValue) {
        setProposedValueInput(currentAnalysis.fairMarketEstimateZar);
      }
      setComparables(currentAnalysis.comparableEvidence);
      setSelectedGrounds(
        currentAnalysis.statutoryGrounds.filter(g => g.selected).map(g => g.code)
      );
      setMotivationText(
        `Formal submission under the Local Government: Municipal Property Rates Act (Act 6 of 2004, Section 50(1)(c) / Section 78). The GV2025 certified valuation of R ${currentAnalysis.currentRoll.marketValueZar.toLocaleString()} represents an unjustified spike of +${currentAnalysis.percentageChange}% over the previous roll cycle, exceeding the suburb median growth of +${currentAnalysis.suburbMedianPercentageChange}%. Verified comparable sales within the catchment demonstrate that fair arm's length market value as of 1 July 2025 does not exceed R ${(currentProposedValue || currentAnalysis.fairMarketEstimateZar).toLocaleString()}.`
      );
      if (currentAnalysis.currentRoll.isCommercial) {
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

  const toggleS78Trigger = (code: Section78TriggerCode) => {
    setSection78Triggers(prev =>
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
    if (isGeneralWindowBlocked) {
      toast({
        title: 'GV2025 General Objection Window Closed',
        description: `General objections closed on ${rollWindow.roll.objectionCloseDate}. Switch to Section 78 (${rollWindow.roll.activeSupplementaryBatch}) or Section 54 Appeal Board.`,
        variant: 'destructive'
      });
      return;
    }
    if (!objectorForm.attemptSubmit()) {
      toast({
        title: 'Objector Particulars Incomplete',
        description: 'Complete all required MPRA Section 50 objector fields before generating the packet.',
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

      const payload = {
        pathway,
        rollId: rollWindow.roll.rollId,
        cycleYears: effectiveCycleYears,
        section78Triggers: pathway === 's78_supplementary' ? section78Triggers : undefined,
        supplementaryRollBatch: pathway === 's78_supplementary' ? rollWindow.roll.activeSupplementaryBatch : undefined,
        decisionNoticeDate: pathway === 's54_appeal_board' && decisionNoticeDate ? decisionNoticeDate : undefined,
        formType,
        erfNumber: analysis.erfNumber,
        suburb: analysis.suburb,
        allotmentArea: selectedParcel.allotmentArea || analysis.suburb,
        streetAddress: selectedParcel.address || `${analysis.erfNumber} Main Road, ${analysis.suburb}`,
        objector: objectorForm.sanitized,
        rollValuationZar: analysis.currentRoll.marketValueZar,
        proposedValuationZar: effectiveProposedValue,
        currentRatesMonthlyZar: analysis.currentRoll.monthlyRatesZar,
        proposedRatesMonthlyZar: SpatialComputationService.coctMonthlyRates(
          effectiveProposedValue,
          analysis.currentRoll.isCommercial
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
        title: 'MPRA Appeal Packet Assembled',
        description: `Ref: ${result.objectionNumber} · Projected ${result.summary.cycleYears}-yr savings: R ${result.summary.projectedCycleSavingsZar.toLocaleString()}`,
        variant: 'default'
      });
    } catch (err: any) {
      toast({
        title: 'Packet Generation Failed',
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

  const pathwayBadge =
    pathway === 's78_supplementary'
      ? 'MPRA §78'
      : pathway === 's54_appeal_board'
        ? 'MPRA §54'
        : 'MPRA §50';

  const actionButtonLabel =
    pathway === 's78_supplementary'
      ? `Assemble Section 78 Review Packet (${rollWindow.roll.activeSupplementaryBatch})`
      : pathway === 's54_appeal_board'
        ? 'Assemble Section 54 Appeal Board Packet (PDF)'
        : 'Assemble Official Section 50 Packet (PDF)';

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, x: 380 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 380 }}
        transition={{ type: 'spring', damping: 26, stiffness: 280 }}
        className="fixed top-16 right-4 bottom-8 w-[540px] max-w-[calc(100vw-2rem)] z-40 bg-elevated/95 backdrop-blur-md rounded-xl border border-border-default shadow-2xl flex flex-col overflow-hidden text-fg-primary"
      >
        {/* Header */}
        <div className="p-4 border-b border-border-default bg-muted/70 flex items-center justify-between">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-lg bg-primary-500/10 text-primary-500 dark:text-primary-400">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-fg-primary flex items-center gap-1.5">
                Valuation Anomaly & Appeal Studio
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-300 font-bold">
                  {pathwayBadge}
                </span>
              </h2>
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
            onClick={onClose}
            iconClassName="w-5 h-5"
            className="rounded-lg text-surface-400 hover:text-fg-secondary hover:bg-muted/50"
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
            {/* Post-Deadline Roll Window Banner */}
            {!rollWindow.isOpen && (
              <div
                role="status"
                className="p-3 rounded-lg border border-state-warning-border bg-state-warning-bg text-xs space-y-1.5"
              >
                <div className="font-semibold text-state-warning flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>GV2025 General Objection Window Closed ({rollWindow.roll.objectionCloseDate})</span>
                </div>
                <p className="text-[11px] text-fg-secondary leading-relaxed">
                  General Section 50 Form A/B objections are closed. Active post-deadline remedies: Section 78 Supplementary Valuation Review ({rollWindow.roll.activeSupplementaryBatch}) or Section 54 Valuation Appeal Board appeal.
                </p>
              </div>
            )}

            {/* Statutory Pathway Selector */}
            <div className="p-2.5 rounded-lg border border-border-default bg-muted/40 space-y-1.5">
              <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider block">
                Active MPRA Statutory Pathway
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setPathway('s78_supplementary')}
                  className={`py-1.5 px-2 rounded-md text-[11px] font-semibold border transition-colors ${
                    pathway === 's78_supplementary'
                      ? 'border-primary-500 bg-primary-600 text-surface-50'
                      : 'border-border-default bg-elevated text-fg-secondary hover:bg-muted'
                  }`}
                >
                  s78 Review
                </button>
                <button
                  type="button"
                  onClick={() => setPathway('s54_appeal_board')}
                  className={`py-1.5 px-2 rounded-md text-[11px] font-semibold border transition-colors ${
                    pathway === 's54_appeal_board'
                      ? 'border-primary-500 bg-primary-600 text-surface-50'
                      : 'border-border-default bg-elevated text-fg-secondary hover:bg-muted'
                  }`}
                >
                  s54 Appeal
                </button>
                <button
                  type="button"
                  onClick={() => setPathway('s50_general')}
                  className={`py-1.5 px-2 rounded-md text-[11px] font-semibold border transition-colors ${
                    pathway === 's50_general'
                      ? 'border-primary-500 bg-primary-600 text-surface-50'
                      : 'border-border-default bg-elevated text-fg-secondary hover:bg-muted'
                  }`}
                >
                  s50 Roll {!rollWindow.isOpen ? '(Closed)' : ''}
                </button>
              </div>
            </div>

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
                    {/* Dual Roll Comparison Cards */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3 rounded-lg border border-border-default bg-muted/50">
                        <div className="text-[10px] uppercase font-bold text-surface-400 tracking-wider">
                          GV2022 Certified Roll
                        </div>
                        <div className="text-base font-semibold text-fg-primary mt-1">
                          R {analysis.previousRoll.marketValueZar.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-surface-500 mt-0.5">
                          Rates: R {analysis.previousRoll.monthlyRatesZar.toLocaleString()}/mo
                        </div>
                      </div>

                      <div className="p-3 rounded-lg border border-state-error-border bg-state-error-bg">
                        <div className="text-[10px] uppercase font-bold text-state-error tracking-wider flex items-center justify-between">
                          <span>GV2025 Certified Roll</span>
                          <span className="text-caption px-1.5 py-0.5 rounded bg-state-error-bg text-state-error font-bold">
                            +{analysis.percentageChange}%
                          </span>
                        </div>
                        <div className="text-base font-semibold text-state-error mt-1">
                          R {analysis.currentRoll.marketValueZar.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-state-error/80 dark:text-state-error mt-0.5">
                          Rates: R {analysis.currentRoll.monthlyRatesZar.toLocaleString()}/mo
                        </div>
                      </div>
                    </div>

                    {/* Anomaly Severity Gauge */}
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

                      <div className="flex items-center justify-between text-[11px] text-surface-500">
                        <span>Suburb Median Growth: +{analysis.suburbMedianPercentageChange}%</span>
                        <span className="font-semibold text-fg-secondary">
                          Excess Spike: +{analysis.relativeAnomalyDelta}% pts
                        </span>
                      </div>
                    </div>

                    {/* Section 52 Compulsory Valuation Appeal Board Review Notice (>10%) */}
                    {section52Review?.triggered && (
                      <div
                        role="status"
                        className="p-3.5 rounded-xl border border-state-warning-border bg-state-warning-bg space-y-2"
                      >
                        <div className="flex items-center justify-between text-xs font-bold text-state-warning">
                          <span className="flex items-center gap-1.5">
                            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                            MPRA Section 52 Compulsory VAB Review
                          </span>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-state-warning-border">
                            {section52Review.adjustmentPercent.toFixed(1)}% (&gt;10%)
                          </span>
                        </div>
                        <p className="text-[11px] text-fg-secondary leading-relaxed">
                          {section52Review.summary}
                        </p>
                        <ul className="space-y-1 text-[11px] text-fg-secondary list-disc pl-4">
                          {section52Review.checklist.map((step) => (
                            <li key={step}>{step}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Cumulative Financial Savings Hero Card (3-Year CoCT Cycle, 4-Year MPRA Cap) */}
                    <div className="p-4 rounded-xl border border-state-success-border bg-state-success-bg">
                      <div className="text-[10px] uppercase font-bold text-state-success tracking-wider flex items-center justify-between">
                        <span>Potential Statutory Rates Relief</span>
                        <span className="text-caption px-2 py-0.5 rounded-full bg-state-success-bg text-state-success font-bold">
                          Viability: {analysis.appealViability}
                        </span>
                      </div>

                      <div className="text-2xl font-bold text-state-success mt-1">
                        R {analysis.potentialCycleSavingsZar.toLocaleString()} ZAR
                      </div>
                      <div className="text-xs text-state-success font-medium mt-0.5">
                        Cumulative {effectiveCycleYears}-Year CoCT Valuation Cycle Savings
                      </div>

                      <div className="flex items-center gap-1.5 mt-2">
                        {[COCT_DEFAULT_CYCLE_YEARS, MPRA_MAX_METRO_CYCLE_YEARS].map((yrs) => (
                          <button
                            key={yrs}
                            type="button"
                            onClick={() => setCycleYears(yrs)}
                            className={`min-h-6 px-2 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                              effectiveCycleYears === yrs
                                ? 'border-state-success bg-state-success-solid text-state-success-on-solid'
                                : 'border-state-success-border bg-elevated text-fg-secondary'
                            }`}
                          >
                            {yrs === 3 ? '3-Yr CoCT Cycle' : '4-Yr MPRA s32(1)(b)(i) Cap'}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-state-success/60 dark:border-state-success-border text-xs">
                        <div>
                          <span className="text-surface-500 text-[10px] block">Monthly Rates Relief</span>
                          <span className="font-semibold text-fg-primary">
                            R {analysis.potentialMonthlySavingsZar.toLocaleString()} / mo
                          </span>
                        </div>
                        <div>
                          <span className="text-surface-500 text-[10px] block">Annual Rates Relief</span>
                          <span className="font-semibold text-fg-primary">
                            R {analysis.potentialAnnualSavingsZar.toLocaleString()} / yr
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Summary Cadastral Facts */}
                    <div className="p-3 rounded-lg border border-border-default bg-muted/40 text-xs space-y-1.5">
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
                      <span>Configure Statutory Grounds & Evidence</span>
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
                          R {effectiveProposedValue.toLocaleString()}
                        </span>
                      </div>
                      <p className="text-[11px] text-surface-500 mb-3">
                        Adjust your proposed valuation as of 1 July 2025 to re-simulate rates impact.
                      </p>

                      <input
                        type="range"
                        aria-label="Proposed Fair Market Value"
                        min={Math.round(analysis.previousRoll.marketValueZar * 0.9)}
                        max={analysis.currentRoll.marketValueZar}
                        step={50000}
                        value={effectiveProposedValue}
                        onChange={(e) => setProposedValueInput(Number(e.target.value))}
                        className="w-full accent-primary-500 cursor-pointer"
                      />

                      <div className="flex justify-between text-[10px] text-surface-400 mt-1">
                        <span>Baseline: R {analysis.previousRoll.marketValueZar.toLocaleString()}</span>
                        <span>Roll: R {analysis.currentRoll.marketValueZar.toLocaleString()}</span>
                      </div>
                    </div>

                    {/* Pathway-Specific Workflow Controls */}
                    {pathway === 's78_supplementary' && (
                      <div className="space-y-2.5">
                        <span className="text-xs font-semibold text-fg-primary block">
                          Select MPRA Section 78(1) Supplementary Review Triggers ({rollWindow.roll.activeSupplementaryBatch})
                        </span>
                        {MPRA_SECTION_78_TRIGGERS.map((trigger) => {
                          const isChecked = section78Triggers.includes(trigger.code);
                          const inputId = `${decisionDateId}-s78-${trigger.code}`;
                          return (
                            <label
                              key={trigger.code}
                              htmlFor={inputId}
                              className={`block p-3 rounded-lg border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-focus-ring ${
                                isChecked
                                  ? 'border-primary-500 bg-primary-500/5 dark:bg-primary-950/20'
                                  : 'border-border-default bg-muted/40'
                              }`}
                            >
                              <div className="flex items-start gap-2.5">
                                <input
                                  id={inputId}
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleS78Trigger(trigger.code)}
                                  className="mt-0.5 accent-primary-500 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                />
                                <div className="flex-1 text-xs">
                                  <div className="font-semibold text-fg-primary flex items-center justify-between gap-2">
                                    <span>{trigger.label}</span>
                                    <span className="text-caption px-1.5 py-0.5 rounded bg-muted font-mono shrink-0">
                                      {trigger.statutoryRef}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-surface-500 mt-0.5 leading-relaxed">
                                    {trigger.description}
                                  </p>
                                </div>
                              </div>
                            </label>
                          );
                        })}
                        <div className="p-3 rounded-lg border border-primary-500/30 bg-primary-500/5 text-xs space-y-1">
                          <div className="font-semibold text-primary-700 dark:text-primary-300 flex items-center gap-1.5">
                            <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>CoCT Revaluation Register Handoff</span>
                          </div>
                          <p className="text-[11px] text-fg-secondary">
                            Submit this {rollWindow.roll.activeSupplementaryBatch} dossier to{' '}
                            <a
                              href={`mailto:${COCT_REVALUATION_REGISTER_EMAIL}`}
                              className="font-mono font-semibold text-primary-600 dark:text-primary-400 underline"
                            >
                              {COCT_REVALUATION_REGISTER_EMAIL}
                            </a>.
                          </p>
                        </div>
                      </div>
                    )}

                    {pathway === 's54_appeal_board' && (
                      <div className="p-3.5 rounded-xl border border-border-default bg-muted/50 space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
                          <Clock className="w-4 h-4 text-primary-500" aria-hidden="true" />
                          <span>MPRA Section 54 Valuation Appeal Board (30-Day Window)</span>
                        </div>
                        <div>
                          <label htmlFor={decisionDateId} className="block text-[11px] font-medium text-fg-secondary mb-1">
                            Municipal Valuer Decision Notice Date
                          </label>
                          <input
                            id={decisionDateId}
                            type="date"
                            value={decisionNoticeDate}
                            onChange={(e) => setDecisionNoticeDate(e.target.value)}
                            className="w-full rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                          />
                        </div>
                        <div
                          role={section54Deadline.isExpired ? 'alert' : 'status'}
                          className={`p-2.5 rounded-lg border text-[11px] ${
                            section54Deadline.isExpired
                              ? 'border-state-error-border bg-state-error-bg text-state-error'
                              : section54Deadline.isValidDate
                                ? 'border-state-success-border bg-state-success-bg text-state-success'
                                : 'border-border-default bg-elevated text-fg-secondary'
                          }`}
                        >
                          {section54Deadline.statusMessage}
                        </div>
                      </div>
                    )}

                    {/* Statutory Grounds Checkboxes (MPRA Section 50(1)(c)) */}
                    {pathway !== 's78_supplementary' && (
                      <div className="space-y-2">
                        <span className="text-xs font-semibold text-fg-primary block">
                          Select MPRA Section 50(1)(c) Grounds
                        </span>
                        {analysis.statutoryGrounds.map((ground) => {
                          const isChecked = selectedGrounds.includes(ground.code);
                          const inputId = `${decisionDateId}-ground-${ground.code}`;
                          return (
                            <label
                              key={ground.code}
                              htmlFor={inputId}
                              className={`block p-3 rounded-lg border cursor-pointer transition-all focus-within:ring-2 focus-within:ring-focus-ring ${
                                isChecked
                                  ? 'border-primary-500 bg-primary-500/5 dark:bg-primary-950/20'
                                  : 'border-border-default bg-muted/40'
                              }`}
                            >
                              <div className="flex items-start gap-2.5">
                                <input
                                  id={inputId}
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleGround(ground.code)}
                                  className="mt-0.5 accent-primary-500 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                />
                                <div className="flex-1 text-xs">
                                  <div className="font-semibold text-fg-primary flex items-center justify-between">
                                    <span>{ground.label}</span>
                                    <span className="text-caption px-1.5 py-0.5 rounded bg-muted font-mono">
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
                    )}

                    {/* Comparable Sales Schedule */}
                    <div className="space-y-2">
                      <span className="text-xs font-semibold text-fg-primary block">
                        Verified Comparable Sales Evidence Schedule
                      </span>
                      <div className="space-y-1.5">
                        {comparables.map((c) => {
                          const compInputId = `${decisionDateId}-comp-${c.id}`;
                          return (
                          <label
                            key={c.id}
                            htmlFor={compInputId}
                            className={`p-2.5 rounded-lg border cursor-pointer text-xs flex items-center justify-between focus-within:ring-2 focus-within:ring-focus-ring ${
                              c.selected
                                ? 'border-primary-500 bg-primary-500/5 dark:bg-primary-950/20'
                                : 'border-border-default bg-muted/40'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <input
                                id={compInputId}
                                type="checkbox"
                                checked={c.selected}
                                onChange={() => toggleComparable(c.id)}
                                className="accent-primary-500 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                              />
                              <div>
                                <div className="font-semibold text-fg-primary">
                                  Erf {c.erfNumber} · {c.address}
                                </div>
                                <div className="text-[10px] text-surface-500">
                                  Sale: {c.saleDate} · {c.extentM2} m² · {c.distanceMeters}m away
                                </div>
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="font-mono font-semibold text-fg-primary">
                                R {c.salePriceZar.toLocaleString()}
                              </div>
                              <div className="text-[10px] text-surface-500 font-mono">
                                R {c.ratePerM2Zar.toLocaleString()}/m²
                              </div>
                            </div>
                          </label>
                          );
                        })}
                      </div>
                    </div>

                    {/* Motivation Statement */}
                    <div className="space-y-1.5">
                      <span className="text-xs font-semibold text-fg-primary block">
                        Statement of Reasons & Motivation
                      </span>
                      <textarea
                        rows={4}
                        aria-label="Statement of Reasons and Motivation"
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
                      <span>Proceed to Generate MPRA Dossier</span>
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </TabsContent>

                {/* TAB 3: GENERATE & SIGN PACKET */}
                <TabsContent value="packet" className="mt-0">
                  <div className="space-y-4">
                    {/* Closed Window Gate for s50_general */}
                    {isGeneralWindowBlocked && (
                      <div
                        role="alert"
                        className="p-3.5 rounded-xl border border-state-error-border bg-state-error-bg text-xs space-y-2"
                      >
                        <div className="font-bold text-state-error">
                          GV2025 General Roll Objection Blocked (Closed {rollWindow.roll.objectionCloseDate})
                        </div>
                        <p className="text-[11px] text-fg-secondary">
                          Form A and Form B general objections cannot be lodged after 30 April 2026. Select an active statutory pathway below:
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="primary"
                            onClick={() => setPathway('s78_supplementary')}
                          >
                            Switch to s78 ({rollWindow.roll.activeSupplementaryBatch})
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setPathway('s54_appeal_board')}
                          >
                            Switch to s54 Appeal Board
                          </Button>
                        </div>
                      </div>
                    )}

                    {/* Form Type Selector */}
                    <div className="p-3 rounded-lg border border-border-default bg-muted/40">
                      <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider block mb-2">
                        Statutory Form Category (MPRA Section 50 / 54 / 78)
                      </span>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setFormType('FORM_A_RESIDENTIAL')}
                          className={`py-2 px-3 rounded-md text-xs font-semibold border transition-colors ${
                            formType === 'FORM_A_RESIDENTIAL'
                              ? 'border-primary-500 bg-primary-600 text-surface-50'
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
                              ? 'border-primary-500 bg-primary-600 text-surface-50'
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
                        <span className="text-state-error">R {analysis.currentRoll.marketValueZar.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between font-semibold">
                        <span>Proposed Fair Value:</span>
                        <span className="text-state-success">R {effectiveProposedValue.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between font-semibold">
                        <span>Projected {effectiveCycleYears}-Yr Cycle Relief:</span>
                        <span className="text-state-success">R {analysis.potentialCycleSavingsZar.toLocaleString()}</span>
                      </div>
                      <div className="flex justify-between text-surface-500 text-[11px]">
                        <span>Evidence Attached:</span>
                        <span>
                          {comparables.filter(c => c.selected).length} Comparable Sales ·{' '}
                          {pathway === 's78_supplementary' ? `${section78Triggers.length} s78 Triggers` : `${selectedGrounds.length} Grounds`}
                        </span>
                      </div>
                    </div>

                    {!objectorForm.isValid && (
                      <p className="text-[11px] text-fg-secondary">
                        Complete all required objector particulars above before assembling the MPRA dossier.
                      </p>
                    )}

                    <Button
                      variant="default"
                      className="w-full py-2.5 flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 text-surface-50 font-medium"
                      onClick={handleGeneratePacket}
                      disabled={isGenerating || !objectorForm.isValid || isGeneralWindowBlocked}
                    >
                      {isGenerating ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Synthesizing Certified MPRA PDF...</span>
                        </>
                      ) : (
                        <>
                          <FileCheck2 className="w-4 h-4" />
                          <span>{actionButtonLabel}</span>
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
                            Statutory Dossier Ready
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-state-success-border bg-state-success-bg text-state-success">
                            {generatedPacket.objectionNumber}
                          </span>
                        </div>

                        <p className="text-[11px] text-state-success/90 dark:text-state-success">
                          2-page MPRA statutory dossier generated with comparative sales schedule, statutory citations, and plain objector or authorized agent declaration.
                        </p>

                        <Button
                          variant="default"
                          className="w-full flex items-center justify-center gap-2 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid"
                          onClick={handleDownloadPdf}
                        >
                          <Download className="w-4 h-4" />
                          <span>Download Statutory Dossier (PDF)</span>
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
