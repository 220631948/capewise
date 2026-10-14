<!--
FILE: docs/archive/seed-materials/permitwise-founder-pack/README.md
PURPOSE: Provenance and audit record for external PermitWise Founder Pack v2 and v2 Expansion seed briefs.
LAST-VERIFIED: 2026-10-14
AUTHORITY: Advisory / Evidence Archive (AGENTS.md §17, DOCUMENTATION_MAP.md §4.5)
-->

# PermitWise Founder Pack (Seed Briefs 00–39) — Provenance Descriptor

This directory records the provenance and reconciliation of the 40 external seed briefs provided in `PermitWise_Founder_Pack_v2` (files 00–24) and `PermitWise_Founder_Pack_v2_Expansion` (files 25–39).

## 1. Source Origin & Scope
- **Files:** 40 markdown and YAML seed briefs (`00_README.md` through `39_Investor_Data_Room_Expanded.md`).
- **Nature of Content:** High-level conceptual seed briefs (21 to 335 bytes each) defining product hypotheses, target customer personas, architectural concepts, and investor materials.
- **Classification:** `SEED_INPUT` / `HYPOTHESIS`. In accordance with `AGENTS.md` §17 and `DOCUMENTATION_MAP.md` §4.5, these files are **evidence and conceptual inputs, not binding technical or legal requirements**.

## 2. Reconciliation with CapeWise Reality
The preflight audit conducted on 2026-10-14 established that:
1. **Existing Foundation:** Over 70% of the envisioned capabilities (cadastre lookups, zoning rights calculations, environmental risk overlays, 3D envelope massing, AI agent core, and tamper-evident PDF reporting) are already live in CapeWise production code (`server.ts`, `src/services/`, `src/agent-core/`, PostGIS).
2. **Rejection of Microservices:** Seed briefs 05, 27, and 29 propose 6 microservices and an event bus. This was formally rejected in `docs/decisions/ADR-0017-permitwise-modular-architecture.md` in favor of an internal domain module inside CapeWise's Express modular monolith (`src/services/permitwise/`).
3. **Canonical Planning Integration:** All valid feature concepts have been incorporated into canonical CapeWise planning documents (`docs/features/permitwise/FEAT-PERM-001..004`, `docs/planning/05-PRODUCT-BACKLOG.md` items `PBI-026..PBI-035`).

## 3. Seed File Inventory & Mapping
For the complete item-by-item reconciliation matrix, see `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md` (Sources `SRC-031` through `SRC-040`).
