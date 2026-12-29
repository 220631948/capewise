/**
 * ============================================================
 * FILE: src/services/property/SectionalTitleStore.ts
 * PURPOSE:
 *   In-memory and transactional repository store for Sectional
 *   Title schemes, sections, and Exclusive Use Areas (PBI-015, FEAT-PROP-001).
 *
 * RESPONSIBILITIES:
 *   - Persist SectionalSchemeRecord, SectionalUnitRecord, and ExclusiveUseAreaRecord
 *   - Support scheme lookup by parent parcel ID (PRCL_KEY), ID, and scheme number
 *   - Provide idempotent upserting and batch replace capabilities
 *   - Pre-seed canonical demonstrator fixtures (e.g. The Verge, SS 124/2018 in Sea Point)
 *   - Seed per-tenant demo fixtures on first tenant sign-in (seedDemoForTenant)
 *
 * ARCHITECTURE ROLE:
 *   Storage adapter consumed by SectionalTitleService, SectionalTitleIngestService,
 *   and API route handlers. In the browser the same module also backs the live
 *   sandbox preview: AuthContext seeds a per-tenant copy of the demo fixture on
 *   sign-in, MapPage enriches the selected parcel, and SectionalUnitsLayer renders
 *   the units. The store is framework-free so this import is safe client-side.
 *
 * KEY ELEMENTS:
 *   - SectionalTitleStore (class & singleton)
 *   - DEMO_SCHEME_FIXTURE
 *
 * DEPENDENCIES:
 *   - src/types/sectionalTitle (SectionalSchemeRecord, SectionalUnitRecord, etc.)
 *
 * DATA FLOW:
 *   Input: Domain records from ingestion or seed
 *   Output: Indexed scheme records and unit rosters
 *
 * CHANGE NOTES:
 *   - 2026-11-01: Initial creation for PBI-015 (FEAT-PROP-001)
 *   - 2026-11-30: Tenant isolation (C-2): lookups require tenantId with exact
 *     match — the reserved 'system' tenant is never returned to non-system
 *     callers; upsertScheme rejects missing and 'system' tenantIds.
 *   - 2026-11-30: Per-tenant demo seeding: seedDemoForTenant(tenantId) writes
 *     tenant-scoped composite index keys (`<tenantId>::<key>`) so each tenant
 *     gets its own copy of the Sea Point demo fixture without clobbering the
 *     global 'system' seed or any other tenant. Composite keys resolve first,
 *     bare keys remain a fallback for the pre-seeded system fixture. Units
 *     carry metadata.center so SectionalUnitsLayer can render them.
 */

import type {
  SectionalSchemeRecord,
  SectionalUnitRecord,
  ExclusiveUseAreaRecord,
} from '@/types/sectionalTitle';
import type { SectionalTitlePersistenceAdapter } from '@/db/sectionalTitleOperations';

export const SEA_POINT_DEMO_ERF = 'WCPTC016000000000930000111';
export const SEA_POINT_SG26_ERF = 'C0160000000009300000000000';

export class SectionalTitleStore {
  private schemesById = new Map<string, SectionalSchemeRecord>();
  private schemesByNumber = new Map<string, string>(); // schemeNumber -> schemeId
  private schemesByParentErf = new Map<string, string>(); // parentErfId -> schemeId
  private sectionsBySchemeId = new Map<string, Map<number, SectionalUnitRecord>>();
  private idempotencyKeys = new Map<string, string>(); // idempotencyKey -> schemeId
  private persistenceAdapter: SectionalTitlePersistenceAdapter | null | undefined;

  constructor(persistenceAdapter?: SectionalTitlePersistenceAdapter | null) {
    this.persistenceAdapter = persistenceAdapter;
    this.seedDemonstratorFixtures();
  }

  public setPersistenceAdapter(adapter: SectionalTitlePersistenceAdapter | null): void {
    this.persistenceAdapter = adapter;
  }

  private async getActivePersistence(): Promise<SectionalTitlePersistenceAdapter | null> {
    if (this.persistenceAdapter === null) return null;
    if (this.persistenceAdapter) {
      return (await this.persistenceAdapter.isReady()) ? this.persistenceAdapter : null;
    }
    if (typeof process === 'undefined' || !process.env?.SQL_HOST) {
      return null;
    }
    try {
      const mod = await import('@/db/sectionalTitleOperations');
      this.persistenceAdapter = mod.drizzleSectionalTitleAdapter;
      return (await this.persistenceAdapter.isReady()) ? this.persistenceAdapter : null;
    } catch {
      return null;
    }
  }

