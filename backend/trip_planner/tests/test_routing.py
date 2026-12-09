import json

import httpx
import pytest

from trip_planner.exceptions import InvalidUpstreamResponse, NoRouteFound
from trip_planner.providers import ors_routing
from trip_planner.providers.ors_routing import build_option_body, parse_routes_response
from trip_planner.services.routing_service import RoutingService, remove_duplicate_routes

from .conftest import TEST_ORS_KEY, respond
from .ors_fixtures import (
    CHICAGO,
    DETROIT,
    JOLIET,
    by_option,
    directions_response,
    error_body,
    feature,
    json_response,
    line,
    recommended_feature,
    request_option,
    shortest_feature,
    three_options,
)

ORIGIN = {"label": "Chicago", "latitude": CHICAGO[0], "longitude": CHICAGO[1]}
DESTINATION = {"label": "Detroit", "latitude": DETROIT[0], "longitude": DETROIT[1]}
NEARBY = {"label": "Joliet", "latitude": JOLIET[0], "longitude": JOLIET[1]}

NOT_ROUTABLE_ORIGIN = error_body(
    2010, "Could not find routable point within a radius of 350.0 meters of specified coordinate 0: -87.6 41.8."
)
NOT_ROUTABLE_DESTINATION = error_body(
    2010, "Could not find routable point within a radius of 350.0 meters of specified coordinate 1: -83.0 42.3."
)
ROUTE_NOT_FOUND = error_body(2009, "Route could not be found - Unable to find a route between points 1 and 2.")
ALTERNATIVES_TOO_LONG = error_body(
    2004,
    "Request parameters exceed the server configuration limits. The approximated route distance must not be "
    "greater than 100000.0 meters for use with the alternative Routes algorithm.",
)
ROUTE_TOO_LONG = error_body(
    2004,
    "Request parameters exceed the server configuration limits. The approximated route distance must not be "
    "greater than 6000000.0 meters.",
)


def body_of(request):
    return json.loads(request.content)


def short_alternatives():
    return directions_response(
        feature(line(CHICAGO, JOLIET), distance=60_100.0, duration=3_000.0),
        feature(line(CHICAGO, JOLIET, bend=0.08), distance=64_900.0, duration=3_300.0),
        feature(line(CHICAGO, JOLIET, bend=-0.08), distance=66_200.0, duration=3_450.0),
    )


def test_long_trip_requests_three_routing_options_with_the_key_in_a_header(mock_ors):
    mock_ors.directions = three_options()

    RoutingService().get_truck_routes(ORIGIN, DESTINATION)

    assert len(mock_ors.requests) == 3
    assert sorted(request_option(request) for request in mock_ors.requests) == [
        "avoid_highways",
        "recommended",
        "shortest",
    ]
    for request in mock_ors.requests:
        assert request.method == "POST"
        assert request.url.scheme == "https"
        assert request.url.host == "api.heigit.org"
        assert request.url.path == "/openrouteservice/v2/directions/driving-hgv/geojson"
        assert request.url.query == b""
        assert request.headers["Authorization"] == TEST_ORS_KEY
        assert request.headers["Accept"] == "application/geo+json, application/json"
        body = body_of(request)
        assert body["coordinates"] == [[-87.6298, 41.8781], [-83.0458, 42.3314]]
        assert TEST_ORS_KEY not in request.content.decode()


def test_option_bodies_are_exact():
    assert build_option_body(ORIGIN, DESTINATION, ors_routing.STANDARD) == {
        "coordinates": [[-87.6298, 41.8781], [-83.0458, 42.3314]],
        "instructions": True,
        "geometry_simplify": False,
        "preference": "recommended",
    }
    assert build_option_body(ORIGIN, DESTINATION, ors_routing.SHORTEST)["preference"] == "shortest"
    assert build_option_body(ORIGIN, DESTINATION, ors_routing.AVOID_HIGHWAYS)["options"] == {
        "avoid_features": ["highways"]
    }


def test_no_vehicle_weight_dimensions_or_departure_are_invented():
    for option in ors_routing.ROUTE_OPTIONS:
        body = build_option_body(ORIGIN, DESTINATION, option)
        assert "departure" not in body and "arrival" not in body
        assert "profile_params" not in body.get("options", {})
        assert "vehicle_type" not in body.get("options", {})


