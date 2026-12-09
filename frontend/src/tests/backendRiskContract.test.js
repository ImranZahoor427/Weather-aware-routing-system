import { describe, expect, it } from 'vitest'
import { riskSegmentsToGeoJson } from '../components/map/mapData'
import { getRiskLevel } from '../constants/riskLevels'
import {
  averageRiskDisplay,
  checkpointRisk,
  ineligibilityText,
  noTravelReasons,
  readRecommendation,
  riskCoverageText,
  routeRiskSummary,
} from '../utils/riskData'
import planMixed from './fixtures/plan-mixed.json'
import planNoWeather from './fixtures/plan-no-weather.json'
import planPartial from './fixtures/plan-partial.json'

const backendCheckpointRisk = {
  status: 'complete',
  level: 'SEVERE',
  score: 3,
  wind_level: 'HIGH',
  wind_adjusted_level: 'SEVERE',
  rain_level: 'LOW',
  snow_level: 'LOW',
  known_lower_bound: null,
  load_adjustment: {
    applied: true,
    rule: 3,
    rule_code: 'LOAD_WIND_SEVERE',
    from: 'HIGH',
    to: 'SEVERE',
    load_weight_lbs: 42000,
    load_threshold_lbs: 40000,
    description: 'Wind 35 to under 45 mph with a load over 40,000 lbs raises wind risk from High to Severe.',
  },
  reasons: [
    { code: 'WIND_HIGH', message: 'Wind speed of 42.3 mph (35 to under 45 mph) is High risk.' },
    {
      code: 'LOAD_WIND_SEVERE',
      message: 'Load weight of 42,000 lbs is over 40,000 lbs, raising wind risk from High to Severe (load rule 3).',
    },
  ],
  missing_fields: [],
}

const partialRoute = {
  id: 'route-3',
  risk_analysis_status: 'partial',
  risk_summary: {
    status: 'partial',
    eligible: false,
    ineligibility_reasons: ['incomplete_weather'],
    total_distance_miles: 60,
    assessed_miles: 10,
    unassessed_miles: 50,
    risk_coverage_percent: 16.7,
    risk_miles: { LOW: 0, MODERATE: 10, HIGH: 0, SEVERE: 0, NO_TRAVEL: 0 },
    average_risk: null,
    evaluated_average_risk: 1,
    max_risk: 'MODERATE',
    max_risk_score: 1,
    no_travel_checkpoint_count: 0,
    unknown_checkpoint_count: 1,
    has_no_travel_conditions: false,
  },
  risk_segments: [
    {
      id: 'route-3-segment-1',
      from_checkpoint_id: 'route-3-cp-0',
      to_checkpoint_id: 'route-3-cp-1',
      start_miles: 0,
      end_miles: 50,
      distance_miles: 50,
      level: 'UNAVAILABLE',
      score: null,
      analysis_complete: false,
      geometry: { type: 'LineString', coordinates: [[-90, 40], [-89.5, 40.2], [-89, 40]] },
    },
  ],
  checkpoints: [{ id: 'route-3-cp-1', risk: { ...backendCheckpointRisk, level: 'UNAVAILABLE', score: null } }],
}

