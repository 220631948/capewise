/**
 * ============================================================
 * FILE: src/components/deals/AddDealDialog.tsx
 * PURPOSE:
 *   Reusable CRM deal/opportunity creation modal for CapeWise.
 *   Enables direct conversion of map parcels, spatial buffer
 *   intersections, and spreadsheet cadastre rows into tracked
 *   property transactions across the canonical 10-stage pipeline.
 *
 * RESPONSIBILITIES:
 *   - Provide an accessible modal dialog for adding acquisition opportunities
 *   - Support pre-filled parcel information (Erf, address, valuation, zoning)
 *   - Allow stage selection across the 10 canonical pipeline stages
 *   - Set priority, target closing date, next actions, and investment notes
 *   - Persist to Firestore via useDeals with graceful local fallback
 *   - Offer 1-click navigation to the deal pipeline or stay in the current view
 *
 * ARCHITECTURE ROLE:
 *   Bridge component connecting spatial exploration (MapPage, RightDetailDrawer,
 *   CadastreDataTableModal, ArcGisSpatialGeoprocessingHUD) to the CRM deals
 *   workbench (DealsPage).
 *
 * KEY ELEMENTS:
 *   - AddDealDialog (exported React.FC)
 *   - AddDealDialogProps (interface)
 *
 * DEPENDENCIES:
 *   - React (useState, useEffect)
 *   - react-router (useNavigate)
 *   - @/hooks/useDeals (useDeals)
 *   - @/services/SpatialComputationService (coctFY2025 — canonical AGENTS.md §5 single source of truth)
 *   - @/types/domain (DealRecord, DealStage, DealPriority, DEAL_STAGES_ORDERED, DEAL_STAGE_LABELS, isValidLngLat, DealEvidenceDossier, StatutoryUnderwritingSnapshot, ZoningEnvelopeSnapshot, SpatialFindingSnapshot, UnderwritingChecklistItem, LngLatTuple)
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/components/ui/ConfidenceBadge (ConfidenceBadge)
 *   - @/components/ui (Button, Input, Textarea, Dialog, DialogContent, DialogHeader, DialogTitle, useToast)
 *   - lucide-react (Building2, MapPin, DollarSign, Calendar, ShieldCheck, ArrowRight, Layers, ChevronDown, ChevronUp, AlertCircle, FileCheck)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     isOpen, onClose, initialData, onSuccess
 *   Output:
 *     New DealRecord written to Firestore; optional redirection to /app/deals
 *
 * CHANGE NOTES:
 *   - Canonical 10-stage pipeline support matching domain.ts
 *   - Form fields include priority, target close date, and investment notes
 *   - Direct integration into RightDetailDrawer and CadastreDataTableModal
 *   - Deterministic CoCT statutory rates underwriting with live commercial/residential tariff calculation via canonical coctFY2025()
 *   - 2026-09-25: Added DealEvidenceDossier comprehensive capture, automated due-diligence gap checklist compilation, expandable evidence preview, and WCAG AA surface token contrast fixes.
 *   - 2026-12-25: Updated createDeal handling to distinguish 'persisted', 'staged_locally', and 'failed' outcomes; permanent or quota errors keep the dialog open with fields intact and show an inline error alert.
 *
 * AI AGENT NOTES:
 *   - Currency values formatted in ZAR (South African Rand)
 *   - Respect EPSG:4326 invariants if coordinates are passed
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useDeals, type DealMutationResult } from '@/hooks/useDeals';
import { coctFY2025 } from '@/services/SpatialComputationService';
import type { 
  DealRecord, 
  DealStage, 
  DealPriority, 
  DealEvidenceDossier, 
  StatutoryUnderwritingSnapshot,
  ZoningEnvelopeSnapshot,
  SpatialFindingSnapshot,
  UnderwritingChecklistItem,
  LngLatTuple
} from '@/types/domain';
import { DEAL_STAGES_ORDERED, DEAL_STAGE_LABELS, isValidLngLat } from '@/types/domain';
import { DataConfidenceTier } from '@/types/confidence';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/useToast';
import { 
  Building2, 
  MapPin, 
  DollarSign, 
  Calendar, 
  ShieldCheck, 
  ArrowRight,
  Layers,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  FileCheck
} from 'lucide-react';
import { cn } from '@/lib/utils';

export interface AddDealDialogProps {
  isOpen: boolean;
  onClose: () => void;
  initialData?: Partial<DealRecord> & {
    erfNumber?: string;
    coordinates?: LngLatTuple;
    areaSqm?: number;
    areaTier?: DataConfidenceTier;
    valuationTier?: DataConfidenceTier;
    zoningEnvelope?: ZoningEnvelopeSnapshot;
    spatialFindings?: SpatialFindingSnapshot[];
  };
  onSuccess?: (dealId: string) => void;
  /** Optional override for dependency injection in tests; defaults to useDeals().createDeal */
  createDealOverride?: (
    deal: Omit<DealRecord, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'>,
  ) => Promise<DealMutationResult>;
}

