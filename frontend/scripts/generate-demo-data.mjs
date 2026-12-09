import { readFileSync, writeFileSync } from 'node:fs'

const LOAD_LBS = 42_000
const DEPARTURE_OFFSET_HOURS = 2
const HOURS = 49
const INTERVALS = ['10', '25', '50']
const LEVELS = ['LOW', 'MODERATE', 'HIGH', 'SEVERE', 'NO_TRAVEL']
const UNKNOWN = -1

const capture = JSON.parse(readFileSync(new URL('./demo-data/route-capture.json', import.meta.url), 'utf8'))
const routes = capture.routes

const RAD = Math.PI / 180
function miles(lat1, lon1, lat2, lon2) {
  const a =
    Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lon2 - lon1) * RAD) / 2) ** 2
  return 3958.8 * 2 * Math.asin(Math.sqrt(a))
}

function edgeIndex(geometry, lon, lat) {
  const k = Math.cos(lat * RAD)
  let best = Infinity
  let index = 0
  for (let i = 0; i < geometry.length - 1; i += 1) {
    const [ax, ay] = [geometry[i][0] * k, geometry[i][1]]
    const [bx, by] = [geometry[i + 1][0] * k, geometry[i + 1][1]]
    const [px, py] = [lon * k, lat]
    const [dx, dy] = [bx - ax, by - ay]
    const length = dx * dx + dy * dy
    const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length))
    const d = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2
    if (d < best) {
      best = d
      index = i
    }
  }
  return index
}

function distanceToRoute(route, lat, lon) {
  let best = Infinity
  for (const [x, y] of route.geometry) best = Math.min(best, miles(lat, lon, y, x))
  return best
}

function pointAt(routeIndex, fraction) {
  const checkpoints = routes[routeIndex].intervals['25'].checkpoints
  const cp = checkpoints[Math.round(fraction * (checkpoints.length - 1))]
  return { lat: cp[2], lon: cp[3], t: DEPARTURE_OFFSET_HOURS + cp[6] / 3600 }
}

function isolatedFraction(routeIndex, from, to) {
  const checkpoints = routes[routeIndex].intervals['25'].checkpoints
  let best = { fraction: from, separation: -1 }
  for (let i = 0; i < checkpoints.length; i += 1) {
    const fraction = i / (checkpoints.length - 1)
    if (fraction < from || fraction > to) continue
    const [, , lat, lon] = checkpoints[i]
    const separation = Math.min(
      ...routes.filter((_, j) => j !== routeIndex).map((route) => distanceToRoute(route, lat, lon)),
    )
    if (separation > best.separation) best = { fraction, separation }
  }
  return best
}

function cellAt(routeIndex, fraction, props) {
  return { ...pointAt(routeIndex, fraction), vlat: 0.05, vlon: 0.08, ...props }
}

function field(cells, lat, lon, t) {
  let wind = 9 + 3 * Math.sin(lat * 0.9 + t * 0.15) + 2.5 * Math.cos(lon * 0.7 - t * 0.1)
  let rain = 0
  let snow = 0
  let cloud = 0
  for (const cell of cells) {
    const clat = cell.lat + cell.vlat * (t - cell.t)
    const clon = cell.lon + cell.vlon * (t - cell.t)
    const d = miles(lat, lon, clat, clon)
    const strength = Math.exp(-((d / cell.radius) ** 2)) * Math.exp(-(((t - cell.t) / cell.tau) ** 2))
    wind += (cell.wind ?? 0) * strength
    rain += (cell.rain ?? 0) * strength
    snow += (cell.snow ?? 0) * strength
    cloud = Math.max(cloud, strength)
  }
  const round = (value, digits) => Number(value.toFixed(digits))
  return {
    wind: round(Math.max(0, wind), 1),
    rain: rain < 0.005 ? 0 : round(rain, 2),
    snow: snow < 0.005 ? 0 : round(snow, 2),
    cloud,
  }
}

