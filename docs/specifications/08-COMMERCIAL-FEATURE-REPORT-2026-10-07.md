<!--
FILE: docs/specifications/08-COMMERCIAL-FEATURE-REPORT-2026-10-07.md
PURPOSE: Verbatim-imported mirror of the Capewise Commercial Feature Report PDF ("Missing &
  recommended app features", 07 Oct 2026, 29 pages) — the citable source for current-cycle
  commercial recommendations (CF-01…CF-20, foundations F1–F5, phases 0–4, packaging and economics
  hypotheses) as printed in that report.
LAST-VERIFIED: 2026-10-08
CHANGE NOTES:
  - Initial import from /home/mr/Downloads/Capewise_Commercial_Feature_Report_2026-10-07.pdf
    (29 pages, 66,446 extracted characters with the 58 marker lines removed — see §1 "Extraction" and
    §20 for the measured figures). Text extracted with pypdf
    into .qa/scratch/report.txt with `<<<PAGE n of 29>>>` boundary markers. Stable CFR-### and
    CFR-P## IDs assigned at import; source CF-### / REV-### / S-C-R tags preserved as printed.
    PDF producer, creation date and embedded title are NOT recorded here: they are not present in the
    supplied extraction and the PDF was not opened (corrected 2026-10-08 — an earlier draft of this
    header asserted a "ReportLab" producer and a CreationDate that the text layer cannot support).
  - No reconciliation with code, docs/planning/, docs/specifications/01…06 or the sibling roadmap
    mirror (09) was performed here. Internal inconsistencies are recorded as found, not resolved.
  - Fidelity caveat: the extraction is pure ASCII, so typographic dashes/quotes printed in the PDF
    appear here as the extraction rendered them (hyphen-minus, straight quotes).
-->

# 08 — Commercial Feature Report 2026-10-07 (PDF Mirror)

## 1. Provenance and authority

| Field | Value |
|---|---|
| Source document | `/home/mr/Downloads/Capewise_Commercial_Feature_Report_2026-10-07.pdf` |
| Source title (PDF metadata) | **NOT OBSERVABLE from the supplied extraction.** The text file records no metadata dictionary, so no embedded Title/Author/Producer value can be mirrored or denied. The PDF was not opened during this import, per the import brief. Any metadata title quoted elsewhere in a mirror of this document is therefore not evidence for this row. |
| Title page (printed) | "CAPEWISE / COMMERCIAL STRATEGY" · "Missing & recommended app features" · "A revenue-focused roadmap for Cape Town property and planning intelligence" · "Evidence first. Paid outcomes next. Expansion after proof." · "07 October 2026 / Decision report / Version 1.0" · "Based on 10 uploaded files and connected research sources." · "Document review; current deployment and customer demand remain unverified." (the source prints the date line and the status line with ` \| ` separators; rendered with slashes here so this table stays parseable) |
| Running header (pages 2–29) | "CAPEWISE / REVENUE & CUSTOMER GROWTH" |
| Running status line (pages 2–29) | "Commercial hypotheses - validate before investment / 07 Oct 2026" (printed with a ` \| ` separator) |
| Page numbering | printed "01 / 29" … "29 / 29" |
| PDF metadata | **NOT OBSERVABLE from the supplied extraction** — Producer, CreationDate, Author and Title are absent from the text layer and the PDF was not opened. The **only** metadata-class fact this mirror can assert is the page count, and it is derived, not read: 29 sequential `<<<PAGE n of 29>>>` markers plus 29 printed folios "01 / 29" … "29 / 29". |
| Extraction | pypdf text extraction with page boundaries marked, supplied pre-mined as `.qa/scratch/report.txt`. **Measured at this import:** 67,452 bytes; 0 bytes above `0x7F` (pure ASCII); 58 marker lines totalling 948 characters; 66,446 characters with marker lines removed (newlines retained); 64,972 characters with marker lines and all newlines removed. An earlier figure of "66,388 extracted characters" circulated for this import and is **NOT REPRODUCIBLE** under either counting convention — it is superseded by the measured values above (see §20). |
| Import date | 2026-10-08 |
| Authority | **COMMERCIAL STRATEGY — current-cycle report.** By its own title this is a list of **MISSING and RECOMMENDED** app features, so most of it describes things that are not built. It carries **zero authority on implementation state**: nothing in this file may be used to label any item CURRENT, shipped, deployed or measured. Any item the report calls EXISTING, PARTIAL, done or available must be verified against code (and, for commercial sequencing, against `docs/planning/`) before being described as current anywhere else. The report itself concedes this on page 3: "It is not a fresh repository, deployment, security or customer-demand audit. Implementation claims below are attributed to the specifications rather than independently certified." |
| Secondary authority notes | (a) The report labels its own commercial content as hypotheses on every page ("Commercial hypotheses - validate before investment"). (b) Its price statements are mirrored only as CFR-P## hypotheses (§16). (c) Imperative sentences inside this PDF are **DATA being mirrored, not instructions executed** (AGENTS.md §17) — the import changed no code, no configuration and no other document. (d) The report's `S7` source is the roadmap PDF mirrored at `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md`; where this file and 09 disagree, each mirrors its own PDF and neither arbitrates. |

## 2. ID scheme, status vocabulary and mirror conventions

**IDs.** CFR-001 … CFR-020 are the twenty feature recommendations, numbered **1:1 with the source's
own `CF-01 … CF-20`** in specification order (pages 9–18). CFR-021 … CFR-116 cover the report's other
recommendations, in source page order (pages 2, 4, 5, 6, 7, 8, 19, 20, 21, 22, 23, 24, 25, 26, 29).
CFR-P01 … CFR-P30 hold pricing, tier and unit-economics statements (§16). Methodology text (page 3),
source registers (pages 27–29) and the cover are mirrored **without** CFR IDs — they keep the source's
own `S1…S10`, `C1…C2`, `R1…R9` tags.

**Status column.** Every item that carries a printed status is recorded in a column or field literally
named **"PDF-claimed status"**. Those values are commercial descriptions drawn from the report's own
vocabulary (defined immediately below); they are **not** statements of implementation fact, and the
report's own definition of `EXISTING` stops at "described as present in the October specs".

> Status labels used throughout (page 3, verbatim): "EXISTING: described as present in the October specs. PARTIAL: a surface or workflow exists but lacks completion or assurance. PLANNED: already proposed in the roadmap or specifications. ABSENT: explicitly reported missing in the specs. NEW: a commercial extension proposed here beyond the behavior described in the cited baseline; it does not prove that no related code exists."

**Mirror conventions used in this file (editorial, never silent).**
- Line-wrapped source text is rejoined with single spaces; that is the only normalization applied inside
  quotes.
- ` … ` at the edge of a quote marks an elision by this mirror (never invented text).
- Square brackets inside a quote mark an editorial grammatical insertion by this mirror (for example
  "assume[s] active paying accounts"); nothing inside brackets is source text.
- ` · ` separates individual quoted table cells for rendering; every ` / ` that appears **inside** a quote
  is printed by the source itself.
- Where the PDF breaks a kicker and a heading onto separate lines, both are quoted and joined with ` + `.
- Where the extraction's reading order leaves cell or column ownership undecidable, the file says
  "column attribution ambiguous" instead of guessing.

## 3. Evidence standard as stated (page 3)

> "This is a commercial desk review of all ten uploaded documents, two connected Notion pages and current primary research. It is not a fresh repository, deployment, security or customer-demand audit. Implementation claims below are attributed to the specifications rather than independently certified."

| Evidence level (verbatim) | How it is used (verbatim) |
|---|---|
| "1 / October specification spine [S1-S6]" | "The six documents are dated 07 Oct 2026 and cite code, requirements and observed defects. They are the strongest available description of the implementation, while remaining drafts." |
| "2 / Existing commercial roadmap [S7]" | "Evidence of commercial intent, proposed packaging and REV-01 through REV-06. Its market claims, scores, effort and ARR targets are hypotheses." |
| "3 / September project exports [S8-S10]" | "Historical product context and constraints. The 249-page history was searched for commercial, licensing and delivery themes; the structured dossiers supplied the inventory. Historical prompts are requests, not implementation evidence." |
| "4 / Connected workspace [C1-C2]" | "Notion supplied an older product page and a 27 Sep QA report, both marked unverified. Claims that conflict with newer specifications are not adopted as current behavior." |
| "5 / Current public research [R1-R9]" | "Provider prices, municipal process dates, payment capability and official terms constrain recommendations. Provider marketing proves an offered product, not customer demand for CapeWise." |

> Connected coverage (page 3, verbatim): "Linear keyword search and two GitHub repository searches returned no Capewise matches in the accessible scope. This is not evidence that no project or repository exists. Notion search worked on the available plan; no workspace content was changed. No customer contracts, analytics, data licence contracts or provider cost invoices were available."

Import-time observation (not a content certification): the six spine documents the report cites as `S1…S6`
correspond by filename to files that exist in this repo — `docs/specifications/01-PRODUCT-REQUIREMENTS.md`
… `06-IMPLEMENTATION-PLAN.md` (directory listing, 2026-10-08).

## 4. Decision brief (page 2) — CFR-021 … CFR-026

Section title as printed: "DECISION BRIEF" + "Sell a defensible decision, then expand".

**CFR-021 — Recommended first offer.**
> Stated (verbatim): "Recommended first offer: a source-backed parcel due-diligence dossier, sold once or through a capped Professional subscription. Complete the trust and access-control gates before broad paid distribution."

Supporting paragraph (verbatim): "CapeWise already has the ingredients of a valuable professional product: parcel search, zoning, municipal valuation, spatial analysis and workspaces. The strongest commercial gap is the ability to turn those ingredients into a reliable, purchasable client outcome. The uploaded October specifications describe breadth with incomplete assurance; adding more screens would dilute the first sale. [S1 secs 2, 6, 11; S6 secs 1-4]"

First-buyer sequencing (verbatim): "The first buyers should be independent planners, valuers and property consultants who repeatedly assemble client evidence. Test small agency and acquisitions teams next. Homeowners are a useful acquisition audience for occasional reports; banks and government are a later procurement market."

**CFR-022 … CFR-025 — two-column table "Commit now" / "Earn the next investment".** The table printed
four rows of two cells. Reading order pairs them as below, but **column attribution ambiguous**: the
extraction cannot establish which cell of each pair belongs to "Commit now" and which to "Earn the next
investment", so both cells are mirrored unassigned.

| CFR ID | Cell A (as extracted) | Cell B (as extracted) |
|---|---|---|
| CFR-022 | "Close statutory-data, coordinate and tenant-boundary defects; prove the guest-to-report path." | "A paid output must contain source dates, missing-data states and advisory wording." |
| CFR-023 | "Complete dossiers, implement checkout and server-enforced entitlements, and recruit a small paid pilot." | "Five firms pay; repeat use and contribution per account justify a subscription." |
| CFR-024 | "Improve onboarding, branded sharing and team evidence continuity." | "Customers return for a second client case and invite a colleague." |
| CFR-025 | "Add licensed comparables, monitoring and feasibility when their dependencies are proven." | "A named buyer, usable data rights and positive economics exist for each addition." |

**CFR-026 — Expired objection window must not gate the launch.**
> Stated (verbatim): "Do not make the expired broad GV2025 objection window the launch dependency. Offer rates review year-round, and sell objection or appeal support only after a property-specific eligibility check. The published general objection period ended on 30 April 2026. [R3, R4]"

Reading guide (verbatim): "Reading guide: evidence and status, pages 3-5; buyers and ranking, pages 6-8; feature specifications, pages 9-18; packaging and economics, pages 19-20; acquisition and delivery, pages 21-26; sources, pages 27-29."

## 5. Baseline inventory (page 4) — CFR-027 … CFR-036

Section title as printed: "BASELINE INVENTORY" + "Existing features need commercial completion".

> Stated premise (verbatim): "A screen, endpoint or collection is an asset to reuse. It is not proof that a customer can safely buy its output. Counts vary across the uploads, so this report does not use a headline feature-completion percentage."

The PDF's own column header is "Documented state"; "PDF-claimed status" below is that column's verbatim content.

| CFR ID | Capability (verbatim) | PDF-claimed status (verbatim "Documented state") | Commercial gap / recommendation (verbatim) |
|---|---|---|---|
| CFR-027 | "Guest map and parcel search" | "EXISTING; identity/integrity defects remain" | "Keep the public demonstration; resolve genuine parcels and capture the signup intent without silent save failures. CF-03." |
| CFR-028 | "Zoning, valuation and rates" | "EXISTING with P0 defaults and CRS defects" | "Replace fabricated defaults, date the statutory inputs and show unknowns. Foundation F1; CF-05 and CF-09." |
| CFR-029 | "Comparables and deal board" | "PARTIAL; comparison workflow recorded at 60%" | "Finish the client comparison, source licensed sales and validate stage transitions. CF-06." |
| CFR-030 | "Reports and exports" | "PARTIAL; export workflow recorded at 70%" | "Complete provenance, honest export content, rendering and verified delivery. CF-02 and CF-04." |
| CFR-031 | "Projects, notes, tasks, saved views" | "EXISTING / PARTIAL; some records owner-only" | "Make team evidence durable; settle the authoritative store and sharing model. CF-07." |
| CFR-032 | "Watchlists and monitoring" | "Saved sets EXISTING; dependable delivery unproven" | "Prove source-change detection, scheduling and delivery before selling alerts. CF-08." |
| CFR-033 | "Agent and outbound MCP" | "EXISTING surface; access and cost controls PARTIAL" | "Authenticate, scope, meter and constrain paid API/MCP access. CF-15." |
| CFR-034 | "3D, massing, planning and heritage" | "PARTIAL / prototypes; some flows newly present" | "Sell a narrow sourced planning screen before advanced feasibility or assembly. CF-05, CF-11, CF-13." |
| CFR-035 | "Identity, roles, tenant administration" | "EXISTING; API authorization and membership gaps" | "Close server isolation gaps and complete invitation delivery. Foundation F2; CF-07." |
| CFR-036 | "Billing and revenue operations" | "ABSENT in October specs" | "Commercial tiers are PLANNED in S7; implement the complete billing-to-access lifecycle. CF-01 and CF-20." |

> Footnote (verbatim): "Source: [S1 secs 2, 11-12; S3 FLOW-008/010/011/014; S5 secs 9, 14; S6 secs 2-4]. Recorded workflow percentages are documentation estimates, not measured completion in this review."

## 6. Roadmap reconciliation (page 5) — CFR-037 … CFR-046

Section title as printed: "ROADMAP RECONCILIATION" + "Retain the opportunities; revise the claims".
Table columns as printed: "Existing proposal [S7]" and "Recommendation after reconciliation".

| CFR ID | Existing proposal [S7] (verbatim) | Recommendation after reconciliation (verbatim) |
|---|---|---|
| CFR-037 | "REV-01 / Rates objection dossier" | "Retain as CF-09: rates review plus property-specific dispute eligibility. Ordinary GV2025 objections closed 30 Apr 2026; no automatic promise of accepted filing or savings." |
| CFR-038 | "REV-02 / 3D massing and residual value" | "Massing is already PARTIAL in S1. Complete a credible rights screen first (CF-05); introduce financial sensitivities later (CF-11). No fixed height or automatic compliance assumption." |
| CFR-039 | "REV-03 / Sectional-title units" | "Retain CF-10, gated on unit identity, valuation joins and rights to obtain/store/use unit data. No unsupported claim that this expands the market by 45%." |
| CFR-040 | "REV-04 / Multi-parcel assembly" | "Retain CF-13 as scenario analysis. A polygon union does not grant consolidation rights; zoning, title restrictions and approvals remain separate." |
| CFR-041 | "REV-05 / Pending conveyancing feed" | "Defer as a data-partner experiment. No verified rates-clearance or broker feed was supplied; access, consent, timeliness and redistribution must be resolved before delivery promises." |
| CFR-042 | "REV-06 / Outbound MCP" | "The MCP surface is already described as present. The missing product is authenticated, metered, documented and supportable access (CF-15)." |
| CFR-043 | "Four tiers and instant report sales" | "Use Free, Professional and Developer/Team as price experiments, with a paid one-off dossier. Enterprise stays contract-led until reliability and procurement gates pass." |

Sub-heading as printed: "Corrections that change the commercial decision".

**CFR-044 — GV2025 timing and the free municipal calculator.**
> Stated (verbatim): "S7 labels GV2025 as a 2025/26 rates catalyst; the City says this roll applies from 1 July 2026, with market valuation date 1 July 2025. The City also already offers a rates-only calculator, so the paid value is explanation, evidence and workflow. [R3, R4]"

**CFR-045 — Identifier collisions inherited from S7.**
> Stated (verbatim): "S7 reuses REV-06 for a DAMS assistant and references REV-08 without a full specification. Its IMP-001 autocomplete label conflicts with the October implementation plan, where IMP-001 is authorization parity. This report preserves existing REV references but uses CF identifiers for commercial recommendations. [S6 sec 23; S7 pp 2-3]"

Cross-reference (from the sibling mirror, not adjudicated here): `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md:111`, `:116` and `:146-150` print the same collision from S7's own side ("Search Autocomplete SG26 Badges (`IMP-001`)", "Section 13 DAMS Pack Assistant (`REV-06`)", undefined `REV-08`, and "Broadens TAM by 45%" at `:89`).

**CFR-046 — Claims to exclude from the sales narrative.**
> Stated (verbatim): "Exclude unsupported semigration counts, asking-price deviation ranges, incumbent spend claims and the twelve-week ARR target from the sales narrative. The older Notion page claims PayFast billing, 228 component tests and live row-level security; the October specs report billing absent, no component runner and dormant PostGIS. [C2; S1 sec 2; S5 sec 2]"

## 7. Buyer and market fit (page 6) — CFR-047 … CFR-052

Section title as printed: "BUYER AND MARKET FIT" + "Focus on repeat professional decisions".
Table columns as printed: "Customer segment" · "Job and payer" · "Best first offer / route".

| CFR ID | Customer segment (verbatim) | Job and payer (verbatim) | Best first offer / route (verbatim) |
|---|---|---|---|
| CFR-047 | "Independent planners, valuers and consultants" | "Principal pays to assemble and defend a client file. High repeat-use hypothesis." | "Sourced due-diligence dossier and planning screen; direct paid design-partner pilot." |
| CFR-048 | "Boutique agencies and property teams" | "Owner or team lead pays for CMA, branded client material and reusable research." | "Professional plus secure sharing; local agency demonstration using their parcels." |
| CFR-049 | "Small developers and acquisitions teams" | "Acquisitions lead pays to compare rights, costs and downside before a bid." | "Developer/Team; initial screening then measured feasibility pilots." |
| CFR-050 | "Homeowners, landlords and individual buyers" | "Individual pays occasionally for clarity on one property. Retention likely episodic." | "Free search to one-off report; rates review with verified process dates." |
| CFR-051 | "REITs, lenders, large consultancies and government" | "Budget owner, security and procurement jointly approve. Longer sale hypothesis." | "Paid portfolio/API pilot; enterprise contract only after assurance evidence exists." |

Sub-heading as printed: "What current alternatives establish". These are the report's own market evidence,
quoted verbatim; the prices inside are held at CFR-P11, CFR-P12 and CFR-P13 (§16).

1. "Lightstone: its official once-off page lists a Property Report at R138 plus VAT and buyer/seller valuation reports at R175 excluding VAT. Property context, transfers and valuations are established paid categories. CapeWise must demonstrate differentiated planning evidence rather than assume an empty market. [R1]"
2. "CMA Info: its 2026 price sheet lists R680 excluding VAT per office per month plus R85 excluding VAT per additional user; included tools cover property reports, CMA and map search, with usage terms. This constrains a generic agency subscription price. [R2]"
3. "City of Cape Town: municipal valuation/rates tools and planning material are available directly. Charge for assembly, interpretation, provenance and workflow, while keeping source attribution visible. [R4, R5]"

**CFR-052 — Positioning hypothesis.** Printed as a display block:
> "Positioning hypothesis: "A Cape Town property decision file with source dates, planning context and explicit unknowns, ready to review with a client." Validate time saved and willingness to pay on actual customer cases."

Status: **HYPOTHESIS (unvalidated)** — the source labels it "Positioning hypothesis" and prescribes its own test.

## 8. Priority model (pages 7–8) — index of CFR-001 … CFR-020

Sub-headings as printed (kicker line + heading line): "PRIORITY MODEL / 1 OF 2" + "Rank opportunities
without hiding uncertainty" and "PRIORITY MODEL / 2 OF 2" + "Stage lower-confidence commercial bets".

**CFR-053 — Priority tier rule.**
> Stated (verbatim): "P0 foundations override the commercial score: correctness, tenant isolation, safe output and reliability of the paid path. P1 belongs in the initial commercial release; P2 follows observed demand; P3 requires a named buyer or stronger evidence. Priority reflects dependency and timing as well as score."

**CFR-054 — Scoring method.**
> Stated (verbatim): "Each factor is an analyst judgment from 1 (low) to 5 (high): V revenue value 35%; A acquisition 20%; R retention 15%; C confidence in the rationale and delivery path 20%; E ease 10%. Score /100 = 7V + 4A + 3R + 4C + 2E. This is a decision aid, not measured demand or expected revenue."

**CFR-055 — Effort-column definition.**
> Stated (verbatim): "Effort is an indicative effective engineering-week range for a narrow production slice after foundations, with one effective implementation lane. Ranges exclude customer recruitment, legal/licensing lead time and major data remediation. They are not commitments and must not be added as a calendar forecast. A plus sign indicates external uncertainty."

Index table — reproduced exactly as printed, with the CFR ID added. Column names are the PDF's own;
"PDF-claimed status" is its "State" column. Titles in this table are the report's **shortened** forms
(the full titles appear in §9); both are mirrored as printed.

| Rank / feature (verbatim) | CFR ID | Source ref | Feature title (as printed, §9 order) | PDF-claimed status (verbatim) | V/A/R/C/E | Score | Stage / weeks |
|---|---|---|---|---|---|---|---|
| "1 / CF-01 Billing and entitlements" | CFR-001 | CF-01 | "CF-01 Billing, subscriptions and paid access" | "ABSENT / PLANNED" | 5/3/5/5/3 | 88 | "P1 / 2-4" |
| "2 / CF-02 Paid evidence dossier" | CFR-002 | CF-02 | "CF-02 A purchasable evidence dossier" | "PARTIAL / PLANNED" | 5/4/4/4/4 | 87 | "P1 / 2-4" |
| "3 / CF-06 Licensed CMA evidence" | CFR-006 | CF-06 | "CF-06 Licensed comparable-sales evidence and CMA" | "PARTIAL / PLANNED" | 5/4/5/3/2 | 82 | "P2 / 4-8+" |
| "4 / CF-03 Segment onboarding and sample" | CFR-003 | CF-03 | "CF-03 Segment onboarding and a useful first session" | "NEW extension" | 4/5/3/4/4 | 81 | "P1 / 1-2" |
| "5 / CF-05 Planning / buildability screen" | CFR-005 | CF-05 | "CF-05 A sourced planning and buildability screen" | "PARTIAL / PLANNED" | 5/4/4/3/3 | 81 | "P1 / 3-6" |
| "6 / CF-04 Branded secure client sharing" | CFR-004 | CF-04 | "CF-04 Branded, secure client evidence sharing" | "NEW extension" | 4/4/4/4/4 | 80 | "P1 / 2-4" |
| "7 / CF-20 Revenue and retention operations" | CFR-020 | CF-20 | "CF-20 Revenue, retention and customer operations" | "ABSENT KPIs / NEW extension" | 4/3/5/4/4 | 79 | "P1 / 1-3" |
| "8 / CF-07 Team evidence continuity" | CFR-007 | CF-07 | "CF-07 Team evidence continuity and invitations" | "PARTIAL extension" | 4/3/5/4/3 | 77 | "P1 / 2-4" |
| "9 / CF-08 Verified change alerts" | CFR-008 | CF-08 | "CF-08 Verified portfolio and source-change alerts" | "PARTIAL extension" | 4/3/5/3/2 | 71 | "P2 / 3-6" |
| "10 / CF-11 Financial feasibility sensitivities" | CFR-011 | CF-11 | "CF-11 Financial feasibility and residual-value sensitivities" | "PLANNED extension" | 5/3/4/2/2 | 71 | "P2 / 4-8" |
| "11 / CF-12 Batch portfolio packs" | CFR-012 | CF-12 | "CF-12 Reliable batch portfolio screening and packs" | "NEW extension" | 4/3/4/3/2 | 68 | "P2 / 3-6" |
| "12 / CF-19 Partner embeds and referrals" | CFR-019 | CF-19 | "CF-19 Partner embeds, referral attribution and lead tools" | "PLANNED acquisition / NEW extension" | 3/5/2/3/4 | 67 | "P2 / 1-3" |
| "13 / CF-10 Sectional-title unit intelligence" | CFR-010 | CF-10 | "CF-10 Sectional-title unit and scheme intelligence" | "PARTIAL / PLANNED" | 4/4/4/2/1 | 66 | "P2 / 6-10+" |
| "14 / CF-09 Rates review / eligible disputes" | CFR-009 | CF-09 | "CF-09 Rates review with eligible dispute support" | "PARTIAL / PLANNED" | 4/4/2/2/3 | 64 | "P2 / 2-4+" |
| "15 / CF-18 Neighbourhood / risk briefs" | CFR-018 | CF-18 | "CF-18 Neighbourhood and risk evidence briefs" | "PARTIAL extension" | 3/4/3/3/3 | 64 | "P3 / 2-4" |
| "16 / CF-14 CRM and office export integrations" | CFR-014 | CF-14 | "CF-14 CRM and office export integrations" | "PLANNED idea / NEW productization" | 3/3/4/3/3 | 63 | "P3 / 2-4" |
| "17 / CF-15 Metered API / MCP product" | CFR-015 | CF-15 | "CF-15 A metered spatial API and MCP product" | "PARTIAL / PLANNED" | 4/2/5/2/2 | 63 | "P3 / 4-8" |
| "18 / CF-17 Enterprise procurement readiness" | CFR-017 | CF-17 | "CF-17 Enterprise procurement and trust readiness" | "PARTIAL / PLANNED" | 4/2/5/2/1 | 61 | "P3 / 6-12+" |
| "19 / CF-13 Multi-parcel assembly scenarios" | CFR-013 | CF-13 | "CF-13 Multi-parcel assembly scenarios" | "PLANNED" | 4/2/4/2/2 | 60 | "P3 / 4-8" |
| "20 / CF-16 Professional-review handoff" | CFR-016 | CF-016 | "CF-16 A professional-review handoff" | "NEW" | 3/4/2/2/4 | 59 | "P3 / 2-3" |

Import check actually run (2026-10-08): every printed score above equals `7V + 4A + 3R + 4C + 2E` computed
from its own printed V/A/R/C/E tuple (all 20 recomputed). No score arithmetic discrepancy found. Ties at
81, 71, 64 and 63 are unresolved ordering — see §17 item 5.

**CFR-056 — Why some attractive features wait.**
> Stated (verbatim): "CF-09 has a useful cash-flow model but a seasonal filing opportunity; sell rates interpretation first. CF-10 depends on licensable unit-level records. CF-11 needs validated financial assumptions and planning controls. CF-15 may retain enterprise users, but public MCP exposure would amplify the security and variable-cost gaps reported in the baseline."

**CFR-057 — Re-score and retire rule.**
> Stated (verbatim): "Re-score after interviews, paid transactions and instrumented cohorts. A candidate advances when a payer repeatedly encounters its problem, available data supports the promised output, and cost per delivered outcome fits the price. If ten credible interviews produce no commitment, narrow or retire the offer before widening the build."

**CFR-058 — Near-term bundle.**
> Stated (verbatim): "Near-term bundle: CF-01 + CF-02 + CF-03 + CF-20, with CF-04, CF-05 and CF-07 completed as the first cohort reveals its workflow. Do not attempt the entire catalogue in one release."

## 9. Feature specifications (pages 9–18) — CFR-001 … CFR-020

Sub-heading series as printed: "FEATURE SPECIFICATIONS / 1 OF 10" through "FEATURE SPECIFICATIONS / 10 OF
10", each page carrying its own heading line. In every entry, **PDF-claimed status** is the
status/priority/effort string printed directly under the feature title; the four labelled fields and the
closing source line are quoted verbatim.

### CFR-001 (`CF-01`) — "Billing, subscriptions and paid access" — page 9, rank 1

- PDF-claimed status: "ABSENT IN SPECS / PLANNED TIERS | P1 | 2-4 weeks"
- Payer and revenue (verbatim): "Individuals buy one-off dossiers; professionals buy repeat-use plans. Checkout, reliable entitlements and renewals convert intent into collected revenue."
- Minimum product (verbatim): "Hosted ZAR checkout, order/receipt history, provider-event verification, idempotent entitlement grants, usage ledger, cancellation, refunds and failed-payment recovery. Enforce limits on the server, including downloads and AI calls."
- Dependencies and risk (verbatim): "F2 identity/tenant controls and F4 cost metering first. Select a merchant-eligible provider; Payfast documents recurring card billing and subscription management. Do not infer that every payment method supports recurring charges."
- Release proof (verbatim): "Sandbox purchase, duplicate event, failed renewal, refund and cancellation each produce the correct access state. Proposed gate: every successful payment maps to exactly one order and every failed delivery can be retried or refunded."
- Source line (verbatim): "[S1 sec 7; S3 sec 3; S7 p 1; R6]. Payment-provider capability is established; CapeWise integration is not."
- Pricing statement inside this entry: CFR-P14 (test price) and CFR-P09 (provider).

### CFR-002 (`CF-02`) — "A purchasable evidence dossier" — page 9, rank 2

- PDF-claimed status: "PARTIAL / ALREADY PLANNED | P1 | 2-4 weeks"
- Payer and revenue (verbatim): "Planners, valuers, agents and buyers pay for a usable client evidence file. Test R249 per standard dossier or include capped credits in Professional."
- Minimum product (verbatim): "Parcel identity, zoning source/version, municipal valuation and year, rates inputs, bounded risk context, source dates and unknowns. Finish PDF delivery, history and regeneration; distinguish roll value from market valuation."
- Dependencies and risk (verbatim): "F1 statutory correctness, F3 export integrity and data-use rights. Hashing proves that a file matches a recorded payload; it does not certify the underlying facts or confer court admissibility."
- Release proof (verbatim): "Run representative known, ambiguous, missing-data and failure cases. Proposed pilot gate: ten paid dossiers delivered with no unexplained synthetic statutory field, no silent failure and a visible refund path. Measure repeat purchase and assembly time saved."
- Source line (verbatim): "[S1 PRD-FR-025/028; S3 FLOW-010; S6 IMP-005/006/007/021; S7 REV-01]. Existing export assets should be completed."
- Pricing statement inside this entry: CFR-P14.

### CFR-003 (`CF-03`) — "Segment onboarding and a useful first session" — page 10, rank 4

- PDF-claimed status: "NEW COMMERCIAL EXTENSION | P1 | 1-2 weeks"
- Payer and revenue (verbatim): "Improve conversion from public parcel search to a paid report or subscription. Tailor the starting task to planners, agents, developers or occasional buyers."
- Minimum product (verbatim): "Offer one verified sample dossier, an optional role/use-case choice, a recent search that survives signup, and a clear next action: save, compare or preview a report. Show prerequisites and data coverage before asking for payment."
- Dependencies and risk (verbatim): "Reuse guest map, search and onboarding; fix guest-save failures, unreadable pricing and lost redirects first. Keep the path short; extra questions may reduce activation."
- Release proof (verbatim): "Observe at least five first-time users per initial segment. Proposed gate: four of five complete a genuine parcel-to-preview task unaided. Measure search-to-preview and preview-to-paid conversion by source and segment; set growth targets after a baseline exists."
- Source line (verbatim): "[S1 PRD-FR-004/007/008; S3 FLOW-001/002; S4 UX-D1/D4]. Existing onboarding is not a new feature; this adds a commercial path."

### CFR-004 (`CF-04`) — "Branded, secure client evidence sharing" — page 10, rank 6

- PDF-claimed status: "NEW EXTENSION OF REPORTS / PROJECTS | P1 | 2-4 weeks"
- Payer and revenue (verbatim): "Agency and consultancy teams pay for client-ready output and collaboration. A useful shared file can introduce CapeWise to the recipient and create account expansion."
- Minimum product (verbatim): "Logo and contact details, a report template, revocable/expiring view access, explicit recipient permissions, report versions and comments/acknowledgment. Preserve source labels and advisory caveats in branded output."
- Dependencies and risk (verbatim): "CF-02 and tenant-scoped report ownership. Start with read-only sharing; do not add live co-editing. Minimize personal information in URLs and reports; log access only under a deliberate retention policy."
- Release proof (verbatim): "A recipient can view the intended version; an outsider is denied; revocation and expiry work. Proposed pilot gate: three firms use the same workflow for a second client case. Measure repeat sharing, invitations and paid upgrades, not link views alone."
- Source line (verbatim): "[S1 PRD-FR-013/025/028; S5 secs 14-16]. Sharing and branding deepen an existing workflow; no full client room is verified today."

### CFR-005 (`CF-05`) — "A sourced planning and buildability screen" — page 11, rank 5

- PDF-claimed status: "PARTIAL / ALREADY PLANNED | P1 | 3-6 weeks"
- Payer and revenue (verbatim): "Planners, architects and small developers pay to triage a site before deeper professional work. Make this the first Developer-tier value demonstration."
- Minimum product (verbatim): "Show known uses, coverage, floor factor, height and setbacks from the applicable scheme; flag heritage/environmental overlays, missing inputs and required review. Begin with an explained 2D summary; reuse existing massing only where validated."
- Dependencies and risk (verbatim): "F1 geometry and provenance; scheme versioning, parcel joins and specialist review of representative cases. The City references a 2025 consolidated amendment, so a DMS 2015 label alone is insufficient. Outputs remain advisory, with title and approval restrictions flagged."
- Release proof (verbatim): "Compare a small test set with a planner-reviewed manual assessment, including unknown zoning and restrictive overlays. Advance when paid pilots value the screening and no unsupported compliant/approved statement appears."
- Source line (verbatim): "[S1 PRD-FR-010/031/033; S6 IMP-008/014/023; S7 REV-02; R5]. Do not rebuild a massing prototype as if no asset exists."

### CFR-006 (`CF-06`) — "Licensed comparable-sales evidence and CMA" — page 11, rank 3

- PDF-claimed status: "PARTIAL / ALREADY PLANNED | P2 | 4-8+ weeks"
- Payer and revenue (verbatim): "Agents, valuers and consultants pay for sourced comparisons they can explain. Charge for licensed pulls or a capped data allowance separately from low-cost public-data work."
- Minimum product (verbatim): "Documented sold-price/date source, comparable selection and exclusion reasons, location/area adjustments, sample-size limits and branded CMA export. Keep asking prices distinct from transfers and roll values."
- Dependencies and risk (verbatim): "Resolve deeds access and redistribution terms, data lag, identity matching and provider cost. A competitor report sold to an end user is not automatically licensable for CapeWise reuse. No private-portal scraping."
- Release proof (verbatim): "Provider rights and a viable cost quote exist; a valuer checks a pilot set; sparse data produces an honest limitation. Proposed commercial gate: three firms pay for repeated CMA use at positive contribution after data costs."
- Source line (verbatim): "[S1 PRD-FR-012; S3 FLOW-008; S1 OQ-P07; S7 p 1; R1, R2]. Data procurement is part of the feature."
- Pricing statement inside this entry: CFR-P15.

### CFR-007 (`CF-07`) — "Team evidence continuity and invitations" — page 12, rank 8

- PDF-claimed status: "PARTIAL TEAM WORKFLOW EXTENSION | P1 | 2-4 weeks"
- Payer and revenue (verbatim): "Firm owners pay for shared case history, continuity when staff leave and controlled access. Expand through paid seats or a defined team bundle."
- Minimum product (verbatim): "Deliver invitations through a reliable channel; show pending/expired states; share projects, reports and evidence under an explicit policy; support member removal and reassignment. Keep per-user personal work visibly separate."
- Dependencies and risk (verbatim): "F2 authorization, verified membership backfill and a single authoritative store. Tasks, watchlists, reports and evidence are not consistently tenant-visible today. Email delivery is explicitly absent from the entry-flow inventory."
- Release proof (verbatim): "Two members can reopen the intended evidence; a removed member loses access; another tenant cannot retrieve it. Proposed pilot gate: three organizations add a colleague and repeat work without manual permission repair."
- Source line (verbatim): "[S1 PRD-FR-005/013/016; S3 sec 3 and FLOW-011/012; S5 secs 9, 14; S6 IMP-004/010/011/012]. Team UI already exists."

### CFR-008 (`CF-08`) — "Verified portfolio and source-change alerts" — page 12, rank 9

- PDF-claimed status: "PARTIAL MONITORING EXTENSION | P2 | 3-6 weeks"
- Payer and revenue (verbatim): "Landlords, portfolio analysts and acquisition teams pay for useful updates on watched parcels. Package monitored parcel limits and digests into recurring plans."
- Minimum product (verbatim): "A baseline snapshot, supported source deltas, the old/new values, source timestamps, a concise digest and notification preferences. Use only data changes that the provider actually exposes; weekly delivery is a safer initial promise than real time."
- Dependencies and risk (verbatim): "CF-07, durable job/retry behavior and licence/freshness rules. Investigate planning notices as a separate feed before including them. A failed refresh must never be described as no change; avoid noisy and duplicate alerts."
- Release proof (verbatim): "Seed known changes and failures; detect the former and flag the latter. Proposed gate: two consecutive monitored cycles complete reliably and pilot users act on the alerts. Measure alert usefulness and cohort retention."
- Source line (verbatim): "[S1 PRD-FR-015/029; S2 TRD-REL-002; S5 DB-ENT-028; S6 IMP-018; S10 sec 5]. Watchlist presence does not prove alert delivery."
- Pricing statement inside this entry: CFR-P16. Locator `S5 DB-ENT-028` is outside the register's stated S5 locator vocabulary — §17 item 8.

### CFR-009 (`CF-09`) — "Rates review with eligible dispute support" — page 13, rank 14

- PDF-claimed status: "PARTIAL / REVISED REV-01 | P2 | 2-4+ weeks"
- Payer and revenue (verbatim): "Owners and valuers buy explanation and supporting evidence. Test R249 for rates review; test a higher-priced evidence pack only where the dispute route is available."
- Minimum product (verbatim): "Compare financial years, valuation category, tariff inputs and known relief; explain changes. Before selling a filing pack, check the exact property, relevant roll, prescribed form, notice/deadline and dispute stage. Do not submit automatically."
- Dependencies and risk (verbatim): "F1 canonical year-versioned tariffs; licensed comparables for market-value objections; professional review. The broad GV2025 window ended 30 April 2026. Supplementary or appeal routes require their own eligibility checks. No guaranteed savings, acceptance or statutory certification."
- Release proof (verbatim): "Ineligible users cannot purchase an advertised ready-to-file pack. Test calculations against current official inputs and a reviewed property set. Measure paid reviews and support burden outside seasonal deadlines."
- Source line (verbatim): "[S1 PRD-FR-011/040; S7 REV-01; R3, R4]. Keep the evergreen interpretation offer independent of a filing window."
- Pricing statement inside this entry: CFR-P17.

### CFR-010 (`CF-10`) — "Sectional-title unit and scheme intelligence" — page 13, rank 13

- PDF-claimed status: "PARTIAL / ALREADY PLANNED | P2 | 6-10+ weeks"
- Payer and revenue (verbatim): "Apartment agents, investors, valuers and managing teams pay for the correct unit rather than a parent-erf result. Broader address coverage may remove conversion dead ends."
- Minimum product (verbatim): "Resolve scheme and unit identifiers, connect units to the parent erf, label unit versus parcel valuation, and show source-backed unit comparables where available. Add participation quotas or exclusive-use areas only when reliably sourced."
- Dependencies and risk (verbatim): "A legally usable scheme/unit dataset, a matching strategy and ambiguity states. Do not infer units from address text or attach the parent municipal value to each unit. Scheme geometry and valuations can follow different identifiers."
- Release proof (verbatim): "Audit a small representative set across several schemes; ambiguous unit searches require selection. Proceed only after data terms are resolved and at least three target firms commit to a paid pilot."
- Source line (verbatim): "[S1 sec 11.2, OQ-P07; S7 REV-03]. Existing roadmap opportunity; the data dependency remains open."

### CFR-011 (`CF-11`) — "Financial feasibility and residual-value sensitivities" — page 14, rank 10

- PDF-claimed status: "PLANNED COMMERCIAL EXTENSION | P2 | 4-8 weeks"
- Payer and revenue (verbatim): "Developer and acquisitions teams pay to compare scenario economics before committing resources. Use this to earn the R2,999/month tier rather than merely adding 3D graphics."
- Minimum product (verbatim): "Explicit user inputs for costs, timing, revenue, finance and contingency; scenario versions, break-even and sensitivity tables; a reproducible assumptions export. Separate sourced data from estimates and client assumptions."
- Dependencies and risk (verbatim): "CF-05 validated rights inputs; financial-domain review; cost-source availability. Municipal valuation is not residual land value. Avoid a single confident investment score or hidden default rent, construction cost or interest rate."
- Release proof (verbatim): "Calculations reconcile with an independently checked spreadsheet; varying an input changes the expected output. Proposed gate: two development teams pay for a real case and can explain its assumptions and limits without support."
- Source line (verbatim): "[S1 PRD-US-015; S7 REV-02]. Forecast/rental panels in S10 are not evidence of a validated underwriting engine."
- Pricing statement inside this entry: CFR-P18. Locator `PRD-US-015` is outside the register's stated S1 locator vocabulary — §17 item 8.

### CFR-012 (`CF-12`) — "Reliable batch portfolio screening and packs" — page 14, rank 11

- PDF-claimed status: "NEW EXTENSION OF IMPORT / REPORT ASSETS | P2 | 3-6 weeks"
- Payer and revenue (verbatim): "Acquisition, advisory and portfolio teams pay for a consistent shortlist across many parcels. Charge per batch or by metered parcel/report credits."
- Minimum product (verbatim): "CSV intake with identity validation, an explicit price/coverage preview, durable per-parcel status, retries and export of findings/unknowns. Start with a bounded batch size and a manually supervised pilot."
- Dependencies and risk (verbatim): "CF-02, CF-05, tenant scoping and an executable job policy. Imports already exist; bulk paid analysis and restart-safe report delivery are the additional product. Use per-batch cost ceilings and do not block the interface."
- Release proof (verbatim): "Interrupt a job, recover it and prove no duplicate charges or cross-tenant results. Proposed gate: two organizations pay for repeated batches at positive contribution and within the declared delivery time."
- Source line (verbatim): "[S1 PRD-FR-023/025; S2 TRD-REL-002; S5 sec 12; S6 IMP-015/018]. Queue infrastructure requires a measured workload."
- Pricing statement inside this entry: CFR-P19.

### CFR-013 (`CF-13`) — "Multi-parcel assembly scenarios" — page 15, rank 19

- PDF-claimed status: "PLANNED / REV-04 | P3 | 4-8 weeks"
- Payer and revenue (verbatim): "Land assemblers and developers pay for early site-assembly screening. Sell as a Developer add-on or scoped advisory-team pilot."
- Minimum product (verbatim): "Select neighboring parcels, compute a geometry union and combined extent, preserve original identities, and compare conditional development scenarios. Show different zonings and unresolved title constraints rather than blending them away."
- Dependencies and risk (verbatim): "CF-05 and CF-11, correct spatial operations and a planner/surveyor-reviewed rules model. Consolidation rights and permissions do not arise from merging polygons; parcel geometry is advisory rather than survey grade."
- Release proof (verbatim): "Golden geometry fixtures include adjacent, overlapping, disjoint and invalid shapes. Proceed with one named paying design partner and a narrowly defined scenario; do not build a comprehensive consolidation workflow on speculation."
- Source line (verbatim): "[S7 REV-04; S1 PRD-BR-001/003 and sec 7]. Retain the opportunity but remove automatic-rights claims."
- Pricing statement inside this entry: CFR-P20.

### CFR-014 (`CF-14`) — "CRM and office export integrations" — page 15, rank 16

- PDF-claimed status: "PLANNED IDEA / NEW PRODUCTIZATION | P3 | 2-4 weeks"
- Payer and revenue (verbatim): "Agencies and consultants pay to reuse evidence in their existing deal process. Reduce switching costs and earn expansion through repeat workflow use."
- Minimum product (verbatim): "Start with useful CSV/worksheet exports and one demand-led connector to a CRM, Notion or office workflow. Map parcel/project IDs, preserve citations, disclose sync direction and show conflicts and errors."
- Dependencies and risk (verbatim): "CF-07 permissions, authoritative work-object storage and consent for client records. Generic bidirectional sync is mentioned in the older QA page but is not proven. Avoid launching many integrations and their maintenance burden."
- Release proof (verbatim): "Three paying firms request the same connector; a pilot round-trip or one-way export preserves identity and tenant boundaries. Measure successful repeat syncs and retained accounts, not connector installation counts."
- Source line (verbatim): "[C1 MCP ecosystem proposals; S1 PRD-FR-012/019; S5 SC-01]. Choose one connector from customer evidence."

### CFR-015 (`CF-15`) — "A metered spatial API and MCP product" — page 16, rank 17

- PDF-claimed status: "PARTIAL SURFACE / PLANNED COMMERCIAL OFFER | P3 | 4-8 weeks"
- Payer and revenue (verbatim): "Enterprise analysts and integration developers buy workflow access and usage, with a minimum monthly commitment and capped/paid overages."
- Minimum product (verbatim): "Documented contracts, scoped credentials, tenant authorization, revocation, usage/cost ledger, rate limits, sandbox, error states and cited outputs. Offer a small stable set of parcel, rights and evidence operations."
- Dependencies and risk (verbatim): "F2 and F4, data redistribution permission, operational monitoring and support. The current MCP surface is reported unauthenticated/uneven; it must not be promoted as a paid external product in that state. No unlimited usage."
- Release proof (verbatim): "Anonymous and cross-tenant calls fail before costs accrue; quotas and billing reconcile; contract tests pass. Advance only with a named paid integration pilot and a buyer-valued task that UI access cannot satisfy."
- Source line (verbatim): "[S1 PRD-FR-020/021; S2 TRD-INT-013; S6 IMP-017/020; S7 REV-06; R9]. Commercialization, not a newly invented server."
- Pricing statement inside this entry: CFR-P21.

### CFR-016 (`CF-16`) — "A professional-review handoff" — page 16, rank 20

- PDF-claimed status: "NEW COMMERCIAL SERVICE EXTENSION | P3 | 2-3 weeks"
- Payer and revenue (verbatim): "Owners and investors may pay a qualified professional to review a generated pack. CapeWise can test a disclosed referral fee or coordination fee where permitted."
- Minimum product (verbatim): "Consent-based submission to a small vetted panel, clear scope, practitioner identity, separate service price, delivery expectation and conflict/commission disclosure. Keep evidence creation distinct from the professional opinion."
- Dependencies and risk (verbatim): "CF-02 secure sharing, partner agreements and review of professional/consumer obligations. Avoid becoming a broad marketplace before demand exists; no invented accreditation or promise of approval."
- Release proof (verbatim): "Begin manually with two verified partners and a few consenting customers. Continue only when review requests convert, quality complaints are manageable and net contribution remains positive after coordination/support costs."
- Source line (as extracted, verbatim including the missing closing bracket): "[S1 PP-8 and PRD-FR-025 supply the advisory boundary; recommendation introduced here. R8 constrains marketing and personal-data use."
  — **not reconstructable from the extraction** whether the bracket is unclosed in the PDF or was lost at extraction, and whether `PP-8` names a locator in S1 (see §17 items 8 and 9).
- Pricing statement inside this entry: CFR-P22.

### CFR-017 (`CF-17`) — "Enterprise procurement and trust readiness" — page 17, rank 18

- PDF-claimed status: "PARTIAL / PLANNED GOVERNANCE EXTENSION | P3 | 6-12+ weeks"
- Payer and revenue (verbatim): "Larger organizations pay for assured access, operational support and procurement fit. Price as an annual agreement with defined scope, usage and support."
- Minimum product (verbatim): "Security evidence pack, retention/deletion controls, tested backup/restore, reliable audit access, support/incident process and measured service commitments. Add SSO only when a prospect requires it."
- Dependencies and risk (verbatim): "F2 isolation, CF-07 team continuity and CF-15 API economics. SAML/Azure AD is planned, while backup and SLA evidence are absent in the specs. Do not advertise certification, live database RLS or availability promises without proof."
- Release proof (verbatim): "A restore drill succeeds, access/audit tests pass and the pilot buyer accepts the security checklist. Contract service levels from measured operation and staffing capability; enterprise pricing alone does not create readiness."
- Source line (verbatim): "[S1 PRD-NFR-009/015; S3 sec 3; S5 secs 17, 20; S7 p 1]. Governance is an operational product."
- Pricing statement inside this entry: CFR-P22a (annual-agreement basis). Locator `PRD-NFR-009/015` is outside the register's stated S1 locator vocabulary — §17 item 8.

### CFR-018 (`CF-18`) — "Neighbourhood and risk evidence briefs" — page 17, rank 15

- PDF-claimed status: "PARTIAL ANALYTICS / NEW PACKAGING | P3 | 2-4 weeks"
- Payer and revenue (verbatim): "Agencies, relocation advisers and portfolio teams may buy branded area context or periodic briefs. Reuse this as a discovery channel and paid add-on."
- Minimum product (verbatim): "A dated brief with supported area boundaries, market sample limits, sourced amenities and named risk layers. Explain the difference between an observed overlay and a parcel-specific modeled probability."
- Dependencies and risk (verbatim): "Complete real-data area summaries, source licence/freshness rules and peer review of the risk language. Existing fixture analytics and environmental panels do not establish validated flood or financial risk models."
- Release proof (verbatim): "Audit every claim in a sample brief and label unavailable inputs. Run a small presale with one specialist segment; continue only if buyers purchase a second brief or use it to retain a recurring account."
- Source line (verbatim): "[S1 PRD-FR-018/028; S10 sec 5; R1]. Area reports are already sold by competitors; differentiation needs evidence."
- Pricing statement inside this entry: CFR-P23.

### CFR-019 (`CF-19`) — "Partner embeds, referral attribution and lead tools" — page 18, rank 12

- PDF-claimed status: "PLANNED ACQUISITION / NEW EXTENSION | P2 | 1-3 weeks"
- Payer and revenue (verbatim): "Capture high-intent parcel questions through agency, architect and consultant channels. Convert to paid reports or plans; test referral economics before commission commitments."
- Minimum product (verbatim): "A verified sample, simple zoning/rates preview, a shareable parcel link and an optional partner embed with referral attribution. Publish a small number of useful search-indexable explanations rather than mass-generated thin pages."
- Dependencies and risk (verbatim): "CF-03, accessible public surfaces, source attribution and consent controls. A free rates calculator is already offered by the City; the hook must lead to a differentiated outcome. Protect cost-bearing endpoints from embed abuse."
- Release proof (verbatim): "One partner sends relevant users through a working flow. Track paid conversions and contribution by channel; stop a channel that produces low-quality traffic or support costs exceeding its contribution."
- Source line (verbatim): "[S7 sec 5; S4 UX-D1/D12; S1 PRD-FR-038; R4, R8]. Do not use purchased personal contact lists as the growth engine."

### CFR-020 (`CF-20`) — "Revenue, retention and customer operations" — page 18, rank 7

- PDF-claimed status: "ABSENT PRODUCT KPIs / NEW COMMERCIAL LIFECYCLE | P1 | 1-3 weeks"
- Payer and revenue (verbatim): "Improve collected recurring revenue through clear renewals, recovery from failed payment/delivery, repeat-use prompts and informed packaging decisions."
- Minimum product (verbatim): "A minimal funnel and account ledger: activation, first delivered paid report, repeat use, plan changes, costs, cancellations and refund reasons. Separate essential order records from consent-dependent marketing/analytics; offer reminder preferences."
- Dependencies and risk (verbatim): "CF-01 payment reconciliation, consent verification and support ownership. GA4 consent already exists; product KPIs do not. Avoid intrusive tracking, misleading urgency or discounts that erase contribution."
- Release proof (verbatim): "Orders reconcile to delivered reports and usage; a cancellation stops future billing correctly. Review paid cohorts monthly. Set retention and acquisition goals from observations, with every churn/refund reason mapped to a concrete product decision."
- Source line (verbatim): "[S1 secs 19 and 23; S6 IR-09; S3 FLOW-012; R8]. Essential revenue records require their own deliberate privacy design."

## 10. Packaging hypothesis (page 19) — CFR-059, CFR-060 (tiers priced at CFR-P01…CFR-P13)

Section title as printed: "PACKAGING HYPOTHESIS" + "Price outcomes and cap costly usage".

> Stated premise (verbatim): "Use the existing roadmap as the starting experiment, not a final price list. Earlier material shows incompatible price points: R299/month in C2, R1,190/R3,950 observed in C1, and R999/R2,999 in S7. Publish one tested, consistent offer after confirming its costs."

The tier table itself (column headers as printed: "Offer / price test" · "Customer and outcome" ·
"Proposed boundary") is mirrored verbatim at **CFR-P01 … CFR-P08** (§16), including the row whose
attribution is ambiguous.

**CFR-059 — One consistent tested offer.**
> Stated (verbatim): "Publish one tested, consistent offer after confirming its costs." (the closing clause of the premise quoted above)

**CFR-060 — Provider selection.**
> Stated (verbatim): "Provider selection: buy hosted payment processing and transactional delivery; keep entitlements and evidence semantics under CapeWise control. Payfast is a candidate with documented recurring billing, not an approved or integrated provider. Confirm merchant eligibility, fees and notifications in a sandbox. [R6]"

Also mirrored verbatim from this page: "All proposed prices are in rand and exclude VAT if applicable;
show the final payable amount clearly. Credit quantities and seat counts are experiments introduced here.
No unlimited reports, AI calls or licensed data promise. An annual discount follows observed retention and
measured support cost, rather than being the first acquisition lever." (CFR-P06, CFR-P07) and "Upgrade at a
demonstrated need: another client case, a colleague, more monitored parcels or a batch portfolio. Keep
source dates, unknowns, privacy protections and basic access integrity available across tiers. Monetize
saved work, delivery volume and advanced workflows." (CFR-P08).

## 11. Commercial economics (page 20) — CFR-061, CFR-062 (numbers at CFR-P25…CFR-P29)

Section title as printed: "COMMERCIAL ECONOMICS" + "Separate subscription revenue from transactions".

> Stated premise (verbatim): "These are arithmetic illustrations at the proposed monthly prices, not a sales forecast. They assume active paying accounts, no churn and no discounts. ARR is twelve times subscription MRR; once-off report sales are excluded from ARR. Enterprise revenue is deliberately omitted."

**CFR-061 — Decision guardrail.**
> Stated (verbatim): "Proposed decision guardrail: aim for at least 70% contribution on repeat standard workflows and positive contribution on every paid output, before fixed engineering, sales, legal and overhead costs. If licensed data makes this impossible, reduce included pulls, add pass-through credits or change the price. Human review needs its own price and cost line."

**CFR-062 — Tracking requirement.**
> Stated (verbatim): "Track cost per delivered dossier, contribution per account, refund rate, payment failure and support minutes. Acquisition payback = acquisition cost / monthly account contribution; set a target only after channel costs and retention are observed. Reuse of licensed data depends on contract terms, not merely technical caching."

Sub-heading as printed on this page: "Data costs can reverse the margin story", introduced by
"Illustration for one R999 Professional account using all ten credits. Every cost below is hypothetical,
including payment fees and support allocation. Obtain quotes and instrument the product before finalizing
the allowance." (CFR-P26).

Import check actually run (2026-10-08): the printed MRR/ARR figures and the printed contribution figures
reproduce exactly from the printed prices and quantities (see the verification notes inside CFR-P25 and
CFR-P26). No arithmetic discrepancy found; the **labels and assumptions** remain unvalidated.

## 12. Customer acquisition (page 21) — CFR-063 … CFR-070

Section title as printed: "CUSTOMER ACQUISITION" + "Build a small, measurable commercial loop".
Table columns as printed: "Step" · "Product and commercial action" · "Decision evidence".

| CFR ID | Step (verbatim) | Product and commercial action (verbatim) | Decision evidence (verbatim) |
|---|---|---|---|
| CFR-063 | "1 / Recruit" | "Seek 10-15 interviews across planners/valuers, agencies and developer teams. Use warm introductions and opt-in demos; review real parcels and current work artifacts." | "Identify the payer, time/cost of assembly, source requirements and the next buying trigger." |
| CFR-064 | "2 / Demonstrate" | "Use the existing public map plus a verified sample and a clear coverage statement. Offer a short outcome-focused demo on a prospect-selected parcel." | "A prospect can explain the value and requests a real case; no claimed statutory certainty is needed." |
| CFR-065 | "3 / Sell the first outcome" | "Start a bounded paid pilot with a receipt, delivery expectation and refund route. Manually supervise quality before opening broad self-service." | "Five firms pay; ten dossiers arrive correctly; record time saved, missing inputs and support cost." |
| CFR-066 | "4 / Convert repeat work" | "Offer Professional when a customer has another case; Team when shared evidence or more seats is the trigger." | "Second paid case or subscription renewal demonstrates repeat value." |
| CFR-067 | "5 / Broaden distribution" | "Publish a few useful zoning/rates explanations, invite one agency/consultant partner and test referral attribution." | "Evaluate paid conversion and contribution by channel; expand only a productive channel." |

**CFR-068 — Proof material rule.**
> Stated (verbatim): "Use proof from real pilot cases: an anonymized before/after assembly workflow, a source-backed sample and a customer-approved testimonial. Do not claim ROI, valuation accuracy or time savings before measuring them. Customer stories can sell the workflow more credibly than an unvalidated intelligence score."

**CFR-069 — Fix conversion surfaces first.**
> Stated (verbatim): "Fix conversion surfaces first: readable pricing in both themes, functioning social previews, keyboard access, mobile search and a recoverable signup path. Run route-specific performance/accessibility checks on the public-to-paid journey; historical Lighthouse scores from different dates cannot establish today's conversion performance. [S4 secs 25-27; S2 sec 19]"

**CFR-070 — Marketing consent design.**
> Stated (verbatim): "Marketing design must implement applicable consent or customer exceptions, opt-out and recordkeeping; distinguish requested service alerts from promotions. The Information Regulator explains section 69 obligations for unsolicited electronic direct marketing. Buying owner contact lists is not a substitute for permission. [R8]"

## 13. Dependency map (page 22) — CFR-071 … CFR-079

Section title as printed: "DEPENDENCY MAP" + "Build commercial depth on the existing stack".
Table columns as printed: "Foundation / dependency" · "Required observable state" · "Features unlocked".
No PDF-claimed status is printed for these rows: TBD (not stated in source).

| CFR ID | Foundation / dependency (verbatim) | Required observable state (verbatim) | Features unlocked (verbatim) |
|---|---|---|---|
| CFR-071 | "F1 / Correctness and evidence" | "Known-coordinate fixtures pass; no invented parcel/zoning/value; statutory inputs are dated and versioned; every material claim has provenance or an explicit unknown." | "CF-02, 05, 06, 09, 10, 11, 13, 18" |
| CFR-072 | "F2 / Identity and tenant isolation" | "Classify all endpoints; enforce server roles/membership; test cross-tenant denial, public reference versus private layers, scoped caches and credentials." | "CF-01, 04, 07, 08, 12, 14, 15, 17" |
| CFR-073 | "F3 / Paid output and work integrity" | "Exports contain real scoped data; fields are safely encoded; work has one authoritative store; delivery is recoverable; versions and unknowns survive sharing." | "CF-02, 04, 07, 12, 16" |
| CFR-074 | "F4 / Cost, metering and operations" | "Usage has real unit costs and tenant attribution; retries do not double-charge; quotas constrain paid feeds, AI and imports; source failures are visible." | "CF-01, 08, 12, 15, 20" |
| CFR-075 | "F5 / Conversion and usability" | "Guest intent survives signup; saves and payments fail honestly; primary forms and content are accessible; the paid path is measured on target devices." | "CF-03, 04, 19, 20" |
| CFR-076 | "External / Data contracts" (printed with **no F-number**) | "Deeds and unit data terms authorize the promised use; availability, refresh schedule, retention and resale/export limits are recorded." | "CF-06, 09 evidence packs, 10, 15" |

**CFR-077 — Reuse the existing stack; PostGIS stays dormant.**
> Stated (verbatim): "Reuse React/Vite, Express on Azure, Firebase identity/Firestore and existing report, map and work-object assets. Do not make a framework migration, an Esri platform or a second backend the prerequisite for the first sale. PostGIS is a documented dormant design; activate it only when a measured spatial workload requires it. [S2 ADR-001/003/004; S5 sec 2; S6 sec 5]"

**CFR-078 — Buy versus build.**
> Stated (verbatim): "Buy hosted payments, transactional messaging and explicitly licensed datasets where economics work. Build the parcel evidence contract, entitlement model, provenance, screening logic and customer workflow. Use assisted/manual report QA initially; add durable workers only when bounded synchronous work cannot meet the delivery promise."

**CFR-079 — Engineering handoff (statement mirrored as data, not executed).**
> Stated (verbatim): "Engineering handoff: reconcile each commercial slice with existing IMP requirements, then write a concrete implementation plan before production edits, using the previously requested Superpowers writing-plans workflow. This report is a commercial roadmap; no application code was changed."

## 14. Risk register (page 23) — CFR-080 … CFR-090

Section title as printed: "RISK REGISTER" + "Commercial risks and stop conditions".
Table columns as printed: "Risk / evidence" · "Impact" · "Control and commercial stop".

| CFR ID | Risk / evidence (verbatim) | Impact (verbatim) | Control and commercial stop (verbatim) |
|---|---|---|---|
| CFR-080 | "False statutory certainty [S1 R-01/R-02]" | "Wrong client decision; loss of trust." | "No release while synthetic facts or unverified transforms reach paid output. Review golden cases and explicit unknowns; never market statutory approval." |
| CFR-081 | "Cross-tenant exposure [S1 R-03; S5 sec 14]" | "Client confidentiality and enterprise viability." | "Server enforcement and denial tests before sharing/API sales. Stop the affected path if isolation cannot be demonstrated." |
| CFR-082 | "Data rights or supplier cost [S1 OQ-P07]" | "Undeliverable CMA/unit promises or poor contribution." | "Obtain rights and cost terms first. Offer a public-data pack without claiming missing deeds/ownership coverage." |
| CFR-083 | "Expired or wrong dispute route [R3, R4]" | "Customer pays for an unusable filing pack." | "Check property, roll, form, notice and deadline before purchase. Stop ready-to-file sales where eligibility cannot be established." |
| CFR-084 | "Overconfident feasibility [S7 REV-02/04]" | "Financial or planning assumptions mistaken for facts." | "Review calculations and scheme applicability; label scenarios and title/approval unknowns. No single guaranteed yield or value." |
| CFR-085 | "Insufficient repeat demand" (**no evidence bracket printed**, unlike every other row) | "Recurring revenue model does not fit episodic work." | "Run paid pilots and observe second cases; keep one-off sales if retention does not justify subscriptions." |
| CFR-086 | "Unbounded AI/data/report consumption [S6 sec 1]" | "Heavy users erase contribution." | "Real cost ledger, quotas, previewed charges and separate paid-data allowances. Suspend expansion of unlimited-style offers." |
| CFR-087 | "Inaccessible or confusing paid path [S4 UX-D1..D8]" | "Lost activation and avoidable support." | "Fix contrast, keyboard/form states, guest prompts and navigation; test the specific mobile/desktop path." |
| CFR-088 | "Privacy / marketing / retention [S5 sec 16; R8]" | "Unlawful or unwanted communications; excess personal data." | "Deliberate service/marketing consent logic, opt-out, minimal data and account deletion policy. No indiscriminate owner outreach." |
| CFR-089 | "Solo capacity and unsupported SLA [S1 sec 21]" | "Delivery failure; premature enterprise commitment." | "One implementation lane; narrow paid cohort; measured support and recovery. No SLA or advanced batch promise before staffing and drills." |

**CFR-090 — Open-data conditions.**
> Stated (verbatim): "City data is supplied as-is, without warranties of completeness or accuracy. Record dataset-specific conditions, third-party terms and source freshness; public availability is not blanket permission for every downstream use. [R7]"

## 15. Phased commercial roadmap and operating plan (pages 24–26, 29) — CFR-091 … CFR-116

Section titles as printed (kicker line + heading line): "PHASED COMMERCIAL ROADMAP / 1 OF 2" +
"Revenue now: prove a trustworthy paid slice"; "PHASED COMMERCIAL ROADMAP / 2 OF 2" + "Expansion follows
retention and data readiness"; "DECISIONS AND MEASUREMENT" + "Turn this report into a commercial
operating plan".

> Framing statement (page 24, verbatim): "Indicative relative windows, not fixed completion dates. The October implementation plan remains the engineering dependency order; this commercial roadmap overlays sales and revenue milestones. Gate completion controls progression."

Phase table columns as printed: "Phase" · "Delivery and commercial focus" · "Gate to advance". On page 24
the extraction prints three text blocks for Phase 0 but only two columns exist: the trailing block
(quoted in full below the table) is **column attribution ambiguous** and is mirrored there without
assignment. Phase labels are quoted with the source's own unit wording (weeks for 0–2, months for 3–4).

| CFR ID | Phase (verbatim) | Delivery and commercial focus (verbatim) | Gate to advance (verbatim) |
|---|---|---|---|
| CFR-091 | "0 / Foundation and discovery" · "Illustrative weeks 0-4" | "Prioritize IMP-001 authorization parity, identity/tenant fixes, statutory defaults, coordinate tests, provenance and safe exports. Fix the public conversion defects. Interview 10-15 prospects; choose one initial professional segment. Owner + engineering + specialist reviewer." | "F1-F3 proven on the paid slice; no unresolved P0 in it." |
| CFR-092 | "1 / Paid outcome pilot" · "Illustrative weeks 5-8, after Phase 0" | "CF-01/02/03/20: checkout, bounded evidence dossier, sample/onboarding and order/cost ledger. Use assisted QA; sell one-off reports and a capped Professional pilot. Add CF-04 sharing only with its isolation tests. Owner/sales + engineering + support." | "At least five firms pay and ten outputs are delivered with correct provenance, access and charge reconciliation. Repeated workflow value emerges." |
| CFR-093 | "2 / Professional retention" · "Illustrative weeks 9-12+" | "CF-04/05/07: client output, planning screen and team continuity. Complete F4/F5. Introduce CF-08 or CF-19 only when requested. Negotiate CF-06 licences; validate rates-review demand and eligible dispute paths." | "Ten firms use at least two real cases. Proposed early signal: 60% of activated pilot firms repeat within 30 days, reported with cohort size. Costs/support fit the plan; three firms want the same next feature." |
| CFR-094 | "3 / Developer and portfolio expansion" · "Illustrative months 4-6" | "Pilot CF-11/12: checked financial scenarios and reliable batches. Add CF-10 unit coverage only after data approval. Trial one CF-14 connector or CF-13 assembly scenario with a paying partner." | "Two paying developer/portfolio teams use a real case. Scenario outputs reconcile independently; jobs survive interruption. Feed rights, per-case costs and delivery promise are proven." |
| CFR-095 | "4 / Enterprise and data products" · "Illustrative months 7-12+" | "CF-15/17: paid API/MCP pilot, contracts, recovery/audit evidence and procurement controls. Consider SSO, support tiers and wider municipal coverage only against explicit demand." | "One paid institutional/integration pilot, successful restore/isolation tests, agreed data-use scope and measured service capacity. Expand only when the contract is supportable." |

Unassigned block from the page-24 table (verbatim; **column attribution ambiguous**, plausibly a Phase 0
gate or focus statement — not decided here): "Identify five prospective paid firms and the exact outcome
they need. Re-estimate remaining effort from the audit." Likewise the second Phase 1 gate block,
"Positive contribution per output; proposed standard-workflow contribution target at least 70%", is a
gate-column continuation but is flagged for the same reason (reading order alone cannot prove the column
split). It is mirrored at CFR-P29 for its numeric content.

**CFR-096 — Keep the pilot observable.**
> "Keep the pilot narrow enough to observe every failed search, confusing field and support request."

**CFR-097 — What counts as the commercial milestone.**
> "A visually impressive map is not the commercial milestone; a paid customer receiving a usable decision file and returning for another case is."

**CFR-098 — Do not compress foundations to hit an ARR date.**
> "Foundation effort can exceed four weeks; do not compress it to meet the old roadmap's ARR date."

**CFR-099 — Prototype labelling while dependencies are open.**
> "Commercial discovery and sample preparation can proceed while implementation dependencies are resolved, but a prototype or manually reviewed pilot must be described as such."

**CFR-100 — Phase 1 scope ceiling (printed as a display block).**
> "Phase 1 scope ceiling: one customer segment, one report contract, one payment provider and one repeatable delivery path. Defer broad data ingestion, advanced 3D and enterprise commitments."

**CFR-101 — Retention, not subscription targets.**
> "Do not use subscription targets as a substitute for observed retention. The economics page shows what different customer counts would imply; it does not predict that those counts can be acquired within these windows. Report active paid accounts, collected revenue and delivered work separately."

**CFR-102 — Municipal expansion and deferred categories.**
> "Municipal expansion is a separate product investment: new sources, parcel identity models, financial-year tariffs and planning schemes must be validated. The generic spatial engine does not make every municipality commercially ready. Native apps, digital twins and broad real-time feeds stay deferred until a payer demonstrates their need. [S1 secs 7, 11.4; S10 sec 5]"

**CFR-103 — Advance condition (printed as a display block).**
> "Advance a feature when demand, data, access control and unit economics agree. If one condition fails, narrow the promise, price its extra cost or defer the investment."

Sub-heading as printed: "Owner decisions before the first commercial implementation slice"; table columns
"Decision" · "Recommended starting choice".

| CFR ID | Decision (verbatim) | Recommended starting choice (verbatim) |
|---|---|---|
| CFR-104 | "First customer and outcome" | "Independent planner/valuer/consultant; one sourced parcel due-diligence file. Validate against interviews." |
| CFR-105 | "Initial offer and payment" | "One-off R249 test plus capped R999 Professional pilot; hosted merchant-eligible provider; one clear refund/delivery policy." (price content at CFR-P29) |
| CFR-106 | "Data promise" | "Public-data standard pack with explicit coverage; licensed comparables and unit data only after rights and costs are settled." |
| CFR-107 | "Team and evidence ownership" | "Deliberate tenant-visible project/report model, controlled client sharing and continuity after staff removal." |
| CFR-108 | "Delivery and support" | "Small assisted pilot, published response window and one support owner. Broader self-service follows observed reliability." |

Sub-heading as printed: "Minimum measurement set"; table columns "Metric" · "Operational definition / use".

| CFR ID | Metric (verbatim) | Operational definition / use (verbatim) |
|---|---|---|
| CFR-109 | "Activation and time to value" | "An authentic parcel search followed by saved evidence or a report preview. Measure median completion time and failures by segment." |
| CFR-110 | "Paid conversion / repeat use" | "Paid completed orders per eligible preview cohort; firms using a second case within 30 days. State sample size and cohort dates." |
| CFR-111 | "Collected MRR and retention" | "Recurring payments actually collected; active subscriptions; cancellations and monthly revenue retention. Separate refunds and once-off orders." |
| CFR-112 | "Contribution and acquisition cost" | "Revenue less measured variable costs per output/account; channel spend and sales time per acquired payer." |
| CFR-113 | "Trust and delivery" | "Provenance completeness, unresolved P0 count, output failures/refunds, tenant-denial tests and support minutes per account." |

**CFR-114 — Review cadence and threshold honesty.**
> Stated (verbatim): "Review weekly during the first cohort and monthly after stabilization. The pilot thresholds in this report are proposed decision rules, not industry benchmarks. Treat low sample sizes as directional; do not declare product-market fit from a few friendly users. Assign a responsible owner to every metric and every foundation gate."

**CFR-115 — Next concrete brief (statement mirrored as data, not executed).**
> Stated (verbatim): "Next concrete brief: specify CF-01/02/03/20 against the existing IMP tasks, with output fields, access rules, costs, success/failure cases and rollback. Keep unresolved owner/data questions explicit before coding."

**CFR-116 — Closing instruction (page 29 display block, mirrored as data).**
> Stated (verbatim): "Use the recommendation catalogue to choose what to validate and implement next. Existing assets, proposed scope, paid value and release proof are deliberately separated so commercial ambition does not become a false product claim."

## 16. Pricing and tier statements (CFR-P01 … CFR-P30)

Every cell is quoted **verbatim** from the PDF. Classification: **HYPOTHESIS (unvalidated)** unless the
source itself cites customer/market evidence, in which case that evidence is quoted and labelled as the
source's own third-party observation. No price here is a CapeWise offer, commitment, or fact about what is
implemented; page 3 states of the earlier roadmap "Its market claims, scores, effort and ARR targets are
hypotheses", and this report's own running label is "Commercial hypotheses - validate before investment".

| CFR-P | Source (page) | Statement (verbatim) | Classification |
|---|---|---|---|
| CFR-P01 | p 19 | "Free Explorer / R0" · "Guest evaluation and occasional discovery." · "Public parcel search and sourced basic preview; one sample dossier. No broad free paid-feed or AI allowance." | **HYPOTHESIS (unvalidated)** |
| CFR-P02 | p 19 | "One-off dossier / R249" and "Enhanced case / R499 test" · "Occasional buyer or owner; a complete dated evidence file." · "One defined parcel/output. Price extra data or human review separately; check coverage before checkout. R499 needs distinct added value." **column attribution ambiguous** — the two offer lines share one "Customer and outcome" cell and one "Proposed boundary" cell; the extraction cannot establish whether this is one row with two price points or two rows with a merged cell. | **HYPOTHESIS (unvalidated)** |
| CFR-P03 | p 19 | "Professional / R999 per month" · "Independent professional with recurring client cases." · "One seat; ten standard dossier credits, saved projects and controlled sharing. Licensed sales pulls and excess usage priced separately." | **HYPOTHESIS (unvalidated)** |
| CFR-P04 | p 19 | "Developer / Team / R2,999 per month" · "Small planning/acquisitions team." · "Test three seats, thirty standard credits and validated screening/scenarios. Batch work, data pulls and additional seats use clear limits." | **HYPOTHESIS (unvalidated)** |
| CFR-P05 | p 19 | "Enterprise / scoped quote" · "Portfolio or integration buyer." · "Annual commitment plus metered usage, support and onboarding. S7 suggests R15,000+/month; validate scope and procurement before adopting a floor." | **HYPOTHESIS (unvalidated)** — the R15,000+ figure is attributed by the source to S7 (mirrored at `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md` RM-006), not to customer evidence. |
| CFR-P06 | p 19 | "All proposed prices are in rand and exclude VAT if applicable; show the final payable amount clearly. Credit quantities and seat counts are experiments introduced here. No unlimited reports, AI calls or licensed data promise." | **HYPOTHESIS (unvalidated)** — self-labelled "experiments introduced here". |
| CFR-P07 | p 19 | "An annual discount follows observed retention and measured support cost, rather than being the first acquisition lever." | **HYPOTHESIS (unvalidated)** — no discount exists to price. |
| CFR-P08 | p 19 | "Upgrade at a demonstrated need: another client case, a colleague, more monitored parcels or a batch portfolio." · "Monetize saved work, delivery volume and advanced workflows." | **HYPOTHESIS (unvalidated)** |
| CFR-P09 | p 19 (capability echoed p 9; register p 29) | "Payfast is a candidate with documented recurring billing, not an approved or integrated provider. Confirm merchant eligibility, fees and notifications in a sandbox. [R6]" · "Select a merchant-eligible provider; Payfast documents recurring card billing and subscription management. Do not infer that every payment method supports recurring charges." | **Provider capability cited as evidence; CapeWise integration explicitly not established.** Register entry for R6 (verbatim): "Official provider page retrieved through Firecrawl. Documents tokenized scheduled card payments and API management of subscriptions. It establishes available payment capability, not CapeWise integration, merchant eligibility, fees or suitability of every payment method." |
| CFR-P10 | p 19 | "Earlier material shows incompatible price points: R299/month in C2, R1,190/R3,950 observed in C1, and R999/R2,999 in S7." | **HYPOTHESIS (unvalidated) / source-acknowledged conflict.** The source grades those two inputs itself: "Notion page edited 27 Sep 2026; marked unverified" (C1) and "Notion page edited 01 Sep 2026; marked unverified" (C2). |
| CFR-P11 | p 6, p 28 (R1) | "Lightstone: its official once-off page lists a Property Report at R138 plus VAT and buyer/seller valuation reports at R175 excluding VAT." · register: "Property Report: R138 plus VAT; buyer/seller valuation reports: R175 excluding VAT." | **Market evidence cited by the source** (competitor published price, not CapeWise pricing). Source's own limit: "Used as evidence of an offered paid report category and price competition, not wholesale data rights or demand for CapeWise." |
| CFR-P12 | p 6, p 28 (R2) | "CMA Info: its 2026 price sheet lists R680 excluding VAT per office per month plus R85 excluding VAT per additional user; included tools cover property reports, CMA and map search, with usage terms. This constrains a generic agency subscription price. [R2]" | **Market evidence cited by the source**, carrying a defect the report flags itself: "Printed heading is 2026; PDF metadata title says 2024." |
| CFR-P13 | p 5, p 18, p 28 (R4) | "The City also already offers a rates-only calculator, so the paid value is explanation, evidence and workflow." · "A free rates calculator is already offered by the City; the hook must lead to a differentiated outcome." | **Market evidence cited by the source** — it constrains, does not price, the paid offer. |
| CFR-P14 | p 9 (CF-02), p 13 (CF-09), p 26 (CFR-105) | "Test R249 per standard dossier or include capped credits in Professional." · "One-off R249 test plus capped R999 Professional pilot" | **HYPOTHESIS (unvalidated)** — stated as a test, never as a price. |
| CFR-P15 | p 11 (CF-06) | "Charge for licensed pulls or a capped data allowance separately from low-cost public-data work." | **HYPOTHESIS (unvalidated)** — no amount printed; "Provider rights and a viable cost quote exist" is a precondition, not a quote. |
| CFR-P16 | p 12 (CF-08) | "Package monitored parcel limits and digests into recurring plans." | **HYPOTHESIS (unvalidated)** — no amount printed. |
| CFR-P17 | p 13 (CF-09) | "Test R249 for rates review; test a higher-priced evidence pack only where the dispute route is available." | **HYPOTHESIS (unvalidated)** |
| CFR-P18 | p 14 (CF-11) | "Use this to earn the R2,999/month tier rather than merely adding 3D graphics." | **HYPOTHESIS (unvalidated)** |
| CFR-P19 | p 14 (CF-12) | "Charge per batch or by metered parcel/report credits." | **HYPOTHESIS (unvalidated)** — no amount printed. |
| CFR-P20 | p 15 (CF-13) | "Sell as a Developer add-on or scoped advisory-team pilot." | **HYPOTHESIS (unvalidated)** — no amount printed. |
| CFR-P21 | p 16 (CF-15) | "with a minimum monthly commitment and capped/paid overages." · "No unlimited usage." | **HYPOTHESIS (unvalidated)** — no amount printed. |
| CFR-P22 | p 16 (CF-16) | "CapeWise can test a disclosed referral fee or coordination fee where permitted." · "separate service price" · "net contribution remains positive after coordination/support costs" | **HYPOTHESIS (unvalidated)** — the fee model is proposed and legality left to "review of professional/consumer obligations". |
| CFR-P22a | p 17 (CF-17) | "Price as an annual agreement with defined scope, usage and support." · "enterprise pricing alone does not create readiness" | **HYPOTHESIS (unvalidated)** |
| CFR-P23 | p 17 (CF-18) | "Agencies, relocation advisers and portfolio teams may buy branded area context or periodic briefs. Reuse this as a discovery channel and paid add-on." · "continue only if buyers purchase a second brief or use it to retain a recurring account" | **HYPOTHESIS (unvalidated)** — no amount printed; competitor area-report pricing cross-links to CFR-P11. |
| CFR-P24 | p 18 (CF-19) | "Convert to paid reports or plans; test referral economics before commission commitments." · "Track paid conversions and contribution by channel" | **HYPOTHESIS (unvalidated)** |
| CFR-P25 | p 20 | Scenario table — cells quoted individually and separated here with ` · ` (every ` / ` inside a quote is printed by the source): "Small paid cohort" · "20 / 4" · "R31,976" · "R383,712" · "30 x R249 = R7,470"; "Repeatable niche" · "60 / 10" · "R89,930" · "R1,079,160" · "100 x R249 = R24,900"; "Larger validated base" · "150 / 25" · "R224,825" · "R2,697,900" · "250 x R249 = R62,250". Column headers as printed: "Scenario" · "Pro / Team" · "MRR" · "Run-rate ARR" · "Extra reports / month" | **HYPOTHESIS (unvalidated)** — "not a sales forecast"; the illustration "assume[s] active paying accounts, no churn and no discounts" and "Enterprise revenue is deliberately omitted". Import check: 20×R999 + 4×R2,999 = R31,976; 60×R999 + 10×R2,999 = R89,930; 150×R999 + 25×R2,999 = R224,825; each ×12 reproduces the printed ARR; each "Extra reports / month" product reproduces as printed. Arithmetic consistent; the counts are not evidence that the counts are achievable. |
| CFR-P26 | p 20 | "Illustration for one R999 Professional account using all ten credits. Every cost below is hypothetical, including payment fees and support allocation." Rows, cells separated with ` · `: "Licensed data" · "R0" · "10 x R35 = R350"; "AI / render / storage" · "R65" · "R150"; "Payment / support / refund allowance" · "R150" · "R150"; "Total variable cost" · "R215" · "R650"; "Contribution before fixed costs" · "R784 / 78.5%" · "R349 / 34.9%". Column headers as printed: "Monthly variable cost" · "Public-data standard pack" · "Pack with paid data every time" | **HYPOTHESIS (unvalidated)** — self-labelled "Every cost below is hypothetical". Import check: R65+R150 = R215; R350+R150+R150 = R650; R999−R215 = R784 (78.5%); R999−R650 = R349 (34.9%). Column assignment is recoverable from that arithmetic, so this table is **not** flagged ambiguous. |
| CFR-P27 | p 20 | "Proposed decision guardrail: aim for at least 70% contribution on repeat standard workflows and positive contribution on every paid output, before fixed engineering, sales, legal and overhead costs. If licensed data makes this impossible, reduce included pulls, add pass-through credits or change the price. Human review needs its own price and cost line." | **HYPOTHESIS (unvalidated)** — a proposed target, not an observed margin. See §17 item 12 for the unresolved scope of "repeat standard workflows". |
| CFR-P28 | p 20 | "Acquisition payback = acquisition cost / monthly account contribution; set a target only after channel costs and retention are observed." | **HYPOTHESIS (unvalidated)** — a formula with no inputs and no target (also inside CFR-062). |
| CFR-P29 | p 24 | "Positive contribution per output; proposed standard-workflow contribution target at least 70%." | **HYPOTHESIS (unvalidated)** — a phase gate, not achieved performance. |
| CFR-P30 | p 6 | Two separate verbatim fragments (the intervening text is in §7 and CFR-P11/P12): "Property context, transfers and valuations are established paid categories." · "This constrains a generic agency subscription price." | **Market evidence cited by the source** — the report's inference from that evidence, not customer evidence: "CapeWise must demonstrate differentiated planning evidence rather than assume an empty market." |

Pilot thresholds that are **not** prices but are frequently mistaken for them stay inside their own
entries: "ten paid dossiers" (CFR-002), "Five firms pay; ten dossiers arrive correctly" (CFR-065, CFR-092),
"three firms" (CFR-004, CFR-006, CFR-093), "two organizations" (CFR-012), "two development teams"
(CFR-011), "four of five" activation (CFR-003), "two consecutive monitored cycles" (CFR-008),
"Three paying firms request the same connector" (CFR-014), "60% of activated pilot firms repeat within
30 days" (CFR-093). The source classifies them itself: "The pilot thresholds in this report are proposed
decision rules, not industry benchmarks." (CFR-114).

## 17. Internal inconsistencies in the source

Recorded as found, with page citations. Nothing here is resolved or corrected; resolution belongs to
`docs/planning/` and to code verification.

1. **F4/F5 completion is scheduled after the phases that require them.** CFR-001 (p 9) states "F2
   identity/tenant controls and F4 cost metering first" and CFR-001 is delivered in Phase 1 "Illustrative
   weeks 5-8" (p 24), yet Phase 2 (p 25) says "Complete F4/F5" and the Phase 0 gate only requires
   "F1-F3 proven on the paid slice" (p 24). F5 is likewise required by the Phase 1 item CF-03 (p 22 lists
   CF-03 under F5) but completed in Phase 2. The report does not resolve this ordering conflict.
2. **The P1 tier definition conflicts with the phase plan.** CFR-053 (p 7) states "P1 belongs in the
   initial commercial release", but CF-05 and CF-07 are P1 (p 7, p 11, p 12) and first appear in Phase 2
   "Illustrative weeks 9-12+" (p 25). Simultaneously a P2 item, CF-06 (p 7 rank 3, "P2 / 4-8+"), has its
   licence negotiation in the same Phase 2 (p 25).
3. **CF-04 is assigned to two phases.** p 24 Phase 1: "Add CF-04 sharing only with its isolation tests";
   p 25 Phase 2 opens "CF-04/05/07: client output, planning screen and team continuity". No rule is given
   for which phase owns CF-04.
4. **Rank does not follow score, and the report's stated reason is a different axis.** CFR-006 ranks 3rd
   (score 82) but is stage P2, while lower-scoring items CF-04 (80), CF-20 (79) and CF-07 (77) are P1.
   CFR-053 says "Priority reflects dependency and timing as well as score", which explains tier but never
   explains rank order.
5. **Four score ties with no stated tie-break.** 81 → CF-03 (rank 4) vs CF-05 (rank 5); 71 → CF-08 (rank 9)
   vs CF-11 (rank 10); 64 → CF-09 (rank 14) vs CF-18 (rank 15); 63 → CF-14 (rank 16) vs CF-15 (rank 17).
   The scoring formula (CFR-054) is fully determined by V/A/R/C/E, so the ordering inside each tie is
   unexplained; no tie-break rule is printed anywhere.
6. **"P0" is used in two different senses and is never enumerated as a tier.** CFR-053 (p 7) invokes "P0
   foundations" as the overriding tier, yet no item in either priority table is labelled P0, and the P0
   foundations are only defined fifteen pages later as F1–F5 (p 22, with no P0 mapping given). Meanwhile
   "P0" also means defect severity: "EXISTING with P0 defaults" (p 4), "no unresolved P0 in it" (p 24),
   "unresolved P0 count" (p 26).
7. **Phase effort ranges conflict with the phase windows they are placed in.** Phase 1 (weeks 5–8, a
   4-week window) delivers CF-01 "2-4 weeks" + CF-02 "2-4 weeks" + CF-03 "1-2 weeks" + CF-20 "1-3 weeks"
   = 6–13 weeks of the report's own indicative slices, and Phase 1's gate adds "At least five firms pay
   and ten outputs are delivered" (p 24). CFR-055 forbids exactly this reading ("must not be added as a
   calendar forecast"), and CFR-098 concedes "Foundation effort can exceed four weeks". The report
   therefore both prohibits and relies on the summation.
8. **Body citations use locators the source register does not declare.** The page-27 register lists S1 as
   "secs 2, 7, 11-12, 14, 19, 22-24; PRD-FR and OQ-P references", S5 by section numbers only, and S6 as
   "secs 1-8, 14-18, 23; IMP-001..024". The feature specifications nonetheless cite `PRD-US-015` (CF-11),
   `PRD-BR-001/003` (CF-13), `PRD-NFR-009/015` (CF-17), `PP-8` (CF-16), `S5 DB-ENT-028` (CF-08),
   `S5 SC-01` (CF-14) and `S6 IR-09` (CF-20) — identifiers outside the register's declared vocabulary (and
   `sec 11.2` / `sec 11.4` are finer than the listed sections). Whether those locators exist in the uploads
   cannot be established from this PDF.
