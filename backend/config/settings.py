import secrets
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

from trip_planner.constants import OPEN_METEO_HOSTS, ORS_API_HOSTS, WEATHER_PROVIDER_ID

from .env import (
    env_bool,
    env_float,
    env_int,
    env_list,
    env_str,
    env_throttle_rate,
    validate_origin,
    validate_production_settings,
    validate_provider_base_url,
)

BASE_DIR = Path(__file__).resolve().parent.parent

if env_bool("DJANGO_READ_DOTENV", True):
    load_dotenv(BASE_DIR / ".env")

DEBUG = env_bool("DJANGO_DEBUG", False)

SECRET_KEY = env_str("DJANGO_SECRET_KEY")
if not SECRET_KEY and DEBUG:
    SECRET_KEY = secrets.token_urlsafe(50)

ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1")
RENDER_EXTERNAL_HOSTNAME = env_str("RENDER_EXTERNAL_HOSTNAME")
if RENDER_EXTERNAL_HOSTNAME:
    ALLOWED_HOSTS.append(RENDER_EXTERNAL_HOSTNAME)

INSTALLED_APPS = [
    "django.contrib.staticfiles",
    "corsheaders",
    "rest_framework",
    "trip_planner",
]

MIDDLEWARE = [
    "trip_planner.middleware.RequestContextMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "trip_planner.middleware.RequestBodyLimitMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": ["django.template.context_processors.request"]},
    },
]

WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "db.sqlite3",
    }
}

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "truckroute-throttle",
    },
    "geocoding": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "truckroute-geocoding",
        "OPTIONS": {"MAX_ENTRIES": 1000},
    },
    "routing": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "truckroute-routing",
        "OPTIONS": {"MAX_ENTRIES": 32},
    },
}

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

MAX_REQUEST_BODY_BYTES = 32 * 1024
DATA_UPLOAD_MAX_MEMORY_SIZE = MAX_REQUEST_BODY_BYTES
DATA_UPLOAD_MAX_NUMBER_FIELDS = 100
FILE_UPLOAD_MAX_MEMORY_SIZE = 0
MAX_JSON_DEPTH = 8

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"],
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_PARSER_CLASSES": ["trip_planner.parsers.SafeJSONParser"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"]
    + (["rest_framework.renderers.BrowsableAPIRenderer"] if DEBUG else []),
    "DEFAULT_THROTTLE_CLASSES": ["trip_planner.throttles.GeneralApiThrottle"],
    "EXCEPTION_HANDLER": "trip_planner.exceptions.api_exception_handler",
    "STRICT_JSON": True,
}

API_THROTTLE_RATES = {
    "api": env_throttle_rate("THROTTLE_RATE_API", "120/minute"),
    "geocoding": env_throttle_rate("THROTTLE_RATE_GEOCODING", "30/minute"),
    "trip_planning": env_throttle_rate("THROTTLE_RATE_TRIP_PLANNING", "5/minute"),
    "checkpoints": env_throttle_rate("THROTTLE_RATE_CHECKPOINTS", "30/minute"),
    "forecast": env_throttle_rate("THROTTLE_RATE_FORECAST", "10/minute"),
}

TRUSTED_PROXY_COUNT = env_int("TRUSTED_PROXY_COUNT", 0, minimum=0, maximum=5)

CORS_ALLOWED_ORIGINS = [
    validate_origin(origin, name="CORS_ALLOWED_ORIGINS")
    for origin in env_list("CORS_ALLOWED_ORIGINS", "http://localhost:5173")
]
CORS_URLS_REGEX = r"^/api/.*$"
CORS_ALLOW_CREDENTIALS = False
CORS_ALLOW_METHODS = ["GET", "POST", "OPTIONS"]
CORS_ALLOW_HEADERS = ["accept", "content-type"]
CORS_EXPOSE_HEADERS = ["x-request-id", "retry-after"]
CORS_PREFLIGHT_MAX_AGE = 3600

