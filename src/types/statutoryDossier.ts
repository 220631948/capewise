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
 *   - Define StatutoryDossierSummary metadata-only projection for list responses.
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

export type StatutoryDossierSummary = Omit<StatutoryDossierRecord, 'payload'>;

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