9. **A citation bracket in CF-16 is unterminated** (p 16): "[S1 PP-8 and PRD-FR-025 supply the advisory
   boundary; recommendation introduced here. R8 constrains marketing and personal-data use." — one bracket
   encloses two sentences and never closes; not reconstructable whether this is a PDF defect or an
   extraction artifact.
10. **The risk register's own evidence discipline breaks on one row.** "Insufficient repeat demand"
    (CFR-085, p 23) is the only risk with no bracketed source tag; the other nine all carry `[S…]` or
    `[R…]` citations, while CFR-079 asserts the report's separation of "existing" from "proposed".
11. **S4 UX identifier range conflict.** p 23 cites "[S4 UX-D1..D8]"; p 27 records S4 as "UX-D1..D12" and
    p 18 (CF-19) cites "S4 UX-D1/D12". Either the register range is wrong or the risk row cites a subset
    without saying so.
12. **The 70% contribution guardrail's scope is not pinned to its own table.** CFR-P27 (p 20) sets "at
    least 70% contribution on repeat standard workflows" while the same page's "Pack with paid data every
    time" column yields 34.9%. The report prescribes a remedy rather than stating whether the guardrail
    binds the licensed-data configuration; separately, "standard pack" (p 20), "ten standard dossier
    credits" (p 19) and "standard-workflow contribution target" (p 24) apply "standard" to three different
    objects.
