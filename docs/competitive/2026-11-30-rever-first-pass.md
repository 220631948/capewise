<!--
FILE: docs/competitive/2026-11-30-rever-first-pass.md
PURPOSE: /rever clean-room competitor research, first pass — visitor-visible observation of the two
         closest SA comparators, labelled OBSERVED / ADVERTISED / INFERRED / NOT CONFIRMED with
         retrieval dates. Feeds Wave 1 (symbology depth) and Wave 3 (Urban Analytics).
LAST-VERIFIED: 2026-11-30
CHANGE NOTES: 2026-11-30: First pass (2 targets). Deeper passes queued in §4.
-->

# /rever — Clean-room competitor pass 1 (2026-11-30)

Method: passive visitor-visible observation only (goto + settle + accessibility/DOM capture; no
source bundles, no private APIs, no reverse-engineering, no paywall bypass). Every claim below is
labelled with its epistemic status and carries a retrieval date. Evidence ids are craft-anything
session records; the raw captures live in this session's investigation ledger.

## 1. capetownpropertyprices.co.za — ADVERTISED / OBSERVED (retrieved 2026-11-30)

- **OBSERVED (meta + shell):** "Map every valued property in Cape Town. Filter 925 531 properties
  by suburb, value, zoning and rating category, and compare median values across 727 suburbs."
  The 925,531-property and 727-suburb counts are ADVERTISED scale claims (not independently
  verified here).
- **OBSERVED (product surface):** Map · Reports ("Citywide charts and rankings") · Suburbs
  ("Every suburb, A–Z") · Acquisition Intelligence Tool ("Where to buy: suburb rankings and
  properties priced below their suburb [median]") · Sales explorer ("Every recorded sale against
  its valuations, fil[tered]") · Valuation Dispute Pack ("Evidence to dispute your GV2025
  valuation") · light/dark/system theme switch.
- **INFERRED for CapeWise:** their differentiators are (a) suburb-level median comparison as the
  core analytic, (b) a *productized* dispute pack (evidence → document, like our dossier path),
  and (c) an "acquisition screening" surface ranking suburbs and flagging below-median stock.
  Our Suburb Intelligence 360 and Reports/Dossiers already cover (a) and (b); (c) maps to the
  brief's Phase 4 query-builder/screening work — worth a Wave-1 look at how they frame
  "below-median" without inventing market-performance claims.

## 2. streetsignal.co.za — ADVERTISED / OBSERVED (retrieved 2026-11-30)

- **OBSERVED (404-page IA):** `/data/` returns a themed "Signal Lost" 404 that still exposes the
  nav: master map (Cape Town + Johannesburg), Compare, Rankings, Methodology, Blog; a "Support —
  buy us a cooldrink" link; the copy "StreetSignal is an independent project with no advertising,
  no estate agent affiliations, and its published me[thodology]…" (ADVERTISED positioning).
- **NOT CONFIRMED:** a direct homepage capture did not navigate in the third run
  (evidence `ev_1ee52b14…`, about:blank) — their map surface, Compare and Rankings internals are
  unobserved. The methodology page (their published method — a trust surface CapeWise's
  provenance work parallels) is queued for pass 2.
- **INFERRED for CapeWise:** independence + published methodology is itself a positioning
  differentiator in this market; our evidence-tier model (verified/derived/estimated/unavailable)
  is the stronger version of the same idea and should be visible in Suburb Intelligence and
  Reports copy.

## 3. Already in the repo's evidence base

- `docs/competitive/competitive-matrix.md` and `competitive-research-ledger.md` (conflicts
  resolved 2026-11-29) carry the earlier SA + international sweep — treat this pass as additive,
  not a replacement.

## 4. Queued for pass 2 (not attempted in pass 1)

- streetsignal.co.za methodology + Compare + Rankings surfaces (NOT CONFIRMED blocker above).
- erfcheck.co.za, myzoning.co.za, propple.co.za — the erf/zoning-screening comparators.
- International GIS platforms (worldzoning.com, zoneomics.com, regrid.com) for the symbology
  editor and layer-manager UX (Wave 1/4 inputs).
- The Cape Town Open Data MCP repo (richardwooding/capetown-opendata-mcp) for data-catalogue
  pattern comparison.

## 5. Clean-room compliance statement

No competitor source bundle was inspected, no private API called, no proprietary code or data
copied, no paywall bypassed. All observations are from publicly served pages and are labelled.
This file contains no pixel-identical replication material.