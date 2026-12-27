/**
 * ============================================================
 * FILE: src/components/deals/EditDealDialog.tsx
 * PURPOSE:
 *   Dedicated property deal editor modal reusing AddDealDialog field
 *   validation and CoCT FY2025 statutory underwriting, paired with
 *   optimistic concurrency checks (`updatedAt`) and versioned
 *   DealEvidenceDossier snapshots.
 *
 * RESPONSIBILITIES:
 *   - Edit projectName, parcelId, address, stage, priority, value,
 *     expectedCloseDate, notes, assignedTo (teammate picker), and
 *     underwriting/zoning parameters
 *   - Detect stale revision conflicts (both live onSnapshot drift and
 *     server-side optimistic concurrency rejection) and allow Reload
 *     Latest or Force Overwrite without silent data loss
 *   - Increment DealEvidenceDossier snapshotVersion and preserve prior
 *     snapshots in dossierHistory when underwriting or zoning changes
 *   - Surface persisted, staged_locally, conflict, and failed outcomes
 *
 * ARCHITECTURE ROLE:
 *   Modal dialog mounted in DealsPage.tsx and triggered from KanbanCard,
 *   table rows, and DealDossierDrawer.
 *
 * KEY ELEMENTS:
 *   - EditDealDialog (exported React.FC<EditDealDialogProps>)
 *   - EditDealDialogProps (interface)
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useMemo)
 *   - @/hooks/useDeals (DealMutationResult, UpdateDealOptions)
 *   - @/hooks/useTenantDirectory (TenantDirectoryMember, resolveMemberLabel)
 *   - @/lib/dealDossierVersioning (versionDealEvidenceDossier, hasUnderwritingOrZoningChanged, incrementSnapshotVersion)
 *   - ./dealFormUtils (validateDealFormInput, parseOptionalNumber, computeLiveDealUnderwriting)
 *   - @/components/ui (Dialog, DialogContent, DialogHeader, DialogTitle, Button, Input, Textarea, InlineAlert, useToast)
 *   - @/types/domain (DealRecord, DealStage, DealPriority, DEAL_STAGES_ORDERED, DEAL_STAGE_LABELS)
 *
 * DATA FLOW:
 *   Input: deal, isOpen, onClose, onUpdateDeal, tenantMembers, currentUserUid
 *   Output: Concurrency-safe Partial<DealRecord> write with versioned evidenceDossier
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for real-time collaborative pipeline editing,
 *     optimistic concurrency conflict resolution, teammate assignment,
 *     and versioned underwriting dossier snapshots.
 *
 * AI AGENT NOTES:
 *   - Use React.SyntheticEvent (never React.FormEvent per ESLint rule).
 *   - Never assign `undefined` to Firestore payload fields.
 *   - Tokens: surface-*, primary-*, state-* only.
 * ============================================================
 */

import React, { useState, useEffect, useMemo } from 'react';
import type { DealMutationResult, UpdateDealOptions } from '@/hooks/useDeals';
import type { TenantDirectoryMember } from '@/hooks/useTenantDirectory';
import { resolveMemberLabel } from '@/hooks/useTenantDirectory';
import {
  hasUnderwritingOrZoningChanged,
  incrementSnapshotVersion,
  versionDealEvidenceDossier,
} from '@/lib/dealDossierVersioning';
import {
  computeLiveDealUnderwriting,
  parseOptionalNumber,
  validateDealFormInput,
} from './dealFormUtils';
import { formatDealErrorMessage } from './dealErrorUtils';
import type { DealPriority, DealRecord, DealStage } from '@/types/domain';
import { DEAL_STAGE_LABELS, DEAL_STAGES_ORDERED } from '@/types/domain';
import { Button } from '@/components/ui/Button';
import { InlineAlert } from '@/components/ui/InlineAlert';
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
  Calendar,
  DollarSign,
  FileCheck,
  Layers,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export interface EditDealDialogProps {
  deal: DealRecord | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdateDeal: (
    id: string,
    updates: Partial<DealRecord>,
    options?: UpdateDealOptions,
  ) => Promise<DealMutationResult | void>;
  tenantMembers?: TenantDirectoryMember[];
  currentUserUid?: string;
}

