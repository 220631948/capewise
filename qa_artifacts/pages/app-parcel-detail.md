# QA Gate Report: `/app/parcel/:parcelId` (ParcelDetailPage)

**Route**: `/app/parcel/:parcelId`  
**Component**: `src/pages/app/ParcelDetailPage.tsx`  
**Test URL**: `http://localhost:3000/app/parcel/1000`  
**Date**: 2026-08-27  
**Status**: ✅ **PASS — 100 / 100 / 100 / 100**

---

## Lighthouse Scores

| Category | Score | Audits |
|---|---|---|
| Accessibility | **100** | 37/37 |
| Best Practices | **100** | — |
| SEO | **100** | — |
| Agentic Browsing | **100** | — |

---

## Issues Fixed

### 1. JSX Syntax Error — Mismatched `</main>` Closing Tag
- **Severity**: Critical (page crash)
- **Root Cause**: Prior session changed opening `<main>` to `<div role="region">` at line 273 but left the closing `</main>` at line 688, causing Vite Babel parser to fail
- **Fix**: Changed `</main>` → `</div>` at line 688
- **File**: `ParcelDetailPage.tsx`

### 2. `dlitem` Audit Failures — Orphaned `<dt>`/`<dd>` Elements
- **Severity**: High (accessibility)
- **Root Cause**: `<dt>` and `<dd>` elements used without `<dl>` parent wrapper in multiple sections
- **Fix**: Converted all `<dl>`/`<dt>`/`<dd>` patterns to `<div>`/`<span>` in:
  - Parcel Summary section (lines ~320-349)
  - Zoning & Land Use Details section (lines ~395-426)
  - Proximity/nearby places grid (lines ~630-660)
- **File**: `ParcelDetailPage.tsx`

### 3. `heading-order` Audit Failure — H1→H3 Skip
- **Severity**: Medium (accessibility)
- **Root Cause**: AI-generated markdown content used `###` headings rendered as H3, but the page has H1 (title) → H3 (markdown), skipping H2
- **Fix**:
  1. Promoted "AI Parcel Synthesis" label from `<div>` to `<h2>` in `InsightPanel.tsx`
  2. Added ReactMarkdown `components` prop in `AIStreamingText.tsx` to remap markdown headings to H3, maintaining proper H1→H2→H3 hierarchy
- **Files**: `InsightPanel.tsx`, `AIStreamingText.tsx`

### 4. `color-contrast` Failure — PropertyRiskPanel Heading
- **Severity**: Medium (accessibility)
- **Root Cause**: `text-surface-400` (#94a3b8) on `bg-surface-50` (#f8fafc) has contrast ratio 2.45:1, failing 4.5:1 requirement
- **Fix**: Changed `text-surface-400` to `text-surface-600` and `<h3>` to `<h2>` for heading hierarchy
- **File**: `PropertyRiskPanel.tsx`

### 5. `landmark` Audit Failure — Nested `<main>` Elements
- **Severity**: Medium (accessibility)
- **Root Cause**: AppLayout provides the canonical `<main id="main-content">` wrapper; pages shouldn't add their own `<main>`
- **Fix**: ParcelDetailPage's content area uses `<div role="region">` instead of `<main>`
- **File**: `ParcelDetailPage.tsx`

---

## Collateral Fixes Applied

| File | Fix | Why |
|---|---|---|
| `ComparePage.tsx` | `</main>` → `</div>` at line 161 | Same mismatched closing tag bug |
| `AreaDetailPage.tsx` | `<main>` → `<div role="region">` + closing tag fix | Nested `<main>` inside AppLayout |
| `AreaIndexPage.tsx` | `<main>` → `<div role="region">` + closing tag fix | Nested `<main>` inside AppLayout |

---

## Heading Hierarchy (Verified)

```
H1: ERF MOCK-ERF-1029 (LIVE RECORD)
  H2: AI Parcel Synthesis
    H3: 🏠 Initial Technical Analysis
    H3: 💰 Valuation & Market Context
    H3: 🌍 Topography & Environment
    H3: ⚠️ Risk & Constraints
  H2: Risk Intelligence Profile
  H2: Parcel Summary
    H3: Quick Actions
    H3: Enterprise Asset
```

## DOM Landmark Structure (Verified)

```
<main id="main-content"> (AppLayout — sole <main> landmark)
  <div role="region" aria-label="Parcel Intelligence Matrix">
    [Page content]
  </div>
</main>
```

`<main>` count in DOM: **1** ✅
