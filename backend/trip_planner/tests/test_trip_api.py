from datetime import datetime, timedelta, timezone

import pytest

from .conftest import TEST_ORS_KEY, respond
from .ors_fixtures import (
    CHICAGO,
    DETROIT,
    directions_response,
    error_body,
    feature,
    json_response,
    line,
    recommended_feature,
    three_options,
)

URL = "/api/v1/trips/plan/"


def test_valid_trip_returns_three_routes_with_weather_and_risk(client, mock_ors, trip_payload):
    mock_ors.directions = three_options()

    response = client.post(URL, trip_payload, format="json")

    assert response.status_code == 200
    assert response["Cache-Control"] == "no-store"
    body = response.json()
    assert body["requested_route_count"] == 3
    assert body["route_count"] == 3
    assert body["weather_analysis_status"] == "complete"
    assert body["warnings"] == []
    assert body["routing"] == {
        "provider": "openrouteservice (HeiGIT)",
        "profile": "driving-hgv",
        "strategy": "options",
        "vehicle_profile": "provider_default",
        "departure_time_used_by_provider": False,
        "attribution": "© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors",
    }
    assert [r["id"] for r in body["routes"]] == ["route-1", "route-2", "route-3"]
    assert [r["label"] for r in body["routes"]] == ["Route 1", "Route 2", "Route 3"]
    assert [r["option"] for r in body["routes"]] == [
        {"id": "standard", "label": "Standard truck route"},
        {"id": "shortest", "label": "Shortest distance"},
        {"id": "avoid_highways", "label": "Avoids highways"},
    ]

    assert body["risk_analysis_status"] == "complete"
    assert body["recommendation"]["status"] == "recommended"
    assert all(route["risk_summary"]["eligible"] for route in body["routes"])

    text = response.content.decode()
    for forbidden in ("safest", "guaranteed safe", "ai-powered", "real-time"):
        assert forbidden not in text.lower()
    assert TEST_ORS_KEY not in text


def test_route_values_come_from_the_provider(client, mock_ors, trip_payload):
    mock_ors.directions = three_options()

    first = client.post(URL, trip_payload, format="json").json()["routes"][0]

    assert first["distance_meters"] == 386_000
    assert first["distance_miles"] == pytest.approx(386_000 / 1609.344, abs=0.001)
    assert first["duration_seconds"] == 16_200
    assert first["sections"][0]["timing_span_count"] == 3
    assert first["provider_notices"] == []


def test_arrival_is_departure_plus_provider_travel_time(client, mock_ors, trip_payload, future_departure):
    mock_ors.directions = three_options()

    first = client.post(URL, trip_payload, format="json").json()["routes"][0]

    departure = datetime.fromisoformat(first["departure_time"])
    arrival = datetime.fromisoformat(first["arrival_time"])
    assert first["departure_time"].endswith("Z") and first["arrival_time"].endswith("Z")
    assert departure == future_departure
    assert arrival - departure == timedelta(seconds=16_200)


def test_geometry_is_valid_geojson_in_lon_lat_order(client, mock_ors, trip_payload):
    mock_ors.directions = three_options()

    geometry = client.post(URL, trip_payload, format="json").json()["routes"][0]["geometry"]

    assert geometry["type"] == "LineString"
    assert len(geometry["coordinates"]) >= 2
    assert geometry["coordinates"][0] == [CHICAGO[1], CHICAGO[0]]
    assert geometry["coordinates"][-1] == [DETROIT[1], DETROIT[0]]
    for lon, lat in geometry["coordinates"]:
        assert -180 <= lon <= 180 and -90 <= lat <= 90


def test_trip_snapshot_echoes_validated_input_and_keeps_the_offset(client, mock_ors, trip_payload):
    mock_ors.directions = three_options()
    trip_payload["departure_time"] = "2099-12-10T08:00:00-06:00"
    trip_payload["origin"]["label"] = "  Chicago,   IL  "

    body = client.post(URL, trip_payload, format="json").json()
    trip = body["trip"]

    assert trip["departure_time"] == "2099-12-10T08:00:00-06:00"
    assert trip["departure_time_utc"] == "2099-12-10T14:00:00Z"
    assert trip["origin"]["label"] == "Chicago, IL"
    assert trip["load_weight_lbs"] == 35000
    assert trip["sampling_interval_miles"] == 25
    assert body["routes"][0]["departure_time"] == "2099-12-10T14:00:00Z"
    assert body["routes"][0]["arrival_time"] == "2099-12-10T18:30:00Z"


