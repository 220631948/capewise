/**
 * ============================================================
 * FILE: src/components/admin/IntakeTriagePanel.tsx
 * PURPOSE:
 *   Super Admin triage queue for incoming support tickets (including
 *   stalled checkout enquiries, account_deletion, and popia_paia_request
 *   submissions) and pilot_interest leads.
 *
 * RESPONSIBILITIES:
 *   - Fetch live tickets and leads from /api/admin/intake/tickets and
 *     /api/admin/intake/leads via fetchWithAuthRetry
 *   - Highlight priority compliance/deletion tickets (account_deletion,
 *     popia_paia_request)
 *   - Provide live status and category filtering without fabricated rows
 *   - Persist in-place status updates via PATCH /api/admin/intake/*
 *   - Surface explicit loading, empty, and error states with retry
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside src/pages/app/SuperAdminDashboard.tsx; renders nothing
 *   for non-super-admin viewers (defense in depth alongside server RBAC).
 *
 * KEY ELEMENTS:
 *   - IntakeTriagePanel (named React.FC export)
 *   - Support Tickets and Pilot Leads triage tabs
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/contexts/useProfile (useProfile)
 *   - @/components/ui/Table (Table, TableHead)
 *   - @/components/ui/InlineAlert (InlineAlert)
 *   - @/components/ui/useToast (useToast)
 *   - @/lib/intake (status constants, guards, DTO types)
 *   - @/lib/supportTickets (SUPPORT_CATEGORY_OPTIONS)
 *
 * DATA FLOW:
 *   Input: Super-admin session via useProfile + live API responses
 *   Output: Filtered triage tables and PATCH status mutations
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to surface unread pilot_interest and support_tickets
 *     collections in the Super Admin dashboard.
 *
 * AI AGENT NOTES:
 *   - Use semantic design tokens only (bg-elevated, border-border-default,
 *     state-*, primary-*, focus-ring). Never use surface-950 or raw palettes.
 *   - Never fabricate demo rows when the backend returns empty or errors.
 * ============================================================
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  Inbox,
  RefreshCw,
  ShieldAlert,
  Mail,
  MessageSquare,
  CheckCircle2,
  Clock,
  AlertTriangle,
} from 'lucide-react';
import { Table, TableHead } from '@/components/ui/Table';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { useToast } from '@/components/ui/useToast';
import { useProfile } from '@/contexts/useProfile';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import {
  INTAKE_LEAD_STATUSES,
  INTAKE_TICKET_STATUSES,
  isPrioritySupportCategory,
  type AdminIntakeLead,
  type AdminIntakeTicket,
  type IntakeLeadStatus,
  type IntakeNotificationStatus,
  type IntakeTicketStatus,
} from '@/lib/intake';
import { SUPPORT_CATEGORY_OPTIONS } from '@/lib/supportTickets';

type ActiveTab = 'tickets' | 'leads';

interface TicketCounts {
  total: number;
  open: number;
  in_progress: number;
  resolved: number;
  closed: number;
  priorityOpen: number;
}

interface LeadCounts {
  total: number;
  new: number;
  contacted: number;
  qualified: number;
  closed: number;
}

const TICKET_STATUS_LABELS: Record<IntakeTicketStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

const LEAD_STATUS_LABELS: Record<IntakeLeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  closed: 'Closed',
};

const LEAD_INTENT_LABELS: Record<string, string> = {
  single_dossier: 'Single dossier',
  team_workspace: 'Team workspace',
  general: 'General enquiry',
};

function formatTimestamp(iso: string | null): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleString();
}

function getCategoryLabel(category: string): string {
  const found = SUPPORT_CATEGORY_OPTIONS.find((opt) => opt.value === category);
  return found ? found.label : category;
}

function getNotificationBadgeClass(status: IntakeNotificationStatus | null): string {
  if (status === 'sent') {
    return 'bg-state-success-bg text-state-success border-state-success-border';
  }
  if (status === 'queued') {
    return 'bg-state-info-bg text-state-info border-state-info-border';
  }
  if (status === 'degraded') {
    return 'bg-state-warning-bg text-state-warning border-state-warning-border';
  }
  return 'bg-muted text-fg-secondary border-border-default';
}

function getNotificationLabel(status: IntakeNotificationStatus | null): string {
  if (status === 'sent') return 'Email sent';
  if (status === 'queued') return 'Email queued';
  if (status === 'degraded') return 'Mail degraded';
  return 'Not recorded';
}

export const IntakeTriagePanel: React.FC = () => {
  const { isSuperAdmin } = useProfile();
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState<ActiveTab>('tickets');
  const [ticketStatusFilter, setTicketStatusFilter] = useState<string>('open');
  const [ticketCategoryFilter, setTicketCategoryFilter] = useState<string>('all');
  const [leadStatusFilter, setLeadStatusFilter] = useState<string>('new');

  const [tickets, setTickets] = useState<AdminIntakeTicket[]>([]);
  const [ticketCounts, setTicketCounts] = useState<TicketCounts>({
    total: 0,
    open: 0,
    in_progress: 0,
    resolved: 0,
    closed: 0,
    priorityOpen: 0,
  });

  const [leads, setLeads] = useState<AdminIntakeLead[]>([]);
  const [leadCounts, setLeadCounts] = useState<LeadCounts>({
    total: 0,
    new: 0,
    contacted: 0,
    qualified: 0,
    closed: 0,
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadIntakeData = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    setError(null);

    try {
      const ticketParams = new URLSearchParams();
      if (ticketStatusFilter && ticketStatusFilter !== 'all') {
        ticketParams.set('status', ticketStatusFilter);
      }
      if (ticketCategoryFilter && ticketCategoryFilter !== 'all') {
        ticketParams.set('category', ticketCategoryFilter);
      }

      const leadParams = new URLSearchParams();
      if (leadStatusFilter && leadStatusFilter !== 'all') {
        leadParams.set('status', leadStatusFilter);
      }

      const ticketUrl = `/api/admin/intake/tickets${ticketParams.toString() ? `?${ticketParams.toString()}` : ''}`;
      const leadUrl = `/api/admin/intake/leads${leadParams.toString() ? `?${leadParams.toString()}` : ''}`;

      const [ticketsRes, leadsRes] = await Promise.all([
        fetchWithAuthRetry(ticketUrl),
        fetchWithAuthRetry(leadUrl),
      ]);

      const [ticketsPayload, leadsPayload] = await Promise.all([
        ticketsRes.json().catch(() => ({})),
        leadsRes.json().catch(() => ({})),
      ]);

      if (!ticketsRes.ok) {
        throw new Error(ticketsPayload?.error || 'Could not load support tickets.');
      }
      if (!leadsRes.ok) {
        throw new Error(leadsPayload?.error || 'Could not load pilot leads.');
      }

      setTickets(Array.isArray(ticketsPayload.tickets) ? ticketsPayload.tickets : []);
      if (ticketsPayload.counts) {
        setTicketCounts(ticketsPayload.counts);
      }

      setLeads(Array.isArray(leadsPayload.leads) ? leadsPayload.leads : []);
      if (leadsPayload.counts) {
        setLeadCounts(leadsPayload.counts);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not load intake triage queue.';
      setError(msg);
      setTickets([]);
      setLeads([]);
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, ticketStatusFilter, ticketCategoryFilter, leadStatusFilter]);

  useEffect(() => {
    void loadIntakeData();
  }, [loadIntakeData]);

  const handleUpdateTicketStatus = async (
    ticketId: string,
    nextStatus: IntakeTicketStatus,
  ) => {
    setUpdatingId(`ticket:${ticketId}`);
    setError(null);
    try {
      const res = await fetchWithAuthRetry(
        `/api/admin/intake/tickets/${encodeURIComponent(ticketId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not update ticket status.');
      }

      toast({
        title: 'Ticket status updated',
        description: `Ticket ${ticketId} marked as ${TICKET_STATUS_LABELS[nextStatus]}.`,
      });
      await loadIntakeData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not update ticket status.';
      setError(msg);
      toast({
        title: 'Status update failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setUpdatingId(null);
    }
  };

  const handleUpdateLeadStatus = async (
    leadId: string,
    nextStatus: IntakeLeadStatus,
  ) => {
    setUpdatingId(`lead:${leadId}`);
    setError(null);
    try {
      const res = await fetchWithAuthRetry(
        `/api/admin/intake/leads/${encodeURIComponent(leadId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not update lead status.');
      }

      toast({
        title: 'Lead status updated',
        description: `Lead ${leadId} marked as ${LEAD_STATUS_LABELS[nextStatus]}.`,
      });
      await loadIntakeData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not update lead status.';
      setError(msg);
      toast({
        title: 'Status update failed',
        description: msg,
        variant: 'destructive',
      });
    } finally {
      setUpdatingId(null);
    }
  };

  if (!isSuperAdmin) {
    return null;
  }

  return (
    <section
      aria-labelledby="intake-triage-heading"
      className="p-5 rounded-xl bg-elevated border border-border-default shadow-sm space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border-default">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Inbox className="w-4.5 h-4.5 text-primary-500" aria-hidden="true" />
            <h2 id="intake-triage-heading" className="font-semibold text-base text-fg-primary">
              Buyer Intake &amp; Support Triage Queue
            </h2>
            {ticketCounts.priorityOpen > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-state-error-bg text-state-error border border-state-error-border">
                <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                {ticketCounts.priorityOpen} priority deletion/POPIA
              </span>
            )}
          </div>
          <p className="text-xs text-surface-500">
            Live support tickets and pilot requests with confirmation email status and in-place triage.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadIntakeData()}
          disabled={loading}
          title="Refresh intake triage queue"
          aria-label="Refresh intake triage queue"
          className="inline-flex min-h-[36px] items-center gap-1.5 px-3 py-1.5 rounded-lg bg-elevated border border-border-default text-xs font-semibold text-fg-secondary hover:text-fg-primary hover:bg-muted cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Queue</span>
        </button>
      </div>

      {/* Tabs and Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-border-default bg-muted/40 p-1 gap-1" role="tablist" aria-label="Intake queues">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'tickets'}
            onClick={() => setActiveTab('tickets')}
            className={`inline-flex min-h-[36px] items-center gap-2 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
              activeTab === 'tickets'
                ? 'bg-elevated text-fg-primary shadow-xs border border-border-default'
                : 'text-fg-secondary hover:text-fg-primary'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Support Tickets</span>
            <span className="px-1.5 py-0.5 rounded font-mono text-[11px] bg-primary-500/10 text-primary-600 dark:text-primary-400">
              {ticketCounts.open} open
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'leads'}
            onClick={() => setActiveTab('leads')}
            className={`inline-flex min-h-[36px] items-center gap-2 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
              activeTab === 'leads'
                ? 'bg-elevated text-fg-primary shadow-xs border border-border-default'
                : 'text-fg-secondary hover:text-fg-primary'
            }`}
          >
            <Mail className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Pilot Leads</span>
            <span className="px-1.5 py-0.5 rounded font-mono text-[11px] bg-primary-500/10 text-primary-600 dark:text-primary-400">
              {leadCounts.new} new
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'tickets' ? (
            <>
              <label className="flex items-center gap-1.5 text-xs text-fg-secondary">
                <span>Status</span>
                <select
                  aria-label="Filter support tickets by status"
                  value={ticketStatusFilter}
                  onChange={(e) => setTicketStatusFilter(e.target.value)}
                  className="min-h-[36px] rounded-md border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  <option value="all">All ({ticketCounts.total})</option>
                  {INTAKE_TICKET_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {TICKET_STATUS_LABELS[st]} ({ticketCounts[st]})
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-xs text-fg-secondary">
                <span>Category</span>
                <select
                  aria-label="Filter support tickets by category"
                  value={ticketCategoryFilter}
                  onChange={(e) => setTicketCategoryFilter(e.target.value)}
                  className="min-h-[36px] rounded-md border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  <option value="all">All categories</option>
                  {SUPPORT_CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <label className="flex items-center gap-1.5 text-xs text-fg-secondary">
              <span>Status</span>
              <select
                aria-label="Filter pilot leads by status"
                value={leadStatusFilter}
                onChange={(e) => setLeadStatusFilter(e.target.value)}
                className="min-h-[36px] rounded-md border border-border-control bg-elevated px-2.5 text-xs text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <option value="all">All ({leadCounts.total})</option>
                {INTAKE_LEAD_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {LEAD_STATUS_LABELS[st]} ({leadCounts[st]})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>

      {error && (
        <InlineAlert variant="error" title="Could not load intake queue">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadIntakeData()}
              className="inline-flex min-h-[28px] items-center px-2.5 py-1 rounded border border-state-error-border bg-elevated text-xs font-semibold text-state-error hover:bg-muted cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              Retry
            </button>
          </div>
        </InlineAlert>
      )}

      {activeTab === 'tickets' ? (
        <Table
          caption="Support tickets triage queue showing reference ID, category, requester, message, notification status, and triage status."
          className="text-left text-xs tabular-nums text-fg-secondary"
        >
          <thead className="bg-elevated/40 text-[11px] font-mono text-surface-500 uppercase tracking-wider border-b border-border-default">
            <tr>
              <TableHead className="py-2.5 px-3">Reference &amp; Category</TableHead>
              <TableHead className="py-2.5 px-3">Requester &amp; Message</TableHead>
              <TableHead className="py-2.5 px-3">Delivery</TableHead>
              <TableHead className="py-2.5 px-3">Submitted</TableHead>
              <TableHead className="py-2.5 px-3">Status</TableHead>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {loading ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-surface-500">
                  <span role="status">Loading support tickets…</span>
                </td>
              </tr>
            ) : tickets.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-surface-500">
                  No support tickets match the current filter.
                </td>
              </tr>
            ) : (
              tickets.map((ticket) => {
                const isPriority = isPrioritySupportCategory(ticket.category);
                const isSaving = updatingId === `ticket:${ticket.id}`;
                return (
                  <tr
                    key={ticket.id}
                    className={`transition-colors hover:bg-muted/20 ${
                      isPriority ? 'bg-state-error-bg/20 border-l-4 border-l-state-error' : ''
                    }`}
                  >
                    <td className="py-3 px-3 align-top space-y-1">
                      <div className="font-mono text-[11px] font-semibold text-fg-primary break-all">
                        {ticket.referenceId}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold ${
                            isPriority
                              ? 'bg-state-error-bg text-state-error border-state-error-border'
                              : 'bg-muted text-fg-secondary border-border-default'
                          }`}
                        >
                          {isPriority && <AlertTriangle className="w-3 h-3" aria-hidden="true" />}
                          {getCategoryLabel(ticket.category)}
                        </span>
                      </div>
                      {(ticket.erfNumber || ticket.suburb) && (
                        <div className="text-[11px] text-surface-500">
                          {[ticket.erfNumber ? `Erf ${ticket.erfNumber}` : null, ticket.suburb]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 align-top max-w-md space-y-1">
                      <div className="font-medium text-fg-primary break-all">
                        {ticket.email}
                      </div>
                      <p className="text-xs text-fg-secondary whitespace-normal break-words">
                        {ticket.message}
                      </p>
                      <div className="text-[11px] text-surface-500">
                        Source: {ticket.source}
                        {ticket.uid ? ` · UID: ${ticket.uid}` : ' · Guest'}
                      </div>
                    </td>

                    <td className="py-3 px-3 align-top">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${getNotificationBadgeClass(
                          ticket.notificationStatus,
                        )}`}
                      >
                        {ticket.notificationStatus === 'sent' ? (
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <Clock className="w-3 h-3" aria-hidden="true" />
                        )}
                        {getNotificationLabel(ticket.notificationStatus)}
                      </span>
                    </td>

                    <td className="py-3 px-3 align-top whitespace-nowrap text-[11px] text-surface-500">
                      <div>{formatTimestamp(ticket.createdAt)}</div>
                      {ticket.updatedAt && (
                        <div className="text-[11px] text-surface-500 mt-0.5">
                          Updated {formatTimestamp(ticket.updatedAt)}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 align-top">
                      <select
                        aria-label={`Update status for support ticket ${ticket.referenceId}`}
                        value={ticket.status}
                        disabled={isSaving}
                        onChange={(e) =>
                          void handleUpdateTicketStatus(
                            ticket.id,
                            e.target.value as IntakeTicketStatus,
                          )
                        }
                        className="min-h-[36px] rounded-md border border-border-control bg-elevated px-2.5 text-xs font-medium text-fg-primary disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                      >
                        {INTAKE_TICKET_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {TICKET_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </Table>
      ) : (
        <Table
          caption="Pilot interest leads triage queue showing lead ID, intent, requester, parcel details, notification status, and triage status."
          className="text-left text-xs tabular-nums text-fg-secondary"
        >
          <thead className="bg-elevated/40 text-[11px] font-mono text-surface-500 uppercase tracking-wider border-b border-border-default">
            <tr>
              <TableHead className="py-2.5 px-3">Lead ID &amp; Intent</TableHead>
              <TableHead className="py-2.5 px-3">Requester &amp; Notes</TableHead>
              <TableHead className="py-2.5 px-3">Delivery</TableHead>
              <TableHead className="py-2.5 px-3">Submitted</TableHead>
              <TableHead className="py-2.5 px-3">Status</TableHead>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {loading ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-surface-500">
                  <span role="status">Loading pilot leads…</span>
                </td>
              </tr>
            ) : leads.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-surface-500">
                  No pilot leads match the current filter.
                </td>
              </tr>
            ) : (
              leads.map((lead) => {
                const isSaving = updatingId === `lead:${lead.id}`;
                return (
                  <tr key={lead.id} className="transition-colors hover:bg-muted/20">
                    <td className="py-3 px-3 align-top space-y-1">
                      <div className="font-mono text-[11px] font-semibold text-fg-primary break-all">
                        {lead.id}
                      </div>
                      <span className="inline-flex items-center px-2 py-0.5 rounded border border-border-default bg-muted text-[11px] font-medium text-fg-secondary">
                        {LEAD_INTENT_LABELS[lead.intent] ?? lead.intent}
                      </span>
                      {(lead.erfNumber || lead.suburb) && (
                        <div className="text-[11px] text-surface-500">
                          {[lead.erfNumber ? `Erf ${lead.erfNumber}` : null, lead.suburb]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 align-top max-w-md space-y-1">
                      <div className="font-medium text-fg-primary break-all">
                        {lead.email}
                      </div>
                      {lead.note && (
                        <p className="text-xs text-fg-secondary whitespace-normal break-words">
                          {lead.note}
                        </p>
                      )}
                      <div className="text-[11px] text-surface-500">
                        Source: {lead.source}
                      </div>
                    </td>

                    <td className="py-3 px-3 align-top">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${getNotificationBadgeClass(
                          lead.notificationStatus,
                        )}`}
                      >
                        {lead.notificationStatus === 'sent' ? (
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <Clock className="w-3 h-3" aria-hidden="true" />
                        )}
                        {getNotificationLabel(lead.notificationStatus)}
                      </span>
                    </td>

                    <td className="py-3 px-3 align-top whitespace-nowrap text-[11px] text-surface-500">
                      <div>{formatTimestamp(lead.createdAt)}</div>
                      {lead.updatedAt && (
                        <div className="text-[11px] text-surface-500 mt-0.5">
                          Updated {formatTimestamp(lead.updatedAt)}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 align-top">
                      <select
                        aria-label={`Update status for pilot lead ${lead.id}`}
                        value={lead.status}
                        disabled={isSaving}
                        onChange={(e) =>
                          void handleUpdateLeadStatus(
                            lead.id,
                            e.target.value as IntakeLeadStatus,
                          )
                        }
                        className="min-h-[36px] rounded-md border border-border-control bg-elevated px-2.5 text-xs font-medium text-fg-primary disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                      >
                        {INTAKE_LEAD_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {LEAD_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </Table>
      )}
    </section>
  );
};
