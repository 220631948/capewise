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
 *   - @/components/deals/dossier/dealDossierDerivations (DossierDealRecord, DEAL_DOSSIER_ZAR_OPTIONS, deriveDealRatesData, deriveDealZoningInfo, deriveDueDiligenceSummary)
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
 *   - 2026-12-29: Added "Draft Executive Summary" AI drafting control in the
 *     Underwriting tab with deterministic fallback, editable review block, and
 *     reviewed summary forwarding into buildDealMemoPdfBytes.
 *   - 2026-09-25: Created for Task 02 of evidence-to-decision-pipeline campaign.
 *     Implements slide-over DealDossierDrawer with advisory DD banner,
 *     coctFY2025 rates breakdown, and 1-click IC memo print.
 *   - 2026-12-25: Removed unconditional Deal Advanced/Regressed toasts so
 *     DealsPage owns stage mutation feedback; guarded stage mutations with
 *     useAsyncAction + parent isStageUpdating prop and disabled both footer
 *     stage buttons while updates are in flight.
 *   - 2026-12-27: Removed hardcoded General Residential 4 fallback when
 *     evidenceDossier.zoningEnvelope is absent; renders explicit unverified
 *     zoning notice and Unavailable placeholders via dealDossierDerivations.
 *   - 2026-12-27: Delegated underwriting, zoning, and due-diligence derivations
 *     to shared dealDossierDerivations.ts helper.
 *
 * AI AGENT NOTES:
 *   - Design tokens: surface-*, primary-*, valid shades 50-950 only
 *   - Zero hardcoded rates — delegate to coctFY2025()
 *   - Minimum 44px touch targets on buttons, WCAG AA contrast
 * ============================================================
 */

import React, { useContext, useState, useMemo, useEffect, useId } from 'react';
import { useNavigate } from 'react-router';
import type {
  ChecklistEvidenceMetadata,
  DealEvidenceDossier,
  DealRecord,
  DealStage,
  UnderwritingIncomeBasis,
  UnderwritingIncomeSchedule,
} from '@/types/domain';
import { DEAL_STAGE_LABELS, nextDealStage, prevDealStage } from '@/types/domain';
import { DataConfidenceTier } from '@/types/confidence';
import { AuthContext } from '@/contexts/AuthContext';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Input } from '@/components/ui/Input';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/Sheet';
import { useToast } from '@/components/ui/useToast';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import {
  DEAL_DOSSIER_ZAR_OPTIONS,
  deriveDealRatesData,
  deriveDealZoningInfo,
  deriveDueDiligenceSummary,
  deriveUnderwritingNoiSummary,
  formatChecklistStatusLabel,
  formatNetAnnualYield,
  validateDueDiligenceAttachmentFile,
  type DossierDealRecord,
} from '@/components/deals/dossier/dealDossierDerivations';
import { draftDealExecutiveSummary } from '@/components/deals/dossier/dealExecutiveSummaryDrafter';
import { fetchActiveTenantBranding } from '@/services/branding/clientBranding';
import { buildBrandedFilename } from '@/services/branding/pdfBrandingAdapter';
import { downloadPdfBytes } from '@/utils/blobDownload';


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
  Paperclip,
  Upload,
  Sparkles,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatZar } from '@/utils/formatters';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';

export interface DealDossierDrawerProps {
  deal: DossierDealRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdateDeal?: (id: string, updates: Partial<DealRecord>) => Promise<void> | void;
  onStageChange?: (id: string, newStage: DealStage) => Promise<boolean | void> | boolean | void;
  isStageUpdating?: boolean;
  onLocate?: (deal: DealRecord) => void;
}

type DossierTab = 'underwriting' | 'zoning' | 'evidence' | 'checklist';

