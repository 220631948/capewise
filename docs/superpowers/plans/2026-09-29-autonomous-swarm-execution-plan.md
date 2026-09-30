# CapeWise Autonomous Engineering Swarm — Step-by-Step Execution Plan
**Version:** 1.0.0  
**Date:** 2026-09-29  
**Branch:** `feat/map-canvas-p0-recovery`  
**Execution Protocol:** PRAR-X (Perceive → Reason → Act → Reflect) · Doubt-Driven Development

---

## 1. Architectural Workstreams & Execution Sequence

```mermaid
flowchart TD
    subgraph PHASE_0["Pre-Flight & Baseline Audit"]
        D1["D1: DevTools MCP Baseline Screenshots (360, 375, 768, 1024, 1440px)"]
        D1 --> T0["T0: Run Existing Invariant Test Suites (215 tests)"]
    end

    subgraph PHASE_1["P0 Delivery: Search & Hydrology"]
        T0 --> P0_1["P0.1: OmniSearch ARIA 1.2 Combobox & Zoning Polish"]
        P0_1 --> P0_2["P0.2: Flood Risk Banner in RightDetailDrawer Overview"]
        P0_2 --> G1["Quality Gate 1: tsc + eslint + Playwright search test"]
    end

    subgraph PHASE_2["P1 Delivery: 3D Zoning & Comps Validation"]
        G1 --> P1_1["P1.1: 3D Massing Card Mode Toggle (Estimate vs DMS Max)"]
        P1_1 --> P1_2["P1.2: Comparable Sales Regression Test Suite"]
        P1_2 --> G2["Quality Gate 2: tsc + regression tests"]
    end

    subgraph PHASE_3["P1 Delivery: Viewport & Canvas Hardening"]
        G2 --> P1_3["P1.3: ActiveVectorLayer Schema Banner Removal"]
        P1_3 --> P1_4["P1.4: ContextualSpatialActionBar -> SpatialActionHUD"]
        P1_4 --> P1_5["P1.5: Vaul Gesture Bottom-Sheet on Mobile (<768px)"]
        P1_5 --> P1_6["P1.6: index.css overflow-x: hidden reset"]
        P1_6 --> G3["Quality Gate 3: tsc + DevTools Viewport & A11y Sweep"]
    end

    subgraph PHASE_4["Release Verification & Closeout"]
        G3 --> REV["Whole-Branch Regression & Invariant Verification"]
        REV --> DOCS["Update AGENTS.md, Backlog Matrix & Changelog"]
        DOCS --> WALK["Generate Walkthrough Artifact with Screenshots"]
    end
