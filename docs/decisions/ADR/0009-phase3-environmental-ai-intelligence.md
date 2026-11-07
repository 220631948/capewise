<!--
FILE: docs/decisions/ADR/0009-phase3-environmental-ai-intelligence.md
PURPOSE: Architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# ADR-0009 — Phase 3 Environmental + AI Property Intelligence

Status: ACCEPTED (2026-09-12, branch feat/phase3-environmental-ai)
Deciders: repo interview (50+ scoped trade-off calls)

## Context
Phase 3 extends CapeWise with solar, air-quality, and Gemini Area
Summary inside the existing MapLibre + Express + agent-core platform.
Audit found: solar proxy invented 24-panel payloads on key-missing and
provider-error paths; no air-quality route; generic /api/gemini only;
presentational EnvironmentalSummaryCard with hard-coded demo metrics;
mocked amenity counts in the drawer.

## Decisions
1. Solar: Google Solar primary; local heuristic Tier-0 with badge plus
   assumptions; missing-key and provider-error return structured 503
   unavailable (D: Structured 503).
2. Air: dual-source — Open-Meteo current (full gases, timestamp) plus
   CoCT PM10 as historical context only (D: Historical plus current).
3. Gemini: extend POST /api/gemini with areaSummary action; closed
   evidence packet; Facts vs Interpretation split; evidence table below
   prose; template fallback when key missing (D: hybrid template).
4. Valuation: full matrix in prompt via coctFY2025, never hardcoded
   factors; owner plus tenant ids scrubbed server-side.
5. Agent: three zero-cent tools env_solar, env_airquality (Tier-1),
   gemini_area_summary (Tier-2, auth-gated) in MAX_STEPS 8 loop.
6. Routes: extend existing maps/context namespaces; allowlist adds
   air-quality-api.open-meteo.com; public env, Firebase-gated AI.
7. UX: Environment tab three-card layout; per-card loading/error/empty;
   per-card plus table attribution; SHA-256 hash cache; 2s debounce;
   auto-fetch on select; SSE decision recorded, POST+skeleton shipped
   with reduced-motion static text (streaming follows).
8. Cache tenancy: shared env by coords, per-tenant AI summaries.
9. OSM verbatim passed with server-side truncation; recorded as risk
   below (D: Verbatim pass).
10. PDF dossier includes env plus AI with banner plus evidence table.

## Risks accepted
- Verbatim OSM strings are prompt-injection surface; contained by
  Facts-split, truncation, and no-instruction-following rule.
- Public env routes rely on mapsLimiter plus allowlist; monitor quota.
- Google Maps browser key ships in bundle by design (referrer-
  restricted); Gemini and Azure secrets stay server-side (verified:
  no GEMINI_API_KEY in dist).
- Missing files ROADMAP/DECISIONS/TECH_DEBT/RISK_REGISTER/
  PROJECT_STATUS not created; tracked here instead.

## Consequences
- No invented solar or air values anywhere; partial dossiers allowed.
- Evidence tiers preserved end to end; AI never Tier-0/1.
- POC6 demo green; lint, typecheck, build green.

## Reconciliation Addendum (2026-09-13)

Reconverged at the Phase 3 close-out; supersedes specific clauses of the
original ACCEPTED decision set below. The authoritative, implemented state
is what follows.

1. **Routes hardened IN PLACE** (no new `/api/environmental/*` or
   `/api/gemini/analyze` namespace): `/api/maps/solar` returns a structured
   503 (no invented panels), `GET /api/context/air-quality` serves the AQ
   merge, and `POST /api/gemini` with `action:'areaSummary'` carries the
   summary. Supersedes Decision 6 (route namespacing) insofar as it implied
   new namespaces.

2. **Summary trust is SERVER-DERIVE**: the client sends
   `{ center, erfNumber?, parcelRef?, include? }`; the server assembles the
   evidence pack. Supersedes Decision 3's client-assembled "closed evidence
   packet" behavior.

3. **Air quality**: Open-Meteo (modelled CAMS, always-on) is the base;
   OpenAQ measured stations are merged when within ~10km (badge `measured`).
   Google AQ is deliberately omitted on billing grounds (recorded omission).
   Supersedes Decision 2 (CoCT PM10 historical note as the sole second
   source).

4. **Auth**: only the `areaSummary` action is Firebase ID-token gated.
   Legacy generic `/api/gemini` actions remain ungated; tracked in
   TECH_DEBT.md and RISK_REGISTER.md. Supersedes Decisions 5 and 6
   ("Firebase-gated AI" is now true ONLY for the `areaSummary` action).

5. **Gap closures shipped:**
   - Citation validator (evidenceId cross-check + one retry, else 422
     quarantined).
   - Firestore `areaSummaries` cache (tenant-scoped, content-hash key,
     per-class TTL: solar/zoning 30d, osm 24h, environmental 30m,
     valuation/demographics 1y) plus `tenantQuotas` daily counter.
   - Click-fencing UX.
   - Solar raster PILOT bake to Azure Blob `app-uploads/tiles/solar/`
     PMTiles (CBD + 2 suburbs, 25-day refresh per Google ToS).
   - StatsSA ward demographics as summary-fuel only (no dedicated UI).

6. **Invariants reaffirmed**: no invented solar/air values; evidence tiers
   preserved end to end (AI is Tier 2 only); `coctFY2025()` remains the
   canonical single entry point (never hardcode rates).

### Superseded clauses (summary)

| Original clause | Superseded by |
|---|---|
| Decision 3 — client-assembled closed evidence packet | Server-derive evidence pack (item 2) |
| Decision 2 — Open-Meteo + CoCT PM10 historical note only | Open-Meteo base + OpenAQ measured merge (item 3) |
| Decisions 5/6 — broad "Firebase-gated AI" | Only `areaSummary` is ID-token gated (item 4) |
