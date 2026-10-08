<!--
FILE: docs/ai/statutory-boundary-matrix.md
PURPOSE: Statutory boundary matrix — primary source register with retrieval status and scope
  limits, statutory decision-support boundaries per feature area, SPLUMA review dimensions,
  professional-role boundaries, and AI evidence-tier labels.
  Companion to capewise-full-feature-implementation-plan.md §API/security/source policy.
LAST-VERIFIED: 2026-10-06 08:25 +0200
CHANGE NOTES:
  - 2026-10-06: initial publication, distilled from the read-only spatial audit source register
    (.ai-memory/evidence/2026-10-06-full-feature-recovery/full-feature-audit-spatial.md :122-155, retrievals 2026-10-06). "Fetched" means
    a readable response was obtained — it does NOT certify latest consolidated law. This matrix
    is planning evidence, not statutory certification.
-->

# Statutory boundary matrix — CapeWise full-feature recovery

CapeWise is **decision-support only**: it may never issue approvals, certified rights,
feasibility guarantees, or statutory clearance. Every product surface below inherits these
boundaries. A disclaimer does not repair field-level authoritative claims (see SP-01) — the
affirmative-result and provenance language must itself be corrected.

## 1. Primary source register (retrieved 2026-10-06)

| Subject | Primary source + status | Supported scope / limits |
| --- | --- | --- |
| SPLUMA 16/2013 | DLRRD original Act booklet PDF fetched + parsed (3,722,635 B, 76 pp, sha256 c88a0bf5…318); gov.za Act index fetched | s.7 principles: spatial justice, sustainability, efficiency, resilience, good administration. National framework — NOT a table of parcel-specific permitted rights. Index lists a 2024 amendment ⇒ original booklet is not asserted current consolidated text |
| LUPA 3/2014 (WC) | WCPP original Act, 128-page PDF fetched | Provincial planning/development-management framework, municipal schemes/procedures, land-use principles. Not a substitute for applicable municipal rights/conditions. Amendment/exemption chain NOT verified |
| CoCT MPBL / DMS 2015 | City zoning-viewer guidance fetched; consolidated MPBL PDF fetched (235 pp) | Confirms 2025 amendment effective 2025-10-01, **SR→R rename**, DMS Schedule 3, overlay + official-extract/cadastre verification boundaries. Consolidation says it is not the official version (departmental use). Gazette text + later effective amendments must be resolved before encoding legal rules |
| Land Survey Act 8/1997 | gov.za Act index fetched; original Act PDF parsed (28 pp, sha256 b346e256…95d) | Governs survey and Surveyor-General records; displayed polygons do NOT replace cadastral survey/approved-diagram evidence. Original act, not claimed fully consolidated |
| SDI Act 54/2003 | gov.za index fetched; original PDF parsed (9 pp, sha256 df9195f4…f51) | SASDI, Committee for Spatial Information, metadata catalogue/sharing standards; s.12 custodian metadata capture/maintenance/publication. Not an application certification badge |
| SANS 1878 | gov.za standards notice fetched (16 pp); 2005 issue notice indexed; CSG item = discovery | SA spatial **metadata** core profile. Licensed standard/current edition + conformance checklist NOT obtained ⇒ **SANS compliance UNAVAILABLE**; no certification claim. 2011 notice: does not replace SANS 19115 |
| EPSG:2048 / SACRS | epsg.org 403; NGI SACRS indexed primary text (full fetch timeout); local `projinfo` + `cs2cs` executed | Hartebeesthoek94/Lo19, westing(Y)/southing(X), metres, CM 19°. WGS84 ellipsoid ≠ unlimited datum equivalence; Cape Datum needs explicit transformation. Positional accuracy/survey authority separate (SP-03) |
| SAGC | own privacy statement + Council page fetched | Regulates geomatics; registration/category and lawful scope must be checked for any professional sign-off. Membership ≠ software certification |
| SACPLAN | site indexed primary text; direct open timed out | Statutory council under Planning Profession Act 36/2002 — **discovery only**; practitioner/registration-scope verification UNAVAILABLE; never invent credentials |
| GISSA | gissa.org.za + "role in professional registration" fetched | Geospatial professional society; association/membership is NOT statutory planning approval or cadastral certification |
| City zoning layer schema | FeatureServer 0 schema (linked from audit SP-02) | Publishes SG26 as string length 26 ⇒ storage shape only, **not derivation authority** |

Retrieval honesty rules: search-result-only claims are "discovery"; timeouts/403 recorded as
unavailable; PDF fallback used installed pypdf in memory (sha256s above) without saving
documents or installing anything; no paid/new data subscription is required by these
recommendations.

## 2. Statutory decision-support boundaries by feature area

