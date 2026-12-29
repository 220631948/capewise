/**
 * ============================================================
 * FILE: src/types/statutoryDossier.ts
 * PURPOSE:
 *   Canonical domain types for project-persisted statutory due-diligence
 *   dossiers (rezoning applications, heritage screenings, and MPRA valuation
 *   appeals) linked to Cape Town cadastral parcels.
 *
 * RESPONSIBILITIES:
 *   - Define StatutoryDossierType union and verified provenance enums.
 *   - Define StatutoryDossierRecord persisted in Firestore `statutory_dossiers`.
 *   - Define SaveStatutoryDossierInput request contract shared by Express
 *     routes and the frontend client.
 *
 * ARCHITECTURE ROLE:
 *   Shared contract imported by src/server/routes/statutoryDossiersRoutes.ts,
 *   src/services/statutoryDossierClient.ts, and the three statutory pages.
 * ============================================================
 */

export type StatutoryDossierType = 'rezoning' | 'heritage' | 'valuation_appeal';

export type StatutoryParcelSource = 'live-cadastre' | 'DEMO_FIXTURE_CADASTRE';

export type StatutoryHeritageSource = 'cct-odp-split3-live' | 'cct-hpoz-static-seed';

export interface StatutoryDossierProvenance {
  parcelSource: StatutoryParcelSource;
  heritageSource: StatutoryHeritageSource | null;
  datasetId: string | null;
  retrievedAt: string;
}

export interface StatutoryDossierRecord<TPayload = Record<string, unknown>> {
  id: string;
  projectId: string;
  ownerUid: string;
  tenantId: string | null;
  dossierType: StatutoryDossierType;
  erfNumber: string;
  parcelId: string;
  suburb: string;
  title: string;
  version: number;
  provenance: StatutoryDossierProvenance;
  payload: TPayload;
  createdAt: string;
  updatedAt: string;
}

export type MpraLifecycleStage =
  | 'DRAFT'
  | 'SECTION_49_LODGED'
  | 'SECTION_53_DECIDED'
  | 'SECTION_54_VAB_APPEAL'
  | 'SECTION_78_SUPPLEMENTARY'
  | 'CLOSED';

export type Section53DecisionOutcome =
  | 'PENDING'
  | 'UPHELD'
  | 'PARTIALLY_UPHELD'
  | 'DISMISSED';

export interface MpraLifecycleState {
  stage: MpraLifecycleStage;
  section49LodgedDate: string | null;
  section49ObjectionNumber: string | null;
  section53DecisionDate: string | null;
  section53Outcome: Section53DecisionOutcome | null;
  section53AdjustedValueZar: number | null;
  section53DecisionRef: string | null;
  section54AppealDeadline: string | null;
  section54LodgedDate: string | null;
  section54VabCaseNumber: string | null;
  section78ReviewRequestedDate: string | null;
  section78TriggerReason: string | null;
  notes: string | null;
}

export interface Section54CountdownResult {
  deadlineIso: string | null;
  daysRemaining: number | null;
  isExpired: boolean;
  urgency: 'UNSET' | 'NORMAL' | 'WARNING' | 'CRITICAL' | 'EXPIRED';
}

export const MPRA_SECTION_54_WINDOW_DAYS = 30;

export function createDefaultMpraLifecycleState(): MpraLifecycleState {
  return {
    stage: 'DRAFT',
    section49LodgedDate: null,
    section49ObjectionNumber: null,
    section53DecisionDate: null,
    section53Outcome: null,
    section53AdjustedValueZar: null,
    section53DecisionRef: null,
    section54AppealDeadline: null,
    section54LodgedDate: null,
    section54VabCaseNumber: null,
    section78ReviewRequestedDate: null,
    section78TriggerReason: null,
    notes: null,
  };
}

/**
 * Computes the statutory 30-day MPRA Section 54 Valuation Appeal Board (VAB)
 * appeal window from the Municipal Valuer's Section 53 decision notice date.
 */
export function computeSection54Countdown(
  section53DecisionDate: string | null | undefined,
  now: Date = new Date()
): Section54CountdownResult {
  if (!section53DecisionDate || !/^\d{4}-\d{2}-\d{2}/.test(section53DecisionDate.trim())) {
    return {
      deadlineIso: null,
      daysRemaining: null,
      isExpired: false,
      urgency: 'UNSET',
    };
  }
  const normalized = section53DecisionDate.trim().slice(0, 10);
  const baseMs = Date.parse(`${normalized}T00:00:00.000Z`);
  if (!Number.isFinite(baseMs)) {
    return {
      deadlineIso: null,
      daysRemaining: null,
      isExpired: false,
      urgency: 'UNSET',
    };
  }
  const deadlineMs = baseMs + MPRA_SECTION_54_WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const deadlineIso = new Date(deadlineMs).toISOString().slice(0, 10);

  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const daysRemaining = Math.ceil((deadlineMs - todayUtc) / (24 * 60 * 60 * 1000));

  if (daysRemaining < 0) {
    return { deadlineIso, daysRemaining, isExpired: true, urgency: 'EXPIRED' };
  }
  if (daysRemaining <= 7) {
    return { deadlineIso, daysRemaining, isExpired: false, urgency: 'CRITICAL' };
  }
  if (daysRemaining <= 14) {
    return { deadlineIso, daysRemaining, isExpired: false, urgency: 'WARNING' };
  }
  return { deadlineIso, daysRemaining, isExpired: false, urgency: 'NORMAL' };
}

export interface SaveStatutoryDossierInput<TPayload = Record<string, unknown>> {
  dossierId: string | null;
  dossierType: StatutoryDossierType;
  erfNumber: string;
  parcelId: string;
  suburb: string;
  title: string;
  provenance: StatutoryDossierProvenance;
  payload: TPayload;
}
