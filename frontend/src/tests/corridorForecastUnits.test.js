import { describe, expect, it, vi } from 'vitest'
import { API_TIMEOUTS_MS } from '../constants/appConfig'
import { WEATHER_MAX_RADIUS_PX, WEATHER_MIN_RADIUS_PX, weatherRadius, weatherRadiusMiles, weatherToGeoJson } from '../components/map/mapData'
import { apiClient } from '../services/api'
import { assertForecastResponse, fetchCorridorForecast } from '../services/tripApi'
import { corridorIndices, pickValues, readHeatmap, summarizeHour } from '../utils/heatmapData'
import forecastMixed from './fixtures/forecast-mixed.json'
import forecastPartial from './fixtures/forecast-partial.json'
import forecastUnavailable from './fixtures/forecast-unavailable.json'

describe('fetchCorridorForecast', () => {
  it('sends only the route-set id and the load, with the forecast timeout', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: structuredClone(forecastMixed) })
    const controller = new AbortController()
    await fetchCorridorForecast('A'.repeat(32), { signal: controller.signal, loadWeightLbs: 0 })
    expect(post).toHaveBeenCalledWith(
      '/trips/forecast/',
      { route_set_id: 'A'.repeat(32), load_weight_lbs: 0 },
      { signal: controller.signal, timeout: API_TIMEOUTS_MS.forecast },
    )
    await fetchCorridorForecast('A'.repeat(32))
    expect(post.mock.calls[1][1]).toEqual({ route_set_id: 'A'.repeat(32) })
    expect(API_TIMEOUTS_MS.forecast).toBeGreaterThanOrEqual(API_TIMEOUTS_MS.recalculation)
    post.mockRestore()
  })

  it.each([
    ['an HTML page', '<!doctype html>'],
    ['null', null],
    ['no points', { reference_time: '2026-12-08T14:00:00Z', layers: {}, status: 'complete' }],
    ['no layers', { reference_time: '2026-12-08T14:00:00Z', points: [], status: 'complete' }],
    ['no status', { reference_time: '2026-12-08T14:00:00Z', points: [], layers: {} }],
  ])('rejects %s as INVALID_RESPONSE', async (_name, data) => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data })
    await expect(fetchCorridorForecast('A'.repeat(32))).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    post.mockRestore()
  })

  it('accepts the captured responses unchanged', () => {
    for (const data of [forecastMixed, forecastPartial, forecastUnavailable]) expect(assertForecastResponse(data)).toBe(data)
  })
})

describe('readHeatmap with backend forecasts', () => {
  it('reads every field the panel uses', () => {
    const heatmap = readHeatmap(forecastMixed)
    expect(heatmap.maxHour).toBe(48)
    expect(heatmap.referenceMs).toBe(Date.parse(forecastMixed.reference_time))
    expect(heatmap.status).toBe('complete')
    expect(heatmap.frameStatus).toHaveLength(49)
    expect(heatmap.pointRoutes).toBe(forecastMixed.point_routes)
    expect(heatmap.corridor).toMatchObject({
      sampleCount: forecastMixed.corridor.sample_count,
      halfWidthMiles: 15,
      spacingMiles: forecastMixed.corridor.spacing_miles,
      routeIds: ['route-1', 'route-2', 'route-3'],
    })
    expect(heatmap.fetchedAtMs).toBe(Date.parse(forecastMixed.fetched_at))
    expect(heatmap.staleAfterMs).toBe(Date.parse(forecastMixed.stale_after))
    expect(heatmap.loadWeightLbs).toBe(42000)
    expect(heatmap.demo).toBe(false)
  })

  it('keeps missing values null (Unavailable), never 0 or Low', () => {
    const heatmap = readHeatmap(forecastPartial)
    expect(heatmap.status).toBe('partial')
    expect(heatmap.frameStatus[48]).toBe('unavailable')
    const summary = summarizeHour(heatmap.layers.risk[48], 'levels')
    expect(summary.missing).toBe(forecastPartial.points.length)
    expect(summary.counts.LOW).toBe(0)
    const features = weatherToGeoJson(heatmap.points, heatmap.layers.risk[48], 'risk').features
    expect(features.every((feature) => feature.properties.missing && feature.properties.value === null)).toBe(true)
  })

  it('reads an unavailable forecast without inventing values', () => {
    const heatmap = readHeatmap(forecastUnavailable)
    expect(heatmap.status).toBe('unavailable')
    expect(heatmap.fetchedAtMs).toBeNull()
    expect(heatmap.layers.risk.flat().every((value) => value === null)).toBe(true)
    expect(heatmap.warnings.map((warning) => warning.code)).toEqual(['WEATHER_PROVIDER_ERROR', 'FORECAST_INCOMPLETE'])
  })

  it('drops route associations that do not match the points', () => {
    const broken = { ...structuredClone(forecastMixed), point_routes: [['route-1']] }
    expect(readHeatmap(broken).pointRoutes).toBeNull()
    expect(corridorIndices(readHeatmap(broken), 'route-1')).toBeNull()
  })
})

