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
 *   - 2026-12-30: Migrated drawer shell, tab bar, KPI cards, statutory rates card,
 *     zoning cards/pills, spatial evidence cards, due diligence items, and footer
 *     controls from legacy bg-surface-900/800 and text-surface-* to canonical
 *     semantic role tokens (bg-canvas, bg-elevated, bg-muted, border-border-default,
 *     border-border-control, text-fg-primary, text-fg-secondary); paired fixed-tint
 *     bg-primary-600 buttons with text-white.
 *   - 2026-12-30: Persisted IC Memo executive summary on DealEvidenceDossier
 *     (or top-level DealRecord fallback) via onUpdateDeal with hydration on open/switch,
 *     auto-save after AI drafting and blur, Save Summary control, inline save status,
 *     and dirty-edit flush before closing or navigating to the map.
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
 *   - Design tokens: canonical semantic role tokens (bg-canvas/elevated/muted, text-fg-*, border-border-*) and primary-*
 *   - Zero hardcoded rates — delegate to coctFY2025()
 *   - Minimum 44px touch targets on buttons, WCAG AA contrast
 * ============================================================
 */

import React, { useState, useMemo, useEffect, useId, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router';
import type { DealRecord, DealStage } from '@/types/domain';
import { DEAL_STAGE_LABELS, nextDealStage, prevDealStage } from '@/types/domain';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/Sheet';
import { useToast } from '@/components/ui/useToast';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import {
  DEAL_DOSSIER_ZAR_OPTIONS,
  deriveDealRatesData,
  deriveDealZoningInfo,
  deriveDueDiligenceSummary,
  type DossierDealRecord,
} from '@/components/deals/dossier/dealDossierDerivations';
import { draftDealExecutiveSummary } from '@/components/deals/dossier/dealExecutiveSummaryDrafter';
import type { GroundingCitation } from '@/services/geminiService';
import { GroundingCitationsBar } from '@/components/ai/GroundingCitationsBar';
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
  Sparkles,
  Save,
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
type SummarySaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

function getPersistedExecutiveSummary(record: DossierDealRecord | null): string {
  return record?.evidenceDossier?.executiveSummary ?? record?.executiveSummary ?? '';
}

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
  const [activeTab, setActiveTab] = useState<DossierTab>('underwriting');
  const [isExportingMemo, setIsExportingMemo] = useState(false);
  const initialSummary = getPersistedExecutiveSummary(deal);
  const [executiveSummary, setExecutiveSummary] = useState(initialSummary);
  const [lastSavedSummary, setLastSavedSummary] = useState(initialSummary);
  const [summarySaveStatus, setSummarySaveStatus] = useState<SummarySaveStatus>(
    initialSummary ? 'saved' : 'idle',
  );
  const [summaryCitations, setSummaryCitations] = useState<GroundingCitation[]>([]);
  const [summarySource, setSummarySource] = useState<'gemini' | 'fallback' | 'error-fallback' | null>(null);
  const [isDraftingSummary, setIsDraftingSummary] = useState(false);
  const executiveSummaryId = useId();
  const activeDealIdRef = useRef<string | null>(deal?.id ?? null);
  const wasOpenRef = useRef<boolean>(isOpen);
  const executiveSummaryRef = useRef<string>(initialSummary);
  const lastSavedSummaryRef = useRef<string>(initialSummary);
  const inFlightSaveRef = useRef<{
    dealId: string;
    text: string;
    promise: Promise<boolean>;
  } | null>(null);

  useEffect(() => {
    const nextSaved = getPersistedExecutiveSummary(deal);
    const nextDealId = deal?.id ?? null;
    const dealChanged = activeDealIdRef.current !== nextDealId;
    const reopened = isOpen && !wasOpenRef.current;

    activeDealIdRef.current = nextDealId;
    wasOpenRef.current = isOpen;

    if (dealChanged || reopened) {
      executiveSummaryRef.current = nextSaved;
      lastSavedSummaryRef.current = nextSaved;
      setExecutiveSummary(nextSaved);
      setLastSavedSummary(nextSaved);
      setSummarySaveStatus(nextSaved ? 'saved' : 'idle');
      setSummaryCitations([]);
      setSummarySource(null);
      return;
    }

    if (
      nextSaved !== lastSavedSummaryRef.current &&
      executiveSummaryRef.current === lastSavedSummaryRef.current
    ) {
      executiveSummaryRef.current = nextSaved;
      lastSavedSummaryRef.current = nextSaved;
      setExecutiveSummary(nextSaved);
      setLastSavedSummary(nextSaved);
      setSummarySaveStatus(nextSaved ? 'saved' : 'idle');
    }
  }, [deal, isOpen]);

  const persistExecutiveSummary = useCallback(
    async (
      nextSummary: string,
      options?: { showErrorToast?: boolean; showMissingHandlerToast?: boolean },
    ): Promise<boolean> => {
      if (!deal) return false;
      if (!onUpdateDeal) {
        setSummarySaveStatus('dirty');
        if (options?.showMissingHandlerToast) {
          toast({
            title: 'Save Failed',
            description: 'Unable to save executive summary without a deal update handler.',
            variant: 'destructive',
          });
        }
        return false;
      }

      const dealId = deal.id;
      const existingInFlight = inFlightSaveRef.current;
      if (
        existingInFlight &&
        existingInFlight.dealId === dealId &&
        existingInFlight.text === nextSummary
      ) {
        return existingInFlight.promise;
      }

      const currentDossier = deal.evidenceDossier;
      const updates: Partial<DealRecord> = currentDossier
        ? {
            evidenceDossier: {
              ...currentDossier,
              executiveSummary: nextSummary,
            },
          }
        : {
            executiveSummary: nextSummary,
          };

      setSummarySaveStatus('saving');
      const savePromise = (async () => {
        try {
          await onUpdateDeal(dealId, updates);
          if (activeDealIdRef.current === dealId) {
            lastSavedSummaryRef.current = nextSummary;
            setLastSavedSummary(nextSummary);
            setSummarySaveStatus(executiveSummaryRef.current === nextSummary ? 'saved' : 'dirty');
          }
          return true;
        } catch (err: unknown) {
          if (activeDealIdRef.current === dealId) {
            setSummarySaveStatus('error');
          }
          if (options?.showErrorToast !== false) {
            toast({
              title: 'Save Failed',
              description:
                err instanceof Error && err.message
                  ? err.message
                  : 'Could not save executive summary. Your edits remain in the editor.',
              variant: 'destructive',
            });
          }
          return false;
        } finally {
          if (inFlightSaveRef.current?.promise === savePromise) {
            inFlightSaveRef.current = null;
          }
        }
      })();

      inFlightSaveRef.current = { dealId, text: nextSummary, promise: savePromise };
      return savePromise;
    },
    [deal, onUpdateDeal, toast],
  );

  const flushPendingExecutiveSummary = useCallback(async () => {
    if (!deal || !onUpdateDeal) return;
    const currentText = executiveSummaryRef.current;
    if (currentText === lastSavedSummaryRef.current) return;
    await persistExecutiveSummary(currentText);
  }, [deal, onUpdateDeal, persistExecutiveSummary]);

  const handleClose = useCallback(async () => {
    await flushPendingExecutiveSummary();
    onClose();
  }, [flushPendingExecutiveSummary, onClose]);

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
        executiveSummary: trimmedSummary,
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

  if (!isOpen || !deal || !ratesData || !zoningInfo) return null;

  const { spatialFindings, dueDiligenceList, verifiedCount, isAllVerified } =
    deriveDueDiligenceSummary(dossier);

  const handleDraftExecutiveSummary = async () => {
    if (isDraftingSummary) return;
    setIsDraftingSummary(true);
    try {
      const ddSummary = {
        spatialFindings,
        dueDiligenceList,
        verifiedCount,
        isAllVerified,
      };
      const result = await draftDealExecutiveSummary(deal, ratesData, zoningInfo, ddSummary);
      executiveSummaryRef.current = result.text;
      setExecutiveSummary(result.text);
      setSummaryCitations(result.groundingCitations ?? []);
      setSummarySource(result.source);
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
      if (onUpdateDeal) {
        await persistExecutiveSummary(result.text);
      } else {
        setSummarySaveStatus('dirty');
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

  const handleInspectMap = async () => {
    await flushPendingExecutiveSummary();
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

  const isSummaryDirty = executiveSummary !== lastSavedSummary;
  const summaryStatusLabel =
    summarySaveStatus === 'saving'
      ? 'Saving...'
      : summarySaveStatus === 'error'
      ? 'Save failed'
      : isSummaryDirty || summarySaveStatus === 'dirty'
      ? 'Unsaved changes'
      : summarySaveStatus === 'saved'
      ? 'Saved'
      : null;

  return (
    <Sheet open={isOpen} onOpenChange={(open) => { if (!open) void handleClose(); }}>
      <SheetContent
        side="right"
        hideCloseButton
        className="w-full max-w-2xl sm:max-w-2xl bg-canvas border-l border-border-default shadow-2xl flex flex-col h-full p-0 gap-0"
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
              onClick={() => void handleInspectMap()}
              className="bg-elevated hover:bg-muted text-fg-primary text-xs gap-1.5 h-8"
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
              className="bg-primary-600 hover:bg-primary-500 text-white border-primary-500 font-semibold text-xs gap-1.5 h-8 shadow-sm"
              title="Export 1-Click Investment Committee Deal Memo PDF"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isExportingMemo ? 'Generating…' : 'IC Memo'}</span>
            </Button>

            <button
              type="button"
              onClick={() => void handleClose()}
              className="p-1.5 rounded-lg text-fg-secondary hover:text-fg-primary hover:bg-muted transition-colors cursor-pointer min-h-[36px] min-w-[36px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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

          <div className="font-mono text-[10px] font-bold shrink-0 bg-elevated px-2 py-0.5 rounded border border-border-default">
            {verifiedCount}/{dueDiligenceList.length} Verified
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
            className="border-border-default bg-elevated px-4 text-xs font-mono"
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
                <span className="text-[10px] bg-muted px-1.5 py-0.2 rounded-full text-fg-secondary">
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
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-secondary block uppercase font-mono">Valuation (ZAR)</span>
                  <span className="text-base font-bold text-state-success font-mono">
                    {formatZar(ratesData.valuationZar, DEAL_DOSSIER_ZAR_OPTIONS)}
                  </span>
                </div>
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-secondary block uppercase font-mono">Net Yield</span>
                  <span className="text-base font-bold text-state-warning font-mono">
                    {deal.netAnnualYield ?? 8.5}%
                  </span>
                </div>
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-secondary block uppercase font-mono">Rates Factor</span>
                  <span className="text-base font-bold text-primary-600 dark:text-primary-400 font-mono">
                    {((ratesData.rateFactor || 0) * 100).toFixed(2)}%
                  </span>
                </div>
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-secondary block uppercase font-mono">Total Overhead</span>
                  <span className="text-base font-bold text-primary-600 dark:text-primary-400 font-mono">
                    {formatZar(ratesData.totalMonthlyOverhead, DEAL_DOSSIER_ZAR_OPTIONS)}/mo
                  </span>
                </div>
              </div>

              {/* Statutory Rates Overhead Detailed Breakdown */}
              <div className="p-4 bg-elevated border border-border-default rounded-xl space-y-3 font-mono text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-border-default">
                  <span className="font-bold text-fg-primary">Statutory CoCT Rates & Utilities</span>
                  <span className="text-[10px] text-primary-600 dark:text-primary-400 bg-primary-500/10 border border-primary-500/20 px-2 py-0.5 rounded">
                    {ratesData.fiscalYear} Schedule
                  </span>
                </div>

                <div className="space-y-2 text-fg-secondary">
                  <div className="flex items-center justify-between">
                    <span>Taxable Valuation Base:</span>
                    <span className="text-fg-primary font-bold">{formatZar(ratesData.taxableValuationZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                  </div>
                  {ratesData.rebateDeductionZar > 0 && (
                    <div className="flex items-center justify-between text-state-success">
                      <span>Statutory Rebate Exemption:</span>
                      <span>- {formatZar(ratesData.rebateDeductionZar, DEAL_DOSSIER_ZAR_OPTIONS)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span>Monthly Property Rates:</span>
                    <span className="text-fg-primary font-semibold">{formatZar(ratesData.monthlyRatesZar, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                  </div>
                  <div className="flex items-center justify-between text-fg-secondary">
                    <span>Water Base Infrastructure Tariff:</span>
                    <span>{formatZar(ratesData.waterCharge, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                  </div>
                  <div className="flex items-center justify-between text-fg-secondary">
                    <span>Electricity Base Access Tariff:</span>
                    <span>{formatZar(ratesData.electricityCharge, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                  </div>
                  <div className="flex items-center justify-between text-fg-secondary">
                    <span>Refuse & Waste Removal:</span>
                    <span>{formatZar(ratesData.refuseCharge, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                  </div>
                </div>

                <div className="pt-2 border-t border-border-default flex items-center justify-between font-bold text-sm">
                  <span className="text-fg-primary">Total Est. Monthly Municipal Overhead:</span>
                  <span className="text-state-success">{formatZar(ratesData.totalMonthlyOverhead, DEAL_DOSSIER_ZAR_OPTIONS)} / mo</span>
                </div>
              </div>

              {/* IC Memo Executive Summary Drafter */}
              <div className="p-4 bg-muted/60 border border-border-default rounded-xl space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <label
                        htmlFor={executiveSummaryId}
                        className="text-xs font-bold text-fg-primary block"
                      >
                        IC Memo Executive Summary
                      </label>
                      {summaryStatusLabel && (
                        <span
                          role="status"
                          aria-live="polite"
                          className={cn(
                            'text-[11px] font-mono font-medium',
                            summarySaveStatus === 'error'
                              ? 'text-state-error'
                              : summarySaveStatus === 'saving'
                              ? 'text-fg-secondary'
                              : isSummaryDirty || summarySaveStatus === 'dirty'
                              ? 'text-state-warning'
                              : 'text-state-success',
                          )}
                        >
                          {summaryStatusLabel}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-fg-secondary">
                      Synthesizes rates, fail-closed zoning, and due-diligence risks for the exported IC Memo PDF.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void persistExecutiveSummary(executiveSummaryRef.current, {
                          showErrorToast: true,
                          showMissingHandlerToast: true,
                        })
                      }
                      disabled={
                        summarySaveStatus === 'saving' ||
                        isDraftingSummary ||
                        (!isSummaryDirty && summarySaveStatus !== 'error')
                      }
                      aria-busy={summarySaveStatus === 'saving'}
                      className="bg-elevated hover:bg-muted border-border-control text-fg-primary text-xs font-semibold gap-1.5 min-h-[36px]"
                    >
                      <Save className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                      <span>Save Summary</span>
                    </Button>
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
                </div>

                <textarea
                  id={executiveSummaryId}
                  rows={6}
                  value={executiveSummary}
                  onChange={(e) => {
                    const nextValue = e.target.value;
                    executiveSummaryRef.current = nextValue;
                    setExecutiveSummary(nextValue);
                    if (nextValue === lastSavedSummaryRef.current) {
                      setSummarySaveStatus(nextValue ? 'saved' : 'idle');
                    } else {
                      setSummarySaveStatus('dirty');
                    }
                  }}
                  onBlur={() => {
                    if (
                      onUpdateDeal &&
                      executiveSummaryRef.current !== lastSavedSummaryRef.current
                    ) {
                      void persistExecutiveSummary(executiveSummaryRef.current);
                    }
                  }}
                  placeholder="Click Draft Executive Summary to generate an editable underwriting overview and risk list before exporting the IC Memo PDF..."
                  className="w-full rounded-lg border border-border-control bg-elevated p-2.5 text-xs text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <GroundingCitationsBar
                  citations={summaryCitations}
                  isFallback={summarySource === 'fallback' || summarySource === 'error-fallback'}
                  fallbackLabel="Deterministic IC Underwriting Fallback Mode — Generated from rule-based template"
                />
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
                  <span className="text-[10px] text-fg-secondary block uppercase font-mono">Zoning Scheme</span>
                  <span className="text-base font-bold text-primary-600 dark:text-primary-400 font-mono">{zoningInfo.zoningCode}</span>
                </div>
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-secondary block uppercase font-mono">Floor Factor (FAR)</span>
                  <span className="text-base font-bold text-fg-primary font-mono">
                    {zoningInfo.floorFactor != null ? zoningInfo.floorFactor : 'Unavailable'}
                  </span>
                </div>
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-secondary block uppercase font-mono">Max Height</span>
                  <span className="text-base font-bold text-fg-primary font-mono">
                    {zoningInfo.maxHeightMeters != null ? `${zoningInfo.maxHeightMeters}m` : 'Unavailable'}
                  </span>
                </div>
                <div className="p-3 bg-muted/60 border border-border-default rounded-xl">
                  <span className="text-[10px] text-fg-secondary block uppercase font-mono">Max Coverage</span>
                  <span className="text-base font-bold text-fg-primary font-mono">
                    {zoningInfo.maxCoveragePercent != null ? `${zoningInfo.maxCoveragePercent}%` : 'Unavailable'}
                  </span>
                </div>
              </div>

              <div className="p-4 bg-elevated border border-border-default rounded-xl space-y-2">
                <span className="text-xs font-semibold text-fg-primary block">Zoning Scheme Category</span>
                <p className="text-xs text-fg-secondary font-sans">
                  {zoningInfo.category ?? 'Unverified — no DMS 2015 zoning category captured'}
                </p>
              </div>

              <div className="p-4 bg-elevated border border-border-default rounded-xl space-y-2">
                <span className="text-xs font-semibold text-fg-primary block">Primary Permissible Uses (DMS 2015)</span>
                {zoningInfo.primaryPermittedUses.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {zoningInfo.primaryPermittedUses.map((use, idx) => (
                      <span key={idx} className="bg-muted border border-border-default px-2.5 py-1 rounded-md text-xs text-fg-primary font-mono">
                        {use}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-fg-secondary font-mono">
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
              <div className="flex items-center justify-between text-xs text-fg-secondary font-mono">
                <span>Frozen Spatial Findings ({spatialFindings.length})</span>
                {dossier?.capturedAt && <span>Captured {dossier.capturedAt.slice(0, 10)}</span>}
              </div>

              {spatialFindings.length === 0 ? (
                <div className="p-8 border border-dashed border-border-default rounded-xl text-center text-fg-secondary text-xs font-mono">
                  No spatial overlay constraints or buffer conflicts attached to this deal snapshot.
                </div>
              ) : (
                spatialFindings.map((finding) => (
                  <div key={finding.id} className="p-3.5 bg-elevated border border-border-default rounded-xl space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-semibold text-xs text-fg-primary">{finding.title}</div>
                      <ConfidenceBadge tier={finding.tier} size="sm" source={finding.source} />
                    </div>
                    <p className="text-xs text-fg-secondary font-sans leading-relaxed">{finding.details}</p>
                    <div className="flex items-center gap-2 pt-1 font-mono text-[10px] text-fg-secondary">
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
                  <span className="text-xs font-semibold text-fg-primary">Due Diligence Audit Progress</span>
                  <span className="text-xs font-mono font-bold text-primary-600 dark:text-primary-400">
                    {dueDiligenceList.length > 0 ? Math.round((verifiedCount / dueDiligenceList.length) * 100) : 100}%
                  </span>
                </div>
                <div className="w-full bg-canvas rounded-full h-2 overflow-hidden border border-border-subtle">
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
                  <div className="p-8 border border-dashed border-border-default rounded-xl text-center text-fg-secondary text-xs font-mono">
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
                            ? 'bg-muted/40 border-border-default text-fg-secondary'
                            : 'bg-elevated border-border-default text-fg-primary'
                        )}
                      >
                        <IconButton
                          type="button"
                          size="compact"
                          icon={isVerified ? CheckSquare : Square}
                          label={`Toggle ${item.title}`}
                          onClick={() => handleToggleChecklistItem(item.id)}
                          iconClassName={isVerified ? 'w-4 h-4 text-state-success' : 'w-4 h-4 text-fg-secondary'}
                          className="mt-0.5 text-fg-secondary hover:text-primary-600 dark:hover:text-primary-400 rounded"
                        />

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap mb-0.5">
                            <span className={cn('text-xs font-semibold', isVerified ? 'line-through text-fg-secondary' : 'text-fg-primary')}>
                              {item.title}
                            </span>
                            <span className="text-caption font-mono px-1.5 py-0.2 rounded uppercase bg-muted text-fg-secondary border border-border-default">
                              {item.category}
                            </span>
                          </div>
                          {item.notes && (
                            <p className="text-[11px] text-fg-secondary leading-normal">{item.notes}</p>
                          )}
                          {item.verifiedAt && (
                            <div className="text-[10px] font-mono text-state-success mt-1">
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
            )}
          </TabsContent>
        </div>
        </Tabs>

        {/* Drawer Footer Actions (Pipeline Stage Controls) */}
        <div className="p-4 border-t border-border-default bg-elevated flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={deal.stage === 'lead' || isStageBusy}
            aria-busy={isStageBusy}
            onClick={handlePrev}
            className="bg-muted hover:bg-muted/80 border-border-control text-fg-primary text-xs gap-1.5 min-h-[44px]"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>{isStageBusy ? 'Updating…' : 'Previous Stage'}</span>
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleInspectMap}
              className="bg-elevated hover:bg-muted text-fg-primary text-xs gap-1.5 min-h-[44px]"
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
                className="bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs gap-1.5 min-h-[44px] shadow-md shadow-primary-600/20"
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
