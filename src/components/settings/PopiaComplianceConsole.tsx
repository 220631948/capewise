/**
 * ============================================================
 * FILE: src/components/settings/PopiaComplianceConsole.tsx
 * PURPOSE:
 *   Tenant-administrator POPIA Compliance & DSAR Console embedded in
 *   TenantSettingsPage's Privacy tab. Allows authorized tenant admins
 *   to search third-party contact records across Firestore and
 *   PostgreSQL, export DSAR JSON bundles, rectify contact details,
 *   record POPIA Section 69 marketing opt-outs, erase personal data
 *   across stores with an immutable audit receipt, and trigger
 *   tenant retention cleanup.
 *
 * RESPONSIBILITIES:
 *   - Search linked `property_leads`, `import_jobs` audit metadata,
 *     and `popia_consent_audit` entries by contact identifier.
 *   - Execute DSAR Export, Rectification, Section 69 Opt-Out, and
 *     Cross-Store Erasure (gated behind ConfirmDialog).
 *   - Display immutable Audit Receipts (receipt ID, subject hash,
 *     stores affected, timestamp) without exposing erased PII.
 *   - Trigger on-demand retention cleanup and display completion metrics.
 *
 * ARCHITECTURE ROLE:
 *   Rendered inside `TenantSettingsPage.tsx` Privacy tab when the
 *   signed-in user holds `tenant_admin` or `super_admin` role.
 *
 * KEY ELEMENTS:
 *   - PopiaComplianceConsole component
 *
 * DEPENDENCIES:
 *   - @/components/ui/Button, ConfirmDialog, InlineAlert
 *   - @/lib/apiConfig (fetchWithAuthRetry)
 *   - @/utils/blobDownload (downloadTextFile)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input: Admin contact search query & DSAR actions
 *   Output: Calls /api/popia/dsar/*, /api/popia/audit, /api/popia/retention/run
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for POPIA DSAR & retention console.
 *
 * AI AGENT NOTES:
 *   - Never bypass server-side tenant authorization; UI role check is display-only.
 *   - Use semantic design tokens only (no raw hex/slate/white/black classes).
 * ============================================================
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Loader2,
  MailX,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';

interface DsarLeadRow {
  id: string;
  store: 'firestore' | 'postgresql';
  propertyId: string;
  clientName: string;
  clientContact: string;
  source: string;
  lawfulBasis: string;
  s18NoticeStatus: string;
  s69MarketingOptIn: boolean;
  s69OptOutAt: string | null;
  retentionExpiresAt: string | null;
  createdAt: string;
}

interface DsarImportAuditRow {
  jobId: string;
  fileName: string | null;
  rowCount: number;
  lawfulBasis: string | null;
  retentionExpiresAt: string | null;
  rowsPurgedAt: string | null;
}

interface PopiaAuditEventRow {
  id: string;
  eventType: string;
  subjectHash: string;
  lawfulBasis: string | null;
  actorUid: string;
  createdAt: string;
}

interface AuditReceiptView {
  receiptId: string;
  eventType: string;
  subjectHash: string;
  recordedAt: string;
  affectedFirestoreLeads?: number;
  affectedSqlLeads?: number;
}

interface RetentionMetricsView {
  expiredImportJobsProcessed: number;
  importRowChunksDeleted: number;
  staleLeadsPurgedFirestore: number;
  staleLeadsPurgedSql: number;
  completedAt: string;
}

export const PopiaComplianceConsole: React.FC = () => {
  const [identifier, setIdentifier] = useState('');
  const [searching, setSearching] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subjectHash, setSubjectHash] = useState<string | null>(null);
  const [leads, setLeads] = useState<DsarLeadRow[]>([]);
  const [importAudits, setImportAudits] = useState<DsarImportAuditRow[]>([]);
  const [auditEvents, setAuditEvents] = useState<PopiaAuditEventRow[]>([]);
  const [lastReceipt, setLastReceipt] = useState<AuditReceiptView | null>(null);
  const [retentionMetrics, setRetentionMetrics] = useState<RetentionMetricsView | null>(null);
  const [confirmEraseOpen, setConfirmEraseOpen] = useState(false);

  // Rectification inline form state
  const [rectifyLeadId, setRectifyLeadId] = useState<string | null>(null);
  const [rectifyName, setRectifyName] = useState('');
  const [rectifyContact, setRectifyContact] = useState('');

  const loadAuditLog = useCallback(async () => {
    try {
      const res = await fetchWithAuthRetry('/api/popia/audit?limit=20', { method: 'GET' });
      if (!res.ok) return;
      const data = (await res.json()) as { events?: PopiaAuditEventRow[] };
      if (Array.isArray(data.events)) {
        setAuditEvents(data.events);
      }
    } catch {
      // Non-fatal background refresh
    }
  }, []);

  useEffect(() => {
    void loadAuditLog();
  }, [loadAuditLog]);

  const handleSearch = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = identifier.trim();
    if (trimmed.length < 2) {
      setError('Enter an email address, phone number, or contact name (at least 2 characters).');
      return;
    }
    setError(null);
    setSearching(true);
    try {
      const res = await fetchWithAuthRetry('/api/popia/dsar/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: trimmed }),
      });
      const body = (await res.json()) as {
        subjectHash?: string;
        leads?: DsarLeadRow[];
        importAudits?: DsarImportAuditRow[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message || 'Failed to search data subject records.');
        return;
      }
      setSubjectHash(body.subjectHash ?? null);
      setLeads(Array.isArray(body.leads) ? body.leads : []);
      setImportAudits(Array.isArray(body.importAudits) ? body.importAudits : []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Search request failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleExport = async () => {
    const trimmed = identifier.trim();
    if (trimmed.length < 2) return;
    setError(null);
    setActionBusy(true);
    try {
      const res = await fetchWithAuthRetry('/api/popia/dsar/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: trimmed }),
      });
      const body = (await res.json()) as {
        exportBundle?: unknown;
        receipt?: AuditReceiptView;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message || 'DSAR export failed.');
        return;
      }
      if (body.exportBundle) {
        downloadBlob(
          new Blob([JSON.stringify(body.exportBundle, null, 2)], { type: 'application/json;charset=utf-8' }),
          `popia-dsar-export-${Date.now()}.json`,
        );
      }
      if (body.receipt) {
        setLastReceipt(body.receipt);
      }
      void loadAuditLog();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'DSAR export failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleOptOut = async () => {
    const trimmed = identifier.trim();
    if (trimmed.length < 2) return;
    setError(null);
    setActionBusy(true);
    try {
      const res = await fetchWithAuthRetry('/api/popia/dsar/opt-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: trimmed }),
      });
      const body = (await res.json()) as {
        receipt?: AuditReceiptView;
        affectedFirestoreLeads?: number;
        affectedSqlLeads?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message || 'Marketing opt-out failed.');
        return;
      }
      if (body.receipt) {
        setLastReceipt({
          ...body.receipt,
          affectedFirestoreLeads: body.affectedFirestoreLeads,
          affectedSqlLeads: body.affectedSqlLeads,
        });
      }
      setLeads((prev) =>
        prev.map((l) => ({
          ...l,
          s69MarketingOptIn: false,
          s69OptOutAt: new Date().toISOString(),
        })),
      );
      void loadAuditLog();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Marketing opt-out failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleErase = async () => {
    const trimmed = identifier.trim();
    if (trimmed.length < 2) return;
    setConfirmEraseOpen(false);
    setError(null);
    setActionBusy(true);
    try {
      const res = await fetchWithAuthRetry('/api/popia/dsar/erase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: trimmed }),
      });
      const body = (await res.json()) as {
        receipt?: AuditReceiptView;
        affectedFirestoreLeads?: number;
        affectedSqlLeads?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message || 'Cross-store erasure failed.');
        return;
      }
      if (body.receipt) {
        setLastReceipt({
          ...body.receipt,
          affectedFirestoreLeads: body.affectedFirestoreLeads,
          affectedSqlLeads: body.affectedSqlLeads,
        });
      }
      setLeads([]);
      void loadAuditLog();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Cross-store erasure failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRectifySubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!rectifyLeadId) return;
    setError(null);
    setActionBusy(true);
    try {
      const res = await fetchWithAuthRetry('/api/popia/dsar/rectify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadId: rectifyLeadId,
          ...(rectifyName.trim() ? { clientName: rectifyName.trim() } : {}),
          ...(rectifyContact.trim() ? { clientContact: rectifyContact.trim() } : {}),
        }),
      });
      const body = (await res.json()) as {
        receipt?: AuditReceiptView;
        affectedFirestoreLeads?: number;
        affectedSqlLeads?: number;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message || 'Rectification failed.');
        return;
      }
      if (body.receipt) {
        setLastReceipt({
          ...body.receipt,
          affectedFirestoreLeads: body.affectedFirestoreLeads,
          affectedSqlLeads: body.affectedSqlLeads,
        });
      }
      setLeads((prev) =>
        prev.map((l) =>
          l.id === rectifyLeadId
            ? {
                ...l,
                clientName: rectifyName.trim() || l.clientName,
                clientContact: rectifyContact.trim() || l.clientContact,
              }
            : l,
        ),
      );
      setRectifyLeadId(null);
      setRectifyName('');
      setRectifyContact('');
      void loadAuditLog();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Rectification failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRunRetention = async () => {
    setError(null);
    setActionBusy(true);
    try {
      const res = await fetchWithAuthRetry('/api/popia/retention/run', {
        method: 'POST',
      });
      const body = (await res.json()) as {
        metrics?: RetentionMetricsView;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message || 'Retention cleanup failed.');
        return;
      }
      if (body.metrics) {
        setRetentionMetrics(body.metrics);
      }
      void loadAuditLog();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Retention cleanup failed.');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="border-t border-surface-200 pt-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <SectionHeading className="text-base font-bold text-surface-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary-600" />
            POPIA Data Subject Requests &amp; Retention Console
          </SectionHeading>
          <p className="text-xs text-surface-500 mt-1">
            Locate stored third-party contacts, export DSAR bundles, rectify details, record Section 69 marketing opt-outs, or erase records across all stores.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={actionBusy}
          onClick={() => {
            void handleRunRetention();
          }}
          className="text-xs gap-1.5 shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Run Retention Cleanup
        </Button>
      </div>

      {/* Contact Identifier Search */}
      <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-2">
        <label htmlFor="popia-dsar-identifier" className="sr-only">
          Contact identifier (email, phone, or name)
        </label>
        <input
          id="popia-dsar-identifier"
          type="text"
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          placeholder="Search by email, +27 phone number, or contact name..."
          className="flex-1 px-3.5 py-2 bg-surface-50 border border-border-control rounded-xl text-xs text-surface-900 placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        />
        <Button
          type="submit"
          size="sm"
          disabled={searching || actionBusy}
          className="bg-primary-600 hover:bg-primary-700 text-xs gap-1.5 shrink-0"
        >
          {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          Search Records
        </Button>
      </form>

      {error && (
        <InlineAlert variant="error" className="text-xs">
          {error}
        </InlineAlert>
      )}

      {lastReceipt && (
        <div className="p-3.5 rounded-xl border border-state-success-border bg-state-success-bg text-state-success text-xs space-y-1">
          <div className="font-bold flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            Immutable Compliance Audit Receipt Recorded
          </div>
          <p className="font-mono text-[11px] break-all">
            Receipt: {lastReceipt.receiptId} | Event: {lastReceipt.eventType} | Subject Hash: {lastReceipt.subjectHash.slice(0, 16)}...
          </p>
          {lastReceipt.affectedFirestoreLeads !== undefined && (
            <p className="text-[11px]">
              Records updated — Primary store: {lastReceipt.affectedFirestoreLeads}, Relational store: {lastReceipt.affectedSqlLeads ?? 0}
            </p>
          )}
        </div>
      )}

      {retentionMetrics && (
        <div className="p-3.5 rounded-xl border border-state-info-border bg-state-info-bg text-state-info text-xs space-y-1">
          <div className="font-bold">Retention Cleanup Completed</div>
          <p className="text-[11px]">
            Expired import jobs purged: {retentionMetrics.expiredImportJobsProcessed} ({retentionMetrics.importRowChunksDeleted} row chunks deleted) | Stale leads purged: {retentionMetrics.staleLeadsPurgedFirestore + retentionMetrics.staleLeadsPurgedSql}
          </p>
        </div>
      )}

      {/* Search Results & DSAR Action Bar */}
      {subjectHash && (
        <div className="space-y-4 p-4 rounded-xl border border-surface-200 bg-surface-50">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-200 pb-3">
            <div>
              <div className="text-xs font-bold text-surface-900">
                Matched Contact Records ({leads.length} lead{leads.length === 1 ? '' : 's'})
              </div>
              <div className="text-[11px] font-mono text-surface-500">
                Subject Fingerprint: {subjectHash.slice(0, 20)}...
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={actionBusy}
                onClick={() => {
                  void handleExport();
                }}
                className="text-xs gap-1"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={actionBusy || leads.length === 0}
                onClick={() => {
                  void handleOptOut();
                }}
                className="text-xs gap-1"
              >
                <MailX className="w-3.5 h-3.5" />
                Record Section 69 Opt-Out
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={actionBusy || leads.length === 0}
                onClick={() => setConfirmEraseOpen(true)}
                className="text-xs gap-1 border-state-error-border text-state-error"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Erase Personal Data
              </Button>
            </div>
          </div>

          {leads.length === 0 ? (
            <p className="text-xs text-surface-500">
              No active CRM lead records matched this contact identifier in your workspace.
            </p>
          ) : (
            <div className="space-y-2.5">
              {leads.map((lead) => (
                <div
                  key={`${lead.store}-${lead.id}`}
                  className="p-3 rounded-lg border border-surface-200 bg-surface-100/50 space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-surface-900">{lead.clientName}</div>
                      <div className="text-[11px] text-surface-600">{lead.clientContact}</div>
                      <div className="text-[10px] text-surface-500 mt-0.5">
                        Parcel: {lead.propertyId} | Basis: {lead.lawfulBasis} | Source: {lead.source} | Section 18: {lead.s18NoticeStatus} | Marketing: {lead.s69MarketingOptIn ? 'Opted In' : 'Opted Out'}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRectifyLeadId(lead.id);
                        setRectifyName(lead.clientName);
                        setRectifyContact(lead.clientContact);
                      }}
                      className="text-[11px] gap-1"
                    >
                      <UserCheck className="w-3 h-3" />
                      Rectify
                    </Button>
                  </div>

                  {rectifyLeadId === lead.id && (
                    <form
                      onSubmit={handleRectifySubmit}
                      className="pt-2 border-t border-surface-200 grid grid-cols-1 sm:grid-cols-3 gap-2 items-end"
                    >
                      <div>
                        <label htmlFor={`rectify-name-${lead.id}`} className="block text-[10px] font-medium text-surface-600 mb-1">
                          Corrected Name
                        </label>
                        <input
                          id={`rectify-name-${lead.id}`}
                          type="text"
                          value={rectifyName}
                          onChange={(e) => setRectifyName(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-surface-50 border border-border-control rounded-lg placeholder:text-fg-placeholder"
                        />
                      </div>
                      <div>
                        <label htmlFor={`rectify-contact-${lead.id}`} className="block text-[10px] font-medium text-surface-600 mb-1">
                          Corrected Contact
                        </label>
                        <input
                          id={`rectify-contact-${lead.id}`}
                          type="text"
                          value={rectifyContact}
                          onChange={(e) => setRectifyContact(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-surface-50 border border-border-control rounded-lg placeholder:text-fg-placeholder"
                        />
                      </div>
                      <div className="flex gap-1.5">
                        <Button type="submit" size="sm" disabled={actionBusy} className="text-xs bg-primary-600 hover:bg-primary-700">
                          Save
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setRectifyLeadId(null)}
                          className="text-xs"
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              ))}
            </div>
          )}

          {importAudits.length > 0 && (
            <div className="pt-2 border-t border-surface-200 space-y-1.5">
              <div className="text-[11px] font-semibold text-surface-700">
                Tenant CSV Import Retention Audit ({importAudits.length} job{importAudits.length === 1 ? '' : 's'})
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {importAudits.slice(0, 10).map((job) => (
                  <div
                    key={job.jobId}
                    className="text-[11px] text-surface-600 flex flex-wrap justify-between gap-2 px-2 py-1 rounded bg-surface-100/60"
                  >
                    <span className="font-mono">{job.fileName || job.jobId}</span>
                    <span>
                      Basis: {job.lawfulBasis || 'recorded'} | Retention: {job.rowsPurgedAt ? 'Purged' : job.retentionExpiresAt?.slice(0, 10) || 'Scheduled'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Recent Append-Only POPIA Compliance Audit Log */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-surface-800">
          Recent POPIA Compliance Audit Log ({auditEvents.length})
        </div>
        {auditEvents.length === 0 ? (
          <p className="text-[11px] text-surface-500">
            No POPIA consent or DSAR events recorded yet for this workspace.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
            {auditEvents.map((ev) => (
              <div
                key={ev.id}
                className="px-3 py-2 rounded-lg border border-surface-200 bg-surface-50 text-[11px] flex flex-wrap justify-between gap-2"
              >
                <span className="font-semibold text-surface-800">{ev.eventType}</span>
                <span className="font-mono text-surface-500">Hash: {ev.subjectHash.slice(0, 14)}...</span>
                <span className="text-surface-500">{ev.createdAt.slice(0, 19).replace('T', ' ')}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmEraseOpen}
        onOpenChange={setConfirmEraseOpen}
        title="Erase Personal Data Across All Stores?"
        description="This permanently removes all matching CRM lead records for this contact from both primary and relational databases. An immutable compliance audit receipt (without raw personal data) will be retained."
        confirmText="Confirm Erasure"
        variant="destructive"
        onConfirm={() => {
          void handleErase();
        }}
      />
    </div>
  );
};
