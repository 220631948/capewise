<!--
FILE: docs/performance/04-SEO-AUDIT.md
PURPOSE: Indexability and search/social presentation audit of the publicly reachable CapeWise surfaces,
  with the exact probe that produced each result. Authenticated application routes are deliberately
  excluded from indexation work.
LAST-VERIFIED: 2026-10-07 against the deployed origin https://capewise-fd-dev.web.app (curl status/body +
  header probes), the source shell index.html, a repo-wide grep for title/JSON-LD mechanisms, and
  firebase.json hosting rewrites/headers. **Re-probed 2026-10-08 for the sitemap/robots rows only**
  (`/sitemap.xml`, `/robots.txt`) **and for the per-route metadata row** (rendered `document.title` on four
  public routes). SEO-004 and SEO-007 are superseded by what shipped for OPT-041, and that
  shipping produced a new finding, SEO-013. SEO-003 is superseded **in part** by what shipped for OPT-040.
  SEO-009 updated 2026-11-09 for source-verified header presence (not live-re-probed). Every other
  row still carries its 2026-10-07 evidence.
CHANGE NOTES:
  - 2026-10-08 (later probe, DNS/TLS): **the "canonical host is unreachable" explanation is falsified — it is
    reachable and answers as somebody else.** `getent hosts capewise.co.za` → `41.185.8.50`; `curl -sSI
    http://capewise.co.za/` → `301 Moved Permanently`, `Server: nginx/1.20.1` (Firebase Hosting does not
    identify as nginx); `curl -sSkI https://capewise.co.za/` → `HTTP/2 200 server: nginx/1.20.1`; and
    `openssl s_client -servername capewise.co.za` presents `subject=CN=10-1.co.za` with
    `SAN DNS:10-1.co.za, DNS:www.10-1.co.za`. The earlier `000` was curl failing certificate verification, not
    an absent host. Consequence, measured on the live SPA document
    (`curl https://capewise-fd-dev.web.app/` → `200`, contains
    `<link rel="canonical" href="https://capewise.co.za/" />` and `<meta property="og:url"
    content="https://capewise.co.za/" />`): **every public CapeWise page declares canonical, and every link
    preview declares origin, to a host that is not the CapeWise deployment and whose certificate belongs to a
    different domain**, and all 10 `sitemap.xml` `<loc>` values point there too. This is the single largest
    SEO defect in the audit and it is an infrastructure/domain-ownership matter, not an app-code matter.
    It explicitly does **not** license pointing canonical at `capewise-fd-dev.web.app`: that is a
    `web.app` preview host, migrating canonical to it would fragment whatever index exists, and §12 says
    authenticated/private surfaces must not be optimised for indexing without a product decision. Status:
    **OWNER DECISION RECORDED 2026-10-09 (QDR-016) — `capewise.co.za` IS the canonical production origin.**
    Keep all 10 `<loc>` values and the canonical/og:url declarations; do **not** migrate them to the
    `web.app` preview host. The open questions above are now answered by direct probe:
    `dig +short capewise.co.za` → `41.185.8.50`; `http://` → `301` → `https://` (`nginx/1.20.1`);
    `https://` → `200`, 5436 bytes, `<title>Domain Hosted by 1-grid</title>`; certificate
    `CN=10-1.co.za`, SAN `DNS:10-1.co.za, DNS:www.10-1.co.za`, issuer Let's Encrypt `E8`.
    So the domain is registered and pointed at a **1-grid parking page served under another domain's
    certificate** — it was never dead, and the earlier `000` was curl's TLS-verification failure against a
    mismatched SAN, which the row already declined to interpret as "dead". Positive control in the same run:
    `https://capewise-fd-dev.web.app/sitemap.xml` → `200 application/xml`.
    **Remaining work is infrastructure, not code:** attach `capewise.co.za` to the Firebase Hosting site so
    Google gets CapeWise content on a matching managed certificate. That is an out-of-scope, authorization-
    required operation for this campaign; no sitemap or canonical edit is warranted by it.
  - 2026-10-08: SEO-004 and SEO-007 struck as SUPERSEDED (old evidence retained — these rows are the record
    of what was measured, not a live status board). New **SEO-013 P1**: the deployed sitemap advertises only
    `capewise.co.za` URLs from a `capewise-fd-dev.web.app` host, and `/app/map` is now sitemap-listed without
    a recorded product decision.
  - 2026-10-08: **SEO-003 struck as SUPERSEDED IN PART.** Four public routes render four distinct
    `document.title` values on the deployed origin, so "no per-route mechanism anywhere in the app" is no
    longer true. Only *in part*, because the mechanism runs in a `useEffect`: the served HTML still carries the
    single homepage title for every route, so `SEO-005` (client-only rendering) is the reason this row cannot
    be closed.
  - 2026-10-08: **register-integrity pass.** `SEO-012` existed only as prose in the dated note and had no row in
    the findings table — added. `09` §OPT-042 cited `SEO-005` for the soft 404, but that is `SEO-006`;
    `SEO-005` (all content client-rendered, **P1**) had **no implementation task at all** as a result. Corrected
    in `09` and registered as an open gap in `00` §5.5. Rows are the register; prose is not.
  - Every finding names the command that produced it so it can be re-run before and after any change.
  - A `000` curl code from this machine proves "no response obtained here", not "the domain is dead";
    the distinction is carried into SEO-001 rather than asserted.
  - No schema.org type is proposed that the product's data cannot honestly fill.
  - 2026-11-11: Updated SEO-009 evidence line numbers (`firebase.json:107-126`, `server.ts:530-557`, `package.json:16`) after master reconciliation.
  - 2026-11-29 (SEC-CSP externalization): `index.html` carries **no** inline `<script>`,
    inline `<style>` or `style="..."` attribute any more. Every one of them was blocked and
    discarded on every deployed route, because the production CSP has no nonce and no
    `'unsafe-inline'` (and a nonce can never cover a `style=` attribute anyway). What was
    inline is now external: `public/boot-shell.css` (`index.html:15`), `public/theme-init.js`
    (`index.html:16`); the redundant inline SEO script was deleted rather than extracted
    (`src/App.tsx`'s `SeoHeroRouteGate` already applies the same `hidden` attribute).
    Consequences for this page: **the `index.html` line citations below have shifted** —
    SEO-005 `#root` is `index.html:222`, SEO-010 icons are `index.html:94-95`,
    `#seo-identity` is `index.html:200` — and **SEO-009's `verify-csp-contract.test.mjs:1-96`
    pointer is stale**: the file is now 201 lines with 6 tests (2 of them added 2026-11-29,
    asserting the zero-inline contract). The CSP policy itself is unchanged and remains
    byte-for-byte strict; `contentSecurityPolicy.ts` was deliberately not touched.
    Not live-re-probed — file:line evidence only.
  - 2026-11-09: **SEO-009 resolved (source-verified).** `firebase.json` `/**` headers now set
    `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and a full CSP (incl.
    `frame-ancestors 'none`); `server.ts` `startServer()` sets those three plus
    `Referrer-Policy` and `Permissions-Policy`. CSP parity is guarded by
    `scripts/qa/verify-csp-contract.test.mjs` (added to `test:quality`). Commit `9f842d19`
    on `feat/map-redesign-live-qa`. Not live-re-probed after this change.
-->

# 04 · SEO Audit

**Scope** — the six publicly reachable rows of [01-ROUTE-INVENTORY](./01-ROUTE-INVENTORY.md):
PAGE-001 `/`, PAGE-002 `/sign-in`, PAGE-003 `/sign-up`, PAGE-004 `/register-tenant`, PAGE-005 `/sources`,
PAGE-007 `/sources/:sourceId`, plus PAGE-008 (unmatched). `/app/**` is audited only for *keeping it out*
of the index.

## 1. What is already correct (do not "fix" these)

Verified in `index.html` and by live probe:

- `<html lang="en">` (`index.html:2`); `viewport width=device-width, initial-scale=1.0` with no
  `user-scalable=no`; `theme-color #0e98d9` (`index.html:10`).
- Open Graph **and** Twitter card sets present and internally consistent (`og:type=website`, url, title,
  description, image; `twitter:card=summary_large_image`).
- `robots.txt` served as `text/plain` with an explicit `Disallow: /api/`.
- `llms.txt` served as `text/plain` (200) — machine-readable orientation file, correctly reachable.
- `/manifest.json` 200 `application/json`, referenced by `index.html:46`.
- HTTPS with `strict-transport-security: max-age=31556926; includeSubDomains; preload`.
- `firebase.json`: `/assets/**` → `public, max-age=31536000, immutable` (content-hashed filenames, so
  this is safe and correct).

## 2. Findings

| ID | Severity | Finding | Evidence |
|---|---|---|---|
| SEO-001 | **P1** | Every public route emits the **same** `rel=canonical → https://capewise.co.za/`, and that origin returned no response from this machine | `curl … /sources` head contains `href="https://capewise.co.za/"`; `index.html:13`; `curl -s -o /dev/null -w '%{http_code}' https://capewise.co.za/` → `000` |
| SEO-002 | **P1** | `og:url`, `twitter:url`, `og:image`, `twitter:image` all resolve to the same unreachable origin, so link previews get a broken image | same block; `curl https://capewise.co.za/capewise-banner.png` → `000` |
| SEO-003 | **P1** | ~~One `<title>` and one meta description for **all** routes, with no per-route mechanism anywhere in the app~~ → **SUPERSEDED IN PART 2026-10-08: per-route metadata now works in production, but only after JavaScript runs.** Rendered titles on the deployed origin are route-specific; the **served HTML** still carries the single homepage title, so a crawler that does not execute JS still sees one title for every route (see SEO-005). | 2026-10-08 headless probe of `capewise-fd-dev.web.app`: `/` → `CapeWise GIS — Urban Property Intelligence & Municipal GIS Platform`, `/sources` → `Spatial data sources — CapeWise GIS`, `/sign-in` → `Sign in — CapeWise GIS`, `/register-tenant` → `Register an organisation — CapeWise GIS` — **4 distinct titles of 4 routes**, each with a distinct `meta[name=description]`. Mechanism is `src/hooks/useRouteMeta.ts` (applied in an effect, so it cannot affect the pre-JS document). 2026-10-07 evidence retained: `grep -rn "document.title\|useDocumentTitle\|react-helmet" src/` → 0 hits *at that time*; that grep now also matches `useRouteMeta.ts`. |
| SEO-004 | **P1** | ~~No sitemap. `/sitemap.xml` returns the SPA shell~~ → **SUPERSEDED 2026-10-08: the finding is real no more; a new defect replaced it (see SEO-013).** `https://capewise-fd-dev.web.app/sitemap.xml` now returns `http=200 type=application/xml`, 10 `<loc>` entries, 1810 bytes, **byte-identical to `public/sitemap.xml`**, and `robots.txt` carries a `Sitemap:` line. The 2026-10-07 evidence below is retained as the record of what was measured then. | 2026-10-08: `curl -w '%{http_code} %{content_type}'` → `200 application/xml`; body opens `<?xml version="1.0"…><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`. 2026-10-07 (now obsolete): body began `<!doctype html>`, robots had 7 directives and none `Sitemap`. |
| SEO-005 | **P1** | All page content is client-rendered: the served body is `<div id="root"></div>` | `index.html:116` (**now `index.html:222`** — shifted by the 2026-11-29 SEC-CSP externalization); `firebase.json` rewrites `** → /index.html`; no SSR/prerender configured for hosting |
| SEO-006 | **P2** | Soft 404 — an unknown path returns `200 text/html` carrying the homepage canonical. **Cost measured 2026-10-08:** the SPA does not show a not-found state, it **mounts the landing page** — all 4 bounce runs in the deployed matrix report `finalDisplayedUrl = /`, and the desktop bounce transferred **1,097 requests / 1,551,727 bytes**, more than `/app/map` itself. An unmatched URL is therefore the *most* expensive page on the site, which is also a duplicate-content exposure (`08` §7.4). | `curl -w '%{http_code}' /definitely-not-a-route` → `200`; `<title>` is the homepage title; `/sources/DOESNOTEXIST` → `200` too; matrix rows PAGE-008 mobile+desktop, `bounced=true`, `landed=/` |
| SEO-007 | **P2** | ~~`robots.txt` explicitly **allows** `/app` and `/app/*`~~ → **SUPERSEDED 2026-10-08.** Deployed `robots.txt` now reads `Disallow: /app/` with a single `Allow: /app/map` carve-out; the two blanket `/app` allows are gone. The carve-out itself is a live product decision, recorded as SEO-013 rather than assumed correct. | 2026-10-08 `curl https://capewise-fd-dev.web.app/robots.txt`: `Disallow: /app/`, `Allow: /app/map`, no `Allow: /app` or `Allow: /app/*`. 2026-10-07 (now obsolete): `Allow: /app`, `Allow: /app/*`. |
| SEO-008 | **P2** | No structured data of any kind | `grep -rn "application/ld+json" src/ index.html` → **0 hits**; Lighthouse `structured-data` produced no item in any report |
| SEO-009 | **P2** | ~~No CSP, `X-Content-Type-Options`, `X-Frame-Options`/`frame-ancestors`, `Referrer-Policy` or `Permissions-Policy` on the public document~~ → **RESOLVED (source-verified 2026-11-09):** `firebase.json` `/**` headers now set `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and a full `Content-Security-Policy` (incl. `frame-ancestors 'none`); `server.ts` `startServer()` middleware sets the same three plus `Referrer-Policy: strict-origin-when-cross-origin` and `Permissions-Policy`. CSP parity between the two is guarded by `scripts/qa/verify-csp-contract.test.mjs` (wired into `test:quality`). Not live-re-probed after this change; evidence is file:line only. | `firebase.json:107-126`; `server.ts:530-557`; `package.json:16` (`test:quality` script includes the new test); `scripts/qa/verify-csp-contract.test.mjs:1-201` (**6 tests**; the `:1-96` / 3-test figure cited on 2026-11-11 is stale — +2 tests on 2026-11-29 assert `index.html` carries no inline executable script (JSON-LD exempt), no inline `<style>`, no `style=` attribute, and loads `/boot-shell.css` + `/theme-init.js` externally) |
| SEO-010 | **P3** | `/favicon.ico` is absent and answers `200 text/html`; `apple-touch-icon` points at `/icon.svg` (SVG is not honoured as a touch icon by iOS) | `curl -w '%{content_type}' /favicon.ico` → `text/html`; `index.html:47-48` (**shipped as `index.html:93-95` after the 2026-11-29 SEC-CSP edit — the old range is stale**) |
| SEO-011 | **P3** | Alias URLs (`/signin`, `/signup`, bare `/admin-*`) create extra crawlable paths for the same content | `App.tsx:209,211,292-296`; currently masked because SEO-001 canonicalises everything to `/` |
| SEO-012 | **P2** | The source-catalogue detail pages are unreachable to a crawler — no anchor links into `/sources/:sourceId` anywhere | DOM probe of `/sources` finds no `a[href^="/sources/"]`; navigation is `<button onClick>` at `SourcesPage.tsx:293,338,383,428`. Full write-up in §"Dated implementation note (2026-10-07)". Filed here 2026-10-08 because it existed only as prose, outside the register. Fix is 09 §OPT-047, held for an owner decision |
| SEO-013 | **P1** | **DECIDED 2026-10-09 (QDR-016): `capewise.co.za` is the canonical production origin — keep all 10 `<loc>` values; the remaining work is Firebase Hosting custom-domain provisioning (infrastructure, authorization required), not a sitemap edit.** Probe evidence in the header note above. Original finding stands and is still open on the infrastructure side: the shipped sitemap is host-mismatched, and it invites an application route. `/sitemap.xml` is served from `capewise-fd-dev.web.app` but all 10 `<loc>` values are `capewise.co.za` URLs, and that host returned no response from this machine. The `robots.txt` on web.app advertises the foreign-host sitemap. Separately `/app/map` is now both `Allow:`-ed and sitemap-listed with `priority 0.9` — an application surface, which this audit\'s own scope says not to index unless the product explicitly asks. | `curl https://capewise-fd-dev.web.app/sitemap.xml` → `200 application/xml`, 1810 B, **byte-identical to `public/sitemap.xml`**; host census of `<loc>` = `{"capewise.co.za":10}`; `robots.txt` line `Sitemap: https://capewise.co.za/sitemap.xml`; `curl -o /dev/null -w '%{http_code}' https://capewise.co.za/` → `000` (no response obtained *here* — see the header note, this is not a claim the domain is dead). The 5 `/sources/<id>` paths are **not** stale: each id exists in `src/hooks/useSourceCatalog.ts`. |

### Detail on the two that actually cost traffic

**SEO-001/002 — canonical and social metadata point at an origin that does not answer here.**
A canonical to an unreachable host is worse than no canonical: Google honours the declaration and may
serve the unreachable URL, and social platforms fetch an `og:image` that never loads. Two honest
resolutions, and they are different work items: (a) if `capewise.co.za` *is* the intended production
domain, verify DNS/SSL/ownership and confirm it serves the app — the `000` measured here may be this
machine's DNS or egress, which is why this is stated as "no response obtained", not "domain dead"; or
(b) if `*.web.app` is the served origin today, emit the canonical for the origin that actually answers.
**UNKNOWN-TBD: whether `capewise.co.za` is live and owned.** Test before any code change: resolve and
fetch it from a second network, then decide.

**SEO-003/004/005 — the catalogue is invisible.** `/sources/:sourceId` is exactly the kind of page that
should be indexable (one page per data source, stable id, real title) and it currently ships no title,
no description, no canonical of its own, no sitemap entry, and no HTML until JavaScript runs. This is the
one place where "SPA" and "SEO" genuinely collide, and the fix must not be score gaming: the options are
per-route metadata emission at the document level (hosting-level rewrite/edge function or prerender of
the public subset) — **not** cloaking, and **not** `noindex` on content the product wants found.

### SEO-008 honest proposal

Add only types the data can fill today: `Organization` (name, url, logo = `/icon.svg` as SVG or a PNG
once created) and `WebSite` (name, url). Optionally `BreadcrumbList` on `/sources/:id`. Explicitly
**not** proposed: `RealEstateAgent`, `Property`, `Offer`, `AggregateRating` — the product displays
municipal valuation *estimates* and has no ratings, and inventing those fields would be both inaccurate
and, for valuations, actively misleading.

## 3. UNRESOLVED (needs a rendered-DOM pass, not more curl)

| Item | Why curl cannot settle it | Defined test |
|---|---|---|
| Heading hierarchy per public route (one `h1`, ordered `h2/h3`) | headings exist only after render | render `/`, `/sources`, `/sign-in` in Playwright; dump `h1–h6` tree per route |
| Internal link text quality and nav linkability | client-rendered nav | same pass; assert every footer/nav `a` has non-empty accessible text and a resolvable `href` |
| `alt` coverage on rendered images | images mount after JS | axe + manual `img[alt]` audit per route (feeds [03-ACCESSIBILITY-AUDIT](./03-ACCESSIBILITY-AUDIT.md)) |
| Whether the app already emits `noindex` for `/app/**` at runtime | guard renders redirect, meta may not change | assert `meta[name=robots]` content per route post-hydration |
| Indexation status today | needs Google | Search Console URL inspection once the property is confirmed — **outside this repo's control**, flagged for the owner |

## 4. Regression guard for the implementation phase

Any metadata change must be verified not to: break the `og`/`twitter` blocks, drop `canonical` on the
home page, alter `/robots.txt`'s `Disallow: /api/`, cause `/assets/**` to lose `immutable`, or add a
`noindex` to a page the product wants found. The probe set in §2 is re-runnable verbatim and is the
before/after instrument for [11-BEFORE-AFTER](./11-BEFORE-AFTER.md).

---

## Dated implementation note (2026-10-07) — SEO-003 partially fixed; SEO-012 added

**SEO-003 (per-route title/description) — PARTIALLY VALIDATED.** `src/hooks/useRouteMeta.ts` now sets a
distinct `<title>` and `<meta name="description">` on all six public routes, measured in the live DOM of
a production build (table in 09 §OPT-040). Two limits stay open and are stated rather than glossed:
(i) the **served HTML** still contains only the homepage pair, so a crawler that does not execute JS sees
identical metadata on every route — closing that needs pre-rendering/SSR, which is out of scope for this
SPA; (ii) `<link rel="canonical">` is **unchanged** (`https://capewise.co.za/` on every route) because the
canonical origin is still unverified from this machine, so no per-route canonical was shipped.

**SEO-012 (new, P2) — the source-catalogue detail pages are unreachable to a crawler.**
`/sources/:sourceId` exists and renders real content, but nothing links to it with an anchor:
`src/pages/SourcesPage.tsx:293,338,383,428` navigate from `<button onClick>`, and a DOM probe of
`/sources` finds no `a[href^="/sources/"]`. Effect: zero crawlable paths into the detail pages, no
internal link equity, and users cannot open a card in a new tab or copy its URL. Fix proposed as
09 §OPT-047 (`<Link>` instead of `<button onClick>`), held for owner approval because it changes the
interaction semantics of the catalogue's primary control.

**Unchanged by this pass:** SEO-001, 002, 004, 005, 007, 008, 010, 011.