  public seedDemonstratorFixtures(): void {
    const schemeId = 'c1f7a0b4-921d-4876-b695-1f92e35b7194';
    const scheme: SectionalSchemeRecord = {
      id: schemeId,
      schemeNumber: 'SS 124/2018',
      name: 'THE VERGE',
      parentErfId: SEA_POINT_DEMO_ERF,
      totalSections: 42,
      totalFloorAreaSqm: 3840.5,
      registrationDate: '2018-06-14',
      status: 'REGISTERED',
      tenantId: 'system',
      provenance: 'DEMO_FIXTURE_CADASTRE',
      metadata: {
        csos_registration_number: 'CSOS/PR/18/WC/00129',
        body_corporate_managing_agent: 'Faircom Property Management',
        sg26Code: SEA_POINT_SG26_ERF,
        sg21Code: 'C01600010000123400000',
      },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    this.schemesById.set(scheme.id, scheme);
    this.schemesByNumber.set(scheme.schemeNumber.toUpperCase(), scheme.id);
    this.schemesByParentErf.set(scheme.parentErfId.toUpperCase(), scheme.id);
    this.schemesByParentErf.set('C01600010000123400000', scheme.id);
    this.schemesByParentErf.set(SEA_POINT_SG26_ERF, scheme.id);

    const sectionsMap = new Map<number, SectionalUnitRecord>();
    const totalSections = 42;
    // 42 sections: base PQ = 1 / 42 = 0.023809...
    // 41 sections with 0.0238, 1 section with 0.0242 sums exactly to 1.0000
    for (let i = 1; i <= totalSections; i++) {
      const sectionId = `section-${schemeId}-${i}`;
      const pq = i === totalSections ? 0.0242 : 0.0238;
      const euas: ExclusiveUseAreaRecord[] = [];
      if (i <= 30) {
        euas.push({
          id: `eua-parking-${i}`,
          sectionId,
          euaType: 'parking',
          euaIdentifier: `P${i}`,
          floorAreaM2: 14.0,
          statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
        });
      }
      if (i % 2 === 0) {
        euas.push({
          id: `eua-storeroom-${i}`,
          sectionId,
          euaType: 'storeroom',
          euaIdentifier: `S${Math.floor(i / 2)}`,
          floorAreaM2: 6.5,
          statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
        });
      }

      sectionsMap.set(i, {
        id: sectionId,
        schemeId,
        sectionNumber: i,
        doorNumber: `Unit ${100 + i}`,
        floorAreaM2: i === totalSections ? 120.0 : 85.0,
        participationQuota: pq,
        floorLevel: i <= 10 ? 'Ground Floor' : i <= 25 ? '1st Floor' : i <= 38 ? '2nd Floor' : 'Penthouse',
        useType: 'residential',
        valuationZar: i === totalSections ? 4500000 : 3200000,
        municipalValuationZar: i === totalSections ? 4500000 : 3200000,
        exclusiveUseAreas: euas,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
    }

    this.sectionsBySchemeId.set(schemeId, sectionsMap);
  }

  /**
   * Sea Point parent erf base coordinate (EPSG:4326 [lng, lat]) used to
   * distribute demo unit markers around the parent parcel on the map.
   */
  private static readonly DEMO_UNIT_CENTER_BASE: [number, number] = [18.3866, -33.918];

  /**
   * Idempotent per-tenant seeding of the Sea Point demo fixture. Called on
   * first tenant sign-in (AuthContext). Writes ONLY tenant-scoped composite
   * index keys so the global 'system' pre-seed and other tenants' schemes
   * are never clobbered or visible. Units carry metadata.center so
   * SectionalUnitsLayer can render them on the map.
   *
   * Returns the seeded scheme, or null for the reserved 'system' tenant and
   * blank ids (no per-tenant demo for those callers).
   */
  public seedDemoForTenant(tenantId: string): SectionalSchemeRecord | null {
    const cleanTenant = (tenantId ?? '').trim();
    if (!cleanTenant || cleanTenant === 'system') return null;

    const schemeId = `demo-${cleanTenant.toLowerCase()}-verge`;

    // Idempotent: this tenant already owns its demo copy.
    const existing = this.schemesById.get(schemeId);
    if (existing && existing.tenantId === cleanTenant) return existing;

    const scheme: SectionalSchemeRecord = {
      id: schemeId,
      schemeNumber: 'SS 124/2018',
      name: 'THE VERGE',
      parentErfId: SEA_POINT_DEMO_ERF,
      totalSections: 42,
      totalFloorAreaSqm: 3840.5,
      registrationDate: '2018-06-14',
      status: 'REGISTERED',
      tenantId: cleanTenant,
      provenance: 'DEMO_FIXTURE_CADASTRE',
      metadata: {
        csos_registration_number: 'CSOS/PR/18/WC/00129',
        body_corporate_managing_agent: 'Faircom Property Management',
        sg26Code: SEA_POINT_SG26_ERF,
        sg21Code: 'C01600010000123400000',
      },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    // Composite (tenant-scoped) index keys only — never touch the bare global
    // indexes, which remain owned by the 'system' pre-seed.
    this.schemesById.set(schemeId, scheme);
    this.schemesByNumber.set(this.tenantScopedKey(cleanTenant, scheme.schemeNumber), schemeId);
    this.schemesByParentErf.set(this.tenantScopedKey(cleanTenant, scheme.parentErfId), schemeId);
    this.schemesByParentErf.set(this.tenantScopedKey(cleanTenant, SEA_POINT_SG26_ERF), schemeId);
    this.schemesByParentErf.set(
      this.tenantScopedKey(cleanTenant, 'C01600010000123400000'),
      schemeId
    );

    const sectionsMap = new Map<number, SectionalUnitRecord>();
    const totalSections = 42;
    const [baseLng, baseLat] = SectionalTitleStore.DEMO_UNIT_CENTER_BASE;
    // 41 sections with 0.0238 + 1 section with 0.0242 sums exactly to 1.0000
    for (let i = 1; i <= totalSections; i++) {
      const sectionId = `section-${schemeId}-${i}`;
      const pq = i === totalSections ? 0.0242 : 0.0238;
      const euas: ExclusiveUseAreaRecord[] = [];
      if (i <= 30) {
        euas.push({
          id: `eua-parking-${schemeId}-${i}`,
          sectionId,
          euaType: 'parking',
          euaIdentifier: `P${i}`,
          floorAreaM2: 14.0,
          statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
        });
      }
      if (i % 2 === 0) {
        euas.push({
          id: `eua-storeroom-${schemeId}-${i}`,
          sectionId,
          euaType: 'storeroom',
          euaIdentifier: `S${Math.floor(i / 2)}`,
          floorAreaM2: 6.5,
          statutoryOrigin: 'NOTARIAL_DEED_OF_CESSION',
        });
      }

      // Distribute units in a 7x6 grid around the parent erf so clustered
      // markers break out into distinct locations at high zoom. Coordinated
      // are well inside the Western Cape bounds (map-layer guard).
      const center: [number, number] = [
        baseLng + ((i % 7) - 3) * 0.00008,
        baseLat + (Math.floor((i - 1) / 7) - 2.5) * 0.00006,
      ];

      sectionsMap.set(i, {
        id: sectionId,
        schemeId,
        sectionNumber: i,
        doorNumber: `Unit ${100 + i}`,
        floorAreaM2: i === totalSections ? 120.0 : 85.0,
        participationQuota: pq,
        floorLevel: i <= 10 ? 'Ground Floor' : i <= 25 ? '1st Floor' : i <= 38 ? '2nd Floor' : 'Penthouse',
        useType: 'residential',
        valuationZar: i === totalSections ? 4500000 : 3200000,
        municipalValuationZar: i === totalSections ? 4500000 : 3200000,
        exclusiveUseAreas: euas,
        metadata: { center },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      });
    }

    this.sectionsBySchemeId.set(schemeId, sectionsMap);
    return scheme;
  }

  public getSchemeById(id: string, tenantId?: string): SectionalSchemeRecord | null {
    if (!id || !tenantId) return null;
    const scheme = this.schemesById.get(id.trim()) || null;
    if (!scheme) return null;
    // Exact tenant match only. The reserved 'system' tenant is never returned
    // to non-system callers — there is no 'system' bypass on lookups.
    if (scheme.tenantId !== tenantId.trim()) return null;
    return scheme;
  }

  /**
   * Tenant-scoped composite index key (`<tenantId>::<key>`). Per-tenant demo
   * seeds write only composite keys so they can never clobber the global bare
   * index entries owned by the 'system' pre-seed or another tenant.
   */
  private tenantScopedKey(tenantId: string, key: string): string {
    return `${tenantId.trim()}::${key.trim().toUpperCase()}`;
  }

  /** Resolve a scheme id by parent erf: tenant-scoped composite first, bare fallback. */
  private resolveSchemeIdByErf(parentErfId: string, tenantId: string): string | null {
    const cleanId = parentErfId.trim().toUpperCase();
    return (
      this.schemesByParentErf.get(this.tenantScopedKey(tenantId, cleanId)) ??
      this.schemesByParentErf.get(cleanId) ??
      null
    );
  }

  /** Resolve a scheme id by scheme number: tenant-scoped composite first, bare fallback. */
  private resolveSchemeIdByNumber(schemeNumber: string, tenantId: string): string | null {
    const cleanNumber = schemeNumber.trim().toUpperCase();
    return (
      this.schemesByNumber.get(this.tenantScopedKey(tenantId, cleanNumber)) ??
      this.schemesByNumber.get(cleanNumber) ??
      null
    );
  }

  public getSchemeByParentErf(parentErfId: string, tenantId?: string): SectionalSchemeRecord | null {
    if (!parentErfId || !tenantId) return null;
    const id = this.resolveSchemeIdByErf(parentErfId, tenantId.trim());
    if (!id) return null;
    return this.getSchemeById(id, tenantId);
  }

  public getSchemeByNumber(schemeNumber: string, tenantId?: string): SectionalSchemeRecord | null {
    if (!schemeNumber || !tenantId) return null;
    const id = this.resolveSchemeIdByNumber(schemeNumber, tenantId.trim());
    if (!id) return null;
    return this.getSchemeById(id, tenantId);
  }

  /**
   * Tenant-agnostic id resolution by scheme number. Ids only — never returns
   * scheme rows. Used by the ingestion service to detect cross-tenant
   * scheme-number collisions before adopting or creating a scheme.
   */
  public getSchemeIdByNumber(schemeNumber: string): string | null {
    if (!schemeNumber) return null;
    return this.schemesByNumber.get(schemeNumber.trim().toUpperCase()) || null;
  }

  /**
   * Tenant-agnostic id resolution by parent erf. Ids only — never returns
   * scheme rows. Used by the ingestion service to detect cross-tenant
   * parent-erf collisions before adopting or creating a scheme.
   */
  public getSchemeIdByParentErf(parentErfId: string): string | null {
    if (!parentErfId) return null;
    return this.schemesByParentErf.get(parentErfId.trim().toUpperCase()) || null;
  }

  /**
   * Returns the owning tenantId of a scheme without returning the row itself.
   * Used by the ingestion service for cross-tenant collision checks. Never
   * leaks scheme contents to callers without tenant-level access.
   */
  public getOwningTenantId(id: string): string | null {
    const scheme = this.schemesById.get(id.trim());
    return scheme ? (scheme.tenantId || null) : null;
  }

  public upsertScheme(scheme: SectionalSchemeRecord, idempotencyKey?: string): void {
    if (!scheme.tenantId || scheme.tenantId === 'system') {
      const err = new Error(
        'upsertScheme requires a valid tenantId: the reserved "system" tenant cannot own sectional title schemes'
      );
      (err as any).code = 'TENANT_REQUIRED';
      throw err;
    }
    const cleanNumber = scheme.schemeNumber.trim().toUpperCase();
    const cleanErf = scheme.parentErfId.trim().toUpperCase();
    this.schemesById.set(scheme.id, scheme);
    this.schemesByNumber.set(cleanNumber, scheme.id);
    this.schemesByParentErf.set(cleanErf, scheme.id);

    const meta = scheme.metadata as Record<string, unknown> | undefined;
    if (typeof meta?.sg26Code === 'string') {
      this.schemesByParentErf.set(meta.sg26Code.trim().toUpperCase(), scheme.id);
    }
    if (typeof meta?.sg21Code === 'string') {
      this.schemesByParentErf.set(meta.sg21Code.trim().toUpperCase(), scheme.id);
    }

    if (idempotencyKey) {
      this.idempotencyKeys.set(idempotencyKey.trim(), scheme.id);
    }
  }

  public getSchemeIdByIdempotencyKey(key: string): string | null {
    if (!key) return null;
    return this.idempotencyKeys.get(key.trim()) || null;
  }

  public getSectionsBySchemeId(schemeId: string): SectionalUnitRecord[] {
    const map = this.sectionsBySchemeId.get(schemeId);
    if (!map) return [];
    return Array.from(map.values()).sort((a, b) => a.sectionNumber - b.sectionNumber);
  }

  public setSectionsForScheme(schemeId: string, sections: SectionalUnitRecord[]): void {
    const map = new Map<number, SectionalUnitRecord>();
    for (const sec of sections) {
      map.set(sec.sectionNumber, sec);
    }
    this.sectionsBySchemeId.set(schemeId, map);
  }

  public getSection(schemeId: string, sectionNumber: number): SectionalUnitRecord | null {
    const map = this.sectionsBySchemeId.get(schemeId);
    if (!map) return null;
    return map.get(sectionNumber) || null;
  }

  public deleteScheme(id: string): boolean {
    const scheme = this.schemesById.get(id);
    if (!scheme) return false;
    this.schemesById.delete(id);
    this.schemesByNumber.delete(scheme.schemeNumber.trim().toUpperCase());

    for (const [k, v] of this.schemesByParentErf.entries()) {
      if (v === id) {
        this.schemesByParentErf.delete(k);
      }
    }
    for (const [k, v] of this.idempotencyKeys.entries()) {
      if (v === id) {
        this.idempotencyKeys.delete(k);
      }
    }
    this.sectionsBySchemeId.delete(id);
    return true;
  }

  public reset(): void {
    this.schemesById.clear();
    this.schemesByNumber.clear();
    this.schemesByParentErf.clear();
    this.sectionsBySchemeId.clear();
    this.idempotencyKeys.clear();
    this.seedDemonstratorFixtures();
  }

  // ---------------------------------------------------------------------------
  // Async persistence-backed repository methods (PostgreSQL via Drizzle + write-through cache)
  // ---------------------------------------------------------------------------

  private cacheSchemeLocally(scheme: SectionalSchemeRecord, idempotencyKey?: string): void {
    if (!scheme.tenantId || scheme.tenantId === 'system') return;
    const cleanTenant = scheme.tenantId.trim();
    const cleanNumber = scheme.schemeNumber.trim().toUpperCase();
    const cleanErf = scheme.parentErfId.trim().toUpperCase();
    this.schemesById.set(scheme.id, scheme);
    this.schemesByNumber.set(this.tenantScopedKey(cleanTenant, cleanNumber), scheme.id);
    this.schemesByNumber.set(cleanNumber, scheme.id);
    this.schemesByParentErf.set(this.tenantScopedKey(cleanTenant, cleanErf), scheme.id);
    this.schemesByParentErf.set(cleanErf, scheme.id);
    const meta = scheme.metadata as Record<string, unknown> | undefined;
    if (typeof meta?.sg26Code === 'string') {
      const sg26 = meta.sg26Code.trim().toUpperCase();
      this.schemesByParentErf.set(this.tenantScopedKey(cleanTenant, sg26), scheme.id);
      this.schemesByParentErf.set(sg26, scheme.id);
    }
    if (typeof meta?.sg21Code === 'string') {
      const sg21 = meta.sg21Code.trim().toUpperCase();
      this.schemesByParentErf.set(this.tenantScopedKey(cleanTenant, sg21), scheme.id);
      this.schemesByParentErf.set(sg21, scheme.id);
    }
    if (idempotencyKey) {
      this.idempotencyKeys.set(idempotencyKey.trim(), scheme.id);
    }
  }

  public async getSchemeByIdAsync(id: string, tenantId?: string): Promise<SectionalSchemeRecord | null> {
    if (!id || !tenantId) return null;
    const persistence = await this.getActivePersistence();
    if (persistence) {
      const row = await persistence.getSchemeById(id, tenantId);
      if (row) {
        this.cacheSchemeLocally(row);
        return row;
      }
      return null;
    }
    return this.getSchemeById(id, tenantId);
  }

  public async getSchemeByParentErfAsync(
    parentErfId: string,
    tenantId?: string,
  ): Promise<SectionalSchemeRecord | null> {
    if (!parentErfId || !tenantId) return null;
    const persistence = await this.getActivePersistence();
    if (persistence) {
      const row = await persistence.getSchemeByParentErf(parentErfId, tenantId);
      if (row) {
        this.cacheSchemeLocally(row);
        return row;
      }
      return null;
    }
    return this.getSchemeByParentErf(parentErfId, tenantId);
  }

  public async getSchemeByNumberAsync(
    schemeNumber: string,
    tenantId?: string,
  ): Promise<SectionalSchemeRecord | null> {
    if (!schemeNumber || !tenantId) return null;
    const persistence = await this.getActivePersistence();
    if (persistence) {
      const row = await persistence.getSchemeByNumber(schemeNumber, tenantId);
      if (row) {
        this.cacheSchemeLocally(row);
        return row;
      }
      return null;
    }
    return this.getSchemeByNumber(schemeNumber, tenantId);
  }

  public async getSchemeIdByNumberAsync(schemeNumber: string): Promise<string | null> {
    if (!schemeNumber) return null;
    const persistence = await this.getActivePersistence();
    if (persistence) {
      return persistence.getSchemeIdByNumber(schemeNumber);
    }
    return this.getSchemeIdByNumber(schemeNumber);
  }

  public async getSchemeIdByParentErfAsync(parentErfId: string): Promise<string | null> {
    if (!parentErfId) return null;
    const persistence = await this.getActivePersistence();
    if (persistence) {
      return persistence.getSchemeIdByParentErf(parentErfId);
    }
    return this.getSchemeIdByParentErf(parentErfId);
  }

  public async getOwningTenantIdAsync(id: string): Promise<string | null> {
    if (!id) return null;
    const persistence = await this.getActivePersistence();
    if (persistence) {
      return persistence.getOwningTenantId(id);
    }
    return this.getOwningTenantId(id);
  }

  public async getSchemeIdByIdempotencyKeyAsync(key: string): Promise<string | null> {
    if (!key) return null;
    const persistence = await this.getActivePersistence();
    if (persistence) {
      return persistence.getSchemeIdByIdempotencyKey(key);
    }
    return this.getSchemeIdByIdempotencyKey(key);
  }

  public async getSectionsBySchemeIdAsync(
    schemeId: string,
    tenantId?: string,
  ): Promise<SectionalUnitRecord[]> {
    if (!schemeId) return [];
    const persistence = await this.getActivePersistence();
    if (persistence) {
      const rows = await persistence.getSectionsBySchemeId(schemeId, tenantId);
      this.setSectionsForScheme(schemeId, rows);
      return rows;
    }
    return this.getSectionsBySchemeId(schemeId);
  }

  public async upsertSchemeWithSectionsAsync(
    scheme: SectionalSchemeRecord,
    sections: SectionalUnitRecord[],
    idempotencyKey?: string,
  ): Promise<void> {
    if (!scheme.tenantId || scheme.tenantId === 'system') {
      const err = new Error(
        'upsertScheme requires a valid tenantId: the reserved "system" tenant cannot own sectional title schemes',
      );
      (err as any).code = 'TENANT_REQUIRED';
      throw err;
    }
    const persistence = await this.getActivePersistence();
    if (persistence) {
      await persistence.upsertSchemeWithSections(scheme, sections, idempotencyKey);
    }
    this.upsertScheme(scheme, idempotencyKey);
    this.setSectionsForScheme(scheme.id, sections);
  }

  public async deleteSchemeAsync(id: string, tenantId?: string): Promise<boolean> {
    const persistence = await this.getActivePersistence();
    let deletedFromDb = false;
    if (persistence) {
      deletedFromDb = await persistence.deleteScheme(id, tenantId);
    }
    const deletedFromMem = this.deleteScheme(id);
    return deletedFromDb || deletedFromMem;
  }
}

export const sectionalTitleStore = new SectionalTitleStore();
