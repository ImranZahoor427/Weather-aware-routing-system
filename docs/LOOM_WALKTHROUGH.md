# Walkthrough video outline (5–10 minutes)

Record against the deployed app, with the API already warmed: open `/api/v1/health/` a minute before. Use a departure within the next two days so the forecast applies.

| Time | Show | Say |
|---|---|---|
| 0:00–0:40 | Home page | The problem: choose the safest of several truck routes using weather at the time the truck will actually be at each point. Stack: React + MapLibre, Django REST, openrouteservice (HGV profile), Open-Meteo. |
| 0:40–2:00 | Plan Trip form | Type an origin and watch autocomplete rank towns above lakes and dams. The time zone follows the origin. Set date and time, load (e.g. 45,000 lb) and the 10 / 25 / 50 mi interval. Invalid input is caught before any request. |
| 2:00–3:15 | Route Options | Up to three genuine truck routes. Under 100 km they are ORS alternatives; above that, standard, shortest and avoid-highways variants. Fewer than three are reported, never invented. Show the recommendation banner and its deciding criterion. |
| 3:15–4:30 | Route details | Checkpoints at every interval plus the destination, each with an ETA, the forecast for that hour (wind mph, rain and snow in/hr) and a risk badge. Click a row to open its map popup. Show the risk-coloured line, the Severe/High miles and the distance-weighted average. |
| 4:30–5:30 | Risk rules | Wind 25 / 35 / 45 / 55 mph; rain 0.10 / 0.25 / 0.50 / >1.00 in/hr; snow 0.5 / 1 / 2 / >3 in/hr. Load rules: over 40,000 lb raises 35–45 mph to Severe, and over 30,000 lb raises 45–55 mph to No Travel. Checkpoint risk is the highest single factor. Change the load from 45,000 to 40,000 with Edit Trip and the same checkpoint drops from Severe to High, with no new routing request. |
| 5:30–6:15 | Compare | Side by side: Severe miles, High miles, average risk, travel time. Ranking order: fewest Severe miles, then High miles, then average risk, then time. No Travel or incomplete routes stay visible but are not recommended. |
| 6:15–7:45 | Weather Map | Corridor samples along and beside the routes. Switch layers (combined risk, wind, rain, snowfall). Drag the 0–48 h slider and press Play. Frames are already loaded, so scrubbing makes no network requests and never changes the trip's ETAs or recommendation. |
| 7:45–8:30 | Summary and persistence | Trip summary. Refresh the browser: the trip is restored with no new requests. Older weather shows a warning; Update weather fetches fresh forecasts only when clicked. |
| 8:30–9:30 | Edge cases (optional) | A destination beyond the forecast range shows *Unavailable*, never Low. A lake or dam the truck can't reach gives a clear message with "Change destination". |
| 9:30–10:00 | Close | Tests: 1,193 backend and 323 frontend. Free-tier limits: cold starts, ORS alternatives up to 100 km, Open-Meteo budget. |
