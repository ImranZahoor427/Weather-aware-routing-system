import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { fetchCorridorForecast, planTrip, recalculateCheckpoints } from '../services/tripApi'
import { SESSION_KEYS } from '../utils/tripSession'
import forecastMixed from './fixtures/forecast-mixed.json'
import planMixed from './fixtures/plan-mixed.json'
import recalcLoad0 from './fixtures/recalc-load-0.json'
import { resetFakeMaps } from './mapLibreMock'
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
  copy.stale_after = new Date(Date.now() + 15 * 60_000).toISOString()
  return copy
}

function retrievedNow(response) {
  const copy = structuredClone(response)
  const now = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString().replace('.000Z', 'Z')
  for (const route of copy.routes) for (const checkpoint of route.checkpoints ?? []) if (checkpoint.weather) checkpoint.weather.fetched_at = now
  return copy
}

async function choose(user, label, query, option) {
  await user.type(screen.getByRole('combobox', { name: label }), query)
  await user.click(await screen.findByRole('option', { name: new RegExp(option) }))
}

async function planChicagoDetroit() {
  const user = userEvent.setup()
  const view = renderApp('/plan')
  await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
  await choose(user, 'Origin', 'Chic', 'Chicago, IL')
  await choose(user, 'Destination', 'Detr', 'Detroit, MI')
  await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '42000')
  await user.click(screen.getByRole('button', { name: 'Find Routes' }))
  await screen.findByRole('heading', { level: 1, name: 'Route Options' })
  return { user, view }
}

const nav = () => within(screen.getByRole('navigation', { name: 'Main' }))
const tabs = () => within(screen.getByRole('navigation', { name: 'Trip results views' }))
const slider = () => screen.getByRole('slider', { name: 'Forecast hour' })
const stored = (name) => JSON.parse(window.sessionStorage.getItem(SESSION_KEYS[name]))

async function openWeatherMap(user) {
  await user.click(tabs().getByRole('button', { name: 'Weather Map' }))
  await screen.findByRole('heading', { level: 1, name: 'Weather Map' })
  await waitFor(() => expect(slider()).toBeEnabled())
}

async function refresh(view, url = '/plan') {
  act(() => window.dispatchEvent(new Event('pagehide')))
  view.unmount()
  resetFakeMaps()
  vi.mocked(planTrip).mockClear()
  vi.mocked(recalculateCheckpoints).mockClear()
  vi.mocked(fetchCorridorForecast).mockClear()
  return renderApp(url)
}

function expectNoTripRequests() {
  expect(planTrip).not.toHaveBeenCalled()
  expect(recalculateCheckpoints).not.toHaveBeenCalled()
  expect(fetchCorridorForecast).not.toHaveBeenCalled()
}

