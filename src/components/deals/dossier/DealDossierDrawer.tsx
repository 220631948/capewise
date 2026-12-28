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

import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router';
import type { DealEvidenceDossier, DealRecord, DealStage } from '@/types/domain';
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
  Pencil,
  Archive,
  RotateCcw,
  Trash2,
  History,
  User,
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
  onEdit?: (deal: DealRecord) => void;
  onArchive?: (deal: DealRecord) => void;
  onRestore?: (deal: DealRecord) => void;
  onPermanentDelete?: (deal: DealRecord) => void;
  canHardDelete?: boolean;
  assigneeLabel?: string;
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
  onEdit,
  onArchive,
  onRestore,
  onPermanentDelete,
  canHardDelete = false,
  assigneeLabel,
}) => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<DossierTab>('underwriting');
  const [selectedSnapshotKey, setSelectedSnapshotKey] = useState<string>('latest');
  const [isExportingMemo, setIsExportingMemo] = useState(false);

  useEffect(() => {
    setSelectedSnapshotKey('latest');
  }, [deal?.id, deal?.evidenceDossier?.snapshotVersion]);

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
      const pdfBytes = await buildDealMemoPdfBytes({
        deal,
        dossierOverride: dossier ?? null,
        assigneeLabel,
        branding: resolvedBranding,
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

  const snapshotOptions = useMemo(() => {
    const options: Array<{ key: string; label: string; dossier: DealEvidenceDossier; isLatest: boolean }> = [];
    if (deal?.evidenceDossier) {
      options.push({
        key: 'latest',
        label: `v${deal.evidenceDossier.snapshotVersion} (Latest)`,
        dossier: deal.evidenceDossier,
        isLatest: true,
      });
    }
    const history = Array.isArray(deal?.dossierHistory) ? [...deal.dossierHistory].reverse() : [];
    history.forEach((entry, idx) => {
      const dateStr = entry.capturedAt ? entry.capturedAt.slice(0, 10) : '';
      options.push({
        key: `history-${idx}-${entry.snapshotVersion}`,
        label: `v${entry.snapshotVersion}${dateStr ? ` · ${dateStr}` : ''}`,
        dossier: entry,
        isLatest: false,
      });
    });
    return options;
  }, [deal?.evidenceDossier, deal?.dossierHistory]);

  const selectedOption =
    snapshotOptions.find((opt) => opt.key === selectedSnapshotKey) ?? snapshotOptions[0] ?? null;
  const dossier = selectedOption?.dossier ?? deal?.evidenceDossier;
  const isViewingHistorical = Boolean(selectedOption && !selectedOption.isLatest);

  const effectiveDeal = useMemo<DossierDealRecord | null>(() => {
    if (!deal) return null;
    if (dossier === deal.evidenceDossier) return deal;
    return { ...deal, evidenceDossier: dossier ?? undefined };
  }, [deal, dossier]);

  // Resolve statutory rates math: either from frozen dossier or canonical coctFY2025()
  const ratesData = useMemo(
    () => (effectiveDeal ? deriveDealRatesData(effectiveDeal) : null),
    [effectiveDeal],
  );

  const zoningInfo = useMemo(
    () => (effectiveDeal ? deriveDealZoningInfo(effectiveDeal) : null),
    [effectiveDeal],
  );

  if (!isOpen || !deal || !ratesData || !zoningInfo) return null;

  const targetNetYieldPercent =
    dossier?.statutoryUnderwriting?.targetNetYieldPercent ??
    deal.capRate ??
    deal.netAnnualYield ??
    null;

  const { spatialFindings, dueDiligenceList, verifiedCount, isAllVerified } =
    deriveDueDiligenceSummary(dossier);
  const isArchived = Boolean(deal.archivedAt);

  const handleToggleChecklistItem = async (itemId: string) => {
    if (!dossier || !onUpdateDeal || isViewingHistorical) return;
    const currentList = dossier.dueDiligenceChecklist ?? [];
    const itemIndex = currentList.findIndex(i => i.id === itemId);
    if (itemIndex < 0) return;

    const currentItem = currentList[itemIndex];
    const newStatus = currentItem.status === 'verified' ? 'pending' : 'verified';
    const now = new Date().toISOString();

    const updatedList = [...currentList];
    const { verifiedAt: _prevVerifiedAt, ...restItem } = currentItem;
    updatedList[itemIndex] = {
      ...restItem,
      status: newStatus,
      ...(newStatus === 'verified' ? { verifiedAt: now } : {}),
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
              {assigneeLabel && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-800 text-surface-300 border border-surface-700 text-[10px]">
                  <User className="w-3 h-3" aria-hidden="true" />
                  {assigneeLabel}
                </span>
              )}
              {isArchived && (
                <span className="px-1.5 py-0.5 rounded bg-surface-800 text-surface-300 border border-surface-700 text-[10px] uppercase font-bold">
                  Archived
                </span>
              )}
              {dossier && (
                <span className="px-1.5 py-0.5 rounded bg-primary-500/10 text-primary-400 border border-primary-500/20 text-[10px]">
                  v{dossier.snapshotVersion} Snapshot
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {!isArchived && onEdit && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onEdit(deal)}
                className="bg-surface-800 hover:bg-surface-700 border-surface-700 text-surface-200 text-xs gap-1.5 min-h-[36px]"
                title="Edit Deal Details & Underwriting"
                aria-label="Edit deal"
              >
                <Pencil className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                <span className="hidden sm:inline">Edit</span>
              </Button>
            )}

            {!isArchived && onArchive && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onArchive(deal)}
                className="bg-surface-800 hover:bg-state-warning/20 border-surface-700 text-surface-200 hover:text-state-warning text-xs gap-1.5 min-h-[36px]"
                title="Archive Deal"
                aria-label="Archive deal"
              >
                <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Archive</span>
              </Button>
            )}

            {isArchived && onRestore && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onRestore(deal)}
                className="bg-surface-800 hover:bg-state-success/20 border-surface-700 text-surface-200 hover:text-state-success text-xs gap-1.5 min-h-[36px]"
                title="Restore Archived Deal"
                aria-label="Restore deal"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Restore</span>
              </Button>
            )}

            {isArchived && canHardDelete && onPermanentDelete && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onPermanentDelete(deal)}
                className="bg-surface-800 hover:bg-state-error/20 border-state-error/40 text-state-error text-xs gap-1.5 min-h-[36px]"
                title="Permanently Delete Deal"
                aria-label="Permanently delete deal"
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
              className="bg-surface-800 hover:bg-surface-700 border-surface-700 text-surface-200 text-xs gap-1.5 min-h-[36px]"
              title="Inspect on Interactive Map"
            >
              <MapIcon className="w-3.5 h-3.5 text-primary-400" />
              <span className="hidden sm:inline">Map</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isExportingMemo}
              aria-busy={isExportingMemo}
              onClick={() => void handleExportIcMemo()}
              className="bg-primary-600 hover:bg-primary-500 text-surface-50 border-primary-500 font-semibold text-xs gap-1.5 min-h-[36px] shadow-sm"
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

        {/* Snapshot History Switcher (shown when prior snapshots exist) */}
        {snapshotOptions.length > 1 && (
          <div className="px-4 py-2 border-b border-surface-800 bg-surface-900/50 flex items-center justify-between gap-3 text-xs font-mono">
            <div className="flex items-center gap-2 text-surface-300">
              <History className="w-3.5 h-3.5 text-primary-400 shrink-0" aria-hidden="true" />
              <span>Dossier Snapshots ({snapshotOptions.length})</span>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={selectedOption?.key ?? 'latest'}
                onChange={(e) => setSelectedSnapshotKey(e.target.value)}
                aria-label="Select dossier snapshot version"
                className="min-h-[32px] bg-surface-800 border border-surface-700 text-surface-100 rounded-lg px-2 py-1 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-focus-ring"
              >
                {snapshotOptions.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {isViewingHistorical && (
                <button
                  type="button"
                  onClick={() => setSelectedSnapshotKey('latest')}
                  className="inline-flex items-center min-h-6 text-[11px] text-primary-400 hover:text-primary-300 underline cursor-pointer"
                >
                  Latest
                </button>
              )}
            </div>
          </div>
        )}

        {isViewingHistorical && dossier && (
          <div className="px-4 py-2 border-b border-primary-500/30 bg-primary-500/10 text-primary-300 text-[11px] font-mono flex items-center justify-between gap-2">
            <span>
              Viewing historical snapshot v{dossier.snapshotVersion} (captured {dossier.capturedAt.slice(0, 10)}) — read-only.
            </span>
          </div>
        )}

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
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Valuation (ZAR)</span>
                  <span className="text-base font-bold text-state-success font-mono">
                    {formatZar(ratesData.valuationZar, DEAL_DOSSIER_ZAR_OPTIONS)}
                  </span>
                </div>
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Net Yield</span>
                  <span className="text-base font-bold text-state-warning font-mono">
                    {targetNetYieldPercent !== null && Number.isFinite(targetNetYieldPercent)
                      ? `${targetNetYieldPercent}%`
                      : 'Not recorded'}
                  </span>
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

              {/* Legal Formula Citation */}
              <div className="p-3 bg-surface-900/40 border border-surface-800/80 rounded-xl flex items-start gap-2 text-[11px] text-surface-400">
                <ShieldCheck className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-surface-300">Statutory Citation & Compliance</div>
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
                <div className="p-3 bg-surface-900/60 border border-surface-800 rounded-xl">
                  <span className="text-[10px] text-surface-400 block uppercase font-mono">Zoning Scheme</span>
                  <span className="text-base font-bold text-primary-400 font-mono">
                    {zoningInfo.zoningCode || 'Not recorded'}
                  </span>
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
                        <IconButton
                          type="button"
                          size="compact"
                          icon={isVerified ? CheckSquare : Square}
                          label={`Toggle ${item.title}`}
                          disabled={isViewingHistorical}
                          onClick={() => handleToggleChecklistItem(item.id)}
                          iconClassName={isVerified ? 'w-4 h-4 text-state-success' : 'w-4 h-4 text-surface-500'}
                          className="mt-0.5 text-surface-400 hover:text-primary-400 disabled:opacity-40 disabled:cursor-not-allowed rounded"
                        />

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
      </SheetContent>
    </Sheet>
  );
};

export default DealDossierDrawer;