CSRF_TRUSTED_ORIGINS = [
    validate_origin(origin, name="CSRF_TRUSTED_ORIGINS") for origin in env_list("CSRF_TRUSTED_ORIGINS", "")
]
CSRF_COOKIE_HTTPONLY = True
CSRF_FAILURE_VIEW = "config.urls.csrf_failure"

ORS_API_KEY = env_str("ORS_API_KEY")
ORS_BASE_URL = validate_provider_base_url(
    env_str("ORS_BASE_URL", "https://api.heigit.org"),
    name="ORS_BASE_URL",
    allowed_hosts=ORS_API_HOSTS,
)
GEOCODING_CACHE_SECONDS = env_int("GEOCODING_CACHE_SECONDS", 900, minimum=0, maximum=3600)
ROUTING_CACHE_SECONDS = env_int("ROUTING_CACHE_SECONDS", 180, minimum=0, maximum=600)

ROUTE_RESULT_CACHE_SECONDS = env_int("ROUTE_RESULT_CACHE_SECONDS", 1800, minimum=60, maximum=7200)
ROUTE_RESULT_CACHE_DIR = env_str(
    "ROUTE_RESULT_CACHE_DIR", str(Path(tempfile.gettempdir()) / "truckroute-route-results")
)
if not Path(ROUTE_RESULT_CACHE_DIR).is_absolute():
    raise ImproperlyConfigured("ROUTE_RESULT_CACHE_DIR must be an absolute path.")
CACHES["route_results"] = {
    "BACKEND": "django.core.cache.backends.filebased.FileBasedCache",
    "LOCATION": ROUTE_RESULT_CACHE_DIR,
    "TIMEOUT": ROUTE_RESULT_CACHE_SECONDS,
    "OPTIONS": {"MAX_ENTRIES": 64},
}

WEATHER_PROVIDER = env_str("WEATHER_PROVIDER", WEATHER_PROVIDER_ID)
if WEATHER_PROVIDER != WEATHER_PROVIDER_ID:
    raise ImproperlyConfigured(f"WEATHER_PROVIDER must be {WEATHER_PROVIDER_ID!r} (the only supported provider).")
_open_meteo_url = validate_provider_base_url(
    env_str("OPEN_METEO_BASE_URL", "https://api.open-meteo.com"),
    name="OPEN_METEO_BASE_URL",
    allowed_hosts=OPEN_METEO_HOSTS,
)
if urlsplit(_open_meteo_url).path not in ("", "/v1"):
    raise ImproperlyConfigured("OPEN_METEO_BASE_URL must be https://api.open-meteo.com (optionally ending in /v1).")
OPEN_METEO_BASE_URL = _open_meteo_url.removesuffix("/v1")
WEATHER_TIMEOUT_SECONDS = env_float("WEATHER_TIMEOUT_SECONDS", 15.0, minimum=1, maximum=30)
WEATHER_TOTAL_TIMEOUT_SECONDS = env_float("WEATHER_TOTAL_TIMEOUT_SECONDS", 25.0, minimum=5, maximum=60)
WEATHER_CACHE_TTL_SECONDS = env_int("WEATHER_CACHE_TTL_SECONDS", 900, minimum=0, maximum=3600)
WEATHER_BATCH_SIZE = env_int("WEATHER_BATCH_SIZE", 50, minimum=1, maximum=100)
WEATHER_MAX_CONCURRENCY = env_int("WEATHER_MAX_CONCURRENCY", 3, minimum=1, maximum=4)
WEATHER_MAX_LOCATIONS_PER_TRIP = env_int("WEATHER_MAX_LOCATIONS_PER_TRIP", 300, minimum=1, maximum=1200)
WEATHER_BUDGET_PER_MINUTE = env_int("WEATHER_BUDGET_PER_MINUTE", 300, minimum=1, maximum=600)
WEATHER_BUDGET_PER_HOUR = env_int("WEATHER_BUDGET_PER_HOUR", 2400, minimum=1, maximum=5000)
WEATHER_BUDGET_PER_DAY = env_int("WEATHER_BUDGET_PER_DAY", 4800, minimum=1, maximum=10000)
if not WEATHER_BUDGET_PER_MINUTE <= WEATHER_BUDGET_PER_HOUR <= WEATHER_BUDGET_PER_DAY:
    raise ImproperlyConfigured("WEATHER_BUDGET_PER_MINUTE <= _PER_HOUR <= _PER_DAY is required.")