def test_partial_results_carry_a_structured_warning(client, mock_ors, trip_payload):
    same = json_response(directions_response(recommended_feature()))
    mock_ors.directions = three_options(shortest=same, avoid_highways=json_response(error_body(2009, "x"), status=404))

    body = client.post(URL, trip_payload, format="json").json()

    assert body["route_count"] == 1
    codes = {warning["code"]: warning for warning in body["warnings"]}
    assert codes["FEWER_ROUTES_AVAILABLE"]["details"] == {
        "requested": 3,
        "available": 1,
        "options_without_route": ["avoid_highways"],
    }
    assert codes["FEWER_ROUTES_AVAILABLE"]["message"] == "Only 1 distinct truck route was available for this trip, not 3."
    assert codes["DUPLICATE_ROUTES_REMOVED"]["details"] == {"removed": 1}


def test_provider_warnings_are_flagged(client, mock_ors, trip_payload):
    warned = feature(line(CHICAGO, DETROIT, bend=0.3), distance=391_000.0, duration=18_900.0,
                     warnings=[{"code": 1, "message": "There may be restrictions on some roads"}])
    mock_ors.directions = three_options(shortest=json_response(directions_response(warned)))

    body = client.post(URL, trip_payload, format="json").json()

    (warning,) = [w for w in body["warnings"] if w["code"] == "PROVIDER_ROUTE_NOTICES"]
    assert warning["details"] == {"route_ids": ["route-2"]}
    assert body["routes"][1]["provider_notices"] == [{"code": 1, "message": "There may be restrictions on some roads"}]


def test_no_route_found_is_422_with_a_reason(client, mock_ors, trip_payload):
    mock_ors.directions = respond(
        error_body(2010, "Could not find routable point within a radius of 350.0 meters of specified coordinate 1: x"),
        status=404,
    )

    response = client.post(URL, trip_payload, format="json")

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "NO_ROUTE_FOUND"
    assert error["details"] == {"reason": "destination_not_routable"}
    assert "radius" not in response.content.decode()


def test_cached_routes_never_carry_another_requests_trip_details(client, mock_ors, trip_payload):
    mock_ors.directions = three_options()
    client.post(URL, trip_payload, format="json")

    trip_payload["load_weight_lbs"] = 12_000
    trip_payload["sampling_interval_miles"] = 50
    trip_payload["origin"]["label"] = "Chicago (Loop)"
    trip_payload["departure_time"] = (datetime.fromisoformat(trip_payload["departure_time"]) + timedelta(hours=1)).isoformat()
    body = client.post(URL, trip_payload, format="json").json()

    assert len(mock_ors.requests) == 3
    assert body["trip"]["load_weight_lbs"] == 12_000
    assert body["trip"]["sampling_interval_miles"] == 50
    assert body["trip"]["origin"]["label"] == "Chicago (Loop)"
    assert body["routes"][0]["departure_time"] == body["trip"]["departure_time_utc"]


@pytest.mark.parametrize(
    ("change", "field"),
    [
        (lambda p: p["origin"].update(latitude=91), "origin"),
        (lambda p: p["destination"].update(longitude=-181), "destination"),
        (lambda p: p.update(load_weight_lbs=-1), "load_weight_lbs"),
        (lambda p: p.update(load_weight_lbs=True), "load_weight_lbs"),
        (lambda p: p.update(load_weight_lbs="40000"), "load_weight_lbs"),
        (lambda p: p.update(sampling_interval_miles=20), "sampling_interval_miles"),
        (lambda p: p.update(departure_time="2026-12-10 08:00"), "departure_time"),
        (lambda p: p.update(departure_time="2026-12-10T08:00:00"), "departure_time"),
        (lambda p: p.update(departure_time="2000-01-01T00:00:00Z"), "departure_time"),
        (lambda p: p.update(destination=dict(p["origin"])), "destination"),
        (lambda p: p.update(distance_meters=1), "distance_meters"),
        (lambda p: p.update(routes=[]), "routes"),
    ],
)
def test_invalid_trips_never_reach_the_provider(client, mock_ors, trip_payload, change, field):
    change(trip_payload)

    response = client.post(URL, trip_payload, format="json")

    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert field in error["details"]
    assert mock_ors.requests == []


