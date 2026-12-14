import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { planTrip } from '../services/tripApi'
import { resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'
import { planResult } from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn(), recalculateCheckpoints: vi.fn() }))

const place = (id, label, latitude, longitude, resultType, kind, placeType) => ({
  id,
  label,
  latitude,
  longitude,
  result_type: resultType,
  kind,
  place_type: placeType,
})

const CLARK = place('test-clark', 'Clark, WY, USA', 44.89939, -109.15098, 'locality', 'settlement', 'Settlement')
const CLARK_DAM = place('test-clark-dam', 'Clark Dam, Crook County, WY, USA', 44.219979, -104.320469, 'venue', 'feature', 'Dam')
const SAINT_MARY = place('test-saint-mary', 'Saint Mary, MT, USA', 48.74387, -113.42955, 'locality', 'settlement', 'Settlement')
const LARAMIE_COUNTY = place('test-laramie-county', 'Laramie County, WY, USA', 41.27768, -104.689648, 'county', 'region', 'County')
const KARACHI = place('test-karachi', 'Karachi, Pakistan', 24.86, 67.01, 'locality', 'settlement', 'Settlement')
const PLACES = [CLARK, CLARK_DAM, SAINT_MARY, LARAMIE_COUNTY, KARACHI]

function searchFixture(query) {
  const prefix = query.toLowerCase().slice(0, 4)
  return Promise.resolve(PLACES.filter((item) => item.label.toLowerCase().startsWith(prefix)))
}

async function openPlanner() {
  const user = userEvent.setup()
  renderApp('/plan')
  await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
  return user
}

