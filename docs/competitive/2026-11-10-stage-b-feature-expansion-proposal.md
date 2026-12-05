<!--
FILE: docs/competitive/2026-11-10-stage-b-feature-expansion-proposal.md
PURPOSE: Clean-room competitor observation, corpus reconciliation, and a licence-aware feature-expansion proposal. Stops at the approval gate; authorizes no implementation.
LAST-VERIFIED: 2026-11-10 (nine visitor-level observations of two reference products; repository claims re-read against docs/planning/02 and docs/planning/08)
CHANGE NOTES:
  - 2026-11-10: Initial Stage B proposal. Supersedes no approved document; corrects specific claims identified in §4.
-->

# Stage B — Competitor Evidence and Feature-Expansion Proposal

> **Status:** PROPOSED. No feature in this document is approved, scheduled, or implemented.
> **Gate:** implementation requires explicit approval of §12 (first slice) and closure of §7 (data-rights conflict).
> **Evidence basis:** visitor-visible observation only. No source code, CSS, JavaScript bundle, private endpoint, or authenticated surface was read. Every claim is labelled **Observable**, **Derived**, **Hypothesis**, or **Unknown**.

---

## 1. Executive summary

Two products were observed: `capetownpropertyprices.co.za` (Mopane Technologies) and `property24.com`. The first is the more consequential finding, because it is the closest existing analogue to CapeWise's stated positioning and it was absent from the repository's competitive corpus.

The uncomfortable conclusion is that CapeWise cannot win the product category this competitor already occupies, and should stop implying it can:

- **Observable.** Cape Town Property Prices republishes the City's GV2025 roll for **925,531 properties across 727 suburbs**, free and without an account, with a map, per-suburb pages, and cross-roll comparison. Its paid tier (R500/month or R4,000/year) sells *arithmetic on the City's own numbers*: undervalued candidates, repeat-sale returns, suburb percentiles.
- **Observable.** It states its limits more precisely than any document in `docs/competitive/` states CapeWise's: a documented five-month sales maturation curve, suburban medians cross-checked against the City's own (within 5% in 561 of 577 comparable suburbs), a minimum-sample rule, effective-date versus statutory-valuation-date separation, and an explicit refusal to model value at all.
- **Derived.** Its moat is **completeness plus editorial honesty**, both of which are cheap to copy in principle and expensive to copy in credibility. Competing on "a free map of every property" concedes the incumbent's strongest ground and invites a comparison CapeWise currently loses on coverage.

The defensible expansion is therefore not a price map. It is the layer the competitor explicitly declines to enter, and which the repository already half-owns: **what may lawfully be built on a parcel, what that costs, and what the resulting development is worth** — delivered with the same provenance discipline the competitor has made the baseline.

Two blocking facts govern the sequencing:

1. **Observable (repository).** `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` records the deeds/transfer feed (`DATA-004`) as requiring a commercial licence and records `DATA-001`–`DATA-003` as "not blanket-cleared", while `docs/research/RES-028-cadastral-municipal-reuse-rights.md` asserts commercial reuse is permitted with attribution. These cannot both be operative. Any paid surface that publishes derived suburb statistics inherits that unresolved conflict.
2. **Observable (repository).** `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` records `CAP-024` (licensed deeds feed) and `CAP-025` (sectional-title unit disambiguation) as `MISSING`, and `CAP-008` comparable sales as `PARTIAL` on fixtures the same document calls unlicensed. The competitive corpus nonetheless scores CapeWise **48/48**. That instrument is self-serving and should not be used in any external document.

**Recommendation:** approve a single narrow vertical — a **Suburb Development Headroom** card built from data CapeWise already ingests, wrapped in a reusable provenance footer — and treat every price-comparison feature as licence-gated until §7 closes.

---

## 2. Method, coverage, and evidence discipline

### 2.1 Method

- Chromium 157 headless, fresh private profile, 1440px viewport, GPU rasterisation via SwiftShader.
- Pages opened as an ordinary visitor; state captured as rendered pixels through the Craft Anything ledger (`analysis_mode: clean-room`).
- `web-site-capture`, `web-page-show`, walkthrough DOM capture, and script/network inspection were **not** used: all four exceed the clean-room boundary. `web-walkthrough-record` was attempted once and correctly refused by the tool in clean-room mode; the refusal is recorded rather than worked around.
- Observation of a competitor page is subject to that product's terms. Cape Town Property Prices prohibits bulk scraping and resale of its data as one's own product; this run read a small number of pages as a visitor and does not reproduce its dataset.

