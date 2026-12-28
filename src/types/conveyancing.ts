/**
 * ============================================================
 * FILE: src/types/conveyancing.ts
 * PURPOSE:
 *   Canonical domain types and pure helpers for the Title-Deed & Servitude
 *   Register, MPBL s42(g) Restrictive Title-Deed Clauses, and MPBL s137
 *   Subdivision Clearance Milestone Tracker.
 *
 * RESPONSIBILITIES:
 *   - Define structured Deed of Transfer (T-number), SG26 diagram, servitude,
 *     and restrictive title-deed clause models
 *   - Define the four statutory MPBL s137 subdivision transfer clearance milestones
 *   - Provide pure defaults and clearance summary helpers that reconcile manual
 *     conveyancing searches with automated statutory blocker advisories
 *   - Preserve POPIA separable identity (no natural-person owner names in canonical records)
 *
 * ARCHITECTURE ROLE:
 *   Shared domain model consumed by useProjects.ts, ConveyancerPackService.ts,
 *   ConveyancingRegisterPanel.tsx, ParcelDetailPage.tsx, and ProjectDetailPage.tsx.
 *
 * KEY ELEMENTS:
 *   - TitleDeedRecord, ServitudeEntry, RestrictiveClauseEntry
 *   - MpblS137Milestone, ConveyancingRegister, ConveyancingClearanceSummary
 *   - createDefaultS137Milestones(), createEmptyConveyancingRegister(), summarizeConveyancingClearance()
 *
 * DEPENDENCIES:
 *   - Pure TypeScript (zero runtime dependencies)
 *
 * DATA FLOW:
 *   Input: Conveyancing register entries stored on SavedProject (tenant-scoped)
 *   Output: Structured clearance summaries and MPBL s137 readiness metrics
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for subdivision yield and conveyancing workspace.
 * ============================================================
 */

export type ClearanceStatus = 'UNVERIFIED' | 'IN_REVIEW' | 'CLEARED' | 'BLOCKED';

export type ServitudeType =
  | 'RIGHT_OF_WAY'
  | 'MUNICIPAL_SERVICES'
  | 'STORMWATER'
  | 'SEWER_WATER'
  | 'ELECTRICAL'
  | 'BUILDING_RESTRICTION'
  | 'OTHER';

export interface TitleDeedRecord {
  id: string;
  /** Registered Deed of Transfer T-number (e.g. T12345/2018). */
  deedNumber: string;
  /** 21-digit or 26-char Surveyor-General parcel identifier. */
  sg26Code: string;
  /** Surveyor-General diagram reference (e.g. SG Diagram 4812/1984). */
  sgDiagramRef?: string;
  /** Registration date (ISO YYYY-MM-DD). */
  registrationDate?: string;
  /** Deeds Registry office (defaults to Cape Town Deeds Registry). */
  deedsOffice?: string;
  /** Attending conveyancing firm or practice name (non-natural-person reference). */
  conveyancerFirm?: string;
  verificationStatus: ClearanceStatus;
  verifiedAt?: string;
  notes?: string;
}

export interface ServitudeEntry {
  id: string;
  servitudeType: ServitudeType;
  /** Notarial deed or diagram reference (e.g. K102/1995S). */
  deedReference: string;
  widthMeters?: number;
  /** Beneficiary entity or dominant tenement (e.g. City of Cape Town, Adjacent Erf 14290). */
  beneficiary: string;
  description: string;
  clearanceStatus: ClearanceStatus;
  notes?: string;
}

export interface RestrictiveClauseEntry {
  id: string;
  /** Title deed clause reference (e.g. Condition C.3(b)). */
  clauseReference: string;
  /** Concise summary of the restrictive title-deed condition. */
  summary: string;
  /** True when the clause restricts or prohibits erf subdivision. */
  imposesSubdivisionBan: boolean;
  /** True when the clause imposes building-line, coverage, or single-dwelling limits. */
  imposesBuildingLineOrUseLimit: boolean;
  /** True when formal removal/amendment under MPBL s42(g) is required. */
  requiresMpblS42gRemoval: boolean;
  clearanceStatus: ClearanceStatus;
  notes?: string;
}