| Feature area | MAY | MUST NOT | Gate |
| --- | --- | --- | --- |
| Planning screening / RezoningWizard / PlanningTab (SP-05) | Advisory screening with explicit evidence states; review-required/insufficient-evidence outcomes; all five SPLUMA principles as evidence/review dimensions | "Clear", "Compliant with primary rights", approvals, certified rights, guaranteed feasibility; numeric SPLUMA compliance score; rules derived from general summaries without gazetted source/effective-date/exception contract; ignoring SR→R rename effective 2025-10-01 | 5 |
| Heritage / HPOZ (SP-07) | Show heritage zones as UNVERIFIED-until-primary-proclamations-reconciled; advisory proximity indicators labeled estimated | Assert mandatory NHRA/MPBL approval or "statutory buffer" from unverified static rectangles; claim absence of heritage controls from missing inventory coverage | 6 |
| Valuation / rates / TariffEstimator (SP-07, AGENTS §5) | Canonical `coctFY2025()` delegation; label estimates `AI-generated insight` / advisory; disclose hardcoded-band limitation | New inline `0.0126/0.0063` hardcodes; presenting band-table math as legally correct (numeric statutory correctness UNVERIFIED); inferring indigent eligibility/rate category from valuation/zoning alone; claiming certified GV2025 or verified comparables (`server.ts:6523`) | 6 |
| Objection / dossier ids (`server.ts:6530`) | Internal draft ids with distinct labels | Fabricated `COCT-OB-2025-...` presented as municipal receipt/proof of lodged objection — municipal receipt ids only from municipal acknowledgement | 6 |
| Parcel identity / SG26 / cadastral display (SP-01/02) | Opaque source-issued SG26 or null; UNKNOWN/UNAVAILABLE/AMBIGUOUS failure states; official extracts cited with cadastre verification boundary | Synthetic SG26; `statutory_verified` / "Cadastral Verified" stamps on generated records; polygon display substituting for SG/land-survey evidence | 1-3 |
| Comparable sales / AVM (SP-07) | Quantified ranking with recorded missingness; unsuitable anchors rejected | Invented ERF ids/zoning/area/coords (`SpatialComputationService.ts:827-837`); neutral-score-for-missing presented as evidence completeness (`:679-682`) | 6 |
| Satellite / climate / flood (arch audit) | Modeled/fixture outputs labeled estimated or unavailable with declared method | Parcel-specific hazard verification claims from fixture-key matches; NDVI presented as sampled COG pixels when modeled | 6 |
| Professional output (reports/PDFs) | Attribute inputs, methods, dates, evidence tiers; route human sign-off to registered professionals (SAGC scope, SACPLAN registration, GISSA ≠ approval) | Implying CapeWise output is a professional certification, survey, planning approval, or SANS-conformance claim | 6 |

## 3. SPLUMA s.7 review dimensions (PROPOSED — not encoded legal logic, audit `:139`)

| Principle | Review dimension the product may track |
| --- | --- |
| Spatial justice | access, inclusion, affected communities |
| Spatial sustainability | environmental and infrastructure evidence |
| Spatial efficiency | resource use and clear application records |
| Spatial resilience | hazard/uncertainty and adaptation |
| Good administration | provenance, participation, reasons, transparent corrections, human authority |

Never emit "SPLUMA compliant" from a simplistic score.

## 4. AI evidence tiers (AGENTS §13 + audit confidence taxonomy)

Answers must be labeled evidence-tier or `[general knowledge]`:

| Tier | Meaning | Product label |
| --- | --- | --- |
| 0 | computed locally | derived + inputs/method disclosed |
| 1 | open data (CoCT/OSM, attribution required) | SOURCE_ASSERTED or VERIFIED_SOURCE_FETCH (identity+bytes fetched from identified authority) |
| 2 | ana-intelligence / model output | ESTIMATED / AI-generated insight, advisory only |
| — | no source | UNVERIFIED, UNKNOWN, UNAVAILABLE, or AMBIGUOUS (explicit states) |
| — | demo/fixture | DEMO|SYNTHETIC — never becomes verified evidence; export/comparison/compliance-ineligible |

D9 (provenance model): an agent is forbidden from asserting numeric valuations, zoning codes,
areas, or coordinates without verifiable evidence. PII scrub (`scrubParcelData`) before any
LLM payload. A content hash proves byte integrity — never source truth, cadastral validity, or
legal certification.

## 5. What this matrix is not

- NOT legal advice, statutory certification, gazette verification, SANS conformance, or
  professional registration confirmation. Gazette text and later effective amendments for the
  MPBL/DMS chain remain to be resolved before implementing legal rules (plan open question).
- NOT a live-system test: NOT RUN by the audit (and not run this planning pass) —
  license/conformance assessment, tariff-schedule reconciliation, professional credential
  checks, DB probes, gates beyond the recorded baseline logs.
- If any row conflicts with the source code, the source code wins (AGENTS §2); then correct
  this matrix in the same change.
