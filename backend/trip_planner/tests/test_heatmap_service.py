import threading
import time
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from django.core.cache import caches

from trip_planner.domain import TravelProfile
from trip_planner.exceptions import RouteAnalysisError, RouteDataExpired
from trip_planner.services import heatmap_service, weather_service
from trip_planner.services.heatmap_service import CorridorForecastService
from trip_planner.services.route_store import RouteSetStore
from trip_planner.utils.geodesic import edge_lengths

from .weather_fixtures import UNITS, calm, forecast_payload, request_locations

NOW = datetime(2026, 12, 10, 14, 20, tzinfo=UTC)
REFERENCE = datetime(2026, 12, 10, 14, 0, tzinfo=UTC)
HOUR = timedelta(hours=1)
MM_PER_INCH = 25.4


def road(start=(41.88, -87.63), end=(41.6, -86.2), count=30):
    return tuple(
        (start[0] + (end[0] - start[0]) * i / count, start[1] + (end[1] - start[1]) * i / count) for i in range(count + 1)
    )


def profile(coordinates):
    lengths = tuple(edge_lengths(coordinates))
    cumulative = [0.0]
    for length in lengths:
        cumulative.append(cumulative[-1] + length)
    return TravelProfile(
        coordinates=tuple(coordinates),
        edge_geodesic_m=lengths,
        vertex_distance_m=tuple(cumulative),
        vertex_arrive_s=tuple(cumulative),
        vertex_depart_s=tuple(cumulative),
        total_distance_m=cumulative[-1],
        total_duration_s=cumulative[-1],
        eta_method="distance_proportional",
        distance_method="provider_total",
    )


def store(*roads, load=35000, failed=()):
    entries = []
    for position, coordinates in enumerate(roads):
        route_id = f"route-{position + 1}"
        analysis = (
            RouteAnalysisError("INCONSISTENT_TIMING", "Timing data was inconsistent.")
            if route_id in failed
            else profile(coordinates)
        )
        facts = {"index": position, "label": f"Route {position + 1}", "distance_meters": 1.0, "duration_seconds": 1.0}
        entries.append((route_id, analysis, facts))
    stored = RouteSetStore().store(entries, NOW + timedelta(hours=2), load)
    assert stored is not None
    return stored["id"]


def uniform(**values):
    def weather(latitude, longitude, hour):
        return calm(latitude, longitude, hour) | values

    return weather


def handler_with(weather, **kwargs):
    def handle(request):
        latitudes, longitudes, query = request_locations(request)
        start = datetime.fromisoformat(query["start_hour"][0]).replace(tzinfo=UTC)
        end = datetime.fromisoformat(query["end_hour"][0]).replace(tzinfo=UTC)
        return httpx.Response(200, json=forecast_payload(latitudes, longitudes, start, end, weather, **kwargs))

    return handle


def layer(body, name):
    return body["layers"][name]["values"]


def test_forty_nine_hourly_frames_from_the_current_utc_hour(mock_weather):
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    assert body["reference_time"] == "2026-12-10T14:00:00Z"
    assert body["hours"] == 49 and body["forecast_horizon_hours"] == 48 and body["time_step_hours"] == 1
    assert body["valid_times"][0] == "2026-12-10T14:00:00Z"
    assert body["valid_times"][24] == "2026-12-11T14:00:00Z"
    assert body["valid_times"][48] == "2026-12-12T14:00:00Z"
    assert len(body["frame_status"]) == 49
    for name in ("risk", "wind_speed_mph", "rain_rate_in_per_hour", "snowfall_rate_in_per_hour"):
        assert len(layer(body, name)) == 49
        assert all(len(row) == len(body["points"]) for row in layer(body, name))
    assert body["status"] == "complete"
    assert body["warnings"] == []


