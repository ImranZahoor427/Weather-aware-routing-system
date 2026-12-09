export const CHICAGO = {
  id: 'test-chicago',
  label: 'Chicago, IL, United States',
  latitude: 41.87897,
  longitude: -87.66063,
  result_type: 'locality',
  city: 'Chicago',
  region: 'Illinois',
  country: 'United States',
}

export const CHICAGO_HEIGHTS = {
  ...CHICAGO,
  id: 'test-chicago-heights',
  label: 'Chicago Heights, IL, United States',
  latitude: 41.50615,
  longitude: -87.63560,
}

export const DETROIT = {
  id: 'test-detroit',
  label: 'Detroit, MI, United States',
  latitude: 42.33168,
  longitude: -83.04792,
  result_type: 'locality',
  city: 'Detroit',
  region: 'Michigan',
  country: 'United States',
}

const TEST_OPTIONS = [
  { id: 'standard', label: 'Standard truck route' },
  { id: 'shortest', label: 'Shortest distance' },
  { id: 'avoid_highways', label: 'Avoids highways' },
]

const DEPARTURE_MS = Date.parse('2026-12-10T14:00:00Z')
const isoAt = (seconds) => new Date(DEPARTURE_MS + Math.round(seconds) * 1000).toISOString().replace('.000Z', 'Z')

const MEASUREMENTS = ['wind_speed_mph', 'rain_rate_in_per_hour', 'snowfall_rate_in_per_hour']

export function testWeather(index, eta, mode = 'available') {
  const hour = new Date(Math.floor(Date.parse(eta) / 3_600_000) * 3_600_000)
  const iso = (date) => date.toISOString().replace('.000Z', 'Z')
  const base = {
    provider: 'open_meteo',
    checkpoint_eta: eta,
    fetched_at: '2026-12-08T12:00:00Z',
    wind_speed_mph: null,
    rain_rate_in_per_hour: null,
    snowfall_rate_in_per_hour: null,
    wind_matching_method: null,
    wind_source_timestamps: [],
    precipitation_interval_start: null,
    precipitation_interval_end: null,
    weather_code: null,
    condition: null,
    missing_fields: [...MEASUREMENTS],
    error_code: null,
  }
  if (mode === 'outside') return { ...base, status: 'outside_forecast_range', error_code: 'ETA_OUTSIDE_FORECAST_RANGE' }
  if (mode === 'provider_error') return { ...base, status: 'provider_error', error_code: 'UPSTREAM_TIMEOUT' }
  const values = {
    wind_speed_mph: 10 + 1.5 * index,
    rain_rate_in_per_hour: index === 1 ? 0.12 : 0,
    snowfall_rate_in_per_hour: mode === 'partial' ? null : index === 2 ? 0.003 : 0,
  }
  return {
    ...base,
    ...values,
    status: mode === 'partial' ? 'partial' : 'available',
    wind_matching_method: 'linear_interpolation',
    wind_source_timestamps: [iso(hour), iso(new Date(hour.getTime() + 3_600_000))],
    precipitation_interval_start: iso(hour),
    precipitation_interval_end: iso(new Date(hour.getTime() + 3_600_000)),
    weather_code: 3,
    condition: { group: 'overcast', description: 'Overcast' },
    missing_fields: mode === 'partial' ? ['snowfall_rate_in_per_hour'] : [],
    error_code: mode === 'partial' ? 'MISSING_FORECAST_VALUES' : null,
  }
}

export function testRouteWeather(checkpoints) {
  const statuses = ['available', 'partial', 'unavailable', 'outside_forecast_range', 'provider_error']
  const byStatus = Object.fromEntries(statuses.map((status) => [status, 0]))
  for (const checkpoint of checkpoints) byStatus[checkpoint.weather.status] += 1
  const total = checkpoints.length
  const full = byStatus.available
  const partial = byStatus.partial
  const summary = { complete_coverage: total > 0 && full === total }
  for (const name of MEASUREMENTS) {
    let best = null
    let count = 0
    for (const checkpoint of checkpoints) {
      const value = checkpoint.weather[name]
      if (value === null) continue
      count += 1
      if (!best || value > best.value) best = { value, checkpoint_id: checkpoint.id }
    }
    summary[`max_${name}`] = best
    summary[`${name}_checkpoints`] = count
  }
  return {
    weather_analysis_status: total && full === total ? 'complete' : full || partial ? 'partial' : 'unavailable',
    weather_coverage: {
      total_checkpoints: total,
      fully_evaluated: full,
      partially_evaluated: partial,
      not_evaluated: total - full - partial,
      coverage_percent: total ? Math.round((full / total) * 1000) / 10 : 0,
      by_status: byStatus,
    },
    weather_summary: summary,
  }
}

export const TEST_WEATHER_BLOCK = {
  status: 'complete',
  provider: 'Open-Meteo',
  provider_id: 'open_meteo',
  attribution: 'Weather data by Open-Meteo.com',
  attribution_url: 'https://open-meteo.com/',
  licence: 'CC BY 4.0',
  licence_url: 'https://creativecommons.org/licenses/by/4.0/',
  forecast_horizon_end: '2026-12-23T12:00:00Z',
  rates_are_hourly_averages: true,
}