describe('backend risk contract', () => {
  it('shows reason messages from {code, message} objects (and still accepts plain strings)', () => {
    const risk = checkpointRisk({ risk: backendCheckpointRisk })
    expect(risk.level).toBe('SEVERE')
    expect(risk.reasons).toEqual([
      'Wind speed of 42.3 mph (35 to under 45 mph) is High risk.',
      'Load weight of 42,000 lbs is over 40,000 lbs, raising wind risk from High to Severe (load rule 3).',
    ])
    expect(risk.loadAdjustment).toMatchObject({ from: 'HIGH', to: 'SEVERE' })
    expect(checkpointRisk({ risk: { level: 'LOW', reasons: ['Plain text', { code: 'X' }, 3] } }).reasons).toEqual([
      'Plain text',
    ])
  })

  it('shows UNAVAILABLE as Unavailable, never Low', () => {
    const risk = checkpointRisk(partialRoute.checkpoints[0])
    expect(risk.level).toBe('UNKNOWN')
    expect(getRiskLevel('UNAVAILABLE').label).toBe('Unavailable')
    expect(getRiskLevel('UNAVAILABLE').score).toBeNull()
    const segments = riskSegmentsToGeoJson([partialRoute], 'route-3').features
    expect(segments[0].properties.level).toBe('UNKNOWN')
  })

  it('reads a partial route: no whole-route average, not eligible, with the reason', () => {
    const summary = routeRiskSummary(partialRoute)
    expect(summary.averageRisk).toBeNull()
    expect(summary.unassessedMiles).toBe(50)
    expect(summary.eligible).toBe(false)
    expect(summary.ineligibilityReasons.map(ineligibilityText)).toEqual(['Incomplete weather forecasts'])
    expect(ineligibilityText('incomplete_risk_analysis')).toBe('Incomplete risk analysis')
    expect(ineligibilityText('invalid_route_data')).toBe('Invalid route data')
  })

  it('reads the backend recommendation and the no-eligible-route outcome', () => {
    const routes = [{ id: 'route-1' }, { id: 'route-2' }]
    expect(
      readRecommendation(
        {
          status: 'recommended',
          route_id: 'route-2',
          ranking: ['route-2', 'route-1'],
          deciding_criterion: 'severe_miles',
          explanation: 'Route 2 is recommended.',
          eligible_route_count: 2,
          excluded_route_count: 0,
        },
        routes,
      ),
    ).toMatchObject({ status: 'recommended', routeId: 'route-2', decidingCriterion: 'severe_miles' })
    expect(
      readRecommendation(
        {
          status: 'no_eligible_route',
          route_id: null,
          ranking: [],
          no_recommendation_reason: 'ALL_ROUTES_NO_TRAVEL',
          explanation: 'No route can be recommended: every route has No Travel conditions at one or more checkpoints.',
        },
        routes,
      ),
    ).toMatchObject({ status: 'no_eligible_route', routeId: null })
  })

  it('reads every recommendation field from a captured backend response', () => {
    const rec = readRecommendation(planMixed.recommendation, planMixed.routes)
    expect(rec).toMatchObject({
      status: 'recommended',
      routeId: 'route-1',
      ranking: ['route-1', 'route-3'],
      decidingCriterion: 'severe_miles',
      eligibleRouteCount: 2,
      excludedRoutes: [{ routeId: 'route-2', reasons: ['no_travel'], explanation: 'Route 2 was excluded: No Travel conditions.' }],
    })
    const none = readRecommendation(planNoWeather.recommendation, planNoWeather.routes)
    expect(none).toMatchObject({ status: 'no_eligible_route', routeId: null, noRecommendationReason: 'INSUFFICIENT_WEATHER_DATA' })
    expect(none.excludedRoutes).toHaveLength(3)
  })

  it('never shows a recommended route the backend itself marks ineligible', () => {
    const routes = planMixed.routes
    const contradictory = { ...planMixed.recommendation, route_id: 'route-2' }
    expect(readRecommendation(contradictory, routes)).toEqual({ status: 'not_evaluated', inconsistent: true })
    const unknownReason = { ...planNoWeather.recommendation, no_recommendation_reason: 'SOMETHING_NEW' }
    expect(readRecommendation(unknownReason, planNoWeather.routes).noRecommendationReason).toBeNull()
  })

  it('labels a partial average and states risk coverage from the backend numbers only', () => {
    const partial = routeRiskSummary(planPartial.routes[2])
    expect(partial.averageRisk).toBeNull()
    expect(averageRiskDisplay(partial)).toEqual({ value: '0.00', partial: true })
    expect(riskCoverageText(partial)).toBe('Risk assessed for 100.0 of 244.8 mi (40.8 % of route distance)')
    const complete = routeRiskSummary(planPartial.routes[0])
    expect(averageRiskDisplay(complete)).toEqual({ value: '0.00', partial: false })
    expect(riskCoverageText(complete)).toBeNull()
    const nothing = routeRiskSummary(planNoWeather.routes[0])
    expect(averageRiskDisplay(nothing)).toBeNull()
    expect(riskCoverageText(nothing)).toBe('Risk assessed for 0.0 of 239.8 mi (0.0 % of route distance)')
  })

  it('reads per-measure levels, score, lower bound and missing fields of a checkpoint', () => {
    const severe = checkpointRisk(planMixed.routes[2].checkpoints[1])
    expect(severe).toMatchObject({
      level: 'SEVERE',
      score: 3,
      complete: true,
      windLevel: 'HIGH',
      windAdjustedLevel: 'SEVERE',
      rainLevel: 'HIGH',
      snowLevel: 'LOW',
      knownLowerBound: null,
      missingFields: [],
      loadAdjustment: { from: 'HIGH', to: 'SEVERE', rule: 3 },
    })
    const missing = checkpointRisk(planNoWeather.routes[0].checkpoints[1])
    expect(missing).toMatchObject({ level: 'UNKNOWN', score: null, complete: false, windLevel: null })
    expect(missing.missingFields.length).toBeGreaterThan(0)
  })

  it('explains a No Travel checkpoint with the reasons that make it No Travel', () => {
    const raised = checkpointRisk(planMixed.routes[1].checkpoints[1])
    expect(raised.level).toBe('NO_TRAVEL')
    expect(noTravelReasons(raised)).toEqual(planMixed.routes[1].checkpoints[1].risk.reasons.slice(0, 2).map((r) => r.message))
    const direct = checkpointRisk({
      risk: { level: 'NO_TRAVEL', reasons: [{ code: 'RAIN_NO_TRAVEL', message: 'Rain over 1.00 in/hr.' }, { code: 'WIND_LOW', message: 'Wind low.' }] },
    })
    expect(noTravelReasons(direct)).toEqual(['Rain over 1.00 in/hr.'])
    expect(noTravelReasons(checkpointRisk({ risk: { level: 'NO_TRAVEL', reasons: ['Plain text reason', 'Second'] } }))).toEqual([
      'Plain text reason',
    ])
    expect(noTravelReasons(null)).toEqual([])
  })
})
