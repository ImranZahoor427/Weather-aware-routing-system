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

export const ROUTING_ATTRIBUTION = '© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors'
