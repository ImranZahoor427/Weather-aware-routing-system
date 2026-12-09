from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from trip_planner.domain import LocationForecast
from trip_planner.services.weather_matching_service import match_checkpoint_weather, summarize_route_weather

UNITS = {"wind_speed_10m": "mp/h", "rain": "mm", "showers": "mm", "snowfall": "cm", "weather_code": "wmo code"}
H = timedelta(hours=1)


def at(day, hour, minute=0):
    return datetime(2027, 1, day, hour, minute, tzinfo=UTC)


def hour_values(wind=10.0, rain=0.0, showers=0.0, snowfall=0.0, code=3):
    return {"wind_speed_10m": wind, "rain": rain, "showers": showers, "snowfall": snowfall, "weather_code": code}


def forecast(hours, units=UNITS, **kwargs):
    return LocationForecast(
        latitude=41.0,
        longitude=-87.0,
        grid_latitude=41.01,
        grid_longitude=-87.01,
        elevation_meters=180.0,
        fetched_at=at(1, 0),
        hours=hours,
        units=units,
        **kwargs,
    )


def test_wind_on_the_hour_uses_that_hour():
    weather = match_checkpoint_weather(forecast({at(5, 8): hour_values(wind=20), at(5, 9): hour_values(wind=30)}), at(5, 8))
    assert weather["wind_speed_mph"] == 20
    assert weather["wind_matching_method"] == "exact_hour"
    assert weather["wind_source_timestamps"] == ["2027-01-05T08:00:00Z"]


def test_wind_between_hours_is_linearly_interpolated():
    hours = {at(5, 8): hour_values(wind=20), at(5, 9): hour_values(wind=30)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 30))
    assert weather["wind_speed_mph"] == 25
    assert weather["wind_matching_method"] == "linear_interpolation"
    assert weather["wind_source_timestamps"] == ["2027-01-05T08:00:00Z", "2027-01-05T09:00:00Z"]
    assert weather["source_values"]["wind_speed_10m"] == {"unit": "mp/h", "values": [20, 30]}
    assert match_checkpoint_weather(forecast(hours), at(5, 8, 45))["wind_speed_mph"] == 27.5


def test_wind_is_converted_from_kmh_before_interpolating():
    units = dict(UNITS, wind_speed_10m="km/h")
    hours = {at(5, 8): hour_values(wind=40), at(5, 9): hour_values(wind=40)}
    weather = match_checkpoint_weather(forecast(hours, units=units), at(5, 8, 20))
    assert weather["wind_speed_mph"] == pytest.approx(24.854847689, abs=1e-8)


def test_wind_is_not_interpolated_across_a_missing_value():
    hours = {at(5, 8): hour_values(wind=20), at(5, 9): hour_values(wind=None)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 30))
    assert weather["wind_speed_mph"] is None
    assert weather["status"] == "partial"
    assert weather["missing_fields"] == ["wind_speed_mph"]
    assert weather["error_code"] == "MISSING_FORECAST_VALUES"
    assert weather["rain_rate_in_per_hour"] == 0.0


def test_wind_is_not_extrapolated_past_the_last_hour():
    weather = match_checkpoint_weather(forecast({at(5, 8): hour_values(wind=20)}), at(5, 8, 30))
    assert weather["wind_speed_mph"] is None
    assert weather["status"] == "outside_forecast_range"
    assert weather["error_code"] == "ETA_OUTSIDE_FORECAST_RANGE"


def test_rain_uses_the_hour_whose_sum_covers_the_eta():
    hours = {at(5, 8): hour_values(rain=9.9), at(5, 9): hour_values(rain=6.35), at(5, 10): hour_values(rain=9.9)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 35))
    assert weather["rain_rate_in_per_hour"] == pytest.approx(0.25, abs=1e-12)
    assert weather["precipitation_interval_start"] == "2027-01-05T08:00:00Z"
    assert weather["precipitation_interval_end"] == "2027-01-05T09:00:00Z"


def test_an_eta_on_the_hour_uses_the_following_interval():
    hours = {at(5, 9): hour_values(rain=6.35), at(5, 10): hour_values(rain=2.54)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 9))
    assert weather["rain_rate_in_per_hour"] == pytest.approx(0.1, abs=1e-12)
    assert weather["precipitation_interval_start"] == "2027-01-05T09:00:00Z"
    assert weather["precipitation_interval_end"] == "2027-01-05T10:00:00Z"


