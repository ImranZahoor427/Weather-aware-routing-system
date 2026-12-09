import math

import pytest

from trip_planner.services.risk_engine import (
    InvalidRiskInput,
    RiskEngine,
    apply_load_rules,
    classify_wind,
)


def adjusted(wind, load):
    return RiskEngine(load).evaluate_checkpoint(
        {"wind_speed_mph": wind, "rain_rate_in_per_hour": 0.0, "snowfall_rate_in_per_hour": 0.0}
    )


@pytest.mark.parametrize(
    ("wind", "load", "expected"),
    [
        (50, 30_000, "SEVERE"),
        (50, 30_001, "NO_TRAVEL"),
        (42, 40_000, "HIGH"),
        (42, 40_001, "SEVERE"),
        (55, 0, "NO_TRAVEL"),
        (30, 70_000, "MODERATE"),
        (50, 29_999, "SEVERE"),
        (42, 39_999, "HIGH"),
        (45, 30_000.0001, "NO_TRAVEL"),
        (54.99, 30_001, "NO_TRAVEL"),
        (44.99, 30_001, "HIGH"),
        (44.99, 40_000.5, "SEVERE"),
        (35, 40_001, "SEVERE"),
        (34.99, 40_001, "MODERATE"),
        (34.99, 99_999, "MODERATE"),
        (55, 100_000, "NO_TRAVEL"),
        (0, 0, "LOW"),
        (10, 80_000, "LOW"),
        (24.99, 80_000, "LOW"),
        (25, 80_000, "MODERATE"),
    ],
)
def test_load_rules(wind, load, expected):
    assert adjusted(wind, load)["wind_adjusted_level"] == expected
    assert adjusted(wind, load)["level"] == expected


def test_exact_thresholds_do_not_trigger_rules():
    assert adjusted(50, 30_000)["load_adjustment"] is None
    assert adjusted(42, 40_000)["load_adjustment"] is None


def test_rule_two_details():
    risk = adjusted(50, 30_001)
    assert risk["wind_level"] == "SEVERE"
    assert risk["load_adjustment"] == {
        "applied": True,
        "rule": 2,
        "rule_code": "LOAD_WIND_NO_TRAVEL",
        "from": "SEVERE",
        "to": "NO_TRAVEL",
        "load_weight_lbs": 30_001,
        "load_threshold_lbs": 30_000,
        "description": "Wind 45 to under 55 mph with a load over 30,000 lbs raises wind risk from Severe to No Travel.",
    }
    assert [reason["code"] for reason in risk["reasons"]][:2] == ["WIND_SEVERE", "LOAD_WIND_NO_TRAVEL"]


def test_rule_three_message():
    risk = adjusted(42, 42_000)
    message = next(reason["message"] for reason in risk["reasons"] if reason["code"] == "LOAD_WIND_SEVERE")
    assert message == (
        "Load weight of 42,000 lbs is over 40,000 lbs, raising wind risk from High to Severe (load rule 3)."
    )


def test_rule_one_needs_no_load_adjustment():
    risk = adjusted(55, 0)
    assert risk["wind_level"] == "NO_TRAVEL"
    assert risk["load_adjustment"] is None


@pytest.mark.parametrize("wind", [0, 10, 25, 34.99, 35, 44.99, 45, 54.99, 55, 80])
@pytest.mark.parametrize("load", [0, 30_000, 30_001, 40_000, 40_001, 80_000])
def test_load_never_lowers_wind_risk(wind, load):
    order = ["LOW", "MODERATE", "HIGH", "SEVERE", "NO_TRAVEL"]
    base = classify_wind(wind)
    level, _rule = apply_load_rules(base, load)
    assert order.index(level) >= order.index(base)


@pytest.mark.parametrize("load", [0, 30_001, 40_001, 80_000])
def test_rain_and_snow_are_unaffected_by_load(load):
    risk = RiskEngine(load).evaluate_checkpoint(
        {"wind_speed_mph": 5.0, "rain_rate_in_per_hour": 0.3, "snowfall_rate_in_per_hour": 1.5}
    )
    assert (risk["rain_level"], risk["snow_level"], risk["level"]) == ("HIGH", "HIGH", "HIGH")
    assert risk["load_adjustment"] is None


@pytest.mark.parametrize("load", [-1, -0.001, math.nan, math.inf, "35000", True, None])
def test_invalid_load_weight(load):
    with pytest.raises(InvalidRiskInput):
        apply_load_rules("HIGH", load)


def test_missing_wind_data_applies_no_load_rule():
    risk = RiskEngine(80_000).evaluate_checkpoint(
        {"wind_speed_mph": None, "rain_rate_in_per_hour": 0.0, "snowfall_rate_in_per_hour": 0.0}
    )
    assert risk["wind_level"] is None and risk["wind_adjusted_level"] is None
    assert risk["load_adjustment"] is None
    assert risk["level"] == "UNAVAILABLE"
