<!--
 * ============================================================
 * FILE: docs/product/features/CW-EXP-001-wcag-focus-keyboard.md
 * PURPOSE:
 *   Spec for CW-EXP-001 (WCAG 2.2 AA focus ring + keyboard navigation).
 *   COMPLETE/PRODUCTION/P0 capability via Button focus ring and index.css
 *   vars. Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record focus ring and keyboard navigation inputs/outputs.
 *   - Acceptance criteria for global interactive element compliance.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: Button + index.css focus-ring path.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md EXP row; src/components/ui/Button.tsx
 *   - src/index.css focus-ring vars
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - primary-500 #0e98d9; surface-* only; no raw hex or indigo-*.
 * ============================================================
 -->
---
id: CW-EXP-001
title: WCAG 2.2 AA focus ring + keyboard navigation
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Product Experience Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-EXP-001: WCAG 2.2 AA Focus Ring + Keyboard Navigation

## Summary

COMPLETE/PRODUCTION/P0 capability providing WCAG 2.2 AA focus ring treatment
and keyboard navigation across all interactive elements.

## Current Implementation

- **Component**: `src/components/ui/Button.tsx` — focus ring reference
  implementation.
- **Tokens**: `src/index.css` — `focus-ring` vars with Tailwind v4 theme
  contract.

## Evidence

- `src/components/ui/Button.tsx` — button with focus ring compliance.
- `src/index.css` — focus-ring vars and design tokens.

## Current Behavior

- Global interactive elements expose visible focus rings with keyboard
  operability per WCAG 2.2 AA.

## Requirements

- Focus styling resolves through `focus-ring` vars; no parallel theme files.
- Surfaces use `surface-*` tokens with auto dark-mode flip; status uses
  `state-success|warning|error|info` tokens.

## Acceptance Criteria

- AC-1: Focus ring renders on interactive elements via the token path.
- AC-2: Keyboard navigation reaches all interactive surfaces.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
