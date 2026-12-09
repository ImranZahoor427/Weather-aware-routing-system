import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAP_IDS } from '../components/map/mapData'
import { NO_ELIGIBLE_MESSAGE } from '../components/risk/RecommendationStatus'
import { demoPlanTrip } from '../mocks/demoApi'
import { DEMO_SAMPLE } from '../mocks/demoSample'
import { searchLocations } from '../services/geocodingApi'
import { ApiError } from '../services/api'
import { fetchCorridorForecast, planTrip, recalculateCheckpoints } from '../services/tripApi'
import { FakeMap, resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'
import { fakeSearch, planResult } from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn(), recalculateCheckpoints: vi.fn(), fetchCorridorForecast: vi.fn() }))

const demo = {}
beforeAll(async () => {
  vi.useFakeTimers()
  const payload = {
    origin: DEMO_SAMPLE.origin,
    destination: DEMO_SAMPLE.destination,
    departure_time: new Date(DEMO_SAMPLE.departureMs).toISOString(),
    load_weight_lbs: DEMO_SAMPLE.loadWeightLbs,
    sampling_interval_miles: 25,
  }
  for (const scenario of ['mixed', 'severe']) {
    const pending = demoPlanTrip(payload, { scenario })
    await vi.advanceTimersByTimeAsync(1000)
    demo[scenario] = await pending
  }
  vi.useRealTimers()
})

async function planTripAndWait() {
  const user = userEvent.setup()
  renderApp('/plan')
  await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
  for (const [label, query, option] of [
    ['Origin', 'Chic', 'Chicago, IL'],
    ['Destination', 'Detr', 'Detroit, MI'],
  ]) {
    await user.type(screen.getByRole('combobox', { name: label }), query)
    await user.click(await screen.findByRole('option', { name: new RegExp(option) }))
  }
  await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '42000')
  await user.click(screen.getByRole('button', { name: 'Find Routes' }))
  await screen.findByRole('heading', { level: 1, name: 'Route Options' })
  return user
}

const tabs = () => within(screen.getByRole('navigation', { name: 'Trip results views' }))

describe('Trip results workspace', () => {
  beforeEach(() => {
    resetFakeMaps()
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset().mockResolvedValue(planResult())
    vi.mocked(recalculateCheckpoints).mockReset()
    vi.mocked(fetchCorridorForecast)
      .mockReset()
      .mockRejectedValue(new ApiError('The weather provider is temporarily unavailable.', { code: 'UPSTREAM_UNAVAILABLE' }))
  })

  it('switches between the four views of one result without new requests, keeping one map', async () => {
    const user = await planTripAndWait()
    expect(tabs().getByRole('button', { name: 'Routes' })).toHaveAttribute('aria-current', 'page')

    await user.click(tabs().getByRole('button', { name: 'Compare' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Route Comparison' })).toBeInTheDocument()
    expect(screen.getAllByText('Not evaluated').length).toBeGreaterThan(0)

    await user.click(tabs().getByRole('button', { name: 'Weather Map' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Weather Map' })).toBeInTheDocument()
    expect(await screen.findByText('The weather forecast could not be loaded')).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: 'Forecast hour' })).toBeDisabled()
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
    expect(vi.mocked(fetchCorridorForecast).mock.calls[0][0]).toBe(planResult().route_set.id)

    await user.click(tabs().getByRole('button', { name: 'Summary' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Trip Summary' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Weather risk not evaluated yet' })).toBeInTheDocument()

    expect(planTrip).toHaveBeenCalledTimes(1)
    expect(recalculateCheckpoints).not.toHaveBeenCalled()
    expect(FakeMap.instances).toHaveLength(1)
    await user.click(tabs().getByRole('button', { name: 'Weather Map' }))
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
  })

  it('shows the recommendation, the recommended card and the ranking from the backend', async () => {
    vi.mocked(planTrip).mockResolvedValue(demo.mixed)
    const user = await planTripAndWait()
    const recommended = demo.mixed.routes.find((route) => route.id === demo.mixed.recommendation.route_id)
    expect(screen.getByRole('heading', { name: new RegExp(`Recommended route: ${recommended.label}`) })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: new RegExp(`^${recommended.label}`) }).closest('label')).toHaveTextContent('Recommended')

    await user.click(tabs().getByRole('button', { name: 'Summary' }))
    expect(await screen.findByRole('heading', { name: 'Why this route' })).toBeInTheDocument()
  })

  it('moves the forecast slider without any network request and updates the weather layer', async () => {
    vi.mocked(planTrip).mockResolvedValue(demo.severe)
    vi.mocked(fetchCorridorForecast).mockReset().mockResolvedValue(demo.severe.heatmap)
    const user = await planTripAndWait()
    expect(screen.getByRole('alert')).toHaveTextContent(NO_ELIGIBLE_MESSAGE)

    await user.click(tabs().getByRole('button', { name: 'Weather Map' }))
    const slider = await screen.findByRole('slider', { name: 'Forecast hour' })
    expect(slider).toBeEnabled()
    const map = FakeMap.instances[0]
    const weather = map.getSource(MAP_IDS.weatherSource)
    await waitFor(() => expect(weather.setData).toHaveBeenCalled())
    const before = weather.setData.mock.calls.length

    fireEvent.change(slider, { target: { value: '3' } })
    expect(slider).toHaveValue('3')
    await waitFor(() => expect(weather.setData.mock.calls.length).toBeGreaterThan(before))
    const features = weather.setData.mock.calls.at(-1)[0].features
    expect(features).toHaveLength(demo.severe.heatmap.points.length)

    await user.click(screen.getByRole('radio', { name: /Snowfall rate/ }))
    await user.click(screen.getByRole('button', { name: 'Hide weather layer' }))
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_IDS.weatherCells, 'visibility', 'none')

    expect(planTrip).toHaveBeenCalledTimes(1)
    expect(recalculateCheckpoints).not.toHaveBeenCalled()
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
  })

  it('opens the affected checkpoint from the No Travel warning', async () => {
    vi.mocked(planTrip).mockResolvedValue(demo.severe)
    const user = await planTripAndWait()
    const warning = screen.getByRole('region', { name: /No Travel/ })
    await user.click(within(warning).getAllByRole('button', { name: /Review/ })[0])
    expect(await screen.findByRole('button', { name: 'Back to Routes' })).toBeInTheDocument()
  })

  it('resets the form and plans another trip from the summary', async () => {
    const user = await planTripAndWait()
    await user.click(tabs().getByRole('button', { name: 'Summary' }))
    await user.click(await screen.findByRole('button', { name: 'Plan another trip' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Origin' })).toHaveValue('')
    expect(screen.getByRole('textbox', { name: 'Load Weight (lbs)' })).toHaveValue('')
    expect(screen.queryByRole('button', { name: 'Back to route options' })).not.toBeInTheDocument()
  })
})
