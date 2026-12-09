import math

import pytest

from trip_planner.constants import RISK_SCORES
from trip_planner.services.risk_engine import (
    InvalidRiskInput,
    RiskEngine,
    classify_rain,
    classify_snow,
    classify_wind,
    is_valid_measurement,
    max_level,
    score_of,
)


def weather(wind=10.0, rain=0.0, snow=0.0):
    return {"wind_speed_mph": wind, "rain_rate_in_per_hour": rain, "snowfall_rate_in_per_hour": snow}


def codes(risk):
    return [reason["code"] for reason in risk["reasons"]]


@pytest.mark.parametrize(
    ("mph", "level"),
    [
        (0, "LOW"),
        (24.99, "LOW"),
        (24.999999, "LOW"),
        (25, "MODERATE"),
        (25.0, "MODERATE"),
        (34.99, "MODERATE"),
        (35, "HIGH"),
        (44.99, "HIGH"),
        (45, "SEVERE"),
        (54.99, "SEVERE"),
        (54.999999, "SEVERE"),
        (55, "NO_TRAVEL"),
        (70, "NO_TRAVEL"),
    ],
)
def test_wind_thresholds(mph, level):
    assert classify_wind(mph) == level


@pytest.mark.parametrize(
    ("rate", "level"),
    [
        (0, "LOW"),
        (0.099, "LOW"),
        (0.10, "MODERATE"),
        (0.249, "MODERATE"),
        (0.25, "HIGH"),
        (0.499, "HIGH"),
        (0.50, "SEVERE"),
        (1.00, "SEVERE"),
        (1.0000001, "NO_TRAVEL"),
        (1.001, "NO_TRAVEL"),
        (4.0, "NO_TRAVEL"),
    ],
)
def test_rain_thresholds_resolve_shared_boundaries_upwards(rate, level):
    assert classify_rain(rate) == level


@pytest.mark.parametrize(
    ("rate", "level"),
    [
        (0, "LOW"),
        (0.499, "LOW"),
        (0.50, "MODERATE"),
        (0.999, "MODERATE"),
        (1.00, "HIGH"),
        (1.999, "HIGH"),
        (2.00, "SEVERE"),
        (3.00, "SEVERE"),
        (3.001, "NO_TRAVEL"),
    ],
)
def test_snow_thresholds_resolve_shared_boundaries_upwards(rate, level):
    assert classify_snow(rate) == level


def test_no_premature_rounding():
    assert classify_wind(54.99) == "SEVERE"
    assert classify_rain(1.001) == "NO_TRAVEL"
    assert classify_rain(1.0) == "SEVERE"
    assert classify_snow(3.0) == "SEVERE"


@pytest.mark.parametrize("value", [math.nan, math.inf, -math.inf, -0.01, "30", "abc", True, False, None, [1], {}])
def test_invalid_measurements_are_rejected(value):
    assert not is_valid_measurement(value)
    for classify in (classify_wind, classify_rain, classify_snow):
        with pytest.raises(InvalidRiskInput):
            classify(value)


def test_scores_and_unavailable():
    assert RISK_SCORES == {"LOW": 0, "MODERATE": 1, "HIGH": 2, "SEVERE": 3, "NO_TRAVEL": 4}
    assert score_of("UNAVAILABLE") is None
    assert max_level(["LOW", "UNAVAILABLE", None]) == "LOW"
    assert max_level([]) is None


def test_all_components_low():
    risk = RiskEngine(0).evaluate_checkpoint(weather())
    assert risk["status"] == "complete"
    assert (risk["level"], risk["score"]) == ("LOW", 0)
    assert codes(risk) == ["WIND_LOW", "RAIN_LOW", "SNOW_LOW"]
    assert risk["missing_fields"] == [] and risk["load_adjustment"] is None


@pytest.mark.parametrize(
    ("values", "level", "first"),
    [
        (weather(wind=40), "HIGH", "WIND_HIGH"),
        (weather(rain=0.3), "HIGH", "RAIN_HIGH"),
        (weather(snow=2.5), "SEVERE", "SNOW_SEVERE"),
        (weather(wind=30, rain=1.5), "NO_TRAVEL", "RAIN_NO_TRAVEL"),
    ],
)
def test_the_highest_component_decides_and_is_listed_first(values, level, first):
    risk = RiskEngine(0).evaluate_checkpoint(values)
    assert risk["level"] == level
    assert codes(risk)[0] == first


def test_equal_components_keep_wind_rain_snow_order():
    risk = RiskEngine(0).evaluate_checkpoint(weather(wind=36, rain=0.3, snow=1.5))
    assert risk["level"] == "HIGH"
    assert codes(risk) == ["WIND_HIGH", "RAIN_HIGH", "SNOW_HIGH"]


def test_risk_is_the_maximum_not_the_average():
    risk = RiskEngine(0).evaluate_checkpoint(weather(wind=30, rain=1.2, snow=0))
    assert risk["level"] == "NO_TRAVEL"
    assert risk["score"] == 4


