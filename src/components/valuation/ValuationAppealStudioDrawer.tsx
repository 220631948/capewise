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
 *   - Generate & Sign tab (objector details, Form A/B/C selector, GV2025 checklist, PDF synthesis)
 *
 * DEPENDENCIES:
 *   - React, motion/react (AnimatePresence, motion)
 *   - lucide-react icons
 *   - @/components/ui/Button, @/components/ui/Badge
 *   - @/components/ui/useToast (useToast)
 *   - @/components/valuation/Gv2025FilingChecklistCard
 *   - @/services/valuationAppealService (ValuationAppealService)
 *   - @/types/valuationAppeal (domain types)
 *
 * DATA FLOW:
 *   Input:
 *     selectedParcel, coordinates [lng, lat] EPSG:4326, tenantId
 *   Output:
 *     Interactive FY2026/27 rates analysis, server-rendered MPRA Objection PDF
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Migrated to canonical FY2026/27 post-SAPOA rates engine, added Form C
 *     (Agricultural / Sectional Title) with fail-closed agricultural tariff gating, and
 *     added the GV2025 City of Cape Town filing checklist card.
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
 *   - All CoCT FY2026/27 rates delegate to computeCoctRates() via ValuationAppealService.
 * ============================================================
 */

import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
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
import { Gv2025FilingChecklistCard } from '@/components/valuation/Gv2025FilingChecklistCard';
import { useObjectorParticularsForm } from '@/components/valuation/useObjectorParticularsForm';
import {
  AGRICULTURAL_TARIFF_PENDING_NOTICE,
  ValuationAppealService,
  resolveEffectiveAppealCategory,
} from '@/services/valuationAppealService';
import type {
  ValuationAnomalyAnalysis,
  MpraObjectionFormType,
  FormCPropertySubtype,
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

  const [activeTab, setActiveTab] = useState<'radar' | 'grounds' | 'packet'>('radar');
  const [formType, setFormType] = useState<MpraObjectionFormType>('FORM_A_RESIDENTIAL');
  const [formCSubtype, setFormCSubtype] = useState<FormCPropertySubtype>('SECTIONAL_TITLE_RESIDENTIAL');
  const [proposedValueInput, setProposedValueInput] = useState<number | null>(null);
  const [selectedGrounds, setSelectedGrounds] = useState<string[]>(['OVERSTATED_MARKET_VALUE']);
  const [motivationText, setMotivationText] = useState<string>('');
  const [comparables, setComparables] = useState<ComparableAppealEvidence[]>([]);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [generatedPacket, setGeneratedPacket] = useState<MpraObjectionPacketResponse | null>(null);

  const objectorForm = useObjectorParticularsForm({
    parcelAddress: selectedParcel?.address,
  });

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
        `Formal Objection under Section 49 of the Local Government: Municipal Property Rates Act (Act 6 of 2004). The GV2025 certified valuation of R ${currentAnalysis.currentRoll.marketValueZar.toLocaleString()} represents an unjustified spike of +${currentAnalysis.percentageChange}% over the previous roll cycle, exceeding the suburb median growth of +${currentAnalysis.suburbMedianPercentageChange}%. Verified comparable sales within the catchment demonstrate that fair arm's length market value as of 1 July 2025 does not exceed R ${(currentProposedValue || currentAnalysis.fairMarketEstimateZar).toLocaleString()}.`
      );
      // Auto-set statutory form category based on parcel zoning
      if (currentAnalysis.currentRoll.isAgricultural) {
        setFormType('FORM_C_AGRICULTURAL_SECTIONAL');
        setFormCSubtype('AGRICULTURAL');
      } else if (currentAnalysis.currentRoll.isCommercial) {
        setFormType('FORM_B_COMMERCIAL');
      } else {
        setFormType('FORM_A_RESIDENTIAL');
      }
    }
  }, [selectedParcel]);

  const effectiveCategory = useMemo(
    () =>
      resolveEffectiveAppealCategory(
        formType,
        formType === 'FORM_C_AGRICULTURAL_SECTIONAL' ? formCSubtype : undefined,
        selectedParcel?.zoningCode
      ),
    [formType, formCSubtype, selectedParcel?.zoningCode]
  );

  const isAgriculturalTariffPending = effectiveCategory === 'agricultural';

  const activeCurrentRoll = useMemo(() => {
    if (!analysis) return null;
    return ValuationAppealService.computeValuationRollRecord(
      'GV2025',
      analysis.currentRoll.marketValueZar,
      analysis.currentRoll.extentM2,
      analysis.currentRoll.zoningCode,
      undefined,
      undefined,
      effectiveCategory
    );
  }, [analysis, effectiveCategory]);

  const activePreviousRoll = useMemo(() => {
    if (!analysis) return null;
    return ValuationAppealService.computeValuationRollRecord(
      'GV2022',
      analysis.previousRoll.marketValueZar,
      analysis.previousRoll.extentM2,
      analysis.previousRoll.zoningCode,
      undefined,
      undefined,
      effectiveCategory
    );
  }, [analysis, effectiveCategory]);

  const activeProposedRoll = useMemo(() => {
    if (!analysis) return null;
    return ValuationAppealService.computeValuationRollRecord(
      'GV2025',
      proposedValueInput || analysis.fairMarketEstimateZar,
      analysis.currentRoll.extentM2,
      analysis.currentRoll.zoningCode,
      undefined,
      undefined,
      effectiveCategory
    );
  }, [analysis, proposedValueInput, effectiveCategory]);

  const monthlySavingsZar =
    activeCurrentRoll && activeProposedRoll && !isAgriculturalTariffPending
      ? Math.max(0, activeCurrentRoll.monthlyRatesZar - activeProposedRoll.monthlyRatesZar)
      : 0;
  const annualSavingsZar =
    activeCurrentRoll && activeProposedRoll && !isAgriculturalTariffPending
      ? Math.max(0, activeCurrentRoll.annualRatesZar - activeProposedRoll.annualRatesZar)
      : 0;
  const fiveYearSavingsZar = annualSavingsZar * 5;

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

      const activeComps = comparables.filter(c => c.selected);

      const payload = {
        formType,
        ...(formType === 'FORM_C_AGRICULTURAL_SECTIONAL' ? { formCSubtype } : {}),
        ...(isAgriculturalTariffPending ? { isAgricultural: true } : {}),
        erfNumber: analysis.erfNumber,
        suburb: analysis.suburb,
        allotmentArea: selectedParcel.allotmentArea || analysis.suburb,
        streetAddress: selectedParcel.address || `${analysis.erfNumber} Main Road, ${analysis.suburb}`,
        objector: objectorForm.sanitized,
        rollValuationZar: analysis.currentRoll.marketValueZar,
        proposedValuationZar: proposedValueInput || analysis.fairMarketEstimateZar,
        currentRatesMonthlyZar:
          isAgriculturalTariffPending || !activeCurrentRoll
            ? null
            : activeCurrentRoll.monthlyRatesZar,
        proposedRatesMonthlyZar:
          isAgriculturalTariffPending || !activeProposedRoll
            ? null
            : activeProposedRoll.monthlyRatesZar,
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
        description:
          result.summary.projectedFiveYearSavingsZar !== null
            ? `Ref: ${result.objectionNumber} · Projected 5-yr savings: R ${result.summary.projectedFiveYearSavingsZar.toLocaleString()}`
            : `Ref: ${result.objectionNumber} · Form C ready (agricultural tariff pending verification)`,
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

  return (
    <NonModalDrawer
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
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
                  <h2 className="text-sm font-semibold tracking-tight text-fg-primary flex items-center gap-1.5">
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
                        {isAgriculturalTariffPending || !activePreviousRoll
                          ? 'Rates: Pending agricultural verification'
                          : `Rates: R ${activePreviousRoll.monthlyRatesZar.toLocaleString()}/mo`}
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
                        {isAgriculturalTariffPending || !activeCurrentRoll
                          ? 'Rates: Pending agricultural verification'
                          : `Rates: R ${activeCurrentRoll.monthlyRatesZar.toLocaleString()}/mo`}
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

                  {/* Cumulative Financial Savings Hero Card */}
                  {isAgriculturalTariffPending ? (
                    <div
                      role="status"
                      className="p-4 rounded-xl border border-state-warning-border bg-state-warning-bg text-xs space-y-1.5"
                    >
                      <div className="flex items-center gap-1.5 font-semibold text-state-warning">
                        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Agricultural Tariff Pending Verification (FY2026/27)</span>
                      </div>
                      <p className="text-[11px] text-fg-secondary leading-relaxed">
                        {AGRICULTURAL_TARIFF_PENDING_NOTICE}
                      </p>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl border border-state-success-border bg-state-success-bg">
                      <div className="text-[10px] uppercase font-bold text-state-success tracking-wider flex items-center justify-between">
                        <span>Potential FY2026/27 Post-SAPOA Rates Relief</span>
                        <span className="text-caption px-2 py-0.5 rounded-full bg-state-success-bg text-state-success font-bold">
                          Viability: {analysis.appealViability}
                        </span>
                      </div>

                      <div className="text-2xl font-bold text-state-success mt-1">
                        R {fiveYearSavingsZar.toLocaleString()} ZAR
                      </div>
                      <div className="text-xs text-state-success font-medium mt-0.5">
                        Cumulative 5-Year General Valuation Cycle Savings
                      </div>

                      <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-state-success/60 dark:border-state-success-border text-xs">
                        <div>
                          <span className="text-surface-500 text-[10px] block">Monthly Rates Relief</span>
                          <span className="font-semibold text-fg-primary">
                            R {monthlySavingsZar.toLocaleString()} / mo
                          </span>
                        </div>
                        <div>
                          <span className="text-surface-500 text-[10px] block">Annual Rates Relief</span>
                          <span className="font-semibold text-fg-primary">
                            R {annualSavingsZar.toLocaleString()} / yr
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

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
                      <span className="text-surface-500">CoCT FY2026/27 Rate Factor</span>
                      <span className="font-mono">
                        {isAgriculturalTariffPending || !activeCurrentRoll
                          ? 'Pending Verification (Agricultural)'
                          : `${activeCurrentRoll.rateFactor.toFixed(6)} (${activeCurrentRoll.ratingCategory})`}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-surface-500">Statutory Exemption</span>
                      <span>
                        {isAgriculturalTariffPending || !activeCurrentRoll
                          ? 'Pending Verification'
                          : `R ${activeCurrentRoll.exemptValueZar.toLocaleString()}`}
                      </span>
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
                    <span className="text-xs font-semibold text-fg-primary block">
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
                              <p className="text-[11px] text-surface-500 mt-0.5 leading-relaxed">
                                {ground.description}
                              </p>
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  {/* Comparable Sales Schedule */}
                  <div className="space-y-2">
                    <span className="text-xs font-semibold text-fg-primary block">
                      Verified Comparable Sales Evidence Schedule
                    </span>
                    <div className="space-y-1.5">
                      {comparables.map((c) => (
                        <label
                          key={c.id}
                          className={`p-2.5 rounded-lg border cursor-pointer text-xs flex items-center justify-between focus-within:ring-2 focus-within:ring-focus-ring ${
                            c.selected
                              ? 'border-primary-500 bg-primary-500/5 dark:bg-primary-950/20'
                              : 'border-border-default bg-muted/40'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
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
                      ))}
                    </div>
                  </div>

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
                  <div className="p-3 rounded-lg border border-border-default bg-muted/40 space-y-2.5">
                    <span className="text-[10px] uppercase font-bold text-surface-400 tracking-wider block">
                      Statutory Form Category (MPRA Section 49 / 50)
                    </span>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setFormType('FORM_A_RESIDENTIAL')}
                        className={`py-2 px-2 rounded-md text-xs font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          formType === 'FORM_A_RESIDENTIAL'
                            ? 'border-primary-500 bg-primary-500 text-surface-50'
                            : 'border-border-default bg-elevated text-fg-secondary'
                        }`}
                      >
                        Form A: Res
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormType('FORM_B_COMMERCIAL')}
                        className={`py-2 px-2 rounded-md text-xs font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          formType === 'FORM_B_COMMERCIAL'
                            ? 'border-primary-500 bg-primary-500 text-surface-50'
                            : 'border-border-default bg-elevated text-fg-secondary'
                        }`}
                      >
                        Form B: Comm
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormType('FORM_C_AGRICULTURAL_SECTIONAL')}
                        className={`py-2 px-2 rounded-md text-xs font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          formType === 'FORM_C_AGRICULTURAL_SECTIONAL'
                            ? 'border-primary-500 bg-primary-500 text-surface-50'
                            : 'border-border-default bg-elevated text-fg-secondary'
                        }`}
                      >
                        Form C: Agri / Sect
                      </button>
                    </div>

                    {formType === 'FORM_C_AGRICULTURAL_SECTIONAL' && (
                      <div className="pt-2 border-t border-border-default space-y-1.5">
                        <span className="text-[10px] font-semibold text-fg-secondary block">
                          Form C Property Sub-Category
                        </span>
                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setFormCSubtype('SECTIONAL_TITLE_RESIDENTIAL')}
                            className={`py-1.5 px-2 rounded text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                              formCSubtype === 'SECTIONAL_TITLE_RESIDENTIAL'
                                ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300 font-semibold'
                                : 'border-border-default bg-elevated text-fg-secondary'
                            }`}
                          >
                            Sectional (Res)
                          </button>
                          <button
                            type="button"
                            onClick={() => setFormCSubtype('SECTIONAL_TITLE_COMMERCIAL')}
                            className={`py-1.5 px-2 rounded text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                              formCSubtype === 'SECTIONAL_TITLE_COMMERCIAL'
                                ? 'border-primary-500 bg-primary-500/10 text-primary-700 dark:text-primary-300 font-semibold'
                                : 'border-border-default bg-elevated text-fg-secondary'
                            }`}
                          >
                            Sectional (Comm)
                          </button>
                          <button
                            type="button"
                            onClick={() => setFormCSubtype('AGRICULTURAL')}
                            className={`py-1.5 px-2 rounded text-[11px] font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                              formCSubtype === 'AGRICULTURAL'
                                ? 'border-state-warning bg-state-warning/10 text-state-warning font-semibold'
                                : 'border-border-default bg-elevated text-fg-secondary'
                            }`}
                          >
                            Agricultural
                          </button>
                        </div>
                      </div>
                    )}

                    {isAgriculturalTariffPending && (
                      <div
                        role="status"
                        className="rounded-lg border border-state-warning-border bg-state-warning-bg p-2.5 text-[11px] text-fg-secondary space-y-1"
                      >
                        <div className="flex items-center gap-1.5 font-semibold text-state-warning">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Agricultural Tariff Pending Verification</span>
                        </div>
                        <p>{AGRICULTURAL_TARIFF_PENDING_NOTICE}</p>
                      </div>
                    )}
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
                      <span className="text-state-success">R {(proposedValueInput || analysis.fairMarketEstimateZar).toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between font-semibold">
                      <span>Projected 5-Yr Tax Relief:</span>
                      <span className={isAgriculturalTariffPending ? 'text-state-warning' : 'text-state-success'}>
                        {isAgriculturalTariffPending
                          ? 'Pending Verification'
                          : `R ${fiveYearSavingsZar.toLocaleString()}`}
                      </span>
                    </div>
                    <div className="flex justify-between text-surface-500 text-[11px]">
                      <span>Evidence Attached:</span>
                      <span>{comparables.filter(c => c.selected).length} Comparable Sales · {selectedGrounds.length} Grounds</span>
                    </div>
                  </div>

                  {/* GV2025 City of Cape Town Filing Checklist */}
                  <Gv2025FilingChecklistCard density="compact" />

                  {!objectorForm.isValid && (
                    <p className="text-[11px] text-fg-secondary">
                      Complete all required objector particulars above before assembling the Section 49 packet.
                    </p>
                  )}

                  <Button
                    variant="default"
                    className="w-full py-2.5 flex items-center justify-center gap-2 bg-primary-600 hover:bg-primary-700 text-white font-medium"
                    onClick={handleGeneratePacket}
                    disabled={isGenerating || !objectorForm.isValid}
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
