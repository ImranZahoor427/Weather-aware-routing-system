# TruckRoute Pro: Weather-Aware Truck Routing

TruckRoute Pro helps a truck driver choose the safest of several routes. It forecasts wind, rain and snowfall at each checkpoint for the hour the truck is expected there, applies load-dependent wind rules, and recommends a route by Severe miles, then High miles, then average risk, then travel time. A corridor weather map with a 0–48 hour forecast slider shows how conditions develop along the routes.

| | |
|---|---|
| Live application | Not yet available. To be added after deployment and verification ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)). |
| Walkthrough video | Not yet available. To be added once recorded ([docs/LOOM_WALKTHROUGH.md](docs/LOOM_WALKTHROUGH.md) is the script). |
| Status | Application complete and audited ([docs/FINAL_AUDIT.md](docs/FINAL_AUDIT.md)); deployment configured, not yet deployed. |

## Assessment objective

Build a full-stack application that:
- takes an origin, destination, departure date and time, and cargo load weight;
- generates three route options with a routing API;
- samples weather every 10, 25 or 50 miles at each checkpoint's ETA;
- classifies risk with the given weather and load rules;
- recommends a route by a fixed ranking;
- shows routes, checkpoints, risk, ETAs, a corridor weather heatmap and a 0–48 h forecast slider on an interactive map.

The original brief is in [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).

## Features

- **Trip input:**
  - location search with autocomplete;
  - departure date, time and time zone (daylight-saving gaps and overlaps handled);
  - load weight;
  - checkpoint interval of 10, 25 or 50 mi (default 25).
- **Routes:**
  - heavy-goods-vehicle routes from openrouteservice;
  - up to three distinct options, labelled by how each was generated;
  - near-duplicates removed, and fewer than three reported, never invented.
- **Checkpoints and ETAs:** at every interval along the provider's road geometry, plus the destination. ETAs come from the provider's per-step durations.
- **Weather at ETA:** Open-Meteo hourly forecasts matched to each checkpoint's ETA. Missing or out-of-range data is *Unavailable*, never zero or Low.
- **Risk:** the assessment's wind, rain and snow thresholds and load rules per checkpoint; risk segments; Severe and High miles; a distance-weighted average.
- **Recommendation:** by the fixed ranking, or none, with the reason. Routes with No Travel or incomplete weather are excluded.
- **Map:** routes in identity colours, the selected route in risk colours, checkpoints with popups (ETA, measurements, reasons), fit and layer controls, and a legend.
- **Views:** route cards, side-by-side comparison, checkpoint table or timeline, trip summary, No Travel and no-recommendation warnings.
- **Weather map:**
  - corridor samples along and 15 mi beside every route;
  - layers for combined risk, wind, rain and snowfall;
  - show/hide and opacity;
  - a 0–48 h slider with playback that runs locally, with no network request.
- **Edit Trip:** a new departure, load or interval re-analyses the same routes without a new routing request.
- **Responsive:** desktop, tablet and phone (bottom sheet, touch targets ≥ 44 px). Keyboard accessible, with text labels on every colour.

## Screenshots

All captured from the running application, not mock-ups.

| | |
|---|---|
| ![Route options](docs/ui-previews/section-08a-routes-1920.png) **Route options** (live) | ![Comparison](docs/ui-previews/section-08a-compare-1920.png) **Route comparison** (live) |
| ![Route details](docs/ui-previews/section-08a-details-1920.png) **Checkpoint details** (live) | ![Weather map](docs/ui-previews/section-08a-weather-map-1920.png) **Corridor weather map, +0 h** (live) |
| ![Forecast +48 h](docs/ui-previews/section-08a-forecast-48h-1280.png) **Forecast at +48 h** (live) | ![Trip summary](docs/ui-previews/section-08a-summary-1920.png) **Trip summary** (live) |
| ![No Travel](docs/ui-previews/section-06-plan-mixed-1280.png) **No Travel exclusion** (*synthetic test fixture*) | ![Phone](docs/ui-previews/section-07-forecast-mobile.png) **Phone, 390 px** (live) |

"Live" means real openrouteservice and Open-Meteo data, captured on 2026-12-08, when the weather was calm. "Synthetic test fixture" means a backend response captured with mocked providers and invented weather, used because no live hazard occurred. More captures: [docs/ui-previews/](docs/ui-previews/) and [docs/UI_SCREEN_INVENTORY.md](docs/UI_SCREEN_INVENTORY.md).