def test_showers_are_added_to_rain_once():
    hours = {at(5, 8): hour_values(), at(5, 9): hour_values(rain=2.54, showers=3.81)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 10))
    assert weather["rain_rate_in_per_hour"] == pytest.approx(0.25, abs=1e-12)


def test_missing_showers_make_the_rain_rate_unavailable():
    hours = {at(5, 8): hour_values(), at(5, 9): hour_values(rain=0.0, showers=None)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 10))
    assert weather["rain_rate_in_per_hour"] is None
    assert weather["status"] == "partial"
    assert weather["missing_fields"] == ["rain_rate_in_per_hour"]


def test_snowfall_is_snow_depth_per_hour():
    hours = {at(5, 8): hour_values(), at(5, 9): hour_values(snowfall=2.54)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 10))
    assert weather["snowfall_rate_in_per_hour"] == pytest.approx(1.0, abs=1e-12)
    assert weather["source_values"]["snowfall"] == {"unit": "cm", "value": 2.54}


def test_missing_snowfall_is_not_no_snowfall():
    hours = {at(5, 8): hour_values(), at(5, 9): hour_values(snowfall=None)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 10))
    assert weather["snowfall_rate_in_per_hour"] is None
    assert weather["status"] == "partial"


def test_zero_is_a_valid_measurement():
    hours = {at(5, 8): hour_values(wind=0.0), at(5, 9): hour_values(wind=0.0)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 10))
    assert weather["status"] == "available"
    assert (weather["wind_speed_mph"], weather["rain_rate_in_per_hour"], weather["snowfall_rate_in_per_hour"]) == (0, 0, 0)


def test_midnight_crossing_uses_the_next_days_first_hour():
    hours = {at(5, 23): hour_values(wind=10), at(6, 0): hour_values(wind=20, rain=6.35)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 23, 30))
    assert weather["wind_speed_mph"] == 15
    assert weather["rain_rate_in_per_hour"] == pytest.approx(0.25)
    assert weather["precipitation_interval_end"] == "2027-01-06T00:00:00Z"


def test_multi_day_trip_etas_use_their_own_hours():
    hours = {at(5, 8): hour_values(wind=10), at(5, 9): hour_values(wind=10), at(7, 8): hour_values(wind=40), at(7, 9): hour_values(wind=40)}
    assert match_checkpoint_weather(forecast(hours), at(5, 8, 30))["wind_speed_mph"] == 10
    assert match_checkpoint_weather(forecast(hours), at(7, 8, 30))["wind_speed_mph"] == 40


def test_etas_are_matched_in_utc_whatever_their_offset():
    hours = {at(5, 14): hour_values(wind=20), at(5, 15): hour_values(wind=30)}
    chicago_eta = datetime(2027, 1, 5, 8, 30, tzinfo=ZoneInfo("America/Chicago"))
    weather = match_checkpoint_weather(forecast(hours), chicago_eta)
    assert weather["wind_speed_mph"] == 25
    assert weather["checkpoint_eta"] == "2027-01-05T14:30:00Z"


def test_daylight_saving_change_does_not_shift_the_matched_hour():
    eta = datetime(2027, 3, 14, 3, 30, tzinfo=ZoneInfo("America/Chicago"))
    hours = {
        datetime(2027, 3, 14, 8, tzinfo=UTC): hour_values(wind=20),
        datetime(2027, 3, 14, 9, tzinfo=UTC): hour_values(wind=30, rain=6.35),
    }
    weather = match_checkpoint_weather(forecast(hours), eta)
    assert weather["wind_speed_mph"] == 25
    assert weather["precipitation_interval_start"] == "2027-03-14T08:00:00Z"


def test_a_fully_covered_checkpoint_is_available_with_both_locations():
    hours = {at(5, 8): hour_values(code=61), at(5, 9): hour_values(code=61)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 30))
    assert weather["status"] == "available"
    assert weather["missing_fields"] == []
    assert weather["error_code"] is None
    assert weather["requested_location"] == {"latitude": 41.0, "longitude": -87.0}
    assert weather["forecast_location"] == {"latitude": 41.01, "longitude": -87.01, "elevation_meters": 180.0}
    assert weather["weather_code"] == 61
    assert weather["condition"] == {"group": "rain", "description": "Slight rain"}
    assert weather["fetched_at"] == "2027-01-01T00:00:00Z"


