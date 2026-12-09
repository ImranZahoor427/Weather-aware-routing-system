import { afterEach, describe, expect, it, vi } from 'vitest'
import { getRiskLevel } from '../constants/riskLevels'
import { describeRiskHour } from '../utils/heatmapData'
import { oldestWeatherFetchMs, WEATHER_FRESH_FOR_MS } from '../utils/tripFreshness'
import {
  clearTrip,
  compactPlan,
  readTripSession,
  saveForecast,
  saveTrip,
  saveUi,
  SESSION_KEYS,
  TRIP_SESSION_KEY,
} from '../utils/tripSession'
import forecastMixed from './fixtures/forecast-mixed.json'
import planMixed from './fixtures/plan-mixed.json'
import recalcLoad0 from './fixtures/recalc-load-0.json'

const TRIP = {
  origin: { label: 'Chicago, IL, USA', latitude: 41.8781, longitude: -87.6298 },
  destination: { label: 'Detroit, MI, USA', latitude: 42.3314, longitude: -83.0458 },
  departureInstantMs: Date.parse('2026-12-10T14:00:00Z'),
  departureTime: '2026-12-10T08:00:00-06:00',
  timeZone: 'America/Chicago',
  loadWeightLbs: 42000,
  samplingIntervalMiles: 25,
}
const overrides = () => Object.fromEntries(recalcLoad0.routes.map((route) => [route.id, route]))
const shown = () => ({
  interval: 25,
  trip: { ...TRIP, loadWeightLbs: 0 },
  routes: overrides(),
  weather: recalcLoad0.weather,
  warnings: [],
  recommendation: recalcLoad0.recommendation,
})

afterEach(() => vi.restoreAllMocks())

describe('session store', () => {
  it('uses one versioned key family in sessionStorage only', () => {
    expect(TRIP_SESSION_KEY).toBe('truckroute_pro_trip_session_v1')
    saveTrip({ result: planMixed, trip: TRIP, version: 1, recalc: null })
    expect(JSON.parse(window.sessionStorage.getItem(SESSION_KEYS.trip))).toMatchObject({ schema: 1, version: 1 })
    expect(window.localStorage.length).toBe(0)
  })

  it('restores exactly what was saved, and nothing when the session is empty', () => {
    expect(readTripSession()).toEqual({ planner: null, recalc: null, forecast: null, ui: null })
    saveTrip({ result: planMixed, trip: TRIP, version: 3, recalc: null })
    saveForecast(`${planMixed.route_set.id}:42000`, forecastMixed)
    const session = readTripSession()
    expect(session.planner).toEqual({ result: planMixed, trip: TRIP, version: 3 })
    expect(session.forecast).toEqual({ key: `${planMixed.route_set.id}:42000`, data: forecastMixed })
  })

  it('stores the fields a recalculation replaces only once; merging gives what the planner shows', () => {
    const recalc = { key: 2, kind: 'trip', shown: shown() }
    saveTrip({ result: planMixed, trip: TRIP, version: 2, recalc })
    const session = readTripSession()
    expect(session.recalc).toEqual(recalc)
    for (const route of planMixed.routes) {
      const restored = session.planner.result.routes.find((item) => item.id === route.id)
      expect(restored.geometry).toEqual(route.geometry)
      expect(restored.checkpoints).toBeUndefined()
      expect({ ...restored, ...overrides()[route.id] }).toEqual({ ...route, ...overrides()[route.id] })
    }
    expect(compactPlan(planMixed, null)).toBe(planMixed)
  })

  it('drops a plan whose recalculation does not belong to it', () => {
    const recalc = { key: 7, kind: 'trip', shown: shown() }
    saveTrip({ result: planMixed, trip: TRIP, version: 2, recalc })
    expect(readTripSession().planner).toBeNull()
    expect(window.sessionStorage.getItem(SESSION_KEYS.trip)).toBeNull()
  })

  it.each([
    ['corrupt JSON', '{"schema":1,'],
    ['another schema', JSON.stringify({ schema: 2, version: 1, trip: TRIP, result: planMixed })],
    ['a demo response', JSON.stringify({ schema: 1, version: 1, trip: TRIP, result: { ...planMixed, demo: { scenario: 'mixed' } } })],
    ['a malformed response', JSON.stringify({ schema: 1, version: 1, trip: TRIP, result: { routes: [{ id: 'a' }, { id: 'a' }] } })],
    ['an invalid trip', JSON.stringify({ schema: 1, version: 1, trip: { ...TRIP, timeZone: 'Not/AZone' }, result: planMixed })],
  ])('discards %s and the forecast stored with it', (_, raw) => {
    window.sessionStorage.setItem(SESSION_KEYS.trip, raw)
    saveForecast(`${planMixed.route_set.id}:42000`, forecastMixed)
    expect(readTripSession()).toMatchObject({ planner: null, forecast: null })
    expect(window.sessionStorage.getItem(SESSION_KEYS.trip)).toBeNull()
    expect(window.sessionStorage.getItem(SESSION_KEYS.forecast)).toBeNull()
  })

  it('keeps a forecast only for the stored plan’s route set', () => {
    saveTrip({ result: planMixed, trip: TRIP, version: 1, recalc: null })
    saveForecast('another-route-set:42000', forecastMixed)
    expect(readTripSession().forecast).toBeNull()
    expect(window.sessionStorage.getItem(SESSION_KEYS.forecast)).toBeNull()
  })

  it('reads preferences field by field, falling back for anything invalid', () => {
    saveUi({ view: 'weather', routeId: 7, weather: { mode: 'wind', hour: 99, opacity: 5, visible: false, scope: 'all' }, legendOpen: false, form: { origin: 'x' } })
    expect(readTripSession().ui).toMatchObject({
      view: 'weather',
      routeId: null,
      form: null,
      legendOpen: false,
      weather: { mode: 'wind', hour: 0, opacity: null, visible: false, scope: 'all' },
    })
  })

  it('reports a full storage, removing the entry rather than leaving an older copy', () => {
    saveTrip({ result: planMixed, trip: TRIP, version: 1, recalc: null })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    expect(saveTrip({ result: planMixed, trip: TRIP, version: 2, recalc: null })).toEqual({ saved: false, reason: 'quota' })
    expect(window.sessionStorage.getItem(SESSION_KEYS.trip)).toBeNull()
  })

  it('works without any storage (blocked by the browser)', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Access denied.', 'SecurityError')
    })
    expect(readTripSession()).toEqual({ planner: null, recalc: null, forecast: null, ui: null })
    expect(saveTrip({ result: planMixed, trip: TRIP, version: 1, recalc: null })).toEqual({ saved: false, reason: 'unavailable' })
    expect(() => clearTrip()).not.toThrow()
  })

  it('measures a saved entry (characters written)', () => {
    const outcome = saveTrip({ result: planMixed, trip: TRIP, version: 1, recalc: null })
    expect(outcome.saved).toBe(true)
    expect(outcome.bytes).toBe(window.sessionStorage.getItem(SESSION_KEYS.trip).length)
  })
})

