# Pre-deployment audit

**Date:** 2026-12-15 · **Commit audited:** `284d1a8`, plus the fixes listed in §13 (uncommitted) · **Verdict:** READY WITH DOCUMENTED LIMITATIONS (§20)

All results below come from commands and browser sessions executed during this audit. "Live" means real openrouteservice (ORS) and Open-Meteo responses through the local API. "Mocked" means automated tests with stubbed providers. Nothing here is estimated.

## 1. Executive summary

- **Assessment requirements:**
  - 15 of 16 PASS.
  - Three route options is PARTIAL: openrouteservice computes alternatives only up to 100 km straight-line, and on some corridors only one distinct truck road exists. The app reports fewer routes rather than inventing them.
- **Bugs found:** 3, all fixed with regression tests:
  - A failed **Update weather** was silent on the Compare, Weather Map and Summary views.
  - On short landscape screens the map legend opened over about 36% of the map.
  - Location search buried cities typed by their local name: "München" didn't list Munich, and "Wien" showed Vienna only after several Austrian towns.
- **No risk engine, routing or security defects were found.**
- **Final verification:**

  | Area | Tests | Checks |
  |---|---|---|
  | Backend | 1,193 passed | Django check, `check --deploy`, Bandit and pip-audit clean |
  | Frontend | 323 passed | ESLint clean, build succeeds, npm audit 0 vulnerabilities |
  | Clean install | Backend and frontend suites pass | Installed from tracked files only into an empty folder |
- **Before deploying:** follow [DEPLOYMENT.md](DEPLOYMENT.md). Set the three Render secrets and the Vercel API URL, then run the smoke test. No code changes are outstanding.

## 2. Assessment requirements verification matrix

| Requirement | Implementation | Test result | Status | Remaining limitation |
|---|---|---|---|---|
| Origin and destination selection | ORS Pelias autocomplete; settlement-first ranking; kind labels | Browser: rapid typing → 1 request; a slow earlier response never replaces newer results; editing a chosen location requires choosing again. Live: 22 queries (US towns, an address with correct lat/lon, Springfield in 6 states, São Paulo, München, Wien, Köln, Zürich, Lahore, Jomsom). Clark Dam and Saint Mary Lake are labelled as features; planning to them gives an explained error with "Change destination". 33 location-search tests | PASS (after bug 3 fix) | Results depend on ORS/OSM data. "Québec City" is not returned by ORS autocomplete |
| Departure date and time | Date, time and IANA zone; origin zone auto-selected; DST gaps and overlaps resolved | Browser: auto `America/Denver`, manual override kept; 2027-03-14 02:30 America/Chicago rejected ("does not exist … clocks go forward") with no request. 10 DST/midnight backend tests; past and malformed rejected | PASS | — |
| Load weight | Non-negative finite pounds; 0 = empty truck | API: negative, string, bool, NaN and 1e400 rejected (400) | PASS | No upper bound (the assessment gives none) |
| Three genuine route options | ≤100 km: ORS `alternative_routes` target 3; >100 km: standard, shortest and avoid-highways HGV variants; duplicates removed | Live: SF→San Jose 3, Chicago→Dallas 3 (929 / 915 / 1,110 mi), Lahore→Sheikhupura 2, Laramie→Rawlins 2, Denver→Idaho Springs 1, Cheyenne→Laramie 1, Livingston→Big Timber 1. Honolulu→Los Angeles → 422 NO_ROUTE_FOUND (nothing invented). `FEWER_ROUTES_AVAILABLE` notice | **PARTIAL** | Provider limit; routes are never invented and car routing is never used |
| Sampling every 10 / 25 / 50 mi | Checkpoints at k×interval plus destination, on full-resolution geometry | Live: checkpoint counts match the interval; last checkpoint = route distance on all 9 live routes. Interval 15 or "25" rejected. 22 checkpoint tests | PASS | — |
| Checkpoint ETA | Provider step durations, with fallbacks | Live: ETAs strictly increasing on all routes. Chicago→Dallas departing 20:00 runs overnight into the next day; last checkpoint ETA = departure + duration within 0.5 s on all 3 routes; checkpoint and segment miles sum to the route distance. 28 ETA tests (midnight, multi-day) | PASS | No traffic or rest breaks (documented) |
| Weather at checkpoint ETA | Hourly Open-Meteo; wind interpolated; precipitation from the hour containing the ETA; returned units honoured | Live: coverage 100% on all trips; beyond the 16-day horizon → `outside_forecast_range`, Unavailable. 27 matching + 44 unit tests | PASS | — |
| Risk classification | `RiskEngine`; PDF bands; shared boundaries go up | 58 assessment-table tests including every mandated example (§7) | PASS | — |
| Load-based escalation | Strict `>` 30,000 / 40,000 lb | Live: Laramie→Rawlins 39.5 mph checkpoint High at 40,000 lb, Severe at 45,000 lb | PASS | — |
| Route recommendation | Severe mi → High mi → average risk → duration; No Travel or incomplete excluded | 25 recommendation tests; live deciding criteria `severe_miles`, `high_miles`, `duration`, `only_eligible` observed | PASS | — |
| Route visualisation | MapLibre; identity colours; selected route in risk colours | Browser at 9 sizes; zoom, fit and route layer toggles change the map | PASS | — |
| Checkpoint visualisation | Markers, table and popup | Browser: table selection opens popup with ETA, weather and risk; close works | PASS | Markers are WebGL, so the table is the keyboard path |
| Risk-coloured segments | Segment = max of its endpoints | Browser: red segment between Severe checkpoints (screenshot `docs/ui-previews/details-wyoming-45000lb.png`) | PASS | — |
| Route summaries | Cards, Compare, Summary | Browser: all views render at 9 sizes | PASS | — |
| Weather corridor heatmap | 25 mi samples on and 15 mi beside routes; ≤120 points; same `RiskEngine` | Browser: 4 layers switch; live forecast loaded in 0.33 s on the production build | PASS | Areas between samples are not shown (labelled) |
| 0–48 h forecast slider | Preloaded frames; playback | Browser: 49 frames (0..48) visited with 0 API calls; playback 0→6 h; departure unchanged after scrubbing | PASS | — |

