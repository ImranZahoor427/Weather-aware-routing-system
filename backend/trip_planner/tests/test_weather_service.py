import threading
import time
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from trip_planner.services import weather_service
from trip_planner.services.weather_service import UsageBudget, WeatherService, call_weight

from .weather_fixtures import request_locations

NOW = datetime(2027, 1, 5, 6, 0, tzinfo=UTC)


def eta(hour, minute=0, day=5):
    return datetime(2027, 1, day, hour, minute, tzinfo=UTC)


def points(count, start=40.0):
    return [(round(start + index * 0.1, 6), -87.0) for index in range(count)]


def test_identical_locations_are_fetched_once(mock_weather):
    location = (41.8781, -87.6298)
    forecasts = WeatherService().get_forecasts({location: [eta(8, 30), eta(9, 15)]}, now=NOW)

    assert len(mock_weather.requests) == 1
    assert mock_weather.location_count == 1
    assert len(forecasts) == 1
    assert eta(9) in forecasts[location].hours and eta(10) in forecasts[location].hours


def test_nearby_but_different_locations_get_their_own_forecast(mock_weather):
    WeatherService().get_forecasts({(41.0, -87.0): [eta(8)], (41.0001, -87.0): [eta(8)]}, now=NOW)
    assert mock_weather.location_count == 2


def test_locations_are_batched_by_size(mock_weather, settings):
    settings.WEATHER_BATCH_SIZE = 4
    WeatherService().get_forecasts({location: [eta(8)] for location in points(10)}, now=NOW)
    assert [len(request_locations(request)[0]) for request in mock_weather.requests] in ([4, 4, 2], [4, 2, 4], [2, 4, 4])


def test_batches_use_day_windows_and_group_identical_windows(mock_weather):
    WeatherService().get_forecasts({(40.0, -87.0): [eta(8)], (40.1, -87.0): [eta(23, 30)], (40.2, -87.0): [eta(9)]}, now=NOW)
    windows = sorted(
        (len(request_locations(r)[0]), request_locations(r)[2]["start_hour"][0], request_locations(r)[2]["end_hour"][0])
        for r in mock_weather.requests
    )
    assert windows == [(1, "2027-01-05T00:00", "2027-01-06T23:00"), (2, "2027-01-05T00:00", "2027-01-05T23:00")]


def test_concurrency_is_bounded(mock_weather, settings):
    settings.WEATHER_BATCH_SIZE = 1
    settings.WEATHER_MAX_CONCURRENCY = 2
    active, peak, lock = [0], [0], threading.Lock()
    default = mock_weather.payload_for

    def slow(request):
        with lock:
            active[0] += 1
            peak[0] = max(peak[0], active[0])
        time.sleep(0.05)
        with lock:
            active[0] -= 1
        return httpx.Response(200, json=default(request))

    mock_weather.handler = slow
    WeatherService().get_forecasts({location: [eta(8)] for location in points(6)}, now=NOW)
    assert len(mock_weather.requests) == 6
    assert peak[0] == 2


def test_a_failed_batch_does_not_discard_the_others(mock_weather, settings):
    settings.WEATHER_BATCH_SIZE = 2
    default = mock_weather.payload_for

    def flaky(request):
        latitudes = request_locations(request)[0]
        if 40.0 in latitudes:
            return httpx.Response(500, json={"error": True, "reason": "internal"})
        return httpx.Response(200, json=default(request))

    mock_weather.handler = flaky
    forecasts = WeatherService().get_forecasts({location: [eta(8)] for location in points(4)}, now=NOW)
    failed = {location for location, forecast in forecasts.items() if forecast.error_code}
    assert failed == {(40.0, -87.0), (40.1, -87.0)}
    assert {forecasts[location].error_code for location in failed} == {"UPSTREAM_ERROR"}
    assert all(forecasts[location].hours for location in set(forecasts) - failed)


