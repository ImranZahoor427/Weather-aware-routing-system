from datetime import timedelta

import pytest

from trip_planner.services import weather_service
from trip_planner.utils.datetime_utils import to_utc_iso, utc_now

from .ors_fixtures import three_options

PLAN_URL = "/api/v1/trips/plan/"
CHECKPOINTS_URL = "/api/v1/trips/checkpoints/"
FORECAST_URL = "/api/v1/trips/forecast/"
STORM = {"wind_speed_10m": 60.0}


def plan(client, mock_ors, payload):
    mock_ors.directions = three_options()
    response = client.post(PLAN_URL, payload, format="json")
    assert response.status_code == 200, response.content
    return response.json()


def recalculate(client, route_set_id, **extra):
    body = {"route_set_id": route_set_id, "sampling_interval_miles": 25, **extra}
    return client.post(CHECKPOINTS_URL, body, format="json")


def fetched_times(body):
    return {checkpoint["weather"]["fetched_at"] for route in body["routes"] for checkpoint in route["checkpoints"]}


@pytest.fixture
def later(monkeypatch):
    def advance(minutes):
        moment = utc_now() + timedelta(minutes=minutes)
        monkeypatch.setattr(weather_service, "utc_now", lambda: moment)
        return moment

    return advance


def test_recalculation_without_refresh_reuses_cached_weather(client, mock_ors, mock_weather, trip_payload):
    body = plan(client, mock_ors, trip_payload)
    calls = len(mock_weather.requests)

    response = recalculate(client, body["route_set"]["id"])

    assert response.status_code == 200
    assert len(mock_weather.requests) == calls
    assert fetched_times(response.json()) == fetched_times(body)


def test_manual_refresh_fetches_new_forecasts_and_updates_the_retrieval_time(
    client, mock_ors, mock_weather, trip_payload, later
):
    body = plan(client, mock_ors, trip_payload)
    calls = len(mock_weather.requests)
    moment = later(20)

    response = recalculate(client, body["route_set"]["id"], refresh_weather=True)

    assert response.status_code == 200
    assert len(mock_weather.requests) > calls
    refreshed = response.json()
    assert fetched_times(refreshed) == {to_utc_iso(moment)}
    assert refreshed["departure_time_utc"] == body["trip"]["departure_time_utc"]
    assert [route["id"] for route in refreshed["routes"]] == [route["id"] for route in body["routes"]]
    assert [cp["eta"] for cp in refreshed["routes"][0]["checkpoints"]] == [
        cp["eta"] for cp in body["routes"][0]["checkpoints"]
    ]


def test_refresh_recalculates_risk_and_recommendation_from_the_new_forecasts(
    client, mock_ors, mock_weather, trip_payload
):
    body = plan(client, mock_ors, trip_payload)
    assert body["recommendation"]["status"] == "recommended"
    mock_weather.weather = lambda latitude, longitude, hour: {"wind_speed_10m": 10.0} | STORM

    cached = recalculate(client, body["route_set"]["id"]).json()
    refreshed = recalculate(client, body["route_set"]["id"], refresh_weather=True).json()

    assert cached["recommendation"]["status"] == "recommended"
    assert refreshed["recommendation"]["status"] == "no_eligible_route"
    assert refreshed["recommendation"]["no_recommendation_reason"] == "ALL_ROUTES_NO_TRAVEL"
    assert all(route["risk_summary"]["has_no_travel_conditions"] for route in refreshed["routes"])


def test_repeated_refresh_within_the_cooldown_reuses_the_fresh_forecasts(client, mock_ors, mock_weather, trip_payload):
    body = plan(client, mock_ors, trip_payload)
    first = recalculate(client, body["route_set"]["id"], refresh_weather=True)
    calls = len(mock_weather.requests)

    second = recalculate(client, body["route_set"]["id"], refresh_weather=True)

    assert second.status_code == 200
    assert len(mock_weather.requests) == calls
    assert fetched_times(second.json()) == fetched_times(first.json())


def test_refresh_cooldown_is_per_route_set(client, mock_ors, mock_weather, trip_payload):
    first = plan(client, mock_ors, trip_payload)
    second = plan(client, mock_ors, trip_payload)
    recalculate(client, first["route_set"]["id"], refresh_weather=True)
    calls = len(mock_weather.requests)

    recalculate(client, second["route_set"]["id"], refresh_weather=True)

    assert len(mock_weather.requests) > calls


@pytest.mark.parametrize("value", ["true", 1, None, "yes"])
def test_refresh_flag_must_be_a_boolean(client, mock_ors, trip_payload, value):
    body = plan(client, mock_ors, trip_payload)

    response = recalculate(client, body["route_set"]["id"], refresh_weather=value)

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_refresh_for_an_expired_route_set_returns_route_data_expired(client, mock_weather):
    calls = len(mock_weather.requests)

    response = recalculate(client, "0" * 32, refresh_weather=True)

    assert response.status_code == 410
    assert response.json()["error"]["code"] == "ROUTE_DATA_EXPIRED"
    assert len(mock_weather.requests) == calls


def test_corridor_forecast_refresh_bypasses_its_cache_once(client, mock_ors, mock_weather, trip_payload, later):
    body = plan(client, mock_ors, trip_payload)
    route_set_id = body["route_set"]["id"]
    first = client.post(FORECAST_URL, {"route_set_id": route_set_id}, format="json").json()
    calls = len(mock_weather.requests)

    cached = client.post(FORECAST_URL, {"route_set_id": route_set_id}, format="json").json()
    assert len(mock_weather.requests) == calls
    assert cached["stale_after"] == first["stale_after"]

    later(20)
    refreshed = client.post(FORECAST_URL, {"route_set_id": route_set_id, "refresh": True}, format="json")
    assert refreshed.status_code == 200
    assert len(mock_weather.requests) > calls
    assert refreshed.json()["stale_after"] != first["stale_after"]

    calls = len(mock_weather.requests)
    again = client.post(FORECAST_URL, {"route_set_id": route_set_id, "refresh": True}, format="json")
    assert again.status_code == 200
    assert len(mock_weather.requests) == calls


def test_corridor_refresh_flag_must_be_a_boolean(client, mock_ors, trip_payload):
    body = plan(client, mock_ors, trip_payload)

    response = client.post(FORECAST_URL, {"route_set_id": body["route_set"]["id"], "refresh": "1"}, format="json")

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