### 2.2 Coverage

| Target | Surface | Result | Evidence |
|---|---|---|---|
| Cape Town Property Prices | `/` homepage, stats, positioning | Observed | `ev_f36836a5…`, `ev_6f5941a3…` |
| | `/map` full map workstation | Observed (needed ~60s load) | `ev_a114650a…` |
| | `/reports` report taxonomy and export gates | Observed | `ev_2944c518…` |
| | `/suburbs` A–Z directory (727 suburbs) | Observed | `ev_473d252c…` |
| | `/ait` paid product and pricing | Observed | `ev_2bf19b66…` |
| | `/faq` data limits (full page) | Observed | `ev_d3f7da71…` |
| | `/terms` commercial and data terms | Observed | `ev_2ceaeba1…` |
| Property24 | `/property-values` report composition | Observed | `ev_1884e51b…` |
| | `/property-trends` national chart surface | Observed | `ev_ac58aba4…` |
| | `/for-sale` search entry | Observed | `ev_72be1ed5…` |
| | `/for-sale/cape-town/...`, `/to-rent/cape-town/...` | **Invalid** — both returned the same 404 page | `ev_632b95a2…`, `ev_735fb64e…` |
| | `new-developments`, `estate-agencies`, `selling`, property reports behind search | **Not observed** | — |

Invalid captures are listed, not discarded, so that no later reader mistakes the 404 for a finding. Where a page was not observed this document says so rather than borrowing a claim from the existing corpus.

### 2.3 Observation limitations

- The map rendered only after roughly 60 seconds; three earlier attempts show a `Loading…` state at 6s, 18s and 25s. **Unknown:** whether that latency is typical, cold-cache, or an artefact of headless GPU rasterisation. It is not evidence of a product defect and is not treated as one.
- All observations are the signed-out state. Paid and account surfaces were not entered.
- No observation establishes accuracy, uptime, revenue, customer count, or traffic.

---

## 3. Competitor findings

### 3.1 Cape Town Property Prices — product anatomy

**Observable.** A single-purpose municipal-valuation product, operated by Mopane Technologies (Pty) Ltd, registration 2026/470469/07, Cape Town. It presents itself as republishing the City's roll "in full" and is explicit that the figures are the City's, "rather than an estimate of ours".

| Surface | What it does | Commercial status |
|---|---|---|
| Map | ~25 toggleable layers in three groups, quantile colouring by median value, suburb leaderboard, 15-step onboarding tour | Free |
| Reports | ~10 report families (value distribution, highest/lowest median, value vs size, sales volume, zoning, rating category, wards, density, roll-to-roll change, coverage) with chart/table duality | Free; **CSV and PDF marked SUBSCRIBER FEATURE** |
| Suburbs | A–Z directory of 727 suburbs with median and property count | Free |
| AIT | Undervalued candidates, repeat-sale annualised returns, suburb growth/value/liquidity percentiles, per-property context | **R500/month or R4,000/year** |

**Observable — the numbers it is willing to publish:** 925,531 properties, 727 suburbs, median municipal value R1.1m, total roll value R2.1tn, 866,172 mapped, 59,400 without a coordinate. Three rolls held: GV2018 (913,158 properties), GV2022 (939,304), GV2025 (925,531, provisional and subject to objection).

**Observable — layer inventory.** City plans: planning districts, growth zones (MSDF), urban development edge, development corridors, planned centres, mixed-use intensification, urban support focus areas, environmental focus areas, development focus areas, new development areas, City land sales 2025-26. Rules on what can be built: heritage protection overlay, heritage sites (NHRA), heritage inventory, local area overlays, reduced parking PT1, reduced parking PT2, Koeburg restriction zone, scenic routes. Neighbourhood: city improvement districts, home owners associations, MyCiTi routes, MyCiTi stops, parks, wetlands. **Three layers carry an AIT badge** — development focus areas, new development areas, City land sales — so the paid boundary runs through *planning* data, not only price data.

**Observable — the discipline that sets the trust bar.** The FAQ is the most strategically significant artefact observed, because it is a competitor voluntarily publishing its own error bars:

- Sales are complete from January 2023, plus an archived 2022 calendar year; nothing earlier is held at all.
- Recent sales are structurally incomplete: "a month's sales only approach their final count about five months later", with four months back at roughly half, three months at a third, and the two most recent months holding "almost nothing". The instruction is to read the last five months as provisional and the last two not at all.
- Sectional-title units carry only the parent parcel's coordinate. "The alternative would be inventing positions the source does not contain."
- Unit floor area is not comparable with erf area, "which is why value per m² is not comparable between a suburb of houses and a suburb of flats".
- Subdivisions and consolidations cannot be traced as lineage: "nothing here will tell you one erf became two".
- The statutory date of valuation is deliberately **not** asserted, because the City publishes it but does not carry it on individual records, and the operator will not guess.
- Median cross-check: within 5% of the City's own figure in 561 of 577 comparable suburbs, with 82 small or farm suburbs falling back to the City's figure.
- A minimum-sample rule excludes suburbs under 100 properties from map rankings.

**Observable — what it explicitly refuses to do.** "Nothing here estimates, models or adjusts a property's value." AIT "compares published figures against each other… That is arithmetic on the City's numbers, not a valuation of our own." There is no AVM, no asking-price model, no rental yield, no buildability check, no entitlement calculation, and no design or feasibility tooling.

**Derived — why this matters.** The incumbent has deliberately fenced itself into *observation and arithmetic*. It monetises transparency at R500/month and, in doing so, has trained its users to expect every number to carry its source, denominator, date and limitation. That expectation now applies to CapeWise whether we like it or not.

### 3.2 Property24 — what is actually being sold

**Observable.** `property-values` sells a **Property Report** containing registered property details, **owner information**, transfer history, an automated valuation, aerial and map views, comparable sales, and suburb trends — each marked "information dependent on availability". The disclaimer states that Property24 "does not make any representations about the accuracy of the data displayed".

**Observable.** `property-trends` charts annual deeds-registered sales against **average asking price** and **average selling price** from 2017 to 2026 nationally, with a `Map`/`Satellite` toggle and province-level drill-down. This is the one capability neither CapeWise nor Cape Town Property Prices can match: Property24 is the only observed product that holds both sides of the asking-versus-achieved spread, because it owns the listing inventory.

**Derived.** Three consequences:

1. **Do not compete on listing breadth.** The asking-price half of the spread requires listing inventory CapeWise does not have and will not acquire.
2. **Owner information is a liability, not a feature.** It is personal information under POPIA, it is the most legally exposed item in their report, and it is precisely the field CapeWise should continue to omit.
3. **Their accuracy disclaimer is an opening.** "No representations about accuracy" is the opposite of the trust posture the other competitor just established. A product that can say *what it knows, how it knows it, and where it stops* is differentiated against the market leader.

### 3.3 Competitive position, stated honestly

| Question | Cape Town Property Prices | Property24 | CapeWise today (per `docs/planning/02`) |
|---|---|---|---|
| Is every property on one map? | Yes, 925,531 | Listings only | Cadastre yes, roll coverage not established |
| Are municipal values shown with dates and limits? | Yes, in detail | Partly, undisclosed | `CAP-004` `PARTIAL`, not presented as evidence |
| Are recorded sales shown? | Yes, 2023+ with lag curve | Yes, plus asking prices | `CAP-008` `PARTIAL`, fixtures unlicensed |
| Can a user ask what may be built? | No | No | `CAP-005` `CURRENT`, `CAP-006`, `CAP-007` |
| Is development yield modelled? | No | No | Partly (`CAP-007` assembly, massing) |
| Is there an auditable artefact? | PDF/CSV, subscriber-gated | Report, paywalled | `CAP-010`/`CAP-023` `PARTIAL` |
| Is there agent/tooling access? | No | No | `CAP-014` `PARTIAL` |

**Derived.** CapeWise wins on exactly one column: *what may be built*. It loses or ties on coverage, price transparency, sales depth and editorial trust. A proposal that does not lead with the winning column is a proposal to lose slowly.

---

## 4. Reconciliation with the existing corpus

The repository holds 13 documents in `docs/competitive/`, none of which mention Cape Town Property Prices. Several carry claims that this run can now contradict from the repository's own files. These are recorded so the corpus is not reused as-is.

