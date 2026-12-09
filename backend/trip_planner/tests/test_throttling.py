import pytest
from django.test import RequestFactory
from rest_framework.test import APIClient

from trip_planner.throttles import client_ip

SEARCH_URL = "/api/v1/geocoding/search/"
PLAN_URL = "/api/v1/trips/plan/"
HEALTH_URL = "/api/v1/health/"


@pytest.fixture
def rates(settings):
    def apply(api="100/minute", geocoding="100/minute", trip_planning="100/minute"):
        settings.API_THROTTLE_RATES = {"api": api, "geocoding": geocoding, "trip_planning": trip_planning}

    return apply


def search(client, **extra):
    return client.get(SEARCH_URL, {"q": "Chicago"}, **extra)


def test_requests_below_the_limit_pass(client, rates):
    rates(geocoding="3/minute")
    assert [search(client).status_code for _ in range(3)] == [503, 503, 503]


def test_exceeding_the_limit_returns_429_with_retry_information(client, rates):
    rates(geocoding="2/minute")
    search(client)
    search(client)

    response = search(client)

    assert response.status_code == 429
    error = response.json()["error"]
    assert error["code"] == "RATE_LIMITED"
    retry_after = int(response["Retry-After"])
    assert 0 < retry_after <= 60
    assert error["details"] == {"retry_after_seconds": retry_after}
    assert error["request_id"] == response["X-Request-ID"]


def test_geocoding_and_trip_planning_scopes_are_independent(client, rates, trip_payload):
    rates(geocoding="1/minute", trip_planning="1/minute")

    assert search(client).status_code == 503
    assert search(client).status_code == 429
    assert client.post(PLAN_URL, trip_payload, format="json").status_code == 503
    assert client.post(PLAN_URL, trip_payload, format="json").status_code == 429
    assert search(client).status_code == 429


def test_general_api_limit_spans_endpoints(client, rates, trip_payload):
    rates(api="2/minute")

    assert search(client).status_code == 503
    assert client.post(PLAN_URL, trip_payload, format="json").status_code == 503
    assert search(client).status_code == 429


def test_health_is_never_throttled(client, rates):
    rates(api="1/minute")
    search(client)
    assert search(client).status_code == 429

    assert all(client.get(HEALTH_URL).status_code == 200 for _ in range(20))


def test_clients_are_counted_separately(rates):
    rates(geocoding="1/minute")
    first = APIClient(HTTP_HOST="localhost", REMOTE_ADDR="203.0.113.10")
    second = APIClient(HTTP_HOST="localhost", REMOTE_ADDR="203.0.113.20")

    assert search(first).status_code == 503
    assert search(first).status_code == 429
    assert search(second).status_code == 503


def test_spoofed_forwarded_for_cannot_evade_the_limit(client, rates):
    rates(geocoding="1/minute")

    assert search(client, HTTP_X_FORWARDED_FOR="198.51.100.1").status_code == 503
    assert search(client, HTTP_X_FORWARDED_FOR="198.51.100.2").status_code == 429


@pytest.mark.parametrize(
    ("proxies", "forwarded_for", "expected"),
    [
        (0, "198.51.100.1", "10.0.0.5"),
        (1, "198.51.100.1", "198.51.100.1"),
        (1, "1.2.3.4, 198.51.100.1", "198.51.100.1"),
        (2, "1.2.3.4, 198.51.100.1, 10.1.1.1", "198.51.100.1"),
        (1, "", "10.0.0.5"),
        (1, "not-an-ip", "10.0.0.5"),
        (2, "198.51.100.1", "10.0.0.5"),
    ],
)
def test_client_ip_trusts_only_configured_proxies(settings, proxies, forwarded_for, expected):
    settings.TRUSTED_PROXY_COUNT = proxies
    request = RequestFactory().get("/", REMOTE_ADDR="10.0.0.5", HTTP_X_FORWARDED_FOR=forwarded_for)

    assert client_ip(request) == expected
