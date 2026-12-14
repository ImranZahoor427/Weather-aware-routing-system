import { DEFAULT_SAMPLING_INTERVAL_MILES, SAMPLING_INTERVALS_MILES } from '../../constants/appConfig'
import { defaultDeparture, getBrowserTimeZone, resolveWallTime, toOffsetIso, wallDateTime } from '../../utils/dateTime'
import { parseLoadWeight } from '../../utils/loadWeight'

const LOCATION_KINDS = new Set(['settlement', 'street', 'address', 'place', 'feature', 'region'])

export function initialTripForm(nowMs = Date.now(), timeZone = getBrowserTimeZone()) {
  return {
    origin: { text: '', location: null },
    destination: { text: '', location: null },
    departure: { ...defaultDeparture(timeZone, nowMs), timeZone, ambiguityChoice: null },
    loadWeight: '',
    samplingInterval: DEFAULT_SAMPLING_INTERVAL_MILES,
  }
}

export function presetTripForm(preset, timeZone = getBrowserTimeZone()) {
  return {
    origin: { text: preset.origin.label, location: preset.origin },
    destination: { text: preset.destination.label, location: preset.destination },
    departure: { ...wallDateTime(preset.departureMs, timeZone), timeZone, ambiguityChoice: null },
    loadWeight: preset.loadWeightLbs.toLocaleString('en-US'),
    samplingInterval: DEFAULT_SAMPLING_INTERVAL_MILES,
  }
}

function sameLocation(a, b) {
  return Math.abs(a.latitude - b.latitude) < 1e-6 && Math.abs(a.longitude - b.longitude) < 1e-6
}

export function resolveDeparture(departure) {
  return resolveWallTime(departure.date, departure.time, departure.timeZone)
}

export function validateTripForm(form, nowMs = Date.now()) {
  const errors = {}

  if (!form.origin.location) {
    errors.origin = form.origin.text.trim() ? 'Choose a location from the suggestions.' : 'Enter a starting location.'
  }
  if (!form.destination.location) {
    errors.destination = form.destination.text.trim()
      ? 'Choose a location from the suggestions.'
      : 'Enter a destination.'
  } else if (form.origin.location && sameLocation(form.origin.location, form.destination.location)) {
    errors.destination = 'Choose a destination different from the origin.'
  }

  const { departure } = form
  const resolution = resolveDeparture(departure)
  let chosen = null
  if (!departure.date || !departure.time) {
    errors.departure = 'Enter a departure date and time.'
  } else if (resolution.status === 'invalid') {
    errors.departure = 'Enter a valid departure date and time.'
  } else if (resolution.status === 'nonexistent') {
    errors.departure = `${departure.time} does not exist on that date in this time zone (clocks go forward). Choose another time.`
  } else if (resolution.status === 'ambiguous') {
    chosen = resolution.candidates.find((candidate) => candidate.offsetMinutes === departure.ambiguityChoice)
    if (!chosen) errors.departure = 'This time occurs twice on that date. Choose which one.'
  } else {
    chosen = resolution.candidates[0]
  }
  if (chosen && chosen.instantMs < nowMs) {
    errors.departure = 'Departure time must be in the future.'
  }

  const load = parseLoadWeight(form.loadWeight)
  if (load.error) errors.loadWeight = load.error

  if (!SAMPLING_INTERVALS_MILES.includes(form.samplingInterval)) {
    errors.samplingInterval = 'Choose 10, 25 or 50 miles.'
  }

  if (Object.keys(errors).length) return { errors }

  const toApiLocation = ({ label, latitude, longitude, result_type: resultType, kind }) => {
    const location = { label, latitude, longitude }
    if (typeof resultType === 'string' && /^[a-z_]{1,40}$/.test(resultType)) location.result_type = resultType
    if (LOCATION_KINDS.has(kind)) location.kind = kind
    return location
  }
  const payload = {
    origin: toApiLocation(form.origin.location),
    destination: toApiLocation(form.destination.location),
    departure_time: toOffsetIso(departure.date, departure.time, chosen.offsetMinutes),
    load_weight_lbs: load.value,
    sampling_interval_miles: form.samplingInterval,
  }
  return {
    payload,
    trip: {
      origin: payload.origin,
      destination: payload.destination,
      departureInstantMs: chosen.instantMs,
      departureTime: payload.departure_time,
      timeZone: departure.timeZone,
      loadWeightLbs: load.value,
      samplingIntervalMiles: form.samplingInterval,
    },
  }
}

export function tripFormKey(form) {
  return JSON.stringify([
    form.origin.location && [form.origin.location.latitude, form.origin.location.longitude, form.origin.location.label],
    form.destination.location && [
      form.destination.location.latitude,
      form.destination.location.longitude,
      form.destination.location.label,
    ],
    form.departure,
    form.loadWeight.trim(),
    form.samplingInterval,
    form.demoScenario ?? null,
  ])
}

export function fieldErrorsFromApi(details) {
  const fields = {
    origin: 'origin',
    destination: 'destination',
    departure_time: 'departure',
    load_weight_lbs: 'loadWeight',
    sampling_interval_miles: 'samplingInterval',
  }
  const firstMessage = (value) => {
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value.map(firstMessage).find(Boolean) ?? null
    if (value && typeof value === 'object') return Object.values(value).map(firstMessage).find(Boolean) ?? null
    return null
  }
  const errors = {}
  for (const [apiField, formField] of Object.entries(fields)) {
    const message = details ? firstMessage(details[apiField]) : null
    if (message && message.length <= 200) errors[formField] = message
  }
  return errors
}