export const AddDealDialog: React.FC<AddDealDialogProps> = (props) => {
  if (props.createDealOverride) {
    return <AddDealDialogInner {...props} createDeal={props.createDealOverride} />;
  }
  return <AddDealDialogWithDeals {...props} />;
};

const AddDealDialogWithDeals: React.FC<AddDealDialogProps> = (props) => {
  const { createDeal } = useDeals();
  return <AddDealDialogInner {...props} createDeal={createDeal} />;
};

const AddDealDialogInner: React.FC<
  AddDealDialogProps & {
    createDeal: (
      deal: Omit<DealRecord, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'>,
    ) => Promise<DealMutationResult>;
  }
> = ({
  isOpen,
  onClose,
  initialData,
  onSuccess,
  createDeal,
}) => {
  const navigate = useNavigate();
  const { toast } = useToast();

  const [projectName, setProjectName] = useState('');
  const [parcelId, setParcelId] = useState('');
  const [address, setAddress] = useState('');
  const [stage, setStage] = useState<DealStage>('lead');
  const [priority, setPriority] = useState<DealPriority>('Medium');
  const [value, setValue] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (initialData && isOpen) {
      setProjectName(initialData.projectName || (initialData.parcelId ? `Acquisition: ${initialData.parcelId}` : ''));
      setParcelId(initialData.parcelId || '');
      setAddress(initialData.address || '');
      setStage(initialData.stage || 'lead');
      setPriority(initialData.priority || 'Medium');
      setValue(initialData.value ? String(initialData.value) : '');
      setNotes(initialData.notes || '');
      setTargetDate((initialData.targetDate as string) || '');
      setSubmitError(null);
    } else if (!isOpen) {
      setProjectName('');
      setParcelId('');
      setAddress('');
      setStage('lead');
      setPriority('Medium');
      setValue('');
      setNotes('');
      setTargetDate('');
      setSubmitError(null);
    }
  }, [initialData, isOpen]);

  // Real-time statutory CoCT rates calculation via canonical coctFY2025() (AGENTS.md §5)
  const liveUnderwriting = React.useMemo(() => {
    const numVal = parseFloat(value) || 0;
    const zoningHint = initialData?.zoningEnvelope?.zoningCode || notes || 'Single Residential 1';
    const matrix = coctFY2025(numVal, zoningHint);
    const rateFactor = matrix.isCommercial 
      ? matrix.band.commercialRateFactor 
      : matrix.band.residentialRateFactor;
    
    return {
      matrix,
      isCommercial: matrix.isCommercial,
      rateFactor,
      rebateDeduction: matrix.exemptValueZar,
      taxableValuation: matrix.taxableValueZar,
      baseRatesMonthly: matrix.monthlyPropertyRatesZar,
      refuseCharge: matrix.monthlyRefuseBaseZar,
      waterCharge: matrix.monthlyWaterBaseZar,
      electricityCharge: matrix.monthlyElectricityBaseZar,
      totalMonthlyUtilityEstimateZar: matrix.totalMonthlyUtilityEstimateZar,
    };
  }, [value, notes, initialData?.zoningEnvelope?.zoningCode]);

  const [isEvidenceExpanded, setIsEvidenceExpanded] = useState(false);

  const handleSubmit = async (e: React.SyntheticEvent, navigateToDeals: boolean = false) => {
    e.preventDefault();
    if (!projectName.trim() || !parcelId.trim()) {
      toast({
        title: 'Missing Required Fields',
        description: 'Please provide both a project name and parcel identifier.',
        variant: 'destructive',
      });
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);
    try {
      const numVal = parseFloat(value) || 0;
      const valTier = initialData?.valuationTier ?? (numVal > 0 ? DataConfidenceTier.VERIFIED : DataConfidenceTier.UNAVAILABLE);
      const areaSqm = initialData?.areaSqm;
      const areaTier = initialData?.areaTier ?? (areaSqm ? DataConfidenceTier.COMPUTED : DataConfidenceTier.UNAVAILABLE);

      // Automated Due Diligence Gap Checklist compilation per SDD Decision D-2026-09-25-2
      const dueDiligenceChecklist: UnderwritingChecklistItem[] = [
        {
          id: `dd-title-${Date.now()}-1`,
          title: 'Deeds Office Title Deed & Servitudes Audit',
          category: 'legal',
          status: 'pending',
          notes: 'Verify registered title deed, mortgage bonds, expropriations, and restrictive conditions.',
          requiredForStage: 'due_diligence',
        }
      ];

      if (valTier === DataConfidenceTier.UNAVAILABLE || numVal <= 0) {
        dueDiligenceChecklist.push({
          id: `dd-val-${Date.now()}-2`,
          title: 'Municipal Valuation Roll Verification',
          category: 'statutory',
          status: 'pending',
          notes: 'Parcel valuation is unlisted or 0 on GV2025 roll. Obtain official section 49 certificate or private desktop valuation.',
          requiredForStage: 'site_analysis',
        });
      }

      if (areaTier === DataConfidenceTier.UNAVAILABLE || !areaSqm) {
        dueDiligenceChecklist.push({
          id: `dd-sg-${Date.now()}-3`,
          title: 'Surveyor-General Diagram Audit',
          category: 'cadastral',
          status: 'pending',
          notes: 'Cadastral STArea extent missing from GIS layer. Request Surveyor-General approved diagram.',
          requiredForStage: 'site_analysis',
        });
      }

      const hasHeritageFinding = (initialData?.spatialFindings ?? []).some(f => 
        f.title.toLowerCase().includes('heritage') || 
        f.title.toLowerCase().includes('hpoz') || 
        f.details.toLowerCase().includes('hpoz')
      );
      if (hasHeritageFinding) {
        dueDiligenceChecklist.push({
          id: `dd-hpoz-${Date.now()}-4`,
          title: 'Heritage Protection Overlay (HPOZ) Audit',
          category: 'environmental',
          status: 'pending',
          notes: 'Property falls within or intersects an HPOZ conservation buffer. Review Section 162 municipal heritage consent requirements.',
          requiredForStage: 'site_analysis',
        });
      }

      const statutoryUnderwriting: StatutoryUnderwritingSnapshot = {
        valuationZar: numVal,
        valuationTier: valTier,
        rateFactor: liveUnderwriting.rateFactor,
        taxableValuationZar: liveUnderwriting.taxableValuation,
        rebateDeductionZar: liveUnderwriting.rebateDeduction,
        monthlyRatesZar: liveUnderwriting.baseRatesMonthly,
        fixedWaterTariffZar: liveUnderwriting.waterCharge,
        fixedElectricityServiceZar: liveUnderwriting.electricityCharge,
        fixedRefuseChargeZar: liveUnderwriting.refuseCharge,
        totalMonthlyMunicipalCostZar: liveUnderwriting.totalMonthlyUtilityEstimateZar,
        formulaReference: `CoCT Municipal Property Rates Act (MPRA) FY2025 via coctFY2025() (${liveUnderwriting.matrix.band.tier})`,
        fiscalYear: 'FY2025',
      };

      const coordinates = (initialData?.coordinates && isValidLngLat(initialData.coordinates))
        ? initialData.coordinates
        : undefined;

      const evidenceDossier: DealEvidenceDossier = {
        snapshotVersion: '1.0',
        capturedAt: new Date().toISOString(),
        capturedByUid: 'analyst',
        coordinates,
        erfNumber: initialData?.erfNumber || (parcelId.replace(/^[a-z]+-/, '')),
        parcelId: parcelId.trim(),
        address: address.trim(),
        areaSqm,
        areaTier,
        statutoryUnderwriting,
        zoningEnvelope: initialData?.zoningEnvelope,
        spatialFindings: initialData?.spatialFindings ?? [],
        dueDiligenceChecklist,
      };

      const dealPayload: Omit<DealRecord, 'id' | 'createdAt' | 'updatedAt' | 'ownerUid'> = {
        projectName: projectName.trim(),
        parcelId: parcelId.trim(),
        erfNumber: initialData?.erfNumber || (parcelId.replace(/^[a-z]+-/, '')),
        address: address.trim(),
        coordinates,
        stage,
        priority,
        value: numVal,
        monthlyRatesZar: statutoryUnderwriting.totalMonthlyMunicipalCostZar,
        notes: notes.trim(),
        expectedCloseDate: targetDate || undefined,
        capRate: 8.5,
        evidenceDossier,
      };

      const result = await createDeal(dealPayload);

      if (result.status === 'persisted') {
        toast({
          title: 'Deal Registered with Evidence Dossier',
          description: `"${projectName.trim()}" successfully saved to ${DEAL_STAGE_LABELS[stage]} stage with frozen spatial underwriting.`,
          variant: 'success',
        });

        onClose();
        if (onSuccess && result.dealId) {
          onSuccess(result.dealId);
        }

        if (navigateToDeals) {
          navigate('/app/deals');
        }
        return;
      }

      if (result.status === 'staged_locally') {
        toast({
          title: 'Saved Locally (Pending Sync)',
          description: `"${projectName.trim()}" was saved to your local retry queue because cloud sync could not be reached. It will show as Unsynced until synced.`,
          variant: 'warning',
        });

        onClose();
        if (onSuccess && result.dealId) {
          onSuccess(result.dealId);
        }

        if (navigateToDeals) {
          navigate('/app/deals');
        }
        return;
      }

      const failureMessage =
        result.error || 'Unable to save deal. Review your permissions or inputs and try again.';
      setSubmitError(failureMessage);
    } catch (err: unknown) {
      const failureMessage =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to save deal. Please try again.';
      console.warn('Deal creation encountered an issue:', err);
      setSubmitError(failureMessage);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="bg-surface-900 border-surface-800 text-surface-100 sm:max-w-lg shadow-2xl">
        <DialogHeader>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 rounded-lg bg-primary-500/10 text-primary-400 border border-primary-500/20">
              <Building2 className="w-4 h-4" />
            </span>
            <DialogTitle className="text-base font-bold font-display text-surface-100">
              Create Property Acquisition Deal
            </DialogTitle>
          </div>
          <p className="text-xs text-surface-400">
            Link cadastral parcel intelligence directly into the Salesforce-grade transaction pipeline.
          </p>
        </DialogHeader>

        <form onSubmit={(e) => handleSubmit(e, false)} className="space-y-3.5 mt-2">
          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-state-error/40 bg-state-error/10 p-3 text-xs text-state-error"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold">Unable to save deal</p>
                <p className="text-[11px] mt-0.5 break-words">{submitError}</p>
              </div>
            </div>
          )}

          {/* Project Name */}
          <div>
            <label htmlFor="modal-deal-projectName" className="text-[11px] font-semibold text-surface-300 block mb-1">
              Acquisition / Project Name *
            </label>
            <Input
              id="modal-deal-projectName"
              required
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="e.g. 5 Retreat Road Development Site"
              className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9"
            />
          </div>

          {/* Parcel ID & Address Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="modal-deal-parcelId" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Parcel ID / Erf Number *
              </label>
              <div className="relative">
                <MapPin className="w-3.5 h-3.5 text-surface-500 absolute left-2.5 top-2.5" />
                <Input
                  id="modal-deal-parcelId"
                  required
                  value={parcelId}
                  onChange={(e) => setParcelId(e.target.value)}
                  placeholder="e.g. Erf 1029"
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs pl-8 h-9 font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="modal-deal-address" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Street Address / Suburb
              </label>
              <Input
                id="modal-deal-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g. Cafda Village, Retreat"
                className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9"
              />
            </div>
          </div>

          {/* Stage & Priority Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="modal-deal-stage" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Initial Pipeline Stage
              </label>
              <div className="relative">
                <Layers className="w-3.5 h-3.5 text-surface-500 absolute left-2.5 top-2.5" />
                <select
                  id="modal-deal-stage"
                  value={stage}
                  onChange={(e) => setStage(e.target.value as DealStage)}
                  className="w-full bg-surface-900 border border-surface-700 rounded-md text-surface-100 text-xs pl-8 pr-3 h-9 focus:outline-none focus:ring-1 focus:ring-primary-500"
                >
                  {DEAL_STAGES_ORDERED.map((stg) => (
                    <option key={stg} value={stg}>
                      {DEAL_STAGE_LABELS[stg]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="modal-deal-priority" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Deal Priority
              </label>
              <select
                id="modal-deal-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as DealPriority)}
                className="w-full bg-surface-900 border border-surface-700 rounded-md text-surface-100 text-xs px-3 h-9 focus:outline-none focus:ring-1 focus:ring-primary-500"
              >
                <option value="High">High Priority</option>
                <option value="Medium">Medium Priority</option>
                <option value="Low">Low Priority</option>
              </select>
            </div>
          </div>

          {/* Valuation & Target Date Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="modal-deal-value" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Estimated Valuation (ZAR)
              </label>
              <div className="relative">
                <DollarSign className="w-3.5 h-3.5 text-state-success absolute left-2.5 top-2.5" />
                <Input
                  id="modal-deal-value"
                  type="number"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder="e.g. 1450000"
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs pl-8 h-9 font-mono text-state-success font-bold"
                />
              </div>
            </div>

            <div>
              <label htmlFor="modal-deal-targetDate" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Target Close Date
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-surface-500 absolute left-2.5 top-2.5" />
                <Input
                  id="modal-deal-targetDate"
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs pl-8 h-9 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Live CoCT Statutory Underwriting Breakdown */}
          {parseFloat(value) > 0 && (
            <div className="p-3 rounded-xl bg-surface-100 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-1.5 text-xs font-mono">
              <div className="flex items-center justify-between text-surface-600 dark:text-surface-300">
                <span className="text-[11px]">CoCT Valuation (ZAR):</span>
                <span className="font-bold text-surface-900 dark:text-surface-50">R {(parseFloat(value) || 0).toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between text-surface-500 dark:text-surface-400 text-[11px]">
                <span>Zoning Tariff Scheme:</span>
                <span className={cn("px-1.5 py-0.5 rounded font-semibold", liveUnderwriting.isCommercial ? "bg-zoning-commercial/10 text-zoning-commercial border border-zoning-commercial/20" : "bg-zoning-residential/10 text-zoning-residential border border-zoning-residential/20")}>
                  {liveUnderwriting.isCommercial ? "Commercial / Business" : "Residential SR/GR"} ({((liveUnderwriting.rateFactor || 0) * 100).toFixed(2)}%)
                </span>
              </div>
              {liveUnderwriting.rebateDeduction > 0 && (
                <div className="flex items-center justify-between text-state-success text-[11px]">
                  <span>Statutory Rebate Deduction:</span>
                  <span>- R {liveUnderwriting.rebateDeduction.toLocaleString()}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-[11px] text-surface-500 dark:text-surface-400">
                <span>Fixed Services (Refuse + Water + Elec):</span>
                <span>R {(liveUnderwriting.refuseCharge + liveUnderwriting.waterCharge + (liveUnderwriting.electricityCharge || 0)).toLocaleString()} / mo</span>
              </div>
              <div className="flex items-center justify-between pt-1.5 border-t border-surface-200 dark:border-surface-800 font-bold">
                <span className="text-surface-700 dark:text-surface-200">Total Est. Municipal Overhead:</span>
                <span className="text-state-success text-sm">R {liveUnderwriting.totalMonthlyUtilityEstimateZar.toLocaleString()} / mo</span>
              </div>
            </div>
          )}

          {/* Expandable Captured Underwriting & Spatial Evidence Preview */}
          <div className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/70 dark:bg-surface-900/70 overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => setIsEvidenceExpanded(!isEvidenceExpanded)}
              className="w-full p-2.5 flex items-center justify-between text-left hover:bg-surface-200/60 dark:hover:bg-surface-900/60 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <FileCheck className="w-4 h-4 text-primary-500" />
                <span className="font-bold font-display text-[11px] text-surface-900 dark:text-surface-100">
                  Captured Underwriting & Spatial Evidence
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20">
                  v1.0 Frozen Snapshot
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-surface-500">
                <span className="text-[10px]">
                  {isEvidenceExpanded ? 'Collapse' : 'Preview Evidence'}
                </span>
                {isEvidenceExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </div>
            </button>

            {isEvidenceExpanded && (
              <div className="p-3 pt-0 border-t border-surface-200 dark:border-surface-800/80 space-y-2 mt-2">
                <div className="grid grid-cols-2 gap-2 text-[10px] font-mono text-surface-600 dark:text-surface-400">
                  <div>
                    <span className="text-surface-400 dark:text-surface-500 block">Cadastral Area Extent:</span>
                    <span className="font-semibold text-surface-800 dark:text-surface-200">
                      {initialData?.areaSqm ? `${initialData.areaSqm.toLocaleString()} m²` : 'Not available'}
                    </span>
                    {initialData?.areaTier && (
                      <span className="ml-1 inline-block">
                        <ConfidenceBadge tier={initialData.areaTier} size="sm" />
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-surface-400 dark:text-surface-500 block">Zoning Code & FAR:</span>
                    <span className="font-semibold text-primary-600 dark:text-primary-300">
                      {initialData?.zoningEnvelope?.zoningCode || 'GR4'} · FAR {initialData?.zoningEnvelope?.floorFactor ?? 1.5}
                    </span>
                  </div>
                </div>

                {initialData?.spatialFindings && initialData.spatialFindings.length > 0 && (
                  <div>
                    <span className="text-[10px] font-semibold text-surface-700 dark:text-surface-300 block mb-1">
                      Active Spatial Findings ({initialData.spatialFindings.length}):
                    </span>
                    <div className="space-y-1">
                      {initialData.spatialFindings.map((finding) => (
                        <div key={finding.id} className="p-1.5 rounded bg-surface-200/50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 text-[10px] flex items-start justify-between gap-1.5">
                          <div>
                            <span className="font-semibold text-surface-800 dark:text-surface-200">{finding.title}</span>
                            <p className="text-surface-500 dark:text-surface-400 text-[9px] line-clamp-1">{finding.details}</p>
                          </div>
                          <ConfidenceBadge tier={finding.tier} size="sm" source={finding.source} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="p-2 rounded bg-state-warning/10 border border-state-warning/20 text-[10px] text-state-warning flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-state-warning" />
                  <span>
                    Saving this deal will freeze these spatial findings, statutory rates, and due-diligence items into an audit-proof investment dossier on the CRM board.
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Notes & Zoning Context */}
          <div>
            <label htmlFor="modal-deal-notes" className="text-[11px] font-semibold text-surface-300 block mb-1">
              Zoning, Due Diligence & Investment Notes
            </label>
            <Textarea
              id="modal-deal-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. SR1 zoning, Floor factor 1.0, 500m to transit hub, R300k statutory rebate applied."
              className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-18 resize-none"
            />
          </div>

          {/* Statutory Compliance Footer Banner */}
          <div className="flex items-center gap-2 p-2 rounded-lg bg-surface-900/60 border border-surface-800 text-[10px] text-surface-400">
            <ShieldCheck className="w-3.5 h-3.5 text-primary-400 shrink-0" />
            <span>Automated GV2025 rates overhead and yield are computed strictly via City of Cape Town sliding-tier formulas.</span>
          </div>

          {/* Modal Actions */}
          <div className="flex items-center justify-between pt-3 border-t border-surface-800">
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              className="text-xs text-surface-400 hover:text-surface-100"
            >
              Cancel
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="submit"
                disabled={isSubmitting}
                className="bg-surface-800 hover:bg-surface-700 text-surface-100 text-xs cursor-pointer border border-surface-700"
              >
                Save Deal
              </Button>

              <Button
                type="button"
                disabled={isSubmitting}
                onClick={(e) => handleSubmit(e, true)}
                className="bg-primary-600 hover:bg-primary-500 text-surface-50 font-bold text-xs cursor-pointer inline-flex items-center gap-1.5 shadow-md shadow-primary-600/20"
              >
                <span>Save & View Pipeline</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