## 3. Backend endpoint inventory

Base path `/api/v1`, JSON only (`application/json`). The request body limit returns 413 PAYLOAD_TOO_LARGE. Every error has the shape `{"error": {"code", "message", "details", "request_id"}}`.

| Method · URL | Purpose | Input | Success response | Error statuses | Rate limit | Providers |
|---|---|---|---|---|---|---|
| `GET /health/` | Liveness | — | `200 {"status":"ok"}` | 405 | none | none |
| `GET /geocoding/search/?q=` | Location autocomplete | `q`: 2–200 chars, no control characters | `200 {"results":[{label, latitude, longitude, result_type, kind, place_type, …}]}` | 400, 405, 429, 502/503/504 | 30/min + 120/min general | ORS Pelias |
| `POST /trips/plan/` | Routes, checkpoints, ETAs, weather, risk, recommendation | `origin`, `destination` (label, latitude, longitude, optional result_type and kind); `departure_time` (ISO 8601 with offset, not past); `load_weight_lbs` (≥ 0); `sampling_interval_miles` (10, 25, 50; default 25); unknown fields rejected | `200` with `routes[]`, `recommendation`, `route_set {id, expires_at}`, `trip`, `warnings`, `weather` | 400, 405, 413, 415, 422 NO_ROUTE_FOUND, 429, 502/503/504 | 5/min | ORS HGV, Open-Meteo |
| `POST /trips/checkpoints/` | Re-analyse stored routes (interval, departure, load, weather refresh) | `route_set_id` (32 hex); `sampling_interval_miles`; optional `departure_time`, `load_weight_lbs`, `refresh_weather` (bool) | `200` with routes, recommendation, `load_weight_lbs` | 400, 405, 410 ROUTE_DATA_EXPIRED, 429, 502/503/504 | 30/min | Open-Meteo only |
| `POST /trips/forecast/` | 0–48 h corridor forecast | `route_set_id`; optional `load_weight_lbs`, `refresh` (bool) | `200` with frames, samples, references | 400, 405, 410, 429, 503 FORECAST_UNAVAILABLE | 10/min | Open-Meteo only |

