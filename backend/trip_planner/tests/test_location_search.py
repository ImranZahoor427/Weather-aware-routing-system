import json

import httpx
import pytest

from trip_planner.domain import GeocodedLocation
from trip_planner.services.location_ranking import LocationRanker, classify, normalize_name

from .conftest import respond
from .ors_fixtures import error_body, geocode_feature, geocode_response
from .test_road_matching import JOMSOM, KAGBENI, ROUTE_NOT_FOUND, nepal_payload, not_matched, place

URL = "/api/v1/geocoding/search/"
PLAN_URL = "/api/v1/trips/plan/"


def venue(label, lat, lon, gid):
    return geocode_feature(label, lat, lon, gid=f"openstreetmap:venue:{gid}", layer="venue", region_a="WY")


CLARK_AUTOCOMPLETE = geocode_response(
    venue("Clark Dam, Crook County, WY, USA", 44.219979, -104.320469, 1),
    venue("Clark Mine, Sweetwater County, WY, USA", 41.781074, -108.995952, 2),
    venue("Clark Butte, Bondurant, WY, USA", 43.160492, -110.380179, 3),
    venue("Clark School, Powell, WY, USA", 44.75389, -108.757409, 4),
    geocode_feature("Clark Street, Thermopolis, WY, USA", 43.642762, -108.212126, gid="openstreetmap:street:5",
                    layer="street", region="Wyoming", region_a="WY"),
)
CLARK_TOWN = geocode_feature("Clark, WY, USA", 44.89939, -109.15098, gid="whosonfirst:locality:101",
                             region="Wyoming", region_a="WY")
SAINT_MARY_AUTOCOMPLETE = geocode_response(
    venue("Saint Mary Lake, Glacier County, MT, USA", 48.690034, -113.538248, 11),
    venue("St. Mary River, Glacier County, MT, USA", 48.737382, -113.451108, 12),
    venue("Saint Mary Lodge, Glacier County, MT, USA", 48.742764, -113.430355, 13),
    geocode_feature("Saint Mary, MT, USA", 48.74387, -113.42955, gid="whosonfirst:locality:102", region="Montana",
                    region_a="MT"),
)
LARAMIE_AUTOCOMPLETE = geocode_response(
    geocode_feature("Laramie County, WY, USA", 41.27768, -104.689648, gid="whosonfirst:county:103", layer="county",
                    region="Wyoming", region_a="WY"),
    geocode_feature("Laramie, WY, USA", 41.313704, -105.602581, gid="whosonfirst:locality:104", region="Wyoming",
                    region_a="WY"),
    geocode_feature("City of Laramie, WY, USA", 41.30949, -105.60963, gid="geonames:localadmin:105",
                    layer="localadmin", region="Wyoming", region_a="WY"),
)


def by_path(autocomplete, search=None):
    def handle(request):
        if request.url.path.endswith("/search"):
            return search(request) if callable(search) else httpx.Response(200, json=search or geocode_response())
        return httpx.Response(200, json=autocomplete)

    return handle


def labels(response):
    return [item["label"] for item in response.json()["results"]]


def paths(mock_ors):
    return [request.url.path.rsplit("/", 1)[-1] for request in mock_ors.requests]


def test_town_is_found_with_one_place_search_when_autocomplete_lists_only_features(client, mock_ors):
    mock_ors.geocode = by_path(CLARK_AUTOCOMPLETE, geocode_response(CLARK_TOWN))

    response = client.get(URL, {"q": "Clark, Wyoming"})

    assert response.status_code == 200
    results = response.json()["results"]
    assert results[0]["label"] == "Clark, WY, USA"
    assert (results[0]["kind"], results[0]["place_type"]) == ("settlement", "Settlement")
    assert paths(mock_ors) == ["autocomplete", "search"]
    dam = next(item for item in results if item["label"].startswith("Clark Dam"))
    assert (dam["kind"], dam["place_type"]) == ("feature", "Dam")
    assert results.index(dam) > results.index(next(item for item in results if item["kind"] == "street"))


def test_place_search_is_skipped_when_the_town_is_already_listed(client, mock_ors):
    mock_ors.geocode = by_path(SAINT_MARY_AUTOCOMPLETE)

    response = client.get(URL, {"q": "Saint Mary, Montana"})

    assert labels(response)[0] == "Saint Mary, MT, USA"
    assert paths(mock_ors) == ["autocomplete"]
    kinds = {item["label"]: (item["kind"], item["place_type"]) for item in response.json()["results"]}
    assert kinds["Saint Mary Lake, Glacier County, MT, USA"] == ("feature", "Lake")
    assert kinds["St. Mary River, Glacier County, MT, USA"] == ("feature", "River")
    assert kinds["Saint Mary Lodge, Glacier County, MT, USA"] == ("place", "Place")


