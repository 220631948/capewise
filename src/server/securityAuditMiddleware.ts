/**
 * ============================================================
 * FILE: src/server/securityAuditMiddleware.ts
 * PURPOSE:
 *   Express security audit middleware and non-blocking security event
 *   helpers for CapeWise. Assigns request correlation IDs, records
 *   401/403 authentication and authorization denials (`auth.rejected`),
 *   and provides structured audit emitters for `role.change`,
 *   `dossier.seal`, and `dossier.export` events.
 *
 * RESPONSIBILITIES:
 *   - Attach/propagate X-Correlation-Id on every incoming request
 *   - Capture 401 and 403 denials from authGuard and route handlers
 *     without duplicate entries or ever turning denials into 500s
 *   - Emit `role.change`, `dossier.seal`, and `dossier.export` records
 *     through AuditLogService (Firestore + optional external SIEM sink)
 *
 * ARCHITECTURE ROLE:
 *   Central Express security telemetry middleware mounted in server.ts
 *   and shared by route modules (valuationAppealPacket.ts,
 *   planningDossierRoutes.ts).
 *
 * KEY ELEMENTS:
 *   - getRequestCorrelationId
 *   - createSecurityAuditMiddleware
 *   - createAuthRejectionAuditHandler
 *   - recordRoleChangeAudit, recordDossierSealAudit, recordDossierExportAudit
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - express (type imports)
 *   - ../services/audit/AuditLogService.ts (AuditLogService)
 *   - ./authGuard.ts (type-only AuthRejectionEvent, AuthedRequest)
 *   - ./logger.ts (serverLogger)
 *
 * DATA FLOW:
 *   Input: Express Request/Response + AuditLogService factory
 *   Output: Correlated AuditLogEntry persisted to Firestore and dispatched
 *           asynchronously to configured external SIEM/Sentry sinks
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation of security audit middleware
 *     and route audit helpers.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AuditLogService } from '../services/audit/AuditLogService.ts';
import type { AuthedRequest, AuthRejectionEvent } from './authGuard.ts';
import { serverLogger } from './logger.ts';

interface CorrelatedRequest extends Request {
  correlationId?: string;
  __auditAuthRejectedLogged?: boolean;
}

/**
 * Retrieve or synthesize the request correlation ID.
 */
export function getRequestCorrelationId(req: Request): string {
  const correlated = req as CorrelatedRequest;
  if (correlated.correlationId) {
    return correlated.correlationId;
  }
  const headerVal = req.headers?.['x-correlation-id'] ?? req.headers?.['x-request-id'];
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const candidate = typeof raw === 'string' ? raw.trim().slice(0, 128) : '';
  const id = candidate || randomUUID();
  correlated.correlationId = id;
  return id;
}

function getRequestUserAgent(req: Request): string | undefined {
  const ua = req.headers?.['user-agent'];
  if (typeof ua === 'string' && ua.trim()) {
    return ua.trim().slice(0, 200);
  }
  return undefined;
}

function getRequestIp(req: Request): string | null {
  const forwarded = req.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip ?? null;
}

/**
 * Create an `onAuthRejected` callback for AuthGuardDeps so createRequireAuth,
 * createRequireRole, and enforceSearchAccess immediately record `auth.rejected`
 * events with the request correlation ID.
 */
