# Deployment

TruckRoute Pro deploys as two services on free plans:

| Part | Host | Configuration |
|---|---|---|
| Django API | Render (free web service) | [`render.yaml`](../render.yaml) Blueprint, root directory `backend` |
| React frontend | Vercel (Hobby) | [`frontend/vercel.json`](../frontend/vercel.json), root directory `frontend` |

The API has no database and stores nothing permanent, so there are no migrations to run. Neither service needs a paid plan or billing details. The openrouteservice key is free, and Open-Meteo and the OpenFreeMap basemap need no key.

## Before you start

1. Get a free openrouteservice key at <https://account.heigit.org>.
2. Generate a Django secret key of at least 50 characters:
   `python -c "import secrets; print(secrets.token_urlsafe(50))"`
3. Push the repository to GitHub. Both Render and Vercel deploy from it.

## Order

Deploy the API first, because the frontend build needs its URL. Then set the API's CORS origin to the frontend URL.

### 1. API on Render

1. Render dashboard → **New → Blueprint** → select the repository. Render reads `render.yaml`.
2. When prompted, enter the values marked `sync: false`:

   | Variable | Value |
   |---|---|
   | `DJANGO_SECRET_KEY` | the generated key (≥ 50 characters) |
   | `ORS_API_KEY` | your openrouteservice key |
   | `CORS_ALLOWED_ORIGINS` | the Vercel production URL, e.g. `https://truckroute-pro.vercel.app` (https, no path, no trailing slash, no wildcard). If Vercel isn't deployed yet, use a placeholder https origin and correct it in step 3. |

3. Deploy. The build runs `pip install -r requirements.txt`, and the start command is `gunicorn config.wsgi:application --bind 0.0.0.0:$PORT --workers 1 --threads 4 --timeout 90`.
4. Check: `https://<service>.onrender.com/api/v1/health/` returns `{"status":"ok"}`. The health check calls no external provider.

The Blueprint already sets `DJANGO_DEBUG=False`, HTTPS redirect, HSTS (1 day), proxy trust and weather budgets. With `DJANGO_DEBUG=False`, the API refuses to start on an unsafe configuration: a missing or short secret key, `*` in allowed hosts, or non-https origins. The error names the variable, never its value. `RENDER_EXTERNAL_HOSTNAME` is added to the allowed hosts automatically.

### 2. Frontend on Vercel

1. Vercel → **Add New → Project** → import the repository.
2. Set **Root Directory** to `frontend`. The framework preset is Vite: the build command is `npm run build` and the output directory is `dist`.
3. Environment variables (Production):

   | Variable | Value |
   |---|---|
   | `VITE_API_BASE_URL` | `https://<service>.onrender.com/api/v1` |
   | `VITE_ENABLE_DEMO_MODE` | unset or `false` |
   | `VITE_MAP_STYLE_URL` | optional; leave empty for OpenFreeMap Positron |

   On Vercel the build refuses to run if `VITE_API_BASE_URL` is not an https URL ending in `/api/v1`, or if demo mode is on. Every `VITE_*` value is public, so never put a key there.
4. Deploy. `vercel.json` rewrites every non-asset path to `index.html`, so `/plan` and unknown URLs load the app directly. It also sets the security headers and CSP.

### 3. Connect the two

1. In Render, set `CORS_ALLOWED_ORIGINS` to the exact Vercel production URL, then redeploy the API.
2. Preview deployments have their own URLs. Add an origin only if you want previews to call the production API.

## Smoke test after deployment

1. Open `https://<service>.onrender.com/api/v1/health/` and expect `{"status":"ok"}`. The first request after an idle period can take about a minute (cold start).
2. Open the Vercel URL and load `/` and `/plan` directly. Both should render, not 404.
3. Plan Cheyenne, WY → Laramie, WY for tomorrow 09:00 at 40,000 lb and a 25 mi interval. Expect 1 route, all checkpoints with weather, and a recommendation.
4. Open the Weather Map tab, wait for the forecast, and move the slider from 0 to 48 h. The browser network panel should show no new requests while scrubbing.
5. Refresh the page. The trip should be restored without new `/trips/` requests.
6. In the browser network panel, confirm API calls go to the `onrender.com` https URL with no CORS errors.
7. Check that the ORS key does not appear in the frontend: search the deployed JavaScript (DevTools → Sources) for part of it.

## Free-plan operational impact

| Limit | Effect | How the app handles it |
|---|---|---|
| Render free service sleeps after 15 idle minutes | First request takes about 30–60 s | The planner warms the API on page load and shows a notice while it wakes |
| 0.1 CPU, one instance | Long trips at a 10 mi interval are slower to analyse | One process with 4 threads; Gunicorn timeout 90 s |
| Ephemeral disk; restarts on deploy and wake | Stored route sets (kept 30 min for edits) are lost | The UI says "Please recalculate your trip" and re-plans with the same inputs |
| Process-local caches and rate limits | Reset on restart; not shared between instances | One instance only. Don't scale to more instances without a shared cache |
| Open-Meteo free tier (non-commercial; 600/min, 5,000/h, 10,000/day) | Bursts can exhaust the budget | The app caps itself at 500/min, 4,000/h and 8,000/day; checkpoints beyond the cap show as *Unavailable*, never Low |
| openrouteservice free plan quotas | Heavy use can return 429 | Mapped to `UPSTREAM_RATE_LIMITED`; per-IP rate limits (5 plans/min) protect the quota |

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Browser console: CORS error | `CORS_ALLOWED_ORIGINS` doesn't match the Vercel URL exactly | Use the exact origin (scheme + host), no trailing slash; redeploy |
| `503 PROVIDER_NOT_CONFIGURED` | `ORS_API_KEY` missing on Render | Add it and redeploy |
| `503 PROVIDER_AUTH_FAILED` | Key invalid or revoked | Create a new key at account.heigit.org |
| Render deploy fails: "Invalid production configuration" | Secret key shorter than 50 characters, `*` host, or http origin | Fix the variable named in the log |
| Vercel build fails: "Hosted build refused" | `VITE_API_BASE_URL` isn't https or doesn't end in `/api/v1`, or demo mode is on | Fix the variable and redeploy |
| Requests redirect in a loop | Proxy header not trusted | Keep `TRUST_X_FORWARDED_PROTO=True` on Render |

## Deployment checklist

- [ ] openrouteservice key created; Django secret key generated (≥ 50 characters)
- [ ] Render Blueprint deployed; `DJANGO_SECRET_KEY`, `ORS_API_KEY`, `CORS_ALLOWED_ORIGINS` set
- [ ] `/api/v1/health/` returns `{"status":"ok"}` over https
- [ ] Render accepts `PYTHON_VERSION=3.14.7` (if not, pin the newest 3.14.x Render offers)
- [ ] Vercel project with root `frontend` and `VITE_API_BASE_URL=https://<service>.onrender.com/api/v1`
- [ ] `CORS_ALLOWED_ORIGINS` updated to the final Vercel URL; API redeployed
- [ ] Smoke test steps 1–7 pass
- [ ] Live application URL added to the README
