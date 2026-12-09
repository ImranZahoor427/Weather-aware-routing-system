import json

import pytest
from django.conf import settings
from rest_framework.test import APIClient

PLAN_URL = "/api/v1/trips/plan/"
HEALTH_URL = "/api/v1/health/"
ALLOWED_ORIGIN = "http://localhost:5173"


def test_allowed_origin_is_echoed_without_credentials(client):
    response = client.get(HEALTH_URL, HTTP_ORIGIN=ALLOWED_ORIGIN)

    assert response["Access-Control-Allow-Origin"] == ALLOWED_ORIGIN
    assert "Access-Control-Allow-Credentials" not in response
    exposed = response["Access-Control-Expose-Headers"].lower()
    assert "x-request-id" in exposed and "retry-after" in exposed


def test_disallowed_origin_gets_no_cors_headers(client):
    response = client.get(HEALTH_URL, HTTP_ORIGIN="https://evil.example.com")
    assert "Access-Control-Allow-Origin" not in response


def test_preflight_for_allowed_origin(client):
    response = client.options(
        PLAN_URL,
        HTTP_ORIGIN=ALLOWED_ORIGIN,
        HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST",
        HTTP_ACCESS_CONTROL_REQUEST_HEADERS="content-type",
    )

    assert response.status_code == 200
    assert response["Access-Control-Allow-Origin"] == ALLOWED_ORIGIN
    methods = response["Access-Control-Allow-Methods"]
    assert "POST" in methods and "DELETE" not in methods and "PUT" not in methods
    assert response["Access-Control-Allow-Headers"] == "accept, content-type"


def test_preflight_from_disallowed_origin_is_not_authorised(client):
    response = client.options(
        PLAN_URL, HTTP_ORIGIN="https://evil.example.com", HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST"
    )
    assert "Access-Control-Allow-Origin" not in response


def test_cors_is_restricted_and_never_wildcard():
    assert settings.CORS_ALLOW_CREDENTIALS is False
    assert not getattr(settings, "CORS_ALLOW_ALL_ORIGINS", False)
    assert "*" not in settings.CORS_ALLOWED_ORIGINS


def test_csrf_middleware_enabled_but_stateless_api_needs_no_token(trip_payload):
    assert "django.middleware.csrf.CsrfViewMiddleware" in settings.MIDDLEWARE
    strict_client = APIClient(HTTP_HOST="localhost", enforce_csrf_checks=True)

    response = strict_client.post(PLAN_URL, trip_payload, format="json")

    assert response.status_code == 503


def test_security_headers(client):
    response = client.get(HEALTH_URL)

    assert response["X-Content-Type-Options"] == "nosniff"
    assert response["X-Frame-Options"] == "DENY"
    assert response["Referrer-Policy"] == "no-referrer"
    assert response["Cross-Origin-Opener-Policy"] == "same-origin"
    assert "Strict-Transport-Security" not in response


def test_hsts_only_over_https_when_configured(client, settings):
    settings.SECURE_HSTS_SECONDS = 3600
    assert "Strict-Transport-Security" not in client.get(HEALTH_URL)

    response = client.get(HEALTH_URL, secure=True)
    assert response["Strict-Transport-Security"] == "max-age=3600"


def test_invalid_host_is_rejected_safely():
    response = APIClient(HTTP_HOST="evil.example.com").get(HEALTH_URL)

    assert response.status_code == 400
    body = response.json()
    assert body["error"]["code"] == "BAD_REQUEST"
    assert "evil" not in json.dumps(body)


@pytest.mark.parametrize("path", ["/admin/", "/accounts/login/", "/api-auth/login/", "/api/v1/auth/"])
def test_no_admin_or_auth_routes(client, path):
    assert client.get(path).status_code == 404


def test_browsable_api_disabled_outside_debug():
    renderers = settings.REST_FRAMEWORK["DEFAULT_RENDERER_CLASSES"]
    assert renderers == ["rest_framework.renderers.JSONRenderer"]


def test_oversized_body_rejected_before_parsing(client):
    body = json.dumps({"padding": "x" * (settings.MAX_REQUEST_BODY_BYTES + 1)})
    response = client.generic("POST", PLAN_URL, body, content_type="application/json")

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"


def test_chunked_body_without_length_rejected(client):
    response = client.generic(
        "POST", PLAN_URL, "{}", content_type="application/json", HTTP_TRANSFER_ENCODING="chunked"
    )
    assert response.status_code == 411


def test_invalid_content_length_rejected(client):
    response = client.generic("POST", PLAN_URL, "{}", content_type="application/json", CONTENT_LENGTH="abc")
    assert response.status_code == 400


