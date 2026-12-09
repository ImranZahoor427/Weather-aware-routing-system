import json
import logging
from datetime import UTC, datetime

import httpx
import pytest

from trip_planner.exceptions import (
    InvalidUpstreamResponse,
    ProviderAuthenticationFailed,
    UpstreamError,
    UpstreamHttpError,
    UpstreamRateLimited,
    UpstreamTimeout,
    UpstreamUnavailable,
)
from trip_planner.providers.http_client import (
    ProviderHttpClient,
    RetryPolicy,
    UnsafeDestinationError,
    get_shared_client,
    parse_retry_after,
    provider_error,
)

BASE = "https://api.open-meteo.com"
SECRET = "sk-provider-secret-123"


class Recorder:
    def __init__(self, *outcomes):
        self.outcomes = list(outcomes)
        self.requests = []

    def __call__(self, request):
        self.requests.append(request)
        outcome = self.outcomes.pop(0) if len(self.outcomes) > 1 else self.outcomes[0]
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def make_client(handler, **kwargs):
    sleeps = []
    client = ProviderHttpClient(
        name="test",
        base_url=BASE,
        transport=httpx.MockTransport(handler),
        sleep=sleeps.append,
        **kwargs,
    )
    client.sleeps = sleeps
    return client


def ok(payload=None):
    return httpx.Response(200, json=payload if payload is not None else {"ok": True})


def test_returns_decoded_json_from_the_configured_host():
    handler = Recorder(ok({"hourly": [1, 2]}))
    with make_client(handler) as client:
        assert client.get_json("/v1/forecast", params={"latitude": 41.9}) == {"hourly": [1, 2]}

    (request,) = handler.requests
    assert str(request.url) == "https://api.open-meteo.com/v1/forecast?latitude=41.9"
    assert request.headers["Accept"] == "application/json"


def test_client_is_hardened():
    with make_client(Recorder(ok())) as client:
        inner = client._client
        assert inner.follow_redirects is False
        assert inner.trust_env is False
        assert inner.timeout.connect == 5.0
        assert inner.timeout.read == 15.0
        assert inner.timeout.write == 15.0
        assert inner.timeout.pool == 5.0


def test_read_timeout_is_not_retried():
    handler = Recorder(httpx.ReadTimeout("slow"))
    with make_client(handler) as client, pytest.raises(UpstreamTimeout):
        client.get_json("/v1/forecast")
    assert len(handler.requests) == 1


def test_connect_timeout_is_retried_then_reported():
    handler = Recorder(httpx.ConnectTimeout("no route"))
    with make_client(handler) as client, pytest.raises(UpstreamTimeout):
        client.get_json("/v1/forecast")
    assert len(handler.requests) == 3
    assert len(client.sleeps) == 2


def test_connection_error_retries_and_recovers():
    handler = Recorder(httpx.ConnectError("refused"), ok({"v": 1}))
    with make_client(handler) as client:
        assert client.get_json("/v1/forecast") == {"v": 1}
    assert len(handler.requests) == 2


def test_persistent_connection_failure_is_unavailable():
    handler = Recorder(httpx.ConnectError("refused"))
    with make_client(handler) as client, pytest.raises(UpstreamUnavailable):
        client.get_json("/v1/forecast")
    assert len(handler.requests) == 3


def test_transient_5xx_is_retried_with_backoff():
    handler = Recorder(httpx.Response(503), httpx.Response(502), ok())
    with make_client(handler) as client:
        assert client.get_json("/v1/forecast") == {"ok": True}
    assert len(handler.requests) == 3
    assert client.sleeps[0] < client.sleeps[1]


def test_retries_are_bounded():
    handler = Recorder(httpx.Response(503))
    with make_client(handler, retry=RetryPolicy(max_attempts=2)) as client, pytest.raises(UpstreamUnavailable):
        client.get_json("/v1/forecast")
    assert len(handler.requests) == 2