function getIsoUpdatedAt(deal: DealRecord | null): string | null {
  if (!deal) return null;
  return typeof deal.updatedAt === 'string' && deal.updatedAt.trim() ? deal.updatedAt : null;
}

export const EditDealDialog: React.FC<EditDealDialogProps> = ({
  deal,
  isOpen,
  onClose,
  onUpdateDeal,
  tenantMembers = [],
  currentUserUid = 'analyst',
}) => {
  const { toast } = useToast();

  const [projectName, setProjectName] = useState('');
  const [parcelId, setParcelId] = useState('');
  const [address, setAddress] = useState('');
  const [stage, setStage] = useState<DealStage>('lead');
  const [priority, setPriority] = useState<DealPriority>('Medium');
  const [value, setValue] = useState('');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');
  const [notes, setNotes] = useState('');
  const [assignedTo, setAssignedTo] = useState<string[]>([]);

  // Underwriting & zoning inputs
  const [zoningCode, setZoningCode] = useState('');
  const [zoningCategory, setZoningCategory] = useState('');
  const [floorFactor, setFloorFactor] = useState('');
  const [maxHeightMeters, setMaxHeightMeters] = useState('');
  const [maxCoveragePercent, setMaxCoveragePercent] = useState('');
  const [targetNetYield, setTargetNetYield] = useState('');

  // Optimistic concurrency tracking
  const [loadedDealId, setLoadedDealId] = useState<string | null>(null);
  const [baseUpdatedAt, setBaseUpdatedAt] = useState<string | null>(null);
  const [conflictRemoteDeal, setConflictRemoteDeal] = useState<DealRecord | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const hydrateFromDeal = (source: DealRecord) => {
    const dossier = source.evidenceDossier;
    const zoningEnv = dossier?.zoningEnvelope;
    const existingYield =
      dossier?.statutoryUnderwriting?.targetNetYieldPercent ??
      (typeof source.capRate === 'number' ? source.capRate : null);

    setProjectName(source.projectName || '');
    setParcelId(source.parcelId || '');
    setAddress(source.address || '');
    setStage(source.stage || 'lead');
    setPriority(source.priority || 'Medium');
    setValue(typeof source.value === 'number' ? String(source.value) : '');
    setExpectedCloseDate(typeof source.expectedCloseDate === 'string' ? source.expectedCloseDate : '');
    setNotes(source.notes || '');
    setAssignedTo(Array.isArray(source.assignedTo) ? source.assignedTo.filter(Boolean) : []);

    setZoningCode(zoningEnv?.zoningCode || '');
    setZoningCategory(zoningEnv?.category || '');
    setFloorFactor(typeof zoningEnv?.floorFactor === 'number' ? String(zoningEnv.floorFactor) : '');
    setMaxHeightMeters(
      typeof zoningEnv?.maxHeightMeters === 'number' ? String(zoningEnv.maxHeightMeters) : '',
    );
    setMaxCoveragePercent(
      typeof zoningEnv?.maxCoveragePercent === 'number' ? String(zoningEnv.maxCoveragePercent) : '',
    );
    setTargetNetYield(typeof existingYield === 'number' ? String(existingYield) : '');

    setLoadedDealId(source.id);
    setBaseUpdatedAt(getIsoUpdatedAt(source));
    setConflictRemoteDeal(null);
    setConflictMessage(null);
    setSubmitError(null);
  };

  useEffect(() => {
    if (!isOpen || !deal) {
      if (!isOpen) {
        setLoadedDealId(null);
        setBaseUpdatedAt(null);
        setConflictRemoteDeal(null);
        setConflictMessage(null);
        setSubmitError(null);
      }
      return;
    }

    if (loadedDealId !== deal.id) {
      hydrateFromDeal(deal);
      return;
    }

    // Live onSnapshot update arrived while the user is editing this deal
    const liveUpdatedAt = getIsoUpdatedAt(deal);
    if (baseUpdatedAt && liveUpdatedAt && liveUpdatedAt !== baseUpdatedAt && !isSubmitting) {
      setConflictRemoteDeal(deal);
      setConflictMessage(
        'A teammate updated this deal in real time while you were editing. Reload the latest revision before saving, or choose Overwrite.',
      );
    }
  }, [isOpen, deal, loadedDealId, baseUpdatedAt, isSubmitting]);

  const liveUnderwriting = useMemo(
    () => computeLiveDealUnderwriting(value, zoningCode || notes || 'Single Residential 1'),
    [value, zoningCode, notes],
  );

  const willVersionDossier = useMemo(() => {
    if (!deal) return false;
    return hasUnderwritingOrZoningChanged(deal, {
      parcelId,
      address,
      valuationZar: parseFloat(value) || 0,
      targetNetYieldPercent: parseOptionalNumber(targetNetYield),
      zoningCode,
      zoningCategory,
      floorFactor: parseOptionalNumber(floorFactor),
      maxHeightMeters: parseOptionalNumber(maxHeightMeters),
      maxCoveragePercent: parseOptionalNumber(maxCoveragePercent),
    });
  }, [
    deal,
    parcelId,
    address,
    value,
    targetNetYield,
    zoningCode,
    zoningCategory,
    floorFactor,
    maxHeightMeters,
    maxCoveragePercent,
  ]);

  if (!isOpen || !deal) return null;

  const currentVersion = deal.evidenceDossier?.snapshotVersion ?? null;
  const nextVersionPreview = currentVersion
    ? incrementSnapshotVersion(currentVersion)
    : '1.0';

  const toggleAssignee = (uid: string) => {
    setAssignedTo((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid],
    );
  };

  const handleReloadLatest = () => {
    const latest = conflictRemoteDeal ?? deal;
    hydrateFromDeal(latest);
    toast({
      title: 'Reloaded Latest Revision',
      description: 'Form fields have been updated with your teammate’s latest saved changes.',
    });
  };

  const performSave = async (forceOverwrite: boolean) => {
    if (isSubmitting) return;

    const validation = validateDealFormInput({
      projectName,
      parcelId,
      value,
      targetNetYield,
      floorFactor,
      maxHeightMeters,
      maxCoveragePercent,
    });

    if (!validation.valid) {
      setSubmitError(validation.error);
      return;
    }

    // If a live snapshot already detected a newer revision and user hasn't forced overwrite, surface conflict immediately
    const liveUpdatedAt = getIsoUpdatedAt(deal);
    if (!forceOverwrite && baseUpdatedAt && liveUpdatedAt && liveUpdatedAt !== baseUpdatedAt) {
      setConflictRemoteDeal(deal);
      setConflictMessage(
        'Cannot save over a newer revision without confirmation. Reload latest changes or click Overwrite with My Changes.',
      );
      return;
    }

    setSubmitError(null);
    setIsSubmitting(true);

    try {
      const referenceDeal = forceOverwrite && conflictRemoteDeal ? conflictRemoteDeal : deal;
      const numVal = parseFloat(value) || 0;
      const parsedYield = parseOptionalNumber(targetNetYield);

      const versioned = versionDealEvidenceDossier(
        referenceDeal,
        {
          parcelId: parcelId.trim(),
          address: address.trim(),
          valuationZar: numVal,
          targetNetYieldPercent: parsedYield,
          zoningCode: zoningCode.trim(),
          zoningCategory: zoningCategory.trim(),
          floorFactor: parseOptionalNumber(floorFactor),
          maxHeightMeters: parseOptionalNumber(maxHeightMeters),
          maxCoveragePercent: parseOptionalNumber(maxCoveragePercent),
          changeSummary: 'Updated deal underwriting and zoning assumptions',
        },
        currentUserUid,
      );

      const updates: Partial<DealRecord> = {
        projectName: projectName.trim(),
        parcelId: parcelId.trim(),
        address: address.trim(),
        stage,
        priority,
        value: numVal,
        capRate: parsedYield,
        monthlyRatesZar: versioned.monthlyRatesZar,
        notes: notes.trim(),
        expectedCloseDate: expectedCloseDate.trim() || null,
        assignedTo,
        evidenceDossier: versioned.evidenceDossier,
        dossierHistory: versioned.dossierHistory,
      };

      const rawResult = await onUpdateDeal(deal.id, updates, {
        expectedUpdatedAt: baseUpdatedAt,
        forceOverwrite,
      });

      const result: DealMutationResult =
        rawResult && typeof rawResult === 'object' && 'status' in rawResult
          ? rawResult
          : { status: 'persisted', dealId: deal.id };

      if (result.status === 'conflict') {
        setConflictRemoteDeal(result.remoteDeal ?? deal);
        setConflictMessage(
          result.error ||
            'This deal was updated by a teammate while you were editing. Reload the latest version or choose to overwrite.',
        );
        return;
      }

      if (result.status === 'persisted') {
        toast({
          title: versioned.versionIncremented
            ? `Deal Saved (Dossier v${versioned.evidenceDossier.snapshotVersion})`
            : 'Deal Updated',
          description: versioned.versionIncremented
            ? `"${projectName.trim()}" updated and prior underwriting snapshot preserved for IC review.`
            : `"${projectName.trim()}" changes saved to pipeline.`,
          variant: 'success',
        });
        onClose();
        return;
      }

      if (result.status === 'staged_locally') {
        toast({
          title: 'Edit Queued Locally',
          description: `"${projectName.trim()}" changes saved to your offline retry queue and will sync when connectivity returns.`,
          variant: 'warning',
        });
        onClose();
        return;
      }

      setSubmitError(result.error || 'Unable to save deal changes. Please check permissions and retry.');
    } catch (err: unknown) {
      setSubmitError(formatDealErrorMessage(err, 'Unable to save deal changes. Please try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    await performSave(false);
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !isSubmitting) onClose();
      }}
    >
      <DialogContent
        hideCloseButton={isSubmitting}
        onEscapeKeyDown={(e) => {
          if (isSubmitting) e.preventDefault();
        }}
        onPointerDownOutside={(e) => {
          if (isSubmitting) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (isSubmitting) e.preventDefault();
        }}
        className="bg-surface-900 border-surface-800 text-surface-100 sm:max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl"
      >
        <DialogHeader>
          <div className="flex items-center gap-2 mb-1">
            <span className="p-1.5 rounded-lg bg-primary-500/10 text-primary-400 border border-primary-500/20">
              <Building2 className="w-4 h-4" aria-hidden="true" />
            </span>
            <DialogTitle className="text-base font-bold font-display text-surface-100">
              Edit Deal & Underwriting Snapshot
            </DialogTitle>
            {currentVersion && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-primary-500/10 text-primary-400 border border-primary-500/20">
                v{currentVersion}
                {willVersionDossier ? ` → v${nextVersionPreview}` : ''}
              </span>
            )}
          </div>
          <p className="text-xs text-surface-400">
            Update commercial terms, teammate assignments, and underwriting assumptions. Underwriting or zoning edits automatically archive the prior dossier snapshot.
          </p>
        </DialogHeader>

        {/* Concurrency Conflict Alert */}
        {conflictMessage && (
          <InlineAlert variant="warning" role="alert" title="Revision Conflict Detected">
            <p className="text-xs">{conflictMessage}</p>
            <div className="flex flex-wrap items-center gap-2 mt-2.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isSubmitting}
                onClick={handleReloadLatest}
                className="bg-surface-900 hover:bg-surface-800 border-surface-700 text-surface-100 text-xs gap-1.5 min-h-[36px]"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Reload Latest
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={isSubmitting}
                onClick={() => performSave(true)}
                className="bg-state-warning-bg hover:bg-state-warning/20 text-state-warning border border-state-warning-border text-xs font-semibold min-h-[36px]"
              >
                Overwrite with My Changes
              </Button>
            </div>
          </InlineAlert>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 mt-2">
          {/* Project Name */}
          <div>
            <label htmlFor="edit-deal-projectName" className="text-[11px] font-semibold text-surface-300 block mb-1">
              Acquisition / Project Name *
            </label>
            <Input
              id="edit-deal-projectName"
              required
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9"
            />
          </div>

          {/* Parcel ID & Address */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="edit-deal-parcelId" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Parcel ID / Erf Number *
              </label>
              <div className="relative">
                <MapPin className="w-3.5 h-3.5 text-surface-500 absolute left-2.5 top-2.5" aria-hidden="true" />
                <Input
                  id="edit-deal-parcelId"
                  required
                  value={parcelId}
                  onChange={(e) => setParcelId(e.target.value)}
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs pl-8 h-9 font-mono"
                />
              </div>
            </div>
            <div>
              <label htmlFor="edit-deal-address" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Street Address / Suburb
              </label>
              <Input
                id="edit-deal-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9"
              />
            </div>
          </div>

          {/* Stage, Priority, Target Date */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="edit-deal-stage" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Pipeline Stage
              </label>
              <div className="relative">
                <Layers className="w-3.5 h-3.5 text-surface-500 absolute left-2.5 top-2.5" aria-hidden="true" />
                <select
                  id="edit-deal-stage"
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
              <label htmlFor="edit-deal-priority" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Priority
              </label>
              <select
                id="edit-deal-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as DealPriority)}
                className="w-full bg-surface-900 border border-surface-700 rounded-md text-surface-100 text-xs px-3 h-9 focus:outline-none focus:ring-1 focus:ring-primary-500"
              >
                <option value="High">High Priority</option>
                <option value="Medium">Medium Priority</option>
                <option value="Low">Low Priority</option>
              </select>
            </div>

            <div>
              <label htmlFor="edit-deal-expectedCloseDate" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Expected Close Date
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-surface-500 absolute left-2.5 top-2.5" aria-hidden="true" />
                <Input
                  id="edit-deal-expectedCloseDate"
                  type="date"
                  value={expectedCloseDate}
                  onChange={(e) => setExpectedCloseDate(e.target.value)}
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs pl-8 h-9 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Teammate Assignee Picker */}
          <div className="p-3 rounded-xl bg-surface-900/70 border border-surface-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-surface-300 inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                Assigned Teammates ({assignedTo.length})
              </span>
              {assignedTo.length > 0 && (
                <button
                  type="button"
                  onClick={() => setAssignedTo([])}
                  className="inline-flex items-center min-h-6 text-[10px] font-mono text-surface-400 hover:text-surface-200 cursor-pointer"
                >
                  Clear all
                </button>
              )}
            </div>
            {tenantMembers.length === 0 ? (
              <p className="text-[11px] text-surface-400 font-mono">
                No additional tenant members found in directory.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {tenantMembers.map((member) => {
                  const selected = assignedTo.includes(member.uid);
                  const label = resolveMemberLabel(member);
                  return (
                    <button
                      key={member.uid}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleAssignee(member.uid)}
                      className={cn(
                        'min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                        selected
                          ? 'bg-primary-600/20 border-primary-500 text-primary-300 font-semibold'
                          : 'bg-surface-800/80 border-surface-700 text-surface-300 hover:border-surface-500',
                      )}
                    >
                      {label}
                      {member.email && member.displayName ? ` (${member.email})` : ''}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Underwriting & Zoning Snapshot Section */}
          <div className="p-3.5 rounded-xl bg-surface-900/70 border border-surface-800 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold font-display text-surface-100 inline-flex items-center gap-1.5">
                <FileCheck className="w-4 h-4 text-primary-400" aria-hidden="true" />
                Underwriting & Zoning Assumptions
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-primary-500/10 text-primary-400 border border-primary-500/20">
                {willVersionDossier
                  ? `Will create snapshot v${nextVersionPreview}`
                  : currentVersion
                    ? `Keeps snapshot v${currentVersion}`
                    : 'Will create snapshot v1.0'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-deal-value" className="text-[11px] font-semibold text-surface-300 block mb-1">
                  Valuation (ZAR)
                </label>
                <div className="relative">
                  <DollarSign className="w-3.5 h-3.5 text-state-success absolute left-2.5 top-2.5" aria-hidden="true" />
                  <Input
                    id="edit-deal-value"
                    type="number"
                    min="0"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    className="bg-surface-900 border-surface-700 text-state-success font-bold text-xs pl-8 h-9 font-mono"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="edit-deal-yield" className="text-[11px] font-semibold text-surface-300 block mb-1">
                  Target Net Yield (%)
                </label>
                <Input
                  id="edit-deal-yield"
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={targetNetYield}
                  onChange={(e) => setTargetNetYield(e.target.value)}
                  placeholder="e.g. 9.2"
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label htmlFor="edit-deal-zoningCode" className="text-[11px] font-semibold text-surface-300 block mb-1">
                  Zoning Code
                </label>
                <Input
                  id="edit-deal-zoningCode"
                  value={zoningCode}
                  onChange={(e) => setZoningCode(e.target.value)}
                  placeholder="e.g. MU2, SR1"
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9 font-mono"
                />
              </div>

              <div>
                <label htmlFor="edit-deal-far" className="text-[11px] font-semibold text-surface-300 block mb-1">
                  Floor Factor (FAR)
                </label>
                <Input
                  id="edit-deal-far"
                  type="number"
                  step="0.1"
                  min="0"
                  value={floorFactor}
                  onChange={(e) => setFloorFactor(e.target.value)}
                  placeholder="e.g. 2.5"
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9 font-mono"
                />
              </div>

              <div>
                <label htmlFor="edit-deal-height" className="text-[11px] font-semibold text-surface-300 block mb-1">
                  Max Height (m)
                </label>
                <Input
                  id="edit-deal-height"
                  type="number"
                  step="0.5"
                  min="0"
                  value={maxHeightMeters}
                  onChange={(e) => setMaxHeightMeters(e.target.value)}
                  placeholder="e.g. 25"
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9 font-mono"
                />
              </div>

              <div>
                <label htmlFor="edit-deal-coverage" className="text-[11px] font-semibold text-surface-300 block mb-1">
                  Max Coverage (%)
                </label>
                <Input
                  id="edit-deal-coverage"
                  type="number"
                  step="1"
                  min="1"
                  max="100"
                  value={maxCoveragePercent}
                  onChange={(e) => setMaxCoveragePercent(e.target.value)}
                  placeholder="e.g. 75"
                  className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9 font-mono"
                />
              </div>
            </div>

            <div>
              <label htmlFor="edit-deal-zoningCategory" className="text-[11px] font-semibold text-surface-300 block mb-1">
                Zoning Scheme Category
              </label>
              <Input
                id="edit-deal-zoningCategory"
                value={zoningCategory}
                onChange={(e) => setZoningCategory(e.target.value)}
                placeholder="e.g. Mixed Use 2 (DMS 2015)"
                className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-9"
              />
            </div>

            {parseFloat(value) > 0 && (
              <div className="p-2.5 rounded-lg bg-surface-800/70 border border-surface-700/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-surface-300 inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                  CoCT FY2025 Overhead ({liveUnderwriting.isCommercial ? 'Commercial' : 'Residential'}):
                </span>
                <span className="font-bold text-state-success">
                  R {liveUnderwriting.totalMonthlyUtilityEstimateZar.toLocaleString()} / mo
                </span>
              </div>
            )}
          </div>

          {/* Notes */}
          <div>
            <label htmlFor="edit-deal-notes" className="text-[11px] font-semibold text-surface-300 block mb-1">
              Due Diligence & Investment Notes
            </label>
            <Textarea
              id="edit-deal-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="bg-surface-900 border-surface-700 text-surface-100 text-xs h-20 resize-none"
            />
          </div>

          {submitError && (
            <InlineAlert variant="error" role="alert" title="Could not save changes">
              <p>{submitError}</p>
            </InlineAlert>
          )}

          {/* Actions */}
          <div className="flex items-center justify-between pt-3 border-t border-surface-800">
            <Button
              type="button"
              variant="ghost"
              disabled={isSubmitting}
              onClick={() => {
                if (!isSubmitting) onClose();
              }}
              className="text-xs text-surface-400 hover:text-surface-100 min-h-[40px]"
            >
              Cancel
            </Button>

            <Button
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              className="bg-primary-600 hover:bg-primary-500 text-surface-50 font-bold text-xs min-h-[40px] px-4 cursor-pointer"
            >
              {isSubmitting ? 'Saving…' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