| Existing claim | Where | Contradiction | Severity |
|---|---|---|---|
| "CapeWise 48/48 (100%)" | `competitive-matrix.md` §2 | `docs/planning/02` marks `CAP-024` and `CAP-025` `MISSING` and `CAP-008` `PARTIAL` on unlicensed fixtures. A perfect score is arithmetically impossible. | Blocking for external use |
| "Property24 9/48… zero cadastral boundary polygons, no zoning scheme checks" | `competitive-research-ledger.md` row 2 | Accurate on zoning, but the score omits the deeds-based Property Report (owner information, transfer history, AVM, comparables) and national asking-versus-achieved trend data. Understates the market leader. | Material |
| Ten-competitor universe | `competitive-research-ledger.md` | Omits the closest product analogue in the category, which was live and reachable throughout. | Material |
| "Not a single platform bridges spatial GIS with statutory municipal financial calculus" | `competitive-research-ledger.md` §3 | True of the ten listed; false as a market statement once Cape Town Property Prices is included, since it binds municipal value to spatial layers and publishes per-suburb financial statistics. The moat is narrower than claimed: it is *entitlement computation*, not "GIS plus financials". | Blocking for positioning |
| Methods scored on CapeWise-flavoured dimensions | `competitive-matrix.md` §1 | The 24 dimensions are the product's own feature list, so the 48/48 result is an artefact of the instrument. | Blocking for external use |

**Recommendation on the corpus:** treat `docs/competitive/` as historical until corrected. Do not cite the 48/48 score, the "sole platform" claim, or the ten-competitor completeness claim in any customer-facing, investor-facing, or partner-facing material. Correcting those documents is a separate task requiring its own approval; this document does not rewrite them.

---

## 5. Overlap with CapeWise today

**Observable (repository).** Capabilities that already exist and are relevant to this proposal:

| Capability | Status | Relevance |
|---|---|---|
| `CAP-001` interactive vector map | `CURRENT` (historical) | Rendering surface for any new panel |
| `CAP-003` SG erf identification | `CURRENT` (historical) | Parcel identity for aggregation |
| `CAP-005` DMS 2015 zoning rights engine | `CURRENT` (historical) | The differentiating input |
| `CAP-004` rates calculation | `PARTIAL` | Context only; not a differentiator until current tariffs are verified |
| `CAP-006` 3D massing envelope | `CURRENT` (historical) | Natural drill-down from an aggregate |
| `CAP-007` site assembly | `CURRENT` (historical) | Multi-parcel follow-on |
| `CAP-010` dossier PDF + `CAP-023` sealing | `PARTIAL` | Monetisation path for a decision artefact |
| `CAP-014` MCP server | `PARTIAL` | Distribution to agent tooling |
| `CAP-024` deeds feed | `MISSING` | Blocks any sales/AVM claim |
| `CAP-025` sectional-title units | `MISSING` | Blocks per-unit and per-m² claims in mixed suburbs |

**Derived.** The overlap is smaller than the corpus implies and the differentiation is more concentrated than the corpus claims. CapeWise's genuine, defensible asset is the entitlement engine plus the spatial identity that feeds it. Almost everything else is either partial, licence-gated, or commodity.

---

## 6. Opportunities

Scores are **derived judgement**, not measurement. Four axes, each 1–5: **Value** (decision impact), **Defensibility** (how hard for the observed competitors to match), **Licence safety** (5 = no new data right needed), **Effort** (5 = smallest). Ranked by value × defensibility with licence safety as a gate, not a tiebreak.

| ID | Opportunity | Value | Defens. | Licence | Effort | Gate |
|---|---|---|---|---|---|---|
| `EXP-01` | **Suburb Development Headroom** — distribution of lawful additional development across a suburb's parcels | 5 | 5 | 3 | 3 | `DATA-002`/`003` reuse confirmation |
| `EXP-02` | **Provenance footer** — every displayed number carries source, date, denominator and limitation | 4 | 4 | 5 | 5 | none |
| `EXP-03` | **Parcel opportunity brief** — lawful options for one erf (retain / second dwelling / subdivide / intensify) with constraints | 5 | 4 | 3 | 2 | `CAP-005` rule coverage per zone |
| `EXP-04` | **Sealed feasibility dossier** — `EXP-03` exported with hash, timestamp and public verification | 4 | 4 | 4 | 3 | `CAP-010`/`023` evidence gaps |
| `EXP-05` | **Suburb comparison** — two suburbs side by side on headroom, not on price | 3 | 4 | 3 | 4 | as `EXP-01` |
| `EXP-06` | **Agent/MCP substrate** — headroom and entitlement exposed as tools | 3 | 3 | 3 | 3 | `CAP-014` truth defects |
| `EXP-07` | Market-value or AVM surface | 5 | 1 | 1 | 1 | **Blocked** — `DATA-004` licence, `CAP-024` `MISSING` |
| `EXP-08` | Price map with roll coverage parity | 2 | 1 | 2 | 1 | **Rejected** — concedes the incumbent's strongest ground |

