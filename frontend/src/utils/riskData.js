import { RISK_LEVEL_ORDER, riskLevelKey } from '../constants/riskLevels'

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const numberOrNull = (value) => (isNumber(value) ? value : null)

export function routeRiskSummary(route) {
  const summary = route?.risk_summary
  if (!summary || typeof summary !== 'object' || !summary.risk_miles || typeof summary.risk_miles !== 'object') return null
  const riskMiles = Object.fromEntries(RISK_LEVEL_ORDER.map((level) => [level, numberOrNull(summary.risk_miles[level])]))
  return {
    status: typeof summary.status === 'string' ? summary.status : null,
    riskMiles,
    unassessedMiles: numberOrNull(summary.unassessed_miles),
    assessedMiles: numberOrNull(summary.assessed_miles),
    totalDistanceMiles: numberOrNull(summary.total_distance_miles),
    riskCoveragePercent: numberOrNull(summary.risk_coverage_percent),
    averageRisk: numberOrNull(summary.average_risk),
    evaluatedAverageRisk: numberOrNull(summary.evaluated_average_risk),
    maxRisk: summary.max_risk ? riskLevelKey(summary.max_risk) : null,
    eligible: summary.eligible === true,
    ineligibilityReasons: Array.isArray(summary.ineligibility_reasons)
      ? summary.ineligibility_reasons.filter((reason) => typeof reason === 'string')
      : [],
    noTravelCheckpointCount: numberOrNull(summary.no_travel_checkpoint_count),
    hasNoTravel: summary.has_no_travel_conditions === true,
  }
}

export function checkpointRisk(checkpoint) {
  const risk = checkpoint?.risk
  if (!risk || typeof risk !== 'object' || typeof risk.level !== 'string') return null
  const adjustment = risk.load_adjustment
  const component = (value) => (typeof value === 'string' ? riskLevelKey(value) : null)
  const lowerBound = component(risk.known_lower_bound)
  return {
    level: riskLevelKey(risk.level),
    score: Number.isInteger(risk.score) ? risk.score : null,
    complete: risk.status === 'complete',
    windLevel: component(risk.wind_level),
    windAdjustedLevel: component(risk.wind_adjusted_level),
    rainLevel: component(risk.rain_level),
    snowLevel: component(risk.snow_level),
    knownLowerBound: lowerBound && lowerBound !== 'UNKNOWN' ? lowerBound : null,
    missingFields: Array.isArray(risk.missing_fields) ? risk.missing_fields.filter((field) => typeof field === 'string') : [],
    reasons: Array.isArray(risk.reasons) ? risk.reasons.map(reasonText).filter((text) => text !== null) : [],
    reasonItems: Array.isArray(risk.reasons)
      ? risk.reasons
          .map((reason) => ({ code: typeof reason?.code === 'string' ? reason.code : null, message: reasonText(reason) }))
          .filter((item) => item.message !== null)
      : [],
    loadAdjustment:
      adjustment && typeof adjustment === 'object' && typeof adjustment.description === 'string'
        ? {
            description: adjustment.description,
            from: riskLevelKey(adjustment.from),
            to: riskLevelKey(adjustment.to),
            rule: Number.isInteger(adjustment.rule) ? adjustment.rule : null,
          }
        : null,
  }
}

function reasonText(reason) {
  if (typeof reason === 'string') return reason
  return reason && typeof reason === 'object' && typeof reason.message === 'string' ? reason.message : null
}

export function riskSegments(route) {
  return Array.isArray(route?.risk_segments)
    ? route.risk_segments.filter((segment) => segment?.geometry?.type === 'LineString')
    : []
}

export const INELIGIBILITY_TEXT = Object.freeze({
  no_travel: 'No Travel conditions',
  incomplete_weather: 'Incomplete weather forecasts',
  incomplete_risk_analysis: 'Incomplete risk analysis',
  invalid_route_data: 'Invalid route data',
})

export function ineligibilityText(reason) {
  return INELIGIBILITY_TEXT[reason] ?? 'Route not recommended'
}

export const RANKING_CRITERIA = Object.freeze([
  { id: 'severe_miles', label: 'Fewest Severe miles' },
  { id: 'high_miles', label: 'Fewest High miles' },
  { id: 'average_risk', label: 'Lowest average risk' },
  { id: 'duration', label: 'Shortest travel time' },
])

export const DECIDING_TEXT = Object.freeze({
  severe_miles: 'Fewest Severe miles',
  high_miles: 'Fewest High miles',
  average_risk: 'Lowest average risk',
  duration: 'Shortest travel time',
  only_eligible: 'Only eligible route',
  tie: 'Exact tie (listed order)',
})

export const NO_RECOMMENDATION_TEXT = Object.freeze({
  ALL_ROUTES_NO_TRAVEL: 'Every available route has confirmed No Travel conditions. Try a different departure time and recalculate the trip.',
  INSUFFICIENT_WEATHER_DATA:
    'Weather forecasts are incomplete on every route, so risk could not be fully evaluated. Missing forecasts are not treated as dangerous weather.',
  INCOMPLETE_RISK_ANALYSIS: 'Risk analysis could not be completed for any route.',
  NO_VALID_ROUTES: 'No route had valid route data to evaluate.',
  NO_ELIGIBLE_ROUTES: 'Each route was excluded for one or more of the reasons below.',
})

