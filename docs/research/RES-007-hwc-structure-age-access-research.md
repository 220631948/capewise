<!--
FILE: docs/research/RES-007-hwc-structure-age-access-research.md
PURPOSE: Research record for RES-007 — Heritage Western Cape (HWC) and CoCT access to property-level structure construction-age data, and the Section 34 NHRA gap that blocks PBI-013 from issuing any "clear" heritage verdict.
LAST-VERIFIED: 2026-10-31 (artifact created by transcription; NO research has been executed and no authority has been confirmed)
CHANGE NOTES:
  - 2026-10-31: Created to close the verified gap that `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md:39` has listed `RES-007` as `PLANNED` with no research file in `docs/research/`. The only HWC RFI and safe-harbor material in the repository sat inside an untracked draft owned by a different automation agent. Content below is transcribed verbatim from that draft and is attributed, not adopted. Nothing here is a statutory finding, a data-availability confirmation, or implementation authorization for `PBI-013`.
-->

# RES-007: Heritage Western Cape (HWC) HPOZ & 60-Year Structure-Age Data Access — Research

**Status:** PLANNED
**Research ID:** RES-007
**Priority:** P2
**Blocks:** PBI-013 (Heritage Protection Overlay / HPOZ Screener), FEAT-PLAN-002
**Owner (per `07-RESEARCH-VALIDATION-BACKLOG.md:39`):** Town Planning Lead
**Wave:** WAVE-3
**Date opened:** 2026-10-31 (record creation; not evidence of work started)

---

## 1. Provenance of this record

**READ THIS BEFORE CITING ANYTHING BELOW.**

Everything in §3 and §4 is a **verbatim transcription** of material that existed only in an untracked working-tree draft belonging to a different automation agent, not to this session:

- Source file: `docs/planning/2026-10-31-pbi-013-heritage-prerequisite-spec.md` §5.1–§5.3 (lines 139–186)
- Source SHA-256 at transcription time: `9ab1d450203e28fc6c1c800f435c944104ed1804b797a5481fab8bd1b4191e1e`
- The source is **unattributed, uncommitted, and not registered** as an approved specification. It self-declared `AUTHORITY: High`, which `docs/AGENTS.md` §19.4 does not permit for a planning draft. The citation above is by path **and** content hash so this record survives the draft being merged, moved, or archived.

Transcribing it here does **not** adopt it. The named data assets, gradings, statutes, and licensing instruments in §4 have **not** been verified against HWC, CoCT, or any primary source. They are recorded as *claims to be tested by the RFI*, which is exactly what an RFI is for.

**ASSUMPTION, not FACT:** that HWC lacks a public REST API for structure construction age (§3). This is the draft's assertion and is the first thing the RFI must confirm or refute.

## 2. Why this record exists at all

`PBI-013` cannot responsibly ship a heritage verdict without property-level construction-year data. The canonical feature specification `docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md` and the owner plan `docs/plans/2026-10-30-feat-plan-002-heritage-overlay-screener-tdd-plan.md` (`PLAN_DRAFT`, explicitly **not** implementation-authorized) both gate on `RES-007` plus `DATA-006`. Pattern 2 of `2026-10-31-prar-x-shared-corrections-registry.md` forbids any "heritage-clear" badge; the reason that prohibition exists is recorded in §3.

A related trap is documented in the draft at §2.2 ("The Cadastre Registration Date Trap") and is the substantive risk this research must resolve: **cadastral registration, deeds transfer, and title-deed dates record land tenure history, not building construction year.** Substituting one for the other would produce a false statutory verdict.

## 3. The Section 34 data-access problem

- **The Gap:** Heritage Western Cape (HWC) maintains a statutory register of declared heritage sites and Section 34 permit applications, but does not provide an automated public REST API exposing the construction age of every building in the Western Cape.
- **The Risk:** Without structure-specific construction year data, automated software cannot deterministically flag whether a building outside an HPOZ was erected in 1960 (>60 years, permit required) or 1970 (<60 years, permit exempt).

## 4. Formal HWC & CoCT RFI protocol (to be executed)

To advance `RES-007`, the Town Planning Lead must execute the following structured Request for Information (RFI):

1. **Target Authorities:**
   - Heritage Western Cape (Chief Executive Officer / Heritage Officers Committee)
   - City of Cape Town Environmental Management Department: Heritage Resources Section (HRS)
2. **Data Assets Requested:**
   - CoCT Heritage Resources Inventory Database (incorporating structure-level gradings: Grade IIIA, IIIB, IIIC, and Proposed NCW).
   - Historical Building Plan Digitization Index (date of initial erection/plan approval).
