#!/usr/bin/env node
/**
 * FILE: scripts/audit/bp-residential-stratified.mjs
 * PURPOSE: Measure development-precedent join coverage on the residential
 *          population the product targets, using stratified sampling so one
 *          industrial cluster cannot dominate the result.
 * RESPONSIBILITIES:
 *   - Sample parcels from several widely separated points in the cadastral
 *     table, restricted to residential and general-business zoning
 *   - Resolve each parcel's building-plan history through the service's own
 *     binding rule (erf + suburb) and normalisations
 *   - Report the hit rate, the exact-vs-normalised split, and the cause of
 *     every miss
 *   - Read-only GET requests only
 * ARCHITECTURE ROLE:
 *   Read-only evidence probe supplying the acceptance criteria for the
 *   development-precedent feature. Not a runtime path, not a quality gate.
 * KEY ELEMENTS:
 *   - readOnlyQuery(url, params) with timeout + retry
 *   - STRATA — separated offsets so the sample spans the city
 *   - normaliseErf() strips the "-RE" remainder suffix
 *   - normaliseSuburb() strips parenthetical qualifiers, trims, uppercases
 * DEPENDENCIES:
 *   - Node 18+ global fetch (no third-party dependency)
 * DATA FLOW:
 *   Input:  optional CLI args --sample=N --strata=K
 *   Output: JSON summary on stdout
 * CHANGE NOTES:
 *   - 2026-11-30: Initial release. Corrects two measurement artefacts from the
 *     earlier probes — an industrial-biased offset sample (which understated
 *     coverage) and the cadastral "-RE" remainder suffix.
 * AI AGENT NOTES:
 *   - Coverage must always be quoted with the sample size and the zoning
 *     filter that produced it. Never extrapolate to the whole city.
 */

const BP_URL =
  process.argv.find((a) => a.startsWith('--bp='))?.slice(5) ??
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0/query';

const PARCELS_URL =
  process.argv.find((a) => a.startsWith('--parcels='))?.slice(10) ??
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_4/FeatureServer/0/query';

const SAMPLE = Number(process.argv.find((a) => a.startsWith('--sample='))?.slice(9) ?? 40);
const STRATA = Number(process.argv.find((a) => a.startsWith('--strata='))?.slice(9) ?? 8);

// Strictly residential / general business. Utility and industrial land is
// deliberately excluded: the building-plan register covers dwelling and
// commercial structures, so including utility parcels would understate
// coverage for the population the product actually serves.
const ZONING_FILTER =
  "ZONING LIKE 'Residential%' OR ZONING LIKE 'General Residential%' OR ZONING LIKE 'General Business%' OR ZONING LIKE 'Mixed Use%'";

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

function normaliseErf(value) {
  if (value === null || value === undefined) return null;
  const match = String(value)
    .trim()
    .match(/^(\d+)/);
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : null;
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

async function fetchStratifiedParcels(total) {
  const perStratum = Math.max(1, Math.ceil(total / STRATA));
  // Spread the strata across the cadastral table. A 4000-record page window
  // with an 18k stride reaches far enough into the table to leave any single
  // neighbourhood cluster in control of the sample.
  const STRIDE = 18_000;
  const collected = [];

  for (let stratum = 0; stratum < STRATA && collected.length < total; stratum += 1) {
    const offset = stratum * STRIDE;
    try {
      const page = await readOnlyQuery(PARCELS_URL, {
        where: ZONING_FILTER,
        outFields: 'SG26_CODE,PRTY_NMBR,OFC_SBRB_NAME,ZONING',
        resultRecordCount: String(perStratum),
        resultOffset: String(offset),
        returnGeometry: 'false',
      });
      const batch = page?.features ?? [];
      collected.push(...batch);
    } catch {
      // A stratum that cannot be read is skipped, not faked. The final
      // summary reports the sample size actually achieved.
    }
  }

  return collected.slice(0, total);
}

async function resolveApprovals(erf, suburb) {
  const page = await readOnlyQuery(BP_URL, {
    where: `ERF_Number = ${Number(erf)}`,
    outFields:
      'Case_ID,ERF_Number,Suburb,Case_Type,Type_of_Work_Description,Submission_Date,Approval_Date,Area_of_New_Work,Number_of_Units,Building_Work_Value,Financial_Year',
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

  return {
    status: matched.length > 0 ? 'hit' : 'miss',
    via: exact.length > 0 ? 'exact-suburb' : normalised.length > 0 ? 'normalised-suburb' : null,
    count: matched.length,
    erfAbsent: rows.length === 0,
    foreignSuburbs: [...new Set(rows.map((r) => r.attributes?.Suburb).filter(Boolean))].slice(0, 4),
  };
}

async function main() {
  const parcels = await fetchStratifiedParcels(SAMPLE);
  const tally = { hit: 0, miss: 0 };
  let viaExact = 0;
  let viaNormalised = 0;
  let totalRows = 0;
  let erfAbsent = 0;
  let erfPresentOtherSuburb = 0;
  const missExamples = [];
  const suburbSpread = new Set();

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
      if (result.erfAbsent) erfAbsent += 1;
      else erfPresentOtherSuburb += 1;
      if (missExamples.length < 6) {
        missExamples.push({
          sg26: attrs.SG26_CODE,
          erf,
          parcelSuburb: attrs.OFC_SBRB_NAME,
          zoning: attrs.ZONING,
          erfAbsentFromRegister: result.erfAbsent,
          registerSuburbsForSameErf: result.foreignSuburbs,
        });
      }
    }
    if (attrs.OFC_SBRB_NAME) suburbSpread.add(attrs.OFC_SBRB_NAME);
  }

  const total = parcels.length;
  const summary = {
    probedAt: new Date().toISOString(),
    direction: 'residential parcel -> building-plan approvals',
    method: 'stratified sampling across the cadastral table',
    zoningFilter: ZONING_FILTER,
    sampleSize: total,
    distinctSuburbsInSample: suburbSpread.size,
    parcelsWithHistory: tally.hit,
    parcelsWithoutHistory: tally.miss,
    hitRatePct: total ? Number(((tally.hit / total) * 100).toFixed(1)) : 0,
    matchedViaExactSuburb: viaExact,
    matchedViaNormalisedSuburb: viaNormalised,
    totalApprovalRowsRetrieved: totalRows,
    averageApprovalRowsPerHitParcel: tally.hit ? Number((totalRows / tally.hit).toFixed(2)) : 0,
    missCauseBreakdown: {
      erfAbsentFromRegister: erfAbsent,
      erfPresentUnderDifferentSuburbLabel: erfPresentOtherSuburb,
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
  console.error('stratified coverage probe failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
