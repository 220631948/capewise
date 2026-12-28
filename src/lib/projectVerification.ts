/**
 * ============================================================
 * FILE: src/lib/projectVerification.ts
 * PURPOSE:
 *   Pure deterministic helpers for ProjectDetailPage: bookmark navigation
 *   handoff resolution, statutory dossier parcel adoption, deterministic
 *   spatial findings aggregation, and publication preflight evaluation.
 *
 * RESPONSIBILITIES:
 *   - Resolve bookmark View navigation targets (/app/parcel/:id or /app/map camera handoff)
 *   - Build canonical reopen URLs for statutory dossiers
 *   - Deduplicate adoptable parcel candidates from persisted statutory dossiers
 *   - Aggregate deterministic spatial findings from linked parcel + statutory dossiers
 *   - Evaluate deterministic preflight readiness checklist while keeping
 *     uploaded field photos explicitly segregated as unverified
 *
 * ARCHITECTURE ROLE:
 *   Side-effect-free domain layer consumed by ProjectDetailPage and unit tests.
 *
 * KEY ELEMENTS:
 *   - resolveBookmarkNavigation
 *   - buildStatutoryDossierReopenUrl
 *   - extractAdoptableDossierParcels
 *   - buildSpatialFindingsSummary
 *   - evaluateProjectPreflight
 *
 * DEPENDENCIES:
 *   - @/lib/mapNavigationState (extractValidLngLat, buildCameraHandoff)
 *   - @/hooks/useBookmarks (Bookmark)
 *   - @/hooks/useProjects (LinkedProjectParcel, SavedProject)
 *   - @/hooks/useProjectEvidence (ProjectEvidence)
 *   - @/types/statutoryDossier (StatutoryDossierRecord, StatutoryParcelSource)
 *
 * DATA FLOW:
 *   Input:  SavedProject, StatutoryDossierRecord[], ProjectEvidence[], Bookmark
 *   Output: Typed navigation targets, findings summary, preflight checklist
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial implementation for ProjectDetailPage parcel linking,
 *     deterministic findings, and preflight readiness evaluation.
 * ============================================================
 */

import type { Bookmark } from '@/hooks/useBookmarks';
import type { LinkedProjectParcel, SavedProject } from '@/hooks/useProjects';
import type { ProjectEvidence } from '@/hooks/useProjectEvidence';
import {
  buildCameraHandoff,
  extractValidLngLat,
  type MapNavigationState,
} from '@/lib/mapNavigationState';
import type {
  StatutoryDossierRecord,
  StatutoryHeritageSource,
  StatutoryParcelSource,
} from '@/types/statutoryDossier';

export interface BookmarkNavigationTarget {
  to: string;
  state?: MapNavigationState;
}

export interface AdoptableDossierParcel {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  source: StatutoryParcelSource;
  dossierTitle: string;
}

export interface DeterministicSpatialFinding {
  id: string;
  title: string;
  dossierType: StatutoryDossierRecord['dossierType'];
  version: number;
  erfNumber: string;
  parcelId: string;
  suburb: string;
  parcelSource: StatutoryParcelSource;
  heritageSource: StatutoryHeritageSource | null;
  retrievedAt: string;
  updatedAt: string;
  matchesLinkedParcel: boolean;
  reopenUrl: string;
  dueDiligenceSummary?: {
    totalDocuments: number;
    matchCount: number;
    mismatchCount: number;
    unverifiedCount: number;
  };
}

export interface SpatialFindingsSummary {
  totalCount: number;
  matchingLinkedParcelCount: number;
  liveCadastreCount: number;
  dueDiligenceCount: number;
  findings: DeterministicSpatialFinding[];
}

export type PreflightCheckStatus = 'pass' | 'warn' | 'fail';

export interface PreflightCheckItem {
  id: 'linked-parcel' | 'live-cadastre' | 'statutory-dossier' | 'evidence-separation';
  label: string;
  status: PreflightCheckStatus;
  required: boolean;
  detail: string;
}

export interface ProjectPreflightEvaluation {
  checks: PreflightCheckItem[];
  isReadyForPrint: boolean;
  passedRequiredCount: number;
  totalRequiredCount: number;
  unverifiedPhotoCount: number;
  dueDiligenceDossierCount: number;
}

/**
 * Builds the canonical reopen URL for a persisted statutory dossier.
 */