## Technology

| Part | Stack |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS v4, MapLibre GL JS with OpenFreeMap (Positron) tiles, Axios, lucide-react; Vitest and React Testing Library; ESLint |
| Backend | Python 3.14, Django 6, Django REST Framework, HTTPX, GeographicLib, django-cors-headers, Gunicorn; pytest-django |
| Providers | openrouteservice by HeiGIT (Directions v2 `driving-hgv`, Pelias geocoder) at `api.heigit.org`; Open-Meteo Forecast API (keyless, non-commercial) |
| Hosting (configured) | Vercel (frontend), Render (backend), GitHub Actions CI (tests and build only) |

## Architecture

```text
Browser ──HTTPS/JSON──▶ Django API (stateless, no database) ──▶ openrouteservice (routes, geocoding)
React SPA on Vercel      views → services → providers → utils   └─▶ Open-Meteo (hourly forecasts)
```

- The **backend** is the only place where routes are analysed. Checkpoints, ETAs, weather matching, risk, recommendation and corridor forecast all live in pure, tested services. Provider formats stay inside `providers/`, and all outbound calls go through one allowlisting HTTP client.
- The **frontend** displays the backend's results and never re-implements the rules.
- Route sets are kept for 30 minutes in a file cache so that an edit can re-analyse them. Weather, geocoding and routing are cached in memory.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```text
frontend/   React app (own package.json, tests, .env.example, vercel.json)
backend/    Django API (own requirements, tests, .env.example)
docs/       Requirements, architecture, API contract, risk rules, assumptions, testing, security, deployment, audit
render.yaml Render Blueprint for the backend
.github/    CI workflow (tests and build; no deployment)
CLAUDE.md   Project instructions for AI-assisted development
```

## Local development

Requirements: **Python 3.14** (tested with 3.14.7), **Node.js 22** (tested with 22.19.0, npm 11.6.2), Git. Commands for Windows PowerShell; on macOS or Linux use `source .venv/bin/activate` and `cp`.

Backend (terminal 1):

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1                  # or call .\.venv\Scripts\python.exe directly
python -m pip install -r requirements-dev.txt # app + test and audit tools (production: requirements.txt)
Copy-Item .env.example .env                   # local defaults (DEBUG on); then add ORS_API_KEY
python manage.py runserver                    # http://localhost:8000/api/v1/health/ -> {"status":"ok"}
```

No migrations are needed: the API has no database models and stores nothing.

**openrouteservice key (free).** Sign up at <https://account.heigit.org>; no billing details are needed. Copy the API key of the free plan into `backend/.env` as `ORS_API_KEY=…`. It stays on the server: it is sent only in the `Authorization` header to `api.heigit.org`, and is never put in the frontend. Without it, location search and planning answer `503 PROVIDER_NOT_CONFIGURED`. Open-Meteo and the map need no key.

Frontend (terminal 2):

```powershell
cd frontend
npm ci
Copy-Item .env.example .env.local   # optional: the defaults already point at http://localhost:8000/api/v1
npm run dev                          # http://localhost:5173 (Home) and /plan (planner)
```

**Demo mode** (`VITE_ENABLE_DEMO_MODE=true`) builds the frontend against labelled synthetic sample data, for design review without a backend. Every screen says "Demo Data". It is off by default, never a fallback for a failing API, removed from real builds, and refused by Vercel builds ([docs/FRONTEND_BACKEND_INTEGRATION.md](docs/FRONTEND_BACKEND_INTEGRATION.md)).

## Environment variables

| App | Required | Optional (safe defaults) |
|---|---|---|
| Backend ([.env.example](backend/.env.example)) | `ORS_API_KEY`; in production also `DJANGO_DEBUG=False`, `DJANGO_SECRET_KEY` (≥ 50 chars), `CORS_ALLOWED_ORIGINS`, and the HTTPS and proxy settings | `DJANGO_ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, cache TTLs, `WEATHER_*` (timeouts, batch size, concurrency, location cap, usage budget), `FORECAST_*` (corridor), `THROTTLE_RATE_*`, `EXTERNAL_API_TIMEOUT_SECONDS`, `LOG_LEVEL` |
| Frontend ([.env.example](frontend/.env.example)) | `VITE_API_BASE_URL` (hosted builds: the https API URL) | `VITE_MAP_STYLE_URL`, `VITE_ENABLE_DEMO_MODE` (default `false`) |