@pytest.mark.parametrize("status", [400, 404, 500])
def test_non_transient_errors_are_not_retried(status):
    handler = Recorder(httpx.Response(status, json={"error": "nope"}))
    with make_client(handler) as client, pytest.raises(UpstreamError):
        client.get_json("/v1/forecast")
    assert len(handler.requests) == 1


@pytest.mark.parametrize("status", [401, 403])
def test_credential_failures_are_not_retried_and_are_distinct(status):
    handler = Recorder(httpx.Response(status, json={"title": "Unauthorized"}))
    with make_client(handler) as client, pytest.raises(ProviderAuthenticationFailed):
        client.get_json("/v1/forecast")
    assert len(handler.requests) == 1


def test_short_retry_after_is_honoured():
    handler = Recorder(httpx.Response(429, headers={"Retry-After": "1"}), ok())
    with make_client(handler) as client:
        assert client.get_json("/v1/forecast") == {"ok": True}
    assert client.sleeps == [1.0]


def test_long_retry_after_is_passed_back_not_waited():
    handler = Recorder(httpx.Response(429, headers={"Retry-After": "120"}))
    with make_client(handler) as client, pytest.raises(UpstreamRateLimited) as exc_info:
        client.get_json("/v1/forecast")
    assert exc_info.value.wait == 120
    assert len(handler.requests) == 1 and client.sleeps == []


def test_redirects_are_never_followed():
    handler = Recorder(httpx.Response(302, headers={"Location": "http://169.254.169.254/latest/meta-data"}))
    with make_client(handler) as client, pytest.raises(UpstreamError):
        client.get_json("/v1/forecast")
    assert [str(r.url.host) for r in handler.requests] == ["api.open-meteo.com"]


@pytest.mark.parametrize(
    "base_url",
    [
        "http://api.open-meteo.com",
        "https://evil.example.com",
        "https://user:pass@api.open-meteo.com",
        "https://api.open-meteo.com/?x=1",
        "https://api.open-meteo.com.evil.example.com",
        "file:///etc/passwd",
    ],
)
def test_untrusted_base_urls_rejected(base_url):
    with pytest.raises(UnsafeDestinationError):
        ProviderHttpClient(name="x", base_url=base_url, transport=httpx.MockTransport(Recorder(ok())))


@pytest.mark.parametrize(
    "path",
    [
        "https://evil.example.com/x",
        "//evil.example.com/x",
        "v1/forecast",
        "/v1/../admin",
        "/v1/forecast?apikey=1",
        "/v1/forecast#x",
        "/a\\b",
        "/a b",
        "/@evil.example.com",
        "/v1/\nforecast",
    ],
)
def test_unsafe_paths_rejected_before_any_request(path):
    handler = Recorder(ok())
    with make_client(handler) as client, pytest.raises(UnsafeDestinationError):
        client.get_json(path)
    assert handler.requests == []


def test_non_json_content_type_is_invalid():
    handler = Recorder(httpx.Response(200, text="<html>maintenance</html>", headers={"Content-Type": "text/html"}))
    with make_client(handler) as client, pytest.raises(InvalidUpstreamResponse):
        client.get_json("/v1/forecast")


def test_malformed_json_is_invalid():
    handler = Recorder(httpx.Response(200, content=b"{not json", headers={"Content-Type": "application/json"}))
    with make_client(handler) as client, pytest.raises(InvalidUpstreamResponse):
        client.get_json("/v1/forecast")


def test_declared_oversize_response_is_rejected():
    handler = Recorder(httpx.Response(200, content=b"x" * 200, headers={"Content-Type": "application/json"}))
    with make_client(handler, max_response_bytes=100) as client, pytest.raises(InvalidUpstreamResponse):
        client.get_json("/v1/forecast")


def test_streamed_oversize_response_is_cut_off():
    body = iter([b'{"a":"', b"x" * 80, b"x" * 80, b'"}'])
    handler = Recorder(httpx.Response(200, content=body, headers={"Content-Type": "application/json"}))
    with make_client(handler, max_response_bytes=100) as client, pytest.raises(InvalidUpstreamResponse):
        client.get_json("/v1/forecast")


