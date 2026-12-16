# Backend: TruckRoute Pro API

Stateless Django REST Framework API for TruckRoute Pro. It owns all routing, weather, risk and recommendation logic. Provider credentials live only here.

## Setup (Windows PowerShell)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1          # optional; or call .\.venv\Scripts\python.exe directly
python -m pip install -r requirements-dev.txt   # production deps + pytest, pip-audit, Bandit
Copy-Item .env.example .env           # defaults suit local development (DEBUG on)
python manage.py runserver            # http://localhost:8000
```

If script execution is disabled, skip `Activate.ps1` and use `.\.venv\Scripts\python.exe` in place of `python`. Production installs only `requirements.txt`.

No `migrate` step is needed: there are no models, sessions or admin.

Health check: <http://localhost:8000/api/v1/health/> returns `{"status":"ok"}`.

## Tests and checks

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe manage.py check
.\.venv\Scripts\python.exe -m pip_audit -r requirements.txt
.\.venv\Scripts\python.exe -m bandit -r config trip_planner -x trip_planner/tests
```

Tests use `config/settings_test.py` (set in `pytest.ini`), which ignores any local `.env`. Bandit needs `$env:PYTHONIOENCODING="utf-8"` on consoles that are not UTF-8.

## Environment variables

See [.env.example](.env.example) for comments. Invalid values stop start-up with a message naming the variable (never its value).

| Variable | Default | Purpose |
|---|---|---|
| `DJANGO_SECRET_KEY` | random per process if DEBUG on | Required (≥ 50 chars) when DEBUG is off |
| `DJANGO_DEBUG` | `False` | Local development only |
| `DJANGO_ALLOWED_HOSTS` | `localhost,127.0.0.1` | Comma-separated; `*` refused in production. Render's hostname is added automatically. |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173` | Comma-separated frontend origins (https outside localhost) |
| `CSRF_TRUSTED_ORIGINS` | empty | Same format; usually empty (the API uses no cookies) |
| `ORS_API_KEY` | empty | openrouteservice (HeiGIT) routing and geocoding, free plan. Sent only in the `Authorization` header. Without it, search and planning return `503 PROVIDER_NOT_CONFIGURED`. |
| `ORS_BASE_URL` | `https://api.heigit.org` | Must be https on `api.heigit.org` (the retired `api.openrouteservice.org` is refused) |
| `GEOCODING_CACHE_SECONDS` | `900` | 0–3600; 0 disables |
| `ROUTING_CACHE_SECONDS` | `180` | 0–600; 0 disables |
| `OPEN_METEO_BASE_URL` | `https://api.open-meteo.com` | Weather API (https only) |
| `EXTERNAL_API_TIMEOUT_SECONDS` | `15` | Provider read timeout, 1–60 |
| `LOG_LEVEL` | `INFO` | Replaces Phase 1's `DJANGO_LOG_LEVEL` |
| `TRUST_X_FORWARDED_PROTO` | `False` | Set `True` only behind a TLS-terminating proxy (Render) |
| `DJANGO_SECURE_SSL_REDIRECT` | `False` | Production HTTPS redirect; requires the setting above |
| `DJANGO_SECURE_HSTS_SECONDS` | `0` | HSTS max-age in production |
| `TRUSTED_PROXY_COUNT` | `0` | Proxies trusted in `X-Forwarded-For` for rate limiting (Render: 1) |
| `THROTTLE_RATE_API` / `_GEOCODING` / `_TRIP_PLANNING` | `120/minute` / `30/minute` / `5/minute` | Per-client-IP limits |

## Layout

```text
config/
  settings.py          Env-driven settings, security, logging
  env.py               Strict env parsing + production validation
  urls.py              URL root, JSON 400/403/404/500 + CSRF failure handlers
  settings_test.py     Test settings (no .env)
trip_planner/
  views.py urls.py     Thin API layer: health, geocoding/search, trips/plan, trips/checkpoints
  serializers.py       Strict serializers (unknown fields rejected)
  validators.py        Pure input validators
  parsers.py           JSON parser with a depth cap
  middleware.py        Request ID + access log; request body limit
  throttles.py         Per-IP scoped throttles, proxy-aware client IP
  exceptions.py        Error envelope + typed application/provider errors
  constants.py         Validation, provider and risk constants (thresholds, load rules: defined once)
  domain.py            Frozen dataclasses: GeocodedLocation, Route, RouteSection, TravelProfile, Checkpoint, …
  providers/           http_client.py (hardened HTTPX client), ors_common.py, ors_geocoding.py, ors_routing.py, open_meteo.py
  services/            caching.py, geocoding_service.py, routing_service.py, eta_service.py, checkpoint_service.py,
                       route_store.py, weather_service.py, weather_matching_service.py,
                       risk_engine.py, route_analysis_service.py, recommendation_engine.py (Section 05),
                       trip_service.py (orchestration)
  utils/               geometry.py, geodesic.py, units.py (exact weather conversion), datetime_utils.py, weather_codes.py
  tests/               pytest suite
```

See the [root README](../README.md) for architecture and risk rules, and the [pre-deployment audit](../docs/PRE_DEPLOYMENT_AUDIT.md) for the endpoint inventory and security review.