def test_short_trip_uses_one_alternatives_request(mock_ors):
    mock_ors.directions = respond(short_alternatives())

    result = RoutingService().get_truck_routes(ORIGIN, NEARBY)

    (request,) = mock_ors.requests
    assert body_of(request)["alternative_routes"] == {"target_count": 3, "share_factor": 0.6, "weight_factor": 1.4}
    assert "preference" not in body_of(request)
    assert result.strategy == "alternatives"
    assert [route.option.label for route in result.routes] == [
        "Standard truck route",
        "Alternative route 1",
        "Alternative route 2",
    ]


def test_alternatives_refused_by_the_provider_fall_back_to_routing_options(mock_ors):
    near_options = three_options()

    def handle(request):
        if request_option(request) == "alternatives":
            return httpx.Response(400, json=ALTERNATIVES_TOO_LONG)
        return near_options(request)

    mock_ors.directions = handle

    result = RoutingService().get_truck_routes(ORIGIN, NEARBY)

    assert len(mock_ors.requests) == 4
    assert result.strategy == "options"
    assert [route.option.id for route in result.routes] == ["standard", "shortest", "avoid_highways"]


def test_three_distinct_options_are_returned_in_option_order(mock_ors):
    mock_ors.directions = three_options()

    result = RoutingService().get_truck_routes(ORIGIN, DESTINATION)

    assert result.strategy == "options"
    assert [route.option.id for route in result.routes] == ["standard", "shortest", "avoid_highways"]
    assert [route.option.label for route in result.routes] == [
        "Standard truck route",
        "Shortest distance",
        "Avoids highways",
    ]
    assert [route.distance_meters for route in result.routes] == [386_000, 391_000, 394_000]
    assert [route.duration_seconds for route in result.routes] == [16_200, 18_900, 25_400]
    assert result.duplicates_removed == 0


def test_coordinates_are_converted_from_geojson_to_latitude_first():
    (parsed,) = parse_routes_response(directions_response(recommended_feature()))
    assert parsed.coordinates[0] == CHICAGO
    assert parsed.coordinates[-1] == DETROIT


def test_segment_and_step_indices_are_kept():
    (parsed,) = parse_routes_response(directions_response(recommended_feature()))

    (segment,) = parsed.sections
    assert (segment.start_index, segment.end_index) == (0, 10)
    assert segment.distance_meters == 386_000 and segment.duration_seconds == 16_200
    assert [(span.start_index, span.end_index) for span in segment.spans] == [(0, 5), (5, 10), (10, 10)]
    assert sum(span.duration_seconds for span in segment.spans) == 16_200


def test_routes_without_steps_are_accepted():
    (parsed,) = parse_routes_response(directions_response(feature(line(CHICAGO, DETROIT), distance=1.0, duration=1.0,
                                                                   steps=False)))
    assert parsed.sections[0].spans == ()


def test_provider_warnings_are_kept_as_code_and_clean_text():
    payload = directions_response(
        feature(line(CHICAGO, DETROIT), distance=1.0, duration=1.0,
                warnings=[{"code": 1, "message": "There may be restrictions on some roads\x07"}, {"code": "x"}, "bad"])
    )
    (parsed,) = parse_routes_response(payload)
    assert parsed.notices == ((1, "There may be restrictions on some roads"),)


def test_empty_feature_list_means_no_route():
    with pytest.raises(NoRouteFound) as caught:
        parse_routes_response(directions_response())
    assert caught.value.error_details == {"reason": "no_route"}


def _first(payload):
    return payload["features"][0]


