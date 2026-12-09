import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { fetchCorridorForecast, planTrip, recalculateCheckpoints } from '../services/tripApi'
import forecastMixed from './fixtures/forecast-mixed.json'
import planMixed from './fixtures/plan-mixed.json'
import { resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'
import { fakeSearch } from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn(), recalculateCheckpoints: vi.fn(), fetchCorridorForecast: vi.fn() }))

const ADJUSTED = {
  code: 'LOCATION_ADJUSTED',
  message: 'The destination was matched to the nearest truck road, 612 m from the selected point.',
  details: {
    locations: [
      {
        waypoint: 'destination',
        requested: { latitude: 42.3314, longitude: -83.0458 },
        matched: { latitude: 42.326, longitude: -83.0458 },
        distance_meters: 612,
        search_radius_meters: 1000,
      },
    ],
  },
}

function withWarnings(warnings) {
  const copy = structuredClone(planMixed)
  copy.route_set.expires_at = new Date(Date.now() + 20 * 60_000).toISOString()
  const now = new Date().toISOString()
  for (const route of copy.routes) for (const checkpoint of route.checkpoints) if (checkpoint.weather?.fetched_at) checkpoint.weather.fetched_at = now
  copy.warnings = [...copy.warnings, ...warnings]
  return copy
}

async function choose(user, label, query, option) {
  await user.type(screen.getByRole('combobox', { name: label }), query)
  await user.click(await screen.findByRole('option', { name: new RegExp(option) }))
}

async function submitTrip() {
  const user = userEvent.setup()
  renderApp('/plan')
  await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
  await choose(user, 'Origin', 'Chic', 'Chicago, IL')
  await choose(user, 'Destination', 'Detr', 'Detroit, MI')
  await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '45000')
  await user.click(screen.getByRole('button', { name: 'Find Routes' }))
  return user
}

describe('Road matching', () => {
  beforeEach(() => {
    resetFakeMaps()
    sessionStorage.clear()
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset()
    vi.mocked(recalculateCheckpoints).mockReset()
    vi.mocked(fetchCorridorForecast).mockReset().mockResolvedValue(structuredClone(forecastMixed))
  })

  it('tells the driver when a location was matched to a road farther away', async () => {
    vi.mocked(planTrip).mockResolvedValue(withWarnings([ADJUSTED]))
    await submitTrip()
    await screen.findByRole('heading', { level: 1, name: 'Route Options' })

    expect(
      screen.getByText(
        'The destination is 612 m (0.4 mi) from the nearest truck road, so the route ends there. If that is not the right place, edit the trip and choose a nearby street or town.',
      ),
    ).toBeInTheDocument()
  })

  it('ignores an adjustment warning without usable details', async () => {
    vi.mocked(planTrip).mockResolvedValue(withWarnings([{ ...ADJUSTED, details: {} }]))
    await submitTrip()
    await screen.findByRole('heading', { level: 1, name: 'Route Options' })

    expect(screen.queryByText(/from the nearest truck road/)).not.toBeInTheDocument()
  })

  it('shows a clear message when no truck road is near the destination', async () => {
    vi.mocked(planTrip).mockRejectedValue(
      new ApiError("We couldn't find an accessible truck road near the destination.", {
        status: 422,
        code: 'NO_ROUTE_FOUND',
        details: { reason: 'destination_not_routable' },
        requestId: 'req-test-1',
      }),
    )
    await submitTrip()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      "We couldn't find an accessible truck road near the destination. Try selecting a nearby street or town.",
    )
    expect(within(alert).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('labels broad areas in location search', async () => {
    vi.mocked(searchLocations).mockResolvedValue([
      { id: 'osm:venue:1', label: 'Kagbeni Jeep Station, Nepal', latitude: 28.83721, longitude: 83.784, result_type: 'venue' },
      { id: 'wof:region:2', label: 'Gandaki, Nepal', latitude: 28.3, longitude: 84.0, result_type: 'region' },
    ])
    const user = userEvent.setup()
    renderApp('/plan')
    await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
    await user.type(screen.getByRole('combobox', { name: 'Destination' }), 'Kagb')

    await screen.findByRole('option', { name: /Gandaki/ })
    const list = screen.getByRole('option', { name: /Gandaki/ }).closest('[role="listbox"]')
    expect(within(list).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Kagbeni Jeep Station, NepalPlace',
      'Gandaki, NepalRegion · broad area',
    ])
  })
})