export function buildStatutoryDossierReopenUrl(dossier: StatutoryDossierRecord): string {
  if (dossier.dossierType === 'due_diligence') {
    return `/app/projects/${encodeURIComponent(dossier.projectId)}?tab=findings&dossierId=${encodeURIComponent(dossier.id)}`;
  }

  const targetRoute =
    dossier.dossierType === 'rezoning'
      ? '/app/planning/wizard'
      : dossier.dossierType === 'heritage'
        ? '/app/heritage'
        : '/app/appeals';

  return `${targetRoute}?erf=${encodeURIComponent(dossier.erfNumber)}&projectId=${encodeURIComponent(dossier.projectId)}&dossierId=${encodeURIComponent(dossier.id)}`;
}

/**
 * Resolves the View action target for a project bookmark.
 * Feature bookmarks with a parcel ID navigate to `/app/parcel/:id`;
 * bookmarks with valid EPSG:4326 mapState coordinates navigate to `/app/map`
 * with a typed `buildCameraHandoff` state (rejecting Null Island `[0,0]`).
 */
export function resolveBookmarkNavigation(bookmark: Pick<Bookmark, 'type' | 'featureRef' | 'mapState'>): BookmarkNavigationTarget {
  const featureId =
    bookmark.featureRef && typeof bookmark.featureRef === 'object' && typeof bookmark.featureRef.id === 'string'
      ? bookmark.featureRef.id.trim()
      : '';

  if (bookmark.type === 'feature' && featureId) {
    return { to: `/app/parcel/${encodeURIComponent(featureId)}` };
  }

  const center = extractValidLngLat(bookmark.mapState);
  if (center) {
    const zoom =
      bookmark.mapState && typeof bookmark.mapState === 'object' && typeof bookmark.mapState.zoom === 'number'
        ? bookmark.mapState.zoom
        : undefined;
    return {
      to: '/app/map',
      state: buildCameraHandoff({ center, zoom }),
    };
  }

  return { to: '/app/map' };
}

/**
 * Extracts unique parcel candidates from persisted statutory dossiers so a user
 * can promote a dossier parcel to the project's `linkedParcel` in one click.
 */
