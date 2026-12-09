import httpx
import pytest

from .conftest import TEST_ORS_KEY
from .ors_fixtures import CHICAGO, DETROIT, json_response, three_options

PLAN_URL = "/api/v1/trips/plan/"
CHECKPOINTS_URL = "/api/v1/trips/checkpoints/"


def offset_from_straight_line(latitude, longitude):
    t = (longitude - CHICAGO[1]) / (DETROIT[1] - CHICAGO[1])
    return latitude - (CHICAGO[0] + (DETROIT[0] - CHICAGO[0]) * t)


def per_route_weather(north=None, south=None, straight=None):
    calm = {"wind_speed_10m": 10.0, "rain": 0.0, "showers": 0.0, "snowfall": 0.0, "weather_code": 3}

    def weather(latitude, longitude, hour):
        offset = offset_from_straight_line(latitude, longitude)
        at_end = min(abs(longitude - CHICAGO[1]), abs(longitude - DETROIT[1])) < 1e-3
        if at_end:
            return calm
        if offset > 0.03:
            return calm | (north or {})
        if offset < -0.03:
            return calm | (south or {})
        return calm | (straight or {})

    return weather


def plan(client, mock_ors, payload, **overrides):
    mock_ors.directions = three_options(**overrides)
    response = client.post(PLAN_URL, payload, format="json")
    assert response.status_code == 200, response.content
    return response.json()


def by_id(body):
    return {route["id"]: route for route in body["routes"]}


def test_mixed_conditions_load_rule_and_recommendation(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north={"wind_speed_10m": 50.0}, south={"wind_speed_10m": 40.0})
    body = plan(client, mock_ors, trip_payload)
    routes = by_id(body)

    north_cp = routes["route-2"]["checkpoints"][1]
    assert north_cp["weather"]["wind_speed_mph"] == 50.0
    assert north_cp["risk"]["wind_level"] == "SEVERE"
    assert north_cp["risk"]["wind_adjusted_level"] == "NO_TRAVEL"
    assert north_cp["risk"]["load_adjustment"]["rule_code"] == "LOAD_WIND_NO_TRAVEL"
    assert [reason["code"] for reason in north_cp["risk"]["reasons"]][:2] == ["WIND_SEVERE", "LOAD_WIND_NO_TRAVEL"]

    assert routes["route-1"]["risk_summary"]["risk_miles"]["LOW"] == routes["route-1"]["risk_summary"][
        "total_distance_miles"
    ]
    assert routes["route-2"]["risk_summary"]["has_no_travel_conditions"] is True
    assert routes["route-2"]["risk_summary"]["ineligibility_reasons"] == ["no_travel"]
    assert routes["route-3"]["risk_summary"]["risk_miles"]["HIGH"] > 0
    assert routes["route-3"]["risk_summary"]["eligible"] is True

    recommendation = body["recommendation"]
    assert recommendation["status"] == "recommended"
    assert recommendation["route_id"] == "route-1"
    assert recommendation["ranking"] == ["route-1", "route-3"]
    assert recommendation["ineligible_route_ids"] == ["route-2"]
    assert recommendation["deciding_criterion"] == "high_miles"
    assert body["risk_analysis_status"] == "complete"
    assert body["risk_rules"]["load_weight_lbs"] == 35000
    assert [w["code"] for w in body["warnings"]] == ["NO_TRAVEL_CONDITIONS"]
    assert body["warnings"][0]["details"]["route_ids"] == ["route-2"]


def test_the_load_weight_changes_the_outcome(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north={"wind_speed_10m": 50.0}, south={"wind_speed_10m": 40.0})
    body = plan(client, mock_ors, trip_payload | {"load_weight_lbs": 30000})
    routes = by_id(body)
    assert routes["route-2"]["risk_summary"]["eligible"] is True
    assert routes["route-2"]["risk_summary"]["risk_miles"]["SEVERE"] > 0
    assert routes["route-2"]["checkpoints"][1]["risk"]["load_adjustment"] is None
    assert body["recommendation"]["ranking"] == ["route-1", "route-3", "route-2"]
    assert body["recommendation"]["deciding_criterion"] == "high_miles"


