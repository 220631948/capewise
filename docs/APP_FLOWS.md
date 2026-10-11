<!--
FILE: docs/APP_FLOWS.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# CapeWise Application Flows and State Contracts

> **Edition:** 0.2 | **Scope:** UX and server interaction contracts derived from the October project baseline. Flows distinguish existing surfaces from proposed paid journeys; they are **not verified route listings**. See [DESIGN](../DESIGN.md), [REQUIREMENTS](REQUIREMENTS.md) and [API](API_CONTRACTS.md).

## Primary actors and visibility

| Actor | Reason to enter | Required boundary |
|---|---|---|
| Visitor | Research a parcel via public/teaser capabilities | Anonymous fields and licenses only; never return private tenant datasets |
| Authenticated analyst | Search, evaluate, compare, save, export | Server-confirmed tenant membership, authorization and quota |
| Planner/developer | Review planning rights and scenario constraints | Distinguish advisory analysis from official extract; rule version visible |
| Tenant administrator | Manage members, workspace and spend | Privilege derives from trusted role source, not editable browser payload |
| Enterprise service account (PROPOSED) | Machine-to-machine approved analysis | Narrow scopes, metering, tenant binding, audit and expiry/revocation |

## J1: Parcel search → decision answer (CURRENT / PARTIAL)

```mermaid
flowchart TD
  A[Address / erf / map click] --> B{Unique valid parcel?}
  B -->|No match| C[No parcel found: retry / search help]
  B -->|Ambiguous| D[Explicit candidate chooser]
  B -->|Yes| E[Highlight verified parcel geometry]
  D --> E
  E --> F[Fetch valuation / zoning / spatial inputs]
  F --> G{Evidence complete?}
  G -->|Yes| H[Show source-backed decision cards]
  G -->|No| I[Show known + unavailable / stale fields]
  H --> J[Compare / save / preview report as permitted]
  I --> J
```

**UI invariants:** preserve selection on refresh when safely possible; selected parcel remains visible when a detail drawer opens; units and source context remain adjacent to the numeric result. A map click alone never implies known zoning permission.

**API invariants:** validation occurs prior to processing. The request supplies geometry/parcel reference, but the server decides tenant and source rights.

## J2: Report generation (PARTIAL foundation → PROPOSED paid completion)

```mermaid
stateDiagram-v2
  [*] --> Selected
  Selected --> GatheringEvidence
  GatheringEvidence --> PreviewReady: source snapshot valid
  GatheringEvidence --> InsufficientData: required data missing
  InsufficientData --> Selected: revise scope / retry
  PreviewReady --> EligibilityCheck
  EligibilityCheck --> PaymentRequired: no available credit
  EligibilityCheck --> Queued: authorized allowance
  PaymentRequired --> Queued: verified payment and entitlement
  PaymentRequired --> PaymentFailed: declined / canceled
  PaymentFailed --> PreviewReady: retry
  Queued --> Generating
  Generating --> Available: artifact + manifest validated
  Generating --> Failed: generation or verification error
  Failed --> Queued: idempotent retry, if allowed
  Available --> Downloaded: authorized request
  Downloaded --> [*]
```

**Non-negotiable:** `paid=true` and `tenantId` from the browser are not proof. Verify entitlement, scope, data rights, source quality and generation outcome on the server. A report may be **incomplete/advisory**, but must not be mislabeled as official or fully verified.

## J3: Zoning / planning feasibility (PARTIAL)

1. Resolve selected parcel and geometry with unambiguous identification.
2. Load DMS/MPBL zoning source and version/effective date for that parcel.
3. Resolve current terms (including updated R1/R2 terminology where applicable) and any overlay/consent caveats.
4. Accept scenario-specific user assumptions separately from official input.
5. Calculate *advisory* constraints only for available and validated inputs.
6. Present `Confirmed source / Derived scenario / Unknown` in the same screen.
7. Link to the official zoning verification route, where available, and explain why an official extract may still be required.

**Stop condition:** Missing regulatory input prevents a confident buildable-capacity statement. An attractive 3D massing render is not proof of planning approval.

## J4: Watchlist / monitor (CURRENT / PARTIAL; notifications PROPOSED)

```mermaid
flowchart LR
  A[Save permitted parcel] --> B[Tenant-scoped watchlist]
  B --> C[Recheck permitted data sources]
  C --> D{Material source change?}
  D -->|No| E[Record check timestamp]
  D -->|Yes| F[Show old/new, source & effective dates]
  F --> G{Opt-in channel enabled?}
  G -->|Yes| H[Notify with privacy-safe summary]
  G -->|No| I[Retain in workspace activity]
```

**Current status warning:** Existing watchlist screens do not prove reliable change detection, source refresh or delivered notifications. Each requires separate code/runtime confirmation.

## UI state machine: property workspace

| State | User sees | Allowed next step | Must not happen |
|---|---|---|---|
| No selection | Search/map help and permitted layer context | Search / click | Pretend a parcel is already known |
| Resolving | Cancellable loading and current query | Cancel / wait | Fabricate temporary statutory data |
| Ambiguous | Candidate labels with distinguishing source fields | Choose candidate | Auto-pick first candidate |
| Selected | Map footprint, identifier and evidence slots | Analyze / save / preview | Shift footprint completely behind a drawer |
| Partial evidence | Verified pieces and explicit gaps | Retry specific source / continue with limitation | Hide missing input behind a zero or blank badge |
| Restricted | Explanation: identity, role, entitlement or data right | Sign in / request access / purchase | Expose direct protected endpoint or private blob URL |
| Provider error | Scoped retry, last-valid timestamp if cached | Retry / alternative trusted source | Reuse stale value as newly fetched |
| Report pending | Persistent job status | Back to workspace / later refresh | Duplicate payment or silently lose job |

## Routing ownership verification

Reported historical route surfaces include `/`, `/login`, `/app/map`, `/app/map3d`, `/app/deals`, `/app/observatory`, `/app/areas`, `/app/analytics`, `/sources`, `/settings`. **These are historical September browser-QA observations, not a confirmed current route inventory.** Extract routes from the checked-out router before documenting every screen or treating all route names as commitments.

## Flow acceptance checklist

- [ ] Happy, empty, ambiguous, stale, error and denied states are reproducible in browser tests.
- [ ] Keyboard and screen-reader users can finish the same core task as pointer users.
- [ ] Current parcel remains selected when an authorized workflow opens a different panel.
- [ ] Tenancy and payment checks occur at the API/data boundary.
- [ ] Reports and planning calculations carry sources and warnings through export.
- [ ] Actual route paths, state stores, test paths and screenshots are added from current HEAD.