@pytest.mark.parametrize(
    ("outcome", "code"),
    [
        (httpx.ReadTimeout("slow"), "UPSTREAM_TIMEOUT"),
        (httpx.ConnectError("down"), "UPSTREAM_UNAVAILABLE"),
        (lambda request: httpx.Response(429, json={"error": True, "reason": "limit"}), "UPSTREAM_RATE_LIMITED"),
        (lambda request: httpx.Response(200, json={"unexpected": True}), "INVALID_UPSTREAM_RESPONSE"),
    ],
)
def test_provider_failures_are_reported_per_location(mock_weather, outcome, code):
    mock_weather.handler = outcome
    (forecast,) = WeatherService().get_forecasts({(41.0, -87.0): [eta(8)]}, now=NOW).values()
    assert forecast.error_code == code
    assert forecast.hours is None


def test_the_overall_deadline_bounds_the_request(mock_weather, settings):
    settings.WEATHER_BATCH_SIZE = 1
    settings.WEATHER_MAX_CONCURRENCY = 1
    settings.WEATHER_TOTAL_TIMEOUT_SECONDS = 0.2
    release = threading.Event()
    default = mock_weather.payload_for

    def stuck(request):
        release.wait(2)
        return httpx.Response(200, json=default(request))

    mock_weather.handler = stuck
    started = time.monotonic()
    forecasts = WeatherService().get_forecasts({location: [eta(8)] for location in points(3)}, now=NOW)
    elapsed = time.monotonic() - started
    release.set()
    assert elapsed < 1.5
    assert {forecast.error_code for forecast in forecasts.values()} == {"UPSTREAM_TIMEOUT"}


def test_etas_beyond_the_horizon_are_never_requested(mock_weather):
    beyond = NOW + timedelta(days=20)
    forecasts = WeatherService().get_forecasts({(41.0, -87.0): [beyond]}, now=NOW)
    assert mock_weather.requests == []
    (forecast,) = forecasts.values()
    assert forecast.error_code is None and forecast.hours == {}


def test_windows_are_clamped_to_the_horizon(mock_weather):
    last = NOW + timedelta(days=15)
    WeatherService().get_forecasts({(41.0, -87.0): [last - timedelta(minutes=30)]}, now=NOW)
    (request,) = mock_weather.requests
    assert request_locations(request)[2]["end_hour"][0] == last.strftime("%Y-%m-%dT%H:%M")


def test_a_rejected_window_means_outside_the_forecast_range(mock_weather):
    mock_weather.handler = lambda request: httpx.Response(
        400, json={"error": True, "reason": "Parameter 'end_hour' is out of allowed range from 2026-09-06 to 2026-12-23"}
    )
    (forecast,) = WeatherService().get_forecasts({(41.0, -87.0): [eta(8)]}, now=NOW).values()
    assert forecast.error_code is None and forecast.hours == {}


def test_location_limit_is_explicit_never_silent(mock_weather, settings):
    settings.WEATHER_MAX_LOCATIONS_PER_TRIP = 3
    forecasts = WeatherService().get_forecasts({location: [eta(8)] for location in points(5)}, now=NOW)
    assert mock_weather.location_count == 3
    codes = [forecasts[location].error_code for location in points(5)]
    assert codes == [None, None, None, "WEATHER_LOCATION_LIMIT", "WEATHER_LOCATION_LIMIT"]


def test_usage_budget_stops_requests_when_spent(mock_weather, settings):
    settings.WEATHER_BUDGET_PER_MINUTE = 5
    settings.WEATHER_BATCH_SIZE = 3
    forecasts = WeatherService().get_forecasts({location: [eta(8)] for location in points(6)}, now=NOW)
    assert mock_weather.location_count == 3
    assert sorted(forecast.error_code or "ok" for forecast in forecasts.values()) == ["WEATHER_USAGE_LIMIT_REACHED"] * 3 + ["ok"] * 3


def test_usage_budget_windows():
    clock = [0.0]
    budget = UsageBudget(clock=lambda: clock[0])
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(weather_service.settings, "WEATHER_BUDGET_PER_MINUTE", 10, raising=False)
        patch.setattr(weather_service.settings, "WEATHER_BUDGET_PER_HOUR", 15, raising=False)
        patch.setattr(weather_service.settings, "WEATHER_BUDGET_PER_DAY", 100, raising=False)
        assert budget.try_reserve(10)
        assert not budget.try_reserve(1)
        clock[0] = 61
        assert budget.try_reserve(5)
        assert not budget.try_reserve(1)
        clock[0] = 3661
        assert budget.try_reserve(10)
        budget.reset()
        assert budget.try_reserve(10)