export function extractAdoptableDossierParcels(
  dossiers: StatutoryDossierRecord[]
): AdoptableDossierParcel[] {
  const seen = new Set<string>();
  const results: AdoptableDossierParcel[] = [];

  for (const dossier of dossiers) {
    const parcelId = dossier.parcelId?.trim();
    const erfNumber = dossier.erfNumber?.trim();
    if (!parcelId || !erfNumber) continue;

    const key = `${parcelId}::${erfNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      parcelId,
      erfNumber,
      suburb: dossier.suburb?.trim() || 'Cape Town',
      source: dossier.provenance?.parcelSource ?? 'live-cadastre',
      dossierTitle: dossier.title,
    });
  }

  return results;
}

function extractDueDiligenceSummary(
  dossier: StatutoryDossierRecord
): DeterministicSpatialFinding['dueDiligenceSummary'] {
  if (dossier.dossierType !== 'due_diligence') return undefined;
  const payload = dossier.payload as Record<string, unknown> | undefined;
  const overall = payload?.overallSummary as Record<string, unknown> | undefined;
  if (!overall || typeof overall !== 'object') return undefined;
  const totalDocuments =
    typeof overall.totalDocuments === 'number' && Number.isFinite(overall.totalDocuments)
      ? overall.totalDocuments
      : 0;
  const matchCount =
    typeof overall.matchCount === 'number' && Number.isFinite(overall.matchCount)
      ? overall.matchCount
      : 0;
  const mismatchCount =
    typeof overall.mismatchCount === 'number' && Number.isFinite(overall.mismatchCount)
      ? overall.mismatchCount
      : 0;
  const unverifiedCount =
    typeof overall.unverifiedCount === 'number' && Number.isFinite(overall.unverifiedCount)
      ? overall.unverifiedCount
      : 0;
  return { totalDocuments, matchCount, mismatchCount, unverifiedCount };
}

/**
 * Aggregates deterministic spatial findings from persisted statutory dossiers
 * anchored against the project's linked parcel (if present).
 */
export function buildSpatialFindingsSummary(
  linkedParcel: LinkedProjectParcel | null | undefined,
  dossiers: StatutoryDossierRecord[]
): SpatialFindingsSummary {
  const findings: DeterministicSpatialFinding[] = dossiers.map((dossier) => {
    const parcelSource: StatutoryParcelSource = dossier.provenance?.parcelSource ?? 'live-cadastre';
    const matchesLinkedParcel = Boolean(
      linkedParcel &&
        (linkedParcel.parcelId === dossier.parcelId || linkedParcel.erfNumber === dossier.erfNumber)
    );
    const dueDiligenceSummary = extractDueDiligenceSummary(dossier);

    return {
      id: dossier.id,
      title: dossier.title,
      dossierType: dossier.dossierType,
      version: dossier.version,
      erfNumber: dossier.erfNumber,
      parcelId: dossier.parcelId,
      suburb: dossier.suburb,
      parcelSource,
      heritageSource: dossier.provenance?.heritageSource ?? null,
      retrievedAt: dossier.provenance?.retrievedAt || dossier.updatedAt,
      updatedAt: dossier.updatedAt,
      matchesLinkedParcel,
      reopenUrl: buildStatutoryDossierReopenUrl(dossier),
      ...(dueDiligenceSummary ? { dueDiligenceSummary } : {}),
    };
  });

  return {
    totalCount: findings.length,
    matchingLinkedParcelCount: findings.filter((f) => f.matchesLinkedParcel).length,
    liveCadastreCount: findings.filter((f) => f.parcelSource === 'live-cadastre').length,
    dueDiligenceCount: findings.filter((f) => f.dossierType === 'due_diligence').length,
    findings,
  };
}

/**
 * Evaluates a deterministic publication preflight checklist for a project.
 * Uploaded field photos are always segregated as `uploaded · not verified`
 * and never promoted to verified parcel evidence.
 */
export function evaluateProjectPreflight(
  project: Pick<SavedProject, 'linkedParcel'>,
  dossiers: StatutoryDossierRecord[],
  evidence: ProjectEvidence[]
): ProjectPreflightEvaluation {
  const linkedParcel = project.linkedParcel ?? null;
  const hasLinkedParcel = Boolean(linkedParcel);
  const isLiveCadastre = linkedParcel?.source === 'live-cadastre';
  const hasDossiers = dossiers.length > 0;
  const dueDiligenceDossiers = dossiers.filter((d) => d.dossierType === 'due_diligence');
  const dueDiligenceDossierCount = dueDiligenceDossiers.length;
  const matchingDossiers = linkedParcel
    ? dossiers.filter(
        (d) => d.parcelId === linkedParcel.parcelId || d.erfNumber === linkedParcel.erfNumber
      ).length
    : 0;

  const checks: PreflightCheckItem[] = [
    {
      id: 'linked-parcel',
      label: 'Linked parcel present',
      status: hasLinkedParcel ? 'pass' : 'fail',
      required: true,
      detail: linkedParcel
        ? `Anchored to Erf ${linkedParcel.erfNumber} (${linkedParcel.suburb}) · ${linkedParcel.parcelId}.`
        : 'No parcel is linked to this project yet. Link a Cape Town parcel by erf number or promote one from a statutory dossier.',
    },
    {
      id: 'live-cadastre',
      label: 'Live-cadastre provenance',
      status: !linkedParcel ? 'fail' : isLiveCadastre ? 'pass' : 'warn',
      required: true,
      detail: !linkedParcel
        ? 'Requires a linked parcel with live CoCT cadastre provenance.'
        : isLiveCadastre
          ? 'Linked parcel provenance is live-cadastre (City of Cape Town Open Data Portal).'
          : 'Linked parcel provenance is DEMO_FIXTURE_CADASTRE (non-authoritative). Link a live cadastre parcel before publication.',
    },
    {
      id: 'statutory-dossier',
      label: 'Persisted statutory dossier',
      status: hasDossiers ? 'pass' : 'fail',
      required: true,
      detail: hasDossiers
        ? `${dossiers.length} statutory ${dossiers.length === 1 ? 'dossier' : 'dossiers'} persisted (${matchingDossiers} matching linked parcel${dueDiligenceDossierCount > 0 ? `, ${dueDiligenceDossierCount} document due diligence` : ''}).`
        : 'No rezoning, heritage screening, valuation appeal, or due-diligence dossier is saved to this project yet.',
    },
    {
      id: 'evidence-separation',
      label: 'Unverified field photo separation',
      status: 'pass',
      required: false,
      detail:
        evidence.length > 0
          ? `${evidence.length} uploaded field ${evidence.length === 1 ? 'photo' : 'photos'} explicitly labeled uploaded · not verified and excluded from verified parcel claims.`
          : 'No field photos uploaded. Any uploaded field photos remain labeled uploaded · not verified and are excluded from verified parcel claims.',
    },
  ];

  const requiredChecks = checks.filter((c) => c.required);
  const passedRequiredCount = requiredChecks.filter((c) => c.status === 'pass').length;

  return {
    checks,
    isReadyForPrint: passedRequiredCount === requiredChecks.length,
    passedRequiredCount,
    totalRequiredCount: requiredChecks.length,
    unverifiedPhotoCount: evidence.length,
    dueDiligenceDossierCount,
  };
}