def test_zero_load_is_legitimate(client, mock_ors, trip_payload):
    mock_ors.directions = three_options()
    trip_payload["load_weight_lbs"] = 0
    assert client.post(URL, trip_payload, format="json").status_code == 200


def test_trip_planning_is_rate_limited(client, mock_ors, trip_payload, settings):
    settings.API_THROTTLE_RATES = {**settings.API_THROTTLE_RATES, "trip_planning": "2/min"}
    mock_ors.directions = three_options()

    statuses = [client.post(URL, trip_payload, format="json").status_code for _ in range(3)]

    assert statuses == [200, 200, 429]


def test_provider_failure_is_safe(client, mock_ors, trip_payload):
    mock_ors.directions = respond(error_body(2099, f"Authorization={TEST_ORS_KEY} stack trace"), status=500)

    response = client.post(URL, trip_payload, format="json")

    assert response.status_code == 502
    text = response.content.decode()
    assert response.json()["error"]["code"] == "UPSTREAM_ERROR"
    assert TEST_ORS_KEY not in text and "stack" not in text


CHECKPOINTS_URL = "/api/v1/trips/checkpoints/"


def _plan(client, mock_ors, trip_payload):
    mock_ors.directions = three_options()
    response = client.post(URL, trip_payload, format="json")
    assert response.status_code == 200
    return response.json()


def test_every_route_carries_checkpoints_at_the_requested_interval(client, mock_ors, trip_payload):
    body = _plan(client, mock_ors, trip_payload)

    for route in body["routes"]:
        assert route["checkpoint_analysis_status"] == "complete"
        assert route["checkpoint_analysis_error"] is None
        assert route["sampling_interval_miles"] == 25
        assert route["weather_analysis_status"] == "complete"
        assert route["eta_calculation_method"] == "step_based"
        assert route["distance_calculation_method"] == "provider_steps"
        checkpoints = route["checkpoints"]
        assert route["checkpoint_count"] == len(checkpoints)
        assert [cp["type"] for cp in checkpoints] == ["origin"] + ["intermediate"] * (len(checkpoints) - 2) + [
            "destination"]
        assert [cp["id"] for cp in checkpoints] == [f"{route['id']}-cp-{i}" for i in range(len(checkpoints))]
        assert {cp["route_id"] for cp in checkpoints} == {route["id"]}
        assert {cp["weather_status"] for cp in checkpoints} == {"available"}
        assert checkpoints[0]["eta"] == route["departure_time"]
        assert checkpoints[-1]["eta"] == route["arrival_time"] == route["estimated_arrival_time"]
        assert checkpoints[-1]["distance_from_start_meters"] == route["distance_meters"]
        for cp in checkpoints[1:-1]:
            assert cp["distance_from_start_miles"] == pytest.approx(25 * cp["index"], abs=0.001)
        assert all(cp["eta"].endswith("Z") for cp in checkpoints)


def test_checkpoint_count_follows_the_route_distance(client, mock_ors, trip_payload):
    first = _plan(client, mock_ors, trip_payload)["routes"][0]
    assert first["checkpoint_count"] == 11
    assert first["checkpoints"][0]["latitude"] == CHICAGO[0]
    assert first["checkpoints"][0]["longitude"] == CHICAGO[1]
    assert (first["checkpoints"][-1]["latitude"], first["checkpoints"][-1]["longitude"]) == DETROIT


def test_checkpoint_intervals_connect_consecutive_checkpoints(client, mock_ors, trip_payload):
    route = _plan(client, mock_ors, trip_payload)["routes"][0]
    checkpoints, intervals = route["checkpoints"], route["checkpoint_intervals"]

    assert len(intervals) == len(checkpoints) - 1
    for interval, start, end in zip(intervals, checkpoints, checkpoints[1:]):
        assert interval["from_checkpoint_id"] == start["id"]
        assert interval["to_checkpoint_id"] == end["id"]
        assert interval["distance_meters"] > 0
    assert sum(i["distance_meters"] for i in intervals) == pytest.approx(route["distance_meters"], abs=0.01)
    assert intervals[0]["distance_miles"] == pytest.approx(25, abs=0.001)


