/**
 * ============================================================
 * FILE: src/components/deals/dossier/DealDossierDrawer.tsx
 * PURPOSE:
 *   Slide-over contextual deal intelligence dossier drawer for
 *   the property CRM workbench (/app/deals). Enables in-pipeline
 *   inspection of frozen statutory underwriting scorecards (coctFY2025),
 *   DMS 2015 zoning rights, spatial buffer findings, and interactive
 *   due-diligence gap checklist tracking without losing board context.
 *
 * RESPONSIBILITIES:
 *   - Slide over from right viewport with backdrop and keyboard dismiss
 *   - Render 4 tabs: Underwriting, Zoning Rights, Spatial Evidence, Due Diligence
 *   - Interactive Due Diligence checklist item toggling (persisted via onUpdateDeal)
 *   - Direct stage advancement and regression controls (delegating toast feedback to DealsPage)
 *   - 1-click deep-link to /app/map with focused parcel coordinates
 *   - 1-click Investment Committee Deal Memo PDF export via react-to-print
 *
 * ARCHITECTURE ROLE:
 *   Contextual drawer mounted in DealsPage.tsx. Consumes DealRecord
 *   with DealEvidenceDossier, wrapping DealMemoPDFReport as a printable target.
 *
 * KEY ELEMENTS:
 *   - DealDossierDrawer (exported React.FC<DealDossierDrawerProps>)
 *   - Tab views for Underwriting, Zoning, Evidence, and Due Diligence
 *   - Integration with useReactToPrint
 *
 * DEPENDENCIES:
 *   - React (useState, useEffect, useRef, useMemo)
 *   - react-router (useNavigate)
 *   - react-to-print (useReactToPrint)
 *   - @/types/domain (DealRecord, DealStage, DEAL_STAGE_LABELS, nextDealStage, prevDealStage)
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/components/ui/ConfidenceBadge (ConfidenceBadge)
 *   - @/components/ui/Button (Button)
 *   - @/components/ui/useToast (useToast)
 *   - @/services/SpatialComputationService (coctFY2025)
 *   - @/components/deals/dossier/DealMemoPDFReport (DealMemoPDFReport)
 *   - lucide-react (X, Building2, MapPin, Printer, ShieldCheck, AlertTriangle, CheckCircle2, ChevronRight, ChevronLeft, Map, Layers, FileCheck, CheckSquare, Square)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     deal, isOpen, onClose, onUpdateDeal, onStageChange, onLocate
 *   Output:
 *     Slide-over JSX, deal updates, stage moves, print dialog trigger
 *
 * CHANGE NOTES:
 *   - 2026-09-25: Created for Task 02 of evidence-to-decision-pipeline campaign.
 *     Implements slide-over DealDossierDrawer with advisory DD banner,
 *     coctFY2025 rates breakdown, and 1-click IC memo print.
 *   - 2026-12-25: Removed unconditional Deal Advanced/Regressed toasts so
 *     DealsPage owns stage mutation feedback; guarded stage mutations with
 *     useAsyncAction + parent isStageUpdating prop and disabled both footer
 *     stage buttons while updates are in flight.
 *
 * AI AGENT NOTES:
 *   - Design tokens: surface-*, primary-*, valid shades 50-950 only
 *   - Zero hardcoded rates — delegate to coctFY2025()
 *   - Minimum 44px touch targets on buttons, WCAG AA contrast
 * ============================================================
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { useReactToPrint } from 'react-to-print';
import type { DealPriority, DealRecord, DealStage } from '@/types/domain';
import { DEAL_STAGE_LABELS, nextDealStage, prevDealStage } from '@/types/domain';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { Button } from '@/components/ui/Button';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/Sheet';
import { useToast } from '@/components/ui/useToast';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { coctFY2025 } from '@/services/SpatialComputationService';
import { DealMemoPDFReport } from '@/components/deals/dossier/DealMemoPDFReport';
import {
  buildDealUpdatePayload,
  computeStatutorySnapshot,
  createInitialEditValues,
  type DealEditFormValues,
} from '@/components/deals/dealEditUtils';
import {
  buildMemberMap,
  formatDealAssignees,
  type CurrentUserIdentity,
  type TenantMemberOption,
} from '@/components/deals/dealTeamUtils';
import { formatDealErrorMessage } from '@/components/deals/dealErrorUtils';


import {
  X,
  Building2,
  MapPin,
  Printer,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  Map as MapIcon,
  CheckSquare,
  Square,
  ExternalLink,
  Pencil,
  Trash2,
  Save,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatZar } from '@/utils/formatters';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';

export interface DealDossierDrawerProps {
  deal: (DealRecord & {
    zoning?: string;
    floorFactor?: number;
    capRate?: number;
    monthlyRatesZar?: number;
    netAnnualYield?: number | null;
  }) | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdateDeal?: (id: string, updates: Partial<DealRecord>) => Promise<void> | void;
  onDeleteDeal?: (deal: DealRecord) => void;
  canDelete?: boolean;
  tenantMembers?: TenantMemberOption[];
  memberMap?: Map<string, TenantMemberOption>;
  currentUser?: CurrentUserIdentity | null;
  onStageChange?: (id: string, newStage: DealStage) => Promise<boolean | void> | boolean | void;
  isStageUpdating?: boolean;
  onLocate?: (deal: DealRecord) => void;
}

type DossierTab = 'underwriting' | 'zoning' | 'evidence' | 'checklist';

const DEAL_ZAR_OPTIONS = { fallback: 'R 0' } as const;

export const DealDossierDrawer: React.FC<DealDossierDrawerProps> = ({
  deal,
  isOpen,
  onClose,
  onUpdateDeal,
  onDeleteDeal,
  canDelete,
  tenantMembers = [],
  memberMap,
  currentUser = null,
  onStageChange,
  isStageUpdating = false,
  onLocate,
}) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<DossierTab>('underwriting');
  const [isEditing, setIsEditing] = useState(false);
  const [editValues, setEditValues] = useState<DealEditFormValues>(() =>
    deal ? createInitialEditValues(deal) : {
      projectName: '',
      value: '',
      priority: 'Medium',
      expectedCloseDate: '',
      notes: '',
      assignedTo: [],
      netAnnualYield: '',
      zoningCode: '',
      zoningCategory: '',
      floorFactor: '',
      maxHeightMeters: '',
      maxCoveragePercent: '',
      primaryPermittedUses: '',
    },
  );
  const [editError, setEditError] = useState<string | null>(null);
  const reportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIsEditing(false);
    setEditError(null);
    if (deal) {
      setEditValues(createInitialEditValues(deal));
    }
  }, [deal, isOpen]);

  const effectiveMemberMap = useMemo(
    () => memberMap ?? buildMemberMap(tenantMembers, currentUser),
    [memberMap, tenantMembers, currentUser],
  );

  const { execute: executeStageChange, isPending: isStageActionPending } = useAsyncAction(
    async (dealId: string, targetStage: DealStage) => {
      if (!onStageChange) return;
      await onStageChange(dealId, targetStage);
    },
    { showErrorToast: false },
  );

  const { execute: executeSaveEdit, isPending: isSavingEdit } = useAsyncAction(
    async (targetDeal: DealRecord, formValues: DealEditFormValues) => {
      if (!onUpdateDeal) return;
      setEditError(null);
      const payload = buildDealUpdatePayload(targetDeal, formValues);
      await onUpdateDeal(targetDeal.id, payload);
      setIsEditing(false);
      toast({
        title: 'Deal Updated',
        description: `"${payload.projectName || targetDeal.projectName}" saved with recalculated CoCT statutory underwriting.`,
        variant: 'success',
      });
    },
    {
      showErrorToast: false,
      onError: (err) => {
        const msg = formatDealErrorMessage(err, 'Unable to save deal changes. Please try again.');
        setEditError(msg);
        toast({
          title: 'Update Failed',
          description: msg,
          variant: 'destructive',
        });
      },
    },
  );

  const isStageBusy = Boolean(isStageUpdating || isStageActionPending);

  const handlePrint = useReactToPrint({
    contentRef: reportRef,
    documentTitle: deal
      ? `CapeWise_IC_Memo_${deal.parcelId}_${(deal.projectName || deal.parcelId).replace(/\s+/g, '_')}`
      : 'CapeWise_IC_Memo',
  });

  const dossier = deal?.evidenceDossier;

  const liveEditStatutoryPreview = useMemo(() => {
    if (!isEditing) return null;
    const parsed = Number(editValues.value);
    const val = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    return computeStatutorySnapshot(
      val,
      editValues.zoningCode || undefined,
      dossier?.statutoryUnderwriting?.valuationTier,
    );
  }, [isEditing, editValues.value, editValues.zoningCode, dossier?.statutoryUnderwriting?.valuationTier]);

  // Resolve statutory rates math: either from frozen dossier or canonical coctFY2025()
  const ratesData = useMemo(() => {
    if (!deal) return null;
    if (dossier?.statutoryUnderwriting) {
      return {
        valuationZar: dossier.statutoryUnderwriting.valuationZar,
        taxableValuationZar: dossier.statutoryUnderwriting.taxableValuationZar,
        rebateDeductionZar: dossier.statutoryUnderwriting.rebateDeductionZar,
        rateFactor: dossier.statutoryUnderwriting.rateFactor,
        monthlyRatesZar: dossier.statutoryUnderwriting.monthlyRatesZar,
        waterCharge: dossier.statutoryUnderwriting.fixedWaterTariffZar,
        electricityCharge: dossier.statutoryUnderwriting.fixedElectricityServiceZar,
        refuseCharge: dossier.statutoryUnderwriting.fixedRefuseChargeZar,
        totalMonthlyOverhead: dossier.statutoryUnderwriting.totalMonthlyMunicipalCostZar,
        formulaRef: dossier.statutoryUnderwriting.formulaReference,
        fiscalYear: dossier.statutoryUnderwriting.fiscalYear,
      };
    }

    const matrix = coctFY2025(deal.value || 0, deal.zoning || 'Single Residential 1');
    const factor = matrix.isCommercial ? matrix.band.commercialRateFactor : matrix.band.residentialRateFactor;

    return {
      valuationZar: deal.value || 0,
      taxableValuationZar: matrix.taxableValueZar,
      rebateDeductionZar: matrix.exemptValueZar,
      rateFactor: factor,
      monthlyRatesZar: matrix.monthlyPropertyRatesZar,
      waterCharge: matrix.monthlyWaterBaseZar,
      electricityCharge: matrix.monthlyElectricityBaseZar,
      refuseCharge: matrix.monthlyRefuseBaseZar,
      totalMonthlyOverhead: matrix.totalMonthlyUtilityEstimateZar,
      formulaRef: `CoCT MPRA FY2025 (${matrix.band.tier})`,
      fiscalYear: 'FY2025',
    };
  }, [dossier, deal]);

  const zoningInfo = useMemo(() => {
    if (!deal) return null;
    const env = dossier?.zoningEnvelope;
    const rawCode =
      env?.zoningCode?.trim() ||
      (deal.zoning && deal.zoning !== 'Unverified' ? deal.zoning.trim() : '');
    const floorFactor =
      typeof env?.floorFactor === 'number' && Number.isFinite(env.floorFactor)
        ? env.floorFactor
        : typeof deal.floorFactor === 'number' && Number.isFinite(deal.floorFactor)
          ? deal.floorFactor
          : null;
    const maxHeightMeters =
      typeof env?.maxHeightMeters === 'number' && Number.isFinite(env.maxHeightMeters)
        ? env.maxHeightMeters
        : null;
    const maxCoveragePercent =
      typeof env?.maxCoveragePercent === 'number' && Number.isFinite(env.maxCoveragePercent)
        ? env.maxCoveragePercent
        : null;
    const primaryPermittedUses =
      Array.isArray(env?.primaryPermittedUses) && env.primaryPermittedUses.length > 0
        ? env.primaryPermittedUses
        : [];

    return {
      zoningCode: rawCode || null,
      category: env?.category?.trim() || null,
      floorFactor,
      maxHeightMeters,
      maxCoveragePercent,
      primaryPermittedUses,
      hasUnverifiedFields:
        !rawCode ||
        floorFactor === null ||
        maxHeightMeters === null ||
        maxCoveragePercent === null,
    };
  }, [dossier, deal]);

  if (!isOpen || !deal || !ratesData || !zoningInfo) return null;

  const hasVerifiedYield =
    typeof deal.netAnnualYield === 'number' && Number.isFinite(deal.netAnnualYield);
  const assigneeSummary = formatDealAssignees(deal, effectiveMemberMap, currentUser);
  const showDeleteButton = Boolean(onDeleteDeal && (canDelete ?? true));

  const handleStartEdit = () => {
    setEditValues(createInitialEditValues(deal));
    setEditError(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setEditError(null);
    setEditValues(createInitialEditValues(deal));
  };

  const handleToggleAssignee = (uid: string) => {
    setEditValues((prev) => {
      const exists = prev.assignedTo.includes(uid);
      return {
        ...prev,
        assignedTo: exists
          ? prev.assignedTo.filter((id) => id !== uid)
          : [...prev.assignedTo, uid],
      };
    });
  };

  const handleEditSubmit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editValues.projectName.trim()) {
      setEditError('Project name is required.');
      return;
    }
    const parsedVal = Number(editValues.value);
    if (editValues.value.trim() !== '' && (!Number.isFinite(parsedVal) || parsedVal < 0)) {
      setEditError('Acquisition value must be a valid non-negative number.');
      return;
    }
    await executeSaveEdit(deal, editValues);
  };

  const spatialFindings = dossier?.spatialFindings ?? [];
  const dueDiligenceList = dossier?.dueDiligenceChecklist ?? [];
  const verifiedCount = dueDiligenceList.filter(item => item.status === 'verified').length;
  const isAllVerified = dueDiligenceList.length > 0 && verifiedCount === dueDiligenceList.length;

  const handleToggleChecklistItem = async (itemId: string) => {
    if (!dossier || !onUpdateDeal) return;
    const currentList = dossier.dueDiligenceChecklist ?? [];
    const itemIndex = currentList.findIndex(i => i.id === itemId);
    if (itemIndex < 0) return;

    const currentItem = currentList[itemIndex];
    const newStatus = currentItem.status === 'verified' ? 'pending' : 'verified';
    const now = new Date().toISOString();

    const updatedList = [...currentList];
    updatedList[itemIndex] = {
      ...currentItem,
      status: newStatus,
      verifiedAt: newStatus === 'verified' ? now : undefined,
    };

    const updatedDossier = {
      ...dossier,
      dueDiligenceChecklist: updatedList,
    };

    try {
      await onUpdateDeal(deal.id, { evidenceDossier: updatedDossier });
      toast({
        title: newStatus === 'verified' ? 'Item Verified' : 'Item Marked Pending',
        description: `"${currentItem.title}" updated in deal audit trail.`,
      });
    } catch {
      toast({
        title: 'Update Failed',
        description: 'Could not update checklist item state.',
        variant: 'destructive',
      });
    }
  };

  const handleAdvance = async () => {
    const next = nextDealStage(deal.stage);
    if (!next || !onStageChange || isStageBusy) return;
    await executeStageChange(deal.id, next);
  };

  const handlePrev = async () => {
    const prev = prevDealStage(deal.stage);
    if (!prev || !onStageChange || isStageBusy) return;
    await executeStageChange(deal.id, prev);
  };

  const handleInspectMap = () => {
    if (onLocate) {
      onLocate(deal);
    } else {
      const rawCoords = dossier?.coordinates as unknown;
      let targetCoordinates: [number, number] | undefined;
      if (Array.isArray(rawCoords) && rawCoords.length === 2) {
        const lng = Number(rawCoords[0]);
        const lat = Number(rawCoords[1]);
        if (Number.isFinite(lng) && Number.isFinite(lat) && !(lng === 0 && lat === 0)) {
          targetCoordinates = [lng, lat];
        }
      } else if (rawCoords && typeof rawCoords === 'object' && 'lng' in rawCoords && 'lat' in rawCoords) {
        const lng = Number((rawCoords as { lng: unknown }).lng);
        const lat = Number((rawCoords as { lat: unknown }).lat);
        if (Number.isFinite(lng) && Number.isFinite(lat) && !(lng === 0 && lat === 0)) {
          targetCoordinates = [lng, lat];
        }
      }

      navigate('/app/map', {
        state: {
          queryErfNumber: deal.parcelId,
          ...(targetCoordinates ? { targetCoordinates } : {}),
        },
      });
    }
  };

  return (
    <Sheet open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent
        side="right"
        hideCloseButton
        className="w-full max-w-2xl sm:max-w-2xl bg-surface-900 border-l border-surface-800 shadow-2xl flex flex-col h-full p-0 gap-0"
      >
        {/* Drawer Header */}
        <div className="p-4 sm:p-5 border-b border-surface-800 bg-surface-900/60 flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="p-1 rounded-md bg-primary-500/10 text-primary-400 border border-primary-500/20">
                <Building2 className="w-4 h-4" />
              </span>
              <SheetTitle id="deal-dossier-title" className="text-base sm:text-lg font-bold font-display text-surface-100 truncate">
                {deal.projectName}
              </SheetTitle>
              <SheetDescription className="sr-only">
                Deal underwriting dossier, statutory rates breakdown, and IC memo export.
              </SheetDescription>
              <span className={cn(
                'text-[9px] font-mono font-bold px-2 py-0.5 rounded uppercase border',
                deal.priority === 'High'
                  ? 'bg-state-error/20 text-state-error border-state-error/30'
                  : deal.priority === 'Medium'
                  ? 'bg-state-warning/20 text-state-warning border-state-warning/30'
                  : 'bg-surface-800 text-surface-300 border-surface-700'
              )}>
                {deal.priority}
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs text-surface-400 font-mono flex-wrap">
              <MapPin className="w-3.5 h-3.5 text-surface-500 shrink-0" />
              <span className="text-primary-400 font-semibold">[{deal.parcelId}]</span>
              <span className="truncate">{deal.address || 'Cape Town Metro'}</span>
              {dossier && (
                <span className="px-1.5 py-0.2 rounded bg-primary-500/10 text-primary-400 border border-primary-500/20 text-[10px]">
                  v{dossier.snapshotVersion} Snapshot
                </span>
              )}
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-800 text-surface-200 border border-surface-700 text-[10px]">
                <Users className="w-3 h-3 text-primary-400" aria-hidden="true" />
                {assigneeSummary}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {onUpdateDeal && !isEditing && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleStartEdit}
                className="bg-surface-800 hover:bg-surface-700 border-surface-700 text-surface-200 text-xs gap-1.5 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="Edit deal"
                title="Edit deal terms and underwriting"
              >
                <Pencil className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                <span>Edit</span>
              </Button>
            )}

            {showDeleteButton && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onDeleteDeal?.(deal)}
                className="bg-surface-800 hover:bg-state-error/20 border-surface-700 hover:border-state-error/40 text-state-error text-xs gap-1.5 min-h-[44px] min-w-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label={`Delete ${deal.projectName || deal.parcelId}`}
                title="Delete deal"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Delete</span>
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleInspectMap}
              className="bg-surface-800 hover:bg-surface-700 border-surface-700 text-surface-200 text-xs gap-1.5 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Inspect on Interactive Map"
            >
              <MapIcon className="w-3.5 h-3.5 text-primary-400" />
              <span className="hidden sm:inline">Map</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handlePrint()}
              className="bg-primary-600 hover:bg-primary-500 text-surface-50 border-primary-500 font-semibold text-xs gap-1.5 min-h-[44px] shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Export 1-Click Investment Committee Deal Memo PDF"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>IC Memo</span>
            </Button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-surface-400 hover:text-surface-100 hover:bg-surface-800 transition-colors cursor-pointer min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Close dossier drawer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Due Diligence Advisory / Audit Banner */}
        <div className={cn(
          'px-4 py-2.5 border-b text-xs flex items-center justify-between gap-3',
          isAllVerified
            ? 'bg-state-success-bg border-state-success-border text-state-success'
            : 'bg-state-warning-bg border-state-warning-border text-state-warning'
        )}>
          <div className="flex items-center gap-2 min-w-0">
            {isAllVerified ? (
              <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" />
            )}
            <span className="truncate text-[11px]">
              {isAllVerified
                ? 'All statutory due diligence items verified. Ready for Investment Committee submission.'
                : `Advisory Notice: ${dueDiligenceList.length - verifiedCount} due diligence items pending verification.`}
            </span>
          </div>

          <div className="font-mono text-[10px] font-bold shrink-0 bg-surface-900/60 px-2 py-0.5 rounded border border-surface-800">
            {verifiedCount}/{dueDiligenceList.length} Verified
          </div>
        </div>

        {/* Edit Mode Form OR Tab Navigation & Content */}
        {isEditing ? (
          <form onSubmit={handleEditSubmit} className="flex flex-col flex-1 min-h-0">
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
              <div className="flex items-center justify-between border-b border-surface-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-surface-100 font-display">Edit Deal Terms & Underwriting</h3>
                  <p className="text-[11px] text-surface-400 font-mono">
                    Changes recalculate CoCT FY2025 statutory rates and update cards, tables, and the IC memo.
                  </p>
                </div>
              </div>

              {editError && (
                <InlineAlert variant="error" title="Could not save deal changes">
                  {editError}
                </InlineAlert>
              )}

              {/* Commercial Terms */}
              <div className="space-y-3">
                <h4 className="text-[11px] font-mono font-bold uppercase tracking-wider text-primary-400">
                  Commercial Terms
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="edit-deal-project-name" className="block text-xs font-semibold text-surface-200 mb-1">
                      Project / Opportunity Name
                    </label>
                    <input
                      id="edit-deal-project-name"
                      type="text"
                      required
                      value={editValues.projectName}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, projectName: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-sans focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>

                  <div>
                    <label htmlFor="edit-deal-value" className="block text-xs font-semibold text-surface-200 mb-1">
                      Acquisition Value (ZAR)
                    </label>
                    <input
                      id="edit-deal-value"
                      type="number"
                      min="0"
                      step="1000"
                      value={editValues.value}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, value: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-mono focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>

                  <div>
                    <label htmlFor="edit-deal-yield" className="block text-xs font-semibold text-surface-200 mb-1">
                      Target Net Annual Yield (%)
                    </label>
                    <input
                      id="edit-deal-yield"
                      type="number"
                      step="0.1"
                      placeholder="Unverified"
                      value={editValues.netAnnualYield}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, netAnnualYield: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-mono placeholder:text-surface-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>

                  <div>
                    <label htmlFor="edit-deal-priority" className="block text-xs font-semibold text-surface-200 mb-1">
                      Priority
                    </label>
                    <select
                      id="edit-deal-priority"
                      value={editValues.priority}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, priority: e.target.value as DealPriority }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-mono focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    >
                      <option value="High">High</option>
                      <option value="Medium">Medium</option>
                      <option value="Low">Low</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="edit-deal-close-date" className="block text-xs font-semibold text-surface-200 mb-1">
                      Expected Close Date
                    </label>
                    <input
                      id="edit-deal-close-date"
                      type="date"
                      value={editValues.expectedCloseDate}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, expectedCloseDate: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-mono focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="edit-deal-notes" className="block text-xs font-semibold text-surface-200 mb-1">
                      Investment Notes
                    </label>
                    <textarea
                      id="edit-deal-notes"
                      rows={3}
                      value={editValues.notes}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, notes: e.target.value }))}
                      className="w-full rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-sans focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>
                </div>
              </div>

              {/* Team Assignment Multi-Select */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-[11px] font-mono font-bold uppercase tracking-wider text-primary-400">
                    Assigned Teammates ({editValues.assignedTo.length})
                  </h4>
                </div>
                {tenantMembers.length === 0 ? (
                  <p className="text-xs text-surface-400 font-mono bg-surface-800/60 border border-surface-700 rounded-xl p-3">
                    No organization teammates loaded for this workspace.
                  </p>
                ) : (
                  <div
                    role="group"
                    aria-label="Assign teammates"
                    className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto p-1"
                  >
                    {tenantMembers.map((member) => {
                      const isChecked = editValues.assignedTo.includes(member.uid);
                      return (
                        <label
                          key={member.uid}
                          className={cn(
                            'flex items-center gap-2.5 min-h-[44px] px-3 py-2 rounded-xl border text-xs cursor-pointer transition-colors',
                            isChecked
                              ? 'bg-primary-500/15 border-primary-500/50 text-surface-100'
                              : 'bg-surface-800/70 border-surface-700 text-surface-300 hover:border-surface-600',
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleAssignee(member.uid)}
                            className="h-4 w-4 rounded border-surface-600 bg-surface-900 text-primary-500 focus:ring-2 focus:ring-focus-ring cursor-pointer"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold truncate">{member.displayName}</span>
                            {member.email && member.email !== member.displayName && (
                              <span className="block text-[10px] font-mono text-surface-400 truncate">
                                {member.email}
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* DMS 2015 Zoning Envelope */}
              <div className="space-y-3">
                <h4 className="text-[11px] font-mono font-bold uppercase tracking-wider text-primary-400">
                  DMS 2015 Zoning Envelope
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="edit-zoning-code" className="block text-xs font-semibold text-surface-200 mb-1">
                      Zoning Code
                    </label>
                    <input
                      id="edit-zoning-code"
                      type="text"
                      placeholder="e.g. MU2, GR4, GB5"
                      value={editValues.zoningCode}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, zoningCode: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-mono placeholder:text-surface-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>
                  <div className="col-span-2">
                    <label htmlFor="edit-zoning-category" className="block text-xs font-semibold text-surface-200 mb-1">
                      Scheme Category
                    </label>
                    <input
                      id="edit-zoning-category"
                      type="text"
                      placeholder="e.g. Mixed Use 2"
                      value={editValues.zoningCategory}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, zoningCategory: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-sans placeholder:text-surface-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-floor-factor" className="block text-xs font-semibold text-surface-200 mb-1">
                      Floor Factor (FAR)
                    </label>
                    <input
                      id="edit-floor-factor"
                      type="number"
                      min="0"
                      step="0.1"
                      placeholder="Unverified"
                      value={editValues.floorFactor}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, floorFactor: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-mono placeholder:text-surface-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-max-height" className="block text-xs font-semibold text-surface-200 mb-1">
                      Max Height (m)
                    </label>
                    <input
                      id="edit-max-height"
                      type="number"
                      min="0"
                      step="0.5"
                      placeholder="Unverified"
                      value={editValues.maxHeightMeters}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, maxHeightMeters: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-mono placeholder:text-surface-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-max-coverage" className="block text-xs font-semibold text-surface-200 mb-1">
                      Max Coverage (%)
                    </label>
                    <input
                      id="edit-max-coverage"
                      type="number"
                      min="0"
                      max="100"
                      step="1"
                      placeholder="Unverified"
                      value={editValues.maxCoveragePercent}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, maxCoveragePercent: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-mono placeholder:text-surface-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <label htmlFor="edit-permitted-uses" className="block text-xs font-semibold text-surface-200 mb-1">
                      Primary Permitted Uses (comma-separated)
                    </label>
                    <input
                      id="edit-permitted-uses"
                      type="text"
                      placeholder="e.g. Flats, Business premises, Dwelling house"
                      value={editValues.primaryPermittedUses}
                      onChange={(e) => setEditValues((prev) => ({ ...prev, primaryPermittedUses: e.target.value }))}
                      className="w-full min-h-[44px] rounded-xl bg-surface-800 border border-surface-700 px-3 py-2 text-xs text-surface-100 font-sans placeholder:text-surface-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-focus-ring"
                    />
                  </div>
                </div>
              </div>

              {/* Live CoCT FY2025 Statutory Recalculation Preview */}
              {liveEditStatutoryPreview && (
                <div className="p-3.5 bg-surface-800/70 border border-primary-500/30 rounded-xl font-mono text-xs space-y-1.5">
                  <div className="flex items-center justify-between text-primary-400 font-bold">
                    <span>Recalculated CoCT FY2025 Statutory Preview</span>
                    <span className="text-[10px]">{liveEditStatutoryPreview.formulaReference}</span>
                  </div>
                  <div className="flex items-center justify-between text-surface-300">
                    <span>Est. Monthly Property Rates:</span>
                    <span className="font-bold text-surface-100">
                      {formatZar(liveEditStatutoryPreview.monthlyRatesZar, DEAL_ZAR_OPTIONS)} / mo
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-surface-300">
                    <span>Total Monthly Municipal Overhead:</span>
                    <span className="font-bold text-state-success">
                      {formatZar(liveEditStatutoryPreview.totalMonthlyMunicipalCostZar, DEAL_ZAR_OPTIONS)} / mo
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-surface-800 bg-surface-900/90 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isSavingEdit}
                onClick={handleCancelEdit}
                className="bg-surface-800 hover:bg-surface-700 border-surface-700 text-surface-200 text-xs min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSavingEdit}
                aria-busy={isSavingEdit}
                className="bg-primary-600 hover:bg-primary-500 text-surface-50 font-bold text-xs gap-1.5 min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                <span>{isSavingEdit ? 'Saving…' : 'Save Changes'}</span>
              </Button>
            </div>
          </form>
        ) : (
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as DossierTab)}
          className="flex flex-col flex-1 min-h-0"
        >
          <TabsList
            variant="underline"
            aria-label="Deal dossier sections"
            className="border-surface-800 bg-surface-900/40 px-4 text-xs font-mono"
          >
            <TabsTrigger variant="underline" value="underwriting">
              Underwriting
            </TabsTrigger>
            <TabsTrigger variant="underline" value="zoning">
              Zoning & Rights
            </TabsTrigger>
            <TabsTrigger variant="underline" value="evidence" className="gap-1.5">
              <span>Spatial Evidence</span>
              {spatialFindings.length > 0 && (
                <span className="text-[10px] bg-surface-800 px-1.5 py-0.2 rounded-full text-surface-300">
                  {spatialFindings.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger variant="underline" value="checklist" className="gap-1.5">
              <span>Due Diligence</span>
              {dueDiligenceList.length > 0 && (
                <span className={cn(
                  'text-[10px] px-1.5 py-0.2 rounded-full',
                  isAllVerified ? 'bg-state-success/20 text-state-success' : 'bg-state-warning/20 text-state-warning'
                )}>
                  {dueDiligenceList.length - verifiedCount} open
                </span>
              )}
            </TabsTrigger>
          </TabsList>

          {/* Tab Content Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {/* TAB 1: UNDERWRITING */}
            <TabsContent value="underwriting" className="mt-0">
              <div className="space-y-4">
              {/* Valuation & Yield Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Valuation (ZAR)</span>
                  <span className="text-base font-bold text-state-success font-mono">
                    {formatZar(ratesData.valuationZar, DEAL_ZAR_OPTIONS)}
                  </span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Net Yield</span>
                  {hasVerifiedYield ? (
                    <span className="text-base font-bold text-state-warning font-mono">
                      {deal.netAnnualYield}%
                    </span>
                  ) : (
                    <span className="text-xs font-bold text-state-warning font-mono uppercase">
                      Unverified
                    </span>
                  )}
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Rates Factor</span>
                  <span className="text-base font-bold text-primary-400 font-mono">
                    {((ratesData.rateFactor || 0) * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Total Overhead</span>
                  <span className="text-base font-bold text-primary-400 font-mono">
                    {formatZar(ratesData.totalMonthlyOverhead, DEAL_ZAR_OPTIONS)}/mo
                  </span>
                </div>
              </div>

              {/* Statutory Rates Overhead Detailed Breakdown */}
              <div className="p-4 bg-surface-900/70 border border-surface-800 rounded-xl space-y-3 font-mono text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-surface-800">
                  <span className="font-bold text-surface-200">Statutory CoCT Rates & Utilities</span>
                  <span className="text-[10px] text-primary-400 bg-primary-500/10 border border-primary-500/20 px-2 py-0.5 rounded">
                    {ratesData.fiscalYear} Schedule
                  </span>
                </div>

                <div className="space-y-2 text-surface-300">
                  <div className="flex items-center justify-between">
                    <span>Taxable Valuation Base:</span>
                    <span className="text-surface-100 font-bold">{formatZar(ratesData.taxableValuationZar, DEAL_ZAR_OPTIONS)}</span>
                  </div>
                  {ratesData.rebateDeductionZar > 0 && (
                    <div className="flex items-center justify-between text-state-success">
                      <span>Statutory Rebate Exemption:</span>
                      <span>- {formatZar(ratesData.rebateDeductionZar, DEAL_ZAR_OPTIONS)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span>Monthly Property Rates:</span>
                    <span className="text-surface-100 font-semibold">{formatZar(ratesData.monthlyRatesZar, DEAL_ZAR_OPTIONS)} / mo</span>
                  </div>
                  <div className="flex items-center justify-between text-surface-400">
                    <span>Water Base Infrastructure Tariff:</span>
                    <span>{formatZar(ratesData.waterCharge, DEAL_ZAR_OPTIONS)} / mo</span>
                  </div>
                  <div className="flex items-center justify-between text-surface-400">
                    <span>Electricity Base Access Tariff:</span>
                    <span>{formatZar(ratesData.electricityCharge, DEAL_ZAR_OPTIONS)} / mo</span>
                  </div>
                  <div className="flex items-center justify-between text-surface-400">
                    <span>Refuse & Waste Removal:</span>
                    <span>{formatZar(ratesData.refuseCharge, DEAL_ZAR_OPTIONS)} / mo</span>
                  </div>
                </div>

                <div className="pt-2 border-t border-surface-800 flex items-center justify-between font-bold text-sm">
                  <span className="text-surface-200">Total Est. Monthly Municipal Overhead:</span>
                  <span className="text-state-success">{formatZar(ratesData.totalMonthlyOverhead, DEAL_ZAR_OPTIONS)} / mo</span>
                </div>
              </div>

              {/* Legal Formula Citation */}
              <div className="p-3 bg-surface-900/40 border border-surface-800/80 rounded-xl flex items-start gap-2 text-[11px] text-surface-400">
                <ShieldCheck className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-surface-300">Statutory Citation & Compliance</div>
                  <p className="mt-0.5">{ratesData.formulaRef}. Underwriting values are preserved as frozen audit-proof snapshots upon deal creation.</p>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* TAB 2: ZONING & RIGHTS */}
          <TabsContent value="zoning" className="mt-0">
            <div className="space-y-4">
              {zoningInfo.hasUnverifiedFields && (
                <div className="p-3 bg-state-warning/10 border border-state-warning/30 rounded-xl flex items-center justify-between gap-3 text-xs text-state-warning">
                  <span className="font-mono text-[11px]">
                    Some DMS 2015 zoning parameters are unverified. Edit the deal to enter verified scheme rights.
                  </span>
                  {onUpdateDeal && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleStartEdit}
                      className="shrink-0 min-h-[44px] border-state-warning/40 bg-state-warning-bg hover:border-state-warning/70 hover:opacity-90 text-state-warning text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      Edit Zoning
                    </Button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Zoning Scheme</span>
                  <span className={cn('font-bold font-mono', zoningInfo.zoningCode ? 'text-base text-primary-400' : 'text-xs text-state-warning uppercase')}>
                    {zoningInfo.zoningCode ?? 'Unverified'}
                  </span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Floor Factor (FAR)</span>
                  <span className={cn('font-bold font-mono', zoningInfo.floorFactor !== null ? 'text-base text-surface-100' : 'text-xs text-state-warning uppercase')}>
                    {zoningInfo.floorFactor !== null ? zoningInfo.floorFactor : 'Unverified'}
                  </span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Max Height</span>
                  <span className={cn('font-bold font-mono', zoningInfo.maxHeightMeters !== null ? 'text-base text-surface-100' : 'text-xs text-state-warning uppercase')}>
                    {zoningInfo.maxHeightMeters !== null ? `${zoningInfo.maxHeightMeters}m` : 'Unverified'}
                  </span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Max Coverage</span>
                  <span className={cn('font-bold font-mono', zoningInfo.maxCoveragePercent !== null ? 'text-base text-surface-100' : 'text-xs text-state-warning uppercase')}>
                    {zoningInfo.maxCoveragePercent !== null ? `${zoningInfo.maxCoveragePercent}%` : 'Unverified'}
                  </span>
                </div>
              </div>

              <div className="p-4 bg-surface-900/60 border border-surface-800 rounded-xl space-y-2">
                <span className="text-xs font-semibold text-surface-200 block">Zoning Scheme Category</span>
                <p className={cn('text-xs font-sans', zoningInfo.category ? 'text-surface-300' : 'text-state-warning font-mono uppercase')}>
                  {zoningInfo.category ?? 'Unverified'}
                </p>
              </div>

              {zoningInfo.primaryPermittedUses.length > 0 ? (
                <div className="p-4 bg-surface-900/60 border border-surface-800 rounded-xl space-y-2">
                  <span className="text-xs font-semibold text-surface-200 block">Primary Permissible Uses (DMS 2015)</span>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {zoningInfo.primaryPermittedUses.map((use, idx) => (
                      <span key={idx} className="bg-surface-800 border border-surface-700 px-2.5 py-1 rounded-md text-xs text-surface-200 font-mono">
                        {use}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-surface-900/60 border border-dashed border-surface-800 rounded-xl text-xs text-surface-400 font-mono">
                  Primary permissible uses unverified.
                </div>
              )}
            </div>
          </TabsContent>

          {/* TAB 3: SPATIAL EVIDENCE */}
          <TabsContent value="evidence" className="mt-0">
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-surface-400 font-mono">
                <span>Frozen Spatial Findings ({spatialFindings.length})</span>
                {dossier?.capturedAt && <span>Captured {dossier.capturedAt.slice(0, 10)}</span>}
              </div>

              {spatialFindings.length === 0 ? (
                <div className="p-8 border border-dashed border-surface-800 rounded-xl text-center text-surface-500 text-xs font-mono">
                  No spatial overlay constraints or buffer conflicts attached to this deal snapshot.
                </div>
              ) : (
                spatialFindings.map((finding) => (
                  <div key={finding.id} className="p-3.5 bg-surface-900/60 border border-surface-800 rounded-xl space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-semibold text-xs text-surface-100">{finding.title}</div>
                      <ConfidenceBadge tier={finding.tier} size="sm" source={finding.source} />
                    </div>
                    <p className="text-xs text-surface-400 font-sans leading-relaxed">{finding.details}</p>
                    <div className="flex items-center gap-2 pt-1 font-mono text-[10px] text-surface-500">
                      <span>Source: {finding.source}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </TabsContent>

          {/* TAB 4: DUE DILIGENCE CHECKLIST */}
          <TabsContent value="checklist" className="mt-0">
            <div className="space-y-4">
              <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-surface-200">Due Diligence Audit Progress</span>
                  <span className="text-xs font-mono font-bold text-primary-400">
                    {dueDiligenceList.length > 0 ? Math.round((verifiedCount / dueDiligenceList.length) * 100) : 100}%
                  </span>
                </div>
                <div className="w-full bg-surface-800 rounded-full h-2 overflow-hidden">
                  <div
                    className={cn(
                      'h-full transition-all duration-300',
                      isAllVerified ? 'bg-state-success' : 'bg-primary-500'
                    )}
                    style={{
                      width: `${dueDiligenceList.length > 0 ? (verifiedCount / dueDiligenceList.length) * 100 : 100}%`,
                    }}
                  />
                </div>
              </div>

              <div className="space-y-2">
                {dueDiligenceList.length === 0 ? (
                  <div className="p-8 border border-dashed border-surface-800 rounded-xl text-center text-surface-500 text-xs font-mono">
                    All cadastral and valuation attributes were verified at deal creation. No outstanding verification items.
                  </div>
                ) : (
                  dueDiligenceList.map((item) => {
                    const isVerified = item.status === 'verified';
                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'p-3 rounded-xl border transition-all flex items-start gap-3 text-left',
                          isVerified
                            ? 'bg-surface-900/40 border-surface-800/80 text-surface-400'
                            : 'bg-surface-900/80 border-surface-700/80 text-surface-200'
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleChecklistItem(item.id)}
                          className="mt-0.5 text-surface-400 hover:text-primary-400 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring rounded"
                          aria-label={`Toggle ${item.title}`}
                        >
                          {isVerified ? (
                            <CheckSquare className="w-4 h-4 text-state-success" />
                          ) : (
                            <Square className="w-4 h-4 text-surface-500" />
                          )}
                        </button>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap mb-0.5">
                            <span className={cn('text-xs font-semibold', isVerified ? 'line-through text-surface-400' : 'text-surface-100')}>
                              {item.title}
                            </span>
                            <span className="text-[9px] font-mono px-1.5 py-0.2 rounded uppercase bg-surface-800 text-surface-400 border border-surface-700">
                              {item.category}
                            </span>
                          </div>
                          {item.notes && (
                            <p className="text-[11px] text-surface-400 leading-normal">{item.notes}</p>
                          )}
                          {item.verifiedAt && (
                            <div className="text-[10px] font-mono text-state-success/80 mt-1">
                              Verified {item.verifiedAt.slice(0, 10)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </TabsContent>
        </div>
        </Tabs>
        )}

        {/* Drawer Footer Actions (Pipeline Stage Controls) */}
        {!isEditing && (
        <div className="p-4 border-t border-surface-800 bg-surface-900/80 flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={deal.stage === 'lead' || isStageBusy}
            aria-busy={isStageBusy}
            onClick={handlePrev}
            className="bg-surface-800 hover:bg-surface-700 border-surface-700 text-surface-200 text-xs gap-1.5 min-h-[44px]"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{isStageBusy ? 'Updating…' : 'Previous Stage'}</span>
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleInspectMap}
              className="bg-surface-800 hover:bg-surface-700 border-surface-700 text-surface-200 text-xs gap-1.5 min-h-[44px]"
            >
              <ExternalLink className="w-4 h-4 text-primary-400" />
              <span>Cadastre Map</span>
            </Button>

            {deal.stage !== 'closed' && deal.stage !== 'lost' && (
              <Button
                type="button"
                disabled={isStageBusy}
                aria-busy={isStageBusy}
                onClick={handleAdvance}
                className="bg-primary-600 hover:bg-primary-500 text-surface-50 font-bold text-xs gap-1.5 min-h-[44px] shadow-md shadow-primary-600/20"
              >
                <span>{isStageBusy ? 'Updating…' : `Advance to ${DEAL_STAGE_LABELS[nextDealStage(deal.stage) || deal.stage]}`}</span>
                <ChevronRight className="w-4 h-4" />
              </Button>
            )}
          </div>
        </div>
        )}

      {/* Hidden Printable IC Deal Memo Target for react-to-print */}
      <div className="hidden">
        <div ref={reportRef}>
          <DealMemoPDFReport deal={deal} />
        </div>
      </div>
      </SheetContent>
    </Sheet>
  );
};

export default DealDossierDrawer;
