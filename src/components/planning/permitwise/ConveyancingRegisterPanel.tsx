/**
 * ============================================================
 * FILE: src/components/planning/permitwise/ConveyancingRegisterPanel.tsx
 * PURPOSE:
 *   Structured Title-Deed & Servitude Register, MPBL s42(g) Restrictive
 *   Title-Deed Clauses register, MPBL s137 Subdivision Clearance Milestone
 *   tracker, and POPIA-safe Conveyancer's Certificate Pack exporter.
 *
 * RESPONSIBILITIES:
 *   - Capture Deed of Transfer T-numbers, SG26 diagram references, and
 *     verification status
 *   - Record registered servitudes and MPBL s42(g) restrictive clauses with
 *     clearance status and s42(g) submission checklist
 *   - Track the four statutory MPBL s137 clearance milestones from Surveyor-General
 *     diagram approval through Deeds Office transfer readiness
 *   - Surface manual register clearance status alongside automated statutory
 *     blocker advisories so conveyancers distinguish unscreened GIS layers from
 *     verified title-deed searches
 *   - Export POPIA-safe Conveyancer's Certificate Packs (JSON and Markdown)
 *
 * ARCHITECTURE ROLE:
 *   Shared conveyancing workspace component mounted in ParcelDetailPage and
 *   ProjectDetailPage (persisted to SavedProject when linked to a project).
 *
 * KEY ELEMENTS:
 *   - ConveyancingRegisterPanel (named React.FC export)
 *   - ConveyancingRegisterPanelProps
 *
 * DEPENDENCIES:
 *   - @/types/conveyancing
 *   - @/types/subdivisionYield
 *   - @/services/permitwise/ConveyancerPackService
 *   - @/services/permitwise/consentPrerequisiteChecklist
 *   - @/utils/blobDownload
 *   - @/components/ui (Card, Button, Badge)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: initialRegister, parcel identity, optional subdivisionResult & blocker summary
 *   Output: Persisted ConveyancingRegister updates via onSave + downloadable packs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for subdivision yield and conveyancing workspace.
 * ============================================================
 */

import React, { useMemo, useState, useEffect } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  Landmark,
  Loader2,
  Plus,
  Scale,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Card, Button, Badge } from '@/components/ui';
import { Checkbox } from '@/components/ui/Checkbox';
import { downloadBlob } from '@/utils/blobDownload';
import {
  createEmptyConveyancingRegister,
  createDefaultS137Milestones,
  summarizeConveyancingClearance,
  type ClearanceStatus,
  type ConveyancingRegister,
  type MpblS137MilestoneStatus,
  type ServitudeType,
} from '@/types/conveyancing';
import type { SubdivisionYieldResult } from '@/types/subdivisionYield';
import {
  buildConveyancerPackExport,
  type AutomatedBlockerSummaryInput,
  type ConveyancerPackParcelInput,
} from '@/services/permitwise/ConveyancerPackService';
import { getChecklistForVerdict } from '@/services/permitwise/consentPrerequisiteChecklist';

export interface ConveyancingRegisterPanelProps {
  parcel: ConveyancerPackParcelInput;
  projectTitle?: string;
  initialRegister?: ConveyancingRegister | null;
  subdivisionResult?: SubdivisionYieldResult | null;
  automatedBlocker?: AutomatedBlockerSummaryInput | null;
  /** Optional persistence callback (provided on ProjectDetailPage). */
  onSaveRegister?: (register: ConveyancingRegister) => Promise<void> | void;
  /** Optional callback when register changes (e.g. to inform SubdivisionYieldPanel of restrictive clauses). */
  onRegisterChange?: (register: ConveyancingRegister) => void;
}

const CLEARANCE_STATUS_OPTIONS: Array<{ value: ClearanceStatus; label: string }> = [
  { value: 'UNVERIFIED', label: 'Unverified' },
  { value: 'IN_REVIEW', label: 'In Review' },
  { value: 'CLEARED', label: 'Cleared' },
  { value: 'BLOCKED', label: 'Blocked' },
];

