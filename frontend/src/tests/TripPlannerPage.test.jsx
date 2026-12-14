import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAP_IDS } from '../components/map/mapData'
import { ApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { planTrip } from '../services/tripApi'
import { FakeMap, resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'
import { CHICAGO, DETROIT, fakeSearch, planResult } from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn(), recalculateCheckpoints: vi.fn() }))

async function choose(user, label, query, option) {
  await user.type(screen.getByRole('combobox', { name: label }), query)
  await user.click(await screen.findByRole('option', { name: new RegExp(option) }))
}

async function fillTrip(user, { load = '40000' } = {}) {
  await choose(user, 'Origin', 'Chic', 'Chicago, IL')
  await choose(user, 'Destination', 'Detr', 'Detroit, MI')
  if (load !== null) await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), load)
}

async function openPlanner() {
  const user = userEvent.setup()
  renderApp('/plan')
  await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
  return user
}

const routeRadios = () => screen.getAllByRole('radio', { name: /^Route \d/ })

describe('Trip planner page', () => {
  beforeEach(() => {
    resetFakeMaps()
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset().mockResolvedValue(planResult())
  })

  it('renders the trip form with the required fields, defaults and helper text', async () => {
    await openPlanner()

    expect(screen.getByRole('combobox', { name: 'Origin' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Destination' })).toBeInTheDocument()
    expect(screen.getByLabelText('Departure date').value).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(screen.getByLabelText('Departure time').value).toMatch(/^\d{2}:00$/)
    expect(screen.getByRole('combobox', { name: 'Time zone' })).toBeInTheDocument()
    expect(screen.getByText('Load weight is used when evaluating wind-related weather risk.')).toBeInTheDocument()
    expect(screen.getByText('Choose how frequently weather will be evaluated along your route.')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '25 mi' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '10 mi' })).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Find Routes' })).toBeEnabled()
    expect(screen.getByText('Choose an origin and destination to see them here.')).toBeInTheDocument()
    expect(searchLocations).not.toHaveBeenCalled()
    expect(planTrip).not.toHaveBeenCalled()
  })

  it('validates before calling the API', async () => {
    const user = await openPlanner()
    await user.type(screen.getByRole('combobox', { name: 'Origin' }), 'Chicago')
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    expect(screen.getByText('Please correct the highlighted fields.')).toBeInTheDocument()
    expect(screen.getByText('Choose a location from the suggestions.')).toBeInTheDocument()
    expect(screen.getByText('Enter a destination.')).toBeInTheDocument()
    expect(screen.getByText('Enter the load weight in pounds (0 if empty).')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Destination' })).toHaveAttribute('aria-invalid', 'true')
    expect(planTrip).not.toHaveBeenCalled()
  })

  it('rejects a negative load weight', async () => {
    const user = await openPlanner()
    await fillTrip(user, { load: '-100' })
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    expect(screen.getByText('Load weight cannot be negative.')).toBeInTheDocument()
    expect(planTrip).not.toHaveBeenCalled()
  })

  it('swaps origin and destination', async () => {
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('button', { name: 'Swap origin and destination' }))
    expect(screen.getByRole('combobox', { name: 'Origin' })).toHaveValue(DETROIT.label)
    expect(screen.getByRole('combobox', { name: 'Destination' })).toHaveValue(CHICAGO.label)
  })

  it('submits once, shows the loading state, then lists the routes without recommending one', async () => {
    let finish
    vi.mocked(planTrip).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('radio', { name: '50 mi' }))

    await user.dblClick(screen.getByRole('button', { name: 'Find Routes' }))

    expect(planTrip).toHaveBeenCalledTimes(1)
    const [payload, options] = vi.mocked(planTrip).mock.calls[0]
    expect(payload).toEqual({
      origin: { label: CHICAGO.label, latitude: CHICAGO.latitude, longitude: CHICAGO.longitude, result_type: 'locality' },
      destination: { label: DETROIT.label, latitude: DETROIT.latitude, longitude: DETROIT.longitude, result_type: 'locality' },
      departure_time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:00:00[+-]\d{2}:\d{2}$/),
      load_weight_lbs: 40000,
      sampling_interval_miles: 50,
    })
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(screen.getByText('Finding available truck routes and retrieving weather forecasts along your routes…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()

    await act(async () => finish(planResult({ interval: 50 })))

    const heading = screen.getByRole('heading', { level: 1, name: 'Route Options' })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(routeRadios()).toHaveLength(3)
    expect(routeRadios()[0]).toBeChecked()
    expect(screen.getAllByText('7 / 7 weather forecasts available')).toHaveLength(3)
    expect(screen.queryByRole('link', { name: /Weather data by Open-Meteo\.com/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /Weather forecasts are/ })).not.toBeInTheDocument()
    expect(screen.getByText('283 mi')).toBeInTheDocument()
    expect(screen.getByText('4 h 30 min')).toBeInTheDocument()
    expect(screen.getByText('3 routes found.')).toBeInTheDocument()
    const details = within(screen.getByRole('region', { name: 'Trip details' }))
    expect(details.getByText('40,000 lb')).toBeInTheDocument()
    expect(details.getByText('Every 50 mi')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Weather risk not evaluated yet' })).toBeInTheDocument()
    expect(screen.getByText(/No route is recommended;/)).toBeInTheDocument()
    expect(screen.queryByText(/^Recommended/)).not.toBeInTheDocument()
    expect(screen.getByText('Standard truck route')).toBeInTheDocument()
    expect(screen.getByText('Shortest distance')).toBeInTheDocument()
    expect(screen.getByText('Avoids highways')).toBeInTheDocument()
    expect(screen.queryByText(/openrouteservice\.org by HeiGIT/)).not.toBeInTheDocument()
    const credits = FakeMap.instances.at(-1).options.attributionControl
    expect(credits.compact).toBe(true)
    expect(credits.customAttribution.join(' ')).toMatch(/© openrouteservice\.org by HeiGIT/)
    expect(credits.customAttribution.join(' ')).toMatch(/Map data © OpenStreetMap contributors/)
    expect(credits.customAttribution.join(' ')).toMatch(/href="https:\/\/open-meteo\.com\/"[^>]*>Weather data by Open-Meteo\.com/)
  })

  it('keeps the selected route in sync between the cards and the map', async () => {
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await screen.findByRole('heading', { level: 1, name: 'Route Options' })
    await screen.findByRole('group', { name: 'Map legend' })
    const map = FakeMap.instances[0]
    const selectedFlags = () =>
      map.getSource(MAP_IDS.routesSource).setData.mock.calls.at(-1)[0].features.map((f) => f.properties.selected)

    await waitFor(() => expect(selectedFlags()).toEqual([true, false, false]))

    await user.click(routeRadios()[1])
    expect(routeRadios()[1]).toBeChecked()
    expect(selectedFlags()).toEqual([false, true, false])

    act(() => map.fire('click', { features: [{ properties: { id: 'route-3' } }] }, MAP_IDS.routesHit))
    expect(routeRadios()[2]).toBeChecked()
    expect(selectedFlags()).toEqual([false, false, true])
    expect(FakeMap.instances).toHaveLength(1)
  })

  it('explains partial results honestly', async () => {
    vi.mocked(planTrip).mockResolvedValue(
      planResult({
        routeCount: 1,
        warnings: [{ code: 'FEWER_ROUTES_AVAILABLE', message: 'x', details: { requested: 3, available: 1 } }],
      }),
    )
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    expect(await screen.findByText('Only one truck route is available between these locations.')).toBeInTheDocument()
    expect(routeRadios()).toHaveLength(1)
  })

  it('returns to the form with every value preserved on Edit Trip', async () => {
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('radio', { name: '10 mi' }))
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await screen.findByRole('heading', { level: 1, name: 'Route Options' })

    await user.click(screen.getByRole('button', { name: 'Edit Trip' }))

    expect(screen.getByRole('combobox', { name: 'Origin' })).toHaveValue(CHICAGO.label)
    expect(screen.getByRole('combobox', { name: 'Destination' })).toHaveValue(DETROIT.label)
    expect(screen.getByRole('textbox', { name: 'Load Weight (lbs)' })).toHaveValue('40000')
    expect(screen.getByRole('radio', { name: '10 mi' })).toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Back to route options' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Route Options' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Edit Trip' }))
    await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '5')
    expect(screen.queryByRole('button', { name: 'Back to route options' })).not.toBeInTheDocument()
    expect(planTrip).toHaveBeenCalledTimes(1)
  })

  it('reports rate limiting with the wait time and can retry', async () => {
    vi.mocked(planTrip)
      .mockRejectedValueOnce(
        new ApiError('Too many requests.', {
          status: 429,
          code: 'RATE_LIMITED',
          details: { retry_after_seconds: 30 },
          requestId: 'req-1',
        }),
      )
      .mockResolvedValueOnce(planResult())
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Too many requests')
    expect(alert).toHaveTextContent('Please wait 30 seconds, then try again.')
    expect(alert).toHaveTextContent('Reference: req-1')
    await waitFor(() => expect(alert.parentElement).toHaveFocus())

    await user.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Route Options' })).toBeInTheDocument()
    expect(planTrip).toHaveBeenCalledTimes(2)
  })

  it('explains when no truck route exists, without a pointless retry', async () => {
    vi.mocked(planTrip).mockRejectedValue(
      new ApiError('No truck route could be found between these locations.', {
        status: 422,
        code: 'NO_ROUTE_FOUND',
        details: { reason: 'origin_not_routable' },
      }),
    )
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('No truck road near the origin')
    expect(alert).toHaveTextContent("We couldn't find an accessible truck road near the origin. Try selecting a nearby street or town.")
    expect(within(alert).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    await user.click(within(alert).getByRole('button', { name: 'Change origin' }))
    expect(screen.getByRole('combobox', { name: 'Origin' })).toHaveFocus()
    expect(screen.getByRole('combobox', { name: 'Origin' })).not.toHaveValue('')
  })

  it('explains a trip beyond the routing distance limit', async () => {
    vi.mocked(planTrip).mockRejectedValue(
      new ApiError('No truck route could be found between these locations.', {
        status: 422,
        code: 'NO_ROUTE_FOUND',
        details: { reason: 'route_too_long' },
      }),
    )
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('longer than the routing service supports')
  })

  it('shows provider failures as plain text', async () => {
    vi.mocked(planTrip).mockRejectedValue(
      new ApiError('<b>The routing provider is unavailable.</b>', { status: 502, code: 'UPSTREAM_ERROR' }),
    )
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Weather or routing service temporarily unavailable')
    expect(alert).toHaveTextContent('<b>The routing provider is unavailable.</b>')
    expect(alert.querySelector('b')).toBeNull()
  })

  it('maps server validation details onto the fields', async () => {
    vi.mocked(planTrip).mockRejectedValue(
      new ApiError('Please provide valid input.', {
        status: 400,
        code: 'VALIDATION_ERROR',
        details: { load_weight_lbs: ['Ensure this value is less than or equal to 200000.'] },
      }),
    )
    const user = await openPlanner()
    await fillTrip(user)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    expect(await screen.findByText('Ensure this value is less than or equal to 200000.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Load Weight (lbs)' })).toHaveAttribute('aria-invalid', 'true')
  })

  it('still plans trips when the map cannot load', async () => {
    FakeMap.behavior = 'throw'
    const user = await openPlanner()
    expect(await screen.findByText('The map could not be loaded')).toBeInTheDocument()

    await fillTrip(user)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await screen.findByRole('heading', { level: 1, name: 'Route Options' })
    expect(routeRadios()).toHaveLength(3)
  })
})
