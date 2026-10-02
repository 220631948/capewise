# Task 1 brief — Dossier de-fabrication (P0 data integrity)

## TASK

Remove all fabricated figures from the client-ready PDF dossier: extract a pure,
tested `buildDossierModel()` whose unknowns are explicit nulls, and make
`PropertyPDFReport` render honest "unknown" states.

## PURPOSE

The dossier today invents a risk score from ERF digits, a 1.8km coast distance,
a R1.85M fallback value with a 3.8% p.a. invented history, and "Verified Spatial
Record" / "High (AVM)" badges. Clients receive fiction as fact. This violates
the property-data-integrity rule and must be fixed before any dossier feature.

## USER VALUE

Every number in an exported dossier is either real or visibly unknown.

## SCOPE

- NEW `src/services/dossierModel.ts` (§10 header): pure function
  `buildDossierModel(properties: any, lngLat: [number, number])` returning
  `{ erfNumber, allotmentArea, zoningCode, officialValueZar: number|null,
  areaSqm: number|null, riskScore: number|null, riskTrend: 'High'|'Moderate'|
  'Low'|'unknown', distanceToCoastKm: number|null, history: {year,value}[] ,
  dataQuality: { valuation: 'official'|'unknown', risk: 'derived-flood-flag'|
  'unknown', coast: 'measured'|'unknown', history: 'official-anchored'|
  'unavailable' } }`.
  Rules: NO erf-digit math; NO hardcoded money/distances/rates; history emitted
  ONLY when officialValueZar exists (anchored back-calculation must be labeled
  estimated); flood-flag derivation (zoning includes 'OS' / floodRisk==='High')
  is the ONLY permitted risk signal, else null/unknown.
- EDIT `src/components/report/PropertyPDFReport.tsx` (internal only — props
  `properties, lngLat, layerId` UNCHANGED, all 4 call sites keep working):
  consume the model; render "Unknown — insufficient data" states; replace the
  "Verified Spatial Record" badge with "Spatial Record" (drop "Verified");
  replace "High (AVM)" with quality-driven label; strengthen footer caveat with
  "figures appear only where official records exist".
- NEW `scripts/test-dossier-trust.ts` (tsx pattern): empty props → all nulls +
  history []; erf-digit independence (two different ERFs, same inputs → identical
  risk null); no '1850000'/'1.8'/1.038 literals reachable in model output;
  flood-flag path yields derived (non-null) risk only for OS/high-flag parcels.
- Gates: `npx tsc --noEmit`, eslint on touched files,
  `npx tsx scripts/test-dossier-trust.ts`, `git diff --check` — all green.
- Commit ONLY allowlisted files: `fix(dossier): honest unknown states, remove fabricated figures (task 1)`.

## OUT OF SCOPE

Tax section (Task 3), map thumbnails, changing props/call sites, server.ts,
styling redesign, pushing/merging, non-allowlisted files.

## FILES / MODULES (allowlist)

- `src/services/dossierModel.ts` (new)
- `src/components/report/PropertyPDFReport.tsx` (edit)
- `scripts/test-dossier-trust.ts` (new)

## INTERFACES

Component props unchanged. New export `buildDossierModel` (+ result type).

## DEPENDENCIES

None new (pure logic; component keeps lucide-react only).

## ACCEPTANCE CRITERIA

1. No erf-digit arithmetic, no hardcoded 1850000/1.8/3.8% anywhere in the
   dossier path (grep-clean, excluding test negatives + CHANGE NOTES history).
2. Empty/valueless parcel renders unknowns, never numbers; history empty.
3. Flood-flag parcels still show a derived risk band (no regression of the one
   real signal).
4. All 4 call sites compile untouched (tsc) — props identical.
5. New suite green; full gates green; only allowlisted files committed.

## TEST / SECURITY / GIS / A11Y / PERFORMANCE

Tests: new tsx suite per SCOPE. Security: none (removes lies, adds none). GIS:
lngLat handling unchanged. A11y: unknown states as real text; keep svg
aria-label. Performance: pure memoizable logic; no new deps.

## EVIDENCE REQUIREMENTS

Report quotes tsc/eslint exits, suite summary, fabrication-grep output, SHA.

## STOP CONDITIONS

- Pre-start `git status --short` must be clean; any dirt → BLOCKED, report it.
- If a 4th call-site pattern breaks, stop (NEEDS_CONTEXT), don't expand scope.
- Never commit non-allowlisted files; never push/reset/clean.
