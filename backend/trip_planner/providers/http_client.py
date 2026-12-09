import atexit
import json
import logging
import random
import threading
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit

import httpx
from django.conf import settings

from ..exceptions import (
    InvalidUpstreamResponse,
    ProviderAuthenticationFailed,
    UpstreamHttpError,
    UpstreamRateLimited,
    UpstreamTimeout,
    UpstreamUnavailable,
)

logger = logging.getLogger(__name__)

_RETRYABLE_STATUSES = {502, 503, 504}
_USER_AGENT = "TruckRoutePro/1.0 (weather-aware truck routing)"


class UnsafeDestinationError(ValueError):
    pass
@dataclass(frozen=True)
class RetryPolicy:
    max_attempts: int = 3
    backoff_seconds: float = 0.25
    max_retry_after_seconds: float = 2.0


def validate_base_url(url, allowed_hosts):
    parts = urlsplit(url)
    if parts.scheme != "https":
        raise UnsafeDestinationError("Provider base URLs must use HTTPS.")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise UnsafeDestinationError("Provider base URLs must not contain credentials, a query or a fragment.")
    host = (parts.hostname or "").lower()
    if host not in allowed_hosts:
        raise UnsafeDestinationError(f"Host {host!r} is not a trusted provider host.")
    return f"https://{parts.netloc.lower()}{parts.path.rstrip('/')}"


def validate_path(path):
    if (
        not isinstance(path, str)
        or not path.startswith("/")
        or path.startswith("//")
        or "://" in path
        or any(char in path for char in "?#\\@")
        or any(ord(char) < 0x21 or ord(char) == 0x7F for char in path)
        or any(segment in {".", ".."} for segment in path.split("/"))
    ):
        raise UnsafeDestinationError("Provider paths must be plain relative paths such as '/v1/forecast'.")
    return path


def parse_retry_after(value, *, now=None):
    if not value:
        return None
    value = value.strip()
    if value.isdigit():
        return float(value)
    try:
        when = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    if when.tzinfo is None:
        return None
    return max(0.0, (when - (now or datetime.now(UTC))).total_seconds())


_MAX_PROVIDER_MESSAGE = 300


def provider_error(body):
    try:
        payload = json.loads(body)
    except (ValueError, RecursionError, UnicodeDecodeError):
        return None, None
    error = payload.get("error") if isinstance(payload, dict) else None
    if isinstance(error, str):
        return None, error[:_MAX_PROVIDER_MESSAGE]
    if error is True:
        reason = payload.get("reason")
        return None, reason[:_MAX_PROVIDER_MESSAGE] if isinstance(reason, str) else None
    if not isinstance(error, dict):
        return None, None
    code = error.get("code")
    message = error.get("message")
    return (
        code if isinstance(code, int) and not isinstance(code, bool) else None,
        message[:_MAX_PROVIDER_MESSAGE] if isinstance(message, str) else None,
    )