@pytest.mark.parametrize("outcome", [ok(), httpx.Response(503), httpx.ConnectError("refused")])
def test_query_parameters_are_never_logged(caplog, outcome):
    handler = Recorder(outcome)
    with caplog.at_level(logging.DEBUG), make_client(handler) as client:
        try:
            client.get_json("/v1/forecast", params={"apiKey": SECRET})
        except UpstreamError as exc:
            assert SECRET not in str(exc.detail)
    assert SECRET not in caplog.text
    assert "path=/v1/forecast" in caplog.text


def test_parse_retry_after():
    now = datetime(2026, 12, 8, 12, 0, tzinfo=UTC)
    assert parse_retry_after("5") == 5.0
    assert parse_retry_after("Tue, 08 Dec 2026 12:00:30 GMT", now=now) == 30.0
    assert parse_retry_after("Tue, 08 Dec 2026 11:00:00 GMT", now=now) == 0.0
    assert parse_retry_after("soon") is None
    assert parse_retry_after(None) is None


def test_shared_clients_are_reused():
    created = []

    def factory():
        created.append(1)
        return make_client(Recorder(ok()))

    assert get_shared_client("test-shared", factory) is get_shared_client("test-shared", factory)
    assert len(created) == 1


def test_post_sends_a_json_body_and_per_call_headers():
    recorder = Recorder(ok({"type": "FeatureCollection"}))
    client = make_client(recorder)

    payload = client.post_json("/v2/directions", json_body={"coordinates": [[1, 2], [3, 4]]},
                               headers={"Authorization": SECRET})

    assert payload == {"type": "FeatureCollection"}
    (request,) = recorder.requests
    assert request.method == "POST"
    assert request.headers["Authorization"] == SECRET
    assert request.headers["Content-Type"] == "application/json"
    assert json.loads(request.content) == {"coordinates": [[1, 2], [3, 4]]}
    assert SECRET not in str(request.url)


def test_only_get_and_post_are_allowed():
    client = make_client(Recorder(ok()))
    with pytest.raises(UnsafeDestinationError):
        client.request_json("DELETE", "/v1/forecast")


def test_provider_error_codes_are_parsed_and_bounded():
    def parse(payload):
        return provider_error(json.dumps(payload).encode())

    assert parse({"error": {"code": 2010, "message": "Could not find routable point"}}) == (
        2010,
        "Could not find routable point",
    )
    assert parse({"error": "Quota exceeded"}) == (None, "Quota exceeded")
    assert parse({"error": {"code": True, "message": 5}}) == (None, None)
    assert parse({"nothing": 1}) == (None, None)
    assert parse([1, 2]) == (None, None)
    assert provider_error(b"<html>not json</html>") == (None, None)
    assert len(parse({"error": {"code": 1, "message": "x" * 5000}})[1]) == 300


def test_client_errors_carry_the_provider_code_but_not_in_the_response():
    client = make_client(Recorder(httpx.Response(404, json={"error": {"code": 2009, "message": "Route not found"}})))

    with pytest.raises(UpstreamHttpError) as caught:
        client.post_json("/v2/directions", json_body={})

    assert caught.value.upstream_status == 404
    assert caught.value.provider_code == 2009
    assert caught.value.provider_message == "Route not found"
    assert caught.value.error_code == "UPSTREAM_ERROR"
    assert "Route not found" not in str(caught.value.detail)


def test_quota_exhaustion_on_403_is_a_rate_limit_not_a_credential_failure():
    recorder = Recorder(httpx.Response(403, json={"error": "Quota exceeded"}))
    client = make_client(recorder)

    with pytest.raises(UpstreamRateLimited):
        client.get_json("/v1/forecast")
    assert len(recorder.requests) == 1


def test_credential_headers_are_never_logged(caplog):
    client = make_client(Recorder(httpx.Response(401, json={"error": "Authorization field missing"})))
    with caplog.at_level(logging.DEBUG), pytest.raises(ProviderAuthenticationFailed):
        client.get_json("/v1/forecast", headers={"Authorization": SECRET})
    assert SECRET not in caplog.text
