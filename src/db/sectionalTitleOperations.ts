/**
 * ============================================================
 * FILE: src/db/sectionalTitleOperations.ts
 * PURPOSE:
 *   PostgreSQL persistence adapter for Sectional Title schemes, sections,
 *   and Exclusive Use Areas backed by Drizzle ORM (src/db/index.ts) and
 *   src/db/sectionalTitleSchema.ts.
 *
 * RESPONSIBILITIES:
 *   - Gate SQL execution behind cached SQL_HOST health check (isReady)
 *   - Enforce strict tenant_id isolation on all reads and writes
 *   - Transactionally upsert schemes, replace sections, and persist per-EUA
 *     statutoryOrigin (NOTARIAL_DEED_OF_CESSION | BODY_CORPORATE_RULE_UNRECORDED)
 *   - Support lookup by scheme ID, parent erf (including metadata sg26/sg21),
 *     scheme number, and idempotency key with bounded LIMITs
 *
 * ARCHITECTURE ROLE:
 *   Database operations module inside src/db/ consumed by SectionalTitleStore
 *   so ingested sectional title schemes survive server restarts.
 *
 * KEY ELEMENTS:
 *   - SectionalTitlePersistenceAdapter (interface)
 *   - DrizzleSectionalTitleAdapter (class)
 *   - drizzleSectionalTitleAdapter (singleton)
 *
 * DEPENDENCIES:
 *   - ./index (db)
 *   - ./sectionalTitleSchema
 *   - drizzle-orm (eq, and, asc, inArray, sql)
 *   - src/types/sectionalTitle
 *
 * DATA FLOW:
 *   Input:  Domain records (SectionalSchemeRecord, SectionalUnitRecord) & tenantId
 *   Output: Persisted rows hydrated back into domain records
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for PostgreSQL-backed SectionalTitleStore.
 * ============================================================
 */

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db as sqlDb } from './index.ts';
import {
  sectionalExclusiveUseAreasTable,
  sectionalSchemesTable,
  sectionalSectionsTable,
} from './sectionalTitleSchema.ts';
import type {
  EuaStatutoryOrigin,
  EuaType,
  ExclusiveUseAreaRecord,
  SchemeStatus,
  SectionalSchemeRecord,
  SectionalUnitRecord,
  SectionUseType,
} from '@/types/sectionalTitle';

export interface SectionalTitlePersistenceAdapter {
  isReady(): Promise<boolean>;
  getSchemeById(id: string, tenantId?: string): Promise<SectionalSchemeRecord | null>;
  getSchemeByParentErf(parentErfId: string, tenantId?: string): Promise<SectionalSchemeRecord | null>;
  getSchemeByNumber(schemeNumber: string, tenantId?: string): Promise<SectionalSchemeRecord | null>;
  getSchemeIdByNumber(schemeNumber: string): Promise<string | null>;
  getSchemeIdByParentErf(parentErfId: string): Promise<string | null>;
  getOwningTenantId(id: string): Promise<string | null>;
  getSchemeIdByIdempotencyKey(key: string): Promise<string | null>;
  getSectionsBySchemeId(schemeId: string, tenantId?: string): Promise<SectionalUnitRecord[]>;
  upsertSchemeWithSections(
    scheme: SectionalSchemeRecord,
    sections: SectionalUnitRecord[],
    idempotencyKey?: string,
  ): Promise<void>;
  deleteScheme(id: string, tenantId?: string): Promise<boolean>;
}

const MAX_SECTIONS_PER_SCHEME = 2000;
const MAX_EUAS_PER_SCHEME = 10000;
const SQL_HEALTH_TTL_MS = 30_000;

