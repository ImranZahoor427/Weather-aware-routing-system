import { ApiError } from '../services/api'
import data from './demoTripData.json'
import { DEFAULT_DEMO_SCENARIO, DEMO_SAMPLE, DEMO_SCENARIOS } from './demoSample'

const LEVELS = data.meta.levels
const LEVEL_LABELS = { LOW: 'Low', MODERATE: 'Moderate', HIGH: 'High', SEVERE: 'Severe', NO_TRAVEL: 'No Travel' }
const HOUR_MS = 3_600_000
const LATENCY_MS = 450

const CONDITIONS = {
  1: ['mostly_clear', 'Mainly clear'],
  2: ['partly_cloudy', 'Partly cloudy'],
  3: ['overcast', 'Overcast'],
  61: ['rain', 'Slight rain'],
  63: ['rain', 'Moderate rain'],
  65: ['rain', 'Heavy rain'],
  71: ['snow', 'Slight snowfall'],
  73: ['snow', 'Moderate snowfall'],
  75: ['snow', 'Heavy snowfall'],
  95: ['thunderstorm', 'Thunderstorm'],
}

const LOAD_RULES = {
  2: 'Wind 45–54 mph with a load over 30,000 lb',
  3: 'Wind 35–44 mph with a load over 40,000 lb',
}

export const DEMO_NOTICE =
  'Demo data: route geometry is a real openrouteservice route captured once; every weather value, risk level, recommendation and heatmap value is synthetic and illustrative.'

const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z')
const levelOf = (score) => (score === -1 || score === null ? 'UNKNOWN' : LEVELS[score])
const label = (score) => LEVEL_LABELS[levelOf(score)] ?? 'Unknown'
const lbs = (value) => `${value.toLocaleString('en-US')} lb`

function wait(signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, LATENCY_MS)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new ApiError('The request was cancelled.', { code: 'CANCELLED' }))
    })
  })
}

function scenarioOf(id) {
  return data.scenarios[id] ? id : DEFAULT_DEMO_SCENARIO
}

export async function demoSearchLocations(query, { signal } = {}) {
  await wait(signal)
  const text = query.trim().toLowerCase()
  return [DEMO_SAMPLE.origin, DEMO_SAMPLE.destination]
    .filter((place) => place.label.toLowerCase().includes(text))
    .map((place) => ({ ...place }))
}

function checkpointWeather(values, etaMs) {
  const hour = Math.floor(etaMs / HOUR_MS) * HOUR_MS
  const base = {
    provider: 'demo',
    checkpoint_eta: iso(etaMs),
    fetched_at: iso(DEMO_SAMPLE.referenceMs),
    wind_matching_method: null,
    wind_source_timestamps: [],
    precipitation_interval_start: null,
    precipitation_interval_end: null,
    weather_code: null,
    condition: null,
    source_values: {},
  }
  if (!values) {
    return {
      ...base,
      status: 'provider_error',
      wind_speed_mph: null,
      rain_rate_in_per_hour: null,
      snowfall_rate_in_per_hour: null,
      missing_fields: ['wind_speed_mph', 'rain_rate_in_per_hour', 'snowfall_rate_in_per_hour'],
      error_code: 'UPSTREAM_TIMEOUT',
    }
  }
  const [wind, rain, snow, code] = values
  const [group, description] = CONDITIONS[code] ?? [null, null]
  return {
    ...base,
    status: 'available',
    wind_speed_mph: wind,
    rain_rate_in_per_hour: rain,
    snowfall_rate_in_per_hour: snow,
    wind_matching_method: etaMs === hour ? 'exact_hour' : 'linear_interpolation',
    wind_source_timestamps: etaMs === hour ? [iso(hour)] : [iso(hour), iso(hour + HOUR_MS)],
    precipitation_interval_start: iso(hour),
    precipitation_interval_end: iso(hour + HOUR_MS),
    weather_code: code,
    condition: group ? { group, description } : null,
    missing_fields: [],
    error_code: null,
  }
}

