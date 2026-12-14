import json

import httpx
import pytest

from trip_planner.exceptions import NoRouteFound, UpstreamRateLimited
from trip_planner.providers.ors_routing import STANDARD, build_option_body
from trip_planner.services.routing_service import RoutingService, snap_limit, widen_search_radius
from trip_planner.utils.geometry import haversine_miles
from trip_planner.utils.units import miles_to_meters

from .conftest import respond
from .ors_fixtures import (
    CHICAGO,
    DETROIT,
    avoid_highways_feature,
    directions_response,
    error_body,
    feature,
    geocode_feature,
    geocode_response,
    line,
    recommended_feature,
    request_option,
    shortest_feature,
)

PLAN_URL = "/api/v1/trips/plan/"
GEOCODE_URL = "/api/v1/geocoding/search/"

JOMSOM = (28.78436, 83.73513)
KAGBENI = (28.84485, 83.79809)
JOMSOM_ROAD = (28.78198, 83.722683)
KAGBENI_ROAD = (28.83935, 83.79809)
STORM = {"wind_speed_10m": 60.0}
CALM = {"wind_speed_10m": 10.0, "rain": 0.0, "showers": 0.0, "snowfall": 0.0, "weather_code": 3}
ROUTE_NOT_FOUND = error_body(2009, "Route could not be found - Unable to find a route between points 1 and 2.")


def place(label, point, result_type=None):
    location = {"label": label, "latitude": point[0], "longitude": point[1]}
    if result_type:
        location["result_type"] = result_type
    return location


def nepal_route():
    meters = round(distance_meters(JOMSOM_ROAD, KAGBENI_ROAD), 1)
    return directions_response(feature(line(JOMSOM_ROAD, KAGBENI_ROAD), distance=meters, duration=1_500.0))


def not_matched(index, radius):
    point = (JOMSOM, KAGBENI)[index]
    message = (
        f"Could not find routable point within a radius of {float(radius)} meters of specified "
        f"coordinate {index}: {point[1]:.7f} {point[0]:.7f}."
    )
    return httpx.Response(404, json=error_body(2010, message))


def snapping(*, origin_needs=350, destination_needs=350, routes=None):
    def handle(request):
        body = json.loads(request.content)
        radiuses = body.get("radiuses", [350, 350])
        if radiuses[0] < origin_needs:
            return not_matched(0, radiuses[0])
        if radiuses[1] < destination_needs:
            return not_matched(1, radiuses[1])
        if routes is None:
            return httpx.Response(200, json=nepal_route())
        return httpx.Response(200, json=directions_response(routes[request_option(request)]))

    return handle


def sent_radiuses(mock_ors):
    return [json.loads(request.content).get("radiuses") for request in mock_ors.requests]


def nepal_payload(trip_payload):
    return {
        **trip_payload,
        "origin": place("Jomsom, FO, Nepal", JOMSOM, "locality"),
        "destination": place("Kagbeni, FO, Nepal", KAGBENI, "locality"),
        "load_weight_lbs": 45000,
        "sampling_interval_miles": 10,
    }


def warning(body, code):
    return next((item for item in body["warnings"] if item["code"] == code), None)


def distance_meters(a, b):
    return miles_to_meters(haversine_miles(a[0], a[1], b[0], b[1]))