def test_checkpoint_etas_follow_the_provider_step_durations(client, mock_ors, trip_payload, future_departure):
    route = _plan(client, mock_ors, trip_payload)["routes"][0]
    seconds_per_meter = 16_200 / 386_000
    for cp in route["checkpoints"]:
        expected = future_departure + timedelta(seconds=round(cp["distance_from_start_meters"] * seconds_per_meter))
        assert datetime.fromisoformat(cp["eta"]) == expected
        assert cp["elapsed_seconds"] == pytest.approx(cp["distance_from_start_meters"] * seconds_per_meter, abs=0.1)


def test_a_route_that_cannot_be_analyzed_keeps_its_route_data_and_the_others_their_checkpoints(
    client, mock_ors, trip_payload
):
    corrupt = feature(line(CHICAGO, DETROIT, bend=0.3), distance=600_000.0, duration=18_900.0)
    mock_ors.directions = three_options(shortest=json_response(directions_response(corrupt)))

    body = client.post(URL, trip_payload, format="json").json()

    broken = body["routes"][1]
    assert broken["checkpoint_analysis_status"] == "failed"
    assert broken["checkpoint_analysis_error"]["code"] == "GEOMETRY_DISTANCE_MISMATCH"
    assert broken["checkpoints"] == [] and broken["checkpoint_intervals"] == []
    assert broken["checkpoint_count"] is None and broken["estimated_arrival_time"] is None
    assert broken["distance_meters"] == 600_000.0 and broken["geometry"]["coordinates"]
    assert [r["checkpoint_analysis_status"] for r in body["routes"]] == ["complete", "failed", "complete"]
    (warning,) = [w for w in body["warnings"] if w["code"] == "CHECKPOINT_ANALYSIS_FAILED"]
    assert warning["details"] == {"route_ids": ["route-2"]}


def test_plan_returns_an_opaque_expiring_route_set(client, mock_ors, trip_payload):
    route_set = _plan(client, mock_ors, trip_payload)["route_set"]

    assert len(route_set["id"]) == 32
    assert set(route_set["id"]) <= set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
    expires = datetime.fromisoformat(route_set["expires_at"])
    assert timedelta(minutes=29) < expires - datetime.now(expires.tzinfo) <= timedelta(minutes=30)


def test_too_large_route_sets_are_not_stored(client, mock_ors, trip_payload, monkeypatch):
    monkeypatch.setattr("trip_planner.services.route_store.MAX_STORED_ROUTE_POINTS", 10)
    body = _plan(client, mock_ors, trip_payload)
    assert body["route_set"] is None
    assert body["routes"][0]["checkpoint_count"] == 11