def test_wind_is_the_hourly_value_and_precipitation_the_hour_that_starts_there(mock_weather):
    target = REFERENCE + 48 * HOUR

    def weather(latitude, longitude, hour):
        values = calm(latitude, longitude, hour) | {"wind_speed_10m": float((hour - REFERENCE) // HOUR)}
        if hour == target + HOUR:
            values["rain"] = 5.08
        if hour == REFERENCE:
            values["rain"] = 99.0
        return values

    mock_weather.weather = weather
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    wind, rain = layer(body, "wind_speed_mph"), layer(body, "rain_rate_in_per_hour")
    assert [row[0] for row in wind[:3]] == [0.0, 1.0, 2.0]
    assert wind[48][0] == 48.0
    assert rain[48][0] == pytest.approx(5.08 / MM_PER_INCH)
    assert rain[47][0] == 0.0 and rain[0][0] == 0.0
    assert body["frame_status"][48] == "complete"


def test_reference_across_midnight_and_date_change(mock_weather):
    late = datetime(2026, 12, 10, 23, 40, tzinfo=UTC)
    mock_weather.weather = lambda latitude, longitude, hour: calm(latitude, longitude, hour) | {"wind_speed_10m": float(hour.day)}
    body = CorridorForecastService().forecast(store(road()), now=late)
    assert body["reference_time"] == "2026-12-10T23:00:00Z"
    assert body["valid_times"][1] == "2026-12-11T00:00:00Z"
    wind = layer(body, "wind_speed_mph")
    assert wind[0][0] == 10.0 and wind[1][0] == 11.0 and wind[48][0] == 12.0
    assert body["frame_status"][48] == "complete"
    windows = {request_locations(request)[2]["end_hour"][0] for request in mock_weather.requests}
    assert windows == {"2026-12-13T23:00"}


def test_requests_are_batched_once_for_all_frames(mock_weather, settings):
    settings.WEATHER_BATCH_SIZE = 10
    body = CorridorForecastService().forecast(store(road(count=60, end=(40.5, -83.0))), now=NOW)
    count = len(body["points"])
    assert count > 10
    assert len(mock_weather.requests) == -(-count // 10)
    assert mock_weather.location_count == count
    starts = {request_locations(request)[2]["start_hour"][0] for request in mock_weather.requests}
    assert starts == {"2026-12-10T00:00"}


def test_values_belong_to_their_own_sample(mock_weather):
    def weather(latitude, longitude, hour):
        return calm(latitude, longitude, hour) | {"wind_speed_10m": round(abs(longitude) * 10 % 50, 3)}

    mock_weather.weather = weather
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    for index, (longitude, _latitude) in enumerate(body["points"]):
        assert layer(body, "wind_speed_mph")[5][index] == pytest.approx(round(abs(longitude) * 10 % 50, 3), abs=0.01)


def test_units_are_converted_by_the_section_04_rules(mock_weather):
    units = UNITS | {"wind_speed_10m": "km/h"}
    mock_weather.handler = handler_with(uniform(wind_speed_10m=80.4672, rain=2.54, snowfall=2.54), units=units)
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    assert body["units"] == {"wind_speed_mph": "mph", "rain_rate_in_per_hour": "in/hr", "snowfall_rate_in_per_hour": "in/hr"}
    assert layer(body, "wind_speed_mph")[3][0] == pytest.approx(50.0)
    assert layer(body, "rain_rate_in_per_hour")[3][0] == pytest.approx(0.1)
    assert layer(body, "snowfall_rate_in_per_hour")[3][0] == pytest.approx(1.0)


def test_missing_values_stay_missing_and_risk_is_not_low(mock_weather):
    mock_weather.weather = uniform(rain=None)
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    assert all(value is None for row in layer(body, "rain_rate_in_per_hour") for value in row)
    assert all(value is None for row in layer(body, "risk") for value in row)
    assert all(value is not None for row in layer(body, "wind_speed_mph") for value in row)
    assert body["status"] == "partial"
    assert set(body["frame_status"]) == {"partial"}
    coverage = body["coverage"]
    assert coverage["points_partial"] == coverage["points_total"] and coverage["points_complete"] == 0
    assert coverage["layers"]["rain_rate_in_per_hour"]["values"] == 0
    assert any(warning["code"] == "FORECAST_INCOMPLETE" for warning in body["warnings"])


def test_confirmed_no_travel_is_kept_when_other_values_are_missing(mock_weather):
    mock_weather.weather = uniform(wind_speed_10m=None, rain=30.0)
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    assert all(value == 4 for row in layer(body, "risk") for value in row)
    assert all(value is None for row in layer(body, "wind_speed_mph") for value in row)


def test_unsupported_unit_makes_the_measurement_unavailable(mock_weather):
    mock_weather.handler = handler_with(calm, units=UNITS | {"wind_speed_10m": "furlongs/fortnight"})
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    assert all(value is None for row in layer(body, "wind_speed_mph") for value in row)
    assert all(value is None for row in layer(body, "risk") for value in row)
    assert body["status"] == "partial"


def test_hours_beyond_the_provider_range_are_reported_not_invented(mock_weather):
    mock_weather.last_available_hour = REFERENCE + 30 * HOUR
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    status = body["frame_status"]
    assert status[:30] == ["complete"] * 30
    assert status[30] == "partial"
    assert set(status[31:]) == {"unavailable"}
    assert all(value is None for row in layer(body, "wind_speed_mph")[31:] for value in row)
    assert body["status"] == "partial"
    assert any(warning["code"] == "WEATHER_OUTSIDE_FORECAST_RANGE" for warning in body["warnings"])


@pytest.mark.parametrize(
    ("failure", "code"),
    [
        (lambda request: httpx.Response(429, json={"error": True, "reason": "Too many"}), "UPSTREAM_RATE_LIMITED"),
        (httpx.ReadTimeout("timed out"), "UPSTREAM_TIMEOUT"),
        (lambda request: httpx.Response(503, json={"error": True}), "UPSTREAM_UNAVAILABLE"),
        (lambda request: httpx.Response(200, json={"unexpected": True}), "INVALID_UPSTREAM_RESPONSE"),
    ],
)
def test_provider_failure_is_an_unavailable_forecast_not_an_error(mock_weather, failure, code):
    mock_weather.handler = failure
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    assert body["status"] == "unavailable"
    assert set(body["frame_status"]) == {"unavailable"}
    assert all(value is None for name in body["layers"] for row in layer(body, name) for value in row)
    warning = next(warning for warning in body["warnings"] if warning["code"] == "WEATHER_PROVIDER_ERROR")
    assert warning["details"]["error_codes"] == [code]
    assert body["fetched_at"] is None


def test_partial_provider_failure_keeps_the_rest_and_is_not_cached(mock_weather, settings):
    settings.WEATHER_BATCH_SIZE = 5
    route_set = store(road(count=60, end=(40.5, -83.0)))
    first_batch = []

    def flaky(request):
        if not first_batch:
            first_batch.append(request)
            return httpx.Response(429, json={"error": True})
        return handler_with(calm)(request)

    mock_weather.handler = flaky
    body = CorridorForecastService().forecast(route_set, now=NOW)
    assert body["status"] == "partial"
    missing = [index for index, value in enumerate(layer(body, "wind_speed_mph")[0]) if value is None]
    assert 0 < len(missing) <= 5 < len(body["points"])
    assert body["coverage"]["points_unavailable"] == len(missing)

    before = mock_weather.location_count
    again = CorridorForecastService().forecast(route_set, now=NOW)
    assert again["status"] == "complete"
    assert mock_weather.location_count - before == len(missing)


def test_usage_budget_is_reported(mock_weather, settings):
    settings.WEATHER_BUDGET_PER_MINUTE = 1
    body = CorridorForecastService().forecast(store(road()), now=NOW)
    assert body["status"] == "unavailable"
    assert any(warning["code"] == "WEATHER_USAGE_LIMIT_REACHED" for warning in body["warnings"])
    assert mock_weather.requests == []


@pytest.mark.parametrize(
    ("values", "load", "score"),
    [
        ({"wind_speed_10m": 10.0}, 0, 0),
        ({"wind_speed_10m": 30.0}, 0, 1),
        ({"wind_speed_10m": 40.0}, 0, 2),
        ({"wind_speed_10m": 40.0}, 40000, 2),
        ({"wind_speed_10m": 40.0}, 40001, 3),
        ({"wind_speed_10m": 50.0}, 30000, 3),
        ({"wind_speed_10m": 50.0}, 30001, 4),
        ({"wind_speed_10m": 60.0}, 0, 4),
        ({"rain": 7.62}, 0, 2),
        ({"snowfall": 6.35}, 0, 3),
        ({"rain": 25.4}, 0, 3),
    ],
)
def test_combined_risk_uses_the_assessment_rules_and_load(mock_weather, values, load, score):
    mock_weather.weather = uniform(**values)
    body = CorridorForecastService().forecast(store(road()), load, now=NOW)
    assert {value for row in layer(body, "risk") for value in row} == {score}
    assert body["load_weight_lbs"] == load
    assert body["risk_rules"]["load_weight_lbs"] == load


def test_the_planned_load_is_used_by_default(mock_weather):
    mock_weather.weather = uniform(wind_speed_10m=50.0)
    assert CorridorForecastService().forecast(store(road(), load=42000), now=NOW)["layers"]["risk"]["values"][0][0] == 4
    assert CorridorForecastService().forecast(store(road(), load=20000), now=NOW)["layers"]["risk"]["values"][0][0] == 3


def test_invalid_load_is_rejected():
    from trip_planner.services.risk_engine import InvalidRiskInput

    with pytest.raises(InvalidRiskInput):
        CorridorForecastService().forecast(store(road()), -1, now=NOW)


def test_identical_request_is_served_from_cache(mock_weather):
    route_set = store(road())
    first = CorridorForecastService().forecast(route_set, now=NOW)
    requests = len(mock_weather.requests)
    second = CorridorForecastService().forecast(route_set, now=NOW)
    assert len(mock_weather.requests) == requests
    assert second["layers"] == first["layers"] and second["forecast_id"] == first["forecast_id"]


def test_a_new_load_reuses_the_weather_but_recomputes_risk(mock_weather):
    mock_weather.weather = uniform(wind_speed_10m=50.0)
    route_set = store(road())
    heavy = CorridorForecastService().forecast(route_set, 42000, now=NOW)
    requests = len(mock_weather.requests)
    light = CorridorForecastService().forecast(route_set, 0, now=NOW)
    assert len(mock_weather.requests) == requests
    assert layer(heavy, "risk")[0][0] == 4 and layer(light, "risk")[0][0] == 3
    assert layer(heavy, "wind_speed_mph") == layer(light, "wind_speed_mph")


def test_a_new_reference_hour_reuses_cached_series(mock_weather):
    mock_weather.weather = lambda latitude, longitude, hour: calm(latitude, longitude, hour) | {"wind_speed_10m": float(hour.hour)}
    route_set = store(road())
    first = CorridorForecastService().forecast(route_set, now=NOW)
    requests = len(mock_weather.requests)
    later = CorridorForecastService().forecast(route_set, now=NOW + HOUR)
    assert later["reference_time"] == "2026-12-10T15:00:00Z"
    assert later["forecast_id"] != first["forecast_id"]
    assert len(mock_weather.requests) == requests
    assert layer(later, "wind_speed_mph")[0] == layer(first, "wind_speed_mph")[1]


def test_without_cache_every_request_fetches(mock_weather, settings):
    settings.WEATHER_CACHE_TTL_SECONDS = 0
    route_set = store(road())
    CorridorForecastService().forecast(route_set, now=NOW)
    requests = len(mock_weather.requests)
    CorridorForecastService().forecast(route_set, now=NOW)
    assert len(mock_weather.requests) == 2 * requests


def test_dataset_is_never_kept_longer_than_its_forecasts(mock_weather, monkeypatch):
    route_set = store(road())
    real_now = heatmap_service.utc_now
    monkeypatch.setattr(heatmap_service, "utc_now", lambda: real_now() + timedelta(hours=1))
    CorridorForecastService().forecast(route_set, now=NOW)
    assert not any(key.startswith(":1:corridor-forecast") for key in caches["weather"]._cache)


def test_another_route_set_gets_its_own_corridor(mock_weather):
    CorridorForecastService().forecast(store(road()), now=NOW)
    before = mock_weather.location_count
    other = CorridorForecastService().forecast(store(road(start=(39.1, -94.6), end=(38.6, -90.2))), now=NOW)
    assert mock_weather.location_count - before == len(other["points"])


def test_concurrent_identical_requests_fetch_once(mock_weather):
    route_set = store(road())
    slow = handler_with(calm)

    def handler(request):
        time.sleep(0.2)
        return slow(request)

    mock_weather.handler = handler
    results = []
    threads = [threading.Thread(target=lambda: results.append(CorridorForecastService().forecast(route_set, now=NOW))) for _ in range(3)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(results) == 3
    assert mock_weather.location_count == len(results[0]["points"])
    assert heatmap_service._flight_locks == {}


def test_samples_carry_route_associations_and_metadata(mock_weather):
    route_set = store(road(), road(end=(42.4, -86.3)))
    body = CorridorForecastService().forecast(route_set, now=NOW)
    corridor = body["corridor"]
    assert corridor["route_ids"] == ["route-1", "route-2"]
    assert corridor["sample_count"] == len(body["points"]) == len(body["point_routes"]) == len(body["point_offsets_miles"])
    assert corridor["half_width_miles"] == 15 and corridor["requested_spacing_miles"] == 25
    assert corridor["reduced_resolution"] is False
    assert ["route-1", "route-2"] in body["point_routes"]
    assert all(set(routes) <= {"route-1", "route-2"} for routes in body["point_routes"])
    for longitude, latitude in body["points"]:
        assert -180 <= longitude <= 180 and -90 <= latitude <= 90
    assert body["weather"]["attribution"] == "Weather data by Open-Meteo.com"


def test_failed_routes_are_excluded_and_reported(mock_weather):
    body = CorridorForecastService().forecast(store(road(), road(end=(42.4, -86.3)), failed={"route-2"}), now=NOW)
    assert body["corridor"]["route_ids"] == ["route-1"]
    assert body["corridor"]["excluded_route_ids"] == ["route-2"]
    assert any(warning["code"] == "FORECAST_ROUTES_NOT_SAMPLED" for warning in body["warnings"])


def test_no_usable_route_gives_an_empty_unavailable_forecast(mock_weather):
    body = CorridorForecastService().forecast(store(road(), failed={"route-1"}), now=NOW)
    assert body["status"] == "unavailable"
    assert body["points"] == [] and body["layers"] == {}
    assert mock_weather.requests == []


def test_long_routes_report_reduced_resolution(mock_weather, settings):
    settings.FORECAST_MAX_SAMPLES = 20
    body = CorridorForecastService().forecast(store(road(end=(35.0, -100.0), count=80)), now=NOW)
    assert len(body["points"]) <= 20
    assert body["corridor"]["reduced_resolution"] is True
    assert body["corridor"]["spacing_miles"] > 25
    assert body["warnings"][0]["code"] == "FORECAST_REDUCED_RESOLUTION"


def test_unknown_route_set_is_expired():
    with pytest.raises(RouteDataExpired):
        CorridorForecastService().forecast("x" * 32, now=NOW)


def test_the_weather_cache_entries_are_shared_with_checkpoint_weather(mock_weather):
    route_set = store(road())
    body = CorridorForecastService().forecast(route_set, now=NOW)
    longitude, latitude = body["points"][0]
    forecasts = weather_service.WeatherService().get_forecasts({(latitude, longitude): [REFERENCE + 3 * HOUR]}, now=NOW)
    assert forecasts[(latitude, longitude)].error_code is None
    assert mock_weather.location_count == len(body["points"])


def test_forecast_risk_is_the_checkpoint_risk_engine():
    from itertools import product

    from trip_planner.services.risk_engine import RiskEngine

    winds = (None, 0, 24.99, 25, 35, 44.99, 45, 54.99, 55)
    rains = (None, 0, 0.1, 0.25, 0.5, 1.0, 1.001)
    snows = (None, 0, 0.5, 1.0, 2.0, 3.0, 3.01)
    for wind, rain, snow, load in product(winds, rains, snows, (0, 30000, 30001, 40001)):
        weather = {"wind_speed_mph": wind, "rain_rate_in_per_hour": rain, "snowfall_rate_in_per_hour": snow}
        engine = RiskEngine(load)
        risk = engine.evaluate_checkpoint(weather)
        assert engine.classify_conditions(weather) == (risk["level"], risk["score"], risk["status"])