**Derived.** `EXP-07` and `EXP-08` are listed to be explicitly declined, because they are the two features a reader of the corpus would expect this document to propose.

---

## 7. Data readiness and the licensing conflict

This section is the gating analysis. Feature enthusiasm is irrelevant if the inputs are not cleared.

### 7.1 The conflict

| Source | Position on municipal data reuse |
|---|---|
| `docs/research/RES-028` §3, §5 | CoCT Open Data Policy 27781 authorizes commercial derivative reuse; `DATA-001`–`DATA-003` "`PERMITTED_WITH_ATTRIBUTION`"; RES-028 "satisfied and closed" |
| `docs/planning/08` §"Master inventory" | `DATA-001`, `DATA-002`, `DATA-003` all "Source/collection-specific terms require review", "Reuse/attribution/privacy not blanket-cleared" |
| `docs/planning/08` preamble | "Public access does not imply commercial redistribution rights" |

**Derived.** RES-028 is a research finding about a *policy*; Document 08 is the *register of record* for a specific released item. A policy that permits reuse does not discharge the obligation to pin the exact release, its terms, and its attribution sentence. Document 08 is the more conservative and more procedural document, and it is the owner of this question. **RES-028 should be downgraded from "closed" to "policy basis established; item-level clearance outstanding."**

### 7.2 Readiness by input

| Input | Readiness | Consequence for this proposal |
|---|---|---|
| Cadastre / erf polygons (`DATA-001`) | Geometry usable; terms unpinned | Aggregation is possible; commercial display needs the item terms recorded |
| GV2025 roll (`DATA-002`) | Public statutory roll; field-level redistribution and *owner-name handling* unreviewed | Usable for internal computation; published derived statistics need the disclaimer and the clearance note |
| DMS 2015 zoning overlays (`DATA-003`) | Overlay geometry available; **scheme text** is `DATA-012` `BLOCKED` with no gazette version | Headroom **counts** are defensible; headroom **rule claims** per zone are not, until `DATA-012` closes |
| Deeds transfers (`DATA-004`) | Requires commercial licence | No sales, no comparables, no AVM, no "undervalued" claim |
| Sectional-title units (`CAP-025`) | `MISSING` | No per-unit or per-m² statement in mixed suburbs; aggregate at parent-parcel level and say so |
| Heritage / environmental overlays | Public; same unpinned-terms caveat | Usable as constraints with attribution |

### 7.3 Two data-handling obligations this run surfaced

1. **Owner names.** Municipal valuation rolls commonly carry owner names. The competitor protects itself by keeping owner data behind a paid boundary; Property24 sells it outright. CapeWise should **strip owner-name fields at ingest** and record that decision. It reduces POPIA exposure and removes a field the product has no use for.
2. **Roll vintage and effective date.** The observed product distinguishes *effective date* (when the value is used for rates) from *statutory date of valuation* (the market date the value is pegged to) and refuses to state the latter because its source does not carry it. Any CapeWise surface showing a municipal value must show the effective date and must not imply the value describes today's market.

---

## 8. Architecture proposal (reuse-first)

**Principle:** no new infrastructure, no schema change, no new runtime dependency. The slice is an offline computation plus one read-only served artefact plus one reused panel.

```
offline build (script)
  cadastre (existing ingest) ──┐
  DMS 2015 zone per parcel ────┼─► per-parcel headroom classification
  GV2025 value per parcel ─────┘        │
                                        ▼
                          suburb aggregate artifact (JSON)
                          { suburb, n_parcels, n_classified,
                            distribution, denominators,
                            source dates, limitations }
                                        │
                                        ▼
                    GET /api/suburbs/:slug/headroom   (read-only, cached)
                                        │
                                        ▼
                    existing map drawer → new "Headroom" tab
                    + ProvenanceFooter component
```

