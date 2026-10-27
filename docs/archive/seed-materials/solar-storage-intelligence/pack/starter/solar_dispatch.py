#!/usr/bin/env python3
"""CapeWise Solar: small, deterministic *illustrative* PV/battery energy-balance seed.

NOT a site feasibility, tariff quote, finance or production-grade battery optimiser.
No live data ingestion, tariff calendars, fixed charges, grid charging, PVGIS calculations,
degradation or regulatory decision-making. Python >=3.10; standard library only.

Usage: python3 solar_dispatch.py ../examples/scenario.json
"""
from __future__ import annotations

from dataclasses import dataclass, asdict
from datetime import datetime
from math import isfinite, sqrt
from pathlib import Path
import json
import sys
from typing import Any


def nonnegative_finite(value: float, label: str) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not isfinite(value) or value < 0:
        raise ValueError(f"{label} must be a finite nonnegative number")
    return float(value)


@dataclass(frozen=True)
class Battery:
    usable_kwh: float
    max_charge_kw: float
    max_discharge_kw: float
    round_trip_efficiency: float = 0.9
    min_soc_fraction: float = 0.1
    max_soc_fraction: float = 0.95
    initial_soc_fraction: float = 0.1  # Fraction of usable_kwh, not fraction of the SOC window

    def validate(self) -> None:
        for key in ("usable_kwh", "max_charge_kw", "max_discharge_kw"):
            nonnegative_finite(getattr(self, key), key)
        for key in ("round_trip_efficiency", "min_soc_fraction", "max_soc_fraction", "initial_soc_fraction"):
            value = getattr(self, key)
            if not isinstance(value, (int, float)) or not isfinite(value):
                raise ValueError(f"{key} must be finite")
        if not 0 < self.round_trip_efficiency <= 1:
            raise ValueError("round_trip_efficiency must be in (0,1]")
        if not 0 <= self.min_soc_fraction < self.max_soc_fraction <= 1:
            raise ValueError("require 0 <= min_soc_fraction < max_soc_fraction <= 1")
        if not self.min_soc_fraction <= self.initial_soc_fraction <= self.max_soc_fraction:
            raise ValueError("initial_soc_fraction outside permitted SOC window")


@dataclass(frozen=True)
class Interval:
    timestamp: str
    hours: float
    load_kwh: float
    pv_kwh: float
    import_rate_zar_kwh: float
    export_rate_zar_kwh: float
    peak: bool = False

    def validate(self) -> None:
        if not isinstance(self.timestamp, str):
            raise ValueError("timestamp must be an ISO offset-aware string")
        dt = datetime.fromisoformat(self.timestamp)
        if dt.utcoffset() is None:
            raise ValueError("timestamp requires explicit timezone offset")
        if dt.utcoffset().total_seconds() != 7200:
            raise ValueError("Cape Town inputs must be SAST UTC+02:00")
        nonnegative_finite(self.hours, "hours")
        if self.hours == 0 or self.hours > 24:
            raise ValueError("hours must be >0 and <=24")
        for key in ("load_kwh", "pv_kwh", "import_rate_zar_kwh", "export_rate_zar_kwh"):
            nonnegative_finite(getattr(self, key), key)
        if not isinstance(self.peak, bool):
            raise ValueError("peak must be true or false")


@dataclass
class Flow:
    timestamp: str
    pv_to_load_kwh: float
    pv_to_battery_kwh: float
    battery_to_load_kwh: float
    grid_import_kwh: float
    grid_export_kwh: float
    curtailed_kwh: float
    battery_soc_kwh: float
    variable_cost_zar: float