function weatherCode({ wind, rain, snow, cloud }) {
  if (snow >= 1) return 75
  if (snow >= 0.3) return 73
  if (snow > 0) return 71
  if (rain >= 0.25 && wind >= 30) return 95
  if (rain >= 0.3) return 65
  if (rain >= 0.1) return 63
  if (rain > 0) return 61
  if (cloud > 0.3) return 3
  if (cloud > 0.08) return 2
  return 1
}

function windLevel(w) {
  if (w < 25) return 0
  if (w < 35) return 1
  if (w < 45) return 2
  if (w < 55) return 3
  return 4
}
function rainLevel(r) {
  if (r < 0.1) return 0
  if (r < 0.25) return 1
  if (r < 0.5) return 2
  if (r <= 1) return 3
  return 4
}
function snowLevel(s) {
  if (s < 0.5) return 0
  if (s < 1) return 1
  if (s < 2) return 2
  if (s <= 3) return 3
  return 4
}
function loadAdjusted(w, base, load) {
  if (w >= 55) return [4, 1]
  if (w >= 45 && w < 55 && load > 30_000) return [Math.max(base, 4), 2]
  if (w >= 35 && w < 45 && load > 40_000) return [Math.max(base, 3), 3]
  return [base, null]
}

function checkpointRisk(weather) {
  if (!weather) return [UNKNOWN, null, null, null, null, null]
  const base = windLevel(weather.wind)
  const [adjusted, rule] = loadAdjusted(weather.wind, base, LOAD_LBS)
  const rain = rainLevel(weather.rain)
  const snow = snowLevel(weather.snow)
  return [Math.max(adjusted, rain, snow), base, adjusted, rain, snow, adjusted > base ? rule : null]
}

const round2 = (value) => Math.round(value * 100) / 100

function summarize(route, intervalData, risks, weatherList) {
  const riskMiles = Object.fromEntries(LEVELS.map((level) => [level, 0]))
  let unassessed = 0
  let weighted = 0
  const segments = intervalData.intervals.map(([, distance], i) => {
    const a = risks[i][0]
    const b = risks[i + 1][0]
    if (a === UNKNOWN || b === UNKNOWN) {
      unassessed += distance
      return UNKNOWN
    }
    const level = Math.max(a, b)
    riskMiles[LEVELS[level]] += distance
    weighted += distance * level
    return level
  })
  const assessed = route.distance_miles - unassessed
  const noTravelCheckpoints = risks.filter((risk) => risk[0] === 4).length
  const missing = weatherList.filter((weather) => !weather).length
  const reasons = []
  if (noTravelCheckpoints > 0) reasons.push('no_travel')
  if (missing > 0) reasons.push('incomplete_weather')
  const known = risks.filter((risk) => risk[0] !== UNKNOWN).map((risk) => risk[0])
  const summary = {
    risk_miles: Object.fromEntries(Object.entries(riskMiles).map(([level, value]) => [level, round2(value)])),
    unassessed_miles: round2(unassessed),
    assessed_miles: round2(assessed),
    average_risk: assessed > 0 ? Math.round((weighted / assessed) * 1000) / 1000 : null,
    max_risk: known.length ? LEVELS[Math.max(...known)] : 'UNKNOWN',
    no_travel_checkpoint_count: noTravelCheckpoints,
    unknown_checkpoint_count: missing,
    eligible: reasons.length === 0,
    ineligibility_reasons: reasons,
  }
  const total = Object.values(summary.risk_miles).reduce((sum, value) => sum + value, 0) + summary.unassessed_miles
  if (Math.abs(total - route.distance_miles) > 0.05) throw new Error(`risk miles do not add up for ${route.id}`)
  return { segments, summary }
}

const CRITERIA = [
  ['severe_miles', (s) => s.summary.risk_miles.SEVERE],
  ['high_miles', (s) => s.summary.risk_miles.HIGH],
  ['average_risk', (s) => s.summary.average_risk],
  ['duration', (s) => s.route.duration_seconds],
]

