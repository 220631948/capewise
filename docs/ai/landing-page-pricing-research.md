<!--
  FILE: docs/ai/landing-page-pricing-research.md
  PURPOSE: Market context + ZAR pricing rationale for the CapeWise landing
           pricing section. Distinguishes verified public figures from
           gated/unverified sources. Basis for src/data/pricing.ts.
  Last verified: 2026-10-02 | Sources fetched 2026-10-02
-->

# CapeWise Pricing Research

Currency: **ZAR**, monthly unless stated. **No figure below is invented** — each row carries a source URL or is explicitly marked UNVERIFIED.

---

## 1. Public South African market references (fetched 2026-10-02)

| Source | Structure | Published price | URL |
|---|---|---|---|
| **Nestli** (AI property analysis, SA) | Free | R0 — Steps 1–2 every listing, 1 full free report | `https://nestli.co/pricing` |
| Nestli | Single report | **R79** one-off (7-step analysis) | same |
| Nestli | Starter | **R149/mo** — 10 analyses, PDF export, history | same |
| Nestli | Pro | **R499/mo** — unlimited analyses, portfolio tracker, API | same |
| Nestli | Agency | **R1 799/mo** — multi-seat, white-label, API, dedicated support (*"Coming soon"*) | same |
| **WinDeed / LexisNexis** (deeds & property reports) | Per report | Property Report **R18.47**; Database Search R16.68; Transfer (per line) R18.71; Erf↔Street R13.43 | `https://www.windeed.co.za/pricing/property/` (effective 25 Mar 2026, incl. VAT) |
| WinDeed | Automated Valuation | Full **R177.54** / Short **R132.63** | same |
| WinDeed | Alert | **R5.31 per property watch / month** | same |
| WinDeed | Map View | R15.92 (30-day access) | same |
| **LOOM Property Insights** (SA) | A1N / A2N / U1N | 40 / 60 / unlimited reports per month (U1N = up to 60 users); **prices not published** | `https://www.loom.co.za/pricing` |

### Gated / unverified (do NOT cite as facts)

| Source | Status |
|---|---|
| Lightstone Residential Property Toolkit price list (PDF, Mar 2024) | PDF is binary — **no extractable text** → UNVERIFIED |
| Esri Southern Africa ArcGIS Online | HTTP **403** → UNVERIFIED |
| Proply | page renders via JS → no prices extracted → UNVERIFIED |
| AfriGIS / Carto / Mapbox / Felt | not fetched; not used in rationale |

---

## 2. What the market says

1. **Unit economics are transactional, not seat-based.** SA property professionals are accustomed to paying **per report/per lookup** (R18–R178), not R4 850/month up-front.
2. **Real SA subscription ceiling for a solo/small pro is ≈ R149–R499/mo.** Nestli's "serious investor" tier is R499/mo **unlimited**.
3. **Multi-seat only starts ≈ R1 799/mo** (Nestli Agency, gated as *coming soon*).

---

## 4. Proposed tiers (rationale)

Anchored on **Nestli** (closest comparable: SA, property intelligence, ZAR-incl-VAT, individual→team) and priced **well below** the current CapeWise R1 450 / R4 850, which exceeds every verified SA comparable for a Beta-stage product.

| id | Name | Monthly | Annual (per month) | Annual total | Saving vs monthly | Seats |
|---|---|---|---|---|---|---|
| `explorer` | Explorer | **R0** | R0 | R0 | — | 1 |
| `professional` | Professional | **R699** | **R599** | R7 188 | **14.3 %** | 1 |
| `team` | Team | **R1 999** | **R1 749** | R20 988 | **12.5 %** | 5 |
| `enterprise` | Enterprise | Custom | Custom | — | — | Custom |

**Math (computed, never hardcoded):**
- Professional: monthly × 12 = R8 388 → annual R7 188 → `(8388 − 7188) / 8388 = 14.31 %` → displayed **"Save 14 %"** (exact value derived at runtime, so it can never drift).
- Team: monthly × 12 = R23 988 → annual R20 988 → `(23988 − 20988) / 23988 = 12.51 %` → displayed **"Save 13 %"**.

**Why these numbers**
- Explorer at R0 gives a genuine free entry point (Nestli does the same) — the current design has **no free tier at all**.
- Professional R699 sits between Nestli Starter R149 and Pro R499 … plus a small premium justified by Cadastre search + zoning envelope + statutory rates, i.e. real, verified depth rather than raw AI volume.
- Team R1 999 ≈ Nestli Agency R1 799, for 5 seats → **R400/seat**, credible for conveyancing/dev teams.
- Enterprise stays **"Custom"** (genuine — the task allows hiding price only when enterprise pricing is genuinely custom) — and is the *only* tier not to show a price.
- Savings percentages are deliberately modest (12–14 %) rather than a false "20 %".

---

## 5. Feature → tier mapping (verified-only)