describe('Trip session', () => {
  beforeEach(() => {
    resetFakeMaps()
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset().mockResolvedValue(fresh(planMixed))
    vi.mocked(recalculateCheckpoints).mockReset()
    vi.mocked(fetchCorridorForecast).mockReset().mockResolvedValue(current(forecastMixed))
  })

  it('keeps the trip and its weather view when moving to Home and How It Works and back, with no new request', async () => {
    const { user } = await planChicagoDetroit()
    await openWeatherMap(user)
    fireEvent.change(slider(), { target: { value: '12' } })
    await user.click(screen.getByRole('radio', { name: 'Wind speed' }))
    fireEvent.change(screen.getByRole('slider', { name: /Layer opacity/ }), { target: { value: '40' } })
    await user.click(await screen.findByRole('button', { name: 'Map Legend' }))
    expect(screen.queryByRole('group', { name: 'Map legend' })).not.toBeInTheDocument()

    for (const page of ['Home', 'How It Works']) {
      await user.click(nav().getByRole('link', { name: page }))
      await waitFor(() => expect(screen.queryByRole('heading', { level: 1, name: 'Weather Map' })).not.toBeInTheDocument())
      await user.click(nav().getByRole('link', { name: 'Plan Trip' }))
      expect(await screen.findByRole('heading', { level: 1, name: 'Weather Map' })).toBeInTheDocument()
      expect(slider()).toHaveValue('12')
      expect(screen.getByRole('radio', { name: 'Wind speed' })).toBeChecked()
      expect(screen.getByRole('slider', { name: /Layer opacity/ })).toHaveValue('40')
      expect(await screen.findByRole('button', { name: 'Map Legend' })).toHaveAttribute('aria-expanded', 'false')
      expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    }
    expect(planTrip).toHaveBeenCalledTimes(1)
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
    expect(recalculateCheckpoints).not.toHaveBeenCalled()
  })

  it('restores the trip, route, forecast and view after a refresh without any routing or weather request', async () => {
    const { user, view } = await planChicagoDetroit()
    await user.click(screen.getByRole('radio', { name: /^Route 3/ }))
    await openWeatherMap(user)
    fireEvent.change(slider(), { target: { value: '24' } })
    await user.click(screen.getByRole('radio', { name: 'All routes' }))

    await refresh(view)
    expect(await screen.findByRole('heading', { level: 1, name: 'Weather Map' })).toBeInTheDocument()
    expect(slider()).toHaveValue('24')
    expect(screen.getByRole('radio', { name: 'All routes' })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    const details = screen.getByRole('heading', { name: 'Forecast Details' }).closest('section')
    expect(details).toHaveTextContent(/Last retrieved\s*\w{3}, Dec 8,/)

    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    expect(screen.getByRole('radio', { name: /^Route 3/ })).toBeChecked()
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
    expectNoTripRequests()

    const everything = Object.keys(window.sessionStorage).map((key) => window.sessionStorage.getItem(key)).join('')
    expect(everything).not.toMatch(/api[_-]?key|authorization|secret/i)
  })

  it('restores the trip after a refresh on another page, then on returning to the planner', async () => {
    const { user, view } = await planChicagoDetroit()
    await user.click(nav().getByRole('link', { name: 'How It Works' }))
    await refresh(view, '/#how-it-works')
    await user.click(nav().getByRole('link', { name: 'Plan Trip' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Route Options' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^Route 1/ })).toBeInTheDocument()
    expectNoTripRequests()
  })

  it('restores a recalculated trip, storing the replaced checkpoints only once', async () => {
    vi.mocked(recalculateCheckpoints).mockResolvedValue(structuredClone(recalcLoad0))
    const { user, view } = await planChicagoDetroit()
    await user.click(screen.getByRole('button', { name: 'Edit Trip' }))
    const field = await screen.findByRole('textbox', { name: 'Load Weight (lbs)' })
    await user.clear(field)
    await user.type(field, '0')
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await screen.findByRole('heading', { name: /^Recommended route: Route 1/ })
    const shownBefore = screen.getByRole('radio', { name: /^Route 2/ }).closest('label').textContent

    const trip = stored('trip')
    expect(trip.recalc.shown.trip.loadWeightLbs).toBe(0)
    expect(trip.result.routes[0].checkpoints).toBeUndefined()
    expect(trip.result.routes[0].geometry).toBeDefined()
    expect(trip.recalc.shown.routes['route-1'].checkpoints.length).toBeGreaterThan(0)

    await refresh(view)
    await screen.findByRole('heading', { level: 1, name: 'Route Options' })
    expect(screen.getByRole('radio', { name: /^Route 2/ }).closest('label').textContent).toBe(shownBefore)
    await user.click(screen.getByRole('button', { name: 'Edit Trip' }))
    expect(await screen.findByRole('textbox', { name: 'Load Weight (lbs)' })).toHaveValue('0')
    expectNoTripRequests()
  })

  it('starts a new trip only when asked: results, forecast and stored copy go, and a late response is ignored', async () => {
    const { user } = await planChicagoDetroit()
    let finish
    vi.mocked(fetchCorridorForecast).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    await user.click(tabs().getByRole('button', { name: 'Weather Map' }))
    await screen.findByRole('heading', { level: 1, name: 'Weather Map' })
    expect(window.sessionStorage.getItem(SESSION_KEYS.trip)).not.toBeNull()

    await user.click(tabs().getByRole('button', { name: 'Summary' }))
    await user.click(await screen.findByRole('button', { name: 'Plan another trip' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Origin' })).toHaveValue('')
    await act(async () => finish(current(forecastMixed)))

    expect(window.sessionStorage.getItem(SESSION_KEYS.trip)).toBeNull()
    expect(window.sessionStorage.getItem(SESSION_KEYS.forecast)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Back to route options' })).not.toBeInTheDocument()
    await user.click(nav().getByRole('link', { name: 'Home' }))
    await user.click(nav().getByRole('link', { name: 'Plan Trip' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })).toBeInTheDocument()
  })

  it('labels the form reset as a new trip once routes are planned, and clears them', async () => {
    const { user } = await planChicagoDetroit()
    await user.click(screen.getByRole('button', { name: 'Edit Trip' }))
    await user.click(await screen.findByRole('button', { name: 'Start new trip' }))
    expect(screen.getByRole('combobox', { name: 'Origin' })).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Reset form' })).toBeInTheDocument()
    expect(window.sessionStorage.getItem(SESSION_KEYS.trip)).toBeNull()
  })

  it('starts empty in a new session and ignores corrupt, incompatible or demo session data', async () => {
    window.sessionStorage.setItem(SESSION_KEYS.trip, '{not json')
    window.sessionStorage.setItem(SESSION_KEYS.ui, JSON.stringify({ schema: 99, view: 'weather' }))
    window.sessionStorage.setItem(
      SESSION_KEYS.forecast,
      JSON.stringify({ schema: 1, key: 'x:1', data: { ...forecastMixed, demo: true } }),
    )
    renderApp('/plan')
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Origin' })).toHaveValue('')
    expect(window.sessionStorage.getItem(SESSION_KEYS.trip)).toBeNull()
    expect(window.sessionStorage.getItem(SESSION_KEYS.forecast)).toBeNull()
    expectNoTripRequests()
  })

  it('keeps working in memory when the browser storage is full, and says the trip will not survive a refresh', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    try {
      const { user } = await planChicagoDetroit()
      expect(await screen.findByText(/This browser cannot keep this trip for a page refresh/)).toBeInTheDocument()
      await user.click(nav().getByRole('link', { name: 'Home' }))
      await user.click(nav().getByRole('link', { name: 'Plan Trip' }))
      expect(await screen.findByRole('heading', { level: 1, name: 'Route Options' })).toBeInTheDocument()
      expect(window.sessionStorage.getItem(SESSION_KEYS.trip)).toBeNull()
    } finally {
      setItem.mockRestore()
    }
  })

  it('labels a restored trip whose departure has passed, and never retries an expired route set', async () => {
    const { view } = await planChicagoDetroit()
    const trip = stored('trip')
    trip.trip.departureInstantMs = Date.now() - 60_000
    trip.result.route_set.expires_at = new Date(Date.now() - 60_000).toISOString()
    window.sessionStorage.setItem(SESSION_KEYS.trip, JSON.stringify(trip))
    window.sessionStorage.removeItem(SESSION_KEYS.forecast)

    await refresh(view)
    expect(await screen.findByText('Your planned departure time has passed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change departure' })).toBeInTheDocument()

    vi.mocked(fetchCorridorForecast).mockRejectedValue(
      new ApiError('The route data for this trip has expired.', { status: 410, code: 'ROUTE_DATA_EXPIRED' }),
    )
    const user = userEvent.setup()
    await user.click(tabs().getByRole('button', { name: 'Weather Map' }))
    expect(await screen.findByText('Please recalculate your trip')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Find routes again' })).toBeInTheDocument()
    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    await user.click(tabs().getByRole('button', { name: 'Weather Map' }))
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
    expect(planTrip).not.toHaveBeenCalled()
  })

  it('says when the checkpoint weather is older than the freshness policy, keeping the results', async () => {
    await planChicagoDetroit()
    expect(await screen.findByText('Weather may be outdated')).toBeInTheDocument()
    expect(screen.getByText(/^Last updated: Dec 8, \d{1,2}:\d{2}\s[AP]M \S+$/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update weather' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
  })
})

describe('Manual weather refresh', () => {
  beforeEach(() => {
    resetFakeMaps()
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset().mockResolvedValue(fresh(planMixed))
    vi.mocked(recalculateCheckpoints).mockReset().mockResolvedValue(retrievedNow(recalcLoad0))
    vi.mocked(fetchCorridorForecast).mockReset().mockResolvedValue(current(forecastMixed))
  })

  it('restores outdated weather after a reload without refreshing it, and refreshes only on request', async () => {
    const { view } = await planChicagoDetroit()
    expect(await screen.findByText('Weather may be outdated')).toBeInTheDocument()
    await refresh(view)
    expect(await screen.findByText('Weather may be outdated')).toBeInTheDocument()
    await act(async () => window.dispatchEvent(new Event('focus')))
    await act(async () => document.dispatchEvent(new Event('visibilitychange')))
    expectNoTripRequests()
  })

  it('updates weather on the same routes, resets the forecast hour and refreshes the forecast', async () => {
    const { user } = await planChicagoDetroit()
    await openWeatherMap(user)
    fireEvent.change(slider(), { target: { value: '12' } })
    const routeSetId = planMixed.route_set.id

    await user.click(screen.getByRole('button', { name: 'Update weather' }))

    expect(await screen.findByText('Weather updated')).toBeInTheDocument()
    expect(screen.getByText(/^Last updated: \w{3} \d{1,2}, \d{1,2}:\d{2}\s[AP]M \S+$/)).toBeInTheDocument()
    expect(screen.queryByText('Weather may be outdated')).not.toBeInTheDocument()
    expect(recalculateCheckpoints).toHaveBeenCalledTimes(1)
    const [setId, , options] = vi.mocked(recalculateCheckpoints).mock.calls[0]
    expect(setId).toBe(routeSetId)
    expect(options).toMatchObject({ refreshWeather: true })
    expect(options).not.toHaveProperty('departureTime')
    await waitFor(() => expect(fetchCorridorForecast).toHaveBeenCalledTimes(2))
    expect(vi.mocked(fetchCorridorForecast).mock.calls[1][1]).toMatchObject({ refresh: true })
    await waitFor(() => expect(slider()).toHaveValue('0'))
    expect(planTrip).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Weather updated')).not.toBeInTheDocument()
    expect(stored('trip')).toBeTruthy()
  })

  it('ignores repeated clicks while an update is running', async () => {
    let resolve
    vi.mocked(recalculateCheckpoints).mockReturnValue(new Promise((done) => (resolve = done)))
    await planChicagoDetroit()
    const button = await screen.findByRole('button', { name: 'Update weather' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(await screen.findByRole('button', { name: 'Updating…' })).toBeDisabled()
    await act(async () => resolve(retrievedNow(recalcLoad0)))
    expect(await screen.findByText('Weather updated')).toBeInTheDocument()
    expect(recalculateCheckpoints).toHaveBeenCalledTimes(1)
  })

  it('keeps the previous weather and offers a retry when the update fails', async () => {
    vi.mocked(recalculateCheckpoints).mockRejectedValue(
      new ApiError('The weather provider is temporarily unavailable.', { code: 'UPSTREAM_UNAVAILABLE' }),
    )
    const { user } = await planChicagoDetroit()
    await user.click(await screen.findByRole('button', { name: 'Update weather' }))

    expect(await screen.findByText('Weather forecasts could not be retrieved')).toBeInTheDocument()
    expect(screen.getByText('Weather may be outdated')).toBeInTheDocument()
    expect(screen.queryByText('Weather updated')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update weather' })).toBeEnabled()
    expect(planTrip).toHaveBeenCalledTimes(1)
  })

  it.each(['Compare', 'Weather Map', 'Summary'])('shows a failed weather update on the %s view', async (view) => {
    vi.mocked(recalculateCheckpoints).mockRejectedValue(
      new ApiError('The weather provider is temporarily unavailable.', { code: 'UPSTREAM_UNAVAILABLE' }),
    )
    const { user } = await planChicagoDetroit()
    await user.click(tabs().getByRole('button', { name: view }))
    await user.click(await screen.findByRole('button', { name: 'Update weather' }))

    expect(await screen.findByText('Weather forecasts could not be retrieved')).toBeInTheDocument()
    expect(screen.getByText(/The weather provider is temporarily unavailable/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: view === 'Compare' ? 'Route Comparison' : view === 'Summary' ? 'Trip Summary' : view })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update weather' })).toBeEnabled()
  })

  it('does not report success when the new forecasts are less complete than the shown ones', async () => {
    const partial = retrievedNow(recalcLoad0)
    partial.weather_analysis_status = 'unavailable'
    vi.mocked(recalculateCheckpoints).mockResolvedValue(partial)
    const { user } = await planChicagoDetroit()
    await user.click(await screen.findByRole('button', { name: 'Update weather' }))

    expect(await screen.findByText(/New forecasts could not be retrieved for every checkpoint/)).toBeInTheDocument()
    expect(screen.queryByText('Weather updated')).not.toBeInTheDocument()
    expect(screen.getByText('Weather may be outdated')).toBeInTheDocument()
  })

  it('finds routes again with the same inputs when the stored routes have expired', async () => {
    vi.mocked(recalculateCheckpoints).mockRejectedValue(
      new ApiError('The route data for this trip has expired.', { status: 410, code: 'ROUTE_DATA_EXPIRED' }),
    )
    const { user } = await planChicagoDetroit()
    const firstPayload = vi.mocked(planTrip).mock.calls[0][0]
    vi.mocked(planTrip).mockResolvedValue(retrievedNow(fresh(planMixed)))

    await user.click(await screen.findByRole('button', { name: 'Update weather' }))

    expect(await screen.findByText('Weather updated')).toBeInTheDocument()
    expect(planTrip).toHaveBeenCalledTimes(2)
    expect(vi.mocked(planTrip).mock.calls[1][0]).toEqual(firstPayload)
  })
})
