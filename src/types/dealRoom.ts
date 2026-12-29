/**
 * ============================================================
 * FILE: src/types/dealRoom.ts
 * PURPOSE:
 *   Shared TypeScript contracts for tokenized branded client deal rooms,
 *   including parcel/drawing/dossier snapshots, hydrated agency branding,
 *   scoped Q&A comments, and privacy-safe viewer engagement telemetry.
 *
 * RESPONSIBILITIES:
 *   - Define canonical request/response DTOs shared across Express API
 *     handlers and React client surfaces
 *   - Enforce strict separation between internal tenant room records
 *     (DealRoomRecord) and external viewer payloads (PublicDealRoomPayload)
 *
 * ARCHITECTURE ROLE:
 *   Pure type-only contract module with zero runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - DealRoomRecord, PublicDealRoomPayload
 *   - DealRoomParcelSnapshot, DealRoomDrawingSnapshot, DealRoomDossierSnapshot
 *   - DealRoomComment, DealRoomTelemetrySummary, DealRoomTelemetryEvent
 *
 * DEPENDENCIES:
 *   - None
 * ============================================================
 */

export type DealRoomSourceType = 'project' | 'deal';

export type DealRoomStatus = 'active' | 'revoked' | 'expired';

export type DealRoomCommentAuthorRole = 'client' | 'team';

export type DealRoomCommentAnchorType = 'room' | 'parcel' | 'drawing';

export type DealRoomTelemetryEventType =
  | 'room_open'
  | 'tab_view'
  | 'dossier_view'
  | 'parcel_select'
  | 'heartbeat';

export interface DealRoomParcelSnapshot {
  parcelId: string;
  erfNumber: string;
  title: string;
  address?: string;
  suburb?: string;
  zoning?: string;
  valuationZar?: number | null;
  areaSqm?: number | null;
  monthlyRatesZar?: number | null;
  stage?: string;
  priority?: string;
  /** EPSG:4326 [longitude, latitude], never [0, 0]. */
  coordinates?: [number, number] | null;
}

export interface DealRoomDrawingStyle {
  strokeColor?: string;
  strokeWidth?: number;
  fillColor?: string;
  fillOpacity?: number;
}

export interface DealRoomDrawingSnapshot {
  id: string;
  title: string;
  geometryType: 'Point' | 'LineString' | 'Polygon' | 'MultiPolygon';
  geometry: Record<string, unknown>;
  style?: DealRoomDrawingStyle;
  parcelId?: string | null;
}

export interface DealRoomDossierSnapshot {
  id: string;
  title: string;
  dossierType: string;
  erfNumber?: string;
  parcelId?: string;
  status?: string;
  updatedAt?: string;
  sealId?: string | null;
  verifyUrl?: string | null;
  summary?: string;
}

export interface DealRoomCameraBounds {
  /** EPSG:4326 [longitude, latitude], never [0, 0]. */
  center: [number, number];
  zoom: number;
  activeLayers?: string[];
}

export interface DealRoomBrandingPayload {
  agencyName: string;
  primaryColorHex: string;
  secondaryColorHex?: string;
  logoUrl?: string;
  customDisclaimer?: string;
  whiteLabeling?: boolean;
  contactEmail?: string;
  contactPhone?: string;
  websiteUrl?: string;
}

export interface DealRoomContactFallback {
  agencyName: string;
  contactEmail?: string;
  contactPhone?: string;
  websiteUrl?: string;
}

export interface DealRoomComment {
  id: string;
  roomId: string;
  authorName: string;
  authorRole: DealRoomCommentAuthorRole;
  authorEmail?: string;
  body: string;
  anchorType: DealRoomCommentAnchorType;
  anchorId?: string | null;
  anchorLabel?: string | null;
  createdAt: string;
}

export interface DealRoomTelemetryEvent {
  type: DealRoomTelemetryEventType;
  target?: string;
  timestamp: string;
}

export interface DealRoomTelemetrySummary {
  totalOpens: number;
  uniqueSessionViews: number;
  tabViews: Record<string, number>;
  dossierViews: Record<string, number>;
  lastViewedAt: string | null;
  lastActiveAt: string | null;
  recentEvents: DealRoomTelemetryEvent[];
}

export interface DealRoomRecord {
  id: string;
  tenantId: string;
  createdByUid: string;
  createdByName?: string;
  sourceType: DealRoomSourceType;
  sourceId: string;
  title: string;
  summary?: string;
  parcels: DealRoomParcelSnapshot[];
  drawings: DealRoomDrawingSnapshot[];
  dossiers: DealRoomDossierSnapshot[];
  camera: DealRoomCameraBounds;
  allowComments: boolean;
  allowExpiredContactFallback: boolean;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
  tokenNonce: string;
  /** Signed token stored for owner copy/share convenience while room is active. */
  shareToken?: string | null;
  status?: DealRoomStatus;
  telemetry: DealRoomTelemetrySummary;
  commentCount?: number;
}

/**
 * Strictly scoped external client payload.
 * Never exposes internal tenantId, owner UIDs, or unrelated tenant data.
 */
export interface PublicDealRoomPayload {
  roomId: string;
  title: string;
  summary?: string;
  sourceType: DealRoomSourceType;
  expiresAt: string;
  allowComments: boolean;
  branding: DealRoomBrandingPayload;
  parcels: DealRoomParcelSnapshot[];
  drawings: DealRoomDrawingSnapshot[];
  dossiers: DealRoomDossierSnapshot[];
  camera: DealRoomCameraBounds;
  comments: DealRoomComment[];
}

export interface CreateDealRoomInput {
  sourceType: DealRoomSourceType;
  sourceId: string;
  title: string;
  summary?: string;
  parcels: DealRoomParcelSnapshot[];
  drawings?: DealRoomDrawingSnapshot[];
  dossiers?: DealRoomDossierSnapshot[];
  camera?: DealRoomCameraBounds;
  expiresInHours?: number;
  expiresAt?: string;
  allowComments?: boolean;
  allowExpiredContactFallback?: boolean;
}

export interface UpdateDealRoomInput {
  title?: string;
  summary?: string;
  expiresInHours?: number;
  expiresAt?: string;
  allowComments?: boolean;
  allowExpiredContactFallback?: boolean;
}

export interface PostDealRoomCommentInput {
  authorName?: string;
  authorEmail?: string;
  body: string;
  anchorType?: DealRoomCommentAnchorType;
  anchorId?: string | null;
  anchorLabel?: string | null;
}

export interface RecordDealRoomTelemetryInput {
  sessionId: string;
  eventType: DealRoomTelemetryEventType;
  target?: string;
}