export function createAuthRejectionAuditHandler(
  getAuditLogService: () => AuditLogService | null | undefined,
  req?: Request
): (event: AuthRejectionEvent) => void {
  return (event: AuthRejectionEvent) => {
    const targetReq = event.req ?? req;
    if (targetReq) {
      (targetReq as CorrelatedRequest).__auditAuthRejectedLogged = true;
    }

    const correlationId = event.correlationId ?? (targetReq ? getRequestCorrelationId(targetReq) : randomUUID());

    let service: AuditLogService | null | undefined;
    try {
      service = getAuditLogService();
    } catch (err) {
      serverLogger.warn('[SECURITY_AUDIT] AuditLogService unavailable for auth.rejected', {
        correlationId,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    if (!service) return;

    void service
      .logEvent(
        {
          tenantId: event.tenantId ?? 'platform',
          action: 'auth.rejected',
          outcome: 'denied',
          correlationId,
          actor: {
            uid: event.uid ?? 'anonymous',
            email: event.email ?? undefined,
            role: event.role ?? undefined,
            rawIp: event.rawIp ?? (targetReq ? getRequestIp(targetReq) : null),
            userAgent: event.userAgent ?? (targetReq ? getRequestUserAgent(targetReq) : undefined),
          },
          resourceType: 'http_route',
          resourceId: event.path ?? targetReq?.originalUrl ?? targetReq?.path ?? 'unknown',
          metadata: {
            status: event.status,
            method: event.method ?? targetReq?.method ?? 'UNKNOWN',
            path: event.path ?? targetReq?.path ?? 'unknown',
            reason: event.reason,
          },
        },
        { strict: false }
      )
      .catch((err: unknown) => {
        serverLogger.warn('[SECURITY_AUDIT] Failed to record auth.rejected event', {
          correlationId,
          error: err instanceof Error ? err.message : String(err),
        });
      });
  };
}

/**
 * Express middleware that attaches a correlation ID to every request and
 * captures any 401/403 API denials not already recorded by authGuard.
 */
export function createSecurityAuditMiddleware(
  getAuditLogService: () => AuditLogService | null | undefined
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const correlationId = getRequestCorrelationId(req);
    if (typeof res.setHeader === 'function') {
      res.setHeader('X-Correlation-Id', correlationId);
    }

    if (typeof res.on === 'function') {
      res.on('finish', () => {
        const status = res.statusCode;
        if (status !== 401 && status !== 403) return;
        const correlated = req as CorrelatedRequest;
        if (correlated.__auditAuthRejectedLogged) return;

        const path = req.originalUrl || req.path || '';
        if (path && !path.startsWith('/api')) return;

        const auth = (req as Partial<AuthedRequest>).auth;
        const handler = createAuthRejectionAuditHandler(getAuditLogService, req);
        handler({
          status,
          reason: status === 401 ? 'unauthorized_response' : 'forbidden_response',
          path: req.path || path,
          method: req.method,
          correlationId,
          uid: auth?.identity?.uid ?? auth?.decodedToken?.uid ?? null,
          email: auth?.identity?.email ?? auth?.decodedToken?.email ?? null,
          role: auth?.identity?.role ?? null,
          tenantId: auth?.identity?.tenantId ?? null,
          rawIp: getRequestIp(req),
          userAgent: getRequestUserAgent(req),
          req,
        });
      });
    }

    next();
  };
}

export interface RoleChangeAuditInput {
  req: Request;
  tenantId: string;
  targetUid: string;
  previousRole?: string | null;
  newRole: string;
  source?: string;
}

export function recordRoleChangeAudit(
  getAuditLogService: () => AuditLogService | null | undefined,
  input: RoleChangeAuditInput
): void {
  const correlationId = getRequestCorrelationId(input.req);
  let service: AuditLogService | null | undefined;
  try {
    service = getAuditLogService();
  } catch (err) {
    serverLogger.warn('[SECURITY_AUDIT] AuditLogService unavailable for role.change', {
      correlationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return;
  }
  if (!service) return;

  const auth = (input.req as Partial<AuthedRequest>).auth;
  void service
    .logEvent(
      {
        tenantId: input.tenantId || 'platform',
        action: 'role.change',
        outcome: 'success',
        correlationId,
        actor: {
          uid: auth?.identity?.uid ?? auth?.decodedToken?.uid ?? 'system',
          email: auth?.identity?.email ?? auth?.decodedToken?.email ?? undefined,
          role: auth?.identity?.role ?? undefined,
          rawIp: getRequestIp(input.req),
          userAgent: getRequestUserAgent(input.req),
        },
        resourceType: 'user',
        resourceId: input.targetUid,
        metadata: {
          previousRole: input.previousRole ?? null,
          newRole: input.newRole,
          source: input.source ?? input.req.path,
        },
      },
      { strict: false }
    )
    .catch((err: unknown) => {
      serverLogger.warn('[SECURITY_AUDIT] Failed to record role.change event', {
        correlationId,
        error: err instanceof Error ? err.message : String(err),
      });
    });
}

export interface DossierAuditInput {
  req: Request;
  tenantId: string;
  resourceId: string;
  reportType: string;
  shortCode?: string;
  erfNumber?: string;
  filename?: string;
}

export function recordDossierSealAudit(
  getAuditLogService: () => AuditLogService | null | undefined,
  input: DossierAuditInput
): void {
  const correlationId = getRequestCorrelationId(input.req);
  let service: AuditLogService | null | undefined;
  try {
    service = getAuditLogService();
  } catch (err) {
    serverLogger.warn('[SECURITY_AUDIT] AuditLogService unavailable for dossier.seal', {
      correlationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return;
  }
  if (!service) return;

  const auth = (input.req as Partial<AuthedRequest>).auth;
  void service
    .logEvent(
      {
        tenantId: input.tenantId || 'platform',
        action: 'dossier.seal',
        outcome: 'success',
        correlationId,
        actor: {
          uid: auth?.identity?.uid ?? auth?.decodedToken?.uid ?? 'anonymous',
          email: auth?.identity?.email ?? auth?.decodedToken?.email ?? undefined,
          role: auth?.identity?.role ?? undefined,
          rawIp: getRequestIp(input.req),
          userAgent: getRequestUserAgent(input.req),
        },
        resourceType: 'report_seal',
        resourceId: input.resourceId,
        metadata: {
          reportType: input.reportType,
          shortCode: input.shortCode,
          erfNumber: input.erfNumber,
        },
      },
      { strict: false }
    )
    .catch((err: unknown) => {
      serverLogger.warn('[SECURITY_AUDIT] Failed to record dossier.seal event', {
        correlationId,
        error: err instanceof Error ? err.message : String(err),
      });
    });
}

export function recordDossierExportAudit(
  getAuditLogService: () => AuditLogService | null | undefined,
  input: DossierAuditInput
): void {
  const correlationId = getRequestCorrelationId(input.req);
  let service: AuditLogService | null | undefined;
  try {
    service = getAuditLogService();
  } catch (err) {
    serverLogger.warn('[SECURITY_AUDIT] AuditLogService unavailable for dossier.export', {
      correlationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return;
  }
  if (!service) return;

  const auth = (input.req as Partial<AuthedRequest>).auth;
  void service
    .logEvent(
      {
        tenantId: input.tenantId || 'platform',
        action: 'dossier.export',
        outcome: 'success',
        correlationId,
        actor: {
          uid: auth?.identity?.uid ?? auth?.decodedToken?.uid ?? 'anonymous',
          email: auth?.identity?.email ?? auth?.decodedToken?.email ?? undefined,
          role: auth?.identity?.role ?? undefined,
          rawIp: getRequestIp(input.req),
          userAgent: getRequestUserAgent(input.req),
        },
        resourceType: 'dossier',
        resourceId: input.resourceId,
        metadata: {
          reportType: input.reportType,
          shortCode: input.shortCode,
          erfNumber: input.erfNumber,
          filename: input.filename,
        },
      },
      { strict: false }
    )
    .catch((err: unknown) => {
      serverLogger.warn('[SECURITY_AUDIT] Failed to record dossier.export event', {
        correlationId,
        error: err instanceof Error ? err.message : String(err),
      });
    });
}
