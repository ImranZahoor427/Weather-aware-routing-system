import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { demoPlanTrip, demoRecalculateCheckpoints, demoSearchLocations } from '../mocks/demoApi'
import { DEMO_SAMPLE, DEMO_SCENARIOS } from '../mocks/demoSample'

const LEVELS = ['LOW', 'MODERATE', 'HIGH', 'SEVERE', 'NO_TRAVEL']

const windScore = (mph) => (mph < 25 ? 0 : mph < 35 ? 1 : mph < 45 ? 2 : mph < 55 ? 3 : 4)
const rainScore = (rate) => (rate < 0.1 ? 0 : rate < 0.25 ? 1 : rate < 0.5 ? 2 : rate <= 1.0 ? 3 : 4)
const snowScore = (rate) => (rate < 0.5 ? 0 : rate < 1.0 ? 1 : rate < 2.0 ? 2 : rate <= 3.0 ? 3 : 4)

function adjustedWind(mph, load) {
  const base = windScore(mph)
  if (mph >= 55) return 4
  if (mph >= 45 && load > 30_000) return 4
  if (mph >= 35 && mph < 45 && load > 40_000) return Math.max(base, 3)
  return base
}

function expectedCheckpointScore(weather, load) {
  if (weather.status !== 'available') return null
  return Math.max(
    adjustedWind(weather.wind_speed_mph, load),
    rainScore(weather.rain_rate_in_per_hour),
    snowScore(weather.snowfall_rate_in_per_hour),
  )
}

const samplePayload = (interval = 25, overrides = {}) => ({
  origin: { label: DEMO_SAMPLE.origin.label, latitude: DEMO_SAMPLE.origin.latitude, longitude: DEMO_SAMPLE.origin.longitude },
  destination: {
    label: DEMO_SAMPLE.destination.label,
    latitude: DEMO_SAMPLE.destination.latitude,
    longitude: DEMO_SAMPLE.destination.longitude,
  },
  departure_time: new Date(DEMO_SAMPLE.departureMs).toISOString(),
  load_weight_lbs: DEMO_SAMPLE.loadWeightLbs,
  sampling_interval_miles: interval,
  ...overrides,
})

async function settle(promise) {
  await vi.advanceTimersByTimeAsync(1000)
  return promise
}

