import os
import secrets

os.environ.update(
    {
        "DJANGO_READ_DOTENV": "false",
        "DJANGO_DEBUG": "false",
        "DJANGO_SECRET_KEY": secrets.token_urlsafe(50),
        "DJANGO_ALLOWED_HOSTS": "localhost,127.0.0.1",
        "CORS_ALLOWED_ORIGINS": "http://localhost:5173",
        "CSRF_TRUSTED_ORIGINS": "",
        "TRUSTED_PROXY_COUNT": "0",
        "TRUST_X_FORWARDED_PROTO": "false",
        "DJANGO_SECURE_SSL_REDIRECT": "false",
        "DJANGO_SECURE_HSTS_SECONDS": "0",
        "ORS_API_KEY": "",
        "OPEN_METEO_BASE_URL": "https://api.open-meteo.com",
        "LOG_LEVEL": "WARNING",
    }
)

from .settings import *  # noqa: E402,F401,F403

CACHES["route_results"] = {  # noqa: F405
    "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
    "LOCATION": "truckroute-route-results-test",
    "OPTIONS": {"MAX_ENTRIES": 64},
}
