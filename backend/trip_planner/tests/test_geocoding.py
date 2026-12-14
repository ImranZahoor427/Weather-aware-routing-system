import logging
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from trip_planner.providers.ors_geocoding import parse_geocode_response

from .conftest import TEST_ORS_KEY, respond
from .ors_fixtures import error_body, geocode_feature, geocode_response

URL = "/api/v1/geocoding/search/"


def query_of(request):
    return {key: values[0] for key, values in parse_qs(urlsplit(str(request.url)).query).items()}


def test_valid_search_returns_normalized_results(client, mock_ors):
    mock_ors.geocode = respond(
        geocode_response(
            geocode_feature("Chicago, IL, USA", 41.88425, -87.63245, locality="Chicago", region="Illinois"),
            geocode_feature(
                "Chicago Heights, IL, USA",
                41.50615,
                -87.6356,
                gid="whosonfirst:locality:85940199",
                locality="Chicago Heights",
                region="Illinois",
            ),
        )
    )

    response = client.get(URL, {"q": "  Chicago "})

    assert response.status_code == 200
    assert response["Cache-Control"] == "no-store"
    body = response.json()
    assert body["query"] == "Chicago"
    assert body["results"][0] == {
        "id": "whosonfirst:locality:85940195",
        "label": "Chicago, IL, USA",
        "latitude": 41.88425,
        "longitude": -87.63245,
        "result_type": "locality",
        "city": "Chicago",
        "region": "Illinois",
        "country": "United States",
        "country_code": "USA",
        "postal_code": None,
        "name": "Chicago",
        "region_code": None,
        "kind": "settlement",
        "place_type": "Settlement",
    }
    assert len(body["results"]) == 2


def test_provider_request_is_correct_and_keeps_the_key_server_side(client, mock_ors):
    response = client.get(URL, {"q": "Chicago"})

    (request,) = mock_ors.requests
    assert request.method == "GET"
    assert request.url.scheme == "https"
    assert request.url.host == "api.heigit.org"
    assert request.url.path == "/pelias/v1/autocomplete"
    assert query_of(request) == {"text": "Chicago", "size": "20", "lang": "en"}
    assert request.headers["Authorization"] == TEST_ORS_KEY
    assert TEST_ORS_KEY not in str(request.url)
    assert TEST_ORS_KEY not in response.content.decode()


def test_empty_results_are_a_valid_answer(client, mock_ors):
    response = client.get(URL, {"q": "Qwzxv Nowhere"})

    assert response.status_code == 200
    assert response.json() == {"query": "Qwzxv Nowhere", "results": []}


@pytest.mark.parametrize("query", ["Zürich", "São Paulo", "東京", "Montréal, QC", "60601", "1600 Pennsylvania Ave NW"])
def test_unicode_postal_codes_and_addresses_are_passed_through(client, mock_ors, query):
    response = client.get(URL, {"q": query})

    assert response.status_code == 200
    assert query_of(mock_ors.requests[0])["text"] == query


@pytest.mark.parametrize("query", ["", " ", "a", "x" * 121, "Chicago\x00"])
def test_invalid_queries_never_reach_the_provider(client, mock_ors, query):
    response = client.get(URL, {"q": query})

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert mock_ors.requests == []