const stringOrNull = (value) => (typeof value === 'string' && value.length > 0 ? value : null)

function readExcludedRoutes(value, ids) {
  if (!Array.isArray(value)) return []
  return value
    .filter((item) => item && typeof item === 'object' && ids.has(item.route_id))
    .map((item) => ({
      routeId: item.route_id,
      reasons: Array.isArray(item.reasons) ? item.reasons.filter((reason) => typeof reason === 'string') : [],
      explanation: stringOrNull(item.explanation),
    }))
}

export function readRecommendation(recommendation, routes) {
  if (!recommendation || typeof recommendation !== 'object') return { status: 'not_evaluated' }
  const ids = new Set(routes.map((route) => route.id))
  const explanation = stringOrNull(recommendation.explanation)
  const common = {
    explanation,
    excludedRoutes: readExcludedRoutes(recommendation.excluded_routes, ids),
    eligibleRouteCount: Number.isInteger(recommendation.eligible_route_count) ? recommendation.eligible_route_count : null,
  }
  const ranking = Array.isArray(recommendation.ranking) ? recommendation.ranking.filter((id) => ids.has(id)) : []
  const routeId = recommendation.route_id
  if (routeId && ids.has(routeId)) {
    const route = routes.find((item) => item.id === routeId)
    const declaredIneligible =
      (Array.isArray(recommendation.ineligible_route_ids) && recommendation.ineligible_route_ids.includes(routeId)) ||
      route?.risk_summary?.eligible === false
    if (declaredIneligible || recommendation.status === 'no_eligible_route') return { status: 'not_evaluated', inconsistent: true }
    return {
      status: 'recommended',
      routeId,
      ranking,
      decidingCriterion: stringOrNull(recommendation.deciding_criterion),
      tiedRouteIds: Array.isArray(recommendation.tied_route_ids)
        ? recommendation.tied_route_ids.filter((id) => ids.has(id))
        : [],
      noRecommendationReason: null,
      ...common,
    }
  }
  if (routeId === null && (recommendation.status === 'no_eligible_route' || explanation)) {
    const reason = stringOrNull(recommendation.no_recommendation_reason)
    return {
      status: 'no_eligible_route',
      routeId: null,
      ranking: [],
      decidingCriterion: null,
      tiedRouteIds: [],
      noRecommendationReason: reason && NO_RECOMMENDATION_TEXT[reason] ? reason : null,
      ...common,
    }
  }
  return routeId ? { status: 'not_evaluated', inconsistent: true } : { status: 'not_evaluated' }
}

export function noTravelCheckpoints(route) {
  return (route?.checkpoints ?? []).filter((checkpoint) => checkpointRisk(checkpoint)?.level === 'NO_TRAVEL')
}

export function formatAverageRisk(value) {
  return isNumber(value) ? value.toFixed(2) : null
}

export function formatRiskMiles(value) {
  return isNumber(value)
    ? `${value.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mi`
    : null
}

export function riskCoverageText(summary) {
  if (!summary || !(summary.unassessedMiles > 0)) return null
  const assessed = formatRiskMiles(summary.assessedMiles)
  const total = formatRiskMiles(summary.totalDistanceMiles)
  if (!assessed || !total) return null
  const percent = isNumber(summary.riskCoveragePercent) ? ` (${summary.riskCoveragePercent.toFixed(1)} % of route distance)` : ''
  return `Risk assessed for ${assessed.replace(/ mi$/, '')} of ${total}${percent}`
}

export function averageRiskDisplay(summary) {
  if (!summary) return null
  const whole = formatAverageRisk(summary.averageRisk)
  if (whole) return { value: whole, partial: false }
  const part = formatAverageRisk(summary.evaluatedAverageRisk)
  return part ? { value: part, partial: true } : null
}

export function noTravelCauses(route) {
  const causes = new Map()
  for (const checkpoint of noTravelCheckpoints(route)) {
    const risk = checkpointRisk(checkpoint)
    const load = risk.loadAdjustment?.to === 'NO_TRAVEL' ? risk.loadAdjustment : null
    const item = risk.reasonItems.find((reason) => reason.code?.endsWith('_NO_TRAVEL'))
    const text = load?.description ?? item?.message ?? risk.reasons[0]
    if (!text) continue
    const key = load ? `load-${load.rule}` : (item?.code ?? text)
    const entry = causes.get(key)
    if (entry) entry.count += 1
    else causes.set(key, { key, text, generic: Boolean(load), checkpoint, count: 1 })
  }
  return [...causes.values()]
}

export function noTravelReasons(risk) {
  if (!risk) return []
  const index = risk.reasonItems.findIndex((item) => item.code?.endsWith('_NO_TRAVEL'))
  return index >= 0 ? risk.reasonItems.slice(0, index + 1).map((item) => item.message) : risk.reasons.slice(0, 1)
}

export function assessedRiskMiles(summary, level) {
  if (!summary || summary.assessedMiles === 0) return null
  return formatRiskMiles(summary.riskMiles[level])
}
