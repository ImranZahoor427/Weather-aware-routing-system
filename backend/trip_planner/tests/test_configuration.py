import os
import secrets
import subprocess
import sys
from pathlib import Path

import pytest
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

from config.env import (
    env_bool,
    env_float,
    env_int,
    env_list,
    env_throttle_rate,
    validate_https_base_url,
    validate_origin,
    validate_production_settings,
)

BACKEND_DIR = Path(__file__).resolve().parents[2]
GOOD_SECRET = secrets.token_urlsafe(50)


@pytest.mark.parametrize(("raw", "expected"), [("True", True), ("1", True), ("on", True), ("false", False), ("0", False)])
def test_env_bool(raw, expected):
    assert env_bool("X", False, environ={"X": raw}) is expected


def test_env_bool_default_and_invalid():
    assert env_bool("X", True, environ={}) is True
    assert env_bool("X", True, environ={"X": "  "}) is True
    with pytest.raises(ImproperlyConfigured):
        env_bool("X", False, environ={"X": "maybe"})


def test_env_numbers_reject_garbage_and_out_of_range():
    assert env_int("X", 3, environ={"X": "7"}) == 7
    assert env_float("X", 1.0, environ={"X": "2.5"}) == 2.5
    for parser, raw in ((env_int, "seven"), (env_int, "-1"), (env_float, "nan"), (env_float, "inf"), (env_float, "abc")):
        with pytest.raises(ImproperlyConfigured):
            parser("X", 1, minimum=0, environ={"X": raw})


def test_env_list_trims_and_drops_empty_items():
    assert env_list("X", environ={"X": " a , ,b,"}) == ["a", "b"]
    assert env_list("X", "c,d", environ={}) == ["c", "d"]


def test_env_throttle_rate_format():
    assert env_throttle_rate("X", "5/minute", environ={}) == "5/minute"
    with pytest.raises(ImproperlyConfigured):
        env_throttle_rate("X", "5/minute", environ={"X": "lots"})


@pytest.mark.parametrize("origin", ["https://app.example.com", "http://localhost:5173", "HTTPS://App.Example.com"])
def test_valid_origins(origin):
    assert validate_origin(origin, name="CORS") == origin.lower()


@pytest.mark.parametrize(
    "origin", ["*", "https://*.vercel.app", "app.example.com", "https://app.example.com/path", "https://u:p@x.com", "ftp://x.com"]
)
def test_invalid_origins(origin):
    with pytest.raises(ImproperlyConfigured):
        validate_origin(origin, name="CORS")


def test_provider_base_url_must_be_plain_https():
    assert validate_https_base_url("https://api.open-meteo.com/", name="X") == "https://api.open-meteo.com"
    for url in ("http://api.open-meteo.com", "https://u:p@api.open-meteo.com", "https://x.com?a=1", "api.open-meteo.com"):
        with pytest.raises(ImproperlyConfigured):
            validate_https_base_url(url, name="X")


def production_kwargs(**overrides):
    values = {
        "secret_key": GOOD_SECRET,
        "allowed_hosts": ["api.example.com"],
        "cors_allowed_origins": ["https://app.example.com"],
        "csrf_trusted_origins": [],
        "ssl_redirect": True,
        "trust_forwarded_proto": True,
    }
    values.update(overrides)
    return values


def test_valid_production_settings_pass():
    validate_production_settings(**production_kwargs())


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"secret_key": ""}, "DJANGO_SECRET_KEY is required"),
        ({"secret_key": "short"}, "at least 50 characters"),
        ({"secret_key": "django-insecure-" + "a1b2c3d4e5" * 6}, "at least 50 characters"),
        ({"secret_key": "a" * 60}, "at least 50 characters"),
        ({"allowed_hosts": []}, "DJANGO_ALLOWED_HOSTS"),
        ({"allowed_hosts": ["*"]}, "must not contain '*'"),
        ({"cors_allowed_origins": []}, "CORS_ALLOWED_ORIGINS"),
        ({"cors_allowed_origins": ["http://app.example.com"]}, "https://"),
        ({"csrf_trusted_origins": ["http://app.example.com"]}, "CSRF_TRUSTED_ORIGINS"),
        ({"trust_forwarded_proto": False}, "redirect"),
    ],
)
def test_invalid_production_settings_fail_clearly(overrides, message):
    with pytest.raises(ImproperlyConfigured) as exc_info:
        validate_production_settings(**production_kwargs(**overrides))
    assert message in str(exc_info.value)


def test_errors_never_echo_the_secret():
    leaked = "django-insecure-" + "Zq9" * 20
    with pytest.raises(ImproperlyConfigured) as exc_info:
        validate_production_settings(**production_kwargs(secret_key=leaked))
    assert leaked not in str(exc_info.value)