class ProviderHttpClient:
    def __init__(
        self,
        *,
        name,
        base_url,
        allowed_hosts=None,
        timeout_seconds=None,
        max_response_bytes=None,
        retry=RetryPolicy(),
        transport=None,
        sleep=time.sleep,
    ):
        hosts = {host.lower() for host in (allowed_hosts or settings.TRUSTED_PROVIDER_HOSTS)}
        self.name = name
        self.base_url = validate_base_url(base_url, hosts)
        self.host = urlsplit(self.base_url).hostname
        self.retry = retry
        self.max_response_bytes = max_response_bytes or settings.EXTERNAL_API_MAX_RESPONSE_BYTES
        self._sleep = sleep
        total = timeout_seconds or settings.EXTERNAL_API_TIMEOUT_SECONDS
        connections = settings.EXTERNAL_API_MAX_CONNECTIONS
        self._client = httpx.Client(
            base_url=self.base_url,
            timeout=httpx.Timeout(total, connect=min(5.0, total), pool=min(5.0, total)),
            limits=httpx.Limits(max_connections=connections, max_keepalive_connections=connections),
            follow_redirects=False,
            verify=True,
            trust_env=False,
            transport=transport,
            headers={"Accept": "application/json", "User-Agent": _USER_AGENT},
        )

    def close(self):
        self._client.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        self.close()

    def get_json(self, path, *, params=None, headers=None):
        return self.request_json("GET", path, params=params, headers=headers)

    def post_json(self, path, *, json_body, params=None, headers=None):
        return self.request_json("POST", path, params=params, json_body=json_body, headers=headers)

    def request_json(self, method, path, *, params=None, json_body=None, headers=None):
        if method not in ("GET", "POST"):
            raise UnsafeDestinationError("Only GET and POST are used for provider calls.")
        path = validate_path(path)
        attempt = 0
        while True:
            attempt += 1
            started = time.perf_counter()
            try:
                response, body = self._send(method, path, params, json_body, headers)
            except httpx.TimeoutException as exc:
                self._log(path, type(exc).__name__, attempt, started, logging.WARNING)
                if isinstance(exc, (httpx.ConnectTimeout, httpx.PoolTimeout)) and attempt < self.retry.max_attempts:
                    self._sleep(self._backoff(attempt))
                    continue
                raise UpstreamTimeout() from None
            except httpx.TransportError as exc:
                self._log(path, type(exc).__name__, attempt, started, logging.WARNING)
                if attempt < self.retry.max_attempts:
                    self._sleep(self._backoff(attempt))
                    continue
                raise UpstreamUnavailable() from None

            status = response.status_code
            self._log(path, status, attempt, started, logging.INFO if status < 400 else logging.WARNING)
            if 200 <= status < 300:
                return self._decode(response, body)

            if status == 429:
                retry_after = parse_retry_after(response.headers.get("Retry-After"))
                retryable = retry_after is not None and retry_after <= self.retry.max_retry_after_seconds
                if retryable and attempt < self.retry.max_attempts:
                    self._sleep(retry_after)
                    continue
                raise UpstreamRateLimited(retry_after)
            code, message = provider_error(body)
            if status in (401, 403):
                if message and "quota" in message.lower():
                    logger.warning("provider=%s quota exhausted (HTTP %d)", self.name, status)
                    raise UpstreamRateLimited(parse_retry_after(response.headers.get("Retry-After")))
                logger.error("provider=%s rejected the configured credentials (HTTP %d)", self.name, status)
                raise ProviderAuthenticationFailed()
            if status in _RETRYABLE_STATUSES:
                if attempt < self.retry.max_attempts:
                    self._sleep(self._backoff(attempt))
                    continue
                raise UpstreamUnavailable()
            if 300 <= status < 400:
                logger.warning("provider=%s refused to follow redirect from %s", self.name, path)
            raise UpstreamHttpError(status, code, message)

    def _send(self, method, path, params, json_body, headers):
        with self._client.stream(method, path, params=params, json=json_body, headers=headers) as response:
            declared = response.headers.get("Content-Length", "")
            if declared.isdigit() and int(declared) > self.max_response_bytes:
                raise self._too_large(path)
            chunks, size = [], 0
            for chunk in response.iter_bytes():
                size += len(chunk)
                if size > self.max_response_bytes:
                    raise self._too_large(path)
                chunks.append(chunk)
            return response, b"".join(chunks)

    def _too_large(self, path):
        logger.warning("provider=%s response from %s exceeded %d bytes", self.name, path, self.max_response_bytes)
        return InvalidUpstreamResponse()

    def _decode(self, response, body):
        media_type = response.headers.get("Content-Type", "").split(";")[0].strip().lower()
        if media_type != "application/json" and not media_type.endswith("+json"):
            logger.warning("provider=%s returned unexpected content type", self.name)
            raise InvalidUpstreamResponse()
        try:
            return json.loads(body)
        except (ValueError, RecursionError):
            logger.warning("provider=%s returned malformed JSON", self.name)
            raise InvalidUpstreamResponse() from None

    def _backoff(self, attempt):
        base = self.retry.backoff_seconds * (2 ** (attempt - 1))
        return base + random.uniform(0, base / 2)  # nosec B311

    def _log(self, path, outcome, attempt, started, level):
        logger.log(
            level,
            "provider=%s host=%s path=%s outcome=%s attempt=%d duration_ms=%.0f",
            self.name,
            self.host,
            path,
            outcome,
            attempt,
            (time.perf_counter() - started) * 1000,
        )


_shared_clients = {}
_shared_lock = threading.Lock()


def get_shared_client(name, factory):
    with _shared_lock:
        client = _shared_clients.get(name)
        if client is None:
            client = factory()
            _shared_clients[name] = client
        return client


@atexit.register
def close_shared_clients():
    with _shared_lock:
        for client in _shared_clients.values():
            client.close()
        _shared_clients.clear()