- **Computation is offline and versioned**, not per-request. This keeps the endpoint trivially cheap, makes the denominators inspectable, and lets a refresh be a dated event rather than a silent change.
- **The artefact carries its own metadata** — parcel count, classified count, excluded count and reason, source dates, rule-set version — so the UI cannot display a number without its denominator.
- **Endpoint posture:** read-only, guest-readable to match `CAP-001`, added to the route-auth parity test so it cannot silently drift. No tenant data, no writes, no PII.
- **Reuse:** MapLibre canvas, existing drawer shell, existing search. No new map library, no new state manager, no new component library.
- **Explicitly deferred:** 3D massing integration, PDF export, MCP exposure, cross-suburb comparison. All are follow-ons, not part of the slice.

**Anti-goal.** Do not build a general "suburb statistics" platform. Every additional metric multiplies the provenance and licensing surface. One metric family, done to the trust standard, is the point.

---

## 9. Legal and security assessment

### 9.1 Legal

| Exposure | Assessment | Required control |
|---|---|---|
| Municipal data reuse | Policy basis exists; item-level terms unpinned (§7.1) | Record release + terms + attribution before any paid surface |
| Deeds data | Proprietary, licence-required | No sales/AVM feature; no synthetic substitutes |
| POPIA / personal information | Roll may carry owner names; Property24 sells owner data | Strip at ingest; never expose; document the decision |
| Advice liability | Both observed products disclaim advice | State "municipal valuation, not market value, not professional advice" |
| Consumer protection | Observed competitor honours CPA/ECTA explicitly | Any paid tier needs cancellation and refund terms before launch |
| Competitor terms | Cape Town Property Prices prohibits bulk scraping and resale as own product | No scraping, no dataset reproduction, no layout or brand imitation |
| Attribution / non-endorsement | RES-028 §6 block exists | Render it in UI and in any exported artefact |
| Copyright in derived statistics | Aggregation may attract its own rights; unclear | **Unknown** — obtain advice before charging for derived suburb statistics |

### 9.2 Security

- The new endpoint is read-only, aggregate, and non-tenant. Its risk is disclosure of aggregate statistics, not of personal or tenant data.
- Required before merge: route added to the auth-parity test set; rate limiting consistent with existing public read paths; no bulk export in the first slice.
- Must not repeat the pattern the capability matrix flags elsewhere (`CAP-026`/`027`): a route that exists but is unreachable from the client, or reachable without the intended guard.
- No new secret, no new provider, no new outbound call.

### 9.3 Reputational

The competitor publishes its error bars. If CapeWise ships an aggregate without denominators, it will look less credible than a one-product competitor while claiming more capability. The provenance footer is therefore not polish; it is the feature that makes the claim defensible.

---

## 10. UX specification (first slice)

**Entry points.** Suburb label on the map; suburb result in search; direct `/app/map?suburb=<slug>`.

**Panel: "Headroom" tab in the existing parcel drawer, opened at suburb scope.**

Four numbers, no more:

1. Median municipal value (with effective date and roll identifier).
2. Parcels in suburb (with count classified / excluded).
3. Share of classified parcels with at least one lawful additional dwelling.
4. Median municipal value per buildable unit *(only where classification coverage supports it; otherwise the tile is absent, not zero)*.

**Provenance footer, present on every tile:** `Source · Roll GV2025 (effective <date>) · n = <classified> of <total> parcels · <limitation>`. One line. Never collapsed by default. Never omitted when the number is displayed.

