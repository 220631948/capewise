/**
 * ============================================================
 * FILE: src/lib/intake.ts
 * PURPOSE:
 *   Shared status vocabularies, priority category helpers, and DTO types for
 *   CapeWise pilot-interest leads and support ticket intake triage.
 *
 * RESPONSIBILITIES:
 *   - Define canonical lead statuses, ticket statuses, and notification statuses
 *   - Identify priority compliance/deletion ticket categories (account_deletion,
 *     popia_paia_request)
 *   - Provide pure type guards and shared record shapes for server routes,
 *     notification services, React admin views, and unit tests
 *
 * ARCHITECTURE ROLE:
 *   Framework-free shared utility module imported by server.ts,
 *   src/services/intake/IntakeNotificationService.ts,
 *   src/server/routes/adminIntakeRoutes.ts, and frontend intake/admin pages.
 *
 * KEY ELEMENTS:
 *   - INTAKE_LEAD_STATUSES, INTAKE_TICKET_STATUSES, INTAKE_NOTIFICATION_STATUSES
 *   - PRIORITY_SUPPORT_CATEGORIES, isPrioritySupportCategory
 *   - AdminIntakeLead, AdminIntakeTicket
 *
 * DEPENDENCIES:
 *   - ./supportTickets (SupportTicketCategory)
 *
 * DATA FLOW:
 *   Input: raw status/category strings or serialized Firestore intake documents
 *   Output: validated status unions and typed intake triage records
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to unify intake notification statuses and Super Admin
 *     triage queue contracts across backend and frontend.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of Express, Firebase, and React imports.
 *   - Never invent SLA claims, turnaround promises, or phone numbers in labels.
 * ============================================================
 */

import type { SupportTicketCategory } from './supportTickets';

export const INTAKE_LEAD_STATUSES = [
  'new',
  'contacted',
  'qualified',
  'closed',
] as const;

export type IntakeLeadStatus = (typeof INTAKE_LEAD_STATUSES)[number];

export const INTAKE_TICKET_STATUSES = [
  'open',
  'in_progress',
  'resolved',
  'closed',
] as const;

export type IntakeTicketStatus = (typeof INTAKE_TICKET_STATUSES)[number];

export const INTAKE_NOTIFICATION_STATUSES = [
  'sent',
  'queued',
  'degraded',
] as const;

export type IntakeNotificationStatus = (typeof INTAKE_NOTIFICATION_STATUSES)[number];

export const PRIORITY_SUPPORT_CATEGORIES = [
  'account_deletion',
  'popia_paia_request',
] as const;

export type PrioritySupportCategory = (typeof PRIORITY_SUPPORT_CATEGORIES)[number];

export function isIntakeLeadStatus(value: unknown): value is IntakeLeadStatus {
  return (
    typeof value === 'string' &&
    (INTAKE_LEAD_STATUSES as readonly string[]).includes(value)
  );
}

export function isIntakeTicketStatus(value: unknown): value is IntakeTicketStatus {
  return (
    typeof value === 'string' &&
    (INTAKE_TICKET_STATUSES as readonly string[]).includes(value)
  );
}

export function isIntakeNotificationStatus(
  value: unknown,
): value is IntakeNotificationStatus {
  return (
    typeof value === 'string' &&
    (INTAKE_NOTIFICATION_STATUSES as readonly string[]).includes(value)
  );
}

export function isPrioritySupportCategory(
  value: unknown,
): value is PrioritySupportCategory {
  return (
    typeof value === 'string' &&
    (PRIORITY_SUPPORT_CATEGORIES as readonly string[]).includes(value)
  );
}

export interface AdminIntakeLead {
  id: string;
  email: string;
  intent: string;
  source: string;
  erfNumber: string | null;
  suburb: string | null;
  note: string | null;
  status: IntakeLeadStatus;
  notificationStatus: IntakeNotificationStatus | null;
  notifiedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  updatedByUid: string | null;
}

export interface AdminIntakeTicket {
  id: string;
  referenceId: string;
  email: string;
  category: SupportTicketCategory | string;
  message: string;
  erfNumber: string | null;
  suburb: string | null;
  source: string;
  uid: string | null;
  status: IntakeTicketStatus;
  notificationStatus: IntakeNotificationStatus | null;
  notifiedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  updatedByUid: string | null;
}