async function choose(user, label, query, option) {
  await user.type(screen.getByRole('combobox', { name: label }), query)
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${option}`) }))
}

const zoneSelect = () => screen.getByRole('combobox', { name: 'Time zone' })
const lastPayload = () => vi.mocked(planTrip).mock.calls.at(-1)[0]

describe('Location selection', () => {
  beforeEach(() => {
    resetFakeMaps()
    vi.mocked(searchLocations).mockReset().mockImplementation(searchFixture)
    vi.mocked(planTrip).mockReset().mockResolvedValue(planResult())
  })

  it('labels each suggestion with its type and flags features and broad areas', async () => {
    const user = await openPlanner()
    await user.type(screen.getByRole('combobox', { name: 'Destination' }), 'Clark')

    expect(await screen.findByRole('option', { name: /^Clark, WY, USA/ })).toHaveTextContent('Settlement')
    expect(screen.getByRole('option', { name: /^Clark Dam/ })).toHaveTextContent('Dam · may not be reachable by truck')

    await user.clear(screen.getByRole('combobox', { name: 'Destination' }))
    await user.type(screen.getByRole('combobox', { name: 'Destination' }), 'Laramie')
    expect(await screen.findByRole('option', { name: /^Laramie County/ })).toHaveTextContent(
      'County · broad area, not a precise destination',
    )
  })

  it('never selects a suggestion the user has not chosen', async () => {
    const user = await openPlanner()
    await user.type(screen.getByRole('combobox', { name: 'Origin' }), 'Clark')
    await screen.findByRole('option', { name: /^Clark, WY, USA/ })
    await user.keyboard('{Enter}')
    await user.tab()

    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    expect(await screen.findAllByText('Choose a location from the suggestions.')).not.toHaveLength(0)
    expect(planTrip).not.toHaveBeenCalled()
  })

  it('marks a selected geographical feature before any route is requested', async () => {
    const user = await openPlanner()
    await choose(user, 'Destination', 'Clark', 'Clark Dam')

    expect(
      screen.getByText('Selected: Dam · may not be reachable by truck. A nearby town or road usually routes better.'),
    ).toBeInTheDocument()
    expect(planTrip).not.toHaveBeenCalled()
  })

  it('sends the chosen coordinates and kind, and swapping exchanges them', async () => {
    const user = await openPlanner()
    await choose(user, 'Origin', 'Saint', 'Saint Mary, MT, USA')
    await choose(user, 'Destination', 'Clark', 'Clark, WY, USA')
    await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '40000')
    await user.click(screen.getByRole('button', { name: 'Swap origin and destination' }))
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    await waitFor(() => expect(planTrip).toHaveBeenCalledTimes(1))
    expect(lastPayload().origin).toEqual({
      label: 'Clark, WY, USA',
      latitude: 44.89939,
      longitude: -109.15098,
      result_type: 'locality',
      kind: 'settlement',
    })
    expect(lastPayload().destination).toMatchObject({ label: 'Saint Mary, MT, USA', latitude: 48.74387, longitude: -113.42955 })
  })

  it('explains a feature destination with no truck road and keeps every input', async () => {
    vi.mocked(planTrip).mockRejectedValue(
      new ApiError('This destination is a geographical feature with no truck road nearby.', {
        status: 422,
        code: 'NO_ROUTE_FOUND',
        details: { reason: 'destination_not_routable', location_kind: 'feature' },
        requestId: 'req-test-1',
      }),
    )
    const user = await openPlanner()
    await choose(user, 'Origin', 'Saint', 'Saint Mary, MT, USA')
    await choose(user, 'Destination', 'Clark', 'Clark Dam')
    await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '40000')
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('No truck road near the destination')
    expect(alert).toHaveTextContent(
      'This destination is a geographical feature with no truck road nearby. Select a nearby town or road.',
    )
    expect(alert).toHaveTextContent('Reference: req-test-1')
    expect(within(alert).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Origin' })).toHaveValue('Saint Mary, MT, USA')
    expect(screen.getByRole('textbox', { name: 'Load Weight (lbs)' })).toHaveValue('40000')

    await user.click(within(alert).getByRole('button', { name: 'Change destination' }))
    expect(screen.getByRole('combobox', { name: 'Destination' })).toHaveFocus()
  })

  it('offers a retry when the routing provider is rate limited', async () => {
    vi.mocked(planTrip)
      .mockRejectedValueOnce(new ApiError('The routing service is busy.', { status: 503, code: 'UPSTREAM_RATE_LIMITED' }))
      .mockResolvedValueOnce(planResult())
    const user = await openPlanner()
    await choose(user, 'Origin', 'Saint', 'Saint Mary, MT, USA')
    await choose(user, 'Destination', 'Clark', 'Clark, WY, USA')
    await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '40000')
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    const alert = await screen.findByRole('alert')
    expect(alert).not.toHaveTextContent('No truck route')
    await user.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Route Options' })).toBeInTheDocument()
    expect(planTrip).toHaveBeenCalledTimes(2)
  })
})

describe('Departure time zone from the origin', () => {
  beforeEach(() => {
    resetFakeMaps()
    vi.mocked(searchLocations).mockReset().mockImplementation(searchFixture)
    vi.mocked(planTrip).mockReset().mockResolvedValue(planResult())
  })

  it('suggests the time zone of the selected origin and converts the departure with it', async () => {
    const user = await openPlanner()
    await choose(user, 'Origin', 'Clark', 'Clark, WY, USA')

    await waitFor(() => expect(zoneSelect()).toHaveValue('America/Denver'))
    expect(screen.getByText(/^Set from your origin: America\/Denver/)).toBeInTheDocument()

    await choose(user, 'Destination', 'Saint', 'Saint Mary, MT, USA')
    await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '40000')
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await waitFor(() => expect(planTrip).toHaveBeenCalledTimes(1))
    expect(lastPayload().departure_time).toMatch(/-0[67]:00$/)
  })

  it('re-evaluates the suggestion when the origin changes or is swapped', async () => {
    const user = await openPlanner()
    await choose(user, 'Origin', 'Clark', 'Clark, WY, USA')
    await waitFor(() => expect(zoneSelect()).toHaveValue('America/Denver'))
    await choose(user, 'Destination', 'Kara', 'Karachi, Pakistan')

    await user.click(screen.getByRole('button', { name: 'Swap origin and destination' }))

    await waitFor(() => expect(zoneSelect()).toHaveValue('Asia/Karachi'))
  })

  it('keeps a time zone the user chose', async () => {
    const user = await openPlanner()
    await user.selectOptions(zoneSelect(), 'Asia/Karachi')
    await choose(user, 'Origin', 'Clark', 'Clark, WY, USA')
    await choose(user, 'Destination', 'Saint', 'Saint Mary, MT, USA')
    await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '40000')
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))

    await waitFor(() => expect(planTrip).toHaveBeenCalledTimes(1))
    expect(lastPayload().departure_time).toMatch(/\+05:00$/)
  })
})