describe('Weather Risk Overview sentence', () => {
  const label = (level) => getRiskLevel(level).label
  const summary = (counts, missing = 0) => ({
    total: Object.values(counts).reduce((sum, value) => sum + value, 0) + missing,
    missing,
    counts: { LOW: 0, MODERATE: 0, HIGH: 0, SEVERE: 0, NO_TRAVEL: 0, ...counts },
  })

  it('states low forecast risk as such, never as safe', () => {
    expect(describeRiskHour(summary({ LOW: 12 }), label)).toBe('All 12 weather locations have low forecast risk at this hour.')
    expect(describeRiskHour(summary({ LOW: 10 }, 2), label)).toBe(
      'All 10 weather locations with a forecast have low forecast risk at this hour. 2 locations have no forecast for this hour.',
    )
    expect(describeRiskHour(summary({ LOW: 12 }), label)).not.toMatch(/safe/i)
  })

  it('names the highest level and how many locations have it', () => {
    expect(describeRiskHour(summary({ LOW: 8, HIGH: 3, NO_TRAVEL: 1 }), label)).toBe(
      'Highest forecast risk: No Travel at 1 of 12 weather locations.',
    )
    expect(describeRiskHour(summary({ LOW: 5, MODERATE: 1 }, 1), label)).toBe(
      'Highest forecast risk: Moderate at 1 of 7 weather locations. 1 location has no forecast for this hour.',
    )
  })

  it('says when there is no forecast at all for the hour (never Low)', () => {
    expect(describeRiskHour(summary({}, 9), label)).toBe('No forecast is available for this hour at any weather location.')
    expect(describeRiskHour(null, label)).toBeNull()
  })
})

describe('trip weather freshness', () => {
  it('uses the earliest checkpoint retrieval time and the backend’s 15-minute policy', () => {
    expect(WEATHER_FRESH_FOR_MS).toBe(15 * 60_000)
    const times = planMixed.routes.flatMap((route) => route.checkpoints.map((checkpoint) => Date.parse(checkpoint.weather?.fetched_at ?? '')))
    expect(oldestWeatherFetchMs(planMixed.routes)).toBe(Math.min(...times.filter(Number.isFinite)))
    expect(oldestWeatherFetchMs([{ checkpoints: [{ weather: null }] }])).toBeNull()
    expect(oldestWeatherFetchMs(undefined)).toBeNull()
  })
})
