#!/usr/bin/env node
/**
 * FILE: scripts/audit/bp-join-coverage.mjs
 * PURPOSE: Measure how reliably the City of Cape Town "Building Plan Approvals"
 *          register joins to the cadastral "Land Parcels" layer, so the
 *          development-precedent feature can state real coverage instead of
 *          assuming a perfect join.
 * RESPONSIBILITIES:
 *   - Sample N building-plan rows from the official ArcGIS Online service
 *   - Resolve each (ERF_Number, Suburb) pair against Land Parcels
 *   - Report exact-match, ambiguous, and unmatched rates plus naming variance
 *   - Never write to any external system; read-only GET requests only
 * ARCHITECTURE ROLE:
 *   Read-only evidence probe. Consumed by the development-precedent plan and
 *   by the docs writer. Not part of any runtime or quality gate.
 * KEY ELEMENTS:
 *   - readOnlyQuery(url, params) with timeout + retry
 *   - normaliseSuburb() strips parenthetical qualifiers and trims whitespace
 * DEPENDENCIES:
 *   - Node 18+ global fetch (no third-party dependency)
 * DATA FLOW:
 *   Input:  optional CLI args --sample=N --bp=URL --parcels=URL
 *   Output: JSON summary on stdout
 * CHANGE NOTES:
 *   - 2026-11-30: Initial release. Proves the (ERF_Number, Suburb) -> SG26 join
 *     against live CoCT services and quantifies the residual unmatched set.
 * AI AGENT NOTES:
 *   - Read-only. Never mutate municipal services. Never print credentials.
 */

const BP_URL =
  process.argv.find((a) => a.startsWith('--bp='))?.slice(5) ??
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0/query';

const PARCELS_URL =
  process.argv.find((a) => a.startsWith('--parcels='))?.slice(10) ??
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_4/FeatureServer/0/query';

const SAMPLE = Number(process.argv.find((a) => a.startsWith('--sample='))?.slice(9) ?? 150);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readOnlyQuery(url, params, attempt = 0) {
  const qs = new URLSearchParams({ ...params, f: 'json' }).toString();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    const res = await fetch(`${url}?${qs}`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'capewise-beyond-limits-audit/1.0' },
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (attempt < 2) {
      await sleep(800 * (attempt + 1));
      return readOnlyQuery(url, params, attempt + 1);
    }
    throw err;
  }
}

/**
 * Municipal datasets disagree on suburb spelling: the building-plan register
 * uses labels such as "NYANGA (CAPE)" while the cadastral layer may use a
 * different spelling for the same place. Normalising the parenthetical
 * qualifier and case gives a comparable key on both sides.
 */
function normaliseSuburb(value) {
  if (!value) return '';
  return String(value)
    .trim()
    .replace(/\s*\(.*\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function escapeSql(value) {
  return String(value).replace(/'/g, "''");
}

async function fetchBuildingPlanSample(count) {
  const features = [];
  let offset = 0;
  while (features.length < count) {
    const page = await readOnlyQuery(BP_URL, {
      where: '1=1',
      outFields: 'Case_ID,ERF_Number,Suburb,Case_Type,Approval_Date,Financial_Year',
      resultRecordCount: '100',
      resultOffset: String(offset),
      returnGeometry: 'false',
    });
    const batch = page?.features ?? [];
    if (batch.length === 0) break;
    features.push(...batch);
    offset += batch.length;
    if (batch.length < 100) break;
  }
  return features.slice(0, count);
}

async function resolveParcel(erf, suburb) {
  const exact = await readOnlyQuery(PARCELS_URL, {
    where: `PRTY_NMBR = '${escapeSql(String(erf))}' AND OFC_SBRB_NAME = '${escapeSql(suburb)}'`,
    outFields: 'SG26_CODE,PRTY_NMBR,OFC_SBRB_NAME,ZONING',
    returnGeometry: 'false',
  });
  const exactFeatures = exact?.features ?? [];
  if (exactFeatures.length > 0) {
    return {
      status: exactFeatures.length > 1 ? 'ambiguous' : 'exact',
      sg26: exactFeatures[0].attributes?.SG26_CODE ?? null,
    };
  }

  // Fallback: erf number plus normalised suburb prefix.
  const normalised = normaliseSuburb(suburb);
  const fallback = await readOnlyQuery(PARCELS_URL, {
    where: `PRTY_NMBR = '${escapeSql(String(erf))}' AND UPPER(OFC_SBRB_NAME) LIKE '${escapeSql(normalised)}%'`,
    outFields: 'SG26_CODE,PRTY_NMBR,OFC_SBRB_NAME,ZONING',
    returnGeometry: 'false',
  });
  const fallbackFeatures = fallback?.features ?? [];
  if (fallbackFeatures.length > 0) {
    return {
      status: fallbackFeatures.length > 1 ? 'ambiguous' : 'exact',
      sg26: fallbackFeatures[0].attributes?.SG26_CODE ?? null,
      via: 'normalised-suburb',
    };
  }

  // Last attempt: does the erf number exist at all under a different suburb?
  const byErf = await readOnlyQuery(PARCELS_URL, {
    where: `PRTY_NMBR = '${escapeSql(String(erf))}'`,
    outFields: 'SG26_CODE,PRTY_NMBR,OFC_SBRB_NAME',
    resultRecordCount: '40',
    returnGeometry: 'false',
  });
  const byErfFeatures = byErf?.features ?? [];
  return {
    status: 'unmatched',
    sg26: null,
    erfExistsElsewhere: byErfFeatures.length > 0,
    candidateSuburbs: byErfFeatures
      .slice(0, 4)
      .map((f) => f.attributes?.OFC_SBRB_NAME)
      .filter(Boolean),
  };
}

async function main() {
  const sample = await fetchBuildingPlanSample(SAMPLE);
  const tally = { exact: 0, ambiguous: 0, unmatched: 0 };
  let normalisedResolved = 0;
  const unmatchedExamples = [];
  const ambiguousExamples = [];

  for (const feature of sample) {
    const attrs = feature?.attributes ?? {};
    const result = await resolveParcel(attrs.ERF_Number, attrs.Suburb);
    tally[result.status] = (tally[result.status] ?? 0) + 1;
    if (result.via === 'normalised-suburb') normalisedResolved += 1;
    if (result.status === 'unmatched' && unmatchedExamples.length < 6) {
      unmatchedExamples.push({
        erf: attrs.ERF_Number,
        bpSuburb: attrs.Suburb,
        parcelSuburbCandidates: result.candidateSuburbs,
        erfExistsElsewhere: result.erfExistsElsewhere,
      });
    }
    if (result.status === 'ambiguous' && ambiguousExamples.length < 4) {
      ambiguousExamples.push({ erf: attrs.ERF_Number, suburb: attrs.Suburb });
    }
  }

  const total = sample.length;
  const resolved = tally.exact + tally.ambiguous;
  const summary = {
    probedAt: new Date().toISOString(),
    sampleSize: total,
    resolved,
    unresolved: tally.unmatched,
    resolutionRatePct: total ? Number(((resolved / total) * 100).toFixed(1)) : 0,
    breakdown: tally,
    resolvedViaNormalisedSuburb: normalisedResolved,
    unmatchedExamples,
    ambiguousExamples,
    conclusion:
      'Join coverage is measured, not assumed. Any figure quoted in product copy ' +
      'must state the sample size and the unresolved share.',
  };
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('join coverage probe failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
