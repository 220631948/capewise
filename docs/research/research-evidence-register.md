<!--
FILE: docs/research/research-evidence-register.md
PURPOSE: Evidence register for implementation decisions taken during the CapeWise GIS Workbench
  and Planning Studio research sweep. Records every external source used to justify a technical
  decision, its licence, confidence and limitations, plus every source that was BLOCKED so that
  no blocked source is silently substituted with an invented citation.
LAST-VERIFIED: 2026-11-29
CHANGE NOTES:
  - 2026-11-29: Initial register. Firecrawl recorded BLOCKED on exhausted credits (0 remaining,
    reset 2026-12-17). Context7 recorded as the permitted substitute for official library
    documentation. MapLibre feature-state/promoteId contract and ArcGIS pagination semantics
    captured as the two implementation-governing rows.
-->

# CapeWise Research Evidence Register

**Register date:** 2026-11-29
**Scope:** External technical evidence governing the GIS Workbench / Planning Studio implementation
decisions, and the access blockers encountered while collecting it.

## 1. Access blockers (recorded, not worked around)

| Tool | Status | Evidence | Consequence |
|---|---|---|---|
| Firecrawl (`firecrawl_search`, `firecrawl_scrape`) | **BLOCKED** | `firecrawl_credit_usage` returned `remainingCredits: -38` against `planCredits: 1000` for the billing period 2026-11-17 to 2026-12-17. The subsequent `firecrawl_search` failed with: `Insufficient credits to perform this request: it can use up to 2 credits and your team has 0 left`. Plan credits reset at `2026-12-17T15:03:14.912Z`. | No Firecrawl-sourced rows exist in this register. Any row that would have required a web scrape or a broad web search is marked BLOCKED rather than filled with an unsourced claim. Retry Firecrawl on or after 2026-12-17. |
| Notion (`mcp__notion__*`) | **BLOCKED** | API returned 401 on search and page retrieval. | Notion is the discovery layer, not the implementation authority. The local Git repository remains authoritative. Notion-sourced claims are not used as implementation evidence in this register. |
| GitHub integration | **BLOCKED** | Authentication token rejected. | Repository identity confirmed from local `git remote` inspection only. No remote PR, branch or commit claims are made. |

**Substitute used for official library documentation:** Context7 (`mcp__context7__*`). This
returns verbatim excerpts from the upstream project's own source and docs, which is the same class
of evidence a documentation scrape would yield, without spending exhausted credits. Every row
sourced through Context7 names the upstream file it quotes.

## 2. Evidence rows

### EV-001 — MapLibre feature identifiers and feature-state

| Field | Content |
|---|---|
| Evidence ID | EV-001 |
| Feature | Suburb boundary hover highlight and click selection (Rondebosch acceptance example) |
| Source | MapLibre GL JS upstream source `src/ui/map.ts` (`Map#setFeatureState` JSDoc) and the official hover-effect example |
| Source type | Official documentation / upstream project source |
| Publication/update date | Retrieved 2026-11-29 from the `maplibre-gl-js` package pinned at `^6.19.0` in `package.json` |
| Access date | 2026-11-29 |
| Evidence | A feature's `id` is established by exactly one of: the native `id` on a GeoJSON feature, a promoted property declared via the source's `promoteId` option, or a source-level `generateId` flag that assigns `id` from the feature's index in the source data. State is then read back in paint via the `feature-state` expression, e.g. `['boolean', ['feature-state', 'hover'], false]`. The canonical hover handler calls `map.setFeatureState({source, id: e.features[0].id}, {hover:false})` on `mousemove`, reading the id straight off the queried feature rather than constructing one. Changing source data via `setData(...)` may require re-applying state because index-based ids shift. |
| Technical relevance | `setFeatureState` is a no-op against an id that does not exist in the feature index. An id built as a string alias of a property (for example a prefixed `objectId`) is not a feature id unless that exact property was promoted with `promoteId`. A paint property that never references `feature-state` renders no persistent state regardless of how correctly the handler sets it. |
| Licence | MapLibre GL JS is BSD-3-Clause; documentation excerpts are quotable with attribution. |
| Confidence | Verified |
| Limitations | The excerpt documents the API contract, not CapeWise's usage. Whether the repo's layers bind to `feature-state` is a repository fact, recorded separately in the capability verification document rather than here. |
| Proposed application | Independently implement stable ids (either `promoteId` or `generateId` on the GeoJSON source, or native ids on the features) and bind fill/line paint expressions to `feature-state` for both hover and selected. Copy the *contract*, not the code. |