function recommend(results) {
  const eligible = results.filter((item) => item.summary.eligible)
  const ineligible = results.filter((item) => !item.summary.eligible).map((item) => item.route.id)
  if (eligible.length === 0) {
    return {
      status: 'no_eligible_route',
      route_id: null,
      ranking: [],
      ineligible_route_ids: ineligible,
      deciding_criterion: null,
      criteria_order: CRITERIA.map(([name]) => name),
    }
  }
  const key = (item) => [...CRITERIA.map(([, get]) => get(item)), item.route.index]
  eligible.sort((a, b) => {
    const [ka, kb] = [key(a), key(b)]
    for (let i = 0; i < ka.length; i += 1) if (ka[i] !== kb[i]) return ka[i] - kb[i]
    return 0
  })
  let deciding = 'only_eligible'
  if (eligible.length > 1) {
    deciding = 'tie'
    for (const [name, get] of CRITERIA) {
      if (get(eligible[0]) !== get(eligible[1])) {
        deciding = name
        break
      }
    }
  }
  return {
    status: 'recommended',
    route_id: eligible[0].route.id,
    ranking: eligible.map((item) => item.route.id),
    ineligible_route_ids: ineligible,
    deciding_criterion: deciding,
    criteria_order: CRITERIA.map(([name]) => name),
  }
}

const r2Isolated = isolatedFraction(1, 0.3, 0.8)
const r1Isolated = isolatedFraction(0, 0.25, 0.75)
const r3Isolated = isolatedFraction(2, 0.35, 0.85)
console.log('isolation (mi):', r1Isolated, r2Isolated, r3Isolated)

const chicagoSnow = { lat: 42.3, lon: -88.6, t: 36, vlat: -0.03, vlon: 0.06, radius: 140, tau: 9, snow: 1.3, wind: 8 }
const scenarios = {
  mixed: {
    label: 'Mixed conditions',
    description: 'One route crosses a wind storm (No Travel), the others see rain and gusty wind.',
    cells: [
      cellAt(1, r2Isolated.fraction, { radius: 60, tau: 4, wind: 46, rain: 0.22 }),
      cellAt(0, r1Isolated.fraction, { radius: 55, tau: 4, wind: 31, rain: 0.18 }),
      cellAt(2, r3Isolated.fraction, { radius: 60, tau: 5, wind: 17, rain: 0.36 }),
      { lat: 34.5, lon: -99.5, t: 20, vlat: 0.12, vlon: 0.3, radius: 220, tau: 16, rain: 0.07, wind: 5 },
      chicagoSnow,
    ],
    missing: () => false,
    expect: (rec) => rec.status === 'recommended' && rec.route_id === 'route-3' && rec.deciding_criterion === 'severe_miles',
  },
  severe: {
    label: 'Severe storm',
    description: 'A large wind storm reaches every route and one route has missing forecasts: no route is eligible.',
    cells: [
      cellAt(0, 0.5, { radius: 110, tau: 7, wind: 47, rain: 0.3 }),
      cellAt(1, 0.55, { radius: 110, tau: 7, wind: 47, rain: 0.3 }),
      cellAt(2, r3Isolated.fraction, { radius: 70, tau: 5, wind: 20, rain: 0.75 }),
      chicagoSnow,
    ],
    missing: (routeIndex, fraction) => routeIndex === 2 && fraction >= 0.3 && fraction <= 0.42,
    expect: (rec, results) =>
      rec.status === 'no_eligible_route' &&
      results[0].summary.ineligibility_reasons.includes('no_travel') &&
      results[1].summary.ineligibility_reasons.includes('no_travel') &&
      results[2].summary.ineligibility_reasons.includes('incomplete_weather'),
  },
}

const allPoints = routes.flatMap((route) => route.geometry)
const lons = allPoints.map((p) => p[0])
const lats = allPoints.map((p) => p[1])
const STEP = 0.3
const grid = []
for (let lat = Math.floor((Math.min(...lats) - 0.6) / STEP) * STEP; lat <= Math.max(...lats) + 0.6; lat += STEP) {
  for (let lon = Math.floor((Math.min(...lons) - 0.6) / STEP) * STEP; lon <= Math.max(...lons) + 0.6; lon += STEP) {
    const [y, x] = [Number(lat.toFixed(2)), Number(lon.toFixed(2))]
    if (Math.min(...routes.map((route) => distanceToRoute(route, y, x))) <= 32) grid.push([x, y])
  }
}
console.log('corridor grid points:', grid.length)