function mapSchemeRow(row: typeof sectionalSchemesTable.$inferSelect): SectionalSchemeRecord {
  const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, unknown>;
  return {
    id: row.id,
    schemeNumber: row.schemeNumber,
    name: row.name,
    parentErfId: row.parentErfId,
    totalSections: Number(row.totalSections),
    totalFloorAreaSqm: Number(row.totalFloorAreaSqm),
    registrationDate: String(row.registrationDate),
    status: row.status as SchemeStatus,
    tenantId: row.tenantId,
    metadata: meta,
    provenance: typeof meta.provenance === 'string' ? meta.provenance : undefined,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

function resolveEuaStatutoryOrigin(
  columnValue: unknown,
  meta: Record<string, unknown>,
): EuaStatutoryOrigin {
  const candidate = columnValue ?? meta.statutoryOrigin;
  if (candidate === 'BODY_CORPORATE_RULE_UNRECORDED') {
    return 'BODY_CORPORATE_RULE_UNRECORDED';
  }
  return 'NOTARIAL_DEED_OF_CESSION';
}

export class DrizzleSectionalTitleAdapter implements SectionalTitlePersistenceAdapter {
  private healthCache: { active: boolean; checkedAt: number } | null = null;

  public async isReady(): Promise<boolean> {
    if (!process.env.SQL_HOST) return false;
    const now = Date.now();
    if (this.healthCache && now - this.healthCache.checkedAt < SQL_HEALTH_TTL_MS) {
      return this.healthCache.active;
    }
    try {
      await sqlDb.execute(sql`SELECT 1`);
      this.healthCache = { active: true, checkedAt: now };
      return true;
    } catch {
      this.healthCache = { active: false, checkedAt: now };
      return false;
    }
  }

  public async getSchemeById(id: string, tenantId?: string): Promise<SectionalSchemeRecord | null> {
    const cleanId = (id ?? '').trim();
    const cleanTenant = (tenantId ?? '').trim();
    if (!cleanId || !cleanTenant) return null;

    const rows = await sqlDb
      .select()
      .from(sectionalSchemesTable)
      .where(
        and(
          eq(sectionalSchemesTable.id, cleanId),
          eq(sectionalSchemesTable.tenantId, cleanTenant),
        ),
      )
      .limit(1);

    return rows[0] ? mapSchemeRow(rows[0]) : null;
  }

  public async getSchemeByParentErf(
    parentErfId: string,
    tenantId?: string,
  ): Promise<SectionalSchemeRecord | null> {
    const cleanErf = (parentErfId ?? '').trim().toUpperCase();
    const cleanTenant = (tenantId ?? '').trim();
    if (!cleanErf || !cleanTenant) return null;

    const rows = await sqlDb
      .select()
      .from(sectionalSchemesTable)
      .where(
        and(
          eq(sectionalSchemesTable.tenantId, cleanTenant),
          sql`(
            UPPER(${sectionalSchemesTable.parentErfId}) = ${cleanErf}
            OR UPPER(COALESCE(${sectionalSchemesTable.metadata}->>'sg26Code', '')) = ${cleanErf}
            OR UPPER(COALESCE(${sectionalSchemesTable.metadata}->>'sg21Code', '')) = ${cleanErf}
          )`,
        ),
      )
      .limit(1);

    return rows[0] ? mapSchemeRow(rows[0]) : null;
  }

  public async getSchemeByNumber(
    schemeNumber: string,
    tenantId?: string,
  ): Promise<SectionalSchemeRecord | null> {
    const cleanNum = (schemeNumber ?? '').trim().toUpperCase();
    const cleanTenant = (tenantId ?? '').trim();
    if (!cleanNum || !cleanTenant) return null;

    const rows = await sqlDb
      .select()
      .from(sectionalSchemesTable)
      .where(
        and(
          eq(sectionalSchemesTable.tenantId, cleanTenant),
          sql`UPPER(${sectionalSchemesTable.schemeNumber}) = ${cleanNum}`,
        ),
      )
      .limit(1);

    return rows[0] ? mapSchemeRow(rows[0]) : null;
  }

  public async getSchemeIdByNumber(schemeNumber: string): Promise<string | null> {
    const cleanNum = (schemeNumber ?? '').trim().toUpperCase();
    if (!cleanNum) return null;
    const rows = await sqlDb
      .select({ id: sectionalSchemesTable.id })
      .from(sectionalSchemesTable)
      .where(sql`UPPER(${sectionalSchemesTable.schemeNumber}) = ${cleanNum}`)
      .limit(1);
    return rows[0]?.id ?? null;
  }

  public async getSchemeIdByParentErf(parentErfId: string): Promise<string | null> {
    const cleanErf = (parentErfId ?? '').trim().toUpperCase();
    if (!cleanErf) return null;
    const rows = await sqlDb
      .select({ id: sectionalSchemesTable.id })
      .from(sectionalSchemesTable)
      .where(
        sql`(
          UPPER(${sectionalSchemesTable.parentErfId}) = ${cleanErf}
          OR UPPER(COALESCE(${sectionalSchemesTable.metadata}->>'sg26Code', '')) = ${cleanErf}
          OR UPPER(COALESCE(${sectionalSchemesTable.metadata}->>'sg21Code', '')) = ${cleanErf}
        )`,
      )
      .limit(1);
    return rows[0]?.id ?? null;
  }

  public async getOwningTenantId(id: string): Promise<string | null> {
    const cleanId = (id ?? '').trim();
    if (!cleanId) return null;
    const rows = await sqlDb
      .select({ tenantId: sectionalSchemesTable.tenantId })
      .from(sectionalSchemesTable)
      .where(eq(sectionalSchemesTable.id, cleanId))
      .limit(1);
    return rows[0]?.tenantId ?? null;
  }

  public async getSchemeIdByIdempotencyKey(key: string): Promise<string | null> {
    const cleanKey = (key ?? '').trim();
    if (!cleanKey) return null;
    const rows = await sqlDb
      .select({ id: sectionalSchemesTable.id })
      .from(sectionalSchemesTable)
      .where(sql`${sectionalSchemesTable.metadata}->>'idempotencyKey' = ${cleanKey}`)
      .limit(1);
    return rows[0]?.id ?? null;
  }

  public async getSectionsBySchemeId(
    schemeId: string,
    tenantId?: string,
  ): Promise<SectionalUnitRecord[]> {
    const cleanSchemeId = (schemeId ?? '').trim();
    if (!cleanSchemeId) return [];

    const whereClause = tenantId
      ? and(
          eq(sectionalSectionsTable.schemeId, cleanSchemeId),
          eq(sectionalSectionsTable.tenantId, tenantId.trim()),
        )
      : eq(sectionalSectionsTable.schemeId, cleanSchemeId);

    const sectionRows = await sqlDb
      .select()
      .from(sectionalSectionsTable)
      .where(whereClause)
      .orderBy(asc(sectionalSectionsTable.sectionNumber))
      .limit(MAX_SECTIONS_PER_SCHEME);

    if (sectionRows.length === 0) return [];

    const sectionIds = sectionRows.map((s) => s.id);
    const euaRows = await sqlDb
      .select()
      .from(sectionalExclusiveUseAreasTable)
      .where(inArray(sectionalExclusiveUseAreasTable.sectionId, sectionIds))
      .limit(MAX_EUAS_PER_SCHEME);

    const euasBySectionId = new Map<string, ExclusiveUseAreaRecord[]>();
    for (const e of euaRows) {
      const meta = (e.metadata && typeof e.metadata === 'object' ? e.metadata : {}) as Record<string, unknown>;
      const list = euasBySectionId.get(e.sectionId) ?? [];
      list.push({
        id: e.id,
        sectionId: e.sectionId,
        euaType: e.euaType as EuaType,
        euaIdentifier: e.euaIdentifier,
        floorAreaM2: e.floorAreaM2 !== null ? Number(e.floorAreaM2) : null,
        statutoryOrigin: resolveEuaStatutoryOrigin(e.statutoryOrigin, meta),
        metadata: meta,
        createdAt: e.createdAt instanceof Date ? e.createdAt.toISOString() : String(e.createdAt),
        updatedAt: e.updatedAt instanceof Date ? e.updatedAt.toISOString() : String(e.updatedAt),
      });
      euasBySectionId.set(e.sectionId, list);
    }

    return sectionRows.map((s) => {
      const val = s.valuationZar !== null ? Number(s.valuationZar) : null;
      return {
        id: s.id,
        schemeId: s.schemeId,
        sectionNumber: Number(s.sectionNumber),
        doorNumber: s.doorNumber,
        floorAreaM2: Number(s.floorAreaM2),
        participationQuota: Number(s.participationQuota),
        floorLevel: s.floorLevel,
        useType: s.useType as SectionUseType,
        valuationZar: val,
        municipalValuationZar: val,
        exclusiveUseAreas: euasBySectionId.get(s.id) ?? [],
        metadata: (s.metadata && typeof s.metadata === 'object' ? s.metadata : {}) as Record<string, unknown>,
        createdAt: s.createdAt instanceof Date ? s.createdAt.toISOString() : String(s.createdAt),
        updatedAt: s.updatedAt instanceof Date ? s.updatedAt.toISOString() : String(s.updatedAt),
      };
    });
  }

  public async upsertSchemeWithSections(
    scheme: SectionalSchemeRecord,
    sections: SectionalUnitRecord[],
    idempotencyKey?: string,
  ): Promise<void> {
    if (!scheme.tenantId || scheme.tenantId === 'system') {
      const err = new Error(
        'upsertSchemeWithSections requires a valid tenantId: the reserved "system" tenant cannot own sectional title schemes',
      );
      (err as any).code = 'TENANT_REQUIRED';
      throw err;
    }

    const schemeMeta: Record<string, unknown> = {
      ...(scheme.metadata ?? {}),
      ...(scheme.provenance ? { provenance: scheme.provenance } : {}),
      ...(idempotencyKey ? { idempotencyKey: idempotencyKey.trim() } : {}),
    };

    await sqlDb.transaction(async (tx) => {
      await tx
        .insert(sectionalSchemesTable)
        .values({
          id: scheme.id,
          schemeNumber: scheme.schemeNumber.trim(),
          name: scheme.name.trim(),
          parentErfId: scheme.parentErfId.trim(),
          totalSections: scheme.totalSections,
          totalFloorAreaSqm: String(scheme.totalFloorAreaSqm),
          registrationDate: scheme.registrationDate,
          status: scheme.status,
          tenantId: scheme.tenantId!,
          metadata: schemeMeta,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: sectionalSchemesTable.id,
          set: {
            schemeNumber: scheme.schemeNumber.trim(),
            name: scheme.name.trim(),
            parentErfId: scheme.parentErfId.trim(),
            totalSections: scheme.totalSections,
            totalFloorAreaSqm: String(scheme.totalFloorAreaSqm),
            registrationDate: scheme.registrationDate,
            status: scheme.status,
            metadata: schemeMeta,
            updatedAt: new Date(),
          },
        });

      // Replace sections atomically inside the transaction (cascades EUAs);
      // deferred PQ constraint trigger evaluates at COMMIT.
      await tx
        .delete(sectionalSectionsTable)
        .where(
          and(
            eq(sectionalSectionsTable.schemeId, scheme.id),
            eq(sectionalSectionsTable.tenantId, scheme.tenantId!),
          ),
        );

      if (sections.length > 0) {
        await tx.insert(sectionalSectionsTable).values(
          sections.map((sec) => ({
            id: sec.id,
            schemeId: scheme.id,
            sectionNumber: sec.sectionNumber,
            doorNumber: sec.doorNumber ?? null,
            floorAreaM2: String(sec.floorAreaM2),
            participationQuota: sec.participationQuota.toFixed(4),
            floorLevel: sec.floorLevel ?? null,
            useType: sec.useType,
            valuationZar:
              sec.municipalValuationZar != null
                ? String(sec.municipalValuationZar)
                : sec.valuationZar != null
                  ? String(sec.valuationZar)
                  : null,
            tenantId: scheme.tenantId!,
            metadata: sec.metadata ?? {},
            updatedAt: new Date(),
          })),
        );

        const allEuas = sections.flatMap((sec) =>
          (sec.exclusiveUseAreas ?? []).map((eua) => ({
            id: eua.id,
            sectionId: sec.id,
            euaType: eua.euaType,
            euaIdentifier: eua.euaIdentifier,
            floorAreaM2: eua.floorAreaM2 != null ? String(eua.floorAreaM2) : null,
            statutoryOrigin: eua.statutoryOrigin ?? 'NOTARIAL_DEED_OF_CESSION',
            metadata: {
              ...(eua.metadata ?? {}),
              statutoryOrigin: eua.statutoryOrigin ?? 'NOTARIAL_DEED_OF_CESSION',
            },
            updatedAt: new Date(),
          })),
        );

        if (allEuas.length > 0) {
          await tx.insert(sectionalExclusiveUseAreasTable).values(allEuas);
        }
      }
    });
  }

  public async deleteScheme(id: string, tenantId?: string): Promise<boolean> {
    const cleanId = (id ?? '').trim();
    const cleanTenant = (tenantId ?? '').trim();
    if (!cleanId || !cleanTenant) return false;

    const deleted = await sqlDb
      .delete(sectionalSchemesTable)
      .where(
        and(
          eq(sectionalSchemesTable.id, cleanId),
          eq(sectionalSchemesTable.tenantId, cleanTenant),
        ),
      )
      .returning({ id: sectionalSchemesTable.id });

    return deleted.length > 0;
  }
}

export const drizzleSectionalTitleAdapter = new DrizzleSectionalTitleAdapter();
