import math
import os
import re
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured

_TRUE = {"1", "true", "yes", "on"}
_FALSE = {"0", "false", "no", "off"}
_RATE_RE = re.compile(r"^\d+/(s|sec|second|m|min|minute|h|hour|d|day)$")
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]"}


def _raw(name, environ):
    value = environ.get(name)
    if value is None:
        return None
    value = value.strip()
    return value or None


def env_str(name, default="", environ=os.environ):
    value = _raw(name, environ)
    return default if value is None else value


def env_bool(name, default, environ=os.environ):
    value = _raw(name, environ)
    if value is None:
        return default
    lowered = value.lower()
    if lowered in _TRUE:
        return True
    if lowered in _FALSE:
        return False
    raise ImproperlyConfigured(f"{name} must be a boolean (true/false).")


def env_int(name, default, *, minimum=None, maximum=None, environ=os.environ):
    value = _raw(name, environ)
    if value is None:
        return default
    try:
        number = int(value)
    except ValueError as exc:
        raise ImproperlyConfigured(f"{name} must be an integer.") from exc
    _check_range(name, number, minimum, maximum)
    return number


def env_float(name, default, *, minimum=None, maximum=None, environ=os.environ):
    value = _raw(name, environ)
    if value is None:
        return default
    try:
        number = float(value)
    except ValueError as exc:
        raise ImproperlyConfigured(f"{name} must be a number.") from exc
    if not math.isfinite(number):
        raise ImproperlyConfigured(f"{name} must be a finite number.")
    _check_range(name, number, minimum, maximum)
    return number


def env_list(name, default="", environ=os.environ):
    value = _raw(name, environ)
    source = default if value is None else value
    return [item.strip() for item in source.split(",") if item.strip()]


def env_throttle_rate(name, default, environ=os.environ):
    value = env_str(name, default, environ)
    if not _RATE_RE.match(value):
        raise ImproperlyConfigured(f"{name} must look like '30/minute'.")
    return value


def _check_range(name, number, minimum, maximum):
    if minimum is not None and number < minimum:
        raise ImproperlyConfigured(f"{name} must be at least {minimum}.")
    if maximum is not None and number > maximum:
        raise ImproperlyConfigured(f"{name} must be at most {maximum}.")


def validate_origin(origin, *, name):
    if origin == "*" or "*" in origin:
        raise ImproperlyConfigured(f"{name} must list explicit origins; wildcards are not allowed.")
    parts = urlsplit(origin)
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        raise ImproperlyConfigured(f"{name} contains an invalid origin: {origin!r}.")
    if parts.username or parts.password or parts.path not in {"", "/"} or parts.query or parts.fragment:
        raise ImproperlyConfigured(f"{name} origins must be scheme://host[:port] only: {origin!r}.")
    return f"{parts.scheme}://{parts.netloc}".lower()


def validate_https_base_url(url, *, name):
    parts = urlsplit(url)
    if parts.scheme != "https" or not parts.hostname:
        raise ImproperlyConfigured(f"{name} must be an https:// URL.")
    if parts.username or parts.password or parts.query or parts.fragment:
        raise ImproperlyConfigured(f"{name} must not contain credentials, a query or a fragment.")
    return f"https://{parts.netloc.lower()}{parts.path.rstrip('/')}"


def validate_provider_base_url(url, *, name, allowed_hosts):
    url = validate_https_base_url(url, name=name)
    if urlsplit(url).hostname not in allowed_hosts:
        raise ImproperlyConfigured(f"{name} must use one of the provider's documented hosts.")
    return url


def _is_local_origin(origin):
    return urlsplit(origin).hostname in {"localhost", "127.0.0.1", "::1"}


def validate_production_settings(
    *, secret_key, allowed_hosts, cors_allowed_origins, csrf_trusted_origins, ssl_redirect, trust_forwarded_proto
):
    problems = []

    if not secret_key:
        problems.append("DJANGO_SECRET_KEY is required.")
    elif len(secret_key) < 50 or len(set(secret_key)) < 5 or secret_key.startswith("django-insecure"):
        problems.append("DJANGO_SECRET_KEY must be a random value of at least 50 characters.")

    if not allowed_hosts:
        problems.append("DJANGO_ALLOWED_HOSTS must list at least one host.")
    elif any(host == "*" for host in allowed_hosts):
        problems.append("DJANGO_ALLOWED_HOSTS must not contain '*'.")

    if not cors_allowed_origins:
        problems.append("CORS_ALLOWED_ORIGINS must list the frontend origin(s).")
    for name, origins in (("CORS_ALLOWED_ORIGINS", cors_allowed_origins), ("CSRF_TRUSTED_ORIGINS", csrf_trusted_origins)):
        insecure = [origin for origin in origins if origin.startswith("http://") and not _is_local_origin(origin)]
        if insecure:
            problems.append(f"{name} must use https:// outside localhost.")

    if ssl_redirect and not trust_forwarded_proto:
        problems.append(
            "DJANGO_SECURE_SSL_REDIRECT requires TRUST_X_FORWARDED_PROTO=True behind a TLS-terminating proxy; "
            "otherwise every request redirects in a loop."
        )

    if problems:
        raise ImproperlyConfigured("Invalid production configuration: " + " ".join(problems))
