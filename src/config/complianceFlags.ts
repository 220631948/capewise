/**
 * ============================================================
 * FILE: src/config/complianceFlags.ts
 * PURPOSE:
 *   Compile-time statutory and commercial clearance feature flags shared
 *   across client Vite builds and Node.js server/test runtimes.
 *
 * RESPONSIBILITIES:
 *   - Gate unverified CoCT Annexure 6 fixed utility charges behind primary
 *     PDF sign-off (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - Gate restricted commercial CoCT ODP redistribution features pending
 *     written municipal clearance (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - Gate HEL-48 Mode A PMTiles bulk cadastre ingestion and suburb shard
 *     publishing pending explicit owner sign-off (HEL48_PMTILES_BULK_INGESTION_APPROVED)
 *   - Gate unqualified POPIA / bank-submission warranty badges pending legal
 *     counsel sign-off on WD-STAT-01 Gate Groups A-C (WD_STAT_01_NO_PI_CLEARED)
 *
 * DEPENDENCIES: none (pure TypeScript constants; zero import.meta.* or DOM APIs)
 * ============================================================
 */

export const ANNEXURE6_FIXED_UTILITIES_VERIFIED = false as const;

export const COCT_COMMERCIAL_CLEARANCE_APPROVED = false as const;

export const HEL48_PMTILES_BULK_INGESTION_APPROVED = false as const;

export const WD_STAT_01_NO_PI_CLEARED = false as const;