@pytest.mark.parametrize("query", ["St. Mary, Montana", "St Mary, MT", "saint mary, montana"])
def test_saint_and_state_abbreviations_match_the_same_town(client, mock_ors, query):
    mock_ors.geocode = by_path(SAINT_MARY_AUTOCOMPLETE)

    assert labels(client.get(URL, {"q": query}))[0] == "Saint Mary, MT, USA"


@pytest.mark.parametrize("query", ["Laramie", "Laramie, Wyoming", "Laramie, WY"])
def test_city_is_listed_before_its_county(client, mock_ors, query):
    mock_ors.geocode = by_path(LARAMIE_AUTOCOMPLETE)

    response = client.get(URL, {"q": query})

    assert labels(response) == ["Laramie, WY, USA", "City of Laramie, WY, USA", "Laramie County, WY, USA"]
    assert response.json()["results"][-1]["kind"] == "region"
    assert paths(mock_ors) == ["autocomplete"]


def test_a_feature_the_user_names_exactly_is_still_offered_and_labelled(client, mock_ors):
    mock_ors.geocode = by_path(SAINT_MARY_AUTOCOMPLETE)

    results = client.get(URL, {"q": "Saint Mary Lake"}).json()["results"]

    assert results[0]["label"] == "Saint Mary Lake, Glacier County, MT, USA"
    assert (results[0]["kind"], results[0]["place_type"]) == ("feature", "Lake")


def test_a_failed_place_search_keeps_the_autocomplete_results(client, mock_ors):
    mock_ors.geocode = by_path(CLARK_AUTOCOMPLETE, lambda request: httpx.Response(429, json=error_body(429, "Quota")))

    response = client.get(URL, {"q": "Clark, Wyoming"})

    assert response.status_code == 200
    assert labels(response)[0] == "Clark Street, Thermopolis, WY, USA"
    assert len(response.json()["results"]) == 5


def test_place_search_only_adds_towns_and_is_cached(client, mock_ors):
    found = geocode_response(
        geocode_feature("Clark County, NV, USA", 36.2, -115.0, gid="whosonfirst:county:9", layer="county"), CLARK_TOWN
    )
    mock_ors.geocode = by_path(CLARK_AUTOCOMPLETE, found)

    first = client.get(URL, {"q": "Clark, Wyoming"})
    second = client.get(URL, {"q": "clark, wyoming"})

    assert "Clark County, NV, USA" not in labels(first)
    assert labels(second)[0] == "Clark, WY, USA"
    assert paths(mock_ors) == ["autocomplete", "search"]


def test_businesses_and_airports_stay_available(client, mock_ors):
    mock_ors.geocode = respond(
        geocode_response(
            geocode_feature("Cheyenne, WY, USA", 41.138437, -104.812406, gid="whosonfirst:locality:1"),
            venue("Cheyenne Regional Airport, Cheyenne, WY, USA", 41.155, -104.811, 2),
            venue("Cheyenne Cardiology, Cheyenne, WY, USA", 41.140579, -104.815424, 3),
        )
    )

    response = client.get(URL, {"q": "Cheyenne Card"})

    assert labels(response)[0] == "Cheyenne Cardiology, Cheyenne, WY, USA"
    assert {item["kind"] for item in response.json()["results"]} == {"settlement", "place"}


def test_coordinates_are_read_in_longitude_latitude_order(client, mock_ors):
    mock_ors.geocode = respond(geocode_response(CLARK_TOWN))

    (result,) = client.get(URL, {"q": "Clark"}).json()["results"]

    assert (result["latitude"], result["longitude"]) == (44.89939, -109.15098)


@pytest.mark.parametrize(
    ("name", "normalized"),
    [("St. Mary", "saint mary"), ("Ft Collins", "fort collins"), ("City of Laramie", "laramie"), ("Zürich", "zurich")],
)
def test_names_are_normalized_for_comparison(name, normalized):
    assert normalize_name(name) == normalized


@pytest.mark.parametrize(
    ("label", "layer", "kind", "place_type"),
    [
        ("Clark Dam, WY, USA", "venue", "feature", "Dam"),
        ("Lake Tahoe, CA, USA", "venue", "feature", "Lake"),
        ("Mount Rushmore, SD, USA", "venue", "feature", "Mountain"),
        ("Denver International Airport, CO, USA", "venue", "place", "Place"),
        ("Sysco Warehouse, Denver, CO, USA", "venue", "place", "Place"),
        ("Glacier Park Lodge, MT, USA", "venue", "place", "Place"),
        ("Wyoming, USA", "region", "region", "State or region"),
        ("80202, CO, USA", "postalcode", "settlement", "Postal code"),
        ("1600 Main St, Cheyenne, WY, USA", "address", "address", "Address"),
    ],
)
def test_results_are_classified_from_their_layer_and_name(label, layer, kind, place_type):
    location = GeocodedLocation(id="x", label=label, latitude=1.0, longitude=1.0, result_type=layer)
    assert (classify(location).kind, classify(location).place_type) == (kind, place_type)