@pytest.mark.parametrize(("interval", "count"), [(10, 25), (25, 11), (50, 6)])
def test_recalculation_changes_the_interval_without_a_routing_request(
    client, mock_ors, trip_payload, interval, count
):
    plan = _plan(client, mock_ors, trip_payload)
    requests_before = len(mock_ors.requests)

    response = client.post(
        CHECKPOINTS_URL, {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": interval}, format="json"
    )

    assert response.status_code == 200
    assert response["Cache-Control"] == "no-store"
    assert len(mock_ors.requests) == requests_before
    body = response.json()
    assert body["sampling_interval_miles"] == interval
    assert body["departure_time_utc"] == plan["trip"]["departure_time_utc"]
    assert body["weather_analysis_status"] == "complete"
    assert [r["id"] for r in body["routes"]] == ["route-1", "route-2", "route-3"]
    first = body["routes"][0]
    assert first["checkpoint_count"] == count
    assert first["sampling_interval_miles"] == interval
    assert first["checkpoints"][-1]["eta"] == plan["routes"][0]["arrival_time"]
    if interval == 25:
        assert first["checkpoints"] == plan["routes"][0]["checkpoints"]


def test_recalculation_with_a_new_departure_shifts_every_eta(client, mock_ors, trip_payload, future_departure):
    plan = _plan(client, mock_ors, trip_payload)
    later = future_departure + timedelta(hours=26, minutes=15)

    body = client.post(
        CHECKPOINTS_URL,
        {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": 25,
         "departure_time": later.astimezone(timezone(timedelta(hours=-6))).isoformat()},
        format="json",
    ).json()

    assert body["departure_time_utc"] == later.isoformat().replace("+00:00", "Z")
    for old, new in zip(plan["routes"][0]["checkpoints"], body["routes"][0]["checkpoints"]):
        assert datetime.fromisoformat(new["eta"]) - datetime.fromisoformat(old["eta"]) == timedelta(hours=26, minutes=15)
        assert new["elapsed_seconds"] == old["elapsed_seconds"]


def test_recalculation_keeps_failed_routes_failed(client, mock_ors, trip_payload):
    corrupt = feature(line(CHICAGO, DETROIT, bend=0.3), distance=600_000.0, duration=18_900.0)
    mock_ors.directions = three_options(shortest=json_response(directions_response(corrupt)))
    plan = client.post(URL, trip_payload, format="json").json()

    body = client.post(
        CHECKPOINTS_URL, {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": 10}, format="json"
    ).json()

    assert [r["checkpoint_analysis_status"] for r in body["routes"]] == ["complete", "failed", "complete"]
    assert body["routes"][1]["checkpoint_analysis_error"]["code"] == "GEOMETRY_DISTANCE_MISMATCH"


def test_expired_route_set_is_410_with_an_envelope(client, mock_ors, trip_payload):
    from django.core.cache import caches

    plan = _plan(client, mock_ors, trip_payload)
    caches["route_results"].clear()

    response = client.post(
        CHECKPOINTS_URL, {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": 10}, format="json"
    )

    assert response.status_code == 410
    error = response.json()["error"]
    assert error["code"] == "ROUTE_DATA_EXPIRED"
    assert error["request_id"] == response["X-Request-ID"]
    assert plan["route_set"]["id"] not in response.content.decode()


def test_unknown_route_set_is_410(client):
    response = client.post(CHECKPOINTS_URL, {"route_set_id": "A" * 32, "sampling_interval_miles": 10}, format="json")
    assert response.status_code == 410
    assert response.json()["error"]["code"] == "ROUTE_DATA_EXPIRED"


@pytest.mark.parametrize(
    ("payload", "field"),
    [
        ({"route_set_id": "short", "sampling_interval_miles": 10}, "route_set_id"),
        ({"route_set_id": "A" * 31 + "!", "sampling_interval_miles": 10}, "route_set_id"),
        ({"route_set_id": "../../etc/passwd" + "A" * 16, "sampling_interval_miles": 10}, "route_set_id"),
        ({"route_set_id": 12345, "sampling_interval_miles": 10}, "route_set_id"),
        ({"sampling_interval_miles": 10}, "route_set_id"),
        ({"route_set_id": "A" * 32}, "sampling_interval_miles"),
        ({"route_set_id": "A" * 32, "sampling_interval_miles": 20}, "sampling_interval_miles"),
        ({"route_set_id": "A" * 32, "sampling_interval_miles": "10"}, "sampling_interval_miles"),
        ({"route_set_id": "A" * 32, "sampling_interval_miles": True}, "sampling_interval_miles"),
        ({"route_set_id": "A" * 32, "sampling_interval_miles": 10, "departure_time": "2000-01-01T00:00:00Z"},
         "departure_time"),
        ({"route_set_id": "A" * 32, "sampling_interval_miles": 10, "departure_time": "2099-01-01T00:00:00"},
         "departure_time"),
        ({"route_set_id": "A" * 32, "sampling_interval_miles": 10, "geometry": [[0, 0]]}, "geometry"),
        ({"route_set_id": "A" * 32, "sampling_interval_miles": 10, "duration_seconds": 1}, "duration_seconds"),
    ],
)
def test_invalid_recalculation_requests_are_rejected(client, payload, field):
    response = client.post(CHECKPOINTS_URL, payload, format="json")

    assert response.status_code == 400
    error = response.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert field in error["details"]
    if isinstance(payload.get("route_set_id"), str):
        assert payload["route_set_id"] not in response.content.decode()


def test_recalculation_only_accepts_post(client):
    assert client.get(CHECKPOINTS_URL).status_code == 405


def test_recalculation_has_its_own_throttle_scope(client, mock_ors, trip_payload, settings):
    plan = _plan(client, mock_ors, trip_payload)
    settings.API_THROTTLE_RATES = {**settings.API_THROTTLE_RATES, "checkpoints": "2/minute"}
    payload = {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": 10}

    statuses = [client.post(CHECKPOINTS_URL, payload, format="json").status_code for _ in range(3)]

    assert statuses == [200, 200, 429]
    assert client.post(URL, trip_payload, format="json").status_code == 200


def test_checkpoint_responses_never_contain_the_provider_key(client, mock_ors, trip_payload):
    plan = _plan(client, mock_ors, trip_payload)
    response = client.post(
        CHECKPOINTS_URL, {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": 10}, format="json"
    )
    assert TEST_ORS_KEY not in response.content.decode()


def test_checkpoint_logs_never_contain_coordinates(client, mock_ors, trip_payload, caplog):
    corrupt = feature(line(CHICAGO, DETROIT, bend=0.3), distance=600_000.0, duration=18_900.0)
    mock_ors.directions = three_options(shortest=json_response(directions_response(corrupt)))
    with caplog.at_level("DEBUG"):
        client.post(URL, trip_payload, format="json")
    text = caplog.text
    assert "route-2" in text and "GEOMETRY_DISTANCE_MISMATCH" in text
    for value in ("41.87", "-87.62", "42.33", "-83.04"):
        assert value not in text


def test_a_failing_route_store_leaves_the_plan_complete(client, mock_ors, trip_payload, monkeypatch):
    from trip_planner.services import route_store

    class Broken:
        def set(self, *args, **kwargs):
            raise OSError("disk full")

    monkeypatch.setattr(route_store, "caches", {route_store.CACHE_ALIAS: Broken()})
    body = _plan(client, mock_ors, trip_payload)
    assert body["route_set"] is None
    assert all(route["checkpoint_analysis_status"] == "complete" for route in body["routes"])


def test_route_sets_survive_the_production_file_cache(client, mock_ors, trip_payload, settings, tmp_path):
    settings.CACHES = {
        **settings.CACHES,
        "route_results": {
            "BACKEND": "django.core.cache.backends.filebased.FileBasedCache",
            "LOCATION": str(tmp_path),
            "OPTIONS": {"MAX_ENTRIES": 64},
        },
    }
    plan = _plan(client, mock_ors, trip_payload)
    assert any(tmp_path.iterdir())

    body = client.post(
        CHECKPOINTS_URL, {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": 10}, format="json"
    ).json()

    assert body["routes"][0]["checkpoint_count"] == 25


import httpx  # noqa: E402

from trip_planner.services.weather_matching_service import floor_hour  # noqa: E402
from trip_planner.services.weather_service import parse_eta  # noqa: E402

from .weather_fixtures import request_locations  # noqa: E402


def _traceable(latitude, longitude, hour):
    return {"wind_speed_10m": latitude, "rain": float(hour.hour), "showers": 0.5, "snowfall": 0.1, "weather_code": 61}


def test_every_checkpoint_gets_weather_for_its_own_location_and_eta(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = _traceable
    body = _plan(client, mock_ors, trip_payload)

    assert body["weather_analysis_status"] == "complete"
    assert body["weather"]["provider"] == "Open-Meteo"
    assert body["weather"]["attribution"] == "Weather data by Open-Meteo.com"
    for route in body["routes"]:
        for cp in route["checkpoints"]:
            weather = cp["weather"]
            assert cp["weather_status"] == weather["status"] == "available"
            assert weather["checkpoint_eta"] == cp["eta"]
            assert weather["requested_location"] == {"latitude": cp["latitude"], "longitude": cp["longitude"]}
            assert weather["wind_speed_mph"] == pytest.approx(cp["latitude"], abs=1e-9)
            interval_end = floor_hour(parse_eta(cp["eta"])) + timedelta(hours=1)
            assert weather["precipitation_interval_end"] == interval_end.strftime("%Y-%m-%dT%H:%M:%SZ")
            assert weather["rain_rate_in_per_hour"] == pytest.approx((interval_end.hour + 0.5) / 25.4, abs=1e-12)
            assert weather["snowfall_rate_in_per_hour"] == pytest.approx(0.1 / 2.54, abs=1e-12)
            assert weather["weather_code"] == 61


def test_route_weather_coverage_and_summary(client, mock_ors, mock_weather, trip_payload):
    mock_weather.weather = _traceable
    route = _plan(client, mock_ors, trip_payload)["routes"][0]
    total = route["checkpoint_count"]
    assert route["weather_coverage"]["total_checkpoints"] == total
    assert route["weather_coverage"]["fully_evaluated"] == total
    assert route["weather_coverage"]["coverage_percent"] == 100.0
    northmost = max(route["checkpoints"], key=lambda cp: cp["latitude"])
    assert route["weather_summary"]["max_wind_speed_mph"]["checkpoint_id"] == northmost["id"]
    assert route["weather_summary"]["complete_coverage"] is True


def test_weather_requests_are_batched_deduplicated_and_carry_no_trip_details(
    client, mock_ors, mock_weather, trip_payload
):
    body = _plan(client, mock_ors, trip_payload)
    unique = {(cp["latitude"], cp["longitude"]) for route in body["routes"] for cp in route["checkpoints"]}
    total = sum(route["checkpoint_count"] for route in body["routes"])

    assert mock_weather.location_count == len(unique) < total
    assert len(mock_weather.requests) == 1
    for request in mock_weather.requests:
        query = request_locations(request)[2]
        assert set(query) == {"latitude", "longitude", "hourly", "wind_speed_unit", "precipitation_unit",
                              "timezone", "start_hour", "end_hour"}
        assert "Authorization" not in request.headers
        text = str(request.url)
        assert "35000" not in text and "Chicago" not in text and TEST_ORS_KEY not in text


def test_weather_provider_failure_keeps_routes_and_explains(client, mock_ors, mock_weather, trip_payload):
    mock_weather.handler = httpx.ConnectError("down")
    body = _plan(client, mock_ors, trip_payload)

    assert body["route_count"] == 3
    assert body["weather_analysis_status"] == "unavailable"
    for route in body["routes"]:
        assert route["geometry"]["coordinates"]
        assert route["weather_analysis_status"] == "unavailable"
        assert {cp["weather_status"] for cp in route["checkpoints"]} == {"provider_error"}
        assert all(cp["weather"]["wind_speed_mph"] is None for cp in route["checkpoints"])
    codes = {warning["code"] for warning in body["warnings"]}
    assert {"WEATHER_INCOMPLETE", "WEATHER_PROVIDER_ERROR"} <= codes


def test_departure_beyond_the_forecast_horizon(client, mock_ors, mock_weather, trip_payload):
    trip_payload["departure_time"] = (datetime.now(timezone.utc) + timedelta(days=20)).isoformat()
    body = _plan(client, mock_ors, trip_payload)

    assert mock_weather.requests == []
    assert body["weather_analysis_status"] == "unavailable"
    statuses = {cp["weather_status"] for route in body["routes"] for cp in route["checkpoints"]}
    assert statuses == {"outside_forecast_range"}
    warning = next(w for w in body["warnings"] if w["code"] == "WEATHER_OUTSIDE_FORECAST_RANGE")
    assert warning["message"] == "Weather forecasts are not available for the entire trip at the selected departure time."
    assert warning["details"]["forecast_horizon_end"] == body["weather"]["forecast_horizon_end"]


def test_partial_provider_coverage_is_partial(client, mock_ors, mock_weather, trip_payload, future_departure):
    mock_weather.last_available_hour = floor_hour(future_departure) + timedelta(hours=2)
    route = _plan(client, mock_ors, trip_payload)["routes"][0]
    statuses = [cp["weather_status"] for cp in route["checkpoints"]]
    assert statuses[0] == "available" and statuses[-1] == "outside_forecast_range"
    assert route["weather_analysis_status"] == "partial"
    assert 0 < route["weather_coverage"]["coverage_percent"] < 100


def test_retrying_weather_reuses_the_route_set_without_routing(client, mock_ors, mock_weather, trip_payload):
    mock_weather.handler = httpx.ConnectError("down")
    plan = _plan(client, mock_ors, trip_payload)
    assert plan["weather_analysis_status"] == "unavailable"
    routing_before = len(mock_ors.requests)

    mock_weather.handler = None
    response = client.post(
        CHECKPOINTS_URL, {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": 25}, format="json"
    )
    assert response.status_code == 200
    body = response.json()
    assert len(mock_ors.requests) == routing_before
    assert body["weather_analysis_status"] == "complete"
    assert body["warnings"] == []
    assert body["weather"]["attribution"] == "Weather data by Open-Meteo.com"
    assert [cp["id"] for cp in body["routes"][0]["checkpoints"]] == [cp["id"] for cp in plan["routes"][0]["checkpoints"]]


def test_interval_change_fetches_weather_only_for_new_locations(client, mock_ors, mock_weather, trip_payload):
    plan = _plan(client, mock_ors, trip_payload)
    known = {(cp["latitude"], cp["longitude"]) for route in plan["routes"] for cp in route["checkpoints"]}
    mock_weather.requests.clear()

    body = client.post(
        CHECKPOINTS_URL, {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": 50}, format="json"
    ).json()
    fifty = {(cp["latitude"], cp["longitude"]) for route in body["routes"] for cp in route["checkpoints"]}
    assert fifty <= known
    assert mock_weather.requests == []
    assert body["weather_analysis_status"] == "complete"


def test_departure_change_rematches_weather_to_the_new_etas(client, mock_ors, mock_weather, trip_payload, future_departure):
    mock_weather.weather = _traceable
    plan = _plan(client, mock_ors, trip_payload)
    later = future_departure + timedelta(hours=1)
    body = client.post(
        CHECKPOINTS_URL,
        {"route_set_id": plan["route_set"]["id"], "sampling_interval_miles": 25,
         "departure_time": later.isoformat().replace("+00:00", "Z")},
        format="json",
    ).json()
    before, after = plan["routes"][0]["checkpoints"][1], body["routes"][0]["checkpoints"][1]
    assert after["weather"]["checkpoint_eta"] == after["eta"] != before["eta"]
    assert after["weather"]["precipitation_interval_end"] != before["weather"]["precipitation_interval_end"]
    assert len(mock_ors.requests) == 3


def test_load_weight_change_reuses_routes_and_forecasts(client, mock_ors, mock_weather, trip_payload):
    _plan(client, mock_ors, trip_payload)
    routing, weather = len(mock_ors.requests), len(mock_weather.requests)
    trip_payload["load_weight_lbs"] = 42000
    response = client.post(URL, trip_payload, format="json")
    assert response.status_code == 200
    assert len(mock_ors.requests) == routing
    assert len(mock_weather.requests) == weather


def test_weather_usage_limit_is_reported_not_hidden(client, mock_ors, mock_weather, trip_payload, settings):
    settings.WEATHER_BUDGET_PER_MINUTE = 1
    body = _plan(client, mock_ors, trip_payload)
    assert mock_weather.requests == []
    assert body["weather_analysis_status"] == "unavailable"
    assert any(w["code"] == "WEATHER_USAGE_LIMIT_REACHED" for w in body["warnings"])
    cp = body["routes"][0]["checkpoints"][0]
    assert cp["weather_status"] == "unavailable" and cp["weather"]["error_code"] == "WEATHER_USAGE_LIMIT_REACHED"


def test_failed_route_analysis_has_no_weather(client, mock_ors, trip_payload):
    corrupt = feature(line(CHICAGO, DETROIT, bend=0.3), distance=600_000.0, duration=18_900.0)
    mock_ors.directions = three_options(shortest=json_response(directions_response(corrupt)))
    body = client.post(URL, trip_payload, format="json").json()
    failed = body["routes"][1]
    assert failed["checkpoint_analysis_status"] == "failed"
    assert failed["weather_analysis_status"] == "unavailable"
    assert failed["weather_coverage"] is None and failed["weather_summary"] is None
    assert body["routes"][0]["weather_analysis_status"] == "complete"