**States (the repository's ten are all required):** loading skeleton; success; empty (suburb has no parcels); insufficient evidence ("too few parcels to state a distribution" — threshold: ≥100 parcels AND ≥90% classified, shown on the tile); error with retry; partial failure (some tiles resolve, others do not — tiles fail independently); offline; slow network (the artefact is cached; show stale-with-date rather than blank); unauthorised and forbidden must not occur on a public read, and the test must prove that.

**Interaction rules.**

- No debounce on draw/pan/zoom; the panel fetches on suburb selection only.
- Insufficient-evidence is a first-class state, not an error. It is the honest answer and it must look deliberate.
- Every number is copyable with its provenance line attached.

**Explicitly out of scope for the slice:** charts, time series, suburb-vs-suburb, export, sharing, saved comparisons.

---

## 11. Proposal backlog

These are **proposal identifiers, not registered backlog items.** Registration in `docs/planning/05-PRODUCT-BACKLOG.md` requires the owner's approval and a traceability update.

| ID | Item | Depends on | Approval needed |
|---|---|---|---|
| `EXP-01` | Suburb Development Headroom card (`EXP-02` included) | `DATA-002`/`003` clearance note; `DATA-012` for any rule claim | **Yes — first slice** |
| `EXP-02` | Provenance footer component (extracted if `EXP-01` proves it) | none | Folded into `EXP-01` |
| `EXP-03` | Parcel opportunity brief | `CAP-005` per-zone rule coverage; `DATA-012` | Later |
| `EXP-04` | Sealed feasibility dossier | `CAP-010`/`023` evidence gaps | Later |
| `EXP-05` | Suburb comparison on headroom | `EXP-01` | Later |
| `EXP-06` | Headroom as MCP tool | `CAP-014` truth defects | Later |
| — | Corpus correction (48/48, "sole platform", missing competitor) | none | **Separate approval** |

---

## 12. First slice — specification for approval

**Name:** Suburb Development Headroom.

**Why this and not the alternatives.** It is the only proposal that (a) uses the capability CapeWise actually owns, (b) needs no deeds licence, (c) cannot be copied from either observed competitor because neither computes entitlement, and (d) directly serves the small-developer and planner personas the repository already targets.

**Definition of done (proposal level, not implementation instructions):**

1. An offline build produces a dated, versioned per-suburb artefact for the pilot suburbs (Retreat, Grassy Park, Muizenberg, Strandfontein, Tokai, Lakeside, Rondebosch), carrying parcel counts, classified counts, exclusions and reasons.
2. A read-only endpoint serves it, guarded and covered by the route-auth parity test.
3. The drawer renders the four tiles plus the provenance footer, with the insufficient-evidence state implemented and demonstrated. The insufficient-evidence trigger is ≥100 parcels AND ≥90% classified; below either line the tile shows the threshold and no distribution.
4. Every displayed number traces to the artefact field and the artefact's recorded source dates.
5. No owner name, no per-unit claim, no market-value claim, no sales claim appears anywhere in the slice.
6. A short evidence note records the pilot suburbs and the observed distribution, so the next reader can check the claim rather than trust it.

**Explicitly excluded from the slice:** payments, PDF export, MCP, 3D, charts, comparison, saved views, new data providers.

**Estimated shape:** small. One build script, one endpoint, one panel, one component, tests. If it cannot be delivered in that shape, the scope is wrong and should be cut rather than expanded.

---

## 13. Decisions requested

Answering these authorizes the next stage; not answering leaves the repository as it is.

1. **Strategic posture.** Accept that CapeWise competes on *what may be built*, not on *price transparency*? (Recommendation: yes.)
2. **First-slice approval.** Approve `EXP-01` as specified in §12, or redirect to `EXP-03` (parcel-level brief) which is more valuable per user but depends on wider rule coverage.
3. **Licensing posture.** Direct that the `RES-028` versus Document 08 conflict be resolved in favour of Document 08 (item-level clearance before paid derived statistics)? (Recommendation: yes, and downgrade RES-028 to "policy basis only".)
4. **Corpus correction.** Authorize a follow-up task to correct the 48/48 score, the "sole platform bridging" claim, and the missing competitor, so the corpus stops being quotable in its current state.
5. **Owner-name policy.** Confirm that owner-name fields are stripped at ingest and never exposed. (Recommendation: yes, on POPIA and ethical grounds, independent of the competitor's choice to sell them.)

---

## 14. What this document does not establish

- It does not establish that CapeWise's DMS 2015 implementation is correct, complete, or current; `CAP-026` records 11 of 12 zones running on SR1 fallbacks.
- It does not establish market demand, willingness to pay, or that the target personas will buy the proposed slice.
- It does not establish the accuracy of any number either competitor displays.
- It does not establish that the observed free/paid boundary is stable; the competitor can move it at any time.
- It does not establish that the pilot suburb distribution will be interesting; that is an empirical question the slice is designed to answer cheaply.
- It does not authorize implementation, deployment, schema change, pricing change, or customer contact.

---

*End of Stage B proposal. Approval gate held.*
