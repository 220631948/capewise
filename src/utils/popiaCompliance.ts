/**
 * ============================================================
 * FILE: src/utils/popiaCompliance.ts
 * PURPOSE:
 *   Canonical POPIA (Protection of Personal Information Act) metadata
 *   vocabularies and validation helpers shared across CRM property lead
 *   intake routes, database operations, and workspace UI forms.
 *
 * RESPONSIBILITIES:
 *   - Define allowed POPIA s12 lead source categories with display labels.
 *   - Define allowed POPIA s11/s12 lawful processing bases with display labels.
 *   - Provide runtime type guards and ISO timestamp validation helpers.
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript utility shared between server handlers
 *   (src/server/routes/propertyLeadsRoutes.ts), persistence (src/db/operations.ts),
 *   and React UI (src/components/workspace/PropertyWorkspacePanel.tsx).
 *
 * KEY ELEMENTS:
 *   - POPIA_LEAD_SOURCES, PopiaLeadSource, isValidPopiaLeadSource
 *   - POPIA_LAWFUL_BASES, PopiaLawfulBasis, isValidPopiaLawfulBasis
 *   - parseOptionalIsoTimestamp
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: Raw form or HTTP request values for source, lawfulBasis, timestamps.
 *   Output: Validated canonical POPIA enum values and display labels.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial POPIA s12/s18/s69 vocabulary for CRM lead intake.
 *
 * AI AGENT NOTES:
 *   - Keep pure and framework-free so both server and browser bundles can import it.
 * ============================================================
 */

export const POPIA_LEAD_SOURCES = [
  { value: 'direct_from_subject', label: 'Direct from data subject (s12(1))' },
  { value: 'referral_with_notice', label: 'Third-party referral with notice (s12(2))' },
  { value: 'public_record', label: 'Public deeds / municipal record (s12(2)(a))' },
  { value: 'agent_network', label: 'Mandated broker / agent network (s12(2)(b))' },
] as const;

export type PopiaLeadSource = (typeof POPIA_LEAD_SOURCES)[number]['value'];

export const POPIA_LAWFUL_BASES = [
  { value: 'consent', label: 'Data subject consent (s11(1)(a))' },
  { value: 'contract_pre_steps', label: 'Contract or pre-contractual inquiry (s11(1)(b))' },
  { value: 'legitimate_interest', label: 'Legitimate property transaction interest (s11(1)(f))' },
  { value: 'legal_obligation', label: 'Statutory / legal obligation (s11(1)(c))' },
] as const;

export type PopiaLawfulBasis = (typeof POPIA_LAWFUL_BASES)[number]['value'];

const VALID_SOURCES = new Set<string>(POPIA_LEAD_SOURCES.map((s) => s.value));
const VALID_LAWFUL_BASES = new Set<string>(POPIA_LAWFUL_BASES.map((b) => b.value));

export function isValidPopiaLeadSource(value: unknown): value is PopiaLeadSource {
  return typeof value === 'string' && VALID_SOURCES.has(value.trim());
}

export function isValidPopiaLawfulBasis(value: unknown): value is PopiaLawfulBasis {
  return typeof value === 'string' && VALID_LAWFUL_BASES.has(value.trim());
}

export function getPopiaLeadSourceLabel(value: string | null | undefined): string {
  if (!value) return 'Legacy (unspecified)';
  const found = POPIA_LEAD_SOURCES.find((item) => item.value === value);
  return found ? found.label : value;
}

export function getPopiaLawfulBasisLabel(value: string | null | undefined): string {
  if (!value) return 'Legacy (unspecified)';
  const found = POPIA_LAWFUL_BASES.find((item) => item.value === value);
  return found ? found.label : value;
}

/**
 * Validates an optional ISO-8601 timestamp string.
 * Returns null for empty/absent values, a normalized ISO string for valid dates,
 * or `undefined` when the supplied value is malformed.
 */
export function parseOptionalIsoTimestamp(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  return new Date(parsed).toISOString();
}