def test_segments_reuse_intervals_follow_the_route_and_reconcile(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north={"rain": 7.0})
    body = plan(client, mock_ors, trip_payload)
    for route in body["routes"]:
        segments, intervals = route["risk_segments"], route["checkpoint_intervals"]
        assert len(segments) == len(intervals)
        for segment, interval, start, end in zip(segments, intervals, route["checkpoints"], route["checkpoints"][1:]):
            assert segment["from_checkpoint_id"] == interval["from_checkpoint_id"] == start["id"]
            assert segment["to_checkpoint_id"] == interval["to_checkpoint_id"] == end["id"]
            assert segment["distance_miles"] == pytest.approx(interval["distance_miles"], abs=0.001)
            line = segment["geometry"]["coordinates"]
            assert line[0] == [start["longitude"], start["latitude"]]
            assert line[-1] == [end["longitude"], end["latitude"]]
        summary = route["risk_summary"]
        total = sum(summary["risk_miles"].values()) + summary["unassessed_miles"]
        assert total == pytest.approx(route["distance_miles"], abs=0.01)
        assert summary["total_distance_miles"] == route["distance_miles"]
    north = by_id(body)["route-2"]
    assert any(len(segment["geometry"]["coordinates"]) > 2 for segment in north["risk_segments"])
    assert by_id(body)["route-2"]["risk_summary"]["max_risk"] == "HIGH"