@pytest.mark.parametrize(
    "mutate",
    [
        lambda r: r.update(type="Feature"),
        lambda r: r.update(features="nope"),
        lambda r: r["features"].append("not a feature"),
        lambda r: _first(r).update(geometry={"type": "Point", "coordinates": [-87.0, 41.0]}),
        lambda r: _first(r)["geometry"].update(coordinates=[[-87.0, 41.0]]),
        lambda r: _first(r)["geometry"].update(coordinates="nope"),
        lambda r: _first(r)["geometry"]["coordinates"].append([-87.0]),
        lambda r: _first(r)["geometry"]["coordinates"].append(["-87", "41"]),
        lambda r: _first(r)["geometry"]["coordinates"].append([-87.0, 95.0]),
        lambda r: _first(r).pop("properties"),
        lambda r: _first(r)["properties"].pop("summary"),
        lambda r: _first(r)["properties"].update(summary={"distance": 10}),
        lambda r: _first(r)["properties"].update(summary={"distance": -1, "duration": 5}),
        lambda r: _first(r)["properties"].update(summary={"distance": True, "duration": 5}),
        lambda r: _first(r)["properties"].update(summary={"distance": float("nan"), "duration": 5}),
        lambda r: _first(r)["properties"].update(way_points=[0, 99]),
        lambda r: _first(r)["properties"].update(way_points=[1, 10]),
        lambda r: _first(r)["properties"].update(way_points=[0, 7, 3, 10]),
        lambda r: _first(r)["properties"].update(way_points="nope"),
        lambda r: _first(r)["properties"].update(segments=[]),
        lambda r: _first(r)["properties"].update(segments="nope"),
        lambda r: _first(r)["properties"]["segments"][0].update(distance=-5),
        lambda r: _first(r)["properties"]["segments"][0].update(steps="nope"),
        lambda r: _first(r)["properties"]["segments"][0]["steps"][0].update(way_points=[0, 99]),
        lambda r: _first(r)["properties"]["segments"][0]["steps"][0].update(way_points=[6, 5]),
        lambda r: _first(r)["properties"]["segments"][0]["steps"][1].update(way_points=[0, 10]),
        lambda r: _first(r)["properties"]["segments"][0]["steps"][0].update(way_points=[0]),
        lambda r: _first(r)["properties"]["segments"][0]["steps"][0].update(way_points=[True, 5]),
        lambda r: _first(r)["properties"]["segments"][0]["steps"][0].update(duration="5"),
    ],
)
def test_malformed_routes_are_rejected(mutate):
    payload = directions_response(recommended_feature())
    mutate(payload)
    with pytest.raises(InvalidUpstreamResponse):
        parse_routes_response(payload)


def test_geometry_size_is_bounded(monkeypatch):
    monkeypatch.setattr(ors_routing, "MAX_ROUTE_POINTS", 5)
    with pytest.raises(InvalidUpstreamResponse):
        parse_routes_response(directions_response(recommended_feature()))


def test_step_count_is_bounded(monkeypatch):
    monkeypatch.setattr(ors_routing, "MAX_ROUTE_STEPS", 2)
    with pytest.raises(InvalidUpstreamResponse):
        parse_routes_response(directions_response(recommended_feature()))


@pytest.mark.parametrize(
    ("status", "body", "reason"),
    [
        (404, NOT_ROUTABLE_ORIGIN, "origin_not_routable"),
        (404, NOT_ROUTABLE_DESTINATION, "destination_not_routable"),
        (404, error_body(2010, "Could not find routable point."), "no_route"),
        (404, ROUTE_NOT_FOUND, "no_route"),
        (400, ROUTE_TOO_LONG, "route_too_long"),
    ],
)
def test_documented_provider_errors_become_no_route_reasons(mock_ors, status, body, reason):
    mock_ors.directions = respond(body, status=status)

    with pytest.raises(NoRouteFound) as caught:
        RoutingService().get_truck_routes(ORIGIN, DESTINATION)

    assert caught.value.error_details == {"reason": reason}


def test_a_secondary_option_without_a_route_is_skipped_not_invented(mock_ors):
    mock_ors.directions = three_options(avoid_highways=json_response(ROUTE_NOT_FOUND, status=404))

    result = RoutingService().get_truck_routes(ORIGIN, DESTINATION)

    assert [route.option.id for route in result.routes] == ["standard", "shortest"]
    assert result.unavailable_options == ("avoid_highways",)


def test_no_standard_route_means_no_route_for_the_trip(mock_ors):
    mock_ors.directions = three_options(recommended=json_response(NOT_ROUTABLE_DESTINATION, status=404))

    with pytest.raises(NoRouteFound) as caught:
        RoutingService().get_truck_routes(ORIGIN, DESTINATION)

    assert caught.value.error_details == {"reason": "destination_not_routable"}