def test_matching_region_ranks_ahead_of_another_state():
    places = [
        GeocodedLocation(id="1", label="Clark, NJ, USA", latitude=40.6, longitude=-74.3, result_type="locality",
                         name="Clark", region="New Jersey", region_code="NJ"),
        GeocodedLocation(id="2", label="Clark, WY, USA", latitude=44.9, longitude=-109.2, result_type="locality",
                         name="Clark", region="Wyoming", region_code="WY"),
    ]
    assert [item.id for item in LocationRanker("Clark, WY").rank(places)] == ["2", "1"]
    assert [item.id for item in LocationRanker("Clark, Wyo").rank(places)] == ["2", "1"]


def test_a_city_found_by_its_local_name_is_not_pushed_below_towns_that_only_start_with_it():
    def town(gid, label, name, layer="locality"):
        return GeocodedLocation(id=gid, label=label, latitude=48.1, longitude=11.6, result_type=layer, name=name)

    munich = [
        town("1", "Kreisfreie Stadt München, BY, Germany", "Kreisfreie Stadt München", layer="county"),
        town("2", "Munich, BY, Germany", "Munich"),
        town("3", "Münchenstein, BL, Switzerland", "Münchenstein"),
        town("4", "Münchenbuchsee, BE, Switzerland", "Münchenbuchsee"),
    ]
    assert [item.id for item in LocationRanker("München").rank(munich)] == ["2", "3", "4", "1"]

    vienna = [town("1", "Vienna, Austria", "Vienna"), town("2", "Wiener Neustadt, NO, Austria", "Wiener Neustadt")]
    assert [item.id for item in LocationRanker("Wien").rank(vienna)] == ["1", "2"]


@pytest.mark.parametrize(
    ("kind", "message"),
    [
        ("feature", "This destination is a geographical feature with no truck road nearby. Select a nearby town or road."),
        ("region", "This destination is a broad area such as a county or state. Select a town, street or address in it."),
    ],
)
def test_unmatched_feature_or_region_explains_why(client, mock_ors, trip_payload, kind, message):
    mock_ors.directions = lambda request: not_matched(1, 350)
    payload = nepal_payload(trip_payload)
    payload["destination"] = {**place("Somewhere, Nepal", KAGBENI, "venue"), "kind": kind}

    response = client.post(PLAN_URL, payload, format="json")

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["message"] == message
    assert error["details"] == {"reason": "destination_not_routable", "location_kind": kind}


def test_unknown_location_kind_is_rejected(client, mock_ors, trip_payload):
    payload = nepal_payload(trip_payload)
    payload["origin"] = {**place("Jomsom, Nepal", JOMSOM, "locality"), "kind": "lake<script>"}

    response = client.post(PLAN_URL, payload, format="json")

    assert response.status_code == 400
    assert "kind" in response.json()["error"]["details"]["origin"]
    assert mock_ors.requests == []


def test_a_genuine_truck_restriction_at_a_feature_is_explained_and_not_bypassed(client, mock_ors, trip_payload):
    def handle(request):
        radiuses = json.loads(request.content).get("radiuses", [350, 350])
        if radiuses[1] < 1000:
            return not_matched(1, radiuses[1])
        return httpx.Response(404, json=ROUTE_NOT_FOUND)

    mock_ors.directions = handle
    payload = nepal_payload(trip_payload)
    payload["destination"] = {**place("Saint Mary Lake, MT, USA", KAGBENI, "venue"), "kind": "feature"}

    response = client.post(PLAN_URL, payload, format="json")

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["details"] == {"reason": "no_route", "waypoint": "destination", "location_kind": "feature"}
    assert error["message"] == (
        "No truck route reaches this destination, which is a geographical feature. "
        "Select a nearby town, street or address."
    )
    assert all("/driving-hgv/" in str(request.url) for request in mock_ors.requests)
    assert len(mock_ors.requests) == 2


def test_no_route_between_towns_keeps_the_general_message(client, mock_ors, trip_payload):
    mock_ors.directions = respond(ROUTE_NOT_FOUND, status=404)

    response = client.post(PLAN_URL, nepal_payload(trip_payload), format="json")

    assert response.json()["error"]["details"] == {"reason": "no_route"}