export type MpblS137MilestoneKey =
  | 'SG_DIAGRAM_APPROVAL'
  | 'MUNICIPAL_RATES_CLEARANCE'
  | 'ENGINEERING_SERVICES_CLEARANCE'
  | 'DEEDS_OFFICE_REGISTRATION';

export type MpblS137MilestoneStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'CLEARED'
  | 'BLOCKED';

export interface MpblS137Milestone {
  key: MpblS137MilestoneKey;
  label: string;
  statutoryRef: string;
  authority: string;
  status: MpblS137MilestoneStatus;
  referenceNumber?: string;
  updatedAt?: string;
  notes?: string;
}

export interface ConveyancingRegister {
  tenantId?: string;
  parcelId?: string;
  erfNumber?: string;
  sg26Code?: string;
  /** Manual attestation that a formal Deeds Office title-deed search was performed. */
  deedSearchCompleted: boolean;
  deedSearchDate?: string;
  titleDeeds: TitleDeedRecord[];
  servitudes: ServitudeEntry[];
  restrictiveClauses: RestrictiveClauseEntry[];
  s137Milestones: MpblS137Milestone[];
  updatedAt: string;
}

export interface ConveyancingClearanceSummary {
  deedSearchCompleted: boolean;
  totalDeeds: number;
  clearedDeeds: number;
  totalServitudes: number;
  unresolvedServitudes: number;
  blockedServitudes: number;
  totalRestrictiveClauses: number;
  unresolvedRestrictiveClauses: number;
  hasSubdivisionBanClause: boolean;
  requiresMpblS42g: boolean;
  s137ClearedCount: number;
  s137TotalCount: number;
  s137TransferReady: boolean;
  overallStatus: 'UNVERIFIED' | 'ACTION_REQUIRED' | 'BLOCKED' | 'MANUALLY_VERIFIED';
  reconciliationNote: string;
}

export function createDefaultS137Milestones(): MpblS137Milestone[] {
  return [
    {
      key: 'SG_DIAGRAM_APPROVAL',
      label: 'Surveyor-General Diagram Approval',
      statutoryRef: 'Land Survey Act 8 of 1997 / MPBL s137(2)',
      authority: 'Office of the Surveyor-General (Cape Town)',
      status: 'NOT_STARTED',
    },
    {
      key: 'MUNICIPAL_RATES_CLEARANCE',
      label: 'Municipal Rates Clearance Certificate',
      statutoryRef: 'MSA s118 / MPBL s137(2)',
      authority: 'City of Cape Town Revenue Department',
      status: 'NOT_STARTED',
    },
    {
      key: 'ENGINEERING_SERVICES_CLEARANCE',
      label: 'Engineering Services & Development Charges Clearance',
      statutoryRef: 'CoCT MPBL 2015 s65 & s137(2)',
      authority: 'City of Cape Town Water, Sanitation, Roads & Electricity',
      status: 'NOT_STARTED',
    },
    {
      key: 'DEEDS_OFFICE_REGISTRATION',
      label: 'Deeds Office Registration & Transfer Readiness',
      statutoryRef: 'Deeds Registries Act 47 of 1937 / MPBL s137(1)',
      authority: 'Cape Town Deeds Registry',
      status: 'NOT_STARTED',
    },
  ];
}

export function createEmptyConveyancingRegister(opts?: {
  tenantId?: string;
  parcelId?: string;
  erfNumber?: string;
  sg26Code?: string;
}): ConveyancingRegister {
  return {
    tenantId: opts?.tenantId,
    parcelId: opts?.parcelId,
    erfNumber: opts?.erfNumber,
    sg26Code: opts?.sg26Code,
    deedSearchCompleted: false,
    titleDeeds: [],
    servitudes: [],
    restrictiveClauses: [],
    s137Milestones: createDefaultS137Milestones(),
    updatedAt: new Date().toISOString(),
  };
}

