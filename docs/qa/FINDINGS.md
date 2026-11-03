<!--
FILE: docs/qa/FINDINGS.md
PURPOSE: Canonical register of QA findings with severity, evidence, cause, and status. Complements REMEDIATION_BACKLOG.md (which owns remediation tasks).
LAST-VERIFIED: 2026-11-03
CHANGE NOTES: 2026-11-03 — added QA-F-001..006 from live route-integrity probe against capewise-fd-dev.web.app; earlier issues remain tracked in REMEDIATION_BACKLOG.md.
-->

# CapeWise QA Findings Register

**Maintained by:** QA orchestrator
**Environment for all 2026-11-03 findings:** `https://capewise-fd-dev.web.app` + `https://capewise-fd-dev-api.azurewebsites.net`, Chromium 1280×720 / 390×844, Playwright `e2e-verification/route-integrity-probe.spec.ts`.
**Evidence:** `/tmp/opencode/route-integrity-probe.json`, `/tmp/opencode/deep-link-app-parcel-QA-UNKNOWN-PARCEL.png`.

Severity follows the programme definitions: **P0** security / data isolation / irreversible loss / outage; **P1** major functional, integrity, accessibility or performance failure; **P2** meaningful reliability or usability issue; **P3** polish.

---

## Summary

| ID | Sev | Status | Category | One-line finding |
|---|---|---|---|---|
| QA-F-001 | **P1** | **Fixed & Deployed (Live Verified)** | Data integrity / trust | Unknown parcel IDs return a synthetic fallback parcel that the detail page badges **LIVE RECORD** and describes as live CCT Open Data. |
| QA-F-002 | P2 | **Fixed & Deployed (Live Verified)** | Navigation / UX | Guest sidebar exposes `/app/map3d` and `/app/analytics` as unlocked links; both routes require auth and dead-end at `/sign-in`. |
| QA-F-003 | P2 | **Fixed & Deployed (Live Verified)** | Backend / Firestore | `project_evidence` query needs a composite index that is not declared anywhere; every parcel/area/project page logs a Firestore index error and issues a second query. |
| QA-F-004 | P3 | Confirmed | Routing / UX | `/app/areas/<arbitrary-slug>` renders the slug as an area name with no not-found state. |
| QA-F-005 | P3 | Confirmed | Documentation | `INTERVIEW_DECISIONS.md` duplicates ADR-QA-008/009/010 verbatim. |
| QA-F-006 | P3 | **Fixed & Deployed (Live Verified)** | Routing / product decision | Wildcard route silently redirects unknown URLs to `/` instead of a 404; needs an explicit product decision. |
| QA-F-007 | P2 | Confirmed / open | Authorization mismatch | Standard users can open `/app/analytics`, but its only data path is admin-gated (`server.ts:6080`), so every query returns 403. |
| QA-F-008 | P3 | Confirmed / open | Navigation | Locked sidebar items use `to="#"`, which React Router resolves to the **current path**, so a "locked" item still navigates. |
| QA-F-009 | P2 | Confirmed / open | Performance / resilience | A failed parcel lookup takes ~61s to leave the skeleton because `robustFetch` runs a 5-attempt exponential ladder with no overall deadline. |

Previously recorded issues **ISSUE-QA-001..005** remain in [REMEDIATION_BACKLOG.md](REMEDIATION_BACKLOG.md). They are not repeated here.

---

## QA-F-001 — Synthetic parcel presented as a live municipal record

**Severity:** P1 (integrity). **Status:** Confirmed. **Category:** GIS domain / data provenance.
**Affected:** `/app/parcel/:parcelId`; `src/source_connectors/cctOpenDataClient.ts`; `src/pages/app/ParcelDetailPage.tsx`.
**Reproduction:**
1. Sign in as the seeded standard user.
2. Navigate to `/app/parcel/QA-UNKNOWN-PARCEL` (any ID not in the cadastre).
3. Observe heading **ERF 6721**, green **LIVE RECORD** badge, address **80 Buitengracht Street, Cape Town CBD**, dataset status *"Live parcel data is loaded via CCT Open Data"*, and a risk score.

**Expected:** an unknown identifier yields a not-found state, or an explicitly labelled demo/unverified record. It must never be presented as a live municipal record.
**Observed:** `getLiveErfRecordById()` returns `getDynamicFallbackRecord()` on both not-found (`cctOpenDataClient.ts:798`) and thrown error (`:803`). That generator fabricates the erf number and street number with `Math.random()` (`cctOpenDataClient.ts:607-660`), buffers a synthetic polygon around a fixed CBD point, and marks the record `status: 'demo'` with `provenance.verificationStatus: 'demo-unverified'` (`:684`, `:722-728`). `ParcelDetailPage` ignores that provenance: the badge is unconditional on `parcelData` (`ParcelDetailPage.tsx:236`) and the status banner is unconditional on `parcelData` (`:301`).

