import httpx
import pytest

from .conftest import TEST_ORS_KEY
from .test_trip_risk_integration import CHECKPOINTS_URL, per_route_weather, plan

FORECAST_URL = "/api/v1/trips/forecast/"


@pytest.fixture
def planned(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north={"wind_speed_10m": 50.0}, south={"wind_speed_10m": 40.0})
    return plan(client, mock_ors, trip_payload | {"load_weight_lbs": 42000})


def forecast(client, body):
    return client.post(FORECAST_URL, body, format="json")


def assert_envelope(response, status, code):
    assert response.status_code == status, response.content
    error = response.json()["error"]
    assert error["code"] == code
    assert set(error) == {"code", "message", "details", "request_id"}
    assert error["request_id"] == response["X-Request-ID"]
    return error


def test_valid_request_returns_the_forecast(client, planned):
    response = forecast(client, {"route_set_id": planned["route_set"]["id"]})
    assert response.status_code == 200
    assert response["Cache-Control"] == "no-store"
    body = response.json()
    assert body["status"] == "complete"
    assert body["hours"] == 49 and len(body["valid_times"]) == 49
    assert body["load_weight_lbs"] == 42000
    assert body["corridor"]["route_ids"] == ["route-1", "route-2", "route-3"]
    assert 0 < body["corridor"]["sample_count"] <= body["corridor"]["max_samples"] == 120
    for name in ("risk", "wind_speed_mph", "rain_rate_in_per_hour", "snowfall_rate_in_per_hour"):
        assert len(body["layers"][name]["values"]) == 49
    northern = [i for i, routes in enumerate(body["point_routes"]) if routes == ["route-2"]]
    assert northern and any(body["layers"]["risk"]["values"][0][i] == 4 for i in northern)
    assert TEST_ORS_KEY not in response.content.decode()


def test_load_override_changes_only_the_forecast_risk(client, planned):
    route_set = planned["route_set"]["id"]
    heavy = forecast(client, {"route_set_id": route_set}).json()
    light = forecast(client, {"route_set_id": route_set, "load_weight_lbs": 0}).json()
    assert light["load_weight_lbs"] == 0
    assert light["layers"]["wind_speed_mph"] == heavy["layers"]["wind_speed_mph"]
    assert max(v for row in light["layers"]["risk"]["values"] for v in row if v is not None) == 3
    assert max(v for row in heavy["layers"]["risk"]["values"] for v in row if v is not None) == 4


def test_forecast_never_changes_the_trip_analysis(client, planned, mock_ors):
    route_set = planned["route_set"]["id"]
    for load in (0, 42000, 80000):
        assert forecast(client, {"route_set_id": route_set, "load_weight_lbs": load}).status_code == 200
    again = client.post(CHECKPOINTS_URL, {"route_set_id": route_set, "sampling_interval_miles": 25}, format="json").json()
    assert again["load_weight_lbs"] == 42000
    assert again["departure_time_utc"] == planned["trip"]["departure_time_utc"]
    assert again["recommendation"] == planned["recommendation"]
    for before, after in zip(planned["routes"], again["routes"], strict=True):
        assert [cp["eta"] for cp in after["checkpoints"]] == [cp["eta"] for cp in before["checkpoints"]]
        assert [cp["risk"] for cp in after["checkpoints"]] == [cp["risk"] for cp in before["checkpoints"]]
        assert after["risk_summary"] == before["risk_summary"]
    assert len([r for r in mock_ors.requests if "directions" in str(r.url)]) == 3


def test_forecast_makes_no_routing_request(client, planned, mock_ors):
    routing = len(mock_ors.requests)
    forecast(client, {"route_set_id": planned["route_set"]["id"]})
    assert len(mock_ors.requests) == routing


@pytest.mark.parametrize("route_set_id", ["short", "x" * 33, "bad id with spaces!xxxxxxxxxxxxx", 123, None, ""])
def test_invalid_route_set_id_is_rejected_without_echo(client, route_set_id):
    response = forecast(client, {"route_set_id": route_set_id})
    error = assert_envelope(response, 400, "VALIDATION_ERROR")
    if isinstance(route_set_id, str) and route_set_id:
        assert route_set_id not in response.content.decode()
    assert "route_set_id" in error["details"]


