import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAP_IDS } from '../components/map/mapData'
import { ApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { fetchCorridorForecast, planTrip, recalculateCheckpoints } from '../services/tripApi'
import forecastMixedLoad0 from './fixtures/forecast-mixed-load-0.json'
import forecastMixed from './fixtures/forecast-mixed.json'
import forecastPartial from './fixtures/forecast-partial.json'
import forecastUnavailable from './fixtures/forecast-unavailable.json'
import planMixed from './fixtures/plan-mixed.json'
import recalcLoad0 from './fixtures/recalc-load-0.json'
import { FakeMap, resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'
import { fakeSearch } from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn(), recalculateCheckpoints: vi.fn(), fetchCorridorForecast: vi.fn() }))

function fresh(response) {
  const copy = structuredClone(response)
  if (copy.route_set) copy.route_set.expires_at = new Date(Date.now() + 20 * 60_000).toISOString()
  return copy
}

function current(forecast) {
  const copy = structuredClone(forecast)
  if (copy.stale_after) copy.stale_after = new Date(Date.now() + 15 * 60_000).toISOString()
  return copy
}

async function choose(user, label, query, option) {
  await user.type(screen.getByRole('combobox', { name: label }), query)
  await user.click(await screen.findByRole('option', { name: new RegExp(option) }))
}

async function planChicagoDetroit() {
  const user = userEvent.setup()
  renderApp('/plan')
  await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
  await choose(user, 'Origin', 'Chic', 'Chicago, IL')
  await choose(user, 'Destination', 'Detr', 'Detroit, MI')
  await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '42000')
  await user.click(screen.getByRole('button', { name: 'Find Routes' }))
  await screen.findByRole('heading', { level: 1, name: 'Route Options' })
  return user
}

const tabs = () => within(screen.getByRole('navigation', { name: 'Trip results views' }))
const slider = () => screen.getByRole('slider', { name: 'Forecast hour' })
const summary = () => screen.getByRole('heading', { name: /Overview$/ }).closest('section')
const details = () => screen.getByRole('heading', { name: 'Forecast Details' }).closest('section')
const tile = (label) => within(summary()).getByText(label, { selector: 'dt' }).closest('div')
const weatherSource = () => FakeMap.instances[0].getSource(MAP_IDS.weatherSource)
const lastFeatures = () => weatherSource().setData.mock.calls.at(-1)[0].features
const routeOnePoints = (forecast) => forecast.point_routes.filter((routes) => routes.includes('route-1')).length

function counts(forecast, layer, hour, routeId = null) {
  const result = {}
  forecast.layers[layer].values[hour].forEach((value, index) => {
    if (routeId && !forecast.point_routes[index].includes(routeId)) return
    result[value] = (result[value] ?? 0) + 1
  })
  return result
}

async function openWeatherMap(user) {
  await user.click(tabs().getByRole('button', { name: 'Weather Map' }))
  await screen.findByRole('heading', { level: 1, name: 'Weather Map' })
}

