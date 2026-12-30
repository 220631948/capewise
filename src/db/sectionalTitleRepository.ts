/**
 * ============================================================
 * FILE: src/db/sectionalTitleRepository.ts
 * PURPOSE:
 *   PostgreSQL repository for the `sectional_title` schema using Drizzle ORM.
 *   Replaces the legacy in-memory `SectionalTitleStore` with durable,
 *   tenant-isolated, transactional PostgreSQL persistence.
 *
 * RESPONSIBILITIES:
 *   - Enforce exact `tenant_id` filtering on all reads (deny-by-default;
 *     never expose the reserved `'system'` tenant to non-system callers)
 *   - Reject missing or `'system'` `tenant_id` on all writes (`TENANT_REQUIRED`)
 *   - Execute atomic scheme + section + EUA upserts inside a PostgreSQL
 *     transaction so deferred STA s32(1) triggers evaluate at COMMIT
 *   - Batch EUA lookups with `inArray` (zero N+1 queries) and apply bounded
 *     `LIMIT` clauses to every read query
 *
 * ARCHITECTURE ROLE:
 *   Data access layer consumed by `SectionalTitleService`,
 *   `SectionalTitleIngestService`, and Express routes in `server.ts`.
 *
 * KEY ELEMENTS:
 *   - ISectionalTitleRepository (injectable contract for Postgres & tests)
 *   - PostgresSectionalTitleRepository (Drizzle-backed implementation)
 *   - sectionalTitleRepository (singleton instance)
 *
 * DEPENDENCIES:
 *   - drizzle-orm (and, asc, eq, inArray, or, sql)
 *   - ./index (db)
 *   - ./sectionalTitleSchema
 *   - @/types/sectionalTitle
 *
 * DATA FLOW:
 *   Input: Tenant-scoped queries or POPIA-scrubbed ingestion records
 *   Output: Domain SectionalSchemeRecord / SectionalUnitRecord objects
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to eliminate in-memory SectionalTitleStore maps.
 * ============================================================
 */

