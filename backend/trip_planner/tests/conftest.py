from datetime import UTC, datetime, timedelta

import httpx
import pytest
from django.conf import settings as django_settings
from django.core.cache import caches
from rest_framework.test import APIClient

from trip_planner.providers import http_client, open_meteo, ors_geocoding, ors_routing
from trip_planner.services import weather_service

from .ors_fixtures import directions_response, geocode_response
from .weather_fixtures import MockOpenMeteo

TEST_ORS_KEY = "test-ors-key-0123456789abcdef"


def _clear_caches():
    for alias in django_settings.CACHES:
        caches[alias].clear()


@pytest.fixture(autouse=True)
def _reset_caches_and_clients():
    _clear_caches()
    http_client.close_shared_clients()
    weather_service.usage_budget.reset()
    yield
    _clear_caches()
    http_client.close_shared_clients()
    weather_service.usage_budget.reset()


@pytest.fixture(autouse=True)
def mock_weather(_reset_caches_and_clients):
    weather = MockOpenMeteo()
    client = http_client.ProviderHttpClient(
        name=open_meteo.CLIENT_NAME,
        base_url=django_settings.OPEN_METEO_BASE_URL,
        transport=httpx.MockTransport(weather.handle),
        sleep=lambda seconds: None,
    )
    http_client.get_shared_client(open_meteo.CLIENT_NAME, lambda: client)
    return weather


def respond(json=None, status=200, headers=None, content=None):
    if content is not None:
        return lambda request: httpx.Response(status, content=content, headers=headers)
    return lambda request: httpx.Response(status, json=json, headers=headers)


class MockOrs:
    def __init__(self):
        self.geocode = respond(geocode_response())
        self.directions = respond(directions_response())
        self.requests = []

    def _handler(self, attribute):
        def handle(request):
            self.requests.append(request)
            outcome = getattr(self, attribute)
            if isinstance(outcome, Exception):
                raise outcome
            return outcome(request)

        return handle

    def install(self):
        for name, base_url, attribute in (
            (ors_geocoding.CLIENT_NAME, django_settings.ORS_BASE_URL, "geocode"),
            (ors_routing.CLIENT_NAME, django_settings.ORS_BASE_URL, "directions"),
        ):
            client = http_client.ProviderHttpClient(
                name=name,
                base_url=base_url,
                transport=httpx.MockTransport(self._handler(attribute)),
                sleep=lambda seconds: None,
            )
            http_client.get_shared_client(name, lambda client=client: client)


@pytest.fixture
def mock_ors(settings):
    settings.ORS_API_KEY = TEST_ORS_KEY
    ors = MockOrs()
    ors.install()
    return ors


@pytest.fixture
def client():
    return APIClient(HTTP_HOST="localhost")


@pytest.fixture
def future_departure():
    return (datetime.now(UTC) + timedelta(days=1)).replace(hour=6, minute=0, second=0, microsecond=0)


@pytest.fixture
def trip_payload(future_departure):
    return {
        "origin": {"label": "Chicago, IL, United States", "latitude": 41.8781, "longitude": -87.6298},
        "destination": {"label": "Detroit, MI, United States", "latitude": 42.3314, "longitude": -83.0458},
        "departure_time": future_departure.isoformat().replace("+00:00", "Z"),
        "load_weight_lbs": 35000,
        "sampling_interval_miles": 25,
    }