const MILESTONE_STATUS_OPTIONS: Array<{ value: MpblS137MilestoneStatus; label: string }> = [
  { value: 'NOT_STARTED', label: 'Not Started' },
  { value: 'IN_PROGRESS', label: 'In Progress' },
  { value: 'SUBMITTED', label: 'Submitted' },
  { value: 'CLEARED', label: 'Cleared' },
  { value: 'BLOCKED', label: 'Blocked' },
];

const SERVITUDE_TYPE_OPTIONS: Array<{ value: ServitudeType; label: string }> = [
  { value: 'RIGHT_OF_WAY', label: 'Right of Way / Panhandle' },
  { value: 'MUNICIPAL_SERVICES', label: 'Municipal Services' },
  { value: 'STORMWATER', label: 'Stormwater' },
  { value: 'SEWER_WATER', label: 'Sewer & Water' },
  { value: 'ELECTRICAL', label: 'Electrical Substation / Cable' },
  { value: 'BUILDING_RESTRICTION', label: 'Building Restriction' },
  { value: 'OTHER', label: 'Other Servitude' },
];

function statusBadgeClass(status: ClearanceStatus | MpblS137MilestoneStatus): string {
  switch (status) {
    case 'CLEARED':
      return 'bg-state-success-bg text-state-success border border-state-success-border';
    case 'BLOCKED':
      return 'bg-state-error-bg text-state-error border border-state-error-border';
    case 'IN_REVIEW':
    case 'IN_PROGRESS':
    case 'SUBMITTED':
      return 'bg-state-warning-bg text-state-warning border border-state-warning-border';
    default:
      return 'bg-muted text-fg-secondary border border-border-default';
  }
}