def test_jomsom_to_kagbeni_locality_is_matched_within_a_bounded_radius(client, mock_ors, trip_payload):
    mock_ors.directions = snapping(destination_needs=1000)

    response = client.post(PLAN_URL, nepal_payload(trip_payload), format="json")

    assert response.status_code == 200, response.content
    body = response.json()
    assert sent_radiuses(mock_ors) == [None, [350, 1000]]
    assert all("/directions/driving-hgv/" in str(request.url) for request in mock_ors.requests)
    assert body["routing"]["profile"] == "driving-hgv"
    assert body["route_count"] == 1
    (route,) = body["routes"]
    assert route["checkpoints"] and route["risk_summary"] is not None
    adjusted = warning(body, "LOCATION_ADJUSTED")
    assert adjusted["message"] == (
        f"The destination was matched to the nearest truck road, {round(distance_meters(KAGBENI, KAGBENI_ROAD))} m "
        "from the selected point."
    )
    (location,) = adjusted["details"]["locations"]
    assert location == {
        "waypoint": "destination",
        "requested": {"latitude": KAGBENI[0], "longitude": KAGBENI[1]},
        "matched": {"latitude": KAGBENI_ROAD[0], "longitude": KAGBENI_ROAD[1]},
        "distance_meters": round(distance_meters(KAGBENI, KAGBENI_ROAD)),
        "search_radius_meters": 1000,
    }
    assert 500 < location["distance_meters"] <= 1000
    assert warning(body, "FEWER_ROUTES_AVAILABLE")["details"]["available"] == 1


def test_accessible_coordinates_use_the_provider_default_and_report_no_adjustment(client, mock_ors, trip_payload):
    mock_ors.directions = snapping()

    response = client.post(PLAN_URL, nepal_payload(trip_payload), format="json")

    assert response.status_code == 200
    assert sent_radiuses(mock_ors) == [None]
    assert warning(response.json(), "LOCATION_ADJUSTED") is None


def test_origin_slightly_away_from_a_road_is_widened_only_for_the_origin(mock_ors):
    mock_ors.directions = snapping(origin_needs=500)

    result = RoutingService().get_truck_routes(place("Jomsom", JOMSOM), place("Kagbeni", KAGBENI))

    assert sent_radiuses(mock_ors) == [None, [1000, 350]]
    (adjustment,) = result.location_adjustments
    assert adjustment.waypoint == "origin"
    assert adjustment.search_radius_meters == 1000
    assert adjustment.matched == JOMSOM_ROAD


def test_both_ends_away_from_a_road_are_widened_one_at_a_time(mock_ors):
    mock_ors.directions = snapping(origin_needs=1000, destination_needs=500)

    result = RoutingService().get_truck_routes(place("Jomsom", JOMSOM), place("Kagbeni", KAGBENI))

    assert sent_radiuses(mock_ors) == [None, [1000, 350], [1000, 1000]]
    assert [item.waypoint for item in result.location_adjustments] == ["origin", "destination"]


def test_no_accessible_truck_road_within_the_search_limit_returns_a_clear_error(client, mock_ors, trip_payload):
    mock_ors.directions = snapping(destination_needs=6000)

    response = client.post(PLAN_URL, nepal_payload(trip_payload), format="json")

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "NO_ROUTE_FOUND"
    assert error["details"] == {"reason": "destination_not_routable"}
    assert error["message"] == (
        "We couldn't find an accessible truck road near the destination. Try selecting a nearby street or town."
    )
    assert error["request_id"]
    assert sent_radiuses(mock_ors) == [None, [350, 1000], [350, 5000]]
    assert "83.79" not in response.content.decode()


def test_long_trip_probes_only_the_standard_route_while_widening(mock_ors):
    routes = {
        "recommended": recommended_feature(),
        "shortest": shortest_feature(),
        "avoid_highways": avoid_highways_feature(),
    }
    mock_ors.directions = snapping(destination_needs=500, routes=routes)

    result = RoutingService().get_truck_routes(place("Chicago", CHICAGO), place("Detroit", DETROIT))

    radiuses = sent_radiuses(mock_ors)
    assert radiuses[:3] == [None, None, None]
    assert radiuses[3:] == [[350, 1000], [350, 1000], [350, 1000]]
    assert [request_option(request) for request in mock_ors.requests[3:4]] == ["recommended"]
    assert [route.option.id for route in result.routes] == ["standard", "shortest", "avoid_highways"]
    assert result.location_adjustments[0].waypoint == "destination"