export const DealDossierDrawer: React.FC<DealDossierDrawerProps> = ({
  deal,
  isOpen,
  onClose,
  onUpdateDeal,
  onStageChange,
  isStageUpdating = false,
  onLocate,
}) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const authContext = useContext(AuthContext);
  const currentReviewerUid = authContext?.user?.uid || deal?.ownerUid || 'analyst';
  const [activeTab, setActiveTab] = useState<DossierTab>('underwriting');
  const [isExportingMemo, setIsExportingMemo] = useState(false);
  const [executiveSummary, setExecutiveSummary] = useState('');
  const [isDraftingSummary, setIsDraftingSummary] = useState(false);
  const executiveSummaryId = useId();

  useEffect(() => {
    setExecutiveSummary('');
  }, [deal?.id]);

  // Document-backed attestation form state per checklist item
  const [attestingItemId, setAttestingItemId] = useState<string | null>(null);
  const [selectedAttachmentId, setSelectedAttachmentId] = useState<string>('');
  const [pendingUploadAttachment, setPendingUploadAttachment] = useState<{
    id: string;
    name: string;
    url: string;
    type: string;
    sizeBytes: number;
    uploadedAt: string;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [issuingAuthority, setIssuingAuthority] = useState<string>('');
  const [documentReference, setDocumentReference] = useState<string>('');
  const [issueDate, setIssueDate] = useState<string>('');
  const [attestationError, setAttestationError] = useState<string | null>(null);

  // NOI Underwriting Schedule form state
  const [isEditingNoi, setIsEditingNoi] = useState(false);
  const [noiGrossRent, setNoiGrossRent] = useState('');
  const [noiIncomeBasis, setNoiIncomeBasis] = useState<UnderwritingIncomeBasis>('actual_lease');
  const [noiVacancyPercent, setNoiVacancyPercent] = useState('5');
  const [noiLevies, setNoiLevies] = useState('0');
  const [noiInsurance, setNoiInsurance] = useState('0');
  const [noiRepairs, setNoiRepairs] = useState('0');
  const [noiManagementFees, setNoiManagementFees] = useState('0');
  const [noiError, setNoiError] = useState<string | null>(null);
  const [isSavingNoi, setIsSavingNoi] = useState(false);

  const { execute: executeStageChange, isPending: isStageActionPending } = useAsyncAction(
    async (dealId: string, targetStage: DealStage) => {
      if (!onStageChange) return;
      await onStageChange(dealId, targetStage);
    },
    { showErrorToast: false },
  );

  const isStageBusy = Boolean(isStageUpdating || isStageActionPending);

  const handleExportIcMemo = async () => {
    if (!deal || isExportingMemo) return;
    setIsExportingMemo(true);
    try {
      const brandingPromise = fetchActiveTenantBranding();
      const { buildDealMemoPdfBytes } = await import(
        '@/components/deals/dossier/DealMemoPDFReport'
      );
      const resolvedBranding = await brandingPromise;
      const trimmedSummary = executiveSummary.trim();
      const pdfBytes = await buildDealMemoPdfBytes({
        deal,
        branding: resolvedBranding,
        ...(trimmedSummary ? { executiveSummary: trimmedSummary } : {}),
      });

      const parcelSegment = deal.parcelId.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'Parcel';
      const projectSegment = deal.projectName.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'Deal';
      const filename = buildBrandedFilename(
        resolvedBranding,
        `IC_Memo_${parcelSegment}_${projectSegment}.pdf`,
        {
          defaultFilename: `CapeWise_IC_Memo_${parcelSegment}_${projectSegment}.pdf`,
        }
      );

      downloadPdfBytes(pdfBytes, filename);
    } catch (err: unknown) {
      toast({
        title: 'IC Memo Export Failed',
        description:
          err instanceof Error
            ? err.message
            : 'Unable to generate Investment Committee Memo PDF.',
        variant: 'destructive',
      });
    } finally {
      setIsExportingMemo(false);
    }
  };

  const dossier = deal?.evidenceDossier;

  // Resolve statutory rates math: either from frozen dossier or canonical coctFY2025()
  const ratesData = useMemo(() => (deal ? deriveDealRatesData(deal) : null), [deal]);

  const zoningInfo = useMemo(() => (deal ? deriveDealZoningInfo(deal) : null), [deal]);

  const noiSummary = useMemo(() => (deal ? deriveUnderwritingNoiSummary(deal) : null), [deal]);

  if (!isOpen || !deal || !ratesData || !zoningInfo) return null;

  const {
    spatialFindings,
    dueDiligenceList,
    documentBackedCount,
    selfAttestedCount,
    unbackedCount,
    isDocumentBackedComplete,
  } = deriveDueDiligenceSummary(dossier);

  const dealAttachments = deal.attachments ?? [];

  const ensureDossierForWrite = (): DealEvidenceDossier => {
    if (dossier) return dossier;
    return {
      snapshotVersion: '1.0',
      capturedAt: new Date().toISOString(),
      capturedByUid: currentReviewerUid,
      parcelId: deal.parcelId,
      erfNumber: deal.erfNumber,
      address: deal.address,
      statutoryUnderwriting: {
        valuationZar: ratesData.valuationZar,
        valuationTier: ratesData.valuationZar > 0 ? DataConfidenceTier.VERIFIED : DataConfidenceTier.UNAVAILABLE,
        rateFactor: ratesData.rateFactor,
        taxableValuationZar: ratesData.taxableValuationZar,
        rebateDeductionZar: ratesData.rebateDeductionZar,
        monthlyRatesZar: ratesData.monthlyRatesZar,
        fixedWaterTariffZar: ratesData.waterCharge,
        fixedElectricityServiceZar: ratesData.electricityCharge,
        fixedRefuseChargeZar: ratesData.refuseCharge,
        totalMonthlyMunicipalCostZar: ratesData.totalMonthlyOverhead,
        formulaReference: ratesData.formulaRef,
        fiscalYear: ratesData.fiscalYear,
      },
      spatialFindings: [],
      dueDiligenceChecklist: [],
    };
  };

  const openNoiEditor = () => {
    const existing = dossier?.underwritingIncomeSchedule;
    setNoiGrossRent(existing ? String(existing.grossAnnualRentZar) : '');
    setNoiIncomeBasis(existing?.incomeBasis ?? 'actual_lease');
    setNoiVacancyPercent(existing ? String(existing.vacancyRatePercent) : '5');
    setNoiLevies(existing ? String(existing.annualLeviesZar) : '0');
    setNoiInsurance(existing ? String(existing.annualInsuranceZar) : '0');
    setNoiRepairs(existing ? String(existing.annualRepairsZar) : '0');
    setNoiManagementFees(existing ? String(existing.annualManagementFeesZar) : '0');
    setNoiError(null);
    setIsEditingNoi(true);
  };

  const handleSaveNoiSchedule = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!onUpdateDeal || isSavingNoi) return;

    const grossRent = Number.parseFloat(noiGrossRent);
    const vacancyPct = Number.parseFloat(noiVacancyPercent || '0');
    const levies = Number.parseFloat(noiLevies || '0');
    const insurance = Number.parseFloat(noiInsurance || '0');
    const repairs = Number.parseFloat(noiRepairs || '0');
    const managementFees = Number.parseFloat(noiManagementFees || '0');

    if (!Number.isFinite(grossRent) || grossRent < 0) {
      setNoiError('Enter a valid non-negative gross annual rental income in ZAR.');
      return;
    }
    if (!Number.isFinite(vacancyPct) || vacancyPct < 0 || vacancyPct > 100) {
      setNoiError('Vacancy allowance must be between 0% and 100%.');
      return;
    }
    if (
      [levies, insurance, repairs, managementFees].some((n) => !Number.isFinite(n) || n < 0)
    ) {
      setNoiError('Operating expense line items must be valid non-negative ZAR amounts.');
      return;
    }

    const annualMunicipalRatesZar = Number((ratesData.monthlyRatesZar * 12).toFixed(2));
    const schedule: UnderwritingIncomeSchedule = {
      grossAnnualRentZar: grossRent,
      incomeBasis: noiIncomeBasis,
      vacancyRatePercent: vacancyPct,
      annualMunicipalRatesZar,
      annualLeviesZar: levies,
      annualInsuranceZar: insurance,
      annualRepairsZar: repairs,
      annualManagementFeesZar: managementFees,
      updatedAt: new Date().toISOString(),
      updatedByUid: currentReviewerUid,
    };

    const baseDossier = ensureDossierForWrite();
    const updatedDossier: DealEvidenceDossier = {
      ...baseDossier,
      underwritingIncomeSchedule: schedule,
    };

    setIsSavingNoi(true);
    setNoiError(null);
    try {
      await onUpdateDeal(deal.id, { evidenceDossier: updatedDossier });
      setIsEditingNoi(false);
      toast({
        title: 'NOI Schedule Saved',
        description: 'Net operating income and yield updated from explicit lease and expense inputs.',
      });
    } catch {
      setNoiError('Could not save NOI underwriting schedule. Please try again.');
    } finally {
      setIsSavingNoi(false);
    }
  };

  const handleDraftExecutiveSummary = async () => {
    if (isDraftingSummary) return;
    setIsDraftingSummary(true);
    try {
      const ddSummary = {
        spatialFindings,
        dueDiligenceList,
        verifiedCount: documentBackedCount,
        isAllVerified: isDocumentBackedComplete,
      };
      const result = await draftDealExecutiveSummary(deal, ratesData, zoningInfo, ddSummary);
      setExecutiveSummary(result.text);
      if (result.source === 'gemini') {
        toast({
          title: 'Executive Summary Drafted (Gemini AI)',
          description: 'Server-mediated IC underwriting overview generated from dossier evidence.',
        });
      } else if (result.source === 'fallback') {
        toast({
          title: 'Executive Summary Drafted (Deterministic Fallback)',
          description: 'Generated using rule-based underwriting template (AI unavailable or unauthenticated).',
        });
      } else {
        toast({
          title: 'Executive Summary Drafted (Fallback)',
          description: 'Generated using rule-based underwriting template.',
        });
      }
    } finally {
      setIsDraftingSummary(false);
    }
  };

  const handleToggleChecklistItem = async (itemId: string) => {
    if (!dossier || !onUpdateDeal) return;
    const currentList = dossier.dueDiligenceChecklist ?? [];
    const itemIndex = currentList.findIndex(i => i.id === itemId);
    if (itemIndex < 0) return;

    const currentItem = currentList[itemIndex];
    const normalizedItem = dueDiligenceList.find(i => i.id === itemId);
    const isCurrentlyComplete =
      normalizedItem?.status === 'self_attested' || normalizedItem?.status === 'document_backed';
    const nextStatus = isCurrentlyComplete ? 'pending' : 'self_attested';
    const now = new Date().toISOString();

    const updatedList = [...currentList];
    if (nextStatus === 'pending') {
      const {
        verifiedAt: _removedVerifiedAt,
        attestedByUid: _removedAttestedBy,
        evidence: _removedEvidence,
        ...restItem
      } = currentItem;
      updatedList[itemIndex] = {
        ...restItem,
        status: 'pending',
      };
    } else {
      const { evidence: _removedEvidence, ...restItem } = currentItem;
      updatedList[itemIndex] = {
        ...restItem,
        status: 'self_attested',
        verifiedAt: now,
        attestedByUid: currentReviewerUid,
      };
    }

    const updatedDossier = {
      ...dossier,
      dueDiligenceChecklist: updatedList,
    };

    try {
      await onUpdateDeal(deal.id, { evidenceDossier: updatedDossier });
      toast({
        title: nextStatus === 'self_attested' ? 'Self-Attested (No Document)' : 'Item Marked Pending',
        description:
          nextStatus === 'self_attested'
            ? `"${currentItem.title}" marked self-attested. Attach a primary-source document to promote to Document-Backed.`
            : `"${currentItem.title}" reset to pending in deal audit trail.`,
      });
    } catch {
      toast({
        title: 'Update Failed',
        description: 'Could not update checklist item state.',
        variant: 'destructive',
      });
    }
  };

  const openDocumentAttestation = (itemId: string) => {
    const item = dueDiligenceList.find(i => i.id === itemId);
    setAttestingItemId(itemId);
    setSelectedAttachmentId(item?.evidence?.attachmentId ?? dealAttachments[0]?.id ?? '');
    setPendingUploadAttachment(null);
    setUploadError(null);
    setIssuingAuthority(item?.evidence?.issuingAuthority ?? '');
    setDocumentReference(item?.evidence?.documentReference ?? '');
    setIssueDate(item?.evidence?.issueDate ?? new Date().toISOString().slice(0, 10));
    setAttestationError(null);
  };

  const closeDocumentAttestation = () => {
    setAttestingItemId(null);
    setPendingUploadAttachment(null);
    setUploadError(null);
    setAttestationError(null);
  };

  const handleAttachmentFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validation = validateDueDiligenceAttachmentFile(file);
    if (!validation.valid) {
      setUploadError(validation.error);
      setPendingUploadAttachment(null);
      return;
    }

    const newAttachmentId = `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const uploadedAt = new Date().toISOString();
    const safeUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : `attachment://${newAttachmentId}/${encodeURIComponent(file.name)}`;

    setUploadError(null);
    setPendingUploadAttachment({
      id: newAttachmentId,
      name: file.name,
      url: safeUrl,
      type: file.type,
      sizeBytes: file.size,
      uploadedAt,
    });
    setSelectedAttachmentId(newAttachmentId);
  };

  const handleConfirmDocumentAttestation = async (e: React.SyntheticEvent, itemId: string) => {
    e.preventDefault();
    if (!dossier || !onUpdateDeal) return;

    const chosenAttachmentId = pendingUploadAttachment?.id || selectedAttachmentId.trim();
    if (!chosenAttachmentId) {
      setAttestationError('Select an existing attachment or upload a PDF, PNG, or JPEG primary-source document.');
      return;
    }
    if (!issuingAuthority.trim()) {
      setAttestationError('Issuing authority is required (e.g. Cape Town Deeds Office or City of Cape Town).');
      return;
    }
    if (!documentReference.trim()) {
      setAttestationError('Document reference number is required.');
      return;
    }
    if (!issueDate.trim()) {
      setAttestationError('Document issue date is required.');
      return;
    }

    const currentList = dossier.dueDiligenceChecklist ?? [];
    const itemIndex = currentList.findIndex(i => i.id === itemId);
    if (itemIndex < 0) return;

    const now = new Date().toISOString();
    const evidence: ChecklistEvidenceMetadata = {
      attachmentId: chosenAttachmentId,
      issuingAuthority: issuingAuthority.trim(),
      documentReference: documentReference.trim(),
      issueDate: issueDate.trim(),
      attestedByUid: currentReviewerUid,
      attestedAt: now,
    };

    const updatedList = [...currentList];
    updatedList[itemIndex] = {
      ...currentList[itemIndex],
      status: 'document_backed',
      verifiedAt: now,
      attestedByUid: currentReviewerUid,
      evidence,
    };

    const updatedDossier: DealEvidenceDossier = {
      ...dossier,
      dueDiligenceChecklist: updatedList,
    };

    const nextAttachments = pendingUploadAttachment
      ? [...dealAttachments, pendingUploadAttachment]
      : dealAttachments;

    try {
      await onUpdateDeal(deal.id, {
        ...(pendingUploadAttachment ? { attachments: nextAttachments } : {}),
        evidenceDossier: updatedDossier,
      });
      closeDocumentAttestation();
      toast({
        title: 'Document-Backed Attestation Saved',
        description: `"${currentList[itemIndex].title}" linked to ${evidence.issuingAuthority} (${evidence.documentReference}).`,
      });
    } catch {
      setAttestationError('Could not save document attestation. Please try again.');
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
        <div className="p-4 sm:p-5 border-b border-border-default bg-elevated flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="p-1 rounded-md bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20">
                <Building2 className="w-4 h-4" />
              </span>
              <SheetTitle id="deal-dossier-title" className="text-base sm:text-lg font-bold font-display text-fg-primary truncate">
                {deal.projectName}
              </SheetTitle>
              <SheetDescription className="sr-only">
                Deal underwriting dossier, statutory rates breakdown, and IC memo export.
              </SheetDescription>
              <span className={cn(
                'text-caption font-mono font-bold px-2 py-0.5 rounded uppercase border',
                deal.priority === 'High'
                  ? 'bg-state-error/20 text-state-error border-state-error/30'
                  : deal.priority === 'Medium'
                  ? 'bg-state-warning/20 text-state-warning border-state-warning/30'
                  : 'bg-muted text-fg-secondary border-border-default'
              )}>
                {deal.priority}
              </span>
            </div>

            <div className="flex items-center gap-2 text-xs text-fg-secondary font-mono">
              <MapPin className="w-3.5 h-3.5 text-fg-muted shrink-0" />
              <span className="text-primary-600 dark:text-primary-400 font-semibold">[{deal.parcelId}]</span>
              <span className="truncate">{deal.address || 'Cape Town Metro'}</span>
              {dossier && (
                <span className="px-1.5 py-0.2 rounded bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-500/20 text-[10px]">
                  v{dossier.snapshotVersion} Snapshot
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleInspectMap}
              className="bg-elevated hover:bg-muted border-border-default text-fg-primary text-xs gap-1.5 h-8"
              title="Inspect on Interactive Map"
            >
              <MapIcon className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
              <span className="hidden sm:inline">Map</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isExportingMemo}
              aria-busy={isExportingMemo}
              onClick={() => void handleExportIcMemo()}
              className="bg-primary-600 hover:bg-primary-500 text-surface-50 border-primary-500 font-semibold text-xs gap-1.5 h-8 shadow-sm"
              title="Export 1-Click Investment Committee Deal Memo PDF"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isExportingMemo ? 'Generating…' : 'IC Memo'}</span>
            </Button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-surface-400 hover:text-surface-100 hover:bg-surface-800 transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Close dossier drawer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Due Diligence Advisory / Document-Backed Banner */}
        <div className={cn(
          'px-4 py-2.5 border-b text-xs flex items-center justify-between gap-3',
          isDocumentBackedComplete
            ? 'bg-state-success-bg border-state-success-border text-state-success'
            : 'bg-state-warning-bg border-state-warning-border text-state-warning'
        )}>
          <div className="flex items-center gap-2 min-w-0">
            {isDocumentBackedComplete ? (
              <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" />
            )}
            <span className="truncate text-[11px]">
              {isDocumentBackedComplete
                ? 'Document-Backed Due Diligence Complete (user-supplied artifacts; no live Deeds Office or CoCT registry query).'
                : `Advisory Notice: ${unbackedCount} of ${dueDiligenceList.length} item${dueDiligenceList.length === 1 ? '' : 's'} lack primary-source attachments${selfAttestedCount > 0 ? ` (${selfAttestedCount} self-attested)` : ''}.`}
            </span>
          </div>

          <div className="font-mono text-[10px] font-bold shrink-0 bg-surface-900/60 px-2 py-0.5 rounded border border-surface-800">
            {documentBackedCount}/{dueDiligenceList.length} Document-Backed
          </div>
        </div>

        {/* Tab Navigation & Content */}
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
                  isDocumentBackedComplete ? 'bg-state-success/20 text-state-success' : 'bg-state-warning/20 text-state-warning'
                )}>
                  {unbackedCount} unbacked
                </span>
              )}
            </TabsTrigger>
          </TabsList>

          {/* Tab Content Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {/* TAB 1: UNDERWRITING */}
            <TabsContent
              value="underwriting"
              forceMount
              hidden={activeTab !== 'underwriting'}
              className="mt-0"
            >
              {activeTab === 'underwriting' && (
              <div className="space-y-4">
              {/* Valuation & Yield Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Valuation (ZAR)</span>
                  <span className="text-base font-bold text-state-success font-mono">
                    {formatZar(ratesData.valuationZar, DEAL_DOSSIER_ZAR_OPTIONS)}
                  </span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Net Yield</span>
                  <span className={cn(
                    'text-base font-bold font-mono',
                    noiSummary?.netAnnualYield != null ? 'text-state-warning' : 'text-surface-400'
                  )}>
                    {formatNetAnnualYield(noiSummary?.netAnnualYield)}
                  </span>
                </div>
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-muted block uppercase font-mono">Rates Factor</span>
                  <span className="text-base font-bold text-primary-600 dark:text-primary-400 font-mono">
                    {((ratesData.rateFactor || 0) * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-muted block uppercase font-mono">Total Overhead</span>
                  <span className="text-base font-bold text-primary-600 dark:text-primary-400 font-mono">
                    {formatZar(ratesData.totalMonthlyOverhead, DEAL_DOSSIER_ZAR_OPTIONS)}/mo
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
                    <span className="text-surface-100 font-bold">{formatZar(ratesData.taxableValuationZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                  </div>
                  {ratesData.rebateDeductionZar > 0 && (
                    <div className="flex items-center justify-between text-state-success">
                      <span>Statutory Rebate Exemption:</span>
                      <span>- {formatZar(ratesData.rebateDeductionZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span>Monthly Property Rates:</span>
                    <span className="text-surface-100 font-semibold">{formatZar(ratesData.monthlyRatesZar, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                  </div>
                  <div className="flex items-center justify-between text-surface-400">
                    <span>Water Base Infrastructure Tariff:</span>
                    <span>{formatZar(ratesData.waterCharge, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                  </div>
                  <div className="flex items-center justify-between text-surface-400">
                    <span>Electricity Base Access Tariff:</span>
                    <span>{formatZar(ratesData.electricityCharge, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                  </div>
                  <div className="flex items-center justify-between text-surface-400">
                    <span>Refuse & Waste Removal:</span>
                    <span>{formatZar(ratesData.refuseCharge, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                  </div>
                </div>

                <div className="pt-2 border-t border-surface-800 flex items-center justify-between font-bold text-sm">
                  <span className="text-surface-200">Total Est. Monthly Municipal Overhead:</span>
                  <span className="text-state-success">{formatZar(ratesData.totalMonthlyOverhead, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                </div>
              </div>

              {/* IC Memo Executive Summary Drafter */}
              <div className="p-4 bg-muted/60 border border-border-default rounded-xl space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <label
                      htmlFor={executiveSummaryId}
                      className="text-xs font-bold text-fg-primary block"
                    >
                      IC Memo Executive Summary
                    </label>
                    <p className="text-[11px] text-fg-secondary">
                      Synthesizes rates, fail-closed zoning, and due-diligence risks for the exported IC Memo PDF.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleDraftExecutiveSummary()}
                    disabled={isDraftingSummary}
                    aria-busy={isDraftingSummary}
                    className="bg-elevated hover:bg-muted border-border-control text-fg-primary text-xs font-semibold gap-1.5 min-h-[36px]"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                    <span>{isDraftingSummary ? 'Drafting…' : 'Draft Executive Summary'}</span>
                  </Button>
                </div>

                <textarea
                  id={executiveSummaryId}
                  rows={6}
                  value={executiveSummary}
                  onChange={(e) => setExecutiveSummary(e.target.value)}
                  placeholder="Click Draft Executive Summary to generate an editable underwriting overview and risk list before exporting the IC Memo PDF..."
                  className="w-full rounded-lg border border-border-control bg-elevated p-2.5 text-xs text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
              </div>

              {/* NOI Underwriting Schedule */}
              <div className="p-4 bg-surface-900/70 border border-surface-800 rounded-xl space-y-3 font-mono text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-surface-800 gap-2">
                  <div>
                    <span className="font-bold text-surface-200 block">NOI Underwriting Schedule</span>
                    <span className="text-[10px] text-surface-400 font-sans">
                      Net yield is computed strictly from explicit income and operating expense schedules.
                    </span>
                  </div>
                  {onUpdateDeal && !isEditingNoi && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={openNoiEditor}
                      className="bg-surface-800 hover:bg-surface-700 border-surface-700 text-surface-200 text-[11px] h-8 shrink-0"
                    >
                      {noiSummary ? 'Edit NOI Schedule' : 'Add NOI Schedule'}
                    </Button>
                  )}
                </div>

                {isEditingNoi ? (
                  <form onSubmit={(e) => void handleSaveNoiSchedule(e)} className="space-y-3 font-sans">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="noi-gross-rent" className="text-[11px] font-semibold text-surface-300 block mb-1">
                          Gross Annual Rent (ZAR) *
                        </label>
                        <Input
                          id="noi-gross-rent"
                          type="number"
                          min="0"
                          step="any"
                          required
                          value={noiGrossRent}
                          onChange={(e) => setNoiGrossRent(e.target.value)}
                          placeholder="e.g. 960000"
                          className="bg-surface-900 border-border-control text-surface-100 placeholder:text-fg-placeholder text-xs h-9"
                        />
                      </div>
                      <div>
                        <label htmlFor="noi-income-basis" className="text-[11px] font-semibold text-surface-300 block mb-1">
                          Income Basis *
                        </label>
                        <select
                          id="noi-income-basis"
                          value={noiIncomeBasis}
                          onChange={(e) => setNoiIncomeBasis(e.target.value as UnderwritingIncomeBasis)}
                          className="w-full h-9 rounded-md border border-border-control bg-surface-900 px-2.5 text-xs text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                        >
                          <option value="actual_lease">Actual Lease</option>
                          <option value="market_comparable">Market Comparable</option>
                          <option value="pro_forma">Pro Forma</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="noi-vacancy" className="text-[11px] font-semibold text-surface-300 block mb-1">
                          Vacancy Allowance (%)
                        </label>
                        <Input
                          id="noi-vacancy"
                          type="number"
                          min="0"
                          max="100"
                          step="0.1"
                          value={noiVacancyPercent}
                          onChange={(e) => setNoiVacancyPercent(e.target.value)}
                          placeholder="5"
                          className="bg-surface-900 border-border-control text-surface-100 placeholder:text-fg-placeholder text-xs h-9"
                        />
                      </div>
                      <div>
                        <label htmlFor="noi-levies" className="text-[11px] font-semibold text-surface-300 block mb-1">
                          Annual Levies (ZAR)
                        </label>
                        <Input
                          id="noi-levies"
                          type="number"
                          min="0"
                          step="any"
                          value={noiLevies}
                          onChange={(e) => setNoiLevies(e.target.value)}
                          placeholder="0"
                          className="bg-surface-900 border-border-control text-surface-100 placeholder:text-fg-placeholder text-xs h-9"
                        />
                      </div>
                      <div>
                        <label htmlFor="noi-insurance" className="text-[11px] font-semibold text-surface-300 block mb-1">
                          Annual Insurance (ZAR)
                        </label>
                        <Input
                          id="noi-insurance"
                          type="number"
                          min="0"
                          step="any"
                          value={noiInsurance}
                          onChange={(e) => setNoiInsurance(e.target.value)}
                          placeholder="0"
                          className="bg-surface-900 border-border-control text-surface-100 placeholder:text-fg-placeholder text-xs h-9"
                        />
                      </div>
                      <div>
                        <label htmlFor="noi-repairs" className="text-[11px] font-semibold text-surface-300 block mb-1">
                          Annual Repairs & Maintenance (ZAR)
                        </label>
                        <Input
                          id="noi-repairs"
                          type="number"
                          min="0"
                          step="any"
                          value={noiRepairs}
                          onChange={(e) => setNoiRepairs(e.target.value)}
                          placeholder="0"
                          className="bg-surface-900 border-border-control text-surface-100 placeholder:text-fg-placeholder text-xs h-9"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="noi-management" className="text-[11px] font-semibold text-surface-300 block mb-1">
                          Annual Management Fees (ZAR)
                        </label>
                        <Input
                          id="noi-management"
                          type="number"
                          min="0"
                          step="any"
                          value={noiManagementFees}
                          onChange={(e) => setNoiManagementFees(e.target.value)}
                          placeholder="0"
                          className="bg-surface-900 border-border-control text-surface-100 placeholder:text-fg-placeholder text-xs h-9"
                        />
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-surface-900/60 border border-surface-800 text-[11px] font-mono text-surface-300 flex items-center justify-between">
                      <span>Canonical CoCT FY2025 Annual Municipal Rates:</span>
                      <span className="font-bold text-surface-100">
                        {formatZar(ratesData.monthlyRatesZar * 12, DEAL_DOSSIER_ZAR_OPTIONS)} / yr
                      </span>
                    </div>

                    {noiError && (
                      <div role="alert" className="p-2 rounded bg-state-error-bg border border-state-error-border text-state-error text-[11px]">
                        {noiError}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setIsEditingNoi(false)}
                        className="bg-surface-800 border-surface-700 text-surface-200 text-xs h-8"
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={isSavingNoi}
                        className="bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs h-8"
                      >
                        {isSavingNoi ? 'Saving…' : 'Save NOI Schedule'}
                      </Button>
                    </div>
                  </form>
                ) : noiSummary ? (
                  <div className="space-y-2 text-surface-300">
                    <div className="flex items-center justify-between">
                      <span>Declared Income Basis:</span>
                      <span className="text-primary-400 font-semibold">{noiSummary.incomeBasisLabel}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>Gross Annual Rental Income:</span>
                      <span className="text-surface-100 font-bold">{formatZar(noiSummary.grossAnnualRentZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                    <div className="flex items-center justify-between text-surface-400">
                      <span>Less Vacancy Allowance ({noiSummary.vacancyRatePercent}%):</span>
                      <span>- {formatZar(noiSummary.vacancyAllowanceZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                    <div className="flex items-center justify-between border-t border-surface-800/80 pt-1.5">
                      <span>Effective Gross Income (EGI):</span>
                      <span className="text-surface-100 font-semibold">{formatZar(noiSummary.effectiveGrossIncomeZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                    <div className="flex items-center justify-between text-surface-400">
                      <span>Annual Municipal Rates (CoCT FY2025):</span>
                      <span>- {formatZar(noiSummary.annualMunicipalRatesZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                    <div className="flex items-center justify-between text-surface-400">
                      <span>Levies:</span>
                      <span>- {formatZar(noiSummary.annualLeviesZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                    <div className="flex items-center justify-between text-surface-400">
                      <span>Insurance:</span>
                      <span>- {formatZar(noiSummary.annualInsuranceZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                    <div className="flex items-center justify-between text-surface-400">
                      <span>Repairs & Maintenance:</span>
                      <span>- {formatZar(noiSummary.annualRepairsZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                    <div className="flex items-center justify-between text-surface-400">
                      <span>Management Fees:</span>
                      <span>- {formatZar(noiSummary.annualManagementFeesZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                    <div className="pt-2 border-t border-surface-800 flex items-center justify-between font-bold text-sm">
                      <span className="text-surface-200">Net Operating Income (NOI):</span>
                      <span className="text-state-success">{formatZar(noiSummary.netOperatingIncomeZar, DEAL_DOSSIER_ZAR_OPTIONS)} / yr</span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-surface-300">Net Annual Yield (NOI / Acquisition Value):</span>
                      <span className="text-state-warning font-bold">{formatNetAnnualYield(noiSummary.netAnnualYield)}</span>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-lg bg-surface-900/50 border border-dashed border-surface-700 text-[11px] text-surface-400 font-sans">
                    Net yield is <span className="font-mono font-bold text-surface-200">Unavailable</span> until an explicit NOI income and operating expense schedule is entered.
                  </div>
                )}
              </div>

              {/* Legal Formula Citation */}
              <div className="p-3 bg-muted/60 border border-border-default rounded-xl flex items-start gap-2 text-[11px] text-fg-secondary">
                <ShieldCheck className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-fg-primary">Statutory Citation & Compliance</div>
                  <p className="mt-0.5">{ratesData.formulaRef}. Underwriting values are preserved as frozen audit-proof snapshots upon deal creation.</p>
                </div>
              </div>
              </div>
              )}
          </TabsContent>

          {/* TAB 2: ZONING & RIGHTS */}
          <TabsContent
            value="zoning"
            forceMount
            hidden={activeTab !== 'zoning'}
            className="mt-0"
          >
            {activeTab === 'zoning' && (
            <div className="space-y-4">
              {!zoningInfo.isVerified && (
                <div
                  role="status"
                  className="p-3 rounded-xl bg-state-warning-bg border border-state-warning-border text-state-warning flex items-start gap-2.5 text-xs"
                >
                  <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <div className="font-semibold">Unverified Zoning Envelope</div>
                    <p className="text-[11px] mt-0.5">
                      No frozen DMS 2015 zoning envelope is attached to this deal. Height, coverage, floor factor, and permissible uses are unavailable until verified against City of Cape Town zoning records.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-muted block uppercase font-mono">Zoning Scheme</span>
                  <span className="text-base font-bold text-primary-600 dark:text-primary-400 font-mono">{zoningInfo.zoningCode}</span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Floor Factor (FAR)</span>
                  <span className="text-base font-bold text-surface-100 font-mono">
                    {zoningInfo.floorFactor != null ? zoningInfo.floorFactor : 'Unavailable'}
                  </span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Max Height</span>
                  <span className="text-base font-bold text-surface-100 font-mono">
                    {zoningInfo.maxHeightMeters != null ? `${zoningInfo.maxHeightMeters}m` : 'Unavailable'}
                  </span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Max Coverage</span>
                  <span className="text-base font-bold text-surface-100 font-mono">
                    {zoningInfo.maxCoveragePercent != null ? `${zoningInfo.maxCoveragePercent}%` : 'Unavailable'}
                  </span>
                </div>
              </div>

              <div className="p-4 bg-surface-900/60 border border-surface-800 rounded-xl space-y-2">
                <span className="text-xs font-semibold text-surface-200 block">Zoning Scheme Category</span>
                <p className="text-xs text-surface-300 font-sans">
                  {zoningInfo.category ?? 'Unverified — no DMS 2015 zoning category captured'}
                </p>
              </div>

              <div className="p-4 bg-surface-900/60 border border-surface-800 rounded-xl space-y-2">
                <span className="text-xs font-semibold text-surface-200 block">Primary Permissible Uses (DMS 2015)</span>
                {zoningInfo.primaryPermittedUses.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {zoningInfo.primaryPermittedUses.map((use, idx) => (
                      <span key={idx} className="bg-surface-800 border border-surface-700 px-2.5 py-1 rounded-md text-xs text-surface-200 font-mono">
                        {use}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-surface-400 font-mono">
                    Unavailable — verify DMS 2015 zoning certificate before relying on permitted uses.
                  </p>
                )}
              </div>
            </div>
            )}
          </TabsContent>

          {/* TAB 3: SPATIAL EVIDENCE */}
          <TabsContent
            value="evidence"
            forceMount
            hidden={activeTab !== 'evidence'}
            className="mt-0"
          >
            {activeTab === 'evidence' && (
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
            )}
          </TabsContent>

          {/* TAB 4: DUE DILIGENCE CHECKLIST */}
          <TabsContent
            value="checklist"
            forceMount
            hidden={activeTab !== 'checklist'}
            className="mt-0"
          >
            {activeTab === 'checklist' && (
            <div className="space-y-4">
              <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-fg-primary">Document-Backed Due Diligence Progress</span>
                  <span className="text-xs font-mono font-bold text-primary-600 dark:text-primary-400">
                    {dueDiligenceList.length > 0 ? Math.round((documentBackedCount / dueDiligenceList.length) * 100) : 0}%
                  </span>
                </div>
                <div className="w-full bg-canvas rounded-full h-2 overflow-hidden border border-border-subtle">
                  <div
                    className={cn(
                      'h-full transition-all duration-300',
                      isDocumentBackedComplete ? 'bg-state-success' : 'bg-primary-500'
                    )}
                    style={{
                      width: `${dueDiligenceList.length > 0 ? (documentBackedCount / dueDiligenceList.length) * 100 : 0}%`,
                    }}
                  />
                </div>
                <div className="mt-2 flex items-center gap-3 text-[10px] font-mono text-surface-400 flex-wrap">
                  <span>Document-Backed: <strong className="text-state-success">{documentBackedCount}</strong></span>
                  <span>Self-Attested: <strong className="text-state-warning">{selfAttestedCount}</strong></span>
                  <span>Unbacked: <strong className="text-surface-200">{unbackedCount}</strong></span>
                </div>
              </div>

              <div className="space-y-2">
                {dueDiligenceList.length === 0 ? (
                  <div className="p-8 border border-dashed border-surface-800 rounded-xl text-center text-surface-500 text-xs font-mono">
                    No due diligence checklist items recorded for this deal.
                  </div>
                ) : (
                  dueDiligenceList.map((item) => {
                    const isDocumentBacked = item.status === 'document_backed';
                    const isSelfAttested = item.status === 'self_attested';
                    const isChecked = isDocumentBacked || isSelfAttested;
                    const linkedAttachment = item.evidence
                      ? dealAttachments.find((a) => a.id === item.evidence?.attachmentId)
                      : undefined;
                    const isAttestingThis = attestingItemId === item.id;

                    return (
                      <div
                        key={item.id}
                        className={cn(
                          'p-3 rounded-xl border transition-all space-y-2 text-left',
                          isDocumentBacked
                            ? 'bg-surface-900/40 border-state-success-border/60 text-surface-300'
                            : isSelfAttested
                              ? 'bg-surface-900/60 border-state-warning-border/60 text-surface-200'
                              : 'bg-surface-900/80 border-surface-700/80 text-surface-200'
                        )}
                      >
                        <div className="flex items-start gap-3">
                          <IconButton
                            type="button"
                            size="compact"
                            icon={isChecked ? CheckSquare : Square}
                            label={`Toggle ${item.title}`}
                            onClick={() => void handleToggleChecklistItem(item.id)}
                            iconClassName={
                              isDocumentBacked
                                ? 'w-4 h-4 text-state-success'
                                : isSelfAttested
                                  ? 'w-4 h-4 text-state-warning'
                                  : 'w-4 h-4 text-surface-500'
                            }
                            className="mt-0.5 text-surface-400 hover:text-primary-400 rounded"
                          />

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap mb-0.5">
                              <span className={cn('text-xs font-semibold', isDocumentBacked ? 'text-surface-200' : 'text-surface-100')}>
                                {item.title}
                              </span>
                              <span className="text-caption font-mono px-1.5 py-0.2 rounded uppercase bg-surface-800 text-surface-400 border border-surface-700">
                                {item.category}
                              </span>
                              <span className={cn(
                                'text-[10px] font-mono font-bold px-1.5 py-0.5 rounded uppercase border',
                                isDocumentBacked
                                  ? 'bg-state-success-bg text-state-success border-state-success-border'
                                  : isSelfAttested
                                    ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                                    : 'bg-surface-800 text-surface-400 border-surface-700'
                              )}>
                                {formatChecklistStatusLabel(item.status)}
                              </span>
                            </div>

                            {item.notes && (
                              <p className="text-[11px] text-surface-400 leading-normal">{item.notes}</p>
                            )}

                            {isDocumentBacked && item.evidence && (
                              <div className="mt-1.5 p-2 rounded-lg bg-surface-900/70 border border-surface-800 text-[10px] font-mono text-surface-300 space-y-0.5">
                                <div>
                                  <span className="text-surface-500">Authority:</span> {item.evidence.issuingAuthority} ·{' '}
                                  <span className="text-surface-500">Ref:</span> {item.evidence.documentReference}
                                </div>
                                <div>
                                  <span className="text-surface-500">Issued:</span> {item.evidence.issueDate} ·{' '}
                                  <span className="text-surface-500">Artifact:</span> {linkedAttachment?.name ?? item.evidence.attachmentId} ·{' '}
                                  <span className="text-surface-500">Reviewer:</span> {item.evidence.attestedByUid}
                                </div>
                              </div>
                            )}

                            {isSelfAttested && item.verifiedAt && (
                              <div className="text-[10px] font-mono text-state-warning mt-1">
                                Self-attested {item.verifiedAt.slice(0, 10)} by {item.attestedByUid || 'analyst'} — attach a primary-source document to promote to Document-Backed.
                              </div>
                            )}

                            {onUpdateDeal && !isAttestingThis && (
                              <div className="mt-2">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openDocumentAttestation(item.id)}
                                  className="bg-surface-800 hover:bg-surface-700 border-surface-700 text-surface-200 text-[11px] h-7 gap-1.5"
                                >
                                  <Paperclip className="w-3 h-3 text-primary-400" />
                                  <span>{isDocumentBacked ? 'Update Document Evidence' : 'Attach Primary-Source Document'}</span>
                                </Button>
                              </div>
                            )}
                          </div>
                        </div>

                        {isAttestingThis && (
                          <form
                            onSubmit={(e) => void handleConfirmDocumentAttestation(e, item.id)}
                            className="p-3 rounded-lg bg-surface-900 border border-surface-700 space-y-2.5 text-xs"
                          >
                            <div className="font-semibold text-surface-200 flex items-center gap-1.5">
                              <Upload className="w-3.5 h-3.5 text-primary-400" />
                              <span>Promote to Document-Backed</span>
                            </div>

                            {dealAttachments.length > 0 && (
                              <div>
                                <label htmlFor={`att-select-${item.id}`} className="text-[11px] font-semibold text-surface-300 block mb-1">
                                  Select Existing Deal Attachment
                                </label>
                                <select
                                  id={`att-select-${item.id}`}
                                  value={selectedAttachmentId}
                                  onChange={(e) => {
                                    setSelectedAttachmentId(e.target.value);
                                    setPendingUploadAttachment(null);
                                  }}
                                  className="w-full h-9 rounded-md border border-border-control bg-surface-900 px-2.5 text-xs text-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                >
                                  <option value="">— Choose attachment or upload below —</option>
                                  {dealAttachments.map((att) => (
                                    <option key={att.id} value={att.id}>
                                      {att.name} ({att.type})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            <div>
                              <label htmlFor={`att-file-${item.id}`} className="text-[11px] font-semibold text-surface-300 block mb-1">
                                Upload Primary-Source Document (PDF, PNG, JPEG — max 10 MB)
                              </label>
                              <input
                                id={`att-file-${item.id}`}
                                type="file"
                                accept="application/pdf,image/png,image/jpeg"
                                onChange={handleAttachmentFileSelect}
                                className="block w-full text-[11px] text-surface-300 border border-border-control placeholder:text-fg-placeholder rounded-md bg-surface-900 px-2 py-1.5 file:mr-2 file:rounded file:border-0 file:bg-surface-800 file:px-2 file:py-1 file:text-[11px] file:text-surface-200"
                              />
                              {pendingUploadAttachment && (
                                <div className="text-[10px] font-mono text-state-success mt-1">
                                  Ready to attach: {pendingUploadAttachment.name}
                                </div>
                              )}
                              {uploadError && (
                                <div role="alert" className="text-[11px] text-state-error mt-1">
                                  {uploadError}
                                </div>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label htmlFor={`att-authority-${item.id}`} className="text-[11px] font-semibold text-surface-300 block mb-1">
                                  Issuing Authority *
                                </label>
                                <Input
                                  id={`att-authority-${item.id}`}
                                  required
                                  value={issuingAuthority}
                                  onChange={(e) => setIssuingAuthority(e.target.value)}
                                  placeholder="e.g. Cape Town Deeds Office"
                                  className="bg-surface-900 border-border-control text-surface-100 placeholder:text-fg-placeholder text-xs h-9"
                                />
                                <div className="flex gap-1.5 mt-1">
                                  <button
                                    type="button"
                                    onClick={() => setIssuingAuthority('Cape Town Deeds Office')}
                                    className="min-h-6 text-[10px] px-2 py-0.5 rounded bg-surface-800 hover:bg-surface-700 text-surface-300 border border-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                  >
                                    Cape Town Deeds Office
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setIssuingAuthority('City of Cape Town')}
                                    className="min-h-6 text-[10px] px-2 py-0.5 rounded bg-surface-800 hover:bg-surface-700 text-surface-300 border border-surface-700 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                                  >
                                    City of Cape Town
                                  </button>
                                </div>
                              </div>

                              <div>
                                <label htmlFor={`att-ref-${item.id}`} className="text-[11px] font-semibold text-surface-300 block mb-1">
                                  Document Reference Number *
                                </label>
                                <Input
                                  id={`att-ref-${item.id}`}
                                  required
                                  value={documentReference}
                                  onChange={(e) => setDocumentReference(e.target.value)}
                                  placeholder="e.g. T12345/2025 or DMS-2025-0042"
                                  className="bg-surface-900 border-border-control text-surface-100 placeholder:text-fg-placeholder text-xs h-9"
                                />
                              </div>

                              <div>
                                <label htmlFor={`att-date-${item.id}`} className="text-[11px] font-semibold text-surface-300 block mb-1">
                                  Issue Date *
                                </label>
                                <Input
                                  id={`att-date-${item.id}`}
                                  type="date"
                                  required
                                  value={issueDate}
                                  onChange={(e) => setIssueDate(e.target.value)}
                                  className="bg-surface-900 border-border-control text-surface-100 placeholder:text-fg-placeholder text-xs h-9"
                                />
                              </div>
                            </div>

                            {attestationError && (
                              <div role="alert" className="p-2 rounded bg-state-error-bg border border-state-error-border text-state-error text-[11px]">
                                {attestationError}
                              </div>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={closeDocumentAttestation}
                                className="bg-surface-800 border-surface-700 text-surface-200 text-xs h-8"
                              >
                                Cancel
                              </Button>
                              <Button
                                type="submit"
                                size="sm"
                                className="bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs h-8"
                              >
                                Save Document-Backed Attestation
                              </Button>
                            </div>
                          </form>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
            )}
          </TabsContent>
        </div>
        </Tabs>

        {/* Drawer Footer Actions (Pipeline Stage Controls) */}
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
              className="bg-elevated hover:bg-muted border-border-default text-fg-primary text-xs gap-1.5 min-h-[44px]"
            >
              <ExternalLink className="w-4 h-4 text-primary-600 dark:text-primary-400" />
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
      </SheetContent>
    </Sheet>
  );
};

export default DealDossierDrawer;