def test_features_without_coordinates_or_label_are_dropped():
    good = geocode_feature("Detroit, MI, USA", 42.33, -83.05, gid="e")
    payload = geocode_response(
        {"type": "Feature", "properties": {"label": "No geometry", "gid": "a"}},
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": [0, 123]}, "properties": {"label": "Bad", "gid": "b"}},
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": ["-87", "41"]}, "properties": {"label": "Str", "gid": "c"}},
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": [-87.0, 41.0]}, "properties": {"gid": "d"}},
        {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": []}, "properties": {"label": "Area", "gid": "f"}},
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": [-87.0]}, "properties": {"label": "Short", "gid": "g"}},
        "not a feature",
        good,
    )
    results = parse_geocode_response(payload)
    assert [result.id for result in results] == ["e"]


def test_coordinates_are_read_in_geojson_order():
    (result,) = parse_geocode_response(geocode_response(geocode_feature("Sydney, NSW, Australia", -33.87, 151.21)))
    assert (result.latitude, result.longitude) == (-33.87, 151.21)


def test_results_are_capped_and_deduplicated():
    features = [geocode_feature(f"Place {i}", 40.0, -90.0 + i, gid=f"id-{i}") for i in range(10)]
    features.insert(1, geocode_feature("Place 0", 40.0, -90.0, gid="id-0"))
    results = parse_geocode_response(geocode_response(*features))
    assert [result.id for result in results] == [f"id-{i}" for i in range(6)]


def test_provider_text_is_sanitized():
    item = geocode_feature("Detroit‮, MI\x07", 42.33, -83.05)
    item["properties"]["locality"] = "  Det​roit  "
    (result,) = parse_geocode_response(geocode_response(item))
    assert result.label == "Detroit, MI"
    assert "‮" not in result.label and "\x07" not in result.label


@pytest.mark.parametrize(
    ("outcome", "status", "code"),
    [
        (httpx.ReadTimeout("timed out"), 504, "UPSTREAM_TIMEOUT"),
        (httpx.ConnectError("refused"), 503, "UPSTREAM_UNAVAILABLE"),
        (respond({"error": "Rate limit exceeded"}, status=429, headers={"Retry-After": "30"}), 503, "UPSTREAM_RATE_LIMITED"),
        (respond({"error": "Quota exceeded"}, status=403), 503, "UPSTREAM_RATE_LIMITED"),
        (respond({"error": "Authorization field missing"}, status=401), 503, "PROVIDER_AUTH_FAILED"),
        (respond({"error": "Access to this API has been disallowed"}, status=403), 503, "PROVIDER_AUTH_FAILED"),
        (respond({"error": "Deprecated HeiGIT API URL"}, status=410), 502, "UPSTREAM_ERROR"),
        (respond(error_body(2099, "Unknown internal error")), 502, "INVALID_UPSTREAM_RESPONSE"),
        (respond(content=b"<html>oops</html>", headers={"Content-Type": "text/html"}), 502, "INVALID_UPSTREAM_RESPONSE"),
        (respond({"unexpected": True}), 502, "INVALID_UPSTREAM_RESPONSE"),
        (respond({"features": "nope"}), 502, "INVALID_UPSTREAM_RESPONSE"),
    ],
)
def test_provider_failures_become_safe_errors(client, mock_ors, outcome, status, code):
    mock_ors.geocode = outcome

    response = client.get(URL, {"q": "Chicago"})

    assert response.status_code == status
    error = response.json()["error"]
    assert error["code"] == code
    text = response.content.decode()
    assert TEST_ORS_KEY not in text and "Authorization" not in text and "oops" not in text
    assert "Deprecated" not in text and "Quota" not in text


def test_rate_limit_passes_retry_after_through(client, mock_ors):
    mock_ors.geocode = respond({"error": "Rate limit exceeded"}, status=429, headers={"Retry-After": "30"})
    response = client.get(URL, {"q": "Chicago"})
    assert response.status_code == 503
    assert response["Retry-After"] == "30"


def test_missing_key_is_reported_without_calling_the_provider(client, settings, mock_ors):
    settings.ORS_API_KEY = ""
    response = client.get(URL, {"q": "Chicago"})

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "PROVIDER_NOT_CONFIGURED"
    assert mock_ors.requests == []


def test_successful_results_are_cached(client, mock_ors):
    assert client.get(URL, {"q": "Chicago"}).status_code == 200
    assert client.get(URL, {"q": "chicago"}).status_code == 200

    assert len(mock_ors.requests) == 1


def test_errors_are_not_cached(client, mock_ors):
    mock_ors.geocode = httpx.ReadTimeout("timed out")
    assert client.get(URL, {"q": "Chicago"}).status_code == 504

    mock_ors.geocode = respond(geocode_response(geocode_feature("Chicago, IL, USA", 41.88, -87.63)))
    response = client.get(URL, {"q": "Chicago"})
    assert response.status_code == 200
    assert len(response.json()["results"]) == 1


def test_caching_can_be_disabled(client, mock_ors, settings):
    settings.GEOCODING_CACHE_SECONDS = 0
    client.get(URL, {"q": "Chicago"})
    client.get(URL, {"q": "Chicago"})
    assert len(mock_ors.requests) == 2


def test_provider_logs_never_contain_the_query_or_key(client, mock_ors, caplog):
    with caplog.at_level(logging.DEBUG):
        client.get(URL, {"q": "742 Evergreen Terrace"})

    logged = "\n".join(record.getMessage() for record in caplog.records)
    assert "Evergreen" not in logged
    assert TEST_ORS_KEY not in logged
