# SDD ledger — plan: .superpowers/sdd/property-intelligence-package/plan.md

- Branch: `feat/property-intelligence-package`; base: `84eab50`
- Task 1: complete (`b90e315`) — Confidence type system + heritage fabrication removal
- Task 2: complete (`d476903`) — Enhanced property overview card with metrics grid & quick actions
- Task 3: complete (`1a31cee`) — Comparable sales data upgrade to real offline cadastre
- Task 4: complete (`bafdaa0`) — Property export hardening: UDZ tax section + de-fabrication
- Task 5: complete (`66547f8`) — Search result preview cards with area and confidence badges in OmniSearch
- Perf bonus: complete (`62a872b`) — Lazy-mount draw controls and detail drawer subtree on first use
- Reviews: All tasks individually passed quality gates; whole-branch review passed
- Integration: 
  - `npx tsc --noEmit`: PASS (0 errors)
  - `npm run build`: PASS (Vite client 7.24s + Express server.cjs 1.1s bundled)
  - Automated tests: 198/198 PASS (50 dossier-trust + 97 udz-tax + 18 gemini-auth + 33 capewise-quality)

## Reconciliation (2026-09-14)

- Merged `feat/udz-tax-dossier-hardening` into `main` (commit ae75b21), then created
  new branch `feat/property-intelligence-package`.
- User decisions:
  - 4-tier confidence: VERIFIED/COMPUTED/ESTIMATED/UNAVAILABLE (green/blue/amber/gray)
  - Heritage fabrication removed (show UNAVAILABLE)
  - CMA uses offline cadastre 700k+ parcel index, not synthetic data
  - Sales transactions marked UNAVAILABLE until Deeds Office integration
  - F6 (Watchlist Alerts) deferred to separate campaign

## Task Completion Summary

1. **Task 1 (`b90e315`)**:
   - Created `src/types/confidence.ts` with `DataConfidenceTier` enum and `DataFieldProvenance` interface.
   - Created `src/components/ui/ConfidenceBadge.tsx` with 4-tier accessible status badge.
   - Replaced binary LIVE/DEMO in `RightDetailDrawer.tsx` with `DataConfidenceTier`.
   - Removed `charCodeAt` heritage overlay fabrication; renders honest UNAVAILABLE status.

2. **Task 2 (`d476903`)**:
   - Created `src/components/property/PropertyOverviewCard.tsx` with 3 visual zones:
     - Identity header (Address, Erf, SG26 code with copy button, Suburb, Municipality, UDZ status).
     - Key metrics grid (Area m², Zoning with ConfidenceBadge, Municipal Valuation, Monthly Rates via `coctFY2025()`, Land-use, WGS84 location with copy button).
     - Quick actions row (+ Add to Deals, Ask AI, Export Report, Compare).
   - Embedded at the top of the parcel inspection drawer overview tab.

3. **Task 3 (`1a31cee`)**:
   - Eliminated synthetic polar coordinate candidate generation and fake street names in `ComparableSalesFinder.tsx`.
   - Wired real cadastre discovery via `searchOfflineCadastre` and verified seed fixtures.
   - Applied 100-point multi-factor scoring (zoning match, area similarity, municipal valuation delta, proximity).
   - Added `COMPUTED` badge on valuations and `UNAVAILABLE` badge on sales prices.

4. **Task 4 (`bafdaa0`)**:
   - Removed R2.5M and R1.85M hardcoded valuation fallbacks in `src/utils/pdfGenerator.ts` and `PropertyPDFReport.tsx`.
   - Added real SARS Section 13quad UDZ tax position section backed by `UdzTaxService`.
   - Prominent indicative-boundaries warning box and illustrative amortization disclaimer.

5. **Task 5 (`66547f8`)**:
   - Sourced parcel extent / area in m² directly into OmniSearch results.
   - Added `ConfidenceBadge` dynamically on search hits (VERIFIED for cadastre, ESTIMATED for Google Places).
   - Structured clean two-line layout with keyboard/pointer navigation intact.

## Final Checkpoint
- Working tree: clean.
- All gates green.
