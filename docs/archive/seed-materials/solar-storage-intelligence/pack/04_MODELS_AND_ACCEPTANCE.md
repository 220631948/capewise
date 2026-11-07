<!--
FILE: docs/archive/seed-materials/solar-storage-intelligence/pack/04_MODELS_AND_ACCEPTANCE.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 04 | Scientific models, tariff logic and numerical verification

## A. Provenance and numerical precision first

The engineering pipeline must keep three different concepts separate:
- **Measured**: surveyed roof area/height, customer meter series, actual verified tariff classification.
- **Modelled**: PVGIS estimated production, estimated shadows, battery dispatch under stated assumptions.
- **Assumed**: default tilt/panel prices, load shape, roof clearance, export rights, power factor, weather and degradation.

Each number has `unit`, `time_zone`, `source_snapshot`, `method_version`, `confidence`, `uncertainty`, `assumptions`. There must be no false precision (for example, exact payback to the month from uncertain roof geometry).

## B. Site and roof geometry

- WGS84 EPSG:4326 for externally supplied lat/lon; metric geometry in a validated local projection such as EPSG:32734 for central Cape Town (UTM zone 34S); reproject per site if extending geographic scope.
- `roof_gross_m2 = area(user_polygon)`; `roof_usable_m2 = roof_gross_m2 - exclusion_zones` with **nonoverlapping** polygons or union area to avoid double subtraction.
- Roof-mounted module layout: panel rectangle dimensions, inter-row spacing for inclined racks, access/edge setbacks (locally verified), fire service routes, skylights, chimneys and maintenance paths; installer confirms each.
- `dc_capacity_kwp = count_modules * module_rated_wp / 1000`; check module footprints fit usable geometry.
- Footprints from satellite/AI do not prove permitted installation or roof strength; for many roofs, pitch/orientation are unknown. Never infer bearing capacity.

## C. PV power estimation