describe('Corridor forecast on the Weather Map', () => {
  beforeEach(() => {
    resetFakeMaps()
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset().mockResolvedValue(fresh(planMixed))
    vi.mocked(recalculateCheckpoints).mockReset()
    vi.mocked(fetchCorridorForecast).mockReset().mockResolvedValue(current(forecastMixed))
  })

  it('is requested lazily, once, with the route set and the trip load; the controls wait for it', async () => {
    let finish
    vi.mocked(fetchCorridorForecast).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const user = await planChicagoDetroit()
    expect(fetchCorridorForecast).not.toHaveBeenCalled()

    await openWeatherMap(user)
    expect(screen.getByText(/Retrieving the 48-hour weather forecast along your routes/)).toBeInTheDocument()
    expect(slider()).toBeDisabled()
    expect(screen.getByRole('radio', { name: 'Combined risk' })).toBeDisabled()
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
    expect(fetchCorridorForecast).toHaveBeenCalledWith(planMixed.route_set.id, {
      signal: expect.any(AbortSignal),
      loadWeightLbs: 42000,
    })

    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    await openWeatherMap(user)
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)

    finish(current(forecastMixed))
    await waitFor(() => expect(slider()).toBeEnabled())
    expect(slider()).toHaveAttribute('min', '0')
    expect(slider()).toHaveAttribute('max', '48')
    expect(slider()).toHaveValue('0')
    expect(screen.getByText('Forecast timeline (0–48 h)')).toBeInTheDocument()
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
  })

  it('moves through hours 0–48 and switches layers without any request, updating map, summary and legend', async () => {
    const user = await planChicagoDetroit()
    await openWeatherMap(user)
    await waitFor(() => expect(slider()).toBeEnabled())
    const routePoints = routeOnePoints(forecastMixed)
    await waitFor(() => expect(lastFeatures()).toHaveLength(routePoints))

    const hour0 = counts(forecastMixed, 'risk', 0, 'route-1')
    expect(tile('Low')).toHaveTextContent(String(hour0[0]))
    expect(tile('Severe')).toHaveTextContent(String(hour0[3]))
    expect(tile('No Travel')).toHaveTextContent(String(hour0[4]))
    expect(tile('Unavailable')).toHaveTextContent('0')
    expect(within(summary()).getByText(new RegExp(`^${routeOnePoints(forecastMixed)} weather locations · Route 1$`))).toBeInTheDocument()
    expect(within(summary()).getByRole('heading', { name: 'Weather Risk Overview' })).toBeInTheDocument()
    expect(slider()).toHaveAttribute('aria-valuetext', expect.stringMatching(/^0 hours ahead, /))

    const before = weatherSource().setData.mock.calls.length
    fireEvent.change(slider(), { target: { value: '24' } })
    expect(slider()).toHaveValue('24')
    expect(screen.getByText('+24 h')).toBeInTheDocument()
    expect(slider()).toHaveAttribute('aria-valuetext', expect.stringMatching(/^24 hours ahead, /))
    await waitFor(() => expect(weatherSource().setData.mock.calls.length).toBeGreaterThan(before))
    const hour24 = counts(forecastMixed, 'risk', 24, 'route-1')
    expect(tile('Low')).toHaveTextContent(String(hour24[0] ?? 0))
    expect(tile('Severe')).toHaveTextContent(String(hour24[3]))
    const routeIndices = forecastMixed.point_routes.flatMap((routes, index) => (routes.includes('route-1') ? [index] : []))
    expect(lastFeatures().map((feature) => feature.properties.value)).toEqual(
      routeIndices.map((index) => forecastMixed.layers.risk.values[24][index]),
    )

    fireEvent.change(slider(), { target: { value: '48' } })
    expect(screen.getByText('+48 h')).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'Snowfall rate' }))
    const snow = Math.max(...routeIndices.map((index) => forecastMixed.layers.snowfall_rate_in_per_hour.values[48][index]))
    expect(tile('Highest snow')).toHaveTextContent(`${snow.toFixed(1)} in/hr`)
    expect(within(summary()).getByRole('heading', { name: 'Snowfall Rate Overview' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Map legend' })).toHaveTextContent('Snowfall rate (in/hr)')
    expect(FakeMap.instances[0].setPaintProperty).toHaveBeenCalledWith(MAP_IDS.weatherCells, 'circle-color', expect.anything())

    await user.click(screen.getByRole('radio', { name: 'Wind speed' }))
    fireEvent.change(slider(), { target: { value: '0' } })
    const wind = Math.max(...routeIndices.map((index) => forecastMixed.layers.wind_speed_mph.values[0][index]))
    expect(tile('Highest wind')).toHaveTextContent(`${wind.toFixed(0)} mph`)
    expect(screen.getByRole('group', { name: 'Map legend' })).toHaveTextContent('Wind speed (mph)')

    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
    expect(planTrip).toHaveBeenCalledTimes(1)
    expect(recalculateCheckpoints).not.toHaveBeenCalled()
    expect(FakeMap.instances).toHaveLength(1)
  })

  it('shows the selected route corridor or every route, never changing the selection or the recommendation', async () => {
    const user = await planChicagoDetroit()
    await openWeatherMap(user)
    await waitFor(() => expect(lastFeatures()).toHaveLength(routeOnePoints(forecastMixed)))

    await user.click(screen.getByRole('radio', { name: 'All routes' }))
    await waitFor(() => expect(lastFeatures()).toHaveLength(forecastMixed.points.length))
    expect(within(summary()).getByText(`${forecastMixed.points.length} weather locations · 3 routes`)).toBeInTheDocument()
    const all = counts(forecastMixed, 'risk', 0)
    expect(tile('No Travel')).toHaveTextContent(String(all[4]))
    expect(details()).toHaveTextContent(new RegExp(`Weather locations\\s*${forecastMixed.corridor.sample_count}\\s*Routes covered\\s*3\\s*Forecast range\\s*48 hours`))

    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    await user.click(screen.getByRole('radio', { name: /^Route 2/ }))
    await openWeatherMap(user)
    await user.click(screen.getByRole('radio', { name: 'Route 2' }))
    const routeTwo = forecastMixed.point_routes.filter((routes) => routes.includes('route-2')).length
    await waitFor(() => expect(lastFeatures()).toHaveLength(routeTwo))

    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    expect(screen.getByRole('radio', { name: /^Route 2/ })).toBeChecked()
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
  })

  it('plays, pauses and resets the timeline locally; leaving the view stops playback', async () => {
    const user = await planChicagoDetroit()
    await openWeatherMap(user)
    await waitFor(() => expect(slider()).toBeEnabled())

    await user.click(screen.getByRole('button', { name: 'Play' }))
    await waitFor(() => expect(slider()).toHaveValue('1'), { timeout: 2000 })
    await user.click(screen.getByRole('button', { name: 'Pause' }))
    const paused = slider().value
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(slider().value).toBe(paused)

    await user.click(screen.getByRole('button', { name: 'Reset to hour 0' }))
    expect(slider()).toHaveValue('0')

    await user.click(screen.getByRole('button', { name: 'Play' }))
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    await openWeatherMap(user)
    expect(screen.getByRole('button', { name: 'Play' })).toHaveAttribute('aria-pressed', 'false')
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
  })

  it('hides the overlay and changes its opacity on the one map, without requests', async () => {
    const user = await planChicagoDetroit()
    await openWeatherMap(user)
    await waitFor(() => expect(slider()).toBeEnabled())
    const map = FakeMap.instances[0]

    fireEvent.change(screen.getByRole('slider', { name: /Layer opacity/ }), { target: { value: '80' } })
    await waitFor(() => expect(map.setPaintProperty).toHaveBeenCalledWith(MAP_IDS.weatherCells, 'circle-opacity', 0.8))
    expect(map.setPaintProperty).toHaveBeenCalledWith(MAP_IDS.weatherCells, 'circle-radius', expect.anything())

    await user.click(screen.getByRole('button', { name: 'Hide weather layer' }))
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_IDS.weatherCells, 'visibility', 'none')
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_IDS.weatherNoData, 'visibility', 'none')
    expect(screen.getByRole('slider', { name: /Layer opacity/ })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Show weather layer' }))
    expect(map.setLayoutProperty).toHaveBeenLastCalledWith(MAP_IDS.weatherNoData, 'visibility', 'visible')
    expect(FakeMap.instances).toHaveLength(1)
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
  })

  it('a partial forecast marks partial and empty hours, and missing values are Unavailable, never Low', async () => {
    vi.mocked(fetchCorridorForecast).mockResolvedValue(current(forecastPartial))
    const user = await planChicagoDetroit()
    await openWeatherMap(user)
    await waitFor(() => expect(slider()).toBeEnabled())

    const hour0 = counts(forecastPartial, 'risk', 0, 'route-1')
    expect(hour0.null).toBeGreaterThan(0)
    expect(tile('Unavailable')).toHaveTextContent(String(hour0.null))
    expect(tile('Low')).toHaveTextContent(String(hour0[0]))
    expect(screen.getByText('(partial forecast)')).toBeInTheDocument()
    expect(details()).toHaveTextContent('Some locations or hours have no forecast. They are shown as hollow “no forecast” dots, never as Low.')
    expect(within(summary()).getByText(new RegExp(`${hour0.null} locations? (has|have) no forecast for this hour`))).toBeInTheDocument()
    await waitFor(() => expect(lastFeatures().filter((feature) => feature.properties.missing)).toHaveLength(hour0.null))
    for (const feature of lastFeatures().filter((item) => item.properties.missing)) {
      expect(feature.properties.value).toBeNull()
      expect(feature.properties).not.toHaveProperty('color')
    }
    expect(within(screen.getByRole('group', { name: 'Map legend' })).getByText('Unavailable')).toBeInTheDocument()

    fireEvent.change(slider(), { target: { value: '40' } })
    expect(screen.getByText('(no forecast)')).toBeInTheDocument()
    expect(slider()).toHaveAttribute('aria-valuetext', expect.stringMatching(/no forecast$/))
    expect(tile('Unavailable')).toHaveTextContent(String(routeOnePoints(forecastPartial)))
    expect(tile('Low')).toHaveTextContent('0')
    expect(within(summary()).getByText(/No forecast is available for this hour at any weather location/)).toBeInTheDocument()

    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
  })

  it('an unavailable forecast says so with its warnings and can be requested again', async () => {
    vi.mocked(fetchCorridorForecast)
      .mockResolvedValueOnce(structuredClone(forecastUnavailable))
      .mockResolvedValueOnce(current(forecastMixed))
    const user = await planChicagoDetroit()
    await openWeatherMap(user)

    const notice = (await screen.findByRole('heading', { name: 'The weather forecast could not be retrieved' })).closest('section')
    for (const warning of forecastUnavailable.warnings) expect(notice).toHaveTextContent(warning.message)
    expect(notice).toHaveTextContent('Your routes, route risk and recommendation are not affected.')
    expect(slider()).toBeDisabled()
    expect(screen.queryByRole('heading', { name: /Overview$/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Demo Data/i)).not.toBeInTheDocument()

    await user.click(within(notice).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(slider()).toBeEnabled())
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['UPSTREAM_UNAVAILABLE', 'The weather forecast could not be loaded', true],
    ['TIMEOUT', 'The weather forecast took too long', true],
    ['NETWORK_ERROR', 'The server could not be reached', true],
    ['ROUTE_DATA_EXPIRED', 'Please recalculate your trip', false],
  ])('a %s failure keeps the trip results, shows no demo data and offers a retry only when useful', async (code, title, retry) => {
    vi.mocked(fetchCorridorForecast).mockRejectedValue(new ApiError('The request failed.', { code }))
    const user = await planChicagoDetroit()
    await openWeatherMap(user)

    expect(await screen.findByText(title)).toBeInTheDocument()
    expect(screen.getByText(/Your routes, route risk and recommendation are not affected/)).toBeInTheDocument()
    expect(slider()).toBeDisabled()
    expect(screen.queryByText(/Demo Data/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /Overview$/ })).not.toBeInTheDocument()
    expect(weatherSource().setData.mock.calls.every(([data]) => data.features.length === 0)).toBe(true)
    expect(screen.queryByRole('button', { name: /Try again/ }) !== null).toBe(retry)
    expect(screen.queryByRole('button', { name: 'Find routes again' }) !== null).toBe(code === 'ROUTE_DATA_EXPIRED')

    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^Route 2/ }).closest('label')).toHaveTextContent('Not recommended: No Travel conditions')
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
  })

  it('a rate-limited request names the wait and retries on request', async () => {
    vi.mocked(fetchCorridorForecast)
      .mockRejectedValueOnce(new ApiError('Too many requests.', { code: 'RATE_LIMITED', details: { retry_after_seconds: 30 } }))
      .mockResolvedValueOnce(current(forecastMixed))
    const user = await planChicagoDetroit()
    await openWeatherMap(user)
    expect(await screen.findByText('Too many requests')).toBeInTheDocument()
    expect(screen.getByText(/Please wait 30 seconds, then try again/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Try again/ }))
    await waitFor(() => expect(slider()).toBeEnabled())
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(2)
  })

  it('says when the forecast is stale and refreshes it in place; a failed refresh keeps the shown forecast', async () => {
    vi.mocked(fetchCorridorForecast)
      .mockResolvedValueOnce({ ...structuredClone(forecastMixed), stale_after: new Date(Date.now() - 60_000).toISOString() })
      .mockRejectedValueOnce(new ApiError('The weather provider is temporarily unavailable.', { code: 'UPSTREAM_UNAVAILABLE' }))
      .mockResolvedValueOnce(current(forecastMixed))
    const user = await planChicagoDetroit()
    await openWeatherMap(user)
    expect(await screen.findByText('Weather may be outdated')).toBeInTheDocument()
    expect(details()).toHaveTextContent(/Last retrieved\s*\w{3}, \w{3} \d{1,2}, \d{1,2}:\d{2} [AP]M/)
    expect(screen.queryByText(/Newer forecasts may be available/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Refresh Forecast' }))
    expect(await screen.findByText(/The forecast could not be refreshed/)).toBeInTheDocument()
    expect(slider()).toBeEnabled()
    expect(summary()).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Refresh Forecast' }))
    await waitFor(() => expect(screen.queryByText(/The forecast could not be refreshed/)).not.toBeInTheDocument())
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(3)
    expect(vi.mocked(fetchCorridorForecast).mock.calls[0][1]).not.toHaveProperty('refresh')
    expect(vi.mocked(fetchCorridorForecast).mock.calls[2][1]).toMatchObject({ refresh: true })
  })

  it('a new load requests a new forecast with that load; the trip risk comes only from the trip analysis', async () => {
    vi.mocked(recalculateCheckpoints).mockResolvedValue(structuredClone(recalcLoad0))
    vi.mocked(fetchCorridorForecast)
      .mockResolvedValueOnce(current(forecastMixed))
      .mockResolvedValueOnce(current(forecastMixedLoad0))
    const user = await planChicagoDetroit()
    await openWeatherMap(user)
    await waitFor(() => expect(slider()).toBeEnabled())
    expect(tile('No Travel')).toHaveTextContent(String(counts(forecastMixed, 'risk', 0, 'route-1')[4]))

    await user.click(screen.getByRole('button', { name: 'Edit Trip' }))
    const field = await screen.findByRole('textbox', { name: 'Load Weight (lbs)' })
    await user.clear(field)
    await user.type(field, '0')
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await screen.findByRole('heading', { name: /^Recommended route: Route 1/ })
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)

    await openWeatherMap(user)
    await waitFor(() => expect(fetchCorridorForecast).toHaveBeenCalledTimes(2))
    expect(vi.mocked(fetchCorridorForecast).mock.calls[1]).toEqual([
      planMixed.route_set.id,
      { signal: expect.any(AbortSignal), loadWeightLbs: 0 },
    ])
    await waitFor(() => expect(slider()).toBeEnabled())
    const light = counts(forecastMixedLoad0, 'risk', 0, 'route-1')
    expect(tile('No Travel')).toHaveTextContent('0')
    expect(tile('High')).toHaveTextContent(String(light[2]))

    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    const banner = screen.getByRole('heading', { name: /^Recommended route: Route 1/ }).closest('section')
    expect(banner).toHaveTextContent(recalcLoad0.recommendation.explanation)
  })

  it('a departure change keeps the loaded forecast (it does not depend on the ETAs)', async () => {
    vi.mocked(recalculateCheckpoints).mockResolvedValue(structuredClone(recalcLoad0))
    const user = await planChicagoDetroit()
    await openWeatherMap(user)
    await waitFor(() => expect(slider()).toBeEnabled())

    await user.click(screen.getByRole('button', { name: 'Edit Trip' }))
    const time = await screen.findByLabelText('Departure time')
    const [hour, minutes] = time.value.split(':')
    const newMinutes = minutes === '30' ? '45' : '30'
    await user.clear(time)
    await user.type(time, `${hour}:${newMinutes}`)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await screen.findByRole('heading', { name: /^Recommended route/ })

    await openWeatherMap(user)
    await waitFor(() => expect(slider()).toBeEnabled())
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
  })
})