Provider failures map to: `UPSTREAM_TIMEOUT` 504, `UPSTREAM_UNAVAILABLE` 503, `UPSTREAM_RATE_LIMITED` 503, `INVALID_UPSTREAM_RESPONSE`/`UPSTREAM_ERROR` 502, `PROVIDER_AUTH_FAILED` 503, `PROVIDER_NOT_CONFIGURED` 503.

## 4. Functional test results (API)

| Category | Executed | Passed | Failed | Skipped | Blocked | Notes |
|---|---|---|---|---|---|---|
| Endpoint validation matrix (live server) | 47 | 47 | 0 | 0 | 0 | First run 40/47. All 7 differences were wrong expectations in my script: 2 used a malformed id (ids are 32 hex, and the expired case returns 410 as designed); 1 was the DEBUG-mode HTML 404 (JSON 404 confirmed with `DEBUG=False`); 3 were loads 0, 40000.5 and 1e9, accepted by design and matching the frontend; 1 was a departure beyond the forecast, accepted and honestly marked Unavailable with no recommendation |
| Rate limiting (real limits) | 3 | 3 | 0 | 0 | 0 | 31st search → 429 `RATE_LIMITED`, `Retry-After: 60`; 6th plan → 429; health never limited |
| Production error handling (`DEBUG=False`) | 5 | 5 | 0 | 0 | 0 | Unknown paths, `/`, `/admin/` → JSON 404; health exempt from HTTPS redirect |
| Error responses leak nothing | 47 | 47 | 0 | 0 | 0 | No traceback, file path, key or setting name in any response |

## 5. Integration test results