describe('corridor selection', () => {
  const heatmap = readHeatmap(forecastMixed)

  it('selects the points sampled for a route, or all points', () => {
    const indices = corridorIndices(heatmap, 'route-1')
    expect(indices.length).toBe(forecastMixed.point_routes.filter((ids) => ids.includes('route-1')).length)
    expect(indices.every((index) => forecastMixed.point_routes[index].includes('route-1'))).toBe(true)
    expect(corridorIndices(heatmap, null)).toBeNull()
    expect(corridorIndices(heatmap, 'route-9')).toEqual([])
  })

  it('picks values by index and passes everything through for all points', () => {
    expect(pickValues([10, 11, 12, 13], [3, 1])).toEqual([13, 11])
    const values = [1, 2]
    expect(pickValues(values, null)).toBe(values)
    expect(pickValues(null, [0])).toBeNull()
  })
})

describe('weatherRadius', () => {
  it('draws a dot over its ground radius at true scale, between 2.5 and 36 px', () => {
    const expression = weatherRadius(6.75, 42)
    expect(expression.slice(0, 3)).toEqual(['interpolate', ['exponential', 2], ['zoom']])
    const stops = expression.slice(3)
    const at = (zoom) => stops[stops.indexOf(zoom) + 1]
    const expected = (6.75 * 1609.344) / ((40_075_016.686 * Math.cos((42 * Math.PI) / 180)) / 512 / 2 ** 6)
    expect(at(6)).toBeCloseTo(expected, 6)
    expect(at(0)).toBe(WEATHER_MIN_RADIUS_PX)
    expect(at(10)).toBe(WEATHER_MAX_RADIUS_PX)
    for (let index = 1; index < stops.length; index += 2) {
      expect(stops[index]).toBeGreaterThanOrEqual(WEATHER_MIN_RADIUS_PX)
      expect(stops[index]).toBeLessThanOrEqual(WEATHER_MAX_RADIUS_PX)
    }
  })

  it('sizes dots so neighbouring weather locations never overlap', () => {
    expect(weatherRadiusMiles({ halfWidthMiles: 15, spacingMiles: 25 })).toBeCloseTo(6.75, 9)
    expect(weatherRadiusMiles({ halfWidthMiles: 15, spacingMiles: 76.3 })).toBeCloseTo(6.75, 9)
    expect(2 * weatherRadiusMiles({ halfWidthMiles: 15, spacingMiles: 25 })).toBeLessThan(15)
    expect(weatherRadiusMiles(null)).toBeNull()
    expect(weatherRadiusMiles({ halfWidthMiles: null, spacingMiles: null })).toBeNull()
  })

  it('uses the default radius without a corridor size or latitude', () => {
    expect(weatherRadius(null, 42)).toEqual(weatherRadius(null, null))
    expect(weatherRadius(0, 42)).toEqual(weatherRadius(null, null))
    expect(weatherRadius(10, Number.NaN)).toEqual(weatherRadius(null, null))
  })
})