**Why it matters:** a wrong deep link, stale bookmark, or upstream outage produces a plausible-looking erf, address, zoning and risk score for a property that does not exist. This is the exact failure class the file's own header forbids (`cctOpenDataClient.ts:75`) and the page's header records as previously fixed (`ParcelDetailPage.tsx:49`).
**Cause:** provenance is carried by the data layer but not consumed by the presentation layer. This is a UI-truth defect, not a fallback-existence defect — the fallback is intentionally used by search, compare and site-report flows.
**Recommended remediation (smallest correct):**
1. Derive the badge from `parcelData.provenance?.verificationStatus`: `LIVE RECORD` only for `verified-source-record`; otherwise `DEMO — UNVERIFIED`.
2. Make the dataset-status banner state the same condition, naming `provenance.sourceName` instead of claiming CCT Open Data.
3. Keep the fallback generator and its callers unchanged.

**Regression test:** unit test on the badge/banner selector for `verified-source-record` vs `demo-unverified`; one E2E assertion that `/app/parcel/<unknown>` never renders `LIVE RECORD`.
**Acceptance:** an unknown parcel ID renders at most one unverified/demo label and never the string `LIVE RECORD`.
**Implementation risk:** low (presentation-only, two call sites). **Approval:** required before edit.

---

## QA-F-002 — Guest navigation advertises auth-required routes

**Severity:** P2. **Status:** Confirmed. **Category:** Navigation / UX consistency.
**Affected:** `src/components/layout/CollapsibleSidebar.tsx:177,188`; routes at `src/App.tsx:255-263` and `:288`.
**Reproduction:** as a guest, open `/app/map` at 390×844, open *Portal navigation*, tap **3D Explorer**.
**Expected:** a guest sees the item locked (`href="#"`, "Sign in required"), matching the route's `RequireAuth` wrapper.
**Observed:** the item carries `public: true`, so `isLocked` is false (`CollapsibleSidebar.tsx:351`), `href` is `/app/map3d`, and the click lands on `/sign-in`. Same for **Market Analytics** (`/app/analytics`).
**Impact:** two dead-end taps for every guest; also contradicts the route comment that only `/app/map` is public-first.
**Recommended remediation:** set `public: false` on both items. **Approval:** required (source change).
**Regression test:** extend the route probe to assert locked state for both items.

---

## QA-F-003 — Undeclared Firestore composite index on `project_evidence`

**Severity:** P2. **Status:** Confirmed (degrades gracefully). **Category:** Backend / Firestore.
**Affected:** `src/hooks/useProjectEvidence.ts:73-90`; surfaced on `/app/parcel/:id`, `/app/areas/:id`, `/app/projects/:id`.
**Observed console error:** `[SafeFirestore Error] ... The query requires an index.` on a `project_evidence` query filtered by `projectId` + `ownerUid` and ordered by `createdAt desc`. The hook catches the error and re-runs the query without `orderBy`, sorting client-side (`useProjectEvidence.ts:80-90`), so evidence still renders.
**Root cause:** no `firestore.indexes.json` exists in the repository, so composite indexes are unmanaged and this one was never deployed.
**Impact:** every affected page logs a console error, pays a second round-trip, and silently loses server-side ordering. Any future code that does not implement the fallback will fail.
**Recommended remediation:** add a managed `firestore.indexes.json` with the composite index and wire it into deploy; keep the client fallback.
**Note:** this is an infrastructure change (Firebase deploy config), not a UI fix. **Approval:** required.

---

## QA-F-004 — Area deep links accept any slug

**Severity:** P3. **Status:** Confirmed. **Category:** Routing / UX.
**Observed:** `/app/areas/QA-UNKNOWN-AREA` renders heading *"QA UNKNOWN-AREA"* derived from `areaId.replace('-', ' ')` (`AreaDetailPage.tsx:98`). The page body is honest — it shows "No market source connected yet" and "Not available from source" — so no data is fabricated.
**Impact:** users cannot tell a real precinct from a typo; bookmarks and compare entries can be created for nonexistent areas.
**Recommended remediation:** validate against the area catalog and render a not-found state when absent.

---

## QA-F-005 — Duplicated ADR block in the decisions register

