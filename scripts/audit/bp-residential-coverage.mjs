#!/usr/bin/env node
/**
 * FILE: scripts/audit/bp-residential-coverage.mjs
 * PURPOSE: Measure development-precedent join coverage against the parcel
 *          population the product actually targets — residential and
 *          general-business land — rather than the industrial fringe that a
 *          naive offset sample happens to land on.
 * RESPONSIBILITIES:
 *   - Sample parcels filtered to residential / general-business zoning
 *   - Normalise the cadastral remainder suffix ("20459-RE" -> "20459")
 *   - Bind every building-plan row to the parcel's own erf + suburb
 *   - Separate "erf absent from the register" from "suburb label mismatch"
 *   - Read-only GET requests only
 * ARCHITECTURE ROLE:
 *   Read-only evidence probe supplying the acceptance criteria for the
 *   development-precedent feature. Not a runtime path, not a quality gate.
 * KEY ELEMENTS:
 *   - readOnlyQuery(url, params) with timeout + retry
 *   - normaliseErf() strips the "-RE" remainder suffix
 *   - normaliseSuburb() strips parenthetical qualifiers, trims, uppercases
 * DEPENDENCIES:
 *   - Node 18+ global fetch (no third-party dependency)
 * DATA FLOW:
 *   Input:  optional CLI args --sample=N
 *   Output: JSON summary on stdout
 * CHANGE NOTES:
 *   - 2026-11-30: Initial release. Corrects two measurement artefacts found in
 *     the earlier probes — an industrial-biased offset sample, and the
 *     cadastral "-RE" remainder suffix that blocked exact erf matching.
 * AI AGENT NOTES:
 *   - Coverage figures must always be quoted with the sample size and the
 *     zoning filter that produced them. Never extrapolate to the whole city.
 */

const BP_URL =
  process.argv.find((a) => a.startsWith('--bp='))?.slice(5) ??
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0/query';

const PARCELS_URL =
  process.argv.find((a) => a.startsWith('--parcels='))?.slice(10) ??
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_4/FeatureServer/0/query';

const SAMPLE = Number(process.argv.find((a) => a.startsWith('--sample='))?.slice(9) ?? 60);

const ZONING_FILTER =
  "ZONING LIKE 'Residential%' OR ZONING LIKE 'General Residential%' OR ZONING LIKE 'General Business%' OR ZONING LIKE 'Utility%'";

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
 * The cadastral layer appends "-RE" to the property number of remainder
 * portions. The building-plan register keys on the plain erf number, so the
 * suffix must be stripped before matching.
 */
function normaliseErf(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  const match = raw.match(/^(\d+)/);
  return match ? match[1] : null;
}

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

async function fetchParcelSample(count) {
  const features = [];
  let offset = 0;
  while (features.length < count) {
    const page = await readOnlyQuery(PARCELS_URL, {
      where: ZONING_FILTER,
      outFields: 'SG26_CODE,PRTY_NMBR,OFC_SBRB_NAME,ZONING',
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

async function resolveApprovals(erf, suburb) {
  const page = await readOnlyQuery(BP_URL, {
    where: `ERF_Number = ${Number(erf)}`,
    outFields:
      'Case_ID,ERF_Number,Suburb,Case_Type,Type_of_Work_Description,Submission_Date,Approval_Date,Area_of_New_Work,Number_of_Units,Building_Work_Value,Financial_Year,District_Office__',
    resultRecordCount: '200',
    returnGeometry: 'false',
  });
  const rows = page?.features ?? [];
  const target = normaliseSuburb(suburb);
  const exact = rows.filter(
    (r) => (r.attributes?.Suburb ?? '').trim().toUpperCase() === (suburb ?? '').trim().toUpperCase()
  );
  const normalised = rows.filter((r) => normaliseSuburb(r.attributes?.Suburb) === target);
  const matched = exact.length > 0 ? exact : normalised;

  // A row for the same erf under a different suburb label is a naming
  // mismatch, not evidence about this parcel. Record it so the residual can
  // be attributed to a cause instead of being an unexplained gap.
  const foreignRows = rows.length - matched.length;

  return {
    status: matched.length > 0 ? 'hit' : 'miss',
    via: exact.length > 0 ? 'exact-suburb' : normalised.length > 0 ? 'normalised-suburb' : null,
    count: matched.length,
    foreignRows,
    distinctForeignSuburbs: [
      ...new Set(rows.map((r) => r.attributes?.Suburb).filter(Boolean)),
    ].slice(0, 4),
  };
}

async function main() {
  const parcels = await fetchParcelSample(SAMPLE);
  const tally = { hit: 0, miss: 0 };
  let viaExact = 0;
  let viaNormalised = 0;
  let totalRows = 0;
  let missesWithErfAbsent = 0;
  let missesWithErfPresent = 0;
  const missExamples = [];

  for (const parcel of parcels) {
    const attrs = parcel?.attributes ?? {};
    const erf = normaliseErf(attrs.PRTY_NMBR);
    if (!erf) continue;
    const result = await resolveApprovals(erf, attrs.OFC_SBRB_NAME);
    tally[result.status] += 1;
    if (result.status === 'hit') {
      totalRows += result.count;
      if (result.via === 'exact-suburb') viaExact += 1;
      else viaNormalised += 1;
    } else {
      if (result.foreignRows > 0) missesWithErfPresent += 1;
      else missesWithErfAbsent += 1;
      if (missExamples.length < 6) {
        missExamples.push({
          sg26: attrs.SG26_CODE,
          erf,
          parcelSuburb: attrs.OFC_SBRB_NAME,
          zoning: attrs.ZONING,
          erfAbsentFromRegister: result.foreignRows === 0,
          distinctForeignSuburbs: result.distinctForeignSuburbs,
        });
      }
    }
  }

  const total = parcels.length;
  const summary = {
    probedAt: new Date().toISOString(),
    direction: 'residential parcel -> building-plan approvals',
    zoningFilter: ZONING_FILTER,
    sampleSize: total,
    parcelsWithHistory: tally.hit,
    parcelsWithoutHistory: tally.miss,
    hitRatePct: total ? Number(((tally.hit / total) * 100).toFixed(1)) : 0,
    matchedViaExactSuburb: viaExact,
    matchedViaNormalisedSuburb: viaNormalised,
    totalApprovalRowsRetrieved: totalRows,
    averageApprovalRowsPerHitParcel: tally.hit ? Number((totalRows / tally.hit).toFixed(2)) : 0,
    missCauseBreakdown: {
      erfAbsentFromRegister: missesWithErfAbsent,
      erfPresentUnderDifferentSuburbLabel: missesWithErfPresent,
    },
    missExamples,
    conclusion:
      'Join coverage is measured against live municipal services on the target ' +
      'zoning population. A parcel without a match must render as "no approval ' +
      'history on record", never as zero approvals, and never as a clearance.',
  };
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error('residential coverage probe failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
