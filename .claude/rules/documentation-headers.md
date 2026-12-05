---
description: Source FILE documentation header requirement, exact skeleton, and configuration exemption
paths:
  - "src/**/*.{ts,tsx,js,jsx,mjs}"
  - "server.ts"
  - "scripts/**/*.{ts,tsx,js,jsx,mjs}"
  - "e2e-verification/**/*.{ts,tsx,js,jsx,mjs}"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "File Documentation Headers"
2. `docs/AGENTS.md`
3. `docs/engineering/domains/documentation-headers.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Documentation Headers (adapter)

- Every source file create/edit MUST carry (or truthfully update) the exact `FILE:` header block as its first code comment; skeleton section names and borders are non-negotiable.
- Prepend-only discipline: a header change never modifies, deletes, reorders, or reformats existing code. Pragmas (`/// <reference`, `// @ts-`, shebang, `"use strict";`) stay above the header.
- Never document `functions/lib/*.js` (compiled output), `node_modules/`, `dist/`, `public/**` (vendored third-party banners, e.g. `public/maplibre-gl-*.mjs` under 3-Clause BSD, are runtime-served and must keep their own licence first); `.claude/rules/*.md` carry YAML frontmatter, not a `FILE:` header.
- Workflow header coverage is MIXED — `ci.yml` and `firestore.rules` carry `FILE:` headers, `codeql.yml` and `deploy-production.yml` do not; grep the specific file before claiming coverage.
- Verify: read the first 12 lines after editing and check `git diff -- <file>` shows header-only changes. Reference implementation: `src/components/ui/Button.tsx`.

Read `docs/engineering/domains/documentation-headers.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