function riskReasons(risk, values) {
  const [level, windBase, windAdjusted, rain, snow, rule] = risk
  if (level === -1) return ['Forecast data is missing at this checkpoint, so its risk cannot be assessed.']
  const [wind, rainRate, snowRate] = values
  if (level === 0) return ['Wind, rain and snowfall are all in the Low range.']
  const reasons = []
  if (windAdjusted === level) {
    reasons.push(
      rule
        ? `Wind ${wind.toFixed(1)} mph with a ${lbs(DEMO_SAMPLE.loadWeightLbs)} load raised wind risk from ${label(windBase)} to ${label(windAdjusted)} (load rule ${rule}).`
        : `Wind ${wind.toFixed(1)} mph is in the ${label(windBase)} range.`,
    )
  }
  if (rain === level) reasons.push(`Rain ${rainRate.toFixed(2)} in/hr is in the ${label(rain)} range.`)
  if (snow === level) reasons.push(`Snowfall ${snowRate.toFixed(2)} in/hr is in the ${label(snow)} range.`)
  return reasons
}

function checkpointRisk(risk, values) {
  const [level, windBase, windAdjusted, rain, snow, rule] = risk
  return {
    level: levelOf(level),
    score: level === -1 ? null : level,
    wind_level: windBase === null ? null : levelOf(windBase),
    wind_adjusted_level: windAdjusted === null ? null : levelOf(windAdjusted),
    rain_level: rain === null ? null : levelOf(rain),
    snow_level: snow === null ? null : levelOf(snow),
    load_adjustment: rule
      ? { rule, from: levelOf(windBase), to: levelOf(windAdjusted), description: LOAD_RULES[rule] }
      : null,
    reasons: riskReasons(risk, values),
  }
}

function coverageOf(checkpoints) {
  const total = checkpoints.length
  const full = checkpoints.filter((checkpoint) => checkpoint.weather.status === 'available').length
  const byStatus = { available: full, partial: 0, unavailable: 0, outside_forecast_range: 0, provider_error: total - full }
  return {
    total_checkpoints: total,
    fully_evaluated: full,
    partially_evaluated: 0,
    not_evaluated: total - full,
    coverage_percent: total ? Math.round((full / total) * 1000) / 10 : 0,
    by_status: byStatus,
  }
}