### EV-002 — ArcGIS FeatureServer pagination gating

| Field | Content |
|---|---|
| Evidence ID | EV-002 |
| Feature | Unbounded suburb/ward geometry fetch behind the default-on suburb layer |
| Source | Esri ArcGIS REST API documentation, `query` operation (`resultOffset`, `resultRecordCount`) |
| Source type | Official documentation |
| Publication/update date | Retrieved 2026-11-29 |
| Access date | 2026-11-29 |
| Evidence | `resultOffset` and `resultRecordCount` apply only when the layer's `supportsPagination` capability is true. `resultOffset` is what fetches records beyond the layer's `maxRecordCount`; without it, a `where=1=1` query returns at most `maxRecordCount` features and the caller must page with `resultOffset` to reach the rest. |
| Technical relevance | A client that omits paging receives a silently truncated layer and has no way to distinguish "no more features" from "server capped the response" other than `exceededTransferLimit`. Any declared request-size cap in the client is meaningless unless it is actually applied to the request. |
| Licence | Esri documentation, quotable with attribution. |
| Confidence | Verified |
| Limitations | `supportsPagination` and `maxRecordCount` are per-layer service metadata. Neither value has been read from the specific CoCT layer for CapeWise, so the exact page size is unknown until queried. Doing so requires live network access to the municipal FeatureServer. |
| Proposed application | Read the layer metadata, then page the geometry fetch with an explicit `resultRecordCount` and `resultOffset`, and treat `exceededTransferLimit` as a signal to continue rather than as a success. |

## 3. Repository-derived evidence (not external, listed for traceability)

These are CapeWise repository facts, verified by direct source inspection. They are recorded in the
capability verification document with file:line citations and are only cross-referenced here so that
every implementation decision points at some evidence row.

| Evidence ID | Claim | Verified in |
|---|---|---|
| REPO-001 | The suburb layer renders City of Cape Town Wards (ODP_SPLIT_5/layer 6, 118 wards) but routes the ward name into suburb scope and emits a `suburbName` event field | `src/registry/mapLayerRegistry.ts:279-296`, `src/components/map/SuburbBoundaryLayer.tsx` |
| REPO-002 | The suburb layer's GeoJSON source declares neither `promoteId` nor `generateId`, and no layer paint expression reads `feature-state` | `src/components/map/SuburbBoundaryLayer.tsx:334` (source) and the layer declarations at :185-234 |
| REPO-003 | The ward geometry fetch issues an unbounded `where=1=1` query with `outFields=*` and swallows transport errors into an empty collection | `src/source_connectors/cctOpenDataClient.ts:769-777` |
| REPO-004 | `MapWorkspaceContext.tsx:207` owns a second, never-bridged `activeLayers` array whose hardcoded default differs from `MapPage.tsx:1945-1948` | both files as cited |

REPO-001 through REPO-004 are the substrate that EV-001 and EV-002 were checked against. Their full
defect analysis lives in
[`2026-11-29-gis-workbench-capability-verification.md`](./2026-11-29-gis-workbench-capability-verification.md).

## 4. What this register does not claim

- No Firecrawl-hosted page was read. No row is attributed to Firecrawl.
- No Notion page was read. No row is attributed to Notion.
- No competitor private repository, private API or authenticated system was inspected. Competitor
  evidence remains confined to the public marketing/product pages already summarised in the
  capability verification document.
- EV-001 and EV-002 describe API contracts. They are not evidence that any CapeWise code currently
  honours those contracts, nor a claim that a fix has been implemented.