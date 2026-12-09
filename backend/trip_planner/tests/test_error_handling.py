import logging
import re

import pytest
from rest_framework.exceptions import Throttled, ValidationError
from rest_framework.test import APIClient

from trip_planner.exceptions import (
    ForecastOutOfRange,
    ForecastUnavailable,
    InvalidUpstreamResponse,
    ProviderNotConfigured,
    UpstreamError,
    UpstreamRateLimited,
    UpstreamTimeout,
    UpstreamUnavailable,
    api_exception_handler,
)
from trip_planner.middleware import sanitize_for_log

REQUEST_ID = re.compile(r"^[0-9a-f]{32}$")


def assert_envelope(response, status, code):
    assert response.status_code == status
    body = response.json()
    assert set(body) == {"error"}
    assert set(body["error"]) == {"code", "message", "details", "request_id"}
    assert body["error"]["code"] == code
    assert body["error"]["message"]
    assert body["error"]["request_id"] == response["X-Request-ID"]
    return body["error"]


@pytest.mark.parametrize(
    ("method", "path", "kwargs", "status", "code"),
    [
        ("get", "/api/v1/nope/", {}, 404, "NOT_FOUND"),
        ("get", "/", {}, 404, "NOT_FOUND"),
        ("delete", "/api/v1/trips/plan/", {}, 405, "METHOD_NOT_ALLOWED"),
        ("get", "/api/v1/trips/plan/", {}, 405, "METHOD_NOT_ALLOWED"),
        ("post", "/api/v1/trips/plan/", {"data": "{bad json", "content_type": "application/json"}, 400, "INVALID_REQUEST"),
        ("post", "/api/v1/trips/plan/", {"data": "x=1", "content_type": "text/plain"}, 415, "UNSUPPORTED_MEDIA_TYPE"),
        ("post", "/api/v1/trips/plan/", {"data": {}, "format": "json"}, 400, "VALIDATION_ERROR"),
        ("get", "/api/v1/geocoding/search/", {"data": {"q": "Chicago"}}, 503, "PROVIDER_NOT_CONFIGURED"),
    ],
)
def test_errors_share_one_envelope(client, method, path, kwargs, status, code):
    assert_envelope(getattr(client, method)(path, **kwargs), status, code)


def test_405_preserves_allow_header(client):
    response = client.get("/api/v1/trips/plan/")
    assert response["Allow"] == "POST, OPTIONS"


def test_request_ids_are_server_generated_and_unique(client):
    first = client.get("/api/v1/health/", HTTP_X_REQUEST_ID="attacker-chosen")
    second = client.get("/api/v1/health/")

    assert REQUEST_ID.match(first["X-Request-ID"])
    assert first["X-Request-ID"] != "attacker-chosen"
    assert first["X-Request-ID"] != second["X-Request-ID"]


@pytest.mark.urls("trip_planner.tests.error_urls")
def test_unexpected_error_is_safe_500_logged_once(caplog):
    client = APIClient(HTTP_HOST="localhost", raise_request_exception=False)
    with caplog.at_level(logging.INFO):
        response = client.get("/crash/")

    error = assert_envelope(response, 500, "INTERNAL_ERROR")
    assert error["message"] == "An unexpected server error occurred."
    tracebacks = [record for record in caplog.records if record.exc_info]
    assert len(tracebacks) == 1
    assert tracebacks[0].request_id == response["X-Request-ID"]


@pytest.mark.parametrize(
    ("exc", "status", "code"),
    [
        (UpstreamError(), 502, "UPSTREAM_ERROR"),
        (InvalidUpstreamResponse(), 502, "INVALID_UPSTREAM_RESPONSE"),
        (UpstreamUnavailable(), 503, "UPSTREAM_UNAVAILABLE"),
        (UpstreamTimeout(), 504, "UPSTREAM_TIMEOUT"),
        (ProviderNotConfigured(), 503, "PROVIDER_NOT_CONFIGURED"),
        (ForecastUnavailable(), 503, "FORECAST_UNAVAILABLE"),
        (ForecastOutOfRange(), 422, "FORECAST_OUT_OF_RANGE"),
    ],
)
def test_application_errors_map_to_status_and_code(exc, status, code):
    response = api_exception_handler(exc, {})

    assert response.status_code == status
    assert response.data["error"]["code"] == code
    assert response.data["error"]["details"] is None


def test_upstream_rate_limit_preserves_retry_after():
    response = api_exception_handler(UpstreamRateLimited(retry_after=6.2), {})

    assert response.status_code == 503
    assert response["Retry-After"] == "7"


def test_throttled_maps_to_rate_limited_with_retry_details():
    response = api_exception_handler(Throttled(wait=12.5), {})

    assert response.status_code == 429
    assert response["Retry-After"] == "13"
    assert response.data["error"]["details"] == {"retry_after_seconds": 13}


def test_list_validation_errors_are_wrapped():
    response = api_exception_handler(ValidationError(["Bad input."]), {})
    assert response.data["error"]["details"] == {"non_field_errors": ["Bad input."]}


def test_unhandled_exceptions_are_left_to_django():
    assert api_exception_handler(RuntimeError("boom"), {}) is None


def test_access_log_line_has_request_context_but_no_query(client, caplog):
    with caplog.at_level(logging.INFO, logger="trip_planner.access"):
        response = client.get("/api/v1/geocoding/search/", {"q": "123 Private Lane, Springfield"})

    (record,) = [r for r in caplog.records if r.name == "trip_planner.access"]
    message = record.getMessage()
    assert message.startswith("GET /api/v1/geocoding/search/ 503 ")
    assert "error=PROVIDER_NOT_CONFIGURED" in message
    assert "Private" not in message
    assert record.request_id == response["X-Request-ID"]


def test_log_injection_is_neutralised(client, caplog):
    with caplog.at_level(logging.INFO, logger="trip_planner.access"):
        client.get("/api/v1/x%0d%0aFAKE ENTRY")

    (record,) = [r for r in caplog.records if r.name == "trip_planner.access"]
    assert "\n" not in record.getMessage() and "\r" not in record.getMessage()
    assert "\\x0d\\x0aFAKE" in record.getMessage()


def test_sanitize_for_log_truncates_and_escapes():
    assert sanitize_for_log("a\nb\x1b") == "a\\x0ab\\x1b"
    assert len(sanitize_for_log("x" * 500)) == 200