const output = {
  meta: {
    notice:
      'DEMO DATA. Route geometry, distances, durations and checkpoints were captured once from openrouteservice (Chicago, IL → Dallas, TX). All weather, risk, recommendation and heatmap values are synthetic and illustrative only.',
    generator: 'frontend/scripts/generate-demo-data.mjs',
    load_weight_lbs: LOAD_LBS,
    departure_offset_hours: DEPARTURE_OFFSET_HOURS,
    hours: HOURS,
    levels: LEVELS,
  },
  routing: capture.routing,
  trip: capture.trip,
  routes: routes.map((route) => ({
    id: route.id,
    index: route.index,
    label: route.label,
    option: route.option,
    distance_meters: route.distance_meters,
    distance_miles: route.distance_miles,
    duration_seconds: route.duration_seconds,
    eta_calculation_method: route.eta_calculation_method,
    distance_calculation_method: route.distance_calculation_method,
    geometry: route.geometry,
  })),
  intervals: Object.fromEntries(
    INTERVALS.map((interval) => [
      interval,
      routes.map((route) => ({
        checkpoints: route.intervals[interval].checkpoints.map((cp) => [
          ...cp.slice(0, 7),
          edgeIndex(route.geometry, cp[3], cp[2]),
        ]),
        intervals: route.intervals[interval].intervals,
      })),
    ]),
  ),
  heatmap: { points: grid },
  scenarios: {},
}

for (const [name, scenario] of Object.entries(scenarios)) {
  const built = { label: scenario.label, description: scenario.description, intervals: {}, heatmap: {} }
  for (const interval of INTERVALS) {
    const results = routes.map((route, routeIndex) => {
      const data = route.intervals[interval]
      const weatherList = data.checkpoints.map((cp) => {
        const fraction = cp[5] / route.distance_miles
        if (scenario.missing(routeIndex, fraction)) return null
        const value = field(scenario.cells, cp[2], cp[3], DEPARTURE_OFFSET_HOURS + cp[6] / 3600)
        return { ...value, code: weatherCode(value) }
      })
      const risks = weatherList.map(checkpointRisk)
      const { segments, summary } = summarize(route, data, risks, weatherList)
      return {
        route,
        summary,
        weather: weatherList.map((w) => (w ? [w.wind, w.rain, w.snow, w.code] : null)),
        risk: risks,
        segments,
      }
    })
    const recommendation = recommend(results)
    if (!scenario.expect(recommendation, results)) {
      console.error(name, interval, JSON.stringify(recommendation), results.map((r) => r.summary))
      throw new Error(`scenario ${name} at ${interval} mi does not show what it is meant to`)
    }
    built.intervals[interval] = {
      routes: results.map(({ route, summary, weather, risk, segments }) => ({ id: route.id, summary, weather, risk, segments })),
      recommendation,
    }
    console.log(
      name,
      interval,
      recommendation.status,
      recommendation.route_id,
      recommendation.deciding_criterion,
      results.map((r) => `${r.route.id}: S ${r.summary.risk_miles.SEVERE} H ${r.summary.risk_miles.HIGH} avg ${r.summary.average_risk} ${r.summary.ineligibility_reasons}`).join(' | '),
    )
  }
  const layers = { wind: [], rain: [], snow: [], risk: [] }
  for (let hour = 0; hour < HOURS; hour += 1) {
    const row = grid.map(([lon, lat]) => {
      if (name === 'severe' && hour >= 45 && lat < 33.6) return null
      return field(scenario.cells, lat, lon, hour)
    })
    layers.wind.push(row.map((v) => (v ? v.wind : null)))
    layers.rain.push(row.map((v) => (v ? v.rain : null)))
    layers.snow.push(row.map((v) => (v ? v.snow : null)))
    layers.risk.push(row.map((v) => (v ? checkpointRisk(v)[0] : null)))
  }
  built.heatmap = layers
  output.scenarios[name] = built
}

const target = new URL('../src/mocks/demoTripData.json', import.meta.url)
writeFileSync(target, JSON.stringify(output))
console.log('written', target.pathname, Math.round(JSON.stringify(output).length / 1024), 'kB')