CACHES["weather"] = {
    "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
    "LOCATION": "truckroute-weather",
    "OPTIONS": {"MAX_ENTRIES": 5000},
}

FORECAST_CORRIDOR_HALF_WIDTH_MILES = env_float("FORECAST_CORRIDOR_HALF_WIDTH_MILES", 15.0, minimum=0, maximum=50)
FORECAST_CORRIDOR_SPACING_MILES = env_float("FORECAST_CORRIDOR_SPACING_MILES", 25.0, minimum=5, maximum=100)
FORECAST_MAX_SAMPLES = env_int("FORECAST_MAX_SAMPLES", 120, minimum=20, maximum=300)
if FORECAST_MAX_SAMPLES > WEATHER_MAX_LOCATIONS_PER_TRIP:
    raise ImproperlyConfigured("FORECAST_MAX_SAMPLES must not exceed WEATHER_MAX_LOCATIONS_PER_TRIP.")
EXTERNAL_API_TIMEOUT_SECONDS = env_float("EXTERNAL_API_TIMEOUT_SECONDS", 15.0, minimum=1, maximum=60)
EXTERNAL_API_MAX_RESPONSE_BYTES = 10 * 1024 * 1024
EXTERNAL_API_MAX_CONNECTIONS = 10
EXTERNAL_API_MAX_CONCURRENCY = 4

TRUSTED_PROVIDER_HOSTS = frozenset(
    {
        urlsplit(ORS_BASE_URL).hostname,
        urlsplit(OPEN_METEO_BASE_URL).hostname,
    }
)

SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "no-referrer"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"

TRUST_X_FORWARDED_PROTO = env_bool("TRUST_X_FORWARDED_PROTO", False)

if not DEBUG:
    SECURE_SSL_REDIRECT = env_bool("DJANGO_SECURE_SSL_REDIRECT", False)
    SECURE_REDIRECT_EXEMPT = [r"^api/v1/health/$"]
    SECURE_HSTS_SECONDS = env_int("DJANGO_SECURE_HSTS_SECONDS", 0, minimum=0)
    SECURE_HSTS_INCLUDE_SUBDOMAINS = False
    SECURE_HSTS_PRELOAD = False
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    if TRUST_X_FORWARDED_PROTO:
        SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

    validate_production_settings(
        secret_key=SECRET_KEY,
        allowed_hosts=ALLOWED_HOSTS,
        cors_allowed_origins=CORS_ALLOWED_ORIGINS,
        csrf_trusted_origins=CSRF_TRUSTED_ORIGINS,
        ssl_redirect=SECURE_SSL_REDIRECT,
        trust_forwarded_proto=TRUST_X_FORWARDED_PROTO,
    )

LOG_LEVEL = env_str("LOG_LEVEL", "INFO").upper()

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {
        "request_id": {"()": "trip_planner.middleware.RequestIdLogFilter"},
        "strip_traceback": {"()": "trip_planner.middleware.StripTracebackFilter"},
        "redact_secrets": {"()": "trip_planner.middleware.RedactSecretsFilter"},
    },
    "formatters": {
        "standard": {"format": "%(asctime)s %(levelname)s [%(request_id)s] %(name)s: %(message)s"},
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "standard",
            "filters": ["request_id", "redact_secrets"],
        },
        "console_brief": {
            "class": "logging.StreamHandler",
            "formatter": "standard",
            "filters": ["request_id", "strip_traceback", "redact_secrets"],
        },
    },
    "root": {"handlers": ["console"], "level": LOG_LEVEL},
    "loggers": {
        "django.request": {"level": "ERROR"},
        "django.security.DisallowedHost": {"handlers": ["console_brief"], "level": "WARNING", "propagate": False},
        "django.server": {"handlers": [], "level": "CRITICAL", "propagate": False},
        "httpx": {"level": "WARNING"},
        "httpcore": {"level": "WARNING"},
    },
}