export function summarizeConveyancingClearance(
  register: ConveyancingRegister | null | undefined
): ConveyancingClearanceSummary {
  const safeReg = register ?? createEmptyConveyancingRegister();
  const titleDeeds = safeReg.titleDeeds ?? [];
  const servitudes = safeReg.servitudes ?? [];
  const clauses = safeReg.restrictiveClauses ?? [];
  const milestones =
    safeReg.s137Milestones && safeReg.s137Milestones.length > 0
      ? safeReg.s137Milestones
      : createDefaultS137Milestones();

  const clearedDeeds = titleDeeds.filter((d) => d.verificationStatus === 'CLEARED').length;
  const unresolvedServitudes = servitudes.filter((s) => s.clearanceStatus !== 'CLEARED').length;
  const blockedServitudes = servitudes.filter((s) => s.clearanceStatus === 'BLOCKED').length;
  const unresolvedRestrictiveClauses = clauses.filter((c) => c.clearanceStatus !== 'CLEARED').length;
  const blockedClauses = clauses.filter((c) => c.clearanceStatus === 'BLOCKED').length;
  const hasSubdivisionBanClause = clauses.some(
    (c) => c.imposesSubdivisionBan && c.clearanceStatus !== 'CLEARED'
  );
  const requiresMpblS42g = clauses.some(
    (c) => c.requiresMpblS42gRemoval && c.clearanceStatus !== 'CLEARED'
  );

  const s137ClearedCount = milestones.filter((m) => m.status === 'CLEARED').length;
  const s137TotalCount = milestones.length;
  const s137TransferReady = s137TotalCount > 0 && s137ClearedCount === s137TotalCount;

  let overallStatus: ConveyancingClearanceSummary['overallStatus'] = 'UNVERIFIED';
  let reconciliationNote =
    'Automated spatial screening cannot detect unmapped servitudes or private title-deed covenants. Complete a manual Deeds Office title-deed search and log T-numbers below.';

  if (blockedServitudes > 0 || blockedClauses > 0) {
    overallStatus = 'BLOCKED';
    reconciliationNote =
      'One or more recorded servitudes or MPBL s42(g) restrictive title-deed clauses are currently marked Blocked. Resolve via conveyancer or formal removal application before transfer.';
  } else if (!safeReg.deedSearchCompleted && titleDeeds.length === 0) {
    overallStatus = 'UNVERIFIED';
  } else if (
    unresolvedServitudes > 0 ||
    unresolvedRestrictiveClauses > 0 ||
    !safeReg.deedSearchCompleted ||
    (titleDeeds.length > 0 && clearedDeeds < titleDeeds.length)
  ) {
    overallStatus = 'ACTION_REQUIRED';
    reconciliationNote =
      'Title-deed search is in progress, with open servitudes, restrictive clauses, or unverified deeds still pending clearance.';
  } else {
    overallStatus = 'MANUALLY_VERIFIED';
    reconciliationNote =
      'Manual title-deed search recorded and all logged deeds, servitudes, and restrictive clauses are marked Cleared. Automated GIS layers remain advisory only.';
  }

  return {
    deedSearchCompleted: safeReg.deedSearchCompleted,
    totalDeeds: titleDeeds.length,
    clearedDeeds,
    totalServitudes: servitudes.length,
    unresolvedServitudes,
    blockedServitudes,
    totalRestrictiveClauses: clauses.length,
    unresolvedRestrictiveClauses,
    hasSubdivisionBanClause,
    requiresMpblS42g,
    s137ClearedCount,
    s137TotalCount,
    s137TransferReady,
    overallStatus,
    reconciliationNote,
  };
}