def test_unknown_weather_codes_are_not_guessed():
    hours = {at(5, 8): hour_values(code=42), at(5, 9): hour_values(code=42)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 30))
    assert weather["weather_code"] is None and weather["condition"] is None
    assert weather["status"] == "available"


def test_eta_beyond_the_forecast_is_outside_the_range():
    weather = match_checkpoint_weather(forecast({}), at(5, 8, 30))
    assert weather["status"] == "outside_forecast_range"
    assert weather["missing_fields"] == ["wind_speed_mph", "rain_rate_in_per_hour", "snowfall_rate_in_per_hour"]


def test_all_values_missing_is_unavailable():
    hours = {at(5, 8): hour_values(None, None, None, None), at(5, 9): hour_values(None, None, None, None)}
    weather = match_checkpoint_weather(forecast(hours), at(5, 8, 30))
    assert weather["status"] == "unavailable"
    assert weather["error_code"] == "MISSING_FORECAST_VALUES"


@pytest.mark.parametrize(
    ("code", "status"),
    [("UPSTREAM_TIMEOUT", "provider_error"), ("INVALID_UPSTREAM_RESPONSE", "provider_error"),
     ("WEATHER_USAGE_LIMIT_REACHED", "unavailable"), ("WEATHER_LOCATION_LIMIT", "unavailable")],
)
def test_failed_forecasts_carry_their_reason_and_no_values(code, status):
    failed = LocationForecast(latitude=41.0, longitude=-87.0, error_code=code)
    weather = match_checkpoint_weather(failed, at(5, 8, 30))
    assert weather["status"] == status
    assert weather["error_code"] == code
    assert weather["wind_speed_mph"] is weather["rain_rate_in_per_hour"] is weather["snowfall_rate_in_per_hour"] is None
    assert weather["forecast_location"] is None


def _checkpoint(cp_id, status, wind=None, rain=None, snow=None):
    return {
        "id": cp_id,
        "weather": {"status": status, "wind_speed_mph": wind, "rain_rate_in_per_hour": rain, "snowfall_rate_in_per_hour": snow},
    }


def test_complete_route_summary():
    status, coverage, summary = summarize_route_weather(
        [_checkpoint("a", "available", 10, 0.0, 0.0), _checkpoint("b", "available", 42, 0.32, 0.6)]
    )
    assert status == "complete"
    assert coverage["fully_evaluated"] == 2 and coverage["coverage_percent"] == 100.0
    assert summary["complete_coverage"] is True
    assert summary["max_wind_speed_mph"] == {"value": 42, "checkpoint_id": "b"}
    assert summary["max_rain_rate_in_per_hour"] == {"value": 0.32, "checkpoint_id": "b"}
    assert summary["max_snowfall_rate_in_per_hour"] == {"value": 0.6, "checkpoint_id": "b"}


def test_partial_route_summary_uses_only_measured_values():
    checkpoints = [
        _checkpoint("a", "available", 10, 0.0, 0.0),
        _checkpoint("b", "partial", None, 0.5, 0.0),
        _checkpoint("c", "outside_forecast_range"),
        _checkpoint("d", "provider_error"),
    ]
    status, coverage, summary = summarize_route_weather(checkpoints)
    assert status == "partial"
    assert coverage == {
        "total_checkpoints": 4,
        "fully_evaluated": 1,
        "partially_evaluated": 1,
        "not_evaluated": 2,
        "coverage_percent": 25.0,
        "by_status": {"available": 1, "partial": 1, "unavailable": 0, "outside_forecast_range": 1, "provider_error": 1},
    }
    assert summary["complete_coverage"] is False
    assert summary["max_wind_speed_mph"] == {"value": 10, "checkpoint_id": "a"}
    assert summary["wind_speed_mph_checkpoints"] == 1
    assert summary["max_rain_rate_in_per_hour"] == {"value": 0.5, "checkpoint_id": "b"}


def test_route_without_any_weather_is_unavailable():
    status, coverage, summary = summarize_route_weather([_checkpoint("a", "provider_error"), _checkpoint("b", "unavailable")])
    assert status == "unavailable"
    assert coverage["coverage_percent"] == 0.0
    assert summary["max_wind_speed_mph"] is None