@pytest.mark.parametrize(
    ("body", "content_type"),
    [
        ("a=1", "application/x-www-form-urlencoded"),
        ("hello", "text/plain"),
        ("<trip/>", "application/xml"),
        ("--b\r\nContent-Disposition: form-data; name=\"f\"; filename=\"x\"\r\n\r\nx\r\n--b--", "multipart/form-data; boundary=b"),
    ],
)
def test_unsupported_content_types_rejected(client, body, content_type):
    response = client.generic("POST", PLAN_URL, body, content_type=content_type)

    assert response.status_code == 415
    assert response.json()["error"]["code"] == "UNSUPPORTED_MEDIA_TYPE"


def test_deeply_nested_json_is_a_400_not_a_crash(client):
    body = "[" * 5000 + "]" * 5000
    response = client.generic("POST", PLAN_URL, body, content_type="application/json")

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_REQUEST"


def test_nesting_depth_is_capped(client):
    nested = {}
    for _ in range(settings.MAX_JSON_DEPTH + 1):
        nested = {"a": nested}
    response = client.post(PLAN_URL, nested, format="json")

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "INVALID_REQUEST"


def test_non_json_accept_header_is_406(client):
    response = client.get(HEALTH_URL, HTTP_ACCEPT="text/html")
    assert response.status_code == 406


@pytest.mark.urls("trip_planner.tests.error_urls")
def test_unexpected_errors_expose_no_internals(settings):
    settings.ORS_API_KEY = "ors-secret-value-for-test"
    response = APIClient(HTTP_HOST="localhost", raise_request_exception=False).get("/crash/")

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "INTERNAL_ERROR"
    body = response.content.decode()
    for leak in ("Traceback", "RuntimeError", "secret", "C:\\", "ORS_API_KEY", settings.SECRET_KEY):
        assert leak not in body


def test_secrets_never_appear_in_responses(client, settings, trip_payload):
    settings.ORS_API_KEY = "ors-secret-value-for-test"
    responses = [
        client.get(HEALTH_URL),
        client.get("/api/v1/geocoding/search/", {"q": "Chicago"}),
        client.post(PLAN_URL, trip_payload, format="json"),
        client.post(PLAN_URL, {"bad": True}, format="json"),
        client.get("/missing/"),
    ]
    for response in responses:
        body = response.content.decode()
        assert settings.ORS_API_KEY not in body
        assert settings.SECRET_KEY not in body


def test_log_filter_redacts_credentials_in_messages_and_tracebacks(settings):
    import logging as _logging

    from trip_planner.middleware import RedactSecretsFilter

    settings.ORS_API_KEY = "ors-secret-key-abcdef"
    record = _logging.LogRecord(
        "x", _logging.ERROR, __file__, 1, "GET https://api.heigit.org/x?api_key=%s&text=1", ("leak",), None
    )
    try:
        raise RuntimeError("headers={'Authorization': 'ors-secret-key-abcdef'} body=ors-secret-key-abcdef")
    except RuntimeError:
        import sys

        record.exc_info = sys.exc_info()

    RedactSecretsFilter().filter(record)

    assert "leak" not in record.getMessage()
    assert "api_key=[REDACTED]" in record.getMessage()
    assert "ors-secret-key-abcdef" not in record.exc_text
    assert "[REDACTED]" in record.exc_text


def test_authorization_header_values_are_redacted_even_if_not_the_configured_key():
    from trip_planner.middleware import redact_secrets

    assert redact_secrets("Authorization: some-other-token") == "Authorization: [REDACTED]"
    assert redact_secrets("{'authorization': 'abc123xyz'}") == "{'authorization': '[REDACTED]'}"


def test_provider_base_urls_are_limited_to_the_heigit_host():
    from django.core.exceptions import ImproperlyConfigured

    from config.env import validate_provider_base_url
    from trip_planner.constants import ORS_API_HOSTS

    assert (
        validate_provider_base_url("https://api.heigit.org/", name="X", allowed_hosts=ORS_API_HOSTS)
        == "https://api.heigit.org"
    )
    for bad in (
        "http://api.heigit.org",
        "https://api.openrouteservice.org",
        "https://evil.example.com",
        "https://api.heigit.org.evil.com",
    ):
        with pytest.raises(ImproperlyConfigured):
            validate_provider_base_url(bad, name="X", allowed_hosts=ORS_API_HOSTS)


def test_dev_server_request_lines_with_query_strings_are_not_logged():
    config = settings.LOGGING["loggers"]["django.server"]
    assert config["handlers"] == []
    assert config["propagate"] is False
    assert config["level"] == "CRITICAL"
