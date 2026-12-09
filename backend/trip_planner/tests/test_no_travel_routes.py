import httpx

from .ors_fixtures import CHICAGO, DETROIT, directions_response, error_body, feature, json_response, line, three_options
from .test_trip_risk_integration import by_id, per_route_weather, plan

PLAN_URL = "/api/v1/trips/plan/"
STORM = {"wind_speed_10m": 60.0}
CALM = {"wind_speed_10m": 10.0, "rain": 0.0, "showers": 0.0, "snowfall": 0.0, "weather_code": 3}
NOT_FOUND = json_response(error_body(2009, "Route could not be found"), status=404)


def assert_route_kept(route):
    assert route["geometry"]["type"] == "LineString"
    assert len(route["geometry"]["coordinates"]) >= 2
    assert route["checkpoints"]
    assert all(checkpoint["eta"] and checkpoint["weather"] for checkpoint in route["checkpoints"])
    assert route["risk_segments"]
    assert route["risk_summary"] is not None


def no_travel_levels(route):
    return [segment["level"] for segment in route["risk_segments"] if segment["level"] == "NO_TRAVEL"]


def test_low_route_and_no_travel_route_are_both_returned(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north=STORM)
    body = plan(client, mock_ors, trip_payload, avoid_highways=NOT_FOUND)
    routes = by_id(body)
    assert set(routes) == {"route-1", "route-2"}
    for route in routes.values():
        assert_route_kept(route)
    assert routes["route-1"]["risk_summary"]["max_risk"] == "LOW"
    assert routes["route-2"]["risk_summary"]["has_no_travel_conditions"] is True
    assert routes["route-2"]["risk_summary"]["eligible"] is False
    assert body["recommendation"]["route_id"] == "route-1"


def test_one_recommended_route_and_two_no_travel_routes(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north=STORM, south=STORM)
    body = plan(client, mock_ors, trip_payload)
    routes = by_id(body)
    assert len(routes) == 3
    for route in routes.values():
        assert_route_kept(route)
    assert body["recommendation"]["route_id"] == "route-1"
    assert set(body["recommendation"]["ineligible_route_ids"]) == {"route-2", "route-3"}
    assert all(no_travel_levels(routes[route_id]) for route_id in ("route-2", "route-3"))


def test_all_routes_no_travel_keeps_every_route_and_recommends_none(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north=STORM, south=STORM, straight=STORM)
    body = plan(client, mock_ors, trip_payload)
    assert body["route_count"] == 3
    for route in body["routes"]:
        assert_route_kept(route)
        assert route["risk_summary"]["eligible"] is False
    recommendation = body["recommendation"]
    assert recommendation["status"] == "no_eligible_route"
    assert recommendation["route_id"] is None
    assert recommendation["ranking"] == []
    assert recommendation["no_recommendation_reason"] == "ALL_ROUTES_NO_TRAVEL"
    assert "NO_TRAVEL_CONDITIONS" in {warning["code"] for warning in body["warnings"]}


def test_single_available_route_with_no_travel(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(straight=STORM)
    body = plan(client, mock_ors, trip_payload, shortest=NOT_FOUND, avoid_highways=NOT_FOUND)
    assert body["route_count"] == 1
    (route,) = body["routes"]
    assert_route_kept(route)
    assert route["risk_summary"]["has_no_travel_conditions"] is True
    assert body["recommendation"]["route_id"] is None
    assert body["recommendation"]["no_recommendation_reason"] == "ALL_ROUTES_NO_TRAVEL"


def test_route_with_low_and_no_travel_segments_keeps_both(client, mock_ors, mock_weather, trip_payload):
    midpoint = (CHICAGO[1] + DETROIT[1]) / 2

    def weather(latitude, longitude, hour):
        return CALM | STORM if longitude > midpoint else CALM

    mock_weather.weather = weather
    body = plan(client, mock_ors, trip_payload, shortest=NOT_FOUND, avoid_highways=NOT_FOUND)
    (route,) = body["routes"]
    levels = [segment["level"] for segment in route["risk_segments"]]
    assert "LOW" in levels and "NO_TRAVEL" in levels
    assert levels.index("LOW") < levels.index("NO_TRAVEL")
    miles = route["risk_summary"]["risk_miles"]
    assert miles["LOW"] > 0 and miles["NO_TRAVEL"] > 0
    assert route["risk_summary"]["eligible"] is False


def test_incomplete_weather_is_reported_separately_from_no_travel(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north=STORM, south={"wind_speed_10m": None})
    body = plan(client, mock_ors, trip_payload)
    routes = by_id(body)
    assert len(routes) == 3
    assert routes["route-2"]["risk_summary"]["ineligibility_reasons"] == ["no_travel"]
    south = routes["route-3"]["risk_summary"]
    assert "incomplete_weather" in south["ineligibility_reasons"]
    assert "no_travel" not in south["ineligibility_reasons"]
    assert south["has_no_travel_conditions"] is False
    assert body["recommendation"]["route_id"] == "route-1"


def test_no_travel_checkpoints_carry_their_backend_reasons(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = per_route_weather(north={"wind_speed_10m": 50.0})
    body = plan(client, mock_ors, {**trip_payload, "load_weight_lbs": 42000})
    route = by_id(body)["route-2"]
    checkpoint = next(cp for cp in route["checkpoints"] if cp["risk"]["level"] == "NO_TRAVEL")
    codes = [reason["code"] for reason in checkpoint["risk"]["reasons"]]
    assert "LOAD_WIND_NO_TRAVEL" in codes
    assert checkpoint["risk"]["load_adjustment"]["to"] == "NO_TRAVEL"


def test_a_route_without_valid_geometry_is_never_invented(client, mock_ors, mock_weather, trip_payload):
    broken = feature(line(CHICAGO, DETROIT, bend=0.3), distance=391_000.0, duration=18_900.0)
    broken["geometry"] = {"type": "Point", "coordinates": [CHICAGO[1], CHICAGO[0]]}
    mock_ors.directions = three_options(shortest=json_response(directions_response(broken)))
    response = client.post(PLAN_URL, trip_payload, format="json")
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "INVALID_UPSTREAM_RESPONSE"
    assert "routes" not in response.json()


def test_no_route_from_the_provider_is_an_error_not_an_empty_plan(client, mock_ors, mock_weather, trip_payload):
    mock_ors.directions = lambda request: httpx.Response(404, json=error_body(2009, "Route could not be found"))
    response = client.post(PLAN_URL, trip_payload, format="json")
    assert response.status_code == 422
    assert "routes" not in response.json()
