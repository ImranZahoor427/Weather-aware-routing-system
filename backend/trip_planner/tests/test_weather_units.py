import math
from decimal import Decimal

import pytest

from trip_planner.utils.units import (
    UnsupportedUnitError,
    accumulation_to_hourly_rate,
    depth_sum_to_inches,
    depth_to_inches,
    wind_speed_to_mph,
)


@pytest.mark.parametrize(
    ("value", "unit", "expected"),
    [
        (40.0, "km/h", 24.854847689493),
        (1.609344, "km/h", 1.0),
        (10.0, "m/s", 22.369362920544),
        (1.0, "kn", 1.150779448023),
        (42.0, "mp/h", 42.0),
        (42.0, "mph", 42.0),
        (0.0, "km/h", 0.0),
    ],
)
def test_wind_speed_conversions(value, unit, expected):
    assert wind_speed_to_mph(value, unit) == pytest.approx(expected, abs=1e-9)


def test_mph_is_not_converted_again():
    assert wind_speed_to_mph(24.9, "mp/h") == 24.9


@pytest.mark.parametrize(
    ("value", "unit", "expected"),
    [
        (6.35, "mm", 0.25),
        (25.4, "mm", 1.0),
        (2.54, "cm", 1.0),
        (1.27, "cm", 0.5),
        (0.32, "inch", 0.32),
        (0.0, "mm", 0.0),
    ],
)
def test_depth_conversions(value, unit, expected):
    assert depth_to_inches(value, unit) == pytest.approx(expected, abs=1e-12)


def test_hourly_accumulation_is_an_average_rate():
    assert accumulation_to_hourly_rate(0.25) == 0.25
    assert accumulation_to_hourly_rate(0.5, hours=2) == 0.25
    assert accumulation_to_hourly_rate(None) is None
    with pytest.raises(ValueError):
        accumulation_to_hourly_rate(0.1, hours=0)


def test_missing_values_stay_missing():
    assert wind_speed_to_mph(None, "mp/h") is None
    assert depth_to_inches(None, "mm") is None


@pytest.mark.parametrize("value", [-0.1, math.nan, math.inf, "1.0", True])
def test_invalid_measurements_are_rejected(value):
    with pytest.raises(ValueError):
        depth_to_inches(value, "mm")
    with pytest.raises(ValueError):
        wind_speed_to_mph(value, "mp/h")


@pytest.mark.parametrize("unit", ["furlong/fortnight", "", None, "MM", "kph"])
def test_unsupported_units_are_rejected(unit):
    with pytest.raises(UnsupportedUnitError):
        depth_to_inches(1.0, unit)
    with pytest.raises(UnsupportedUnitError):
        wind_speed_to_mph(1.0, unit)


def test_values_near_risk_thresholds_keep_full_precision():
    assert depth_to_inches(2.539, "mm") < 0.10
    assert depth_to_inches(2.54, "mm") == pytest.approx(0.1, abs=1e-15)
    assert wind_speed_to_mph(40.2, "km/h") < 25
    assert wind_speed_to_mph(40.2, "km/h") == float(Decimal("40.2") / Decimal("1.609344"))


@pytest.mark.parametrize(
    ("value", "unit", "expected"),
    [
        (2.54, "mm", 0.10),
        (6.35, "mm", 0.25),
        (12.7, "mm", 0.50),
        (25.4, "mm", 1.00),
        (1.27, "cm", 0.50),
        (2.54, "cm", 1.00),
        (5.08, "cm", 2.00),
        (7.62, "cm", 3.00),
        (40.2336, "km/h", 25.0),
        (88.51392, "km/h", 55.0),
    ],
)
def test_values_exactly_on_a_risk_threshold_convert_to_exactly_that_threshold(value, unit, expected):
    convert = wind_speed_to_mph if unit == "km/h" else depth_to_inches
    assert convert(value, unit) == expected


@pytest.mark.parametrize(
    ("rain", "showers", "expected"),
    [(0.0, 12.7, 0.5), (0.1, 12.6, 0.5), (2.5, 10.2, 0.5), (20.0, 5.4, 1.0), (12.7, 12.7, 1.0), (1.2, 1.34, 0.1)],
)
def test_rain_plus_showers_is_summed_exactly(rain, showers, expected):
    assert depth_sum_to_inches(((rain, "mm"), (showers, "mm"))) == expected


def test_depth_sum_keeps_missing_values_missing_and_validates():
    assert depth_sum_to_inches(((1.0, "mm"), (None, "mm"))) is None
    with pytest.raises(ValueError):
        depth_sum_to_inches(((1.0, "mm"), (-0.1, "mm")))
    with pytest.raises(UnsupportedUnitError):
        depth_sum_to_inches(((1.0, "mm"), (1.0, "furlong")))