**Preferred pilot**: use a versioned *PVGIS* power calculation (authoritative for the model's specified inputs, not a performance guarantee). Persist `lat`, `lon`, `peakpower`, `loss`, `angle`, `aspect`, `mountingplace` or v6-equivalent documented parameters, provider database choice, request/response hash, time period and response schema version. Do not blindly reuse pre-v6 parameter conventions.

For comparison only: approximate annual estimate

`E_annual_kWh ≈ PV_dc_kWp × annual_specific_yield_kWh_per_kWp × shading_factor × additional_loss_factor`

Beware **double counting**: if PVGIS already models standard system losses, do not apply another identical system-loss term. A sun-hour approximation is never labelled a validated PVGIS assessment.

## D. Temporal shadow assessment

### Level 0: no 3D data
Estimate annual PV yield without a near-field obstacle layer and show `SHADE_DATA_UNAVAILABLE`. Allow customer to mark roof shade manually. **Never** show a precise roof-specific shadow heatmap.

### Level 1: neighborhood-scale estimated obstruction
Use commercial-compatible Open Buildings 2.5D height/footprint data (4 m effective resolution, 2016–2023) to flag possible neighboring-building shading. Show coarse uncertainty buffer; exclude trees, parapets, roof equipment, precise roof pitch and fine shadows. Interpret as `POTENTIAL_NEIGHBOR_SHADE` only.

### Level 2: survey-grade geometry, only when obtained under compatible licence
With a current DSM/DTM or measured local roof-and-obstacle mesh, calculate physically interpretable ray/line-of-sight shade at sample nodes, for every selected timestamp. Employ pvlib solar position; include tree height and seasonal foliage only with measured evidence. Time zone `Africa/Johannesburg` (+02:00, no DST) with leap years and seasonal winter/summer changes.

### Geometry method
1. Sun position: for timestamp, compute azimuth and apparent elevation using vetted library; do not confuse azimuth conventions.
2. For obstacle height difference `Δh > 0` and solar elevation angle `α > 0`, cast approximate ground shadow length `L = Δh/tan(α)` along anti-solar azimuth. **Only a screening metric**; exact roofs need actual 3D surface intersections.
3. For unobstructed panel samples, calculate plane-of-array irradiance; for shaded samples, use beam/diffuse decomposition rather than multiply all irradiance by binary visibility.
4. Aggregate at 15/30/60 min intervals. Monthly hours shaded and annual energy loss reported as range with mesh/source version.
5. Reject low/negative solar elevation, zero/invalid heights, impossible roof polygon intersections and inconsistent CRS/time zones.

**Shade model verification:** compare simulated horizon and 3 anchor shadow dates (winter solstice, summer solstice, equinox) to manually surveyed or high-confidence independent observations before releasing 'precise' outputs. No automatic claims of 3D accuracy from Open Buildings 2.5D.

## E. Electric load, battery and tariff simulator

Each interval: `timestamp` (offset-aware, SAST), `duration_hours`, `load_kwh`, `pv_kwh`, `import_rate_ZAR_per_kwh`, `export_rate_ZAR_per_kwh`, approved fixed tariff components from a versioned tariff engine, eligibility/caps.

### Energy balance

`pv_to_load = min(PV, load)`

`surplus = PV - pv_to_load`, `deficit = load - pv_to_load`

`battery_soc_next = soc_now + charge_input × eta_charge - battery_delivered / eta_discharge`

`grid_import = max(0, deficit - battery_delivered) + grid_charging_energy`

`grid_export = min(export_capacity, max(0, surplus - battery_charge_input))` only if export approval and metering/contract conditions are confirmed.

`curtailment = surplus - battery_charge_input - grid_export`

Use power limits times interval length (`kW × h = kWh`), SOC minimum reserve, SOC maximum, inverter limits, separate charge/discharge efficiencies, relevant calendar limits and device constraints. For a minimum viable dispatch choose deterministic `PV-first + optional peak-targeted discharge`. Only after verification consider MILP or LP TOU optimization (and avoid unrealistic perfect-foresight comparisons).

**Battery economics**: calculate total project savings vs no-PV, and **battery incremental value** vs identical PV-only case. Include usable capacity, capital price, installed inverter, taxes and fixed charges, time value of money, degradation, replacement, demand charges where applicable, warranty and downtime; report uncertainty bands.

### Tariff period accuracy

- Tariff effective date, electricity distributor, customer class, meter type and export eligibility are separate fields.
- CoCT 2026/27 electricity and SSEG schedules are effective from **1 July 2026** for City supply-area customers; seasonal periods and winter weekday peak windows must come from official schedule rather than assumed clock boundaries.
- Residential TOU is optional, requires AMI, and has administrative/capacity charges and no free-basic-electricity allocation. Flag total-bill cost rather than comparing only energy c/kWh.
- Pricing in source may mix inclusive/exclusive VAT: store raw components with VAT flags and calculate once. Current CoCT public webpage includes an apparent winter peak VAT-inclusive inconsistency: 781.07 × 1.15 = 898.2305 c/kWh, while webpage lists 893.23 c/kWh. **Human source reconciliation required; DO NOT silently substitute one value in production.**
- Any feed-in incentive is modelled with start/end dates, eligibility, tax treatment and annual review; don't capitalize a temporary incentive as a permanent cash flow.
- For prepaid/lifeline customers, account for thresholds/subsidies where applicable rather than applying TOU universally.
- Eskom and CoCT supplied customers must never share a tariff plan by default.

### Example modeling tests

- No PV, no battery => imports equal load, exports and curtailment zero.
- PV output more than load, no battery, no export authorization => imports zero, excess curtailed, export **zero**.
- SOC stays within minimum and maximum in every 15/30/60-min interval.
- Discharge from battery reduces available SOC by `output_kwh/eta_discharge` and cannot create energy.
- Charging into battery raises SOC by `input_kwh × eta_charge` and cannot exceed power/capacity limits.
- Constant inputs produce deterministic identical results and versioned JSON hashes.
- Off-peak grid arbitrage is forbidden unless user selects a product/tariff and all legal and metering prerequisites are valid.
- Different tariff plans/effective dates cannot be accidentally swapped.
- 8760/8784 hourly intervals and correct SAST timestamps; missing, duplicate or mismatched durations rejected.
- Export tariff unknown => no export revenue credited and report marked incomplete.
- Fixed monthly costs are included once, not multiplied by hourly intervals.

## F. Validation strategy

- Solar: compare representative Cape Town locations and fixed assumptions against official PVGIS results, review irradiance and losses for at least 12 sample months.
- Shade: geometry unit tests and sample-survey comparisons, quantify false precision.
- Battery: balance checks per interval (`load + charge_input + grid_export + curtailment = PV + discharge_output + grid_import` when no grid charge); check exact implementation energy accounting.
- Economics: golden test cases for simple constant TOU and export; difference between pre/post fixed charges; no negative tariffs or unsupported credits.
- Source: independent reference checks, API v6 contract tests, licence gate regression.
- Reports: no financial legal/regulatory claim lacking approved citations.

## G. Reference simulator limitations

`starter/solar_dispatch.py` deliberately implements a small subset with a synthetic interval stream, no PV generation formula, no built-in tariffs, no grid charging, no month fee or investment discounting. It is **an executable unit-test seed**, not an investment calculator. Production engines must add the full bill model, uncertainty and verified tariff calendars.
