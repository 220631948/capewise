# React Best Practices

Local vendored skill snapshot for React and Next.js performance optimization. It is intended for agents and LLMs writing, reviewing, refactoring, or optimizing React/Next.js code.

## Snapshot facts

- Skill name: `vercel-react-best-practices`
- Version: `1.0.0`
- Organization: `Vercel Engineering`
- Date: `January 2026`
- License: `MIT`
- Source of these facts: `SKILL.md` and `metadata.json` in this directory
- Local inventory: 70 rule files across 8 categories, excluding `rules/_sections.md` and `rules/_template.md`
- Inventory note: `metadata.json` still describes the collection as `40+ rules`; the local directory actually contains 70 rule files.

## Directory map

```text
.agents/skills/react-best-practices/
├── AGENTS.md
├── README.md
├── SKILL.md
├── metadata.json
└── rules/
    ├── _sections.md
    ├── _template.md
    ├── advanced-*.md
    ├── async-*.md
    ├── bundle-*.md
    ├── client-*.md
    ├── js-*.md
    ├── rendering-*.md
    ├── rerender-*.md
    └── server-*.md
```

## Rule inventory

### 1. Eliminating Waterfalls

Impact: CRITICAL. Prefix: `async-`.

- `async-api-routes.md`
- `async-cheap-condition-before-await.md`
- `async-defer-await.md`
- `async-dependencies.md`
- `async-parallel.md`
- `async-suspense-boundaries.md`

### 2. Bundle Size Optimization

Impact: CRITICAL. Prefix: `bundle-`.

- `bundle-analyzable-paths.md`
- `bundle-barrel-imports.md`
- `bundle-conditional.md`
- `bundle-defer-third-party.md`
- `bundle-dynamic-imports.md`
- `bundle-preload.md`

### 3. Server-Side Performance

Impact: HIGH. Prefix: `server-`.

- `server-after-nonblocking.md`
- `server-auth-actions.md`
- `server-cache-lru.md`
- `server-cache-react.md`
- `server-dedup-props.md`
- `server-hoist-static-io.md`
- `server-no-shared-module-state.md`
- `server-parallel-fetching.md`
- `server-parallel-nested-fetching.md`
- `server-serialization.md`

### 4. Client-Side Data Fetching

Impact: MEDIUM-HIGH. Prefix: `client-`.

- `client-event-listeners.md`
- `client-localstorage-schema.md`
- `client-passive-event-listeners.md`
- `client-swr-dedup.md`

### 5. Re-render Optimization

Impact: MEDIUM. Prefix: `rerender-`.

- `rerender-defer-reads.md`
- `rerender-dependencies.md`
- `rerender-derived-state-no-effect.md`
- `rerender-derived-state.md`
- `rerender-functional-setstate.md`
- `rerender-lazy-state-init.md`
- `rerender-memo-with-default-value.md`
- `rerender-memo.md`
- `rerender-move-effect-to-event.md`
- `rerender-no-inline-components.md`
- `rerender-simple-expression-in-memo.md`
- `rerender-split-combined-hooks.md`
- `rerender-transitions.md`
- `rerender-use-deferred-value.md`
- `rerender-use-ref-transient-values.md`

### 6. Rendering Performance

Impact: MEDIUM. Prefix: `rendering-`.

- `rendering-activity.md`
- `rendering-animate-svg-wrapper.md`
- `rendering-conditional-render.md`
- `rendering-content-visibility.md`
- `rendering-hoist-jsx.md`
- `rendering-hydration-no-flicker.md`
- `rendering-hydration-suppress-warning.md`
- `rendering-resource-hints.md`
- `rendering-script-defer-async.md`
- `rendering-svg-precision.md`
- `rendering-usetransition-loading.md`

### 7. JavaScript Performance

Impact: LOW-MEDIUM. Prefix: `js-`.

- `js-batch-dom-css.md`
- `js-cache-function-results.md`
- `js-cache-property-access.md`
- `js-cache-storage.md`
- `js-combine-iterations.md`
- `js-early-exit.md`
- `js-flatmap-filter.md`
- `js-hoist-regexp.md`
- `js-index-maps.md`
- `js-length-check-first.md`
- `js-min-max-loop.md`
- `js-request-idle-callback.md`
- `js-set-map-lookups.md`
- `js-tosorted-immutable.md`

### 8. Advanced Patterns

Impact: LOW. Prefix: `advanced-`.

- `advanced-effect-event-deps.md`
- `advanced-event-handler-refs.md`
- `advanced-init-once.md`
- `advanced-use-latest.md`

## How to use

1. Load this skill through the agent skill mechanism.
2. Read `SKILL.md` for trigger conditions and the quick reference.
3. Read the relevant file under `rules/` for rationale and incorrect/correct examples.
4. Use `AGENTS.md` for the full compiled best-practices document.
5. Use `rules/_template.md` when adding a new local rule.
6. Update `rules/_sections.md` only if adding or reordering a category.

## Local maintenance notes

- There is no local `package.json`, `src/`, build script, validator, test-case extractor, or `test-cases.json` in this snapshot.
- Do not document `pnpm install`, `pnpm build`, `pnpm validate`, `pnpm extract-tests`, or `pnpm dev` here; those scripts are absent.
- Keep `SKILL.md`, `rules/_sections.md`, rule filenames, and this README consistent when rules change.
