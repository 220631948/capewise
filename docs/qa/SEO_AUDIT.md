<!--
FILE: docs/qa/SEO_AUDIT.md
PURPOSE: Add current source-backed SEO, robots, sitemap and noindex findings alongside the canonical performance SEO audit.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES:
  - 2026-11-02: Records source state and reconciles it with the latest single-run Lighthouse route audit; no metadata was changed.
-->

# SEO Audit Addendum — 2026-11-02

The canonical audit remains [docs/performance/04-SEO-AUDIT.md](../performance/04-SEO-AUDIT.md). This addendum records the current route metadata and the user-confirmed `noindex` requirement for all `/app/*` surfaces, including guest-accessible `/app/map`.

## Source findings

| Area | Source evidence | Status / gap |
|---|---|---|
| Static document metadata | `index.html` declares a single title, description, canonical to `https://capewise.co.za/`, and static OG/Twitter URL, title, description and image ([index.html:10-31](../../index.html)). | `SOURCE FACT`; values are shared across SPA routes in served HTML. Canonical-domain availability was not re-probed in this workstream. |
| Public route title/description | `useRouteMeta` updates only `document.title` and `meta[name=description]` inside `useEffect`; it deliberately does not alter canonical or social metadata ([useRouteMeta.ts:45-60](../../src/hooks/useRouteMeta.ts)). Landing, sign-in/up, register-tenant, sources, and source detail call it; the public `/verify` and `/verify/:sealId` pages do not ([App.tsx:216-227](../../src/App.tsx), source usage search). | `PARTIAL`: client-side metadata exists for some public routes; served HTML remains the root metadata. Verify routes have no route-specific metadata hook in current usage. |
| `noindex` for app routes | Source search found no actual `meta name="robots"` or `noindex` directive in `src/`, `index.html`, or `public/`; `useRouteMeta` only says private routes need noindex ([useRouteMeta.ts:31-35](../../src/hooks/useRouteMeta.ts)). | **NOT IMPLEMENTED in inspected HTML/React metadata.** User-confirmed target is all `/app/*`, especially guest-capable `/app/map` ([route-navigation-accessibility-20261102.md:135-137](route-navigation-accessibility-20261102.md)). |
| `robots.txt` | Current source allows `/`, `/sources*`, auth pages and `/app/map`, then disallows `/app/` and `/api/`; it points to the canonical sitemap ([robots.txt:1-13](../../public/robots.txt)). | Rule file exists. Its `/app/map` allow and `/app/` disallow need a deliberate effective-rule review against the `/app/map` `noindex` requirement. `robots.txt` is not a page-level noindex directive. |
| Sitemap | Static sitemap has 10 entries, includes `/app/map`, uses `https://capewise.co.za/`, and has `lastmod` dates of 2026-10-07 ([sitemap.xml:1-55](../../public/sitemap.xml)). | Includes the user-designated `noindex` map route; omits public `/verify` routes. Reconcile the sitemap with canonical/indexability policy. |
| Client-rendered SPA | Firebase Hosting rewrites app routes to `index.html`; `index.html` begins with an empty `#root`, and `useRouteMeta` runs after JS ([firebase.json](../../firebase.json), [index.html:10-17](../../index.html), [useRouteMeta.ts:55-60](../../src/hooks/useRouteMeta.ts)). | Crawlers requiring pre-rendered metadata/content will receive the shared shell before executing JS. Existing canonical audit labels this as SEO-005. |

## Latest Lighthouse observations

The 2026-11-02 mobile lab runs reported SEO 92 on `/` and `/sources`, and 100 on guest `/app/map` ([route-navigation-accessibility-20261102.md:31-33](route-navigation-accessibility-20261102.md)). These are Lighthouse category scores, not proof of correct route-specific canonicals, indexability or noindex handling. One Lighthouse robots fetch timed out, while a separate read-only probe recorded `robots.txt` as HTTP 200 `text/plain` ([route-navigation-accessibility-20261102.md:37](route-navigation-accessibility-20261102.md)). Live SEO behavior was not re-probed in this task.

## Status

- Authenticated workspace route `noindex` coverage: **NOT RUN; source directive not found**.
- `/app/map` effective robots/noindex behavior: **NOT RUN; source allow/disallow conflict requires resolution**.
- Public canonical, sitemap host and deployment host consistency: **NOT RUN in this pass**; rely on dated findings in the canonical SEO audit until rechecked.
- Public `/verify` metadata/indexability and sitemap inclusion: **NOT RUN** beyond source inspection; routes exist but no `useRouteMeta` call was found.
- Structured-data validation, social preview fetch, search-console coverage/index state: **NOT RUN**.

No SEO code or sitemap changes were made by this audit.