def test_long_windows_count_as_more_calls():
    assert [call_weight(days) for days in (1, 14, 15, 16)] == [1, 1, 2, 2]


def _route(route_id, checkpoints):
    return {
        "id": route_id,
        "checkpoints": [
            {"id": f"{route_id}-cp-{index}", "latitude": lat, "longitude": lon, "eta": when}
            for index, (lat, lon, when) in enumerate(checkpoints)
        ],
    }


def test_attach_weather_dedupes_across_routes_and_summarizes(mock_weather):
    shared = (41.0, -87.0, "2027-01-05T08:30:00Z")
    routes = [
        _route("route-1", [shared, (41.2, -87.0, "2027-01-05T09:00:00Z")]),
        _route("route-2", [shared, (41.3, -87.0, "2027-01-05T09:30:00Z")]),
    ]
    block, warnings = WeatherService().attach_weather(routes, now=NOW)

    assert mock_weather.location_count == 3
    assert block["status"] == "complete"
    assert block["attribution"] == "Weather data by Open-Meteo.com"
    assert block["attribution_url"] == "https://open-meteo.com/"
    assert warnings == []
    first = routes[0]["checkpoints"][0]
    assert first["weather_status"] == "available"
    assert first["weather"]["wind_speed_mph"] == 12.5
    assert routes[0]["weather_coverage"]["coverage_percent"] == 100.0
    assert routes[1]["weather_summary"]["max_wind_speed_mph"]["checkpoint_id"] in ("route-2-cp-0", "route-2-cp-1")


def test_attach_weather_reports_partial_coverage_with_warnings(mock_weather):
    routes = [_route("route-1", [(41.0, -87.0, "2027-01-05T08:30:00Z"), (41.2, -87.0, "2027-01-25T08:30:00Z")])]
    block, warnings = WeatherService().attach_weather(routes, now=NOW)

    assert block["status"] == "partial"
    assert routes[0]["weather_analysis_status"] == "partial"
    assert routes[0]["checkpoints"][1]["weather_status"] == "outside_forecast_range"
    codes = [warning["code"] for warning in warnings]
    assert codes == ["WEATHER_INCOMPLETE", "WEATHER_OUTSIDE_FORECAST_RANGE"]
    assert warnings[0]["details"]["routes"] == [{"route_id": "route-1", "fully_evaluated": 1, "total_checkpoints": 2}]
    assert warnings[1]["details"]["forecast_horizon_end"] == "2027-01-20T06:00:00Z"


def test_attach_weather_with_the_provider_down_keeps_routes(mock_weather):
    mock_weather.handler = httpx.ConnectError("down")
    routes = [_route("route-1", [(41.0, -87.0, "2027-01-05T08:30:00Z")]), {"id": "route-2", "checkpoints": []}]
    block, warnings = WeatherService().attach_weather(routes, now=NOW)

    assert block["status"] == "unavailable"
    assert routes[0]["checkpoints"][0]["weather_status"] == "provider_error"
    assert routes[1]["weather_analysis_status"] == "unavailable" and routes[1]["weather_coverage"] is None
    provider = next(warning for warning in warnings if warning["code"] == "WEATHER_PROVIDER_ERROR")
    assert provider["details"] == {"route_ids": ["route-1"], "checkpoint_count": 1, "error_codes": ["UPSTREAM_UNAVAILABLE"]}


def test_weather_logs_never_contain_coordinates(mock_weather, caplog):
    mock_weather.handler = httpx.ConnectError("down")
    with caplog.at_level("DEBUG"):
        WeatherService().get_forecasts({(41.123456, -87.654321): [eta(8)]}, now=NOW)
    text = caplog.text
    assert "41.123456" not in text and "87.654321" not in text and "41.12" not in text
