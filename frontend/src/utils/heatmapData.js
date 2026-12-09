import { RISK_LEVEL_ORDER } from '../constants/riskLevels'
import { formatEtaParts } from './dateTime'

const HOUR_MS = 3_600_000

export function forecastTimeLabel(referenceMs, hour, timeZone) {
  if (!Number.isFinite(referenceMs)) return null
  const parts = formatEtaParts(referenceMs + hour * HOUR_MS, timeZone)
  return parts ? `${parts.date}, ${parts.time} ${parts.zone}` : null
}

const isPoint = (point) =>
  Array.isArray(point) &&
  point.length === 2 &&
  Number.isFinite(point[0]) &&
  Number.isFinite(point[1]) &&
  Math.abs(point[0]) <= 180 &&
  Math.abs(point[1]) <= 90

const STATUSES = new Set(['complete', 'partial', 'unavailable'])
const finiteOrNull = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const timeOrNull = (value) => {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(ms) ? ms : null
}
const text = (value) => (typeof value === 'string' ? value : null)

function readCorridor(corridor) {
  if (!corridor || typeof corridor !== 'object') return null
  return {
    halfWidthMiles: finiteOrNull(corridor.half_width_miles),
    spacingMiles: finiteOrNull(corridor.spacing_miles),
    requestedSpacingMiles: finiteOrNull(corridor.requested_spacing_miles),
    sampleCount: finiteOrNull(corridor.sample_count),
    maxSamples: finiteOrNull(corridor.max_samples),
    reducedResolution: corridor.reduced_resolution === true,
    routeIds: Array.isArray(corridor.route_ids) ? corridor.route_ids.filter((id) => typeof id === 'string') : [],
  }
}

function readCoverage(coverage) {
  if (!coverage || typeof coverage !== 'object') return null
  return {
    total: finiteOrNull(coverage.points_total),
    complete: finiteOrNull(coverage.points_complete),
    partial: finiteOrNull(coverage.points_partial),
    unavailable: finiteOrNull(coverage.points_unavailable),
  }
}

export function readHeatmap(heatmap) {
  if (!heatmap || typeof heatmap !== 'object' || !Array.isArray(heatmap.points) || !heatmap.layers) return null
  const referenceMs = Date.parse(heatmap.reference_time)
  if (!Number.isFinite(referenceMs) || !heatmap.points.every(isPoint)) return null
  const layers = {}
  for (const [key, layer] of Object.entries(heatmap.layers)) {
    const values = layer?.values
    if (!Array.isArray(values) || values.length === 0) continue
    if (!values.every((row) => Array.isArray(row) && row.length === heatmap.points.length)) continue
    layers[key] = values
  }
  if (Object.keys(layers).length === 0) return null
  const hours = Math.min(...Object.values(layers).map((values) => values.length))
  const pointRoutes =
    Array.isArray(heatmap.point_routes) &&
    heatmap.point_routes.length === heatmap.points.length &&
    heatmap.point_routes.every((ids) => Array.isArray(ids) && ids.every((id) => typeof id === 'string'))
      ? heatmap.point_routes
      : null
  const frameStatus = Array.isArray(heatmap.frame_status)
    ? heatmap.frame_status.slice(0, hours).map((status) => (STATUSES.has(status) ? status : null))
    : null
  return {
    referenceMs,
    points: heatmap.points,
    layers,
    maxHour: hours - 1,
    demo: heatmap.demo === true,
    status: STATUSES.has(heatmap.status) ? heatmap.status : null,
    frameStatus,
    pointRoutes,
    corridor: readCorridor(heatmap.corridor),
    coverage: readCoverage(heatmap.coverage),
    fetchedAtMs: timeOrNull(heatmap.fetched_at),
    staleAfterMs: timeOrNull(heatmap.stale_after),
    loadWeightLbs: finiteOrNull(heatmap.load_weight_lbs),
    warnings: Array.isArray(heatmap.warnings)
      ? heatmap.warnings.filter((warning) => text(warning?.code) && text(warning?.message)).map(({ code, message }) => ({ code, message }))
      : [],
  }
}

export function corridorIndices(data, routeId) {
  if (!data?.pointRoutes || !routeId) return null
  const indices = []
  data.pointRoutes.forEach((ids, index) => {
    if (ids.includes(routeId)) indices.push(index)
  })
  return indices
}

export function pickValues(values, indices) {
  if (!values || !indices) return values
  return indices.map((index) => values[index])
}

export function heatmapValues(data, key, hour) {
  return data?.layers[key]?.[hour] ?? null
}

export function summarizeHour(values, kind) {
  if (!values) return null
  const present = values.filter((value) => typeof value === 'number' && Number.isFinite(value))
  const missing = values.length - present.length
  if (kind === 'levels') {
    const counts = Object.fromEntries(RISK_LEVEL_ORDER.map((level) => [level, 0]))
    for (const value of present) {
      const level = RISK_LEVEL_ORDER[value]
      if (level) counts[level] += 1
    }
    return { total: values.length, missing, counts }
  }
  return { total: values.length, missing, max: present.length ? Math.max(...present) : null }
}

const plural = (count, one, many) => (count === 1 ? one : many)

export function describeRiskHour(summary, levelLabel) {
  if (!summary || summary.total === 0) return null
  const { total, missing, counts } = summary
  const present = total - missing
  const missingText = missing
    ? ` ${missing} ${plural(missing, 'location has', 'locations have')} no forecast for this hour.`
    : ''
  if (present === 0) return 'No forecast is available for this hour at any weather location.'
  const highest = [...RISK_LEVEL_ORDER].reverse().find((level) => counts[level] > 0)
  if (highest === RISK_LEVEL_ORDER[0]) {
    const subject = missing ? `All ${present} weather ${plural(present, 'location', 'locations')} with a forecast` : `All ${total} weather ${plural(total, 'location', 'locations')}`
    return `${subject} ${plural(missing ? present : total, 'has', 'have')} low forecast risk at this hour.${missingText}`
  }
  const count = counts[highest]
  return `Highest forecast risk: ${levelLabel(highest)} at ${count} of ${total} weather ${plural(total, 'location', 'locations')}.${missingText}`
}