def test_load_adjustment_can_dominate():
    risk = RiskEngine(42_000).evaluate_checkpoint(weather(wind=42, rain=0.3, snow=0))
    assert (risk["wind_level"], risk["wind_adjusted_level"], risk["rain_level"]) == ("HIGH", "SEVERE", "HIGH")
    assert risk["level"] == "SEVERE"
    assert codes(risk)[:3] == ["WIND_HIGH", "LOAD_WIND_SEVERE", "RAIN_HIGH"]
    assert risk["load_adjustment"]["rule_code"] == "LOAD_WIND_SEVERE"


@pytest.mark.parametrize(
    ("missing", "code"),
    [("wind", "MISSING_WIND_DATA"), ("rain", "MISSING_RAIN_DATA"), ("snow", "MISSING_SNOW_DATA")],
)
def test_one_missing_measurement_makes_the_checkpoint_unavailable_not_low(missing, code):
    values = weather(**{missing: None})
    risk = RiskEngine(0).evaluate_checkpoint(values)
    assert risk["status"] == "incomplete"
    assert risk["level"] == "UNAVAILABLE"
    assert risk["score"] is None
    assert risk["known_lower_bound"] == "LOW"
    assert codes(risk)[0] == code
    assert len(risk["missing_fields"]) == 1


def test_all_weather_missing():
    for value in (None, {}, weather(None, None, None), {"status": "provider_error"}):
        risk = RiskEngine(0).evaluate_checkpoint(value)
        assert risk["level"] == "UNAVAILABLE" and risk["score"] is None
        assert risk["known_lower_bound"] is None
        assert codes(risk) == ["MISSING_WIND_DATA", "MISSING_RAIN_DATA", "MISSING_SNOW_DATA"]
        assert risk["wind_level"] is risk["rain_level"] is risk["snow_level"] is None


def test_lower_bound_reports_the_highest_known_component():
    risk = RiskEngine(0).evaluate_checkpoint(weather(wind=None, rain=0.3))
    assert risk["level"] == "UNAVAILABLE"
    assert risk["known_lower_bound"] == "HIGH"


def test_partial_weather_with_confirmed_no_travel_keeps_no_travel():
    risk = RiskEngine(0).evaluate_checkpoint(weather(wind=60, rain=None, snow=None))
    assert risk["level"] == "NO_TRAVEL"
    assert risk["score"] == 4
    assert risk["status"] == "incomplete"
    assert codes(risk) == ["WIND_NO_TRAVEL", "MISSING_RAIN_DATA", "MISSING_SNOW_DATA"]


def test_partial_weather_with_load_no_travel_keeps_no_travel():
    risk = RiskEngine(30_001).evaluate_checkpoint(weather(wind=50, rain=None))
    assert (risk["level"], risk["status"]) == ("NO_TRAVEL", "incomplete")


@pytest.mark.parametrize("bad", [math.nan, math.inf, -1.0, "12", True])
def test_invalid_weather_values_are_unavailable_never_zero(bad):
    risk = RiskEngine(0).evaluate_checkpoint(weather(rain=bad))
    assert risk["level"] == "UNAVAILABLE"
    assert risk["rain_level"] is None
    assert "INVALID_RAIN_DATA" in codes(risk)
    assert risk["missing_fields"] == ["rain_rate_in_per_hour"]


def test_zero_is_a_valid_measurement():
    risk = RiskEngine(0).evaluate_checkpoint(weather(wind=0, rain=0, snow=0))
    assert risk["status"] == "complete" and risk["level"] == "LOW"


@pytest.mark.parametrize("load", [-1, math.nan, math.inf, "40000", True, None])
def test_invalid_load_is_rejected(load):
    with pytest.raises(InvalidRiskInput):
        RiskEngine(load).evaluate_checkpoint(weather())


def test_reason_messages_state_value_band_and_level_without_rounding_across_a_threshold():
    risk = RiskEngine(0).evaluate_checkpoint(weather(wind=54.999, rain=1.001, snow=0.0))
    messages = {reason["code"]: reason["message"] for reason in risk["reasons"]}
    assert messages["WIND_SEVERE"] == "Wind speed of 54.9 mph (45 to under 55 mph) is Severe risk."
    assert messages["RAIN_NO_TRAVEL"] == "Rainfall of 1.001 in/hr (above 1.00 in/hr) is No Travel risk."
    assert messages["SNOW_LOW"] == "Snowfall of 0.00 in/hr (below 0.50 in/hr) is Low risk."


def test_reasons_never_mention_unsupported_conditions():
    risk = RiskEngine(45_000).evaluate_checkpoint(weather(wind=50, rain=0.6, snow=2.1))
    text = " ".join(reason["message"].lower() for reason in risk["reasons"])
    for word in ("temperature", "visibility", "gust", "ice", "fog"):
        assert word not in text


def test_evaluation_is_deterministic():
    values = weather(wind=47.3, rain=0.26, snow=0.7)
    assert RiskEngine(31_000).evaluate_checkpoint(values) == RiskEngine(31_000).evaluate_checkpoint(dict(values))