def test_rain_dominates_and_checkpoint_weather_matches(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(south={"rain": 20.0, "showers": 5.4})
    body = plan(client, mock_ors, trip_payload)
    checkpoint = by_id(body)["route-3"]["checkpoints"][1]
    assert checkpoint["weather"]["rain_rate_in_per_hour"] == 1.0
    assert checkpoint["risk"]["rain_level"] == "SEVERE"
    assert checkpoint["risk"]["level"] == "SEVERE"


def test_all_routes_no_travel_is_a_valid_outcome(client, mock_ors, mock_weather, trip_payload):
    storm = {"wind_speed_10m": 60.0}
    mock_weather.weather = per_route_weather(north=storm, south=storm, straight=storm)
    body = plan(client, mock_ors, trip_payload)
    recommendation = body["recommendation"]
    assert recommendation["status"] == "no_eligible_route"
    assert recommendation["route_id"] is None
    assert recommendation["no_recommendation_reason"] == "ALL_ROUTES_NO_TRAVEL"
    assert len(body["routes"]) == 3
    assert all(route["risk_summary"]["risk_miles"]["NO_TRAVEL"] > 0 for route in body["routes"])


def test_missing_weather_is_unavailable_never_low(client, mock_ors, mock_weather, trip_payload):
    mock_weather.handler = lambda request: httpx.Response(503, json={"error": True, "reason": "test outage"})
    body = plan(client, mock_ors, trip_payload)
    for route in body["routes"]:
        assert {cp["risk"]["level"] for cp in route["checkpoints"]} == {"UNAVAILABLE"}
        assert {cp["risk"]["score"] for cp in route["checkpoints"]} == {None}
        summary = route["risk_summary"]
        assert summary["status"] == "unavailable"
        assert summary["average_risk"] is None
        assert summary["risk_miles"]["LOW"] == 0.0
        assert summary["unassessed_miles"] == pytest.approx(route["distance_miles"], abs=0.01)
        assert {segment["level"] for segment in route["risk_segments"]} == {"UNAVAILABLE"}
    assert body["recommendation"]["no_recommendation_reason"] == "INSUFFICIENT_WEATHER_DATA"
    assert body["risk_analysis_status"] == "unavailable"
    assert "RISK_ANALYSIS_INCOMPLETE" in [w["code"] for w in body["warnings"]]


def test_partial_weather_excludes_only_the_affected_route(client, mock_ors, mock_weather, trip_payload):
    def weather(latitude, longitude, hour):
        values = per_route_weather()(latitude, longitude, hour)
        if offset_from_straight_line(latitude, longitude) < -0.03 and longitude > -85.3:
            values = values | {"rain": None}
        return values

    mock_weather.weather = weather
    body = plan(client, mock_ors, trip_payload)
    routes = by_id(body)
    assert routes["route-3"]["risk_analysis_status"] == "partial"
    assert routes["route-3"]["risk_summary"]["ineligibility_reasons"] == ["incomplete_weather"]
    assert routes["route-3"]["risk_summary"]["average_risk"] is None
    assert routes["route-3"]["risk_summary"]["evaluated_average_risk"] == 0.0
    assert 0 < routes["route-3"]["risk_summary"]["unassessed_miles"] < routes["route-3"]["distance_miles"]
    assert body["recommendation"]["ranking"] == ["route-1", "route-2"]
    assert body["risk_analysis_status"] == "partial"


def test_fewer_than_three_routes(client, mock_ors, mock_weather, trip_payload):
    body = plan(client, mock_ors, trip_payload, shortest=json_response({"error": {"code": 2009}}, status=404))
    assert body["route_count"] == 2
    assert body["recommendation"]["eligible_route_count"] == 2
    assert body["recommendation"]["status"] == "recommended"


def test_failed_checkpoint_analysis_is_excluded_not_fatal(client, mock_ors, mock_weather, trip_payload, monkeypatch):
    from trip_planner.exceptions import RouteAnalysisError
    from trip_planner.services import trip_service

    real = trip_service.build_travel_profile

    def flaky(route):
        if route.option.id == "shortest":
            raise RouteAnalysisError("INCONSISTENT_TIMING", "Timing data was inconsistent.")
        return real(route)

    monkeypatch.setattr(trip_service, "build_travel_profile", flaky)
    body = plan(client, mock_ors, trip_payload)
    failed = by_id(body)["route-2"]
    assert failed["risk_analysis_status"] == "unavailable"
    assert failed["risk_segments"] == []
    assert failed["risk_summary"]["ineligibility_reasons"] == ["incomplete_risk_analysis"]
    assert body["recommendation"]["ranking"] == ["route-1", "route-3"]


def test_recalculation_with_a_new_load_reuses_routes_and_weather(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north={"wind_speed_10m": 50.0}, south={"wind_speed_10m": 40.0})
    body = plan(client, mock_ors, trip_payload | {"load_weight_lbs": 30000})
    ors_calls, weather_calls = len(mock_ors.requests), len(mock_weather.requests)

    response = client.post(
        CHECKPOINTS_URL,
        {"route_set_id": body["route_set"]["id"], "sampling_interval_miles": 25, "load_weight_lbs": 45000},
        format="json",
    )
    assert response.status_code == 200
    recalculated = response.json()
    assert len(mock_ors.requests) == ors_calls
    assert len(mock_weather.requests) == weather_calls
    routes = by_id(recalculated)
    assert recalculated["load_weight_lbs"] == 45000
    assert recalculated["risk_rules"]["load_weight_lbs"] == 45000
    assert routes["route-2"]["risk_summary"]["ineligibility_reasons"] == ["no_travel"]
    assert routes["route-3"]["checkpoints"][1]["risk"]["load_adjustment"]["rule_code"] == "LOAD_WIND_SEVERE"
    assert recalculated["recommendation"]["ranking"] == ["route-1", "route-3"]


def test_recalculation_keeps_the_planned_load_and_rederives_risk_for_a_new_interval(
    client, mock_ors, mock_weather, trip_payload
):
    mock_weather.weather = per_route_weather(north={"wind_speed_10m": 50.0})
    body = plan(client, mock_ors, trip_payload)
    response = client.post(
        CHECKPOINTS_URL, {"route_set_id": body["route_set"]["id"], "sampling_interval_miles": 10}, format="json"
    )
    assert response.status_code == 200
    recalculated = response.json()
    assert recalculated["load_weight_lbs"] == 35000
    north = by_id(recalculated)["route-2"]
    assert len(north["risk_segments"]) == len(north["checkpoints"]) - 1
    assert north["risk_segments"][0]["distance_miles"] == pytest.approx(10, abs=0.001)
    assert recalculated["recommendation"]["ineligible_route_ids"] == ["route-2"]


@pytest.mark.parametrize("load", [-1, "heavy", True, None, "1e309"])
def test_recalculation_rejects_an_invalid_load(client, mock_ors, trip_payload, load):
    body = plan(client, mock_ors, trip_payload)
    response = client.post(
        CHECKPOINTS_URL,
        {"route_set_id": body["route_set"]["id"], "sampling_interval_miles": 25, "load_weight_lbs": load},
        format="json",
    )
    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert "load_weight_lbs" in error["details"]
    assert str(load) not in str(error["details"]) or load in (True, None)


def test_client_supplied_risk_is_rejected(client, mock_ors, trip_payload):
    response = client.post(PLAN_URL, trip_payload | {"risk": {"level": "LOW"}}, format="json")
    assert response.status_code == 400
    body = plan(client, mock_ors, trip_payload)
    response = client.post(
        CHECKPOINTS_URL,
        {"route_set_id": body["route_set"]["id"], "sampling_interval_miles": 25, "recommendation": "route-3"},
        format="json",
    )
    assert response.status_code == 400


def test_risk_adds_no_provider_calls(client, mock_ors, mock_weather, trip_payload):
    plan(client, mock_ors, trip_payload)
    assert len(mock_ors.requests) == 3
    assert len(mock_weather.requests) == 1


def test_no_secrets_or_internal_fields_in_the_response(client, mock_ors, trip_payload):
    mock_ors.directions = three_options()
    response = client.post(PLAN_URL, trip_payload, format="json")
    text = response.content.decode()
    assert TEST_ORS_KEY not in text and "Traceback" not in text
    for route in response.json()["routes"]:
        for segment in route["risk_segments"]:
            assert not any(key.startswith("_") for key in segment)
