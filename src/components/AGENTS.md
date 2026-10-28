<!--
FILE: src/components/AGENTS.md
PURPOSE: Scoped engineering instructions for React 19 UI components, design tokens, accessibility, and state management.
LAST-VERIFIED: 2026-10-28
CHANGE NOTES:
  - 2026-10-28: Refreshed for current state; confirmed design token contracts.
  - 2026-10-17: LPD-005 runtime-pin citation repointed from stale `src/index.css:384` to `src/index.css:457-476` (2026-10-17 dark-editorial contrast fix; +6 line drift).
  - 2026-10-09: Created per Master Task v3.0 directory-scoped instruction architecture.
-->

# CapeWise UI Component Instructions (`src/components/AGENTS.md`)

This file governs UI components, accessibility, styling, and client interaction patterns in `src/components/`, `src/pages/`, and `src/layouts/`. Universal platform rules remain in the repository root [`../../AGENTS.md`](../../AGENTS.md).

---

## 1. Component Architecture & Design System

- **Stack:** React 19, TypeScript, Tailwind CSS v4 (`@theme`), Radix UI accessible primitives.
- **Single Source of Truth for Tokens:** **`src/index.css`**.
  - **Surfaces:** Use `surface-50` through `surface-900` (they flip automatically in dark mode). Never use `white`, `black`, `slate-*` or `zinc-*` for surfaces or borders. `surface-950` is **not** a general surface: it is sanctioned only inside `.public-editorial` pages (public landing / sign-in / sources) for page shells, headers, footers and overlay scrims — carve-out **LPD-005**, `AGENTS.md` §7, runtime pin `src/index.css:457-476` — and never in authenticated app surfaces, where the light/dark flip must keep working.
  - **Primary Color:** Use `primary-500` (`#0e98d9`) and its scale. Never hardcode hex codes or use `indigo-*` directly.
  - **Semantic States:** Use `state-success`, `state-warning`, `state-error`, and `state-info`.
- **Accessibility Standards (WCAG AA):**
  - All interactive elements must support keyboard navigation and carry visible focus indicators (`focus-ring`).
  - Use semantic HTML buttons, links, and form elements before resorting to custom ARIA wrappers.
  - Form controls require accessible labels (`@radix-ui/react-label`).

---

## 2. UI State & Interaction Disciplines

1. **The 10 Core UI States (AGENTS.md §9.M):**
   Components handling remote or async data must explicitly account for:
   - `Loading`, `Success`, `Empty`, `Error`, `Unauthorized`, `Forbidden`, `Offline`, `Slow network`, `Retry`, `Partial failure`.
2. **Instant vs. Debounced Interactions:**
   - **Never debounce instant-feedback inputs:** Drawing tools, map panning, map zooming, and UI sliders must respond immediately.
   - **Debounce delayed persistence:** Search queries debounce ≥ 300ms; viewport preference pushes to Firestore debounce ≥ 2000ms (`useMapSessionPersistence`).
3. **Performance & Virtualization:**
   - Use list virtualization (`@tanstack/react-virtual`) when rendering lists with > 100 items.
   - Use skeleton loaders that match final dimensions to eliminate Cumulative Layout Shift (CLS).

---

## 3. Verification Commands

Before completing changes in `src/components/`, run and verify:

```bash
# Type check components
npx tsc --noEmit

# Lint components
npx eslint "src/components/" --quiet

# Accessibility assertion gate (requires running dev or preview server)
node scripts/qa/a11y-assert.mjs --url http://localhost:5173/sources --forbid all

# Focused color-contrast diagnostic probe (requires running server)
node scripts/qa/contrast-probe.mjs --base http://localhost:5173
```

