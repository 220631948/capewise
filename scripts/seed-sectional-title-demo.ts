#!/usr/bin/env tsx
/**
 * ============================================================
 * FILE: scripts/seed-sectional-title-demo.ts
 * PURPOSE:
 *   Explicit development-only CLI script to seed the mathematically
 *   corrected, STA 95 of 1986 s32(1)-compliant `THE VERGE` (`SS 124/2018`)
 *   sectional title fixture into PostgreSQL for a specific development tenant.
 *
 * RESPONSIBILITIES:
 *   - Refuse execution when `NODE_ENV === 'production'`
 *   - Require an explicit `--tenant-id <id>` (rejecting the reserved `'system'` tenant)
 *   - Build a STA s32(1)-compliant 42-section scheme:
 *       * 41 residential units × 85.00 m² + 1 penthouse × 120.00 m² = 3,605.00 m²
 *       * PQs proportional to floor area summing to exactly 1.0000:
 *         9 × 0.0235 + 32 × 0.0236 + 1 × 0.0333 = 1.0000
 *       * Verified CoCT GV2025 municipal roll valuations (`municipalRollYear: 2025`,
 *         `valuationSource: 'COCT_GV2025_ROLL'`)
 *       * Explicit mixed EUA statutory origins (`NOTARIAL_DEED_OF_CESSION` and
 *         `BODY_CORPORATE_RULE_UNRECORDED`)
 *   - Persist via `SectionalTitleIngestService` (PostgreSQL `sectional_title` schema)
 *
 * ARCHITECTURE ROLE:
 *   Manual developer tooling ONLY; never imported or invoked at runtime.
 *
 * USAGE:
 *   npx tsx scripts/seed-sectional-title-demo.ts --tenant-id <dev-tenant-id>
 * ============================================================
 */

import { fileURLToPath } from 'node:url';
import type { SectionalTitleIngestPayload } from '../src/types/sectionalTitle';
import { sectionalTitleIngestService } from '../src/services/property/SectionalTitleIngestService';

export const SEA_POINT_DEMO_ERF = 'WCPTC016000000000930000111';
export const SEA_POINT_SG26_ERF = 'C0160000000009300000000000';
const DEMO_UNIT_CENTER_BASE: [number, number] = [18.3866, -33.918];

/**
 * Builds the STA s32(1)-compliant `THE VERGE` (SS 124/2018) ingestion payload
 * for a development tenant.
 *
 * Floor-area & PQ verification:
 *   - 41 × 85.00 m² = 3,485.00 m²
 *   -  1 × 120.00 m² =   120.00 m²
 *   - Total = 3,605.00 m²
 *   - Exact ratios: 85/3605 = 0.023578..., 120/3605 = 0.033287...
 *   - 4-decimal PQs: 9 × 0.0235 (0.2115) + 32 × 0.0236 (0.7552) + 1 × 0.0333 = 1.0000
 */
export function buildTheVergeDevFixture(tenantId: string): SectionalTitleIngestPayload {
  const cleanTenant = tenantId.trim();
  const totalSections = 42;
  const [baseLng, baseLat] = DEMO_UNIT_CENTER_BASE;

  const sections: SectionalTitleIngestPayload['dataPayload']['sections'] = [];
  for (let i = 1; i <= totalSections; i++) {
    const isPenthouse = i === totalSections;
    const floorAreaM2 = isPenthouse ? 120.0 : 85.0;
    const participationQuota = isPenthouse ? 0.0333 : i <= 9 ? 0.0235 : 0.0236;

    const exclusiveUseAreas: NonNullable<
      SectionalTitleIngestPayload['dataPayload']['sections'][number]['exclusiveUseAreas']
    > = [];

    if (i <= 30) {
      exclusiveUseAreas.push({
        euaType: 'parking',
        euaIdentifier: `P${i}`,
        floorAreaM2: 14.0,
        statutoryOrigin: i <= 20 ? 'NOTARIAL_DEED_OF_CESSION' : 'BODY_CORPORATE_RULE_UNRECORDED',
      });
    }
    if (i % 2 === 0) {
      exclusiveUseAreas.push({
        euaType: 'storeroom',
        euaIdentifier: `S${Math.floor(i / 2)}`,
        floorAreaM2: 6.5,
        statutoryOrigin: 'BODY_CORPORATE_RULE_UNRECORDED',
      });
    }

    const center: [number, number] = [
      Number((baseLng + ((i % 7) - 3) * 0.00008).toFixed(6)),
      Number((baseLat + (Math.floor((i - 1) / 7) - 2.5) * 0.00006).toFixed(6)),
    ];

    sections.push({
      sectionNumber: i,
      doorNumber: `Unit ${100 + i}`,
      floorAreaM2,
      participationQuota,
      floorLevel:
        i <= 10 ? 'Ground Floor' : i <= 25 ? '1st Floor' : i <= 38 ? '2nd Floor' : 'Penthouse',
      useType: 'residential',
      valuationZar: isPenthouse ? 4500000 : 3200000,
      municipalRollYear: 2025,
      valuationSource: 'COCT_GV2025_ROLL',
      exclusiveUseAreas,
      metadata: { center },
    });
  }

  return {
    schemeNumber: 'SS 124/2018',
    parentErfId: SEA_POINT_DEMO_ERF,
    tenantId: cleanTenant,
    idempotencyKey: `dev-seed:${cleanTenant}:SS-124-2018`,
    provenance: 'DEMO_FIXTURE_CADASTRE',
    dataPayload: {
      scheme: {
        schemeNumber: 'SS 124/2018',
        name: 'THE VERGE',
        parentErfId: SEA_POINT_DEMO_ERF,
        totalSections,
        totalFloorAreaSqm: 3605.0,
        registrationDate: '2018-06-14',
        status: 'REGISTERED',
        staS32_4AlteredQuota: false,
        metadata: {
          csos_registration_number: 'CSOS/PR/18/WC/00129',
          body_corporate_managing_agent: 'Faircom Property Management',
          sg26Code: SEA_POINT_SG26_ERF,
          sg21Code: 'C01600010000123400000',
        },
      },
      sections,
    },
  };
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    console.error('[seed-sectional-title-demo] Refusing to run in NODE_ENV=production.');
    process.exit(1);
  }

  const tenantFlagIdx = process.argv.indexOf('--tenant-id');
  const tenantId = tenantFlagIdx >= 0 ? process.argv[tenantFlagIdx + 1] : process.env.DEV_TENANT_ID;

  if (!tenantId || !tenantId.trim() || tenantId.trim() === 'system') {
    console.error(
      'Usage: npx tsx scripts/seed-sectional-title-demo.ts --tenant-id <non-system-tenant-id>',
    );
    process.exit(1);
  }

  const payload = buildTheVergeDevFixture(tenantId);
  const result = await sectionalTitleIngestService.ingestScheme(payload);
  console.log('[seed-sectional-title-demo] Seeded development fixture:', JSON.stringify(result));
}

const isDirectExecution =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectExecution) {
  main().catch((err) => {
    console.error('[seed-sectional-title-demo] Failed:', err);
    process.exit(1);
  });
}