**Severity:** P3. **Status:** Confirmed. **Category:** Documentation.
**Observed:** `docs/qa/INTERVIEW_DECISIONS.md` contains ADR-QA-008, ADR-QA-009 and ADR-QA-010 twice (lines 81-101 and 105-125).
**Impact:** readers cannot tell which copy is authoritative; future edits may diverge.
**Recommended remediation:** delete the second copy. Docs-only, safe.

---

## QA-F-006 — Wildcard silently redirects to landing

**Severity:** P3. **Status:** Confirmed behaviour; product decision pending. **Category:** Routing.
**Observed:** `/definitely-not-a-route-qa-2026` resolves to `/` with HTTP-level success and the landing heading ("Cape Town, mapped."). Source: `<Route path="*" element={<Navigate to="/" replace />} />` (`src/App.tsx:310`).
**Impact:** a mistyped or retired URL looks like a successful navigation, so users never learn the link was wrong; analytics cannot distinguish them.
**Options:** (a) keep the redirect, (b) render a 404 page with links back, (c) redirect only unknown `/app/*` to `/app/map` and 404 elsewhere. Decision requested in the interview round.

---

## QA-F-007 — Standard users reach an analytics page whose API denies them

**Severity:** P2. **Status:** Confirmed, open. **Category:** Authorization mismatch (UI vs API).
**Affected:** `/app/analytics`; `src/pages/app/AnalyticsPage.tsx:910`; `server.ts:6080`.
**Observed:** the route is `RequireAuth`-only (any authenticated user), while `POST /api/analytics/bigquery` is `adminRequireRole(['super_admin','tenant_admin'])`. A standard user can therefore open the page and receives 403 on every query.
**Impact:** a whole page appears functional and fails at the first interaction; the failure surfaces as a generic error rather than an authorization boundary.
**Recommended remediation:** decide the boundary. Either gate the route with `RequireRole(['tenant_admin','super_admin'])` to match the API, or widen the API and re-review the data it exposes. Not changed here — it is an authorization-policy decision.

---

## QA-F-008 — "Locked" sidebar items still navigate

**Severity:** P3. **Status:** Confirmed, open. **Category:** Navigation.
**Affected:** `src/components/layout/CollapsibleSidebar.tsx:356` (`to={isLocked ? '#' : item.to}`).
**Observed:** React Router resolves the relative `"#"` against the current location, so every locked item renders `href="/app/map"` when the user is on `/app/map`. Clicking a locked item re-navigates to the current page instead of doing nothing.
**Impact:** the lock is signalled only by `opacity-40`, a lock icon and `title="Sign in required"`; the element is still an active link. Screen-reader and keyboard users get a link that appears to work.
**Recommended remediation:** render locked items as a non-interactive element (or a `<button type="button" disabled>`), not a `NavLink`.
**Evidence:** `route-integrity-probe.spec.ts` records `href=/app/map title=Sign in required` for a guest.

---

## QA-F-009 — Failed parcel lookup hangs on a skeleton for ~61 seconds

**Severity:** P2. **Status:** Confirmed, open. **Category:** Performance / resilience.
**Affected:** `src/source_connectors/cctOpenDataClient.ts` (`proxiedFetch` → `fetchJson` → `robustFetch`), `src/pages/app/ParcelDetailPage.tsx` (no fetch deadline).
**Measured:** `/app/parcel/QA-UNKNOWN-PARCEL` stayed on "Parcel (Loading)" for **61,400 ms** before showing the not-found state (local dev build, 2026-11-03, `/tmp/opencode/parcel-notfound-timing.spec.ts`).
**Cause:** `robustFetch` retries up to 5 times with exponential backoff (base 2 s, full jitter) and no overall deadline (`src/lib/robustFetch.ts:119-160`); the page passes no `AbortSignal` and has no timeout of its own.
**Impact:** a typo, stale bookmark or upstream outage leaves the user staring at a skeleton for a minute with no feedback and no cancel.
**Recommended remediation:** give the parcel lookup a bounded deadline (e.g. 8–10 s) via `AbortSignal.timeout`, then render the not-found/error state. Do not remove the retry ladder globally — other callers rely on it.
**Note:** the honest end state is already correct (QA-F-001 fix); only the latency is wrong.

---

## Evidence boundary

All six findings were reproduced against the deployed dev environment on 2026-11-03. Route and rendering behaviour is confirmed; backend authorization, Firestore rules, and data isolation are **not** established by these probes and remain covered by [AUTH_RBAC_AUDIT.md](AUTH_RBAC_AUDIT.md) and [BACKEND_API_AUDIT.md](BACKEND_API_AUDIT.md).