function weatherSummaryOf(checkpoints) {
  const summary = { complete_coverage: checkpoints.every((checkpoint) => checkpoint.weather.status === 'available') }
  for (const name of ['wind_speed_mph', 'rain_rate_in_per_hour', 'snowfall_rate_in_per_hour']) {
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
  return summary
}

function analysisFields(routeIndex, interval, scenario) {
  const route = data.routes[routeIndex]
  const positions = data.intervals[interval][routeIndex]
  const analysis = data.scenarios[scenario].intervals[interval].routes[routeIndex]
  const checkpoints = positions.checkpoints.map(([index, type, lat, lon, meters, miles, elapsed], i) => {
    const etaMs = DEMO_SAMPLE.departureMs + Math.round(elapsed * 1000)
    const weather = checkpointWeather(analysis.weather[i], etaMs)
    return {
      id: `${route.id}-cp-${index}`,
      route_id: route.id,
      index,
      type,
      latitude: lat,
      longitude: lon,
      distance_from_start_meters: meters,
      distance_from_start_miles: miles,
      elapsed_seconds: elapsed,
      eta: iso(Math.floor(etaMs / 1000) * 1000),
      weather_status: weather.status,
      weather,
      risk: checkpointRisk(analysis.risk[i], analysis.weather[i] ?? []),
    }
  })
  const intervals = positions.intervals.map(([meters, miles], i) => ({
    from_checkpoint_id: checkpoints[i].id,
    to_checkpoint_id: checkpoints[i + 1].id,
    distance_meters: meters,
    distance_miles: miles,
  }))
  const segments = analysis.segments.map((score, i) => {
    const from = positions.checkpoints[i]
    const to = positions.checkpoints[i + 1]
    const inner = route.geometry.slice(from[7] + 1, to[7] + 1)
    return {
      from_checkpoint_id: checkpoints[i].id,
      to_checkpoint_id: checkpoints[i + 1].id,
      start_miles: from[5],
      end_miles: to[5],
      distance_miles: positions.intervals[i][1],
      level: levelOf(score),
      score: score === -1 ? null : score,
      geometry: { type: 'LineString', coordinates: [[from[3], from[2]], ...inner, [to[3], to[2]]] },
    }
  })
  const coverage = coverageOf(checkpoints)
  const complete = coverage.fully_evaluated === coverage.total_checkpoints
  return {
    id: route.id,
    sampling_interval_miles: Number(interval),
    checkpoint_analysis_status: 'complete',
    checkpoint_analysis_error: null,
    estimated_arrival_time: iso(DEMO_SAMPLE.departureMs + Math.round(route.duration_seconds * 1000)),
    eta_calculation_method: route.eta_calculation_method,
    distance_calculation_method: route.distance_calculation_method,
    checkpoint_count: checkpoints.length,
    checkpoints,
    checkpoint_intervals: intervals,
    weather_analysis_status: complete ? 'complete' : coverage.fully_evaluated ? 'partial' : 'unavailable',
    weather_coverage: coverage,
    weather_summary: weatherSummaryOf(checkpoints),
    risk_analysis_status: complete ? 'complete' : 'partial',
    risk_summary: analysis.summary,
    risk_segments: segments,
  }
}

function routeFields(routeIndex) {
  const route = data.routes[routeIndex]
  return {
    id: route.id,
    index: route.index,
    label: route.label,
    option: route.option,
    distance_meters: route.distance_meters,
    distance_miles: route.distance_miles,
    duration_seconds: route.duration_seconds,
    departure_time: iso(DEMO_SAMPLE.departureMs),
    arrival_time: iso(DEMO_SAMPLE.departureMs + Math.round(route.duration_seconds * 1000)),
    geometry: { type: 'LineString', coordinates: route.geometry },
    geometry_detail: { display_point_count: route.geometry.length, simplified_for_demo: true },
    provider_notices: [],
  }
}

const REASON_TEXT = { no_travel: 'No Travel conditions', incomplete_weather: 'incomplete weather forecasts' }
const CRITERION_NAMES = {
  severe_miles: 'Severe miles',
  high_miles: 'High miles',
  average_risk: 'average risk',
  duration: 'travel time',
}

function explain(recommendation, routes) {
  const byId = Object.fromEntries(routes.map((route) => [route.id, route]))
  const ineligible = recommendation.ineligible_route_ids.map(
    (id) =>
      `${byId[id].label} is not eligible (${byId[id].risk_summary.ineligibility_reasons.map((reason) => REASON_TEXT[reason]).join(' and ')}).`,
  )
  if (recommendation.status !== 'recommended') {
    return `No route can currently be recommended based on the available weather and risk information. ${ineligible.join(' ')}`
  }
  const [first, second] = recommendation.ranking.map((id) => byId[id])
  const value = (route, criterion) => {
    const summary = route.risk_summary
    if (criterion === 'severe_miles') return `${summary.risk_miles.SEVERE.toFixed(1)} mi`
    if (criterion === 'high_miles') return `${summary.risk_miles.HIGH.toFixed(1)} mi`
    if (criterion === 'average_risk') return summary.average_risk.toFixed(2)
    return `${Math.round(route.duration_seconds / 60)} min`
  }
  let lead
  if (recommendation.deciding_criterion === 'only_eligible') lead = `${first.label} is the only eligible route.`
  else if (recommendation.deciding_criterion === 'tie') lead = `${first.label} and ${second.label} are tied; provider order decides.`
  else {
    const criterion = recommendation.deciding_criterion
    lead = `${first.label} is recommended: it has the lowest ${CRITERION_NAMES[criterion]} among eligible routes (${value(first, criterion)} versus ${value(second, criterion)} on ${second.label}).`
  }
  return [lead, ...ineligible].join(' ')
}

function weatherWarnings(routes) {
  const incomplete = routes.filter((route) => route.weather_analysis_status !== 'complete')
  if (incomplete.length === 0) return []
  const affected = incomplete.reduce((sum, route) => sum + route.weather_coverage.not_evaluated, 0)
  return [
    {
      code: 'WEATHER_INCOMPLETE',
      message: 'Weather forecasts are missing for some checkpoints. Route conditions there could not be evaluated.',
      details: {
        routes: incomplete.map((route) => ({
          route_id: route.id,
          fully_evaluated: route.weather_coverage.fully_evaluated,
          total_checkpoints: route.weather_coverage.total_checkpoints,
        })),
      },
    },
    {
      code: 'WEATHER_PROVIDER_ERROR',
      message: 'The weather provider could not be reached for some checkpoints. Try again shortly.',
      details: { route_ids: incomplete.map((route) => route.id), checkpoint_count: affected, error_codes: ['UPSTREAM_TIMEOUT'] },
    },
  ]
}

function weatherBlock(routes) {
  const statuses = new Set(routes.map((route) => route.weather_analysis_status))
  return {
    status: statuses.size === 1 && statuses.has('complete') ? 'complete' : 'partial',
    provider: 'Demo data (synthetic)',
    provider_id: 'demo',
    attribution: null,
    attribution_url: null,
    forecast_horizon_end: iso(DEMO_SAMPLE.referenceMs + 48 * HOUR_MS),
    rates_are_hourly_averages: true,
    demo: true,
  }
}

function analysisResponse(interval, scenario) {
  const routes = data.routes.map((_, index) => ({ ...routeFields(index), ...analysisFields(index, interval, scenario) }))
  const fixture = data.scenarios[scenario].intervals[interval].recommendation
  const recommendation = { ...fixture, explanation: explain(fixture, routes) }
  return { routes, recommendation }
}

function heatmapOf(scenario) {
  const layers = data.scenarios[scenario].heatmap
  return {
    status: 'available',
    demo: true,
    reference_time: iso(DEMO_SAMPLE.referenceMs),
    hours: data.meta.hours,
    load_weight_lbs: data.meta.load_weight_lbs,
    points: data.heatmap.points,
    layers: {
      risk: { unit: null, values: layers.risk },
      wind_speed_mph: { unit: 'mph', values: layers.wind },
      rain_rate_in_per_hour: { unit: 'in/hr', values: layers.rain },
      snowfall_rate_in_per_hour: { unit: 'in/hr', values: layers.snow },
    },
  }
}

const near = (a, b) => Math.abs(a.latitude - b.latitude) < 1e-3 && Math.abs(a.longitude - b.longitude) < 1e-3

function sampleOnly() {
  return new ApiError(
    'Demo mode includes one sample trip: Chicago, IL to Dallas, TX with a 42,000 lb load, departing at the pre-filled time. Reset the form to use it.',
    { status: 422, code: 'DEMO_SAMPLE_ONLY' },
  )
}

export async function demoPlanTrip(payload, { signal, scenario: requested } = {}) {
  await wait(signal)
  const departureMs = Date.parse(payload.departure_time)
  if (
    !near(payload.origin, DEMO_SAMPLE.origin) ||
    !near(payload.destination, DEMO_SAMPLE.destination) ||
    payload.load_weight_lbs !== DEMO_SAMPLE.loadWeightLbs ||
    Math.abs(departureMs - DEMO_SAMPLE.departureMs) > 60_000
  ) {
    throw sampleOnly()
  }
  const scenario = scenarioOf(requested)
  const interval = String(payload.sampling_interval_miles)
  const { routes, recommendation } = analysisResponse(interval, scenario)
  const weather = weatherBlock(routes)
  const meta = DEMO_SCENARIOS.find((item) => item.id === scenario)
  return {
    demo: { scenario, label: meta.label, description: meta.description, notice: DEMO_NOTICE },
    trip: {
      origin: payload.origin,
      destination: payload.destination,
      departure_time: payload.departure_time,
      departure_time_utc: iso(DEMO_SAMPLE.departureMs),
      load_weight_lbs: payload.load_weight_lbs,
      sampling_interval_miles: payload.sampling_interval_miles,
    },
    route_set: { id: `demo-${scenario}`, expires_at: iso(DEMO_SAMPLE.referenceMs + 24 * HOUR_MS) },
    requested_route_count: 3,
    route_count: routes.length,
    routes,
    routing: data.routing,
    weather,
    weather_analysis_status: weather.status,
    risk_analysis_status: routes.every((route) => route.risk_analysis_status === 'complete') ? 'complete' : 'partial',
    recommendation,
    heatmap: heatmapOf(scenario),
    warnings: weatherWarnings(routes),
    generated_at: iso(Date.now()),
  }
}

export async function demoRecalculateCheckpoints(routeSetId, samplingIntervalMiles, { signal } = {}) {
  await wait(signal)
  const scenario = scenarioOf(String(routeSetId).replace(/^demo-/, ''))
  const { routes, recommendation } = analysisResponse(String(samplingIntervalMiles), scenario)
  const fields = routes.map((route) => {
    const { index, label, option, distance_meters, distance_miles, duration_seconds, departure_time, arrival_time, geometry, geometry_detail, provider_notices, ...rest } = route // eslint-disable-line no-unused-vars
    return rest
  })
  const weather = weatherBlock(routes)
  return {
    sampling_interval_miles: samplingIntervalMiles,
    departure_time_utc: iso(DEMO_SAMPLE.departureMs),
    routes: fields,
    weather,
    weather_analysis_status: weather.status,
    risk_analysis_status: routes.every((route) => route.risk_analysis_status === 'complete') ? 'complete' : 'partial',
    recommendation,
    warnings: weatherWarnings(routes),
  }
}
