<!--
FILE: docs/ui-ux/ui-primitive-changes.md
PURPOSE: Records each shared UI primitive changed during the map UI/UX redesign
         (Subagent U2) and the reason for the change.
LAST-VERIFIED: 2026-11-07
CHANGE NOTES: Created for Subagent U2 work on branch feat/map-redesign-ui-primitives.
-->

# UI Primitive Changes — Shared UI Primitives Redesign

Scope: `src/components/ui/` primitives consumed by MapPage + `src/components/map/`.
No changes to `src/index.css` (U1 token ownership) or `src/components/map/*` (U3 map surface ownership).

## Primitives changed

### Button.tsx
**Change:** Destructive variant migrated from raw `red-600`/`red-700`/`red-500` to semantic
`state-error` / `text-surface-50` / `hover:bg-state-error/90`.
**Why:** Raw red colors are not in the sanctioned token system; `state-error` flips correctly in
dark mode and passes WCAG AA contrast on both themes. Keeps 44px touch target already present.

### Dialog.tsx
**Change:** `DialogOverlay` background changed from `bg-surface-950/50` to `bg-surface-900/50`.
**Why:** `surface-950` is sanctioned only inside `.public-editorial` (LPD-005) and must never
appear in authenticated app surfaces such as modals.

### Sheet.tsx
**Change:** `SheetTitle` text color changed from `text-surface-950` to `text-surface-900`.
**Why:** `surface-950` forbidden in authenticated app surfaces (LPD-005).

### Badge.tsx
**Change:** Destructive and success variants changed dark-mode text from `rose-300` /
`emerald-300` to `state-error` / `state-success`.
**Why:** Rose/emerald are landing-only accent colors (LPD-010); forbidden in authenticated
app surfaces. State tokens carry sanctioned semantics and flip correctly in dark mode.

### ConfidenceBadge.tsx
**Change:** All tier styles migrated from raw `emerald-500`/`blue-500`/`amber-500` to
`state-success` / `state-info` / `state-warning`. UNAVAILABLE tier already used surface
tokens and is unchanged.
**Why:** Raw accent colors are landing-only; state tokens carry sanctioned semantics for
confidence tiers (verified/information/warning) and flip correctly in dark mode.

### ProvenanceCard.tsx
**Change:** Replaced `text-white` → `text-surface-50`; `text-rose-300/rose-200` →
`text-primary-600`/`dark:text-primary-400` with `hover:underline`; `text-emerald-400` /
`text-cyan-400` / `text-purple-400` → `text-state-success` / `text-state-info`;
`hover:border-rose-500/40` → `hover:border-primary-400/40`;
`shadow-[0_4px_25px_rgba(0,0,0,0.35)]` → `shadow-elevation-3`.
**Why:** White text, raw accent colors, and inline rgba shadows are not sanctioned tokens;
all colors now come from `primary-*`, `surface-*`, and `state-*`.

### ConfirmDialog.tsx
**Change:** Destructive variant changed from `bg-red-600 text-white hover:bg-red-500` to
`bg-state-error text-surface-50 hover:bg-state-error/90`.
**Why:** Raw red is not in the token system; `state-error` flips correctly in dark mode
and passes WCAG AA on both themes.

## What was NOT changed (intentionally)
- `src/index.css` — owned by U1 (design tokens); no edits.
- `src/components/map/*` — owned by U3 (map surface); no edits.
- `Drawer.tsx`, `IconButton.tsx`, `Label.tsx`, `EmptyState.tsx`, `ErrorState.tsx`,
  `AlertDialog.tsx`, `Card.tsx` — already token-compliant; no changes needed.
- `src/pages/*` — outside U2 ownership.

## Verification
- `npx tsc --noEmit` — 0 errors required.
- `npx eslint "src/components/ui/" "src/layouts/" --quiet` — 0 errors required.