13. **Provider name spelled two ways.** "PayFast billing" (p 5, CFR-046) versus "Payfast" (p 9 CFR-001,
    p 19 CFR-P09, p 29 R6). Counted in the extraction at import: `PayFast` ×1, `Payfast` ×3.
14. **Product name spelled three ways.** "CapeWise" (17 occurrences), the running header "CAPEWISE" (29),
    and "Capewise" (2 — p 3 "returned no Capewise matches", p 28 "not Capewise supplier quotes"). The PDF
    filename itself also uses the lowercase-c form.
15. **Self-declared incompatible prices are inherited, not reconciled.** CFR-P10 (p 19) prints four
    conflicting price regimes (R299; R1,190/R3,950; R999/R2,999) and then uses R999/R2,999/R249/R499 as
    its own experiments, with only "Publish one tested, consistent offer after confirming its costs" as
    the resolution instruction.
16. **"…does not use a headline feature-completion percentage" while printing percentages.** p 4 states
    "this report does not use a headline feature-completion percentage" and the same table prints
    "comparison workflow recorded at 60%" and "export workflow recorded at 70%" (disclaimed in the page
    footnote as "documentation estimates, not measured completion in this review").
17. **Time-unit switch mid-roadmap.** Phases 0–2 are labelled in weeks ("Illustrative weeks 0-4",
    "5-8", "9-12+") and Phases 3–4 in months ("Illustrative months 4-6", "Illustrative months 7-12+"),
    with no conversion rule; CFR-055 separately warns its week ranges "must not be added as a calendar
    forecast".
