import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import CheckpointPopup from '../components/map/CheckpointPopup'
import { ApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { planTrip, recalculateCheckpoints } from '../services/tripApi'
import planAllNoTravel from './fixtures/plan-all-no-travel.json'
import planMixed from './fixtures/plan-mixed.json'
import planNoWeather from './fixtures/plan-no-weather.json'
import planPartial from './fixtures/plan-partial.json'
import planTwoRoutes from './fixtures/plan-two-routes.json'
import recalcLoad0 from './fixtures/recalc-load-0.json'
import { resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'
import { fakeSearch } from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn(), recalculateCheckpoints: vi.fn() }))

function fresh(response) {
  const copy = structuredClone(response)
  if (copy.route_set) copy.route_set.expires_at = new Date(Date.now() + 20 * 60_000).toISOString()
  return copy
}

async function choose(user, label, query, option) {
  await user.type(screen.getByRole('combobox', { name: label }), query)
  await user.click(await screen.findByRole('option', { name: new RegExp(option) }))
}

async function planChicagoDetroit(user, load = '42000') {
  await choose(user, 'Origin', 'Chic', 'Chicago, IL')
  await choose(user, 'Destination', 'Detr', 'Detroit, MI')
  await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), load)
  await user.click(screen.getByRole('button', { name: 'Find Routes' }))
  await screen.findByRole('heading', { level: 1, name: 'Route Options' })
}

async function openPlanner() {
  const user = userEvent.setup()
  renderApp('/plan')
  await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
  return user
}

const card = (label) => screen.getByRole('radio', { name: new RegExp(`^${label}`) }).closest('label')

async function editLoad(user, load) {
  await user.click(screen.getByRole('button', { name: 'Edit Trip' }))
  const field = await screen.findByRole('textbox', { name: 'Load Weight (lbs)' })
  await user.clear(field)
  await user.type(field, load)
  await user.click(screen.getByRole('button', { name: 'Find Routes' }))
}

