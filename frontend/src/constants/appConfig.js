export const APP_NAME = 'TruckRoute Pro'
export const APP_TAGLINE = 'Weather-Aware Truck Routing'

const DEFAULT_API_BASE_URL = 'http://localhost:8000/api/v1'

export function resolveApiBaseUrl(raw) {
  const value = (raw || DEFAULT_API_BASE_URL).trim().replace(/\/+$/, '')
  try {
    const url = new URL(value)
    if ((url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password) {
      return value
    }
  } catch {
    return DEFAULT_API_BASE_URL
  }
  return DEFAULT_API_BASE_URL
}

export const API_BASE_URL = resolveApiBaseUrl(import.meta.env.VITE_API_BASE_URL)

export const API_TIMEOUTS_MS = Object.freeze({
  default: 30_000,
  geocoding: 20_000,
  tripPlan: 90_000,
  recalculation: 60_000,
  forecast: 60_000,
})
export const API_TIMEOUT_MS = API_TIMEOUTS_MS.default

export const DEFAULT_MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron'

export function resolveMapStyleUrl(raw) {
  const value = (raw || '').trim()
  if (!value) return DEFAULT_MAP_STYLE_URL
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return value
  } catch {
    return DEFAULT_MAP_STYLE_URL
  }
  return DEFAULT_MAP_STYLE_URL
}

export const MAP_STYLE_URL = resolveMapStyleUrl(import.meta.env.VITE_MAP_STYLE_URL)

export const LOCATION_SEARCH_MIN_LENGTH = 3
export const LOCATION_SEARCH_DEBOUNCE_MS = 350

export const FORECAST_TIMELINE_HOURS = 48

export const SAMPLING_INTERVALS_MILES = Object.freeze([10, 25, 50])
export const DEFAULT_SAMPLING_INTERVAL_MILES = 25

export const ROUTES = Object.freeze({
  home: '/',
  plan: '/plan',
  howItWorks: '/#how-it-works',
})

export const HOW_IT_WORKS_ID = 'how-it-works'

export const WEATHER_ATTRIBUTION = 'Weather data by Open-Meteo.com'

// Provider credits required by openrouteservice's terms, OpenStreetMap's ODbL and Open-Meteo's CC BY 4.0.
// Shown in the map's compact attribution control (ⓘ). MapLibre renders these as HTML, so they are fixed
// strings here and never server text. Demo data comes from neither provider, so demo builds show none.
export const MAP_PROVIDER_ATTRIBUTION = [
  '<a href="https://openrouteservice.org/" target="_blank" rel="noopener noreferrer">© openrouteservice.org by HeiGIT</a>',
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">Map data © OpenStreetMap contributors</a>',
  `<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">${WEATHER_ATTRIBUTION}</a>`,
]
