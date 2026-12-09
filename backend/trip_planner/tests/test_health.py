import httpx
from django.conf import settings
from django.urls import reverse

HEALTH_URL = "/api/v1/health/"


def test_route_is_versioned():
    assert reverse("trip_planner:health") == HEALTH_URL


def test_returns_200_with_minimal_payload(client):
    response = client.get(HEALTH_URL)

    assert response.status_code == 200
    assert response["Content-Type"] == "application/json"
    assert response.json() == {"status": "ok"}
    assert response["Cache-Control"] == "no-store"


def test_does_not_use_database_or_external_providers(client, monkeypatch):
    def no_network(*args, **kwargs):
        raise AssertionError("health check must not call external providers")

    monkeypatch.setattr(httpx.Client, "send", no_network)

    assert client.get(HEALTH_URL).status_code == 200


def test_does_not_expose_configuration(client, settings):
    settings.ORS_API_KEY = "ors-secret-value-for-test"
    body = client.get(HEALTH_URL).content.decode()

    for secret in (settings.SECRET_KEY, settings.ORS_API_KEY):
        assert secret not in body
    for leak in ("django", "python", "version", "debug", "host"):
        assert leak not in body.lower()


def test_unsupported_method_returns_405_envelope(client):
    response = client.post(HEALTH_URL, {}, format="json")

    assert response.status_code == 405
    assert response.json()["error"]["code"] == "METHOD_NOT_ALLOWED"
    assert "GET" in response["Allow"]


def test_is_served_by_the_api_only():
    assert "django.contrib.admin" not in settings.INSTALLED_APPS