def test_missing_route_set_id_is_rejected(client):
    assert_envelope(forecast(client, {}), 400, "VALIDATION_ERROR")


def test_unknown_or_expired_route_set_is_410(client):
    assert_envelope(forecast(client, {"route_set_id": "A" * 32}), 410, "ROUTE_DATA_EXPIRED")


@pytest.mark.parametrize(
    "extra",
    [
        {"geometry": {"type": "LineString", "coordinates": [[-87.6, 41.8], [-83.0, 42.3]]}},
        {"points": [[0, 0]]},
        {"latitude": 41.8, "longitude": -87.6},
        {"hours": 400},
        {"forecast_horizon_hours": 384},
        {"max_samples": 100000},
        {"half_width_miles": 500},
        {"provider_url": "https://example.com"},
    ],
)
def test_clients_cannot_choose_geometry_points_horizon_or_size(client, planned, extra):
    response = forecast(client, {"route_set_id": planned["route_set"]["id"], **extra})
    error = assert_envelope(response, 400, "VALIDATION_ERROR")
    assert set(error["details"]) == set(extra)


@pytest.mark.parametrize(
    ("load", "code"),
    [
        ("-1", "VALIDATION_ERROR"),
        ('"42000"', "VALIDATION_ERROR"),
        ("true", "VALIDATION_ERROR"),
        ("null", "VALIDATION_ERROR"),
        ("1e309", "VALIDATION_ERROR"),
        ("NaN", "INVALID_REQUEST"),
    ],
)
def test_invalid_load_is_rejected(client, planned, load, code):
    body = f'{{"route_set_id": "{planned["route_set"]["id"]}", "load_weight_lbs": {load}}}'
    assert_envelope(client.post(FORECAST_URL, body, content_type="application/json"), 400, code)


def test_get_is_not_allowed(client):
    assert_envelope(client.get(FORECAST_URL), 405, "METHOD_NOT_ALLOWED")


def test_non_json_body_is_rejected(client):
    response = client.post(FORECAST_URL, "route_set_id=x", content_type="application/x-www-form-urlencoded")
    assert response.status_code in (400, 415)
    assert "error" in response.json()


def test_rate_limited_with_retry_after(client, planned, settings):
    settings.API_THROTTLE_RATES = settings.API_THROTTLE_RATES | {"forecast": "2/minute"}
    body = {"route_set_id": planned["route_set"]["id"]}
    assert forecast(client, body).status_code == 200
    assert forecast(client, body).status_code == 200
    response = forecast(client, body)
    error = assert_envelope(response, 429, "RATE_LIMITED")
    assert 0 < int(response["Retry-After"]) <= 60
    assert error["details"] == {"retry_after_seconds": int(response["Retry-After"])}


def test_forecast_scope_is_separate_from_checkpoints(client, planned, settings):
    settings.API_THROTTLE_RATES = settings.API_THROTTLE_RATES | {"forecast": "1/minute"}
    route_set = planned["route_set"]["id"]
    assert forecast(client, {"route_set_id": route_set}).status_code == 200
    assert forecast(client, {"route_set_id": route_set}).status_code == 429
    response = client.post(CHECKPOINTS_URL, {"route_set_id": route_set, "sampling_interval_miles": 25}, format="json")
    assert response.status_code == 200


def test_provider_failure_is_a_200_with_an_unavailable_forecast(client, planned, mock_weather):
    from django.core.cache import caches

    caches["weather"].clear()
    mock_weather.handler = lambda request: httpx.Response(503, json={"error": True, "reason": "test outage"})
    response = forecast(client, {"route_set_id": planned["route_set"]["id"]})
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "unavailable"
    assert any(w["code"] == "WEATHER_PROVIDER_ERROR" for w in body["warnings"])
    text = response.content.decode()
    assert "Traceback" not in text and "test outage" not in text and "api.open-meteo.com" not in text


def test_response_contains_no_provider_internals(client, planned):
    text = forecast(client, {"route_set_id": planned["route_set"]["id"]}).content.decode()
    for forbidden in ("generationtime_ms", "utc_offset_seconds", "hourly_units", "api.open-meteo.com/v1", "Authorization"):
        assert forbidden not in text