describe('demo fixtures', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  for (const { id: scenario } of DEMO_SCENARIOS) {
    for (const interval of [10, 25, 50]) {
      it(`${scenario} scenario at ${interval} mi follows the risk and recommendation rules`, async () => {
        const response = await settle(demoPlanTrip(samplePayload(interval), { scenario }))
        const load = response.trip.load_weight_lbs
        expect(response.demo).toMatchObject({ scenario })
        expect(response.weather.demo).toBe(true)
        expect(response.routes).toHaveLength(3)

        for (const route of response.routes) {
          expect(route.sampling_interval_miles).toBe(interval)
          const scores = route.checkpoints.map((checkpoint) => {
            const expected = expectedCheckpointScore(checkpoint.weather, load)
            expect(checkpoint.risk.level).toBe(expected === null ? 'UNKNOWN' : LEVELS[expected])
            expect(checkpoint.risk.score).toBe(expected)
            expect(checkpoint.risk.reasons.length).toBeGreaterThan(0)
            if (checkpoint.risk.load_adjustment) {
              expect(LEVELS.indexOf(checkpoint.risk.load_adjustment.to)).toBeGreaterThan(
                LEVELS.indexOf(checkpoint.risk.load_adjustment.from),
              )
            }
            return expected
          })

          expect(route.risk_segments).toHaveLength(route.checkpoints.length - 1)
          const miles = Object.fromEntries(LEVELS.map((level) => [level, 0]))
          let unassessed = 0
          let weighted = 0
          route.risk_segments.forEach((segment, i) => {
            const pair = [scores[i], scores[i + 1]]
            const expected = pair.includes(null) ? null : Math.max(...pair)
            expect(segment.score).toBe(expected)
            expect(segment.distance_miles).toBeCloseTo(route.checkpoint_intervals[i].distance_miles, 6)
            expect(segment.geometry.coordinates[0]).toEqual([route.checkpoints[i].longitude, route.checkpoints[i].latitude])
            if (expected === null) unassessed += segment.distance_miles
            else {
              miles[LEVELS[expected]] += segment.distance_miles
              weighted += expected * segment.distance_miles
            }
          })

          const summary = route.risk_summary
          for (const level of LEVELS) expect(summary.risk_miles[level]).toBeCloseTo(miles[level], 1)
          expect(summary.unassessed_miles).toBeCloseTo(unassessed, 1)
          const total = LEVELS.reduce((sum, level) => sum + summary.risk_miles[level], 0) + summary.unassessed_miles
          expect(Math.abs(total - route.distance_miles)).toBeLessThan(0.1)
          const assessed = total - unassessed
          if (assessed > 0) expect(summary.average_risk).toBeCloseTo(weighted / assessed, 2)

          const hasNoTravel = scores.includes(4)
          const incomplete = scores.includes(null)
          expect(summary.eligible).toBe(!hasNoTravel && !incomplete)
          expect(summary.ineligibility_reasons.includes('no_travel')).toBe(hasNoTravel)
          expect(summary.ineligibility_reasons.includes('incomplete_weather')).toBe(incomplete)
          expect(route.weather_coverage.fully_evaluated).toBe(scores.filter((score) => score !== null).length)
        }

        const eligible = response.routes
          .filter((route) => route.risk_summary.eligible)
          .sort(
            (a, b) =>
              a.risk_summary.risk_miles.SEVERE - b.risk_summary.risk_miles.SEVERE ||
              a.risk_summary.risk_miles.HIGH - b.risk_summary.risk_miles.HIGH ||
              a.risk_summary.average_risk - b.risk_summary.average_risk ||
              a.duration_seconds - b.duration_seconds,
          )
        const { recommendation } = response
        expect(recommendation.ranking).toEqual(eligible.map((route) => route.id))
        expect(recommendation.ineligible_route_ids.sort()).toEqual(
          response.routes.filter((route) => !route.risk_summary.eligible).map((route) => route.id).sort(),
        )
        if (eligible.length) {
          expect(recommendation).toMatchObject({ status: 'recommended', route_id: eligible[0].id })
        } else {
          expect(recommendation).toMatchObject({ status: 'no_eligible_route', route_id: null })
          expect(recommendation.explanation).toMatch(/^No route can currently be recommended/)
        }
      })
    }
  }

  it('recommends a route in the mixed scenario and none in the severe one', async () => {
    const mixed = await settle(demoPlanTrip(samplePayload(), { scenario: 'mixed' }))
    const severe = await settle(demoPlanTrip(samplePayload(), { scenario: 'severe' }))
    expect(mixed.recommendation.status).toBe('recommended')
    expect(severe.recommendation.status).toBe('no_eligible_route')
    expect(severe.routes.some((route) => route.risk_summary.risk_miles.NO_TRAVEL > 0)).toBe(true)
    expect(severe.routes.some((route) => route.weather_analysis_status !== 'complete')).toBe(true)
    expect(severe.warnings.map((warning) => warning.code)).toContain('WEATHER_INCOMPLETE')
  })

  it('provides a 0–48 h corridor forecast with one value per point and hour', async () => {
    const { heatmap } = await settle(demoPlanTrip(samplePayload(), { scenario: 'mixed' }))
    expect(heatmap.demo).toBe(true)
    expect(Date.parse(heatmap.reference_time)).toBe(DEMO_SAMPLE.referenceMs)
    for (const layer of Object.values(heatmap.layers)) {
      expect(layer.values).toHaveLength(49)
      for (const row of layer.values) expect(row).toHaveLength(heatmap.points.length)
    }
    const risk = heatmap.layers.risk.values.flat()
    expect(risk.every((value) => value === null || [0, 1, 2, 3, 4].includes(value))).toBe(true)
  })

  it('answers only the one sample trip and says so', async () => {
    const other = demoPlanTrip(samplePayload(25, { load_weight_lbs: 10_000 }))
    const assertion = expect(other).rejects.toMatchObject({ code: 'DEMO_SAMPLE_ONLY', status: 422 })
    await vi.advanceTimersByTimeAsync(1000)
    await assertion
    const places = await settle(demoSearchLocations('dal'))
    expect(places.map((place) => place.label)).toEqual(['Dallas, TX, USA'])
  })

  it('recalculates checkpoints for the stored scenario with its recommendation', async () => {
    const response = await settle(demoRecalculateCheckpoints('demo-severe', 50))
    expect(response.sampling_interval_miles).toBe(50)
    expect(response.recommendation.status).toBe('no_eligible_route')
    expect(response.routes[0]).not.toHaveProperty('geometry')
    expect(response.routes[0].checkpoints[0]).toHaveProperty('risk')
  })
})