def test_genuine_truck_restrictions_are_not_retried(client, mock_ors, trip_payload):
    mock_ors.directions = respond(ROUTE_NOT_FOUND, status=404)

    response = client.post(PLAN_URL, nepal_payload(trip_payload), format="json")

    assert response.status_code == 422
    assert response.json()["error"]["details"] == {"reason": "no_route"}
    assert sent_radiuses(mock_ors) == [None]


def test_provider_rate_limit_is_not_retried_with_a_wider_radius(mock_ors):
    mock_ors.directions = respond({"error": "Rate limit exceeded"}, status=429)

    with pytest.raises(UpstreamRateLimited):
        RoutingService().get_truck_routes(place("Jomsom", JOMSOM), place("Kagbeni", KAGBENI))

    assert all(radiuses is None for radiuses in sent_radiuses(mock_ors))


@pytest.mark.parametrize(("field", "value"), [("latitude", 91), ("longitude", -181)])
def test_invalid_coordinates_are_rejected_before_routing(client, mock_ors, trip_payload, field, value):
    payload = nepal_payload(trip_payload)
    payload["destination"] = {**payload["destination"], field: value}

    response = client.post(PLAN_URL, payload, format="json")

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert mock_ors.requests == []


def test_alternatives_failure_falls_back_to_one_genuine_truck_route(client, mock_ors, trip_payload):
    refused = error_body(
        2004,
        "Request parameters exceed the server configuration limits. The approximated route distance must not be "
        "greater than 100000.0 meters for use with the alternative Routes algorithm.",
    )

    def handle(request):
        option = request_option(request)
        if option == "alternatives":
            return httpx.Response(400, json=refused)
        if option == "recommended":
            return httpx.Response(200, json=nepal_route())
        return httpx.Response(404, json=ROUTE_NOT_FOUND)

    mock_ors.directions = handle

    response = client.post(PLAN_URL, nepal_payload(trip_payload), format="json")

    assert response.status_code == 200
    body = response.json()
    assert body["routing"]["strategy"] == "options"
    assert body["route_count"] == 1
    assert warning(body, "FEWER_ROUTES_AVAILABLE")["details"]["options_without_route"] == ["shortest", "avoid_highways"]


def test_no_travel_weather_after_a_matched_route_keeps_the_route(client, mock_ors, mock_weather, trip_payload):
    mock_ors.directions = snapping(destination_needs=1000)
    mock_weather.weather = lambda latitude, longitude, hour: CALM | STORM

    response = client.post(PLAN_URL, nepal_payload(trip_payload), format="json")

    assert response.status_code == 200
    body = response.json()
    (route,) = body["routes"]
    assert route["risk_summary"]["has_no_travel_conditions"] is True
    assert body["recommendation"]["route_id"] is None
    assert body["recommendation"]["no_recommendation_reason"] == "ALL_ROUTES_NO_TRAVEL"
    assert warning(body, "LOCATION_ADJUSTED") is not None


def test_search_radius_is_widened_step_by_step_up_to_the_location_limit():
    limits = (1000, 5000)
    assert widen_search_radius(None, None, limits) is None
    assert widen_search_radius(None, 0, limits) == (1000, 350)
    assert widen_search_radius(None, 1, limits) == (350, 1000)
    assert widen_search_radius((350, 1000), 1, limits) == (350, 5000)
    assert widen_search_radius((1000, 350), 0, limits) is None
    assert widen_search_radius((350, 5000), 1, limits) is None


@pytest.mark.parametrize(
    ("result_type", "limit"),
    [("locality", 5000), ("localadmin", 5000), ("neighbourhood", 5000), ("postalcode", 5000), ("venue", 1000),
     ("address", 1000), ("street", 1000), ("county", 1000), ("region", 1000), (None, 1000)],
)
def test_only_town_and_city_results_may_match_a_road_up_to_five_kilometres(result_type, limit):
    assert snap_limit(place("Somewhere", JOMSOM, result_type)) == limit