describe('Planner with backend-shaped responses', () => {
  beforeEach(() => {
    resetFakeMaps()
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset().mockResolvedValue(fresh(planMixed))
    vi.mocked(recalculateCheckpoints).mockReset()
  })

  it('shows the backend recommendation, exclusions and risk miles exactly as sent', async () => {
    const user = await openPlanner()
    await planChicagoDetroit(user)

    const banner = screen.getByRole('heading', { name: /^Recommended route: Route 1/ }).closest('section')
    expect(banner).toHaveTextContent(planMixed.recommendation.explanation)
    expect(banner).toHaveTextContent('Decided by: Fewest Severe miles')

    expect(card('Route 2')).toHaveTextContent('Not recommended: No Travel conditions')
    expect(within(card('Route 2')).queryByText('Recommended')).not.toBeInTheDocument()
    expect(card('Route 3')).toHaveTextContent('244.8 mi')
    expect(card('Route 3')).toHaveTextContent('3.00')
    expect(screen.getAllByText('Recommended', { selector: 'span' })).toHaveLength(1)

    const warning = screen.getByRole('heading', { name: 'No Travel conditions forecast' }).closest('section')
    expect(warning).toHaveTextContent('Route 2: 9 No Travel checkpoints')
    const noTravelCheckpoint = planMixed.routes[1].checkpoints.find((checkpoint) => checkpoint.risk.level === 'NO_TRAVEL')
    expect(noTravelCheckpoint.risk.reasons.slice(0, 2).map((reason) => reason.code)).toEqual(['WIND_SEVERE', 'LOAD_WIND_NO_TRAVEL'])
    expect(warning).toHaveTextContent(noTravelCheckpoint.risk.reasons[0].message)
    expect(warning).toHaveTextContent(noTravelCheckpoint.risk.reasons[1].message)
    expect(warning).toHaveTextContent('load rule 2')
    expect(warning).toHaveTextContent('Wind 50.0 mph')
    expect(within(warning).getByRole('button', { name: 'Select Route 1 instead' })).toBeInTheDocument()
  })

  it('selecting another route changes the selection, never the recommendation', async () => {
    const user = await openPlanner()
    await planChicagoDetroit(user)
    await user.click(screen.getByRole('radio', { name: /^Route 3/ }))
    expect(screen.getByRole('radio', { name: /^Route 3/ })).toBeChecked()
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Compare' }))
    const table = await screen.findByRole('table')
    expect(within(table).getByText('Deciding criterion')).toBeInTheDocument()
    expect(within(table).getByRole('rowheader', { name: /Severe miles/ })).toHaveTextContent('Deciding criterion')
    expect(within(table).getAllByText('Recommended')).toHaveLength(1)
    expect(within(table).getByRole('row', { name: /^Risk coverage \(distance\)/ })).toHaveTextContent('Full route')
    expect(planTrip).toHaveBeenCalledTimes(1)
    expect(recalculateCheckpoints).not.toHaveBeenCalled()
  })

  it('a load change is recalculated on the stored routes, without a new routing request', async () => {
    let finish
    vi.mocked(recalculateCheckpoints).mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const user = await openPlanner()
    await planChicagoDetroit(user)
    await editLoad(user, '0')

    expect(await screen.findByText(/Updating checkpoints, weather forecasts and risk/)).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /^Route 1/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /^Recommended route/ })).not.toBeInTheDocument()

    expect(planTrip).toHaveBeenCalledTimes(1)
    expect(recalculateCheckpoints).toHaveBeenCalledWith(planMixed.route_set.id, 25, {
      signal: expect.any(AbortSignal),
      loadWeightLbs: 0,
    })
    finish(structuredClone(recalcLoad0))

    const banner = (await screen.findByRole('heading', { name: /^Recommended route: Route 1/ })).closest('section')
    expect(banner).toHaveTextContent('Decided by: Fewest High miles')
    expect(banner).toHaveTextContent(recalcLoad0.recommendation.explanation)
    expect(card('Route 2')).not.toHaveTextContent('Not recommended')
    expect(card('Route 3')).toHaveTextContent('244.8 mi')
    expect(screen.queryByRole('heading', { name: 'No Travel conditions forecast' })).not.toBeInTheDocument()
    expect(screen.getByText('Load weight').closest('div')).toHaveTextContent('Load weight0 lb')
  })

  it('a departure change sends the new departure with its offset; an unchanged load is not sent', async () => {
    vi.mocked(recalculateCheckpoints).mockResolvedValue(structuredClone(recalcLoad0))
    const user = await openPlanner()
    await planChicagoDetroit(user)
    const planned = vi.mocked(planTrip).mock.calls[0][0].departure_time

    await user.click(screen.getByRole('button', { name: 'Edit Trip' }))
    const time = await screen.findByLabelText('Departure time')
    const [hour, minutes] = time.value.split(':')
    const newMinutes = minutes === '30' ? '45' : '30'
    await user.clear(time)
    await user.type(time, `${hour}:${newMinutes}`)
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await screen.findByRole('heading', { name: /^Recommended route/ })

    const [, , options] = vi.mocked(recalculateCheckpoints).mock.calls[0]
    expect(options.departureTime).toMatch(new RegExp(String.raw`^\d{4}-\d{2}-\d{2}T${hour}:${newMinutes}:00[+-]\d{2}:\d{2}$`))
    expect(options.departureTime).not.toBe(planned)
    expect(options).not.toHaveProperty('loadWeightLbs')
    expect(planTrip).toHaveBeenCalledTimes(1)
  })

  it('an expired route set falls back to planning the trip again', async () => {
    vi.mocked(recalculateCheckpoints).mockRejectedValue(
      new ApiError('The route data for this trip has expired.', { status: 410, code: 'ROUTE_DATA_EXPIRED' }),
    )
    const user = await openPlanner()
    await planChicagoDetroit(user)
    await editLoad(user, '0')

    await waitFor(() => expect(planTrip).toHaveBeenCalledTimes(2))
    expect(vi.mocked(planTrip).mock.calls[1][0].load_weight_lbs).toBe(0)
    expect(await screen.findByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
  })

  it('a new origin is always planned again (routes can change)', async () => {
    const user = await openPlanner()
    await planChicagoDetroit(user)
    await user.click(screen.getByRole('button', { name: 'Edit Trip' }))
    await user.clear(screen.getByRole('combobox', { name: 'Origin' }))
    await choose(user, 'Origin', 'Chicago H', 'Chicago Heights')
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await waitFor(() => expect(planTrip).toHaveBeenCalledTimes(2))
    expect(recalculateCheckpoints).not.toHaveBeenCalled()
  })

  it('a failed update returns to the form with the error and keeps the inputs', async () => {
    vi.mocked(recalculateCheckpoints).mockRejectedValue(
      new ApiError('Too many requests.', { status: 429, code: 'RATE_LIMITED', details: { retry_after_seconds: 12 } }),
    )
    const user = await openPlanner()
    await planChicagoDetroit(user)
    await editLoad(user, '0')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Please wait 12 seconds, then try again.')
    expect(screen.getByRole('textbox', { name: 'Load Weight (lbs)' })).toHaveValue('0')
    expect(planTrip).toHaveBeenCalledTimes(1)
  })

  it('missing forecasts everywhere: no recommendation, and not presented as dangerous weather', async () => {
    vi.mocked(planTrip).mockResolvedValue(fresh(planNoWeather))
    const user = await openPlanner()
    await planChicagoDetroit(user)

    const banner = screen.getByRole('heading', { name: 'No route recommended' }).closest('section')
    expect(banner).toHaveTextContent('No route can currently be recommended based on the available weather and risk information.')
    expect(banner).toHaveTextContent('Missing forecasts are not treated as dangerous weather.')
    expect(banner.className).toMatch(/amber/)
    expect(banner).toHaveTextContent('Route 1: Incomplete weather forecasts')
    expect(screen.queryByRole('heading', { name: 'No Travel conditions forecast' })).not.toBeInTheDocument()
    const results = screen.getByRole('region', { name: 'Route Options' })
    expect(within(results).queryAllByText('Low', { exact: true })).toHaveLength(0)
    expect(card('Route 1')).toHaveTextContent('Risk assessed for 0.0 of 239.8 mi (0.0 % of route distance)')
    expect(card('Route 1')).toHaveTextContent('Not recommended: Incomplete weather forecasts')
    expect(card('Route 1')).toHaveTextContent('Severe—High—')
    expect(card('Route 1')).not.toHaveTextContent('Severe0.0 mi')
  })

  it('a partly evaluated route shows the assessed part only, labelled, and is excluded', async () => {
    vi.mocked(planTrip).mockResolvedValue(fresh(planPartial))
    const user = await openPlanner()
    await planChicagoDetroit(user)

    const partial = card('Route 3')
    expect(partial).toHaveTextContent('assessed part')
    expect(partial).toHaveTextContent('Risk assessed for 100.0 of 244.8 mi (40.8 % of route distance)')
    expect(partial).toHaveTextContent('Not recommended: Incomplete weather forecasts')
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
  })

  it('confirmed No Travel on every route: no recommendation, every route still inspectable', async () => {
    vi.mocked(planTrip).mockResolvedValue(fresh(planAllNoTravel))
    const user = await openPlanner()
    await planChicagoDetroit(user)

    const banner = screen.getByRole('heading', { name: 'No recommended route' }).closest('section')
    expect(banner).toHaveTextContent('Hazardous weather conditions affect all available routes.')
    expect(banner).toHaveTextContent('Every available route has confirmed No Travel conditions.')
    expect(banner.className).toMatch(/red/)
    expect(screen.getAllByRole('radio', { name: /^Route \d/ })).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: /^View details for Route/ })).toHaveLength(3)
    expect(screen.queryByText('Recommended', { selector: 'span' })).not.toBeInTheDocument()
  })

  it('fewer than three routes: the actual count and the provider warning, nothing padded', async () => {
    vi.mocked(planTrip).mockResolvedValue(fresh(planTwoRoutes))
    const user = await openPlanner()
    await planChicagoDetroit(user)
    expect(screen.getAllByRole('radio', { name: /^Route \d/ })).toHaveLength(2)
    const notes = document.querySelector('[data-note]')
    expect(notes).toHaveTextContent(/Only 2 distinct truck routes are available between these locations, not three\./)
    expect(notes).toHaveTextContent('Truck height, weight and hazardous-cargo restrictions are not checked on these routes.')
    expect(within(notes).getAllByRole('listitem').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByRole('status', { hidden: true, name: '' })).toHaveTextContent('2 routes found.')
    await user.click(screen.getByRole('button', { name: 'Compare' }))
    expect(within(await screen.findByRole('table')).getAllByRole('columnheader')).toHaveLength(3)
  })

  it('route details list each checkpoint with the backend level and reason messages', async () => {
    const user = await openPlanner()
    await planChicagoDetroit(user)
    await user.click(screen.getByRole('button', { name: 'View details for Route 3' }))
    await screen.findByRole('heading', { level: 1, name: 'Route 3 Details' })
    const checkpoint = planMixed.routes[2].checkpoints[1]
    const list = screen.getByRole('list', { name: /^Checkpoints for/ })
    await user.click(within(list).getByRole('button', { name: 'Details for Checkpoint 1', exact: true }))
    const item = within(list).getAllByRole('listitem')[1]
    expect(item).toHaveTextContent('Severe')
    for (const reason of checkpoint.risk.reasons) expect(item).toHaveTextContent(reason.message)
    expect(item).not.toHaveTextContent('[object Object]')
  })
})

