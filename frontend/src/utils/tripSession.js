import { SAMPLING_INTERVALS_MILES } from '../constants/appConfig'
import { WEATHER_LAYER_MODES } from '../constants/weatherLayers'
import { isForecastResponse, isTripResponse as isTripResponseShape } from '../services/tripValidation'
import { readHeatmap } from './heatmapData'

export const TRIP_SESSION_KEY = 'truckroute_pro_trip_session_v1'
export const TRIP_SESSION_SCHEMA = 1
export const SESSION_KEYS = Object.freeze({
  trip: `${TRIP_SESSION_KEY}:trip`,
  forecast: `${TRIP_SESSION_KEY}:forecast`,
  ui: `${TRIP_SESSION_KEY}:ui`,
})

const VIEWS = new Set(['form', 'results', 'details', 'compare', 'weather', 'summary'])
const SCOPES = new Set(['route', 'all'])
const MODES = new Set(WEATHER_LAYER_MODES.map((mode) => mode.id))

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const isString = (value) => typeof value === 'string'
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)

function storage() {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null
  } catch {
    return null
  }
}

function removeEntry(name) {
  try {
    storage()?.removeItem(SESSION_KEYS[name])
    return true
  } catch {
    return false
  }
}

function readEntry(name) {
  const store = storage()
  if (!store) return null
  let raw
  try {
    raw = store.getItem(SESSION_KEYS[name])
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const value = JSON.parse(raw)
    if (isObject(value) && value.schema === TRIP_SESSION_SCHEMA) return value
  } catch {
    removeEntry(name)
    return null
  }
  removeEntry(name)
  return null
}

function writeEntry(name, value) {
  const store = storage()
  if (!store) return { saved: false, reason: 'unavailable' }
  const json = JSON.stringify({ schema: TRIP_SESSION_SCHEMA, savedAt: new Date().toISOString(), ...value })
  try {
    store.setItem(SESSION_KEYS[name], json)
    return { saved: true, bytes: json.length }
  } catch {
    removeEntry(name)
    return { saved: false, reason: 'quota' }
  }
}

const isPlace = (place) =>
  isObject(place) &&
  isString(place.label) &&
  isFiniteNumber(place.latitude) &&
  isFiniteNumber(place.longitude) &&
  Math.abs(place.latitude) <= 90 &&
  Math.abs(place.longitude) <= 180