def test_exact_duplicate_routes_are_removed(mock_ors):
    mock_ors.directions = three_options(shortest=json_response(directions_response(recommended_feature())))

    result = RoutingService().get_truck_routes(ORIGIN, DESTINATION)

    assert [route.option.id for route in result.routes] == ["standard", "avoid_highways"]
    assert result.duplicates_removed == 1
    assert result.provider_route_count == 3


def test_near_identical_routes_are_removed():
    base = feature(line(CHICAGO, DETROIT, steps=40), distance=455_000.0, duration=16_200.0)
    almost = feature(line(CHICAGO, DETROIT, steps=40, bend=0.0002), distance=455_100.0, duration=16_210.0)
    different = shortest_feature()
    routes = parse_routes_response(directions_response(base, almost, different))

    distinct = remove_duplicate_routes(routes)

    assert [route.distance_meters for route in distinct] == [455_000.0, 391_000.0]


def test_routes_that_only_share_part_of_their_path_are_kept():
    shared = line(CHICAGO, DETROIT, steps=40)
    detour = shared[:21] + line(shared[20], DETROIT, steps=20, bend=0.3)[1:]
    routes = parse_routes_response(
        directions_response(
            feature(shared, distance=455_000.0, duration=16_200.0),
            feature(detour, distance=470_000.0, duration=17_000.0),
        )
    )

    assert len(remove_duplicate_routes(routes)) == 2


@pytest.mark.parametrize(
    ("outcome", "error"),
    [
        (respond({"error": "Rate limit exceeded"}, status=429), "UpstreamRateLimited"),
        (respond({"error": "Quota exceeded"}, status=403), "UpstreamRateLimited"),
        (respond({"error": "Authorization field missing"}, status=401), "ProviderAuthenticationFailed"),
        (respond(error_body(2003, "Parameter 'coordinates' has incorrect value"), status=400), "UpstreamHttpError"),
        (respond(error_body(2099, "Unknown internal error"), status=500), "UpstreamHttpError"),
        (respond({"error": "Deprecated HeiGIT API URL"}, status=410), "UpstreamHttpError"),
        (httpx.ReadTimeout("timed out"), "UpstreamTimeout"),
        (respond(content=b"not json", headers={"Content-Type": "application/json"}), "InvalidUpstreamResponse"),
    ],
)
def test_provider_failures_map_to_typed_errors(mock_ors, outcome, error):
    mock_ors.directions = outcome
    with pytest.raises(Exception) as caught:
        RoutingService().get_truck_routes(ORIGIN, DESTINATION)
    assert type(caught.value).__name__ == error


def test_credential_failures_are_not_retried(mock_ors):
    mock_ors.directions = respond({"error": "Access to this API has been disallowed"}, status=403)
    with pytest.raises(Exception):
        RoutingService().get_truck_routes(ORIGIN, NEARBY)
    assert len(mock_ors.requests) == 1


def test_routes_are_cached_per_exact_trip(mock_ors):
    mock_ors.directions = three_options()

    RoutingService().get_truck_routes(ORIGIN, DESTINATION)
    RoutingService().get_truck_routes(ORIGIN, DESTINATION)
    assert len(mock_ors.requests) == 3

    RoutingService().get_truck_routes(DESTINATION, ORIGIN)
    assert len(mock_ors.requests) == 6


def test_failures_are_not_cached(mock_ors):
    mock_ors.directions = respond({"error": "Rate limit exceeded"}, status=429)
    with pytest.raises(Exception):
        RoutingService().get_truck_routes(ORIGIN, DESTINATION)

    mock_ors.directions = three_options()
    assert len(RoutingService().get_truck_routes(ORIGIN, DESTINATION).routes) == 3


def test_no_route_is_not_cached(mock_ors):
    mock_ors.directions = by_option(alternatives=json_response(ROUTE_NOT_FOUND, status=404))
    with pytest.raises(NoRouteFound):
        RoutingService().get_truck_routes(ORIGIN, NEARBY)
    with pytest.raises(NoRouteFound):
        RoutingService().get_truck_routes(ORIGIN, NEARBY)
    assert len(mock_ors.requests) == 2
