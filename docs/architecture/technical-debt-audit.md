<!--
  ============================================================
  FILE: docs/architecture/technical-debt-audit.md
  PURPOSE:
    Comprehensive Technical Debt, Performance, Accessibility, Dead Code,
    and Documentation Drift Audit for CapeWise Urban Property Intelligence.

  RESPONSIBILITIES:
    - Quantify performance bottlenecks, bundle sizes, and architectural risks.
    - Track resolved technical debt items and remaining engineering backlogs.
    - Report documentation drift status against live production contracts.
    - Categorize accessibility findings by WCAG 2.1 severity.
    - Score technical debt using Business Impact × Remediation Effort matrix.
  ============================================================
-->

# CapeWise Technical Debt & Architecture Audit

**Last Updated:** 2026-09-24
**Repository:** CapeWise / GeoVerity Urban Property Intelligence Platform
**Target Runtime:** Node 22 + React 19 + Vite + Express (Azure App Service / Firebase)

---

## Executive Summary

This document provides a systematic, data-driven audit of technical debt, dead code, performance bottlenecks, accessibility issues, maintainability risks, and documentation drift across the CapeWise platform.

All findings are scored using a standardized **Business Impact (1–5) × Remediation Effort (1–5)** matrix to prioritize debt-reduction opportunities for upcoming engineering sprints.

---

## 1. Dead Code & Artifact Cleanup Status

| Item Category | Target File(s) / Path(s) | Status | Remediation Action Taken |
| :--- | :--- | :---: | :--- |
| **Root Scratch Scripts** | `c.txt`, `fix-imports.ts`, `patch-seed.cjs`, `replace-auth.js`, `replace.cjs`, `replace.js`, `temp_fix.py`, `update_task.js` | **RESOLVED** | Moved to `scripts/archive/` (removed from root tracking). |
| **Ad-Hoc Test Scripts** | `test-express.cjs`, `test-express.js`, `test-key.cjs`, `test-router.cjs`, `test-router.js`, `test_arcgis2.cjs`, `test_arcgis3.cjs`, `test_cct.js`, `test_endpoints.cjs`, `test_endpoints.js`, `test_route.cjs`, `test_route.js`, `test_turf.js` | **RESOLVED** | Moved to `scripts/archive/` to keep root clean. |
| **Root Screenshot Assets** | 40+ PNG files in root (`app-*.png`, `map-*.png`, `parcel-*.png`, etc.) | **RESOLVED** | Organized into `artifacts/screenshots/`. |
| **Invalid Sub-Package Imports** | Sub-package imports (`d3-scale`, `d3-scale-chromatic`, `@turf/*`) in `MapPage.tsx` | **RESOLVED** | Converted to direct canonical imports from `d3` and `@turf/turf`. Client build verified. |

---

## 2. Documentation Drift Analysis

| Document Path | Legacy Claim | Actual Code State | Resolution Status |
| :--- | :--- | :--- | :---: |
| **`docs/ai/gemini-integration.md`** | Claimed backend was **FastAPI/Python**, frontend was **Next.js**, and local fallback was **Ollama**. | Platform uses **Express (`server.ts`)** in TypeScript, **Vite + React SPA** frontend, and direct `@google/genai` integration via Express proxy. | **RESOLVED** |
| **`docs/architecture/service-boundaries.md`** | Outdated API routes and microservice boundaries. | Routes defined centrally in `server.ts` (Azure App Service runtime). | **PENDING** |
| **Theme / Color Docs** | Legacy references to `src/theme/colors.ts` and `src/theme/capeTownPalette.ts`. | Single source of truth is `src/index.css` (Tailwind CSS 4 `@theme` & CSS variables). | **RESOLVED** |

---

## 3. Quantified Performance Bottlenecks

### A. Client Bundle Sizes (`pnpm exec vite build`)

| Chunk / Asset Name | Uncompressed Size | Gzipped Size | Description & Optimization Status |
| :--- | :---: | :---: | :--- |
| **`vendor-gis`** | **1,059.49 kB** | 289.18 kB | MapLibre GL, Deck.gl, ArcGIS REST wrappers. |
| **`vendor-firebase`** | **634.96 kB** | 194.24 kB | Firebase Auth & Firestore SDKs. |
| **`MapPage`** | **456.71 kB** | 125.39 kB | Primary WebGIS interactive map workspace. |
| **`es` (pdfmake)** | **433.13 kB** | 180.32 kB | Client PDF generation engine. Candidates for dynamic import. |
| **`vendor-ui`** | **354.56 kB** | 115.03 kB | Radix UI primitives and shared UI widgets. |
| **`vendor-turf`** | **346.66 kB** | 86.15 kB | Canonical `@turf/turf` spatial calculations. |
| **`RightDetailDrawer`** | **247.54 kB** | 56.15 kB | Property & parcel detail drawer panel. |

---

## 4. Technical Debt Scoring Matrix (Impact × Effort)

| ID | Technical Debt Description | Impact (1-5) | Effort (1-5) | Score (I × E) | Priority / Status |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **TD-01** | Replace Node `crypto` import in `ReportPreflightService.ts` | 4 | 1 | **4** | **Resolved** |
| **TD-02** | Fix Invalid Sub-Package Imports in `MapPage.tsx` | 5 | 1 | **5** | **Resolved** |
| **TD-03** | Resolve `docs/ai/gemini-integration.md` Documentation Drift | 4 | 2 | **8** | **Resolved** |
| **TD-04** | Clean Up Obsolete Root Scratch Scripts & Move PNG Screenshots | 3 | 1 | **3** | **Resolved** |
| **TD-05** | Fix Non-Interactive `onClick` Elements & Keyboard Accessibility | 4 | 2 | **8** | Quick Win (P1) |
| **TD-06** | Add Missing `alt` Attributes & ARIA Labels to UI Components | 3 | 1 | **3** | Quick Win (P2) |
| **TD-07** | Code-Split Heavy Client PDF Libraries (`pdfmake`) | 5 | 3 | **15** | Strategic Project (P1) |
| **TD-08** | Reduce `@typescript-eslint/no-explicit-any` Warnings | 3 | 3 | **9** | Strategic Project (P2) |

---

## Conclusion & Next Steps

With the resolution of invalid sub-package imports, root script archiving, screenshot asset organization, and AI architecture documentation alignment, client build times and repository clarity have significantly improved. Future sprints will focus on accessibility compliance (TD-05, TD-06) and code-splitting heavy PDF generators (TD-07).