def test_radiuses_are_sent_only_when_widened():
    origin, destination = place("Jomsom", JOMSOM), place("Kagbeni", KAGBENI)
    assert "radiuses" not in build_option_body(origin, destination, STANDARD)
    assert build_option_body(origin, destination, STANDARD, (350, 1000))["radiuses"] == [350, 1000]


def test_failed_matching_is_raised_as_no_route_found_for_the_service(mock_ors):
    mock_ors.directions = snapping(origin_needs=5000)

    with pytest.raises(NoRouteFound) as caught:
        RoutingService().get_truck_routes(place("Jomsom", JOMSOM), place("Kagbeni", KAGBENI))

    assert caught.value.error_details == {"reason": "origin_not_routable"}
    assert sent_radiuses(mock_ors) == [None, [1000, 350]]


def test_broad_areas_are_listed_after_precise_places(client, mock_ors):
    mock_ors.geocode = respond(
        geocode_response(
            geocode_feature("Mustang, Nepal", 28.99, 83.85, gid="whosonfirst:county:1", layer="county", country="Nepal"),
            geocode_feature("Gandaki, Nepal", 28.3, 84.0, gid="whosonfirst:region:2", layer="region", country="Nepal"),
            geocode_feature("Kagbeni, FO, Nepal", *KAGBENI, gid="whosonfirst:locality:3", country="Nepal"),
            geocode_feature("Kagbeni Jeep Station, Nepal", 28.83721, 83.784, gid="osm:venue:4", layer="venue",
                            country="Nepal"),
        )
    )

    response = client.get(GEOCODE_URL, {"q": "Kagbeni"})

    assert response.status_code == 200
    assert [item["result_type"] for item in response.json()["results"]] == ["locality", "venue", "county", "region"]


FAIRBANKS = (64.82944, -147.62912)
FAIRBANKS_ROAD = (64.815432, -147.627094)


def test_town_point_far_from_public_roads_is_matched_within_five_kilometres(mock_ors):
    def handle(request):
        radiuses = json.loads(request.content).get("radiuses", [350, 350])
        if radiuses[0] < 1600:
            return httpx.Response(404, json=error_body(2010, "Could not find routable point within a radius of "
                                                         f"{float(radiuses[0])} meters of specified coordinate 0."))
        meters = round(distance_meters(FAIRBANKS_ROAD, KAGBENI_ROAD), 1)
        return httpx.Response(200, json=directions_response(
            feature(line(FAIRBANKS_ROAD, KAGBENI_ROAD), distance=meters, duration=40_000.0)))

    mock_ors.directions = handle

    result = RoutingService().get_truck_routes(
        place("Fairbanks, AK, USA", FAIRBANKS, "locality"), place("Prudhoe Bay, AK, USA", KAGBENI, "locality")
    )

    assert sent_radiuses(mock_ors) == [None, None, None, [1000, 350], [5000, 350], [5000, 350], [5000, 350]]
    (adjustment,) = result.location_adjustments
    assert adjustment.waypoint == "origin"
    assert 1500 < adjustment.distance_meters < 1600


@pytest.mark.parametrize(("result_type", "radius"), [("venue", 1000), ("county", 1000), (None, 1000)])
def test_precise_and_broad_results_are_not_moved_more_than_one_kilometre(mock_ors, result_type, radius):
    mock_ors.directions = snapping(origin_needs=1600)

    with pytest.raises(NoRouteFound):
        RoutingService().get_truck_routes(place("Origin", JOMSOM, result_type), place("Kagbeni", KAGBENI))

    assert sent_radiuses(mock_ors) == [None, [radius, 350]]


@pytest.mark.parametrize("value", ["Locality", "town centre", "x" * 41, 5, ""])
def test_invalid_result_types_are_rejected(client, mock_ors, trip_payload, value):
    payload = nepal_payload(trip_payload)
    payload["origin"] = {**payload["origin"], "result_type": value}

    response = client.post(PLAN_URL, payload, format="json")

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert mock_ors.requests == []
