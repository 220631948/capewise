"""Smoke and conservation regressions for the illustrative interval engine."""
import unittest
from solar_dispatch import Battery, Interval, simulate


def i(hour, load, pv, peak=False, buy=3.0, sell=1.0, duration=1.0):
    return Interval(f"2026-10-20T{hour:02d}:00:00+02:00", duration, load, pv, buy, sell, peak)


class SolarDispatchTests(unittest.TestCase):
    def test_no_pv_or_battery(self):
        out = simulate([i(8, 2.0, 0.0)])
        self.assertEqual(out["baseline_variable_bill_zar"], 6)
        self.assertEqual(out["pv_only_variable_bill_zar"], 6)
        self.assertEqual(out["pv_battery_variable_bill_zar"], 6)
        self.assertEqual(out["flows"][0]["grid_import_kwh"], 2)

    def test_no_export_policy(self):
        out = simulate([i(10, 1.0, 4.0)], export_authorized=False)
        f = out["flows"][0]
        self.assertEqual(f["grid_export_kwh"], 0)
        self.assertEqual(f["curtailed_kwh"], 3)

    def test_export_energy_credit(self):
        out = simulate([i(10, 1.0, 4.0)], export_authorized=True)
        self.assertEqual(out["pv_only_variable_bill_zar"], -3)
        self.assertEqual(out["flows"][0]["grid_export_kwh"], 3)

    def test_battery_loss_and_peak_target(self):
        battery = Battery(usable_kwh=4, max_charge_kw=4, max_discharge_kw=4,
                          min_soc_fraction=0, max_soc_fraction=1, initial_soc_fraction=0,
                          round_trip_efficiency=.81)
        out = simulate([i(9, 0, 3), i(10, 2, 0, peak=False), i(18, 4, 0, peak=True)],
                       battery, dispatch="peak_only")
        f = out["flows"]
        self.assertAlmostEqual(f[0]["battery_soc_kwh"], 2.7)
        self.assertAlmostEqual(f[1]["battery_to_load_kwh"], 0)
        self.assertAlmostEqual(f[2]["battery_to_load_kwh"], 2.43)
        self.assertAlmostEqual(f[2]["battery_soc_kwh"], 0)

    def test_max_charge_discharge_per_interval(self):
        b = Battery(usable_kwh=4, max_charge_kw=2, max_discharge_kw=1,
                    min_soc_fraction=0, max_soc_fraction=1, initial_soc_fraction=0)
        out = simulate([i(9, 0, 10, duration=.5), i(10, 10, 0, duration=.5)], b)
        self.assertLessEqual(out["flows"][0]["pv_to_battery_kwh"], 1)
        self.assertLessEqual(out["flows"][1]["battery_to_load_kwh"], .5)

    def test_bad_timezone_is_rejected(self):
        with self.assertRaises(ValueError):
            simulate([Interval("2026-10-20T11:00:00", 1, 1, 0, 3, 0)])

    def test_overlapping_intervals_rejected(self):
        with self.assertRaises(ValueError):
            simulate([i(8, 1, 0), i(8, 1, 0)])

    def test_bad_soc_rejected(self):
        with self.assertRaises(ValueError):
            simulate([i(8, 1, 0)], Battery(4, 2, 2, min_soc_fraction=.3,
                         max_soc_fraction=.7, initial_soc_fraction=.1))

    def test_deterministic(self):
        cases = [i(9, 1, 2), i(10, 2, 0)]
        a = simulate(cases, Battery(4, 2, 2))
        b = simulate(cases, Battery(4, 2, 2))
        self.assertEqual(a, b)


if __name__ == "__main__":
    unittest.main()