def load_settings(env):
    clean = {key: value for key, value in os.environ.items() if not key.startswith(("DJANGO_", "CORS_", "CSRF_", "TRUST"))}
    clean.update({"DJANGO_SETTINGS_MODULE": "config.settings", "DJANGO_READ_DOTENV": "false", **env})
    code = (
        "from django.conf import settings as s; "
        "print(s.DEBUG, s.SECURE_SSL_REDIRECT, s.SECURE_PROXY_SSL_HEADER, s.SECURE_HSTS_SECONDS, "
        "s.SESSION_COOKIE_SECURE, s.CSRF_COOKIE_SECURE, sorted(s.ALLOWED_HOSTS))"
    )
    return subprocess.run(  # nosec B603
        [sys.executable, "-c", code], cwd=BACKEND_DIR, env=clean, capture_output=True, text=True, timeout=60
    )


def test_production_refuses_to_start_without_secret_key():
    result = load_settings({"DJANGO_DEBUG": "false", "DJANGO_SECRET_KEY": "", "CORS_ALLOWED_ORIGINS": "https://a.example.com"})

    assert result.returncode != 0
    assert "DJANGO_SECRET_KEY is required" in result.stderr


def test_production_refuses_wildcard_cors():
    result = load_settings({"DJANGO_DEBUG": "false", "DJANGO_SECRET_KEY": GOOD_SECRET, "CORS_ALLOWED_ORIGINS": "*"})

    assert result.returncode != 0
    assert "wildcards are not allowed" in result.stderr