def simulate(
    intervals: list[Interval], battery: Battery | None = None,
    export_authorized: bool = False, dispatch: str = "self_consumption",
) -> dict[str, Any]:
    if dispatch not in {"self_consumption", "peak_only"}:
        raise ValueError("dispatch must be self_consumption or peak_only")
    if not isinstance(export_authorized, bool):
        raise ValueError("export_authorized must be boolean")
    if not intervals:
        raise ValueError("at least one interval is required")
    if battery is not None:
        battery.validate()
    eta = sqrt(battery.round_trip_efficiency) if battery else 1.0
    soc = battery.usable_kwh * battery.initial_soc_fraction if battery else 0.0
    flows: list[Flow] = []
    baseline_variable_bill = pv_only_variable_bill = battery_variable_bill = 0.0
    prev_start: datetime | None = None
    prev_hours = 0.0
    for item in intervals:
        item.validate()
        start = datetime.fromisoformat(item.timestamp)
        if prev_start is not None and (start - prev_start).total_seconds() < prev_hours * 3600 - 1e-6:
            raise ValueError("overlapping or nonchronological interval")
        prev_start, prev_hours = start, item.hours
        pv_to_load = min(item.pv_kwh, item.load_kwh)
        surplus = item.pv_kwh - pv_to_load
        deficit = item.load_kwh - pv_to_load
        reference_export = surplus if export_authorized else 0.0
        baseline_variable_bill += item.load_kwh * item.import_rate_zar_kwh
        pv_only_variable_bill += deficit * item.import_rate_zar_kwh - reference_export * item.export_rate_zar_kwh
        charge_input = discharge_output = 0.0
        if battery:
            min_soc = battery.usable_kwh * battery.min_soc_fraction
            max_soc = battery.usable_kwh * battery.max_soc_fraction
            charge_input = min(surplus, battery.max_charge_kw * item.hours, max(0.0, max_soc - soc) / eta)
            soc += charge_input * eta
            surplus -= charge_input
            may_discharge = dispatch == "self_consumption" or item.peak
            if may_discharge:
                discharge_output = min(deficit, battery.max_discharge_kw * item.hours, max(0.0, soc - min_soc) * eta)
                soc -= discharge_output / eta
                deficit -= discharge_output
            if soc + 1e-8 < min_soc or soc - 1e-8 > max_soc:
                raise ArithmeticError("battery SOC out of bounds")
        export = surplus if export_authorized else 0.0
        curtailment = surplus - export
        grid_import = deficit
        cost = grid_import * item.import_rate_zar_kwh - export * item.export_rate_zar_kwh
        battery_variable_bill += cost
        # Per-interval conservation: PV + grid + battery-out = load + battery-in + export + curtail.
        lhs = item.pv_kwh + grid_import + discharge_output
        rhs = item.load_kwh + charge_input + export + curtailment
        if abs(lhs - rhs) > 1e-7:
            raise ArithmeticError(f"energy not conserved at {item.timestamp}: {lhs} vs {rhs}")
        flows.append(Flow(item.timestamp, pv_to_load, charge_input, discharge_output,
                          grid_import, export, curtailment, soc, cost))
    def rounded(num: float) -> float:
        return round(num, 6)
    return {
        "model_version": "capewise_illustrative_dispatch_v0.1",
        "scope": "variable energy charges only; *not* a total municipal electricity bill",
        "export_authorized": export_authorized,
        "dispatch": dispatch,
        "baseline_variable_bill_zar": rounded(baseline_variable_bill),
        "pv_only_variable_bill_zar": rounded(pv_only_variable_bill),
        "pv_battery_variable_bill_zar": rounded(battery_variable_bill),
        "pv_savings_vs_no_pv_zar": rounded(baseline_variable_bill - pv_only_variable_bill),
        "incremental_battery_value_zar": rounded(pv_only_variable_bill - battery_variable_bill),
        "battery": asdict(battery) if battery else None,
        "flows": [asdict(flow) for flow in flows],
    }


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 solar_dispatch.py ../examples/scenario.json")
    raw = json.loads(Path(sys.argv[1]).read_text())
    battery = Battery(**raw["battery"]) if raw.get("battery") is not None else None
    intervals = [Interval(**row) for row in raw["intervals"]]
    result = simulate(intervals, battery, raw.get("export_authorized", False),
                      raw.get("dispatch", "self_consumption"))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