import { and, asc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from './index';
import {
  sectionalTitleSchemes,
  sectionalTitleSections,
  sectionalTitleExclusiveUseAreas,
} from './sectionalTitleSchema';
import type {
  SectionalSchemeRecord,
  SectionalUnitRecord,
  ExclusiveUseAreaRecord,
  SchemeStatus,
  SectionUseType,
  EuaType,
  EuaStatutoryOrigin,
  ValuationSource,
} from '@/types/sectionalTitle';

const DEFAULT_MAX_SECTIONS_LIMIT = 500;

export interface TenantQueryOptions {
  allowSuperAdmin?: boolean;
}

export interface SchemeOwnershipRef {
  id: string;
  tenantId: string;
}

export interface ISectionalTitleRepository {
  getSchemeById(
    id: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null>;
  getSchemeByParentErf(
    parentErfId: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null>;
  getSchemeByNumber(
    schemeNumber: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null>;
  getSchemeOwnershipByNumber(schemeNumber: string): Promise<SchemeOwnershipRef | null>;
  getSchemeOwnershipByParentErf(parentErfId: string): Promise<SchemeOwnershipRef | null>;
  getSchemeOwnershipByIdempotencyKey(idempotencyKey: string): Promise<SchemeOwnershipRef | null>;
  getSectionsBySchemeId(
    schemeId: string,
    tenantId?: string,
    options?: TenantQueryOptions & { limit?: number; offset?: number },
  ): Promise<SectionalUnitRecord[]>;
  upsertSchemeWithSections(
    scheme: SectionalSchemeRecord,
    sections: SectionalUnitRecord[],
    idempotencyKey?: string,
  ): Promise<{ schemeId: string }>;
  deleteScheme(id: string, tenantId: string): Promise<boolean>;
}

function toIsoString(value: Date | string | null | undefined): string {
  if (!value) return new Date().toISOString();
  return value instanceof Date ? value.toISOString() : String(value);
}

function toNumber(value: string | number | null | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toNullableNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function mapSchemeRow(row: typeof sectionalTitleSchemes.$inferSelect): SectionalSchemeRecord {
  return {
    id: row.id,
    schemeNumber: row.schemeNumber,
    name: row.name,
    parentErfId: row.parentErfId,
    totalSections: row.totalSections,
    totalFloorAreaSqm: toNumber(row.totalFloorAreaSqm),
    registrationDate: String(row.registrationDate),
    status: row.status as SchemeStatus,
    staS32_4AlteredQuota: Boolean(row.staS32_4AlteredQuota),
    tenantId: row.tenantId,
    provenance: row.provenance,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function mapEuaRow(row: typeof sectionalTitleExclusiveUseAreas.$inferSelect): ExclusiveUseAreaRecord {
  const origin: EuaStatutoryOrigin =
    row.statutoryOrigin === 'NOTARIAL_DEED_OF_CESSION'
      ? 'NOTARIAL_DEED_OF_CESSION'
      : 'BODY_CORPORATE_RULE_UNRECORDED';
  return {
    id: row.id,
    sectionId: row.sectionId,
    euaType: row.euaType as EuaType,
    euaIdentifier: row.euaIdentifier,
    floorAreaM2: toNullableNumber(row.floorAreaM2),
    statutoryOrigin: origin,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function mapSectionRow(
  row: typeof sectionalTitleSections.$inferSelect,
  euas: ExclusiveUseAreaRecord[],
): SectionalUnitRecord {
  const valuation = toNullableNumber(row.valuationZar);
  return {
    id: row.id,
    schemeId: row.schemeId,
    sectionNumber: row.sectionNumber,
    doorNumber: row.doorNumber ?? null,
    floorAreaM2: toNumber(row.floorAreaM2),
    participationQuota: toNumber(row.participationQuota),
    floorLevel: row.floorLevel ?? null,
    useType: row.useType as SectionUseType,
    valuationZar: valuation,
    municipalValuationZar: valuation,
    municipalRollYear: row.municipalRollYear ?? null,
    valuationSource: (row.valuationSource as ValuationSource | null) ?? null,
    exclusiveUseAreas: euas,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

export class PostgresSectionalTitleRepository implements ISectionalTitleRepository {
  constructor(private readonly database = db) {}

  private assertWritableTenant(tenantId?: string): string {
    const cleanTenant = (tenantId ?? '').trim();
    if (!cleanTenant || cleanTenant === 'system') {
      const err = new Error(
        'Sectional title writes require a valid tenantId: the reserved "system" tenant cannot own schemes',
      );
      (err as Error & { code?: string }).code = 'TENANT_REQUIRED';
      throw err;
    }
    return cleanTenant;
  }

  private resolveTenantFilter(tenantId?: string, options?: TenantQueryOptions) {
    const cleanTenant = (tenantId ?? '').trim();
    if (cleanTenant) {
      return eq(sectionalTitleSchemes.tenantId, cleanTenant);
    }
    if (options?.allowSuperAdmin) {
      // Even super_admin reads exclude synthetic 'system' rows unless explicitly queried
      return ne(sectionalTitleSchemes.tenantId, 'system');
    }
    return null;
  }

  public async getSchemeById(
    id: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    const cleanId = (id ?? '').trim();
    if (!cleanId) return null;
    const tenantFilter = this.resolveTenantFilter(tenantId, options);
    if (!tenantFilter) return null;

    const rows = await this.database
      .select()
      .from(sectionalTitleSchemes)
      .where(and(eq(sectionalTitleSchemes.id, cleanId), tenantFilter))
      .limit(1);

    return rows[0] ? mapSchemeRow(rows[0]) : null;
  }

  public async getSchemeByParentErf(
    parentErfId: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    const cleanErf = (parentErfId ?? '').trim().toUpperCase();
    if (!cleanErf) return null;
    const tenantFilter = this.resolveTenantFilter(tenantId, options);
    if (!tenantFilter) return null;

    const rows = await this.database
      .select()
      .from(sectionalTitleSchemes)
      .where(
        and(
          tenantFilter,
          or(
            sql`UPPER(${sectionalTitleSchemes.parentErfId}) = ${cleanErf}`,
            sql`UPPER(COALESCE(${sectionalTitleSchemes.metadata}->>'sg26Code', '')) = ${cleanErf}`,
            sql`UPPER(COALESCE(${sectionalTitleSchemes.metadata}->>'sg21Code', '')) = ${cleanErf}`,
          ),
        ),
      )
      .limit(1);

    return rows[0] ? mapSchemeRow(rows[0]) : null;
  }

  public async getSchemeByNumber(
    schemeNumber: string,
    tenantId?: string,
    options?: TenantQueryOptions,
  ): Promise<SectionalSchemeRecord | null> {
    const cleanNumber = (schemeNumber ?? '').trim().toUpperCase();
    if (!cleanNumber) return null;
    const tenantFilter = this.resolveTenantFilter(tenantId, options);
    if (!tenantFilter) return null;

    const rows = await this.database
      .select()
      .from(sectionalTitleSchemes)
      .where(and(sql`UPPER(${sectionalTitleSchemes.schemeNumber}) = ${cleanNumber}`, tenantFilter))
      .limit(1);

    return rows[0] ? mapSchemeRow(rows[0]) : null;
  }

  public async getSchemeOwnershipByNumber(schemeNumber: string): Promise<SchemeOwnershipRef | null> {
    const cleanNumber = (schemeNumber ?? '').trim().toUpperCase();
    if (!cleanNumber) return null;

    const rows = await this.database
      .select({ id: sectionalTitleSchemes.id, tenantId: sectionalTitleSchemes.tenantId })
      .from(sectionalTitleSchemes)
      .where(sql`UPPER(${sectionalTitleSchemes.schemeNumber}) = ${cleanNumber}`)
      .limit(1);

    return rows[0] ?? null;
  }

  public async getSchemeOwnershipByParentErf(parentErfId: string): Promise<SchemeOwnershipRef | null> {
    const cleanErf = (parentErfId ?? '').trim().toUpperCase();
    if (!cleanErf) return null;

    const rows = await this.database
      .select({ id: sectionalTitleSchemes.id, tenantId: sectionalTitleSchemes.tenantId })
      .from(sectionalTitleSchemes)
      .where(
        or(
          sql`UPPER(${sectionalTitleSchemes.parentErfId}) = ${cleanErf}`,
          sql`UPPER(COALESCE(${sectionalTitleSchemes.metadata}->>'sg26Code', '')) = ${cleanErf}`,
          sql`UPPER(COALESCE(${sectionalTitleSchemes.metadata}->>'sg21Code', '')) = ${cleanErf}`,
        ),
      )
      .limit(1);

    return rows[0] ?? null;
  }

  public async getSchemeOwnershipByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<SchemeOwnershipRef | null> {
    const cleanKey = (idempotencyKey ?? '').trim();
    if (!cleanKey) return null;

    const rows = await this.database
      .select({ id: sectionalTitleSchemes.id, tenantId: sectionalTitleSchemes.tenantId })
      .from(sectionalTitleSchemes)
      .where(eq(sectionalTitleSchemes.idempotencyKey, cleanKey))
      .limit(1);

    return rows[0] ?? null;
  }

  public async getSectionsBySchemeId(
    schemeId: string,
    tenantId?: string,
    options?: TenantQueryOptions & { limit?: number; offset?: number },
  ): Promise<SectionalUnitRecord[]> {
    const cleanSchemeId = (schemeId ?? '').trim();
    if (!cleanSchemeId) return [];

    const cleanTenant = (tenantId ?? '').trim();
    const tenantCondition = cleanTenant
      ? eq(sectionalTitleSections.tenantId, cleanTenant)
      : options?.allowSuperAdmin
        ? ne(sectionalTitleSections.tenantId, 'system')
        : null;

    if (!tenantCondition) return [];

    const boundedLimit = Math.min(
      Math.max(1, options?.limit ?? DEFAULT_MAX_SECTIONS_LIMIT),
      DEFAULT_MAX_SECTIONS_LIMIT,
    );
    const boundedOffset = Math.max(0, options?.offset ?? 0);

    const sectionRows = await this.database
      .select()
      .from(sectionalTitleSections)
      .where(and(eq(sectionalTitleSections.schemeId, cleanSchemeId), tenantCondition))
      .orderBy(asc(sectionalTitleSections.sectionNumber))
      .limit(boundedLimit)
      .offset(boundedOffset);

    if (sectionRows.length === 0) return [];

    // Single batched query for all EUAs across fetched sections (no N+1)
    const sectionIds = sectionRows.map((s) => s.id);
    const euaRows = await this.database
      .select()
      .from(sectionalTitleExclusiveUseAreas)
      .where(inArray(sectionalTitleExclusiveUseAreas.sectionId, sectionIds))
      .limit(sectionIds.length * 20);

    const euasBySectionId = new Map<string, ExclusiveUseAreaRecord[]>();
    for (const row of euaRows) {
      const mapped = mapEuaRow(row);
      const list = euasBySectionId.get(mapped.sectionId);
      if (list) {
        list.push(mapped);
      } else {
        euasBySectionId.set(mapped.sectionId, [mapped]);
      }
    }

    return sectionRows.map((row) => mapSectionRow(row, euasBySectionId.get(row.id) ?? []));
  }

  public async upsertSchemeWithSections(
    scheme: SectionalSchemeRecord,
    sections: SectionalUnitRecord[],
    idempotencyKey?: string,
  ): Promise<{ schemeId: string }> {
    const validTenant = this.assertWritableTenant(scheme.tenantId);

    const now = new Date();
    const cleanKey = idempotencyKey?.trim() || null;

    return this.database.transaction(async (tx) => {
      const [persistedScheme] = await tx
        .insert(sectionalTitleSchemes)
        .values({
          id: scheme.id,
          schemeNumber: scheme.schemeNumber.trim(),
          name: scheme.name.trim(),
          parentErfId: scheme.parentErfId.trim(),
          totalSections: scheme.totalSections,
          totalFloorAreaSqm: scheme.totalFloorAreaSqm.toFixed(2),
          registrationDate: scheme.registrationDate,
          status: scheme.status,
          staS32_4AlteredQuota: Boolean(scheme.staS32_4AlteredQuota),
          idempotencyKey: cleanKey,
          provenance: scheme.provenance || 'DEEDS_OFFICE_OFFICIAL',
          tenantId: validTenant,
          metadata: scheme.metadata ?? {},
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: sectionalTitleSchemes.id,
          set: {
            schemeNumber: scheme.schemeNumber.trim(),
            name: scheme.name.trim(),
            parentErfId: scheme.parentErfId.trim(),
            totalSections: scheme.totalSections,
            totalFloorAreaSqm: scheme.totalFloorAreaSqm.toFixed(2),
            registrationDate: scheme.registrationDate,
            status: scheme.status,
            staS32_4AlteredQuota: Boolean(scheme.staS32_4AlteredQuota),
            idempotencyKey: cleanKey,
            provenance: scheme.provenance || 'DEEDS_OFFICE_OFFICIAL',
            metadata: scheme.metadata ?? {},
            updatedAt: now,
          },
        })
        .returning({ id: sectionalTitleSchemes.id });

      const schemeId = persistedScheme.id;

      // Atomically replace sections (ON DELETE CASCADE removes stale EUAs)
      // Deferred constraint trigger trg_validate_scheme_pq evaluates at COMMIT.
      await tx
        .delete(sectionalTitleSections)
        .where(
          and(
            eq(sectionalTitleSections.schemeId, schemeId),
            eq(sectionalTitleSections.tenantId, validTenant),
          ),
        );

      if (sections.length > 0) {
        const insertedSections = await tx
          .insert(sectionalTitleSections)
          .values(
            sections.map((sec) => ({
              schemeId,
              sectionNumber: sec.sectionNumber,
              doorNumber: sec.doorNumber ?? null,
              floorAreaM2: sec.floorAreaM2.toFixed(2),
              participationQuota: sec.participationQuota.toFixed(4),
              floorLevel: sec.floorLevel ?? null,
              useType: sec.useType,
              valuationZar:
                sec.valuationZar !== null && sec.valuationZar !== undefined
                  ? sec.valuationZar.toFixed(2)
                  : null,
              municipalRollYear: sec.municipalRollYear ?? null,
              valuationSource: sec.valuationSource ?? null,
              tenantId: validTenant,
              metadata: sec.metadata ?? {},
              createdAt: now,
              updatedAt: now,
            })),
          )
          .returning({
            id: sectionalTitleSections.id,
            sectionNumber: sectionalTitleSections.sectionNumber,
          });

        const sectionIdByNumber = new Map<number, string>();
        for (const inserted of insertedSections) {
          sectionIdByNumber.set(inserted.sectionNumber, inserted.id);
        }

        const euaValues: Array<typeof sectionalTitleExclusiveUseAreas.$inferInsert> = [];
        for (const sec of sections) {
          const persistedSectionId = sectionIdByNumber.get(sec.sectionNumber);
          if (!persistedSectionId) continue;
          for (const eua of sec.exclusiveUseAreas ?? []) {
            euaValues.push({
              sectionId: persistedSectionId,
              euaType: eua.euaType,
              euaIdentifier: eua.euaIdentifier,
              floorAreaM2:
                eua.floorAreaM2 !== null && eua.floorAreaM2 !== undefined
                  ? eua.floorAreaM2.toFixed(2)
                  : null,
              statutoryOrigin: eua.statutoryOrigin ?? 'BODY_CORPORATE_RULE_UNRECORDED',
              metadata: eua.metadata ?? {},
              createdAt: now,
              updatedAt: now,
            });
          }
        }

        if (euaValues.length > 0) {
          await tx.insert(sectionalTitleExclusiveUseAreas).values(euaValues);
        }
      }

      return { schemeId };
    });
  }

  public async deleteScheme(id: string, tenantId: string): Promise<boolean> {
    const validTenant = this.assertWritableTenant(tenantId);
    const deleted = await this.database
      .delete(sectionalTitleSchemes)
      .where(and(eq(sectionalTitleSchemes.id, id), eq(sectionalTitleSchemes.tenantId, validTenant)))
      .returning({ id: sectionalTitleSchemes.id });

    return deleted.length > 0;
  }
}

export const sectionalTitleRepository = new PostgresSectionalTitleRepository();
