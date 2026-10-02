<!--
FILE: docs/engineering/domains/documentation-headers.md
PURPOSE: Canonical FILE: documentation-header requirement - exact skeleton, prepend-only
  discipline, pragma placement, and exemptions (AGENTS.md §8 detail layer).
CANONICAL-FOR: src/**/*.{ts,tsx}, server.ts, scripts/**/*.{ts,tsx}
LAST-VERIFIED: 2026-10-02
CHANGE NOTES: - 2026-10-02: promoted from .claude/rules/documentation-headers.md during instruction-system refactor; fact corrections applied
-->

# Documentation Headers

Requirement upstream: AGENTS.md §8. This document is the canonical detail layer.

## Requirement

Every **source** file carries a `FILE:` documentation header as its first code comment. This
applies to both creation and edit. A file that already has a header must have it updated to
stay truthful; never leave it stale.

## Exact skeleton

Use this exact block structure (section names and border must match). Prose may vary but the
skeleton may not be changed:

```
/**
 * ============================================================
 * FILE: <path relative to repo root>
 * PURPOSE:
 *   <2-4 sentence purpose statement. What is this file, why does it exist?>
 *
 * RESPONSIBILITIES:
 *   - <bullet>
 *
 * ARCHITECTURE ROLE:
 *   <Where this sits in the app; who consumes it; what consumes it.>
 *
 * KEY ELEMENTS:
 *   - <named exports / components / functions / types>
 *
 * DEPENDENCIES:
 *   - <real import names from this file's imports, grouped>
 *   - <env vars / external services if relevant>
 *
 * DATA FLOW:
 *   Input:
 *     <what comes in: props, args, collections, API responses>
 *   Output:
 *     <what goes out: render, return values, Firestore writes, HTTP responses>
 *
 * CHANGE NOTES:
 *   - <2-4 behaviors that are non-obvious or easy to break>
 *
 * AI AGENT NOTES:
 *   - <2-4 guardrails: invariants, contracts, pitfalls, conventions to respect>
 * ============================================================
 */
```

## Rules

- **Truthful and specific**: read the whole file before writing. Describe actual exports, actual
  imports, and actual data flows. No copied boilerplate.
- **Prepend-only discipline**: only prepend/update the header block. Never modify, delete, reorder,
  or reformat existing code as part of a header change.
- **Pragma placement**: if the first lines are `/// <reference ...>`, `// @ts-...`, a shebang
  (`#!`), or `"use strict";`, keep those at the very top and insert the header AFTER them.
- **No emojis, no trailing whitespace, no tabs** inside the block.
- **Size**: ~35–60 lines for components/services; 25–45 for types/config; 20–35 for scratch/test
  scripts.
- **Verification**: after any edit, read the first 12 lines to confirm header placement, and run
  `git diff -- <file>` to confirm the header diff is additions only (or updates only to the header
  block).
- **Reference implementation**: `src/components/ui/Button.tsx`.

## Exemptions

Never add a header to:

- `functions/lib/*.js` (compiled build output, e.g. `gisAgent.js`, `index.js` and their `.map`s)
- `node_modules/`, `dist/`, and other generated output
- workflow and rules Markdown/YAML, whose bodies are not source code
  (`.claude/rules/*.md` carry YAML frontmatter, not a `FILE:` header; workflow YAML headers
  follow the same `FILE:` skeleton as any other source file)

The workflow-header status is currently mixed and is the reason the rule above is stated as an
explicit decision rather than an assumption: `.github/workflows/ci.yml` and `firestore.rules`
both carry `FILE:` headers today, while `.github/workflows/codeql.yml` and
`.github/workflows/deploy-production.yml` do not. Before claiming header coverage over
workflows, grep for `FILE:` in the specific file rather than assuming uniformity.
