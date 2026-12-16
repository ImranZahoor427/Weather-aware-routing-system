from datetime import UTC, datetime

import pytest

from trip_planner.domain import LocationForecast
from trip_planner.services.risk_engine import RiskEngine
from trip_planner.services.weather_matching_service import RAIN, SNOW, WIND, match_checkpoint_weather

CALM = {WIND: 0.0, RAIN: 0.0, SNOW: 0.0}


def level(load, **weather):
    return RiskEngine(load).evaluate_checkpoint({**CALM, **weather})["level"]


@pytest.mark.parametrize(
    ("mph", "load", "expected"),
    [
        (20, 45_000, "LOW"),
        (24.99, 45_000, "LOW"),
        (25, 45_000, "MODERATE"),
        (34.99, 45_000, "MODERATE"),
        (35, 40_000, "HIGH"),
        (35, 40_001, "SEVERE"),
        (40, 30_000, "HIGH"),
        (40, 45_000, "SEVERE"),
        (44.99, 45_000, "SEVERE"),
        (45, 30_000, "SEVERE"),
        (45, 30_001, "NO_TRAVEL"),
        (46, 45_000, "NO_TRAVEL"),
        (54.99, 10_000, "SEVERE"),
        (55, 5_000, "NO_TRAVEL"),
        (70, 0, "NO_TRAVEL"),
        (30, 45_000, "MODERATE"),
        (40, 7_000, "HIGH"),
        (40, 40_000, "HIGH"),
        (40, 40_001, "SEVERE"),
        (45, 7_000, "SEVERE"),
        (55, 0, "NO_TRAVEL"),
        (55, 30_000, "NO_TRAVEL"),
        (55, 80_000, "NO_TRAVEL"),
    ],
)
def test_assessment_wind_and_load_table(mph, load, expected):
    assert level(load, **{WIND: mph}) == expected


@pytest.mark.parametrize(
    ("rate", "expected"),
    [(0.09, "LOW"), (0.10, "MODERATE"), (0.24, "MODERATE"), (0.25, "HIGH"), (0.49, "HIGH"), (0.50, "SEVERE"),
     (1.00, "SEVERE"), (1.01, "NO_TRAVEL")],
)
def test_assessment_rain_table(rate, expected):
    assert level(45_000, **{RAIN: rate}) == expected


@pytest.mark.parametrize(
    ("rate", "expected"),
    [(0.49, "LOW"), (0.50, "MODERATE"), (0.99, "MODERATE"), (1.00, "HIGH"), (1.99, "HIGH"), (2.00, "SEVERE"),
     (3.00, "SEVERE"), (3.01, "NO_TRAVEL")],
)
def test_assessment_snow_table(rate, expected):
    assert level(45_000, **{SNOW: rate}) == expected


@pytest.mark.parametrize("load", [0, 30_000, 40_000, 80_000])
def test_load_alone_never_raises_risk_and_never_touches_rain_or_snow(load):
    assert level(load) == "LOW"
    assert level(load, **{RAIN: 0.30}) == "HIGH"
    assert level(load, **{SNOW: 1.5}) == "HIGH"


@pytest.mark.parametrize(
    ("weather", "load", "expected"),
    [
        ({WIND: 30, RAIN: 1.2}, 10_000, "NO_TRAVEL"),
        ({WIND: 30, RAIN: 1.01}, 45_000, "NO_TRAVEL"),
        ({WIND: 30, SNOW: 3.01}, 45_000, "NO_TRAVEL"),
        ({WIND: 10, SNOW: 2.5}, 10_000, "SEVERE"),
        ({WIND: 40, RAIN: 0.15}, 10_000, "HIGH"),
        ({WIND: 50, SNOW: 3.5}, 10_000, "NO_TRAVEL"),
        ({WIND: 40}, 45_000, "SEVERE"),
    ],
)
def test_the_highest_adjusted_component_decides(weather, load, expected):
    assert level(load, **weather) == expected


def test_no_travel_wind_survives_missing_rainfall():
    risk = RiskEngine(10_000).evaluate_checkpoint({WIND: 60.0, RAIN: None, SNOW: 0.0})
    assert (risk["level"], risk["status"]) == ("NO_TRAVEL", "incomplete")


def test_missing_weather_without_no_travel_is_incomplete_not_low():
    risk = RiskEngine(10_000).evaluate_checkpoint({WIND: 30.0, RAIN: None, SNOW: 0.0})
    assert (risk["level"], risk["status"], risk["known_lower_bound"]) == ("UNAVAILABLE", "incomplete", "MODERATE")


def forecast_at(eta, wind, rain_mm, snow_cm, wind_unit="km/h"):
    hour = eta.replace(minute=0)
    values = {"wind_speed_10m": wind, "rain": rain_mm, "showers": 0.0, "snowfall": snow_cm, "weather_code": 3}
    hours = {hour: values, hour.replace(hour=hour.hour + 1): values}
    units = {"wind_speed_10m": wind_unit, "rain": "mm", "showers": "mm", "snowfall": "cm", "weather_code": "wmo code"}
    return LocationForecast(latitude=40.0, longitude=-105.0, hours=hours, units=units)


def test_provider_units_are_converted_once_before_classification():
    eta = datetime(2026, 12, 15, 10, 0, tzinfo=UTC)
    weather = match_checkpoint_weather(forecast_at(eta, 72.42048, 25.4, 2.54), eta)

    assert weather[WIND] == pytest.approx(45.0, abs=1e-9)
    assert weather[RAIN] == pytest.approx(1.0, abs=1e-12)
    assert weather[SNOW] == pytest.approx(1.0, abs=1e-12)
    assert level(30_000, **{WIND: weather[WIND]}) == "SEVERE"
    assert level(30_001, **{WIND: weather[WIND]}) == "NO_TRAVEL"


@pytest.mark.parametrize(
    ("kmh", "expected"),
    [(56.3269, "MODERATE"), (56.3271, "HIGH"), (88.5139, "SEVERE"), (88.5140, "NO_TRAVEL")],
)
def test_converted_wind_keeps_full_precision_at_thresholds(kmh, expected):
    eta = datetime(2026, 12, 15, 10, 0, tzinfo=UTC)
    mph = match_checkpoint_weather(forecast_at(eta, kmh, 0.0, 0.0), eta)[WIND]
    assert level(10_000, **{WIND: mph}) == expected


def test_metres_per_second_wind_is_converted_to_mph():
    eta = datetime(2026, 12, 15, 10, 0, tzinfo=UTC)
    mph = match_checkpoint_weather(forecast_at(eta, 20.1168, 0.0, 0.0, wind_unit="m/s"), eta)[WIND]
    assert mph == pytest.approx(45.0, abs=1e-9)
