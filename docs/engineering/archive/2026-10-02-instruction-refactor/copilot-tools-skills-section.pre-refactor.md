<!--
============================================================
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/copilot-tools-skills-section.pre-refactor.md
SNAPSHOT: Machine/operator state as of 2026-09/10, retained for
  reference. NOT a repository contract. Do not follow as instruction.
============================================================
-->

# Copilot Instructions — "Tools & skills (MCP + agent skills)" (pre-refactor snapshot)

Extracted verbatim from `copilot-instructions.pre-refactor.md` (lines 80-96,
the `.github/copilot-instructions.md` mirror) on 2026-10-02.

## Tools & skills (MCP + agent skills)

- Load a matching skill before acting; curated set includes
  frontend-design, maplibre-vector-tiles, gdal-*, spatial-analysis,
  postgis-*, firebase-*, drizzle-orm, nodejs-*, accessibility, seo,
  react-patterns, tailwind-css-patterns, typescript-advanced-types,
  git-workflow-and-versioning, verification-before-completion.
- Skills, Plugins, Connectors are separate extension layers
  (claude.ai/directory/skills|plugins|connectors); never blend;
  plugin MCP servers run alongside manual config (track by provenance).
- Configured MCP servers: context7 (library docs), chrome-devtools
  (browser debugging), github, firecrawl, engraphis, supermemory,
  cloudflare, terraform, supabase, postgres/sqlite (read-only),
  sentry, sonarqube, playwright, desktop-commander, browser-use,
  brave-search/exa/websearch/webfetch (general web research).
- Reads via Read/Grep/Glob; edits via Edit/Write; local file analysis
  via process REPLs; docs via context7 / cloudflare docs when available.
