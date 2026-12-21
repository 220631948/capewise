/**
 * ============================================================
 * FILE: src/lib/suburb-headroom-store.ts
 * PURPOSE:
 *   In-memory artefact store for EXP-01 Suburb Development Headroom.
 *   Loads the versioned JSON artefact produced by scripts/build-suburb-headroom.ts
 *   at server startup and exposes getHeadroom(slug) for the public read endpoint.
 *
 * RESPONSIBILITIES:
 *   - Load artefact from scripts/build-output/suburb-headroom-v1.json on first access
 *   - Return per-suburb headroom data with source dates, limitations, and sufficiency flag
 *   - Return null for unknown slugs or insufficient-evidence suburbs (404 at endpoint)
 *   - Never serve the audit sample; it is build-time only
 *
 * ARCHITECTURE ROLE:
 *   Build-time artefact, read-only at runtime. Zero writes, zero tenant scope,
 *   zero personal data. Aggregate statistics only.
 *
 * DEPENDENCIES:
 *   - Node fs, path
 *
 * DATA FLOW:
 *   Input:  slug (string, validated by caller)
 *   Output: { data, sourceDates, limitations } or null
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial artefact store. Addresses review Blockers B12 (provenance
 *     data source contract missing) and Majors M65 (no pattern for dated artefacts
 *     with source timestamps).
 *   - Non-commercial internal pilot only; no customer contact, no paid surface.
 */

import fs from 'fs';
import path from 'path';

const ARTEFACT_PATH = path.resolve(process.cwd(), 'scripts/build-output/suburb-headroom-v1.json');

interface HeadroomArtefact {
  version: string;
  generatedAt: string;
  sourceDates: Record<string, string>;
  ruleSetVersion: string;
  pilotSuburbs: string[];
  minParcels: number;
  minClassifiedPct: number;
  totalParcels: number;
  totalClassified: number;
  suburbs: Record<string, any>;
  limitations: string[];
}

interface HeadroomEntry {
  suburb: string;
  slug: string;
  parcelCount: number;
  classifiedCount: number;
  excludedCount: number;
  exclusionReasons?: string[];
  classifiedPct: number;
  sufficientEvidence: boolean;
  shareWithAdditionalDwelling: number | null;
  medianMunicipalValueZar: number | null;
  buildableUnitMedianZar: number | null;
  buildableUnitMedianAvailable: boolean;
  limitations: string[];
}

interface HeadroomResult {
  data: HeadroomEntry;
  sourceDates: Record<string, string>;
  limitations: string[];
}

let artefact: HeadroomArtefact | null = null;
let loadError: Error | null = null;
let lastLoadMs = 0;
const ARTEFACT_CACHE_TTL_MS = 0; // 0 = always reload from disk; set >0 to cache

function loadArtefact(): void {
  const now = Date.now();
  if (artefact !== null && loadError === null && now - lastLoadMs < ARTEFACT_CACHE_TTL_MS) return;
  try {
    if (!fs.existsSync(ARTEFACT_PATH)) {
      loadError = new Error(
        `Headroom artefact not found at ${ARTEFACT_PATH}. Run scripts/build-suburb-headroom.ts first.`
      );
      artefact = null;
      lastLoadMs = now;
      return;
    }
    const raw = fs.readFileSync(ARTEFACT_PATH, 'utf8');
    artefact = JSON.parse(raw) as HeadroomArtefact;
    loadError = null;
    lastLoadMs = now;
  } catch (err: any) {
    loadError = new Error(`Failed to load headroom artefact: ${err.message}`);
    artefact = null;
    lastLoadMs = now;
  }
}

export function getHeadroom(slug: string): HeadroomResult | null {
  loadArtefact();
  if (loadError || !artefact) return null;

  const entry = artefact.suburbs[slug];
  if (!entry) return null;

  if (!entry.sufficientEvidence) return null;

  return {
    data: entry as HeadroomEntry,
    sourceDates: artefact.sourceDates,
    limitations: artefact.limitations,
  };
}

export function getArtefactMeta(): {
  version: string;
  generatedAt: string;
  ruleSetVersion: string;
  pilotSuburbs: string[];
  totalParcels: number;
  totalClassified: number;
} | null {
  loadArtefact();
  if (!artefact) return null;
  return {
    version: artefact.version,
    generatedAt: artefact.generatedAt,
    ruleSetVersion: artefact.ruleSetVersion,
    pilotSuburbs: artefact.pilotSuburbs,
    totalParcels: artefact.totalParcels,
    totalClassified: artefact.totalClassified,
  };
}

export function isArtefactLoaded(): boolean {
  loadArtefact();
  return artefact !== null;
}