export const ConveyancingRegisterPanel: React.FC<ConveyancingRegisterPanelProps> = ({
  parcel,
  projectTitle,
  initialRegister,
  subdivisionResult,
  automatedBlocker,
  onSaveRegister,
  onRegisterChange,
}) => {
  const [register, setRegister] = useState<ConveyancingRegister>(() => {
    if (initialRegister) {
      return {
        ...initialRegister,
        s137Milestones:
          initialRegister.s137Milestones && initialRegister.s137Milestones.length > 0
            ? initialRegister.s137Milestones
            : createDefaultS137Milestones(),
      };
    }
    return createEmptyConveyancingRegister({
      parcelId: parcel.parcelId,
      erfNumber: parcel.erfNumber,
      sg26Code: parcel.sg26Code,
    });
  });

  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Add Title Deed form state
  const [deedNumber, setDeedNumber] = useState('');
  const [deedSg26, setDeedSg26] = useState(parcel.sg26Code ?? '');
  const [sgDiagramRef, setSgDiagramRef] = useState('');
  const [conveyancerFirm, setConveyancerFirm] = useState('');

  // Add Servitude form state
  const [servitudeType, setServitudeType] = useState<ServitudeType>('RIGHT_OF_WAY');
  const [servitudeRef, setServitudeRef] = useState('');
  const [servitudeBeneficiary, setServitudeBeneficiary] = useState('');
  const [servitudeDesc, setServitudeDesc] = useState('');

  // Add Restrictive Clause form state
  const [clauseRef, setClauseRef] = useState('');
  const [clauseSummary, setClauseSummary] = useState('');
  const [clauseBansSubdivision, setClauseBansSubdivision] = useState(false);
  const [clauseRequiresS42g, setClauseRequiresS42g] = useState(true);

  useEffect(() => {
    if (initialRegister) {
      setRegister({
        ...initialRegister,
        s137Milestones:
          initialRegister.s137Milestones && initialRegister.s137Milestones.length > 0
            ? initialRegister.s137Milestones
            : createDefaultS137Milestones(),
      });
    }
  }, [initialRegister]);

  useEffect(() => {
    onRegisterChange?.(register);
  }, [register, onRegisterChange]);

  const clearanceSummary = useMemo(() => summarizeConveyancingClearance(register), [register]);
  const s42gChecklist = useMemo(
    () => getChecklistForVerdict('RESTRICTIVE_CONDITION_REMOVAL_REQUIRED') ?? [],
    []
  );

  const commitRegister = async (next: ConveyancingRegister) => {
    const stamped: ConveyancingRegister = {
      ...next,
      parcelId: parcel.parcelId ?? next.parcelId,
      erfNumber: parcel.erfNumber || next.erfNumber,
      sg26Code: parcel.sg26Code || next.sg26Code,
      updatedAt: new Date().toISOString(),
    };
    setRegister(stamped);
    setSaveMessage(null);
    if (onSaveRegister) {
      setIsSaving(true);
      try {
        await onSaveRegister(stamped);
        setSaveMessage('Saved to project workspace.');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to save register changes.';
        setSaveMessage(`Save error: ${msg}`);
      } finally {
        setIsSaving(false);
      }
    }
  };

  const handleAddDeed = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!deedNumber.trim()) return;
    const next: ConveyancingRegister = {
      ...register,
      titleDeeds: [
        ...register.titleDeeds,
        {
          id: `deed-${Date.now()}`,
          deedNumber: deedNumber.trim().toUpperCase(),
          sg26Code: deedSg26.trim() || parcel.sg26Code || '',
          sgDiagramRef: sgDiagramRef.trim() || undefined,
          conveyancerFirm: conveyancerFirm.trim() || undefined,
          deedsOffice: 'Cape Town Deeds Registry',
          verificationStatus: 'UNVERIFIED',
        },
      ],
    };
    setDeedNumber('');
    setSgDiagramRef('');
    setConveyancerFirm('');
    void commitRegister(next);
  };

  const handleAddServitude = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!servitudeRef.trim() || !servitudeDesc.trim()) return;
    const next: ConveyancingRegister = {
      ...register,
      servitudes: [
        ...register.servitudes,
        {
          id: `srv-${Date.now()}`,
          servitudeType,
          deedReference: servitudeRef.trim(),
          beneficiary: servitudeBeneficiary.trim() || 'City of Cape Town / Dominant Tenement',
          description: servitudeDesc.trim(),
          clearanceStatus: 'UNVERIFIED',
        },
      ],
    };
    setServitudeRef('');
    setServitudeBeneficiary('');
    setServitudeDesc('');
    void commitRegister(next);
  };

  const handleAddClause = (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!clauseRef.trim() || !clauseSummary.trim()) return;
    const next: ConveyancingRegister = {
      ...register,
      restrictiveClauses: [
        ...register.restrictiveClauses,
        {
          id: `clause-${Date.now()}`,
          clauseReference: clauseRef.trim(),
          summary: clauseSummary.trim(),
          imposesSubdivisionBan: clauseBansSubdivision,
          imposesBuildingLineOrUseLimit: true,
          requiresMpblS42gRemoval: clauseRequiresS42g,
          clearanceStatus: 'UNVERIFIED',
        },
      ],
    };
    setClauseRef('');
    setClauseSummary('');
    setClauseBansSubdivision(false);
    void commitRegister(next);
  };

  const handleExportPack = (format: 'json' | 'markdown') => {
    const { filename, content, mimeType } = buildConveyancerPackExport(
      {
        parcel,
        register,
        subdivisionResult,
        automatedBlocker,
        projectTitle,
      },
      format
    );
    const blob = new Blob([content], { type: mimeType });
    downloadBlob(blob, filename);
  };

  const automatedVerdict = automatedBlocker?.verdict ?? 'INSUFFICIENT_EVIDENCE';
  const automatedUnverified =
    automatedBlocker?.hasUnverifiedCoreLayers ?? automatedVerdict === 'INSUFFICIENT_EVIDENCE';

  return (
    <Card className="p-5 space-y-6 border-border-default bg-elevated" data-testid="conveyancing-register-panel">
      {/* Header & Export Actions */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-fg-primary flex items-center gap-2">
            <Landmark className="w-4 h-4 text-primary-600" aria-hidden="true" />
            Title-Deed, Servitude & MPBL s137 Conveyancing Register
          </h2>
          <p className="text-xs text-fg-secondary">
            Record Deed of Transfer T-numbers, SG26 diagrams, servitudes, MPBL s42(g) restrictive clauses, and MPBL s137 clearance milestones.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[44px] text-xs"
            onClick={() => handleExportPack('markdown')}
          >
            <Download className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            Export Pack (Markdown)
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[44px] text-xs"
            onClick={() => handleExportPack('json')}
          >
            <FileText className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            Export Pack (JSON)
          </Button>
        </div>
      </div>

      {/* Persistence status */}
      {(isSaving || saveMessage) && (
        <div className="flex items-center gap-2 text-xs text-fg-secondary">
          {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin text-primary-600" aria-hidden="true" />}
          <span>{isSaving ? 'Saving register to project workspace...' : saveMessage}</span>
        </div>
      )}

      {/* Requirement 7: Reconciliation with Automated Statutory Hard Blocker Advisories */}
      <div className="rounded-lg border border-border-default bg-surface-50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
            Statutory Screening vs Manual Title-Deed Reconciliation
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="secondary"
              className={`text-[11px] font-semibold ${
                automatedUnverified
                  ? 'bg-state-warning-bg text-state-warning border border-state-warning-border'
                  : 'bg-state-info-bg text-state-info border border-state-info-border'
              }`}
            >
              Automated GIS: {automatedUnverified ? 'Core Layers Unverified' : automatedVerdict}
            </Badge>
            <Badge
              variant="secondary"
              className={`text-[11px] font-semibold ${
                clearanceSummary.overallStatus === 'MANUALLY_VERIFIED'
                  ? 'bg-state-success-bg text-state-success border border-state-success-border'
                  : clearanceSummary.overallStatus === 'BLOCKED'
                    ? 'bg-state-error-bg text-state-error border border-state-error-border'
                    : 'bg-state-warning-bg text-state-warning border border-state-warning-border'
              }`}
            >
              Title-Deed Register: {clearanceSummary.overallStatus.replace(/_/g, ' ')}
            </Badge>
          </div>
        </div>

        <p className="text-xs text-fg-secondary">{clearanceSummary.reconciliationNote}</p>

        <label className="flex items-center gap-2.5 min-h-[44px] text-xs font-medium text-fg-primary cursor-pointer select-none">
          <Checkbox
            checked={register.deedSearchCompleted}
            onCheckedChange={(val) => {
              const checked = val === true;
              void commitRegister({
                ...register,
                deedSearchCompleted: checked,
                deedSearchDate: checked ? new Date().toISOString().slice(0, 10) : undefined,
              });
            }}
          />
          <span>
            Manual Deeds Office title-deed search completed
            {register.deedSearchDate ? ` (${register.deedSearchDate})` : ''}
          </span>
        </label>
      </div>

      {/* Section 1: Title Deeds (T-numbers & SG26 refs) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-fg-primary">
            1. Deeds of Transfer & SG26 Diagrams ({register.titleDeeds.length})
          </h3>
        </div>

        <form onSubmit={handleAddDeed} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <div>
            <label htmlFor="deed-t-number" className="block text-[11px] font-medium text-fg-secondary mb-1">
              Deed T-Number
            </label>
            <input
              id="deed-t-number"
              type="text"
              placeholder="e.g. T12345/2018"
              value={deedNumber}
              onChange={(e) => setDeedNumber(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label htmlFor="deed-sg26" className="block text-[11px] font-medium text-fg-secondary mb-1">
              SG26 Code
            </label>
            <input
              id="deed-sg26"
              type="text"
              placeholder="C01600070000102900000"
              value={deedSg26}
              onChange={(e) => setDeedSg26(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label htmlFor="deed-sg-diagram" className="block text-[11px] font-medium text-fg-secondary mb-1">
              SG Diagram Ref
            </label>
            <input
              id="deed-sg-diagram"
              type="text"
              placeholder="e.g. SG 4812/1984"
              value={sgDiagramRef}
              onChange={(e) => setSgDiagramRef(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label htmlFor="deed-firm" className="block text-[11px] font-medium text-fg-secondary mb-1">
              Conveyancer Practice
            </label>
            <input
              id="deed-firm"
              type="text"
              placeholder="Firm name (no PII)"
              value={conveyancerFirm}
              onChange={(e) => setConveyancerFirm(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" size="sm" variant="outline" className="w-full min-h-[44px] text-xs">
              <Plus className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
              Add Deed
            </Button>
          </div>
        </form>

        {register.titleDeeds.length > 0 && (
          <ul className="space-y-2">
            {register.titleDeeds.map((deed) => (
              <li
                key={deed.id}
                className="rounded-lg border border-border-default bg-surface-50 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="min-w-0 text-xs">
                  <div className="font-mono font-semibold text-fg-primary">
                    {deed.deedNumber}
                    {deed.sgDiagramRef ? ` · ${deed.sgDiagramRef}` : ''}
                  </div>
                  <div className="text-fg-secondary font-mono text-[11px]">
                    SG26: {deed.sg26Code || 'Unspecified'}
                    {deed.conveyancerFirm ? ` · ${deed.conveyancerFirm}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    aria-label={`Verification status for deed ${deed.deedNumber}`}
                    value={deed.verificationStatus}
                    onChange={(e) => {
                      const status = e.target.value as ClearanceStatus;
                      void commitRegister({
                        ...register,
                        titleDeeds: register.titleDeeds.map((d) =>
                          d.id === deed.id
                            ? {
                                ...d,
                                verificationStatus: status,
                                verifiedAt: status === 'CLEARED' ? new Date().toISOString() : d.verifiedAt,
                              }
                            : d
                        ),
                      });
                    }}
                    className={`min-h-[36px] rounded px-2 py-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${statusBadgeClass(deed.verificationStatus)}`}
                  >
                    {CLEARANCE_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove deed ${deed.deedNumber}`}
                    className="min-h-[36px] text-state-error hover:bg-state-error/15"
                    onClick={() => {
                      void commitRegister({
                        ...register,
                        titleDeeds: register.titleDeeds.filter((d) => d.id !== deed.id),
                      });
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Section 2: Registered Servitudes */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-fg-primary">
          2. Registered Servitudes ({register.servitudes.length})
        </h3>

        <form onSubmit={handleAddServitude} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <div>
            <label htmlFor="srv-type" className="block text-[11px] font-medium text-fg-secondary mb-1">
              Servitude Type
            </label>
            <select
              id="srv-type"
              value={servitudeType}
              onChange={(e) => setServitudeType(e.target.value as ServitudeType)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {SERVITUDE_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="srv-ref" className="block text-[11px] font-medium text-fg-secondary mb-1">
              Deed / Diagram Ref
            </label>
            <input
              id="srv-ref"
              type="text"
              placeholder="e.g. K102/1995S"
              value={servitudeRef}
              onChange={(e) => setServitudeRef(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label htmlFor="srv-beneficiary" className="block text-[11px] font-medium text-fg-secondary mb-1">
              Beneficiary
            </label>
            <input
              id="srv-beneficiary"
              type="text"
              placeholder="e.g. City of Cape Town"
              value={servitudeBeneficiary}
              onChange={(e) => setServitudeBeneficiary(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div>
            <label htmlFor="srv-desc" className="block text-[11px] font-medium text-fg-secondary mb-1">
              Summary
            </label>
            <input
              id="srv-desc"
              type="text"
              placeholder="e.g. 3m sewer line along south boundary"
              value={servitudeDesc}
              onChange={(e) => setServitudeDesc(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" size="sm" variant="outline" className="w-full min-h-[44px] text-xs">
              <Plus className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
              Add Servitude
            </Button>
          </div>
        </form>

        {register.servitudes.length > 0 && (
          <ul className="space-y-2">
            {register.servitudes.map((srv) => (
              <li
                key={srv.id}
                className="rounded-lg border border-border-default bg-surface-50 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="min-w-0 text-xs">
                  <div className="font-semibold text-fg-primary">
                    <span className="font-mono">{srv.deedReference}</span> · {srv.servitudeType.replace(/_/g, ' ')}
                  </div>
                  <div className="text-fg-secondary">
                    {srv.description} ({srv.beneficiary})
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    aria-label={`Clearance status for servitude ${srv.deedReference}`}
                    value={srv.clearanceStatus}
                    onChange={(e) => {
                      const status = e.target.value as ClearanceStatus;
                      void commitRegister({
                        ...register,
                        servitudes: register.servitudes.map((s) =>
                          s.id === srv.id ? { ...s, clearanceStatus: status } : s
                        ),
                      });
                    }}
                    className={`min-h-[36px] rounded px-2 py-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${statusBadgeClass(srv.clearanceStatus)}`}
                  >
                    {CLEARANCE_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove servitude ${srv.deedReference}`}
                    className="min-h-[36px] text-state-error hover:bg-state-error/15"
                    onClick={() => {
                      void commitRegister({
                        ...register,
                        servitudes: register.servitudes.filter((s) => s.id !== srv.id),
                      });
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Section 3: MPBL s42(g) Restrictive Title-Deed Clauses */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-fg-primary">
          3. MPBL s42(g) Restrictive Title-Deed Clauses ({register.restrictiveClauses.length})
        </h3>

        <form onSubmit={handleAddClause} className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <div>
              <label htmlFor="clause-ref" className="block text-[11px] font-medium text-fg-secondary mb-1">
                Clause Reference
              </label>
              <input
                id="clause-ref"
                type="text"
                placeholder="e.g. Condition C.3(b)"
                value={clauseRef}
                onChange={(e) => setClauseRef(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="clause-summary" className="block text-[11px] font-medium text-fg-secondary mb-1">
                Restriction Summary
              </label>
              <input
                id="clause-summary"
                type="text"
                placeholder="e.g. Erf shall not be subdivided without Administrator consent"
                value={clauseSummary}
                onChange={(e) => setClauseSummary(e.target.value)}
                className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-50 px-3 py-2 text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>
            <div className="flex items-end">
              <Button type="submit" size="sm" variant="outline" className="w-full min-h-[44px] text-xs">
                <Plus className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                Add Clause
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-fg-secondary">
            <div className="flex items-center gap-2 min-h-[44px]">
              <Checkbox
                id="clause-bans-subdivision"
                checked={clauseBansSubdivision}
                onCheckedChange={(val) => setClauseBansSubdivision(val === true)}
              />
              <label
                htmlFor="clause-bans-subdivision"
                className="min-h-[44px] flex items-center cursor-pointer select-none"
              >
                Prohibits subdivision
              </label>
            </div>
            <div className="flex items-center gap-2 min-h-[44px]">
              <Checkbox
                id="clause-requires-s42g"
                checked={clauseRequiresS42g}
                onCheckedChange={(val) => setClauseRequiresS42g(val === true)}
              />
              <label
                htmlFor="clause-requires-s42g"
                className="min-h-[44px] flex items-center cursor-pointer select-none"
              >
                Requires MPBL s42(g) removal
              </label>
            </div>
          </div>
        </form>

        {register.restrictiveClauses.length > 0 && (
          <ul className="space-y-2">
            {register.restrictiveClauses.map((clause) => (
              <li
                key={clause.id}
                className="rounded-lg border border-border-default bg-surface-50 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
              >
                <div className="min-w-0 text-xs">
                  <div className="font-semibold text-fg-primary flex flex-wrap items-center gap-2">
                    <span className="font-mono">{clause.clauseReference}</span>
                    {clause.imposesSubdivisionBan && (
                      <span className="px-1.5 py-0.5 rounded text-[11px] bg-state-error-bg text-state-error">
                        Subdivision Ban
                      </span>
                    )}
                    {clause.requiresMpblS42gRemoval && (
                      <span className="px-1.5 py-0.5 rounded text-[11px] bg-state-warning-bg text-state-warning">
                        MPBL s42(g)
                      </span>
                    )}
                  </div>
                  <div className="text-fg-secondary mt-0.5">{clause.summary}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    aria-label={`Clearance status for clause ${clause.clauseReference}`}
                    value={clause.clearanceStatus}
                    onChange={(e) => {
                      const status = e.target.value as ClearanceStatus;
                      void commitRegister({
                        ...register,
                        restrictiveClauses: register.restrictiveClauses.map((c) =>
                          c.id === clause.id ? { ...c, clearanceStatus: status } : c
                        ),
                      });
                    }}
                    className={`min-h-[36px] rounded px-2 py-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${statusBadgeClass(clause.clearanceStatus)}`}
                  >
                    {CLEARANCE_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove clause ${clause.clauseReference}`}
                    className="min-h-[36px] text-state-error hover:bg-state-error/15"
                    onClick={() => {
                      void commitRegister({
                        ...register,
                        restrictiveClauses: register.restrictiveClauses.filter((c) => c.id !== clause.id),
                      });
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {s42gChecklist.length > 0 && (
          <details className="rounded-lg border border-border-default bg-surface-50 p-3">
            <summary className="cursor-pointer text-xs font-semibold text-fg-primary flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded">
              <ClipboardCheck className="w-4 h-4 text-primary-600" aria-hidden="true" />
              MPBL s42(g) Restrictive Condition Removal Checklist ({s42gChecklist.length} required items)
            </summary>
            <ul className="mt-3 space-y-2 border-t border-border-default pt-3">
              {s42gChecklist.map((item) => (
                <li key={item.id} className="text-xs">
                  <div className="font-semibold text-fg-primary">
                    {item.label}{' '}
                    {item.citation && (
                      <span className="font-mono text-[11px] font-normal text-fg-secondary">
                        ({item.citation.sourceRef})
                      </span>
                    )}
                  </div>
                  <p className="text-fg-secondary mt-0.5">{item.description}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      {/* Section 4: MPBL s137 Subdivision Clearance Milestones */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-fg-primary">
            4. MPBL s137 Subdivision Clearance Milestones ({clearanceSummary.s137ClearedCount}/{clearanceSummary.s137TotalCount} Cleared)
          </h3>
          <Badge
            variant="secondary"
            className={`text-[11px] font-semibold ${
              clearanceSummary.s137TransferReady
                ? 'bg-state-success-bg text-state-success border border-state-success-border'
                : 'bg-muted text-fg-secondary border border-border-default'
            }`}
          >
            {clearanceSummary.s137TransferReady ? 'Transfer Ready (s137)' : 'Pending s137 Clearance'}
          </Badge>
        </div>

        <ul className="space-y-2">
          {register.s137Milestones.map((m) => (
            <li
              key={m.key}
              className="rounded-lg border border-border-default bg-surface-50 p-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-semibold text-fg-primary flex items-center gap-1.5">
                  {m.status === 'CLEARED' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-state-success shrink-0" aria-hidden="true" />
                  ) : m.status === 'BLOCKED' ? (
                    <AlertTriangle className="w-3.5 h-3.5 text-state-error shrink-0" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-fg-secondary shrink-0" aria-hidden="true" />
                  )}
                  <span>{m.label}</span>
                </div>
                <div className="text-[11px] text-fg-secondary">
                  {m.authority} · <span className="font-mono">{m.statutoryRef}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <input
                  type="text"
                  aria-label={`Reference number for ${m.label}`}
                  placeholder="Certificate / Ref #"
                  value={m.referenceNumber ?? ''}
                  onChange={(e) => {
                    const refVal = e.target.value;
                    setRegister((prev) => ({
                      ...prev,
                      s137Milestones: prev.s137Milestones.map((item) =>
                        item.key === m.key ? { ...item, referenceNumber: refVal } : item
                      ),
                    }));
                  }}
                  onBlur={() => {
                    void commitRegister(register);
                  }}
                  className="w-40 min-h-[36px] rounded border border-border-control bg-elevated px-2.5 py-1 text-xs font-mono text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                />
                <select
                  aria-label={`Status for ${m.label}`}
                  value={m.status}
                  onChange={(e) => {
                    const nextStatus = e.target.value as MpblS137MilestoneStatus;
                    void commitRegister({
                      ...register,
                      s137Milestones: register.s137Milestones.map((item) =>
                        item.key === m.key
                          ? { ...item, status: nextStatus, updatedAt: new Date().toISOString() }
                          : item
                      ),
                    });
                  }}
                  className={`min-h-[36px] rounded px-2 py-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${statusBadgeClass(m.status)}`}
                >
                  {MILESTONE_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* POPIA & Safe Harbor Footer */}
      <div className="rounded-lg border border-border-default bg-muted/60 p-3 text-[11px] text-fg-secondary space-y-1">
        <p className="font-semibold text-fg-primary">POPIA Safe-Harbor Export Notice</p>
        <p>
          Exported Conveyancer&apos;s Certificate Packs exclude natural-person owner names and are indicative statutory intelligence only — not a formal municipal zoning certificate, Deeds Office printout, or SACPLAN sign-off.
        </p>
      </div>
    </Card>
  );
};