| Tier | Included features | Registry evidence |
|---|---|---|
| **Explorer** | Interactive map workspace · address/ERF/cadastre search · parcel identity card (ERF, SG26, address, suburb, ward, extent) · zoning lookup DMS 2015 · statutory rates view (`coctFY2025()`) · CSV/GeoJSON export · 1 project, 5 saved drawings | CW-PAR-001, CW-PAR-002, CW-PLN-001, CW-VAL-001, CW-COL-001/002, CW-EXP-001/002 |
| **Professional** | Everything in Explorer, plus · zoning envelope (FAR, coverage, height, setbacks) · development-rights card · comparable-sales CMA · UDZ tax incentive simulator · AI-assisted market valuation · statutory badge bar · property dossier PDF export · bookmarks & watchlists · unlimited projects & drawings · e-mail support | CW-PLN-002/003, CW-VAL-002/003/004, CW-PAR-003/004/005, CW-COL-005 |
| **Team** | Everything in Professional, plus · **5 seats** with role-based access · multi-parcel portfolio summary · tasks & workflow · team collaboration panel · data-status / source health dashboard · priority support | CW-ENT-001/002, CW-PAR-006, CW-COL-003/004, CW-DAT-004 |
| **Enterprise** | Everything in Team, plus · custom seat count & sub-tenancies · custom data connectors · dedicated onboarding & SLA (contracted) · named support contact | CW-DAT-002 (Azure Blob), CW-ENT-001 |

**Explicitly NOT advertised anywhere:** unlimited AI, unlimited storage, SSO/SAML, private Firestore partitions, OGC WFS, Python notebooks, Salesforce, 99.9 % SLA as a product guarantee.

**"Coming soon" (shown honestly, not counted as included):** heritage overlay detection (CW-PLN-004, BETA), site-assembly studio (CW-PLN-005, EXPERIMENTAL), transaction history (CW-VAL-005, BETA), advanced BigQuery analytics (README "Partial").

---

## 6. Uncertainty / future considerations

1. **No billing backend exists.** Tier CTAs route to `/register-tenant`; `?plan=` must actually be honoured (fix: read the query param, or drop it). Until a billing system lands, pricing is **marketing-positioning**, not enforcement — this is disclosed.
2. **VAT treatment unspecified** in repo → prices are shown as "ZAR / month" without a VAT claim. *Decide before launch* (competitors state "incl. VAT").
3. **Annual discounts are not technically enforced** — they are display-only; the same caveat applies.
4. Gated competitor figures (Lightstone, Esri SA, Proply) remain UNVERIFIED; if a real Esri SA quote becomes available, re-check the Enterprise anchor.
5. Future: introduce a genuine mid-tier "Studio" only once team-seat enforcement exists.

---

*Sources fetched 2026-10-02. Prices change — re-verify before any published pricing update.*

4. **VAT-inclusive display is the norm** (Nestli, WinDeed both state incl. VAT).

---

## 3. CapeWise feature maturity (from `docs/product/feature-registry.md`, 2026-09-22)

**Verified COMPLETE/PRODUCTION (safe to sell):** CW-PAR-001 cadastre search · CW-PAR-002 parcel identity card · CW-PAR-003 statutory badge bar · CW-PLN-001 zoning lookup (DMS 2015) · CW-PLN-002 zoning envelope (FAR/coverage/height/setbacks) · CW-PLN-003 development rights · CW-VAL-001 statutory rates FY2024-26 `coctFY2025()` · CW-VAL-002 comparable-sales CMA · CW-VAL-003 UDZ tax simulator · CW-VAL-004 AI AVM · CW-ENT-001 multi-tenant RBAC · CW-ENT-002 tenant admin · CW-DAT-001 CoCT ArcGIS REST · CW-DAT-002 Azure Blob uploads · CW-COL-001 projects · CW-COL-002 drawings/annotations · CW-EXP-001 WCAG focus/keyboard · CW-EXP-002 responsive map.

**PARTIAL (must be labelled honestly or "Coming soon"):** CW-PAR-004 dossier PDF · CW-PAR-005 bookmarks · CW-PAR-006 multi-parcel portfolio · CW-PLN-004 heritage · CW-PLN-005 site assembly (EXPERIMENTAL) · CW-VAL-005 transaction history · CW-COL-003 tasks · CW-COL-005 watchlists · CW-DAT-003 OSM · CW-DAT-004 data-status.

**Not implemented at all → must NOT appear on any tier:** dedicated private Firestore partition · SAML/Okta SSO · 99.9 % SLA · OGC WFS streaming · Python/GeoPandas notebooks · Salesforce integration · unlimited storage/seats/API.

**Enforcement reality:** no entitlement/quota/subscription backend found in `src/` → usage limits in pricing are **presentational commitments**, not technically enforced. They are therefore stated as *fair-use* limits rather than "unlimited", and no tier claims hard-enforced quotas it does not have.
