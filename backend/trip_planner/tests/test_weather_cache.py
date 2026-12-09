from datetime import UTC, datetime

import httpx
from django.core.cache.backends import locmem

from trip_planner.services.weather_service import WeatherService, _day_key

NOW = datetime(2027, 1, 5, 6, 0, tzinfo=UTC)
A, B, C = (41.0, -87.0), (41.2, -87.0), (41.4, -87.0)


def eta(hour, minute=0, day=5):
    return datetime(2027, 1, day, hour, minute, tzinfo=UTC)


def test_second_lookup_is_a_cache_hit(mock_weather):
    first = WeatherService().get_forecasts({A: [eta(8, 30)]}, now=NOW)
    second = WeatherService().get_forecasts({A: [eta(8, 30)]}, now=NOW)
    assert len(mock_weather.requests) == 1
    assert second[A].hours == first[A].hours
    assert second[A].fetched_at == first[A].fetched_at


def test_different_etas_on_the_same_day_reuse_the_forecast(mock_weather):
    WeatherService().get_forecasts({A: [eta(8, 30)]}, now=NOW)
    forecasts = WeatherService().get_forecasts({A: [eta(14, 10)]}, now=NOW)
    assert len(mock_weather.requests) == 1
    assert eta(14) in forecasts[A].hours and eta(15) in forecasts[A].hours


def test_a_departure_on_another_day_fetches_only_that_day(mock_weather):
    WeatherService().get_forecasts({A: [eta(8)]}, now=NOW)
    WeatherService().get_forecasts({A: [eta(8, day=6)]}, now=NOW)
    assert len(mock_weather.requests) == 2
    query = httpx.QueryParams(mock_weather.requests[1].url.query)
    assert (query["start_hour"], query["end_hour"]) == ("2027-01-06T00:00", "2027-01-06T23:00")


def test_interval_change_fetches_only_new_locations(mock_weather):
    WeatherService().get_forecasts({A: [eta(8)], C: [eta(10)]}, now=NOW)
    mock_weather.requests.clear()
    WeatherService().get_forecasts({A: [eta(8)], B: [eta(9)], C: [eta(10)]}, now=NOW)
    assert mock_weather.location_count == 1
    query = httpx.QueryParams(mock_weather.requests[0].url.query)
    assert float(query["latitude"]) == B[0]


def test_cached_forecasts_expire(mock_weather, settings, monkeypatch):
    settings.WEATHER_CACHE_TTL_SECONDS = 900
    WeatherService().get_forecasts({A: [eta(8)]}, now=NOW)
    real_time = locmem.time.time
    monkeypatch.setattr(locmem.time, "time", lambda: real_time() + 901)
    WeatherService().get_forecasts({A: [eta(8)]}, now=NOW)
    assert len(mock_weather.requests) == 2


def test_cache_can_be_disabled(mock_weather, settings):
    settings.WEATHER_CACHE_TTL_SECONDS = 0
    WeatherService().get_forecasts({A: [eta(8)]}, now=NOW)
    WeatherService().get_forecasts({A: [eta(8)]}, now=NOW)
    assert len(mock_weather.requests) == 2


def test_failures_are_never_cached(mock_weather):
    mock_weather.handler = httpx.ConnectError("down")
    failed = WeatherService().get_forecasts({A: [eta(8)]}, now=NOW)
    assert failed[A].error_code == "UPSTREAM_UNAVAILABLE"
    mock_weather.handler = None
    recovered = WeatherService().get_forecasts({A: [eta(8)]}, now=NOW)
    assert recovered[A].error_code is None and recovered[A].hours


def test_cache_keys_are_bounded_and_specific():
    key = _day_key(A, eta(8).date())
    assert key.startswith("weather:") and len(key) == len("weather:") + 64
    assert key != _day_key(B, eta(8).date())
    assert key != _day_key(A, eta(8, day=6).date())
    assert "41.0" not in key