3. **Licensing & Public Sector Reuse Agreement:**
   - Formal agreement governing the ingestion of heritage survey inventories into CapeWise under the Promotion of Administrative Justice Act (PAJA) and Spatial Data Infrastructure Act (Act 54 of 2003).

### 4.1 Execution status

**NOT STARTED.** No RFI has been sent, no response has been received, and no sample data has been obtained. The checkboxes below are open by default:

- [ ] RFI dispatched to HWC and CoCT HRS (manual action — requires owner/lead authorization, same class of external dependency as `RES-004`'s vendor RFI)
- [ ] Structure-age data availability and format confirmed
- [ ] Publishing terms and reuse rights established (`DATA-006` terms remain `UNVERIFIED` per `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md:30`)
- [ ] Coverage and refresh cadence documented
- [ ] Section 34 age-threshold rule settled with a heritage practitioner

Until at least the first three close, `PBI-013` stays in `docs/planning/15-NEXT-WORK-QUEUE.md` §1.C `RESEARCH FIRST` and no product code is authorized.

## 5. Proposed statutory disclaimer / safe-harbor copy

Pending complete property-level structure-age integration, the draft requires that UI screens (`PropertyOverviewCard`, `MapPage`, `RightDetailDrawer`) and exported Due Diligence PDF dossiers render the following notices. **This is proposed copy, not approved copy** — see §5.3 before shipping any of it.

### A. UI component advisory badge (outside mapped HPOZ)

```
[🏛️ Heritage: Outside Mapped HPOZ]
Advisory Notice: Age Unverified — Section 34 NHRA (60-year rule) applies province-wide.
Any structure older than 60 years requires a formal demolition/alteration permit from
Heritage Western Cape (HWC), regardless of overlay membership. Cadastral registration
date must not be substituted for construction year.
```

### B. Institutional PDF due-diligence dossier disclaimer

```
STATUTORY HERITAGE SCREENING NOTICE (ACT 25 OF 1999 & COCT MPBL §162):
1. MAPPED OVERLAY ZONES: This assessment evaluates parcel intersection against promulgated City of Cape
   Town Heritage Protection Overlay Zones (HPOZ) established under the City of Cape Town Municipal Planning
   By-Law. Parcels situated inside an HPOZ or within 50m of its boundary are subject to heightened municipal
   heritage development controls and advisory review.
2. GENERAL 60-YEAR PROTECTION: In terms of Section 34(1) of the National Heritage Resources Act (Act 25 of
   1999, NHRA), no person may alter or demolish any structure or part of a structure older than 60 years
   without a permit issued by Heritage Western Cape (HWC). This statutory requirement applies province-wide
   across all land parcels, irrespective of municipal zoning or HPOZ overlay status.
3. STRUCTURE AGE LIMITATION: Cadastral registration dates, deeds transfer dates, and title deed records
   reflect land survey and legal tenure history, NOT the physical year of building construction. CapeWise
   does not certify building age. A professional heritage practitioner or archival building plan inspection
   must be conducted prior to any demolition or structural renovation.
```

### 5.3 Legal-review precondition (open)

Statutory disclaimer text issued to clients is gated by `RES-022` (`docs/planning/15-NEXT-WORK-QUEUE.md` §1.C — "SACPLAN indemnity and advisory boundary must be vetted by SA legal counsel before issuing commercial feasibility reports"). The copy above has had **no** legal review. It is preserved here as the candidate text and the articulation of the risk, not as an approved product string.

Per `AGENTS.md` §18.10, the citations inside this copy (`Section 34(1)`, `Act 25 of 1999`, `MPBL §162`) are deliberate South African legal citations intended for user-facing rendering, not governance markers, and must stay verbatim if the copy is ever approved.

## 6. Consequence for `PBI-013` if the gap does not close

If property-level construction-year data remains unavailable, the only defensible verdict model is the tri-state recorded in QDR-083 — `TRIGGERED` inside a mapped HPOZ, `BUFFER_PROXIMITY` within 50 m, `OUTSIDE_MAPPED_HPOZ` **with a mandatory Section 34 caveat** — and `OUTSIDE_MAPPED_HPOZ` must never be rendered as clearance. That is a data-availability limitation, not a design preference.

A verified defect to resolve during planning (recorded here as a documentation finding, **not** fixed — no implementation is authorized): `src/services/planning/HeritageService.ts:59` includes `'clear'` in its status union, which is the exact badge Pattern 2 prohibits.

## 7. Verification of this record

Documentation-only artifact. Executed at creation:

- `npm run docs:links` — PASS, 0 gating failures
- `npm run governance:gate -- --dir .` — see the session note for the run tail

**NOT RUN / NOT CLAIMED:** any HWC or CoCT contact, any data verification, any statutory confirmation, any application behavior. `npx tsc --noEmit` and `npx eslint "src/" --quiet` are unaffected — no source file was touched.
