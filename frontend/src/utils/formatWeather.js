function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

export function formatWind(mph) {
  return isNumber(mph) ? `${mph.toFixed(1)} mph` : null
}

export function formatRate(inchesPerHour) {
  if (!isNumber(inchesPerHour)) return null
  if (inchesPerHour > 0 && inchesPerHour < 0.005) return '<0.01 in/hr'
  return `${inchesPerHour.toFixed(2)} in/hr`
}

export function formatWindValue(mph) {
  return isNumber(mph) ? mph.toFixed(1) : null
}

export function formatRateValue(inchesPerHour) {
  if (!isNumber(inchesPerHour)) return null
  if (inchesPerHour > 0 && inchesPerHour < 0.005) return '<0.01'
  return inchesPerHour.toFixed(2)
}

export const WEATHER_STATUS_LABELS = {
  available: 'Available',
  partial: 'Partial',
  unavailable: 'Unavailable',
  outside_forecast_range: 'Outside forecast range',
  provider_error: 'Forecast error',
  not_evaluated: 'Pending',
}

export function weatherStatusText(status) {
  return WEATHER_STATUS_LABELS[status] ?? 'Unavailable'
}

const MEASUREMENT_NAMES = {
  wind_speed_mph: 'wind',
  rain_rate_in_per_hour: 'rain',
  snowfall_rate_in_per_hour: 'snowfall',
}

export function weatherReason(weather) {
  if (!weather || weather.status === 'available') return null
  switch (weather.error_code) {
    case 'ETA_OUTSIDE_FORECAST_RANGE':
      return weather.status === 'partial'
        ? `The forecast ends before this ETA for ${missingList(weather)}.`
        : 'The arrival time is beyond the available forecast.'
    case 'MISSING_FORECAST_VALUES':
      return `The forecast has no value for ${missingList(weather)}.`
    case 'WEATHER_USAGE_LIMIT_REACHED':
      return "The weather service's usage limit for this server was reached."
    case 'WEATHER_LOCATION_LIMIT':
      return 'This trip has more checkpoint locations than are fetched at once.'
    case 'UPSTREAM_TIMEOUT':
      return 'The weather service took too long to respond.'
    case 'UPSTREAM_RATE_LIMITED':
      return 'The weather service is busy (usage limit).'
    case 'INVALID_UPSTREAM_RESPONSE':
      return 'The weather service returned data that could not be used.'
    default:
      return 'The weather service could not be reached.'
  }
}

function missingList(weather) {
  const names = (weather.missing_fields ?? []).map((field) => MEASUREMENT_NAMES[field] ?? field)
  if (names.length <= 1) return names[0] ?? 'some values'
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

export function coverageText(coverage) {
  if (!coverage) return null
  return `${coverage.fully_evaluated} / ${coverage.total_checkpoints}`
}