function isTimeZone(value) {
  if (!isString(value) || !value) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

export function isTripSnapshot(trip) {
  return (
    isObject(trip) &&
    isPlace(trip.origin) &&
    isPlace(trip.destination) &&
    isFiniteNumber(trip.departureInstantMs) &&
    isString(trip.departureTime) &&
    isTimeZone(trip.timeZone) &&
    isFiniteNumber(trip.loadWeightLbs) &&
    trip.loadWeightLbs >= 0 &&
    SAMPLING_INTERVALS_MILES.includes(trip.samplingIntervalMiles)
  )
}

function isTripResponse(data) {
  return isTripResponseShape(data) && !data.demo && !data.heatmap
}

function isRecalculation(recalc, result) {
  if (!isObject(recalc) || !isFiniteNumber(recalc.key) || !isObject(recalc.shown)) return false
  const { shown } = recalc
  const ids = new Set(result.routes.map((route) => route.id))
  return (
    SAMPLING_INTERVALS_MILES.includes(shown.interval) &&
    isTripSnapshot(shown.trip) &&
    isObject(shown.routes) &&
    Object.entries(shown.routes).every(([id, route]) => ids.has(id) && isObject(route) && route.id === id) &&
    (shown.weather === null || isObject(shown.weather)) &&
    Array.isArray(shown.warnings) &&
    (shown.recommendation === null || isObject(shown.recommendation)) &&
    (recalc.kind === undefined || ['interval', 'weather', 'trip'].includes(recalc.kind))
  )
}

const isLocationField = (field) => isObject(field) && isString(field.text) && (field.location === null || isPlace(field.location))

export function isTripForm(form) {
  return (
    isObject(form) &&
    isLocationField(form.origin) &&
    isLocationField(form.destination) &&
    isObject(form.departure) &&
    isString(form.departure.date) &&
    isString(form.departure.time) &&
    isTimeZone(form.departure.timeZone) &&
    (form.departure.ambiguityChoice === null || isFiniteNumber(form.departure.ambiguityChoice)) &&
    isString(form.loadWeight) &&
    SAMPLING_INTERVALS_MILES.includes(form.samplingInterval)
  )
}

function readUi(entry) {
  if (!entry) return null
  const weather = isObject(entry.weather) ? entry.weather : {}
  return {
    form: isTripForm(entry.form) ? entry.form : null,
    submittedKey: isString(entry.submittedKey) ? entry.submittedKey : null,
    view: VIEWS.has(entry.view) ? entry.view : 'form',
    routeId: isString(entry.routeId) ? entry.routeId : null,
    hiddenRouteIds: Array.isArray(entry.hiddenRouteIds) ? entry.hiddenRouteIds.filter(isString) : [],
    showAllCheckpoints: entry.showAllCheckpoints === true,
    weather: {
      mode: MODES.has(weather.mode) ? weather.mode : null,
      hour: Number.isInteger(weather.hour) && weather.hour >= 0 && weather.hour <= 48 ? weather.hour : 0,
      visible: typeof weather.visible === 'boolean' ? weather.visible : null,
      opacity: isFiniteNumber(weather.opacity) && weather.opacity >= 0.2 && weather.opacity <= 0.9 ? weather.opacity : null,
      scope: SCOPES.has(weather.scope) ? weather.scope : null,
    },
    legendOpen: typeof entry.legendOpen === 'boolean' ? entry.legendOpen : null,
  }
}

export function compactPlan(result, overrides) {
  if (!overrides) return result
  return {
    ...result,
    routes: result.routes.map((route) => {
      const override = overrides[route.id]
      if (!override) return route
      return Object.fromEntries(Object.entries(route).filter(([key]) => key === 'id' || !(key in override)))
    }),
  }
}

export function readTripSession() {
  const tripEntry = readEntry('trip')
  let planner = null
  let recalc = null
  if (tripEntry) {
    if (isTripResponse(tripEntry.result) && isTripSnapshot(tripEntry.trip) && Number.isInteger(tripEntry.version)) {
      planner = { result: tripEntry.result, trip: tripEntry.trip, version: tripEntry.version }
      if (tripEntry.recalc != null) {
        if (isRecalculation(tripEntry.recalc, tripEntry.result) && tripEntry.recalc.key === tripEntry.version) {
          recalc = { key: tripEntry.recalc.key, kind: tripEntry.recalc.kind, shown: tripEntry.recalc.shown }
        } else {
          planner = null
        }
      }
    }
    if (!planner) removeEntry('trip')
  }

  let forecast = null
  const forecastEntry = planner ? readEntry('forecast') : null
  if (forecastEntry) {
    const routeSetId = planner.result.route_set?.id
    const valid =
      isString(forecastEntry.key) &&
      Boolean(routeSetId) &&
      forecastEntry.key.startsWith(`${routeSetId}:`) &&
      isForecastResponse(forecastEntry.data) &&
      !forecastEntry.data.demo &&
      readHeatmap(forecastEntry.data) !== null
    if (valid) forecast = { key: forecastEntry.key, data: forecastEntry.data }
    else removeEntry('forecast')
  } else if (!planner) {
    removeEntry('forecast')
  }

  return { planner, recalc, forecast, ui: readUi(readEntry('ui')) }
}

export function saveTrip({ result, trip, version, recalc }) {
  const overrides = recalc?.shown?.routes ?? null
  return writeEntry('trip', {
    version,
    trip,
    result: compactPlan(result, overrides),
    recalc: recalc?.shown ? { key: recalc.key, kind: recalc.kind ?? 'interval', shown: recalc.shown } : null,
  })
}

export function saveForecast(key, data) {
  return writeEntry('forecast', { key, data })
}

export function saveUi(ui) {
  return writeEntry('ui', ui)
}

export function clearTrip() {
  removeEntry('trip')
  removeEntry('forecast')
}

export function clearForecast() {
  removeEntry('forecast')
}
