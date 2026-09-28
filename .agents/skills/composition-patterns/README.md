# React Composition Patterns

Local vendored skill snapshot for scalable React composition patterns. It helps avoid boolean-prop proliferation through compound components, lifted state, explicit variants, and React 19 API updates.

## Snapshot facts

- Skill name: `vercel-composition-patterns`
- Version: `1.0.0`
- Organization: `Engineering`
- Date: `January 2026`
- License: `MIT`
- Source of these facts: `SKILL.md` and `metadata.json` in this directory

## Directory map

```text
.agents/skills/composition-patterns/
├── AGENTS.md
├── README.md
├── SKILL.md
├── metadata.json
└── rules/
    ├── _sections.md
    ├── _template.md
    ├── architecture-avoid-boolean-props.md
    ├── architecture-compound-components.md
    ├── patterns-children-over-render-props.md
    ├── patterns-explicit-variants.md
    ├── react19-no-forwardref.md
    ├── state-context-interface.md
    ├── state-decouple-implementation.md
    └── state-lift-state.md
```

Local inventory: 8 rule files plus `_sections.md` and `_template.md`.

## Rule inventory

### Component Architecture

Impact: HIGH. Prefix: `architecture-`.

- `architecture-avoid-boolean-props.md`
- `architecture-compound-components.md`

### State Management

Impact: MEDIUM. Prefix: `state-`.

- `state-context-interface.md`
- `state-decouple-implementation.md`
- `state-lift-state.md`

### Implementation Patterns

Impact: MEDIUM. Prefix: `patterns-`.

- `patterns-children-over-render-props.md`
- `patterns-explicit-variants.md`

### React 19 APIs

Impact: MEDIUM. Prefix: `react19-`. React 19+ only.

- `react19-no-forwardref.md`

## How to use

1. Load this skill through the agent skill mechanism.
2. Read `SKILL.md` for trigger conditions and the quick reference.
3. Read the relevant file under `rules/` for rationale and incorrect/correct examples.
4. Use `AGENTS.md` for the full compiled composition-patterns document.
5. Use `rules/_template.md` when adding a new local rule.
6. Update `rules/_sections.md` only if adding or reordering a category.

## Local maintenance notes

- There is no local `package.json`, `src/`, build script, validator, or test-case extractor in this snapshot.
- Do not document `pnpm build`, `pnpm validate`, `pnpm extract-tests`, or generated `test-cases.json` here; those files and scripts are absent.
- Keep `SKILL.md`, `rules/_sections.md`, rule filenames, and this README consistent when rules change.