def test_production_security_settings_for_render():
    result = load_settings(
        {
            "DJANGO_DEBUG": "false",
            "DJANGO_SECRET_KEY": GOOD_SECRET,
            "CORS_ALLOWED_ORIGINS": "https://app.example.com",
            "TRUST_X_FORWARDED_PROTO": "true",
            "DJANGO_SECURE_SSL_REDIRECT": "true",
            "DJANGO_SECURE_HSTS_SECONDS": "86400",
            "RENDER_EXTERNAL_HOSTNAME": "api.onrender.com",
        }
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == (
        "False True ('HTTP_X_FORWARDED_PROTO', 'https') 86400 True True ['127.0.0.1', 'api.onrender.com', 'localhost']"
    )


def test_debug_generates_a_random_local_secret():
    result = subprocess.run(  # nosec B603
        [sys.executable, "-c", "from django.conf import settings as s; print(len(s.SECRET_KEY), s.SECRET_KEY[:15])"],
        cwd=BACKEND_DIR,
        env={**os.environ, "DJANGO_SETTINGS_MODULE": "config.settings", "DJANGO_READ_DOTENV": "false",
             "DJANGO_DEBUG": "true", "DJANGO_SECRET_KEY": ""},
        capture_output=True, text=True, timeout=60,
    )
    length, prefix = result.stdout.split()
    assert int(length) >= 50 and prefix != "django-insecure"


def test_test_settings_are_production_mode():
    assert settings.DEBUG is False
    assert settings.SESSION_COOKIE_SECURE and settings.CSRF_COOKIE_SECURE
    assert settings.X_FRAME_OPTIONS == "DENY"
    assert settings.CACHES["default"]["BACKEND"].endswith("LocMemCache")
    assert settings.TRUSTED_PROXY_COUNT == 0
    assert "api.open-meteo.com" in settings.TRUSTED_PROVIDER_HOSTS


def test_route_result_store_is_a_bounded_expiring_file_cache():
    result = load_settings({"DJANGO_DEBUG": "true", "ROUTE_RESULT_CACHE_SECONDS": "900"})
    assert result.returncode == 0, result.stderr
    code = (
        "from django.conf import settings as s; c = s.CACHES['route_results']; "
        "print(c['BACKEND'].rsplit('.', 1)[-1], c['TIMEOUT'], c['OPTIONS']['MAX_ENTRIES'], "
        "s.API_THROTTLE_RATES['checkpoints'])"
    )
    clean = {k: v for k, v in os.environ.items() if not k.startswith(("DJANGO_", "ROUTE_RESULT"))}
    clean.update({"DJANGO_SETTINGS_MODULE": "config.settings", "DJANGO_READ_DOTENV": "false", "DJANGO_DEBUG": "true"})
    shown = subprocess.run(  # nosec B603
        [sys.executable, "-c", code], cwd=BACKEND_DIR, env=clean, capture_output=True, text=True, timeout=60
    )
    assert shown.returncode == 0, shown.stderr
    assert shown.stdout.strip() == "FileBasedCache 1800 64 30/minute"


@pytest.mark.parametrize(
    ("env", "message"),
    [
        ({"ROUTE_RESULT_CACHE_SECONDS": "30"}, "ROUTE_RESULT_CACHE_SECONDS"),
        ({"ROUTE_RESULT_CACHE_SECONDS": "99999"}, "ROUTE_RESULT_CACHE_SECONDS"),
        ({"ROUTE_RESULT_CACHE_DIR": "relative/dir"}, "ROUTE_RESULT_CACHE_DIR must be an absolute path"),
        ({"THROTTLE_RATE_CHECKPOINTS": "lots"}, "THROTTLE_RATE_CHECKPOINTS"),
    ],
)
def test_invalid_route_result_settings_fail_at_start_up(env, message):
    result = load_settings({"DJANGO_DEBUG": "true", **env})
    assert result.returncode != 0
    assert message in result.stderr


def _show_weather_settings(env):
    code = (
        "from django.conf import settings as s; "
        "print(s.WEATHER_PROVIDER, s.OPEN_METEO_BASE_URL, s.WEATHER_TIMEOUT_SECONDS, s.WEATHER_CACHE_TTL_SECONDS, "
        "s.WEATHER_BATCH_SIZE, s.WEATHER_MAX_CONCURRENCY, s.WEATHER_MAX_LOCATIONS_PER_TRIP, "
        "s.WEATHER_BUDGET_PER_MINUTE, s.WEATHER_BUDGET_PER_HOUR, s.WEATHER_BUDGET_PER_DAY, "
        "sorted(s.TRUSTED_PROVIDER_HOSTS), s.CACHES['weather']['OPTIONS']['MAX_ENTRIES'])"
    )
    clean = {k: v for k, v in os.environ.items() if not k.startswith(("DJANGO_", "WEATHER_", "OPEN_METEO"))}
    clean.update({"DJANGO_SETTINGS_MODULE": "config.settings", "DJANGO_READ_DOTENV": "false", "DJANGO_DEBUG": "true", **env})
    return subprocess.run(  # nosec B603
        [sys.executable, "-c", code], cwd=BACKEND_DIR, env=clean, capture_output=True, text=True, timeout=60
    )


def test_weather_defaults_need_no_key_and_trust_only_the_public_host():
    shown = _show_weather_settings({})
    assert shown.returncode == 0, shown.stderr
    assert shown.stdout.split("[")[0].split() == [
        "open_meteo", "https://api.open-meteo.com", "15.0", "900", "50", "3", "300", "300", "2400", "4800"
    ]
    assert "'api.heigit.org', 'api.open-meteo.com'" in shown.stdout
    assert shown.stdout.strip().endswith("5000")


def test_open_meteo_base_url_may_end_in_v1():
    shown = _show_weather_settings({"OPEN_METEO_BASE_URL": "https://api.open-meteo.com/v1/"})
    assert shown.returncode == 0, shown.stderr
    assert " https://api.open-meteo.com " in shown.stdout


@pytest.mark.parametrize(
    ("env", "message"),
    [
        ({"WEATHER_PROVIDER": "paid_weather"}, "WEATHER_PROVIDER must be 'open_meteo'"),
        ({"OPEN_METEO_BASE_URL": "https://customer-api.open-meteo.com"}, "OPEN_METEO_BASE_URL"),
        ({"OPEN_METEO_BASE_URL": "http://api.open-meteo.com"}, "OPEN_METEO_BASE_URL"),
        ({"OPEN_METEO_BASE_URL": "https://api.open-meteo.com/v2"}, "OPEN_METEO_BASE_URL"),
        ({"OPEN_METEO_BASE_URL": "https://evil.example.com"}, "OPEN_METEO_BASE_URL"),
        ({"WEATHER_BATCH_SIZE": "500"}, "WEATHER_BATCH_SIZE"),
        ({"WEATHER_MAX_CONCURRENCY": "0"}, "WEATHER_MAX_CONCURRENCY"),
        ({"WEATHER_TIMEOUT_SECONDS": "nan"}, "WEATHER_TIMEOUT_SECONDS"),
        ({"WEATHER_CACHE_TTL_SECONDS": "-1"}, "WEATHER_CACHE_TTL_SECONDS"),
        ({"WEATHER_BUDGET_PER_MINUTE": "700"}, "WEATHER_BUDGET_PER_MINUTE"),
        ({"WEATHER_BUDGET_PER_MINUTE": "500", "WEATHER_BUDGET_PER_HOUR": "400"}, "WEATHER_BUDGET_PER_MINUTE <="),
    ],
)
def test_invalid_weather_settings_fail_at_start_up(env, message):
    result = _show_weather_settings(env)
    assert result.returncode != 0
    assert message in result.stderr