export function testCheckpointFields(routeId, miles, seconds, interval = 25, weatherMode = () => 'available') {
  const marks = []
  for (let mile = 0; mile < miles - 1e-9; mile += interval) marks.push(mile)
  marks.push(miles)
  const [start, end] = [[-87.66063, 41.87897], [-83.04792, 42.33168]]
  const checkpoints = marks.map((mile, index) => {
    const fraction = mile / miles
    const elapsed = seconds * fraction
    return {
      id: `${routeId}-cp-${index}`,
      route_id: routeId,
      index,
      type: index === 0 ? 'origin' : index === marks.length - 1 ? 'destination' : 'intermediate',
      latitude: start[1] + (end[1] - start[1]) * fraction,
      longitude: start[0] + (end[0] - start[0]) * fraction,
      distance_from_start_meters: mile * 1609.344,
      distance_from_start_miles: mile,
      elapsed_seconds: elapsed,
      eta: isoAt(elapsed),
      geometry_edge_index: 0,
    }
  })
  checkpoints.forEach((checkpoint, index) => {
    checkpoint.weather = testWeather(index, checkpoint.eta, weatherMode(index, checkpoints.length))
    checkpoint.weather_status = checkpoint.weather.status
  })
  return {
    sampling_interval_miles: interval,
    checkpoint_analysis_status: 'complete',
    checkpoint_analysis_error: null,
    estimated_arrival_time: isoAt(seconds),
    eta_calculation_method: 'step_based',
    distance_calculation_method: 'provider_steps',
    checkpoint_count: checkpoints.length,
    checkpoints,
    checkpoint_intervals: checkpoints.slice(1).map((checkpoint, i) => ({
      from_checkpoint_id: checkpoints[i].id,
      to_checkpoint_id: checkpoint.id,
      distance_meters: checkpoint.distance_from_start_meters - checkpoints[i].distance_from_start_meters,
      distance_miles: checkpoint.distance_from_start_miles - checkpoints[i].distance_from_start_miles,
    })),
    ...testRouteWeather(checkpoints),
  }
}

export const FAILED_CHECKPOINT_FIELDS = {
  sampling_interval_miles: 25,
  checkpoint_analysis_status: 'failed',
  checkpoint_analysis_error: {
    code: 'GEOMETRY_DISTANCE_MISMATCH',
    message: "The route geometry does not match the provider's route distance.",
  },
  estimated_arrival_time: null,
  eta_calculation_method: null,
  distance_calculation_method: null,
  checkpoint_count: null,
  checkpoints: [],
  checkpoint_intervals: [],
  weather_analysis_status: 'unavailable',
  weather_coverage: null,
  weather_summary: null,
}

export const WEATHER_COMPLETE = () => 'available'
export const lastOutsideRange = (count) => (index, total) => (index >= total - count ? 'outside' : 'available')
export const allProviderErrors = () => 'provider_error'

function testRoute(index, miles, seconds, midLat, interval, weatherMode) {
  return {
    id: `route-${index + 1}`,
    index,
    label: `Route ${index + 1}`,
    option: TEST_OPTIONS[index],
    distance_meters: Math.round(miles * 1609.344),
    distance_miles: miles,
    duration_seconds: seconds,
    departure_time: '2026-12-10T14:00:00Z',
    arrival_time: new Date(Date.parse('2026-12-10T14:00:00Z') + seconds * 1000).toISOString().replace('.000Z', 'Z'),
    geometry: {
      type: 'LineString',
      coordinates: [
        [-87.66063, 41.87897],
        [-85.5, midLat],
        [-83.04792, 42.33168],
      ],
    },
    geometry_detail: { display_point_count: 3, source_point_count: 3, display_tolerance_meters: 5 },
    sections: [],
    provider_notices: [],
    ...testCheckpointFields(`route-${index + 1}`, miles, seconds, interval, weatherMode),
  }
}

export function recalculationResult(interval, { routeCount = 3, weatherMode = WEATHER_COMPLETE, warnings = [] } = {}) {
  return {
    sampling_interval_miles: interval,
    departure_time_utc: '2026-12-10T14:00:00Z',
    routes: ROUTE_SHAPES.slice(0, routeCount).map(([miles, seconds], index) => ({
      id: `route-${index + 1}`,
      ...testCheckpointFields(`route-${index + 1}`, miles, seconds, interval, weatherMode),
    })),
    weather: TEST_WEATHER_BLOCK,
    weather_analysis_status: 'complete',
    warnings,
  }
}

const ROUTE_SHAPES = [
  [282.719, 16200, 42.1],
  [292.354, 16900, 41.6],
  [299.002, 17400, 42.6],
]

export function planResult({
  routeCount = 3,
  warnings = [],
  interval = 25,
  routeSet = { id: 'A'.repeat(32), expires_at: '2026-12-08T12:30:00Z' },
  weatherMode = WEATHER_COMPLETE,
} = {}) {
  const routes = ROUTE_SHAPES.map(([miles, seconds, midLat], index) =>
    testRoute(index, miles, seconds, midLat, interval, weatherMode),
  )
  return {
    trip: {},
    route_set: routeSet,
    requested_route_count: 3,
    route_count: routeCount,
    routes: routes.slice(0, routeCount),
    routing: {
      provider: 'openrouteservice (HeiGIT)',
      profile: 'driving-hgv',
      strategy: 'options',
      vehicle_profile: 'provider_default',
      departure_time_used_by_provider: false,
      attribution: '© openrouteservice.org by HeiGIT | Map data © OpenStreetMap contributors',
    },
    weather: TEST_WEATHER_BLOCK,
    weather_analysis_status: 'complete',
    warnings,
    generated_at: '2026-12-08T12:00:00Z',
  }
}

export function fakeSearch(query) {
  const text = query.toLowerCase()
  return Promise.resolve([CHICAGO, CHICAGO_HEIGHTS, DETROIT].filter((item) => item.label.toLowerCase().startsWith(text)))
}