With `DJANGO_DEBUG=False`, the backend refuses to start on an unsafe configuration: a missing or weak secret key, `*` hosts, or non-https origins. Errors name the variable, never its value. `VITE_*` values are public; never put keys there.

## API overview

Base path `/api/v1`, JSON only. Errors use `{"error": {"code", "message", "details", "request_id"}}`. Full schemas: [docs/API_CONTRACT.md](docs/API_CONTRACT.md).

| Endpoint | Purpose |
|---|---|
| `GET /health/` | Liveness (no provider calls) |
| `GET /geocoding/search/?q=` | Location suggestions |
| `POST /trips/plan/` | Routes, checkpoints, ETAs, checkpoint weather, risk, recommendation; returns a `route_set` id valid for 30 min |
| `POST /trips/checkpoints/` | Re-analyse the stored routes at another interval, departure or load, with no routing request |
| `POST /trips/forecast/` | 0–48 h corridor forecast for the stored routes (display only; never changes the trip risk) |

Search and trip endpoints have per-IP rate limits (e.g. trip planning 5/min; health is not limited).

## Risk and load rules

| Condition | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (mph) | < 25 | 25 to < 35 | 35 to < 45 | 45 to < 55 | ≥ 55 |
| Rain (in/hr) | < 0.10 | 0.10 to < 0.25 | 0.25 to < 0.50 | 0.50 to 1.00 | > 1.00 |
| Snow (in/hr) | < 0.50 | 0.50 to < 1.00 | 1.00 to < 2.00 | 2.00 to 3.00 | > 3.00 |

**Load rules.** These apply to wind only and can only raise its level. The load must be strictly greater than the threshold.
- Wind ≥ 55 mph → No Travel, whatever the load.
- Wind 45 to < 55 mph with a load over 30,000 lb → No Travel.
- Wind 35 to < 45 mph with a load over 40,000 lb → Severe.

**How risk is combined:**
- Scores: Low 0, Moderate 1, High 2, Severe 3, No Travel 4.
- Checkpoint risk = the highest of wind (after the load rules), rain and snow.
- Missing weather is *Unavailable*: no score, never Low.
- Shared boundaries go to the higher band, so exactly 1.00 in/hr rain and 3.00 in/hr snow stay Severe.

**Reading the bands:**
- **Wind:** the assessment writes wind bands as whole numbers (25–34, 35–44, 45–54). They are read as continuous ranges, so 34.99 mph is Moderate and 35.00 mph is High. Speeds are never rounded before they are classified.
- **Rain and snow:** where two ranges share a boundary (0.25, 0.50, 1.00 in/hr rain; 1.0, 2.0, 3.0 in/hr snow), the value goes to the higher risk. Only values strictly above 1.00 in/hr rain or 3.00 in/hr snow are No Travel.
- **Load:** exactly 30,000 lb or exactly 40,000 lb does not trigger a load rule.

**How weather is measured:**
- **Wind:** the sustained 10 m wind speed (`wind_speed_10m`), requested in mph. Gusts are not used.
- **Rain:** liquid rain plus showers over the hour (`rain` + `showers`), mm converted to in/hr. Snowfall is not counted as rain.
- **Snow:** snowfall depth (`snowfall`), cm converted to in/hr. This is depth, not water equivalent.
- **Units:** conversions use the units Open-Meteo reports in each response, with exact decimal factors (1 in = 25.4 mm = 2.54 cm; 1 mph = 0.44704 m/s).
- **Timing:** wind is interpolated linearly between the two forecast hours around the checkpoint ETA. Rain and snow use the hour that contains the ETA. Current weather is never used in place of the ETA forecast.

Full rules and decisions: [docs/RISK_RULES.md](docs/RISK_RULES.md), [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md).

## Recommendation

1. A segment between two checkpoints takes the higher risk of its ends. Risk miles use the actual segment distances, and the average risk is weighted by distance.
2. A route with any No Travel checkpoint, or with incomplete weather, is not eligible.
3. Eligible routes are ranked by fewest Severe miles, then fewest High miles, then lowest average risk, then shortest travel time. The response names the deciding criterion.
4. If no route is eligible, nothing is recommended, and the reason is shown.