| Category | Executed | Passed | Failed | Skipped | Blocked | Notes |
|---|---|---|---|---|---|---|
| Backend automated suite (mocked providers) | 1,192 | 1,192 | 0 | 0 | 0 | Covers timeouts (3), rate limits (12), malformed responses (12), partial weather (12), provider 5xx (18), DST and midnight (10), forecast horizon (9), invalid key (1) |
| Request-level concurrency (mocked) | 2 | 2 | 0 | 0 | 0 | 5 parallel plans keep their own loads and get distinct route sets, and the 6th is rate-limited; 6 parallel recalculations of one route set each keep their own load. Run 5× with no flakes |
| Live end-to-end | 10 trips | 10 | 0 | 0 | 0 | §10. Includes 2 expected failures (Honolulu→Los Angeles, Saint Mary Lake) that returned clear errors |
| Live geocoding | 22 queries | 22 | 0 | 0 | 0 | After the bug 3 fix. Before it, "München" did not list Munich |
| Weather cache | 1 | 1 | 0 | 0 | 0 | Same trip twice: 0.90 s then 0.03 s, identical `fetched_at` |
| Clean install from tracked files | 2 | 2 | 0 | 0 | 0 | Backend: Python 3.14.7, `pip install -r requirements-dev.txt`, pip check, 1,180 tests (before this audit's additions), `manage.py check`, server start. Frontend: `npm ci`, lint, build, 319 tests. Without `.env`, production mode refuses to start with a clear message; with `.env.example`, it starts, and missing ORS key → `503 PROVIDER_NOT_CONFIGURED` |

## 6. Browser end-to-end results

Headless Microsoft Edge (Playwright). Covers the Vite dev server and the production build served by `vite preview` against a local API.

| Check | Result |
|---|---|
| Home, How It Works (scrolls to section), direct `/plan`, unknown URL → "Page not found" | PASS |
| Empty submit → 3 fields flagged, no API call | PASS |
| Autocomplete rapid typing (13 keystrokes → 1 request); origin zone auto; manual zone override; swap and swap back | PASS |
| Plan → results (one `POST /trips/plan/`); Compare, Weather Map, Summary, Routes tabs | PASS |
| Weather map: 49 slider frames with 0 requests; Previous/Next; playback; 4 overlay layers; departure unchanged | PASS |
| Map: legend toggle; Layers menu (multi-route only, 3 options); zoom in/out; Fit; hiding a route redraws the map | PASS |
| Checkpoint popup from table selection; close button | PASS |
| Interval change → exactly one `POST /trips/checkpoints/` | PASS |
| Home ↔ Plan navigation, normal reload, and 15 navigation cycles → 0 trip or provider requests | PASS |
| Weather aged 20 min → "Weather may be outdated", 0 automatic requests | PASS |
| Update weather (double-click) → one checkpoint refresh + one forecast refresh; "Weather updated"; persists across reload | PASS |
| Failed Update weather → error shown, previous results kept (all 5 views after fix) | PASS after fix (bug 1) |
| Expired server route set → "Please recalculate your trip", trip details kept | PASS |
| Returning 3 days later (simulated clock) → "Your planned departure time has passed", 0 requests | PASS |
| Corrupted session data → page renders an empty form, no crash | PASS |
| New tab → clean session | PASS |
| Slow network (400 ms latency, ~400 kbps): loading indicator, one plan request, results after 9 s | PASS |
| Hard refresh (cache bypass) → trip restored, 0 requests | PASS |
| Out-of-order search responses: a slow earlier response never replaces newer results | PASS |
| Editing a chosen location → "Choose a location from the suggestions.", no request | PASS |
| DST-gap departure rejected with a clear message | PASS |
| Edit Trip with a new load → only `POST /trips/checkpoints/` (no routing request) | PASS |
| Backend stopped mid-session → "Checkpoints could not be recalculated"; after restart the same action works | PASS |
| Backend restarted with an empty route store (as on Render) → "Please recalculate your trip", details kept | PASS |
| Start new trip and Reset form clear the form; stays cleared after reload | PASS |
| Saint Mary Lake → explained error; "Change destination" focuses the field | PASS |
| Backend unreachable → "The planning service could not be reached", inputs kept, button re-enabled | PASS |
| Geocoding 503 → "Location search is unavailable right now." | PASS |
| Map tiles blocked → no page errors; planner usable | PASS |
| Live Severe display: Laramie→Rawlins 45,000 lb, red segments and badges | PASS |
| Console errors | Only expected ones: deliberately injected 503/410 responses, and warm-up `/health/` requests cancelled by navigation |

**Totals:** every row above passed in its final run, over 5 scripted sessions. Earlier failures were faults in my test scripts and were re-run:

- wrong selectors (e.g. two range inputs on the Weather Map; the Layers button exists only for multi-route trips);
- WebGL markers that can't be clicked as DOM elements;
- a clock-shift simulation that made fresh weather look old.

The one exception is bug 1, which those runs exposed.

## 7. Risk engine test results

`trip_planner/tests/test_assessment_risk_rules.py` has 58 tests, all passing. `test_risk_engine.py`, `test_load_rules.py`, `test_weather_units.py` and `test_weather_matching.py` together have 243, all passing. The mandated examples (zero rain and snow):

| Wind | Load | Expected | Result |
|---|---|---|---|
| 20 mph | 45,000 | Low | Low |
| 30 mph | 45,000 | Moderate | Moderate |
| 40 mph | 7,000 | High | High |
| 40 mph | 40,000 | High | High |
| 40 mph | 40,001 | Severe | Severe |
| 45 mph | 7,000 | Severe | Severe |
| 45 mph | 30,000 | Severe | Severe |
| 45 mph | 30,001 | No Travel | No Travel |
| 55 mph | 0 / 5,000 / 30,000 / 80,000 | No Travel | No Travel |

- **Rain and snow thresholds:** rain 1.01 in/hr → No Travel; snow 3.01 in/hr → No Travel; 30 mph wind with 1.01 in/hr rain → No Travel.
- **Decimal boundaries:** 24.99 / 34.99 / 44.99 / 54.99 mph; 56.3269 vs 56.3271 km/h around the 35 mph line.
- **Shared boundaries:** 1.00 in/hr rain and 3.00 in/hr snow → Severe.
- **Missing data:** missing rain → Unavailable with a lower bound, while known No Travel wind survives.
- **Final level:** final = max of the factors, never an average.

## 8. Responsive UI findings

Measured on Home, Routes, Compare, Weather Map, Summary, Route details and the Edit form, at 1920×1080, 1440×900, 1366×768, 1280×720, 1024×526, 768×1024, 430×932, 390×844 and 360×740:

- Horizontal overflow: 0 px everywhere.
- Elements beyond the viewport: none.
- Clipped text: none.
- Blank space below the footer: 0 px.
- Mobile menu opens at 430, 390 and 360.
- Legend toggles at every size; the Layers menu works.

**Defect (bug 2):** at 1024×526 the legend opened by default and covered 35–36% of the map, extending below the screen. It now starts collapsed on screens under 600 px tall, as it already did under 640 px wide. Coverage at other sizes, legend open by default: 12–22%.

## 9. Performance measurements

| Measurement | Result |
|---|---|
| Production bundle (gzip) | Entry 98.6 KB JS + 10.3 KB CSS; planner 39.3 KB; MapLibre chunk 307 KB (lazy, map pages only); time-zone data 29 KB (lazy) |
| Cold load, production build (local) | `/`: FCP 352 ms; `/plan`: FCP 140 ms (DOMContentLoaded 55–117 ms) |
| Geocoding (live) | 280–420 ms typical; 0.5–3.0 s for first-ever queries |
| Trip planning (live) | 0.4–7.5 s across 5 trips (SF→San Jose 6.8 s with 3 routes; cached routing 0.4–1.0 s); UI plan→results 2.0 s |
| Weather map ready (production build) | 332 ms after opening the tab |
| Slider step | 5 ms average including Playwright round-trip; 0 network requests |
| Memory | 15 navigation cycles: JS heap 17 → 21 MB after GC; 1 live map and 1 canvas (no map re-initialisation leak) |
| sessionStorage | 32 KB per trip (trip 22 KB, forecast 9 KB, UI 1.4 KB); quota errors caught |
| Caches | All bounded: geocoding 1,000, routing 32, route results 64 (file), weather 5,000 entries; throttle locmem default |
| External request counts | One plan = 1 routing call (or 3 option calls when >100 km) + batched weather; no provider calls on navigation, reload or slider use |

No load testing was run against the free external APIs.

## 10. External API verification (live)

All departures were 2026-12-16 09:00 local unless noted.

| Trip | Zone | Load | Interval | Routes | Checkpoints | Coverage | Max wind / rain / snow | Max risk | Recommended | Plan time |
|---|---|---|---|---|---|---|---|---|---|---|
| San Francisco → San Jose, CA | America/Los_Angeles | 45,000 | 10 | 3 | 6 / 7 / 7 | 100% | 3.4 mph / 0 / 0 | Low | route-1 (duration) | 6.8 s |
| Denver → Idaho Springs, CO | America/Denver | 30,001 | 10 | 1 | 5 | 100% | 18.1 / 0 / 0 | Low | route-1 (only eligible) | 7.5 s |
| Cheyenne → Laramie, WY | America/Denver | 40,001 | 25 | 1 | 4 | 100% | 31.7 / 0 / 0 | Moderate | route-1 (only eligible) | 1.0 s |
| Livingston → Big Timber, MT | America/Denver | 7,000 | 50 | 1 | 2 | 100% | 23.2 / 0 / 0 | Low | route-1 (only eligible) | 0.4 s |
| Lahore → Sheikhupura, Pakistan | Asia/Karachi | 40,000 | 10 | 2 | 4 / 5 | 100% | 2.9 / 0 / 0 | Low | route-1 (duration) | 3.1 s |
| Laramie → Rawlins, WY (2026-12-15 11:15) | America/Denver | 45,000 / 40,000 | 10 | 2 | 11 / 24 | 100% | 39.5 / 0 / 0 | Severe / High | route-2 (severe_miles / high_miles) | — |
| Chicago, IL → Dallas, TX (20:00, overnight) | America/Chicago | 42,000 | 50 | 3 | 20 / 20 / 24 | 100% | — | — | route-1 (duration) | 12.6 s |
| Honolulu, HI → Los Angeles, CA | Pacific/Honolulu | 20,000 | 50 | 0 | — | — | — | — | 422 NO_ROUTE_FOUND | 0.6 s |
| Saint Mary, MT → Saint Mary Lake (feature) | America/Denver | 20,000 | 25 | 0 | — | — | — | — | 422, "…a geographical feature. Select a nearby town…" | — |
| Cody, WY → Clark Dam (feature) | America/Denver | 20,000 | 25 | 0 | — | — | — | — | 422, "…no truck road nearby…" | — |

- **ORS:** HGV profile confirmed (no car fallback exists in code); key sent only server-side; free-plan alternatives limited to 100 km.
- **Open-Meteo:** returned units `mp/h`, `mm`, `cm` are converted once, from the reported units.
- **No Travel:** no live No Travel conditions occurred. No Travel is covered by deterministic tests (§7) and mocked integration tests (`test_no_travel_routes.py`, `test_trip_risk_integration.py`).

## 11. Security audit results

| Check | Result |
|---|---|
| Bandit (`trip_planner`, `config`) | No issues |
| pip-audit (`requirements.txt`) | No known vulnerabilities |
| npm audit | 0 vulnerabilities |
| `manage.py check --deploy` (production settings) | Only W005/W021: HSTS subdomains and preload deliberately off, because they can't apply to a shared `onrender.com` hostname |
| Unsafe production config | Refused at start-up (short secret key, `*` host, http origins) |
| Secrets | ORS key absent from frontend build, all tracked and untracked source, and git history. `.env` files ignored. `.env.example` files hold placeholders only |
| CORS | Explicit origin list, https in production, no credentials, GET/POST/OPTIONS only |
| CSRF | No cookie-based views; CSRF middleware active with JSON failure view |
| Request limits | Body size → 413; deep JSON nesting → 400; field count capped |
| Input validation | Strict serializers; unknown fields rejected; NaN/Infinity/bool rejected; control characters rejected |
| SSRF / TLS | Single allowlisting HTTP client (`api.heigit.org`, `api.open-meteo.com`), TLS verification on; provider URLs not user-controllable |
| XSS | React escaping; `<script>` query returns 0 results and nothing executes; CSP `script-src 'self'` in `vercel.json` |
| Logging | Access log has method, path, status, duration and error code; no query strings, coordinates or keys |
| Debug and demo | `DEBUG` defaults to False; demo fixtures excluded from real builds (0 "Demo Data" strings in `dist`); Vercel refuses demo builds |

## 12. Bugs discovered

| # | Severity | Bug | Reproduction | Root cause |
|---|---|---|---|---|
| 1 | Medium | A failed **Update weather** showed no message on Compare, Weather Map and Summary. The button just reset, with old weather still marked outdated | Weather older than 15 min → open Weather Map → Update weather with the API returning 503 → nothing shown (Routes and details did show the error) | The error block was rendered only inside the Routes view, while the stale banner and its button appear on every view |
| 2 | Low | On short landscape screens (e.g. 1024×526) the legend opened by default over about 36% of the map, past the bottom of the screen | Open any trip at 1024×526 | Default-open logic checked only width (< 640 px), not height |
| 3 | Medium | Searching a city by its local name buried it: "München" listed only Münchenstein, Münchenbuchsee and similar; "Wien" put Vienna below other towns | Search "München" → Munich not in the top 6, although ORS returned it as its #2 candidate | The ranker scored results only by text. ORS labels Munich in English, so it scored 0 and fell below towns whose names merely start with "München" |

**Not bugs, and documentation gaps fixed** (see §13):
- README linked to 15 missing `docs/*` files and screenshots, and claimed CI that doesn't exist.
- `render.yaml` and the hosted-build error referred to a missing `docs/DEPLOYMENT.md`.

## 13. Bugs fixed

1. `frontend/src/pages/TripPlannerPage.jsx`: the weather-refresh error moved from the Routes view to the shared notice area under the tabs, shown in all workspace views. The details view keeps its own copy. Browser re-test: error shown on all 5 views.
2. `frontend/src/components/map/RouteMap.jsx`: the legend also starts collapsed under 600 px of height. A user's own open/closed choice is still kept.
3. `backend/trip_planner/services/location_ranking.py`: a result that shares no wording with the query, which can only mean the provider matched another name for it, now counts like a prefix match. The provider's order then decides. A result sharing only the first word ("Cheyenne" for "Cheyenne Card") stays weaker. Live re-check: München → Munich in the top 2; Wien → Vienna 2nd, after the exact-name town of Wien, Wisconsin; all earlier US cases unchanged.

## 14. Regression tests added

| Test | File | Before fix | After fix |
|---|---|---|---|
| Failed weather update shown on Compare / Weather Map / Summary (3 cases) | `frontend/src/tests/tripSession.test.jsx` | 3 failed | 3 passed |
| Legend starts closed on a short landscape screen | `frontend/src/tests/RouteMap.test.jsx` | failed | passed |
| Concurrent plans and recalculations stay independent (2) | `backend/trip_planner/tests/test_concurrent_requests.py` | new coverage | passed 5/5 runs |
| Mandated wind × load examples and 1.01 / 3.01 with moderate wind (10 rows) | `backend/trip_planner/tests/test_assessment_risk_rules.py` | new coverage | passed |
| A city found by its local name isn't pushed below towns that only start with it | `backend/trip_planner/tests/test_location_search.py` | failed | passed |

## 15. Files modified

**Application:**
- `frontend/src/pages/TripPlannerPage.jsx`
- `frontend/src/components/map/RouteMap.jsx`
- `backend/trip_planner/services/location_ranking.py`

**Tests:**
- `frontend/src/tests/tripSession.test.jsx`
- `frontend/src/tests/RouteMap.test.jsx`
- `backend/trip_planner/tests/test_concurrent_requests.py` (new)
- `backend/trip_planner/tests/test_assessment_risk_rules.py`
- `backend/trip_planner/tests/test_location_search.py`

**Documentation:**
- `README.md`
- `backend/README.md`
- `frontend/README.md`
- `render.yaml` (comment only)
- `docs/DEPLOYMENT.md` (new)
- `docs/LOOM_WALKTHROUGH.md` (new)
- `docs/PRE_DEPLOYMENT_AUDIT.md` (new)
- `docs/ui-previews/*.png` (7 new, captured live)

## 16. Production configuration verification

| Item | Status |
|---|---|
| `DJANGO_SECRET_KEY` | Required (≥ 50 characters) when DEBUG is off; entered in Render (`sync: false`) |
| `DJANGO_DEBUG` | `False` in `render.yaml`; defaults to False |
| `DJANGO_ALLOWED_HOSTS` | `localhost` (Render health check) + `RENDER_EXTERNAL_HOSTNAME` automatically; `*` refused |
| `CORS_ALLOWED_ORIGINS` | Must be set to the Vercel URL (https only) |
| `CSRF_TRUSTED_ORIGINS` | Not needed (no cookie views) |
| `ORS_API_KEY` | Render secret; base URL fixed to `https://api.heigit.org` |
| Open-Meteo | `https://api.open-meteo.com`; budgets 500/min, 4,000/h, 8,000/day |
| Timeouts | `EXTERNAL_API_TIMEOUT_SECONDS=15`; Gunicorn `--timeout 90` |
| HTTPS | SSL redirect (health exempt), HSTS 86,400 s, `X-Forwarded-Proto` trusted, 1 proxy |
| Logging | `LOG_LEVEL=INFO`, structured access log |
| `VITE_API_BASE_URL` | Must be the https Render URL + `/api/v1` (enforced on Vercel) |
| `VITE_MAP_STYLE_URL` | Optional; default OpenFreeMap (https, keyless) |
| SPA fallback | `vercel.json` rewrites non-asset paths to `index.html`; verified locally with `vite preview` (`/plan`, `/no-such-page` → 200) |
| Start command | `gunicorn config.wsgi:application --bind 0.0.0.0:$PORT --workers 1 --threads 4 --timeout 90` (gunicorn pinned in `requirements.txt`) |
| Health endpoint | No provider calls; not rate-limited |
| Migrations | None needed (no models; the SQLite file is never written and is gitignored) |
| Free-plan impact | Cold starts, ephemeral route-set cache, process-local limits: see [DEPLOYMENT.md](DEPLOYMENT.md#free-plan-operational-impact) |

## 17. Build results

| Step | Result |
|---|---|
| `npm run build` | Built in about 1.2 s with no warnings |
| `npx eslint .` | Exit 0 |
| `npx vitest run` | 25 files, 323 tests passed |
| `python -m pytest -q` | 1,193 passed |
| `python manage.py check` | No issues |
| Production build served (`vite preview`) and used end to end against the API | Passed |

## 18. Remaining limitations

| Severity | Limitation | Type |
|---|---|---|
| Medium | Three routes only where ORS provides them: alternatives ≤ 100 km; elsewhere three HGV variants that may coincide | Provider limit |
| Medium | Render free plan: cold start ~30–60 s; stored route sets lost on restart (user is asked to re-plan) | Hosting limit |
| Low | Open-Meteo free tier is for non-commercial use; app budget may mark some checkpoints *Unavailable* under heavy use | Provider limit |
| Low | No live hazardous weather occurred during testing beyond Severe; No Travel verified with deterministic and mocked tests | Test-data limit |
| Low | Load has no upper bound (assessment defines none) | Design decision |
| Low | Some local or long-form names aren't returned by ORS autocomplete (e.g. "Québec City"; "Quebec, QC" works) | Provider limit |
| Low | Browser testing used headless Edge only; no Safari, Firefox or real-device testing; no automated WCAG scan | Test scope |
| Low | Not yet deployed: Render's Python 3.14.7 availability, proxy headers and CORS must be confirmed on the live services | Deployment |

No Critical or High issues remain.

## 19. Manual deployment actions

1. Create the openrouteservice key and a Django secret key (≥ 50 characters).
2. Commit the fixes from this audit, then push to GitHub.
3. Deploy the Render Blueprint; set `DJANGO_SECRET_KEY`, `ORS_API_KEY` and `CORS_ALLOWED_ORIGINS`.
4. Deploy Vercel with root `frontend` and `VITE_API_BASE_URL=https://<service>.onrender.com/api/v1`.
5. Update `CORS_ALLOWED_ORIGINS` to the final Vercel URL and redeploy the API.
6. Run the smoke test in [DEPLOYMENT.md](DEPLOYMENT.md#smoke-test-after-deployment).
7. Add the live URL (and the walkthrough video) to the README.

## 20. Final deployment readiness verdict

**READY WITH DOCUMENTED LIMITATIONS.**

- No critical functional, security, configuration or build issues remain.
- The three defects found are fixed and covered by tests.
- The remaining limitations are provider and free-hosting limits that the app reports honestly to the user, not application bugs.

## Appendix: reproducing this audit

- **Automated suites:** the commands in the README's [Testing](../README.md#testing) section.
- **Live checks:** these used limited real-provider requests through a local API on port 8001 with relaxed rate limits.
- **Browser checks:** these used Playwright with Microsoft Edge.
- **Scripts:** the scripts were session-local and are not part of the repository.
