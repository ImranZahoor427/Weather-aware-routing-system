# Frontend: TruckRoute Pro (React + Vite)

Trip planning UI for TruckRoute Pro. It displays the routes, risks and recommendations computed by the backend and never re-implements the risk rules.

## Setup

```powershell
cd frontend
npm install
Copy-Item .env.example .env.local     # optional; defaults to http://localhost:8000/api/v1
npm run dev                           # http://localhost:5173
```

The Home page works without the backend. **Plan a Trip** (`/plan`) checks the backend and shows a retryable error if it is unreachable.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server on port 5173 |
| `npm run build` | Production build to `dist/` |
| `npm run preview` | Serve the production build |
| `npm test` | Vitest (single run) |
| `npm run test:watch` | Vitest watch mode |
| `npm run lint` | ESLint |
| `npm audit` | Dependency vulnerability check (review before any `--force` fix) |

## Environment variables

| Variable | Purpose |
|---|---|
| `VITE_API_BASE_URL` | Django API base including `/api/v1`, no trailing slash. Must be `http(s)` without credentials, otherwise the local default is used. |
| `VITE_MAP_STYLE_URL` | MapLibre basemap style URL (Phase 4) |

All `VITE_*` values ship in the public bundle. Never put private keys here.

## Routes

| Path | Page |
|---|---|
| `/` | `HomePage`: hero, feature strip, How It Works (`/#how-it-works`). No API calls. |
| `/plan` | `TripPlannerPage` (lazy-loaded): development-state planner with a planning-service check |
| `*` | `NotFoundPage` |

`vercel.json` rewrites all non-asset paths to `index.html` and sets the CSP and security headers.

## Structure

```text
src/
  components/common   Button, Input, Select, Loader, Skeleton, ErrorState, EmptyState
  components/layout   AppLayout, Header (mobile menu), Footer, BrandMark
  components/home     HeroSection, FeatureStrip, HowItWorks
  pages/              HomePage, TripPlannerPage, NotFoundPage
  hooks/              useBackendHealth
  services/api.js     Axios client + ApiError normalization
  constants/          appConfig (routes, API URL), riskLevels (display metadata)
  utils/              scroll (reduced-motion-aware section scrolling)
  assets/images/      truck-hero.svg (original illustration)
  styles/index.css    Tailwind v4 import + design tokens (@theme)
  tests/              Vitest + React Testing Library
```

Design tokens (`bg-navy`, `bg-app`, `text-muted`, `border-line`, `bg-primary`, `bg-risk-*`, …) are defined in `src/styles/index.css` and documented in [../docs/UI_DESIGN_GUIDELINES.md](../docs/UI_DESIGN_GUIDELINES.md).