The recommendation is a decision aid, not a guarantee of safe travel.

## Checkpoints and ETAs

- **Checkpoints:** at 0, I, 2I … miles along the provider's full-resolution road geometry, plus the destination. Distances are geodesic (WGS84), scaled to the provider's route distance.
- **ETAs:** departure plus elapsed time, preferring the provider's per-step durations. If those don't fit the geometry, the app falls back to per-segment durations, then to distance-proportional time.
- **Validation:** geometry more than 5 % off the provider's distance is rejected.
- **What is not modelled:** traffic, rest breaks or weather delays; the UI says so.

Details: [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md#checkpoints-and-etas).

## Weather heatmap and forecast

- **Sampling:** the backend samples each route's stored geometry every 25 mi, on the road and 15 mi to each side. Samples are merged across routes, with at most 120 per trip; longer trips get wider spacing, which is labelled.
- **Data:** an hourly forecast for hours 0–48, starting at the current UTC hour: wind, rain, snowfall and combined risk with the trip's load rules.
- **Loading:** fetched once per route set and load. The slider and playback then only redraw the map layer.
- **Separation:** this forecast is for situational awareness. It never changes checkpoint risk, ETAs or the recommendation, which use the weather at each checkpoint's ETA.

## Testing

```powershell
# backend/
python -m pytest -q
python manage.py check
python -m pip_audit -r requirements.txt
python -m bandit -r config trip_planner -x trip_planner/tests

# frontend/
npm run lint
npm test
npm run build
npm audit
```

Providers are mocked in tests, so no keys are needed. Latest executed results, browser verification and live checks are in [docs/TESTING.md](docs/TESTING.md) and [docs/FINAL_AUDIT.md](docs/FINAL_AUDIT.md). CI runs the same checks on every push.

## Deployment

The frontend deploys to Vercel and the backend to Render (Blueprint `render.yaml`), both on free plans. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) has the exact steps, environment variables, deployment order, smoke tests and troubleshooting.

## Known limitations

- **Fewer than three routes:** the hosted openrouteservice API computes alternatives only for trips up to 100 km. Longer trips use three routing options (standard, shortest, avoid highways). If those coincide, fewer routes are shown, with a notice; routes are never invented.
- **Weather budget:** the Open-Meteo free API is non-commercial and rate-limited. The service caps its use (500 locations a minute in production), so a burst of plans, or a very long three-route trip at 10 mi, can get partly *Unavailable* weather. Such routes are labelled and not recommended.
- **Free hosting:**
  - Render's free service sleeps after 15 idle minutes and takes about a minute to wake; the planner shows a notice.
  - Its 0.1 CPU makes long plans slow.
  - Trip data kept for edits is lost when it restarts; the app then plans again.
- **Not modelled:** no live traffic, rest breaks or weather delays in ETAs. Vehicle height, weight and hazardous-cargo restrictions are not checked: the assessment gives cargo load, not vehicle dimensions.
- **Forecast spacing:** the corridor forecast is sampled, and weather between samples is not shown.
- **Verification scope:** testing used emulated phones in Edge, with no real-device, Safari or Firefox testing and no automated WCAG scan. Severe and No Travel display was verified with synthetic fixtures, because live weather was calm.

## Documentation

[Requirements](docs/REQUIREMENTS.md) · [Architecture](docs/ARCHITECTURE.md) · [API contract](docs/API_CONTRACT.md) · [Risk rules](docs/RISK_RULES.md) · [Assumptions](docs/ASSUMPTIONS.md) · [Testing](docs/TESTING.md) · [Security](docs/SECURITY.md) · [Deployment](docs/DEPLOYMENT.md) · [Final audit](docs/FINAL_AUDIT.md) · [Walkthrough script](docs/LOOM_WALKTHROUGH.md) · [Submission checklist](docs/SUBMISSION_CHECKLIST.md) · [UI guidelines](docs/UI_DESIGN_GUIDELINES.md) · [Screen inventory](docs/UI_SCREEN_INVENTORY.md) · [Frontend–backend integration](docs/FRONTEND_BACKEND_INTEGRATION.md) · [Progress](docs/PROGRESS.md)

Attribution: routes and geocoding © openrouteservice.org by HeiGIT; map data © OpenStreetMap contributors; tiles by OpenFreeMap / OpenMapTiles; weather data by Open-Meteo.com.