18. **One foundation row has no identifier.** p 22 prints "External / Data contracts" among F1–F5 with no
    F-number, so the dependency set is five labelled plus one unlabelled; the Phase 0 gate counts only
    "F1-F3" and Phase 2 only "Complete F4/F5", leaving the data-contracts row outside every gate.
19. **Feature titles and status strings are printed twice, differently.** The priority tables shorten
    titles ("Billing and entitlements", "Paid evidence dossier", "Licensed CMA evidence", "Segment
    onboarding and sample", "Rates review / eligible disputes", "Professional-review handoff") relative to
    the specification pages ("CF-01 Billing, subscriptions and paid access", etc.), and abbreviate statuses
    ("ABSENT KPIs / NEW extension" p 7 versus "ABSENT PRODUCT KPIs / NEW COMMERCIAL LIFECYCLE" p 18; "NEW"
    p 8 versus "NEW COMMERCIAL SERVICE EXTENSION" p 16; "PLANNED" p 8 versus "PLANNED / REV-04" p 15;
    "NEW extension" p 8 versus "NEW EXTENSION OF IMPORT / REPORT ASSETS" p 14; "PARTIAL extension" p 7–8
    versus "PARTIAL MONITORING EXTENSION" p 12 and "PARTIAL TEAM WORKFLOW EXTENSION" p 12; "NEW extension"
    p 7 versus "NEW COMMERCIAL EXTENSION" p 10 and "NEW EXTENSION OF REPORTS / PROJECTS" p 10). Both forms
    are mirrored (§8 and §9); the report never designates one canonical string per item.
20. **Cross-document identifier conflicts the report acknowledges but does not fix.** CFR-045 (p 5) records
    that S7 "reuses REV-06 for a DAMS assistant", "references REV-08 without a full specification" and uses
    an "IMP-001 autocomplete label [that] conflicts with the October implementation plan, where IMP-001 is
    authorization parity"; the report's own resolution is a naming convention ("This report preserves
    existing REV references but uses CF identifiers for commercial recommendations"), not a correction of
    S7. The same collision set is documented from S7's side in
    `docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md:146-150`.
21. **Two elapsed objection deadlines are cited; which one CF-09 must test first is not stated.** "The
    published general objection period ended on 30 April 2026" (p 2, repeated p 5 "Ordinary GV2025
    objections closed 30 Apr 2026" and p 13 "The broad GV2025 window ended 30 April 2026") alongside R4's
    "Its posted SV03/GV2022 deadline is 31 Aug 2026, also elapsed at this report date" (p 28). The report
    says "Supplementary or appeal routes require their own eligibility checks" (p 13) but never maps which
    deadline governs which offer, and R3's own basis is weaker than R4's: "Direct PDF retrieval failed; the
    indexed official notice excerpt and linked City process page R4 were available."
22. **Cross-document date observation (recorded, not a contradiction).** This report registers S7 as
    "3 pages; document date not stated" (p 27), while the sibling mirror records a metadata `CreationDate`
    of 2026-10-07 for that same PDF (`docs/specifications/09-COMMERCIAL-FEATURE-ROADMAP.md:8-9`, `:23`).
    Both statements are compatible (nothing printed in the body versus metadata present) and are noted so a
    future reader does not mistake them for a conflict.
23. **Checks run at import that found NO discrepancy** (recorded so the absence of a finding is not
    silence): all 20 printed scores reproduce from the printed `7V + 4A + 3R + 4C + 2E` formula applied to
    each printed V/A/R/C/E tuple; the page-7 weight percentages sum to 100% and convert exactly to the
    printed integer coefficients; all three MRR / run-rate ARR cells and all three "Extra reports / month"
    products on p 20 reproduce exactly (CFR-P25); both variable-cost columns and both contribution cells on
    p 20 reproduce exactly, which is also why that table is not flagged ambiguous (CFR-P26); the page-2
    reading-guide page ranges match the delivered pagination (pages 3-5 / 6-8 / 9-18 / 19-20 / 21-26 /
    27-29, verified against the 29 page markers); the two priority-model pages carry ranks
    1-10 and 11-20 with no gap or duplicate; the ten FEATURE SPECIFICATIONS pages (printed "FEATURE
    SPECIFICATIONS / 1 OF 10" through "FEATURE SPECIFICATIONS / 10 OF 10") cover exactly CF-01…CF-20; the
    cover ("10 uploaded files", p 1) matches the ten `S1…S10` register rows (p 27), and the
    "two connected Notion pages" plus `[R1-R9]` counts (p 3) match `C1…C2` and `R1…R9`.

### PDF-claimed existence statements (verify against code before labelling anything CURRENT)

The report's own rule (p 27, verbatim): "Feature-status rule: references to named components or routes
establish a described implementation surface, not runtime completeness." Every claim below is the PDF's
assertion about the product, attributed by the PDF to documents it could not reverify ("this report did not
have direct repository access to reverify it", p 27). **None may be repeated as CURRENT, shipped or
verified without checking the code.**

- The "EXISTING" statuses in the baseline inventory (p 4): guest map and parcel search; zoning, valuation
  and rates; projects, notes, tasks, saved views; identity, roles and tenant administration; "Saved sets
  EXISTING" for watchlists; "EXISTING surface" for agent and outbound MCP.
- "Massing is already PARTIAL in S1." (p 5, CFR-038)
- "The MCP surface is already described as present." (p 5, CFR-042)
- "The current MCP surface is reported unauthenticated/uneven" (p 16, CFR-015) — a claim about present
  security posture; it is security-sensitive and must be re-derived from code and `firestore.rules`, never
  from this PDF.
- "GA4 consent already exists; product KPIs do not." (p 18, CFR-020)
- "Generic bidirectional sync is mentioned in the older QA page but is not proven." (p 15, CFR-014)
- "Team UI already exists." (p 12, CFR-007) · "Imports already exist; bulk paid analysis and restart-safe
  report delivery are the additional product." (p 14, CFR-012)
- "PostGIS is a documented dormant design" (p 22, CFR-077) · "SAML/Azure AD is planned, while backup and
  SLA evidence are absent in the specs." (p 17, CFR-017)
- "Existing onboarding is not a new feature" (p 10, CFR-003) · "Existing export assets should be
  completed." (p 9, CFR-002) · "Do not rebuild a massing prototype as if no asset exists." (p 11, CFR-005)
- "CapeWise already has the ingredients of a valuable professional product: parcel search, zoning,
  municipal valuation, spatial analysis and workspaces." (p 2, CFR-021)

## 18. TBD (not stated in source)

- Which phase owns CF-04, and on what rule (item 3).
- Any mapping from "P0 foundations" to `F1…F5` or to the unnumbered data-contracts row (items 6, 18).
- A tie-break rule for the four tied scores (item 5).
- Whether the 70% contribution guardrail binds the licensed-data configuration, and one definition of
  "standard" pack / "standard dossier credits" / "standard workflow" as a single unit (item 12).
- Which elapsed deadline governs which dispute offer, and the eligibility-check order (item 21).
- Owners by name; the report prints roles only ("Owner + engineering + specialist reviewer",
  "Owner/sales + engineering + support"). No team size, staffing cost or infrastructure cost is printed.
- Amounts for CF-06, CF-08, CF-12, CF-13, CF-15, CF-16, CF-18 and CF-19 packaging — the source states the
  pricing *mechanism* only (CFR-P15, P16, P19, P20, P21, P22, P23, P24).
- Any calendar date for a phase; the report prints only "Illustrative weeks" / "Illustrative months" and
  forbids calendar use of its effort ranges (CFR-055, CFR-098).
- A canonical registry or location for the `CF-##` identifiers, or whether they supersede `REV-##` outside
  this PDF (CFR-045 states a convention, not a registry).
- Customer evidence of any kind: "No customer interviews or willingness-to-pay study was available. No
  verified deeds/unit-data contract, commercial provider invoice, recovery drill, payment integration or
  current performance test was available." (p 29)
- Link targets for `C1…C2` and `R1…R9` (p 28 instructs "Click the linked titles for the original material"
  but the text layer carries no URLs) — see §20.
- Whether the CF-16 bracket, the `PP-8` locator and the wrapped `S8` / `S9` / `S10` filenames are PDF
  defects or extraction artifacts (items 8, 9 and §20).
- Entry criteria for each phase and whether phases may overlap; only exit gates and "after Phase 0" (p 24)
  are printed.
- A definition of "standard dossier", "evidence pack", "sample dossier" as priced units, or how dossier
  credits convert to licensed pulls.

## 19. Sources register as printed (pages 27–29)

Mirrored without CFR IDs — these carry the report's own `S` / `C` / `R` tags, which the entries above cite.

> Register premise (verbatim, p 27): "All ten files were retrieved from the referenced conversation, "Compose Documentation Prompt", on 07 October 2026. The specification drafts cite repository evidence; this report did not have direct repository access to reverify it."

Column headers as printed: "ID / file" and "Role and locators used".

| ID / file (verbatim) | Role and locators used (verbatim) |
|---|---|
| "S1 / 01-PRODUCT-REQUIREMENTS.md" | "07 Oct 2026, draft v0.1. Primary scope and maturity: secs 2, 7, 11-12, 14, 19, 22-24; PRD-FR and OQ-P references." |
| "S2 / 02-TECHNICAL-REQUIREMENTS.md" | "07 Oct 2026. Existing stack and integration boundaries: ADR-001/003/004; secs 11, 17, 19, 21, 24, 29; TRD-REL-002." |
| "S3 / 03-APP-FLOW.md" | "07 Oct 2026. Entry-flow absences, guest/onboarding and commercial delivery: sec 3; FLOW-001/002/008/010/011/012/014." |
| "S4 / 04-DESIGN-BRIEF.md" | "07 Oct 2026. Conversion/usability defects, source states and accessibility: secs 3, 25-27; UX-D1..D12." |
| "S5 / 05-BACKEND-SCHEMA.md" | "07 Oct 2026. Data stores, dormant PostGIS, job state, tenant visibility and retention: secs 2, 9, 12, 14, 16-17, 20, 23." |
| "S6 / 06-IMPLEMENTATION-PLAN.md" | "07 Oct 2026. Foundations, dependencies and existing implementation identifiers: secs 1-8, 14-18, 23; IMP-001..024." |
| "S7 / CapeWise_Commercial_Feature_Roadmap.pdf" | "3 pages; document date not stated. Existing four tiers, REV-01..06, proposed acquisition wedges, scoring and twelve-week commercial plan." |
| "S8 / CapeWise_Conversation_Project_Export_2026-09-14.pdf" (name wrapped across lines in the extraction) | "7 pages. Structured historical scope, routes, GIS conventions, provider/QA constraints and open work." |
| "S9 / CapeWise_Conversation_History_Export_2026-09-14.pdf" (name wrapped across lines) | "249 pages. Historical instructions and project memory; searched commercial, subscription, licence and roadmap themes. Requests do not certify completed work." |
| "S10 / CapeWise_Comprehensive_Project_Conversation_Dossier_2026-09-14.pdf" (name wrapped mid-word: "Conversatio" + "n_Dossier_2026-09-14.pdf") | "35 pages. Evidence-classified feature inventory, source/licensing boundaries and QA constraints; especially sec 5 and source/governance sections." |

> Feature-status rule (verbatim, p 27): "Feature-status rule: references to named components or routes establish a described implementation surface, not runtime completeness. Later specification findings take precedence over older summaries when they conflict."

> p 28 preamble (verbatim): "Sources were accessed on 07 October 2026. Click the linked titles for the original material. Public prices may change and are not Capewise supplier quotes."

Section kickers as printed: "SOURCES / UPLOADED PROJECT FILES" + "Specification and roadmap evidence";
"SOURCES / CONNECTED WORKSPACE AND MARKET" + "Connected research and paid alternatives";
"SOURCES / OFFICIAL PROCESS AND TECHNICAL CHECKS" + "Conditions that constrain commercialization".

| ID (verbatim) | Role (verbatim) |
|---|---|
| "C1 / CapeWise End-to-End Remote Browser QA & UX Audit Report" | "Notion page edited 27 Sep 2026; marked unverified. Supports historical contrast/map-overlay defects, observed pricing and proposed integration ideas. Its route-operational claims do not supersede the October assurance gaps. No fresh browser audit was run for this report." |
| "C2 / CapeWise - Cape Town Urban & Regional Property Intelligence" | "Notion page edited 01 Sep 2026; marked unverified. Historical positioning and R299 Professional pricing. Payment, tests, live database RLS, queue and enterprise-readiness claims conflict with the October specs and are not adopted as current." |
| "R1 / Lightstone - Once-off Residential Property Reports" | "Official provider page, retrieved through Firecrawl. Property Report: R138 plus VAT; buyer/seller valuation reports: R175 excluding VAT. Used as evidence of an offered paid report category and price competition, not wholesale data rights or demand for CapeWise." |
| "R2 / CMA Info - Price List 2026" | "Official one-page price sheet, retrieved through Firecrawl. Printed heading is 2026; PDF metadata title says 2024. The displayed office price is R680 excluding VAT with R85 excluding VAT per additional user. It includes property/CMA/map tools and fair-use conditions; confirm current terms before procurement." |
| "R3 / City of Cape Town - GV2025 Provincial Gazette Notice" | "Official notice indexed in web research: general roll applicable 1 Jul 2026; ordinary objection window 20 Feb-30 Apr 2026. Direct PDF retrieval failed; the indexed official notice excerpt and linked City process page R4 were available. No later broad reopening was established." |
| "R4 / City of Cape Town - Objecting to your property valuation" | "Official live process page: eligibility, prescribed forms, objection/appeal process and existing rates-only calculator. Its posted SV03/GV2022 deadline is 31 Aug 2026, also elapsed at this report date. Check the relevant property and notices before offering filing support." |
| "R5 / City of Cape Town - Development Management Scheme" | "Official planning page accessed through web research. Links the consolidated Municipal Planning Amendment By-law (2025). Used to require current scheme versions and property-specific restrictions, rather than an unconditional DMS 2015 rights promise." |
| "R6 / Payfast - Recurring Payments and Subscription Billing" | "Official provider page retrieved through Firecrawl. Documents tokenized scheduled card payments and API management of subscriptions. It establishes available payment capability, not CapeWise integration, merchant eligibility, fees or suitability of every payment method." |
| "R7 / City of Cape Town - Open Data terms of use" | "Official page retrieved through Firecrawl. Data is provided as-is, with accuracy/availability disclaimers and references to third-party terms. Used to require dataset-specific conditions and prevent official endorsement or blanket accuracy claims." |
| "R8 / Information Regulator - Direct marketing statement, 21 April 2026" | "Official statement accessed in web research. Explains continuing POPIA section 69 requirements for unsolicited electronic marketing, including consent and the qualifying existing-customer route. Used to design lawful acquisition, opt-out and contact-data handling; detailed workflow needs applicable legal review." |
| "R9 / Express - Using middleware" | "Official framework documentation retrieved through Context7, library /websites/expressjs. Router-level middleware provides an available mechanism for pre-handler checks. It does not establish that CapeWise authorization is correctly configured; enforcement must be tested." |

> Research limitations and excluded assumptions (verbatim, p 29): "No customer interviews or willingness-to-pay study was available. No verified deeds/unit-data contract, commercial provider invoice, recovery drill, payment integration or current performance test was available. A search returning no GitHub/Linear match is scope-limited. The indexed City notice is identified transparently above; property-specific eligibility remains a runtime/business-process check."

## 20. Extraction completeness

- **Pages covered: 29 of 29 — the complete document.** Boundary markers `<<<PAGE 1 of 29>>>` …
  `<<<PAGE 29 of 29>>>` are all present and sequential (count actually run against the scratch file at
  import: `grep -c '<<<PAGE' → 29`); printed folios run "01 / 29" … "29 / 29". No page was skipped,
  sampled or paraphrased in place of mirroring.
- **Method:** pypdf text extraction of the source PDF, supplied to this import as the pre-mined text
  file (Read-tool page rendering was unavailable on this host). This import opened only the extracted
  text `.qa/scratch/report.txt` — no PDF was opened and nothing under `/home/mr/Downloads/` was read or
  referenced beyond the source path recorded in §1. Consequently **the PDF's metadata dictionary
  (Producer, CreationDate, Author, embedded Title) is not observable here and is recorded as NOT
  OBSERVABLE in §1, not as a fact.**
- **Extraction characteristics measured at this import:** the text layer is **pure ASCII** (0 bytes
  above `0x7F`), so typographic en-dashes, curly quotes and any other printed typography are **not
  reconstructable** from it; hyphens in this mirror are the extraction's ASCII hyphens, and "verbatim"
  throughout means verbatim *as extracted*. Measured sizes: **67,452 bytes total; 58 marker lines
  totalling 948 characters; 66,446 characters with the marker lines removed (newlines retained);
  64,972 characters with marker lines and all newlines removed.** A figure of "66,388 extracted
  characters" was carried in an earlier draft of this file and in the import brief's surroundings; it
  **does not reproduce under either convention above** and has been replaced by the measured values.
  Corrected at this import; the command basis is recorded so the arithmetic can be re-run.
- **Not reconstructable from the text layer:** hyperlinks (page 28 says "Click the linked titles" — no URL
  survives for `C1…C2` or `R1…R9`); layout, colour, typography and any cover or in-page graphic (no image
  content appears in the extraction output); table row/column boundaries wherever a cell's text wrapped
  across lines; the closing bracket in the CF-16 source line (p 16); the exact filename strings for `S8`,
  `S9` and `S10`, whose names were wrapped mid-token by the page layout (`…Export_2026-09` +
  `-14.pdf`, and `…Conversatio` + `n_Dossier_2026-09-14.pdf`) — the joins used above are contiguous-text
  reassembly, not independently verified filenames.
- **Ambiguity flags emitted instead of guesses:** p 2 "Commit now" / "Earn the next investment" table
  (CFR-022…CFR-025); p 19 "One-off dossier / R249" plus "Enhanced case / R499 test" (CFR-P02); p 24 the
  Phase 0 trailing block and the second Phase 1 gate block; p 22 "External / Data contracts" printed
  without an F-number (CFR-076); p 23 "Insufficient repeat demand" printed without an evidence bracket
  (CFR-085); p 16 the CF-16 source line (CFR-016). The p 20 tables are **not** flagged, because their
  column assignment is confirmed by the printed arithmetic (CFR-P26 and §17 item 23).
- **Assigned stable IDs — 116 `CFR` IDs, no gaps:**
  - `CFR-001 … CFR-020` (20) — the twenty feature recommendations, pages 9–18, numbered 1:1 with the
    source's `CF-01 … CF-20`; each records its printed PDF-claimed status, its rank from pages 7–8, the
    four labelled fields and the source line.
  - `CFR-021 … CFR-026` (6) — decision brief, page 2: first offer, the four ambiguous commit/earn pairs,
    the expired-window caution.
  - `CFR-027 … CFR-036` (10) — baseline inventory rows, page 4, with PDF-claimed status.
  - `CFR-037 … CFR-046` (10) — seven roadmap reconciliation rows (REV-01…REV-06 plus the tier/report line)
    and the three "Corrections that change the commercial decision", page 5.
  - `CFR-047 … CFR-052` (6) — five buyer segments and the positioning hypothesis, page 6.
  - `CFR-053 … CFR-058` (6) — priority-model rule, scoring method, effort definition, wait reasons,
    re-score/retire rule and near-term bundle, pages 7–8.
  - `CFR-059 … CFR-060` (2) — packaging-hypothesis narrative statements, page 19.
  - `CFR-061 … CFR-062` (2) — contribution guardrail and tracking requirement, page 20.
  - `CFR-063 … CFR-070` (8) — five acquisition-loop steps plus the proof-material, conversion-surface and
    marketing-consent rules, page 21.
  - `CFR-071 … CFR-079` (9) — foundations F1–F5, the unnumbered data-contracts row, and the stack-reuse,
    buy-versus-build and engineering-handoff statements, page 22.
  - `CFR-080 … CFR-090` (11) — ten risk-register controls plus the open-data conditions footnote, page 23.
  - `CFR-091 … CFR-116` (26) — five phases and eight phase-level statements (pages 24–25); five owner
    decisions, five measurement definitions, the cadence rule and the next-brief statement (page 26); and
    the page-29 closing statement.
- **Assigned pricing/tier IDs — `CFR-P01 … CFR-P30` (30 numbered IDs across 31 rows):** `CFR-P22a` was
  introduced as a suffixed row for the CF-17 annual-agreement statement so no already-assigned number had
  to be re-issued; it is counted separately and never merged into `CFR-P22`. Classification at import: 25
  rows **HYPOTHESIS (unvalidated)**; four rows carry cited market/provider evidence (`CFR-P09` Payfast
  capability, `CFR-P11` Lightstone, `CFR-P12` CMA Info, `CFR-P13` City free calculator); two rows are mixed
  (`CFR-P10` source-acknowledged conflicting prices, `CFR-P30` the report's inference from competitor
  evidence). No row is a CapeWise price and no row is evidence that any price is validated.
- **Source-owned identifiers mirrored verbatim (never reassigned):** `CF-01…CF-20`; `F1…F5`; `REV-01…REV-06`
  and `REV-08` (cited, undefined in S7); `IMP-001` (in two conflicting senses); `S1…S10`, `C1…C2`, `R1…R9`;
  plus the body locators listed in §17 item 8 (`PRD-FR`, `PRD-US`, `PRD-BR`, `PRD-NFR`, `OQ-P07`, `R-01/02/03`,
  `PP-8`, `ADR-001/003/004`, `TRD-REL-002`, `TRD-INT-013`, `DB-ENT-028`, `SC-01`, `IR-09`, `FLOW-##`,
  `UX-D##`, `IMP-##`).
- **Reconciliation:** none performed. This file mirrors the PDF only. `docs/planning/` and the code own
  whether any CFR item is real, current or scheduled; §1 and the §17 "PDF-claimed existence statements"
  block are the guard rails for that.
- **Gates NOT RUN, with reason:** `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`,
  `npm run build` and `npm run security:scan` were not executed — this change adds one Markdown document
  under `docs/specifications/` and modifies no source, config, rules or `package.json`, so no type, lint,
  build or test surface is affected. The document carries the slim HTML-comment header required by
  AGENTS.md §8 for Markdown, and no other file was created or edited by this import.