describe('Checkpoint popup with a backend checkpoint', () => {
  it('shows the score, the level of each measure, the load rule and the reasons', () => {
    const checkpoint = planMixed.routes[2].checkpoints[1]
    render(<CheckpointPopup checkpoint={checkpoint} routeLabel="Route 3" timeZone="America/Chicago" onClose={() => {}} variant="sheet" />)
    const popup = screen.getByRole('region', { name: 'Checkpoint 1 · Route 3' })
    expect(popup).toHaveTextContent('Risk level · score 3 of 4')
    expect(popup).toHaveTextContent('By measure: Wind High → Severe · Rain High · Snow Low')
    expect(popup).toHaveTextContent('Load adjustment: rule 3, wind High → Severe')
    for (const reason of checkpoint.risk.reasons) expect(popup).toHaveTextContent(reason.message)
  })

  it('an Unavailable checkpoint shows no score, the missing measures and never Low', () => {
    const checkpoint = planNoWeather.routes[0].checkpoints[2]
    expect(checkpoint.risk.level).toBe('UNAVAILABLE')
    render(<CheckpointPopup checkpoint={checkpoint} routeLabel="Route 1" timeZone="UTC" onClose={() => {}} variant="sheet" />)
    const popup = screen.getByRole('region', { name: 'Checkpoint 2 · Route 1' })
    expect(popup).toHaveTextContent('Unavailable')
    expect(popup).not.toHaveTextContent('score')
    expect(popup).toHaveTextContent('By measure: Wind not available · Rain not available · Snow not available')
    expect(popup).not.toHaveTextContent(/\bLow\b/)
  })

  it('a partly known checkpoint shows the lower bound from the known measures, not as its risk', () => {
    const checkpoint = structuredClone(planPartial.routes[2].checkpoints.find((item) => item.risk.level === 'UNAVAILABLE'))
    checkpoint.risk.known_lower_bound = 'HIGH'
    render(<CheckpointPopup checkpoint={checkpoint} routeLabel="Route 3" timeZone="UTC" onClose={() => {}} variant="sheet" />)
    expect(screen.getByText('At least High from the measurements available.')).toBeInTheDocument()
    expect(screen.getAllByText('Unavailable').length).toBeGreaterThan(0)
  })
})
