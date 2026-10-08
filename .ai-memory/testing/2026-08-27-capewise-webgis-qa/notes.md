# Session Memory: CapeWise WebGIS QA Orchestrator

## Overview
- Agent: `orchestrator`
- Task: CapeWise WebGIS QA, UX, A11y, Performance, and Reliability Orchestration
- Timestamp: 2026-08-27 14:55:00
- Initial Route: `/app/map`

## Decisions
1. User role: `standard_user` (`user@companya.com`) selected for initial authenticated `/app/map` testing.
2. Server Lifecycle: Run Vite / Express dev server on `http://127.0.0.1:3000`.
3. Lighthouse Target: Target 100 on Performance, A11y, Best Practices, SEO without sacrificing MapLibre/WebGL canvas fidelity or gaming scores.
4. Navigation Order: Follow real sidebar navigation hierarchy sequentially.

## Active TODO
- [x] Phase 0: Bootstrap & User Interview
- [ ] Phase 1: Dev Server Launch & Health Check
- [ ] Phase 2: Chrome DevTools MCP Authenticated Session
- [ ] Phase 3: Baseline Forensics on `/app/map`
- [ ] Phase 4: Lighthouse & Performance Fixes
- [ ] Phase 5: Gating & Next Route Navigation
