<!--
FILE: docs/archive/seed-materials/solar-storage-intelligence/pack/01_PRODUCT_AND_DELIVERY.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 01 | Product scope and phased delivery

## 1. Problem and buyer promise

CapeWise turns scattered municipal, provincial, national and open-science information into a traceable preliminary solar and battery feasibility workflow for a Cape Town property. The core value is **one map and one evidence-backed report** across solar yield, energy economics, permissions and uncertainty.

**Customers:** property owners, small landlords, small businesses, rooftop solar installers, developers and energy consultants. Do not claim official partnership, endorsement or approval by the City, Eskom, SARS or SAPVIA.

## 2. Customer workflows

### Residential property screening
1. Pin property and confirm rooftop/user-defined area. Ask for owner/tenant status and electricity distributor.
2. Show footprint and imagery/terrain references if legally usable; highlight source date and confidence.
3. Optional hand-drawn usable roof areas, setbacks/clearances, roof aspect/tilt, obstructions and intended panel size. Auto-derivation only when supportable.
4. PV yield estimate with radiation monthly graph, production range and source/version.
5. Customer uploads local electricity usage or chooses a clearly labelled synthetic typical load profile. Ask for current tariff and meter type.
6. Scenarios: baseline grid; PV only; PV + configurable LiFePO4 battery; no export or permitted export; TOU or non-TOU.
7. Present solar payback and battery **incremental** payback separately, conditional on tariffs, capital costs, maintenance and replacements.
8. Regulatory checklist relevant to distributor, municipal heritage/planning context and property status.
9. Download report: assumptions, source evidence, cost ranges, blockers and professional inspection requirements.

### Commercial/mixed-use screening
- Multiple load profiles; weekday/weekend; seasonal demand and demand charges; three-phase and import capacity assumptions; onsite consumption and peak shaving; asset-level portfolio summaries.
- Distinguish business consumption tariff from residential tariff. Do not map residential feed-in rules onto C&I without verification.
- Treat structural design, fire approval, finance and connection offer as external professional gate.

### Regional/utility-scale reconnaissance (post-MVP)
- Site polygon, land status, protected-area screening, slopes, environmental sensitivities, grid-proximity *not capacity*, EIA/exclusion assessment, wheeling/PPA scenario library.
- Grid connection capacity, grid-queue position, land ownership, cadastral rights and servitudes cannot be established merely from public map features.

## 3. UI sections

- **Solar map:** available parcel/building references, user's selected roof polygon, irradiation, PVOUT, potential shade, conservation overlays; distinct toggles for `Verified`, `Modelled`, `Assumed`, `Restricted/Unavailable`.
- **Roof studio:** drawing/editing, pitch/azimuth, setbacks, obstructions, usable area, module count and warnings.
- **Sun & shade timeline:** hour/day/month sliders, solstice/equinox presets, south-African timezone, visible sun vector, shading uncertainty band.
- **Battery lab:** usable kWh, charge/discharge kW, minimum reserve, efficiency, grid charging toggle (OFF by default), load shifting, outage reserve, export limit; scenario graphs.
- **Tariff comparator:** rate-period heatmap, billing year/version, VAT toggle, flat vs TOU, AMI/admin/capacity charge, seasonal months, credits and fees.
- **Regulatory navigator:** search by address/point, distributor, use case and capacity; links to official documents and checklists; status `required`, `may apply`, `needs confirmation`, `not applicable` only with explicit evidence.
- **Evidence panel:** each result shows `source_url`, official owner, retrieval date, valid date range, commercial licence, estimated confidence, analyst notes.
- **Report builder:** preliminary report PDF/Markdown later; versioned JSON+HTML MVP, optional paid human-assisted quality review once commercially authorized.

## 4. Required extra functionality

**High priority**
- Source and licence scanner/registry; fail closed for unverified reuse.
- Changed-tariff monitor with human-reviewed publication and version diff.
- Separate owner vs tenant consent and electricity-provider resolution.
- Roof drawing fallback to avoid false confidence in remote-sensed geometry.
- Energy bill data importer with PII redaction, timezone validation, interval diagnostics and secure storage.
- `no export`, `export authorized`, `export status unknown` split; unknown never valued as revenue.
- **Report explainability**: range, sensitivity to panel price and yield, explicit source versions.
- Report reproducibility: algorithm version + inputs + tariff rule version + source hashes.
- Mobile-first low-bandwidth map with offline report viewing; graceful fallback if source API fails.

**Medium priority**
- Outage resilience: essential load runtime and battery reserve; **not a guarantee of supply**.
- Battery thermal/chemistry profile assumptions and replacement year sensitivity.
- Panel degradation, insurance/cleaning, inverter replacement, discount rate and export compensation type.
- Three-shade scenario views: none / estimated / surveyed.
- Uncertainty Monte Carlo and NPV/IRR (label scenarios, avoid false precision).
- Multi-building/portfolio batch jobs and GIS tile caches compliant with licence.

**Post-MVP/experimental**
- 3D shadow ray-casting where legally sourced true DSM + roof surface mesh exist.
- Multi-criteria rooftop placement optimizer with safe setbacks and engineering approval.
- AI agent suggesting battery dispatch strategy, evaluated against deterministic simulator and hard constraints.
- Utility-scale feasibility/wheeling/energy tender watch and climate future scenarios.

## 5. Phase boundaries

- **P0:** inventory code/ADRs, licensing and sources, security, architecture alignment.
- **P1:** GIS parcel/roof selection, typed provenance, manual roof area and supply-provider override.
- **P2:** PVGIS adapter and 12-month PV production, source caching and benchmark comparison.
- **P3:** deterministic interval PV+battery dispatch and tariff matrix, peak/off-peak dashboard.
- **P4:** temporal shading with graded certainty, *no roof-level accuracy claim without appropriate height data*.
- **P5:** regulatory hub, human-reviewed rules and audit-ready report.
- **P6:** pilot acceptance, limited assisted customer case, then commercialization only after release gates.

## 6. MVP exit criteria

- No restricted data appears in commercially delivered API, tiles or reports.
- End-to-end Cape Town test property works with a user-drawn roof and synthetic/user-provided load.
- 8760 hourly model covers a non-leap year and 8784 a leap year; half-hour resolution supported.
- Deterministic energy conservation tests pass with battery losses and cut-offs.
- Both Cape Town electricity distributor and Eskom-supplied property paths direct to correct authority; unresolved area explicitly labelled.
- Report provides source ownership, licence, data vintage, tariff effective period, date generated, uncertainties and recommended professional validation.
