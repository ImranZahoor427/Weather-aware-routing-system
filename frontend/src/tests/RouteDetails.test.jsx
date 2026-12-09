import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAP_IDS } from '../components/map/mapData'
import { ApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { planTrip, recalculateCheckpoints } from '../services/tripApi'
import { FakeMap, resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'
import { FAILED_CHECKPOINT_FIELDS, fakeSearch, planResult, recalculationResult } from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn(), recalculateCheckpoints: vi.fn() }))

const ROUTE_SET_ID = 'A'.repeat(32)
const originalMatchMedia = window.matchMedia

function setWide(wide) {
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: wide && query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

async function choose(user, label, query, option) {
  await user.type(screen.getByRole('combobox', { name: label }), query)
  await user.click(await screen.findByRole('option', { name: new RegExp(option) }))
}

async function planTripAndWait() {
  const user = userEvent.setup()
  renderApp('/plan')
  await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
  await choose(user, 'Origin', 'Chic', 'Chicago, IL')
  await choose(user, 'Destination', 'Detr', 'Detroit, MI')
  await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '40000')
  await user.click(screen.getByRole('button', { name: 'Find Routes' }))
  await screen.findByRole('heading', { level: 1, name: 'Route Options' })
  await screen.findAllByRole('button', { name: /^View details for Route \d$/ })
  await screen.findByRole('group', { name: 'Map legend' })
  return user
}

async function openDetails(user, routeLabel = 'Route 1') {
  await user.click(screen.getByRole('button', { name: `View details for ${routeLabel}` }))
  return screen.findByRole('heading', { level: 1, name: `${routeLabel} Details` })
}

const map = () => FakeMap.instances[0]
const lastData = (sourceId) => map().getSource(sourceId).setData.mock.calls.at(-1)[0]
const tile = (label) => screen.getByText(label, { selector: 'dt' }).closest('div')
const checkpointButton = (name) => screen.getByRole('button', { name: new RegExp(`^${name}(, selected)?$`) })

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('Route details and checkpoints', () => {
  beforeAll(() => import('../pages/TripPlannerPage'))

  beforeEach(() => {
    resetFakeMaps()
    setWide(true)
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset().mockResolvedValue(planResult())
    vi.mocked(recalculateCheckpoints).mockReset()
  })

  afterEach(() => {
    window.matchMedia = originalMatchMedia
  })

  it('route cards show arrival, checkpoint count, forecast coverage and a details action', async () => {
    await planTripAndWait()

    const cards = screen.getAllByRole('button', { name: /^View details for Route \d$/ })
    expect(cards).toHaveLength(3)
    expect(screen.getAllByText('13 / 13 weather forecasts available')).toHaveLength(3)
    expect(screen.queryByText(/Weather analysis pending/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Recommended/)).not.toBeInTheDocument()
    expect(screen.getAllByText('Est. arrival')).toHaveLength(3)
    const firstFacts = within(screen.getByRole('radio', { name: /^Route 1/ }).closest('label'))
    expect(firstFacts.getByText('13')).toBeInTheDocument()
    expect(screen.getAllByText('every 25 mi')).toHaveLength(3)
    expect(document.querySelector('[data-note]')).toHaveTextContent(
      'Note: Truck height, weight and hazardous-cargo restrictions are not checked on these routes.',
    )
    expect(screen.queryByText(/are estimates|guarantee|before travelling/)).not.toBeInTheDocument()
    await waitFor(() => expect(lastData(MAP_IDS.checkpointsSource).features).toHaveLength(13))
    expect(new Set(lastData(MAP_IDS.checkpointsSource).features.map((f) => f.properties.routeId))).toEqual(
      new Set(['route-1']),
    )
  })

  it('opens the details workspace with summary tiles and a checkpoint table', async () => {
    const user = await planTripAndWait()

    const heading = await openDetails(user, 'Route 2')

    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Back to Routes' })).toBeInTheDocument()
    expect(tile('Total Distance')).toHaveTextContent('292 mi')
    expect(tile('Estimated Travel Time')).toHaveTextContent('4 h 42 min')
    expect(tile('Estimated Arrival')).toHaveTextContent(/\d{1,2}:\d{2} [AP]M/)
    expect(tile('Total Checkpoints')).toHaveTextContent('13')
    expect(tile('Total Checkpoints')).toHaveTextContent('Every 25 mi')
    expect(screen.getByRole('combobox', { name: 'Route' })).toHaveValue('route-2')
    expect(screen.getByRole('radio', { name: '25 mi' })).toBeChecked()

    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      'Checkpoint',
      'Distance',
      'ETA',
      'Wind mph',
      'Rain in/hr',
      'Snow in/hr',
      'Risk',
      'Forecast status',
    ])
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(13)
    expect(within(rows[0]).getByRole('rowheader')).toHaveTextContent('Start')
    expect(within(rows[1]).getByText('25.0 mi')).toBeInTheDocument()
    expect(within(rows[12]).getByRole('rowheader')).toHaveTextContent('End')
    expect(within(rows[1]).getAllByRole('cell').map((cell) => cell.textContent).slice(2, 5)).toEqual(['11.5', '0.12', '0.00'])
    expect(within(rows[2]).getAllByRole('cell').map((cell) => cell.textContent).slice(2, 5)).toEqual(['13.0', '0.00', '<0.01'])
    expect(within(table).getAllByText('Available')).toHaveLength(13)
    expect(within(table).getAllByRole('img', { name: 'Overcast' })).toHaveLength(13)
    expect(screen.queryByRole('list', { name: /Checkpoints for/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Times are shown in .+ time\. Rain and snowfall are hourly averages\./)).toBeInTheDocument()
    expect(screen.queryByText(/are estimates|guarantee|before travelling/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fit route' })).toBeInTheDocument()
  })

  it('renders a timeline instead of the table on narrow screens', async () => {
    setWide(false)
    const user = await planTripAndWait()
    await openDetails(user)

    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Checkpoints for Route 1' })
    expect(within(list).getAllByRole('button', { pressed: false })).toHaveLength(13)
    expect(within(list).getAllByRole('button', { name: /^Details for / })).toHaveLength(13)
    expect(within(list).getByText('11.5 mph')).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: /^Origin/ })).toHaveAttribute('aria-pressed', 'false')

    await user.click(within(list).getByRole('button', { name: /^Checkpoint 3/ }))

    expect(within(list).getByRole('button', { name: /^Checkpoint 3/ })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('region', { name: 'Checkpoint 3 · Route 1' })).toBeInTheDocument()
  })

  it('selecting a row highlights the checkpoint on the map and opens one popup; close clears it', async () => {
    const user = await planTripAndWait()
    await openDetails(user)

    await user.click(checkpointButton('Checkpoint 2'))

    expect(checkpointButton('Checkpoint 2')).toHaveAttribute('aria-pressed', 'true')
    const popup = await screen.findByRole('region', { name: 'Checkpoint 2 · Route 1' })
    expect(within(popup).getByText(/50\.0 mi/)).toBeInTheDocument()
    expect(within(popup).getByText('Available')).toBeInTheDocument()
    expect(within(popup).getByText('13.0 mph')).toBeInTheDocument()
    expect(map().popups).toHaveLength(1)
    const highlighted = lastData(MAP_IDS.selectedCheckpointSource).features
    expect(highlighted).toHaveLength(1)
    expect(highlighted[0].properties.id).toBe('route-1-cp-2')

    await user.click(checkpointButton('Checkpoint 4'))
    expect(map().popups).toHaveLength(1)
    expect(await screen.findByRole('region', { name: 'Checkpoint 4 · Route 1' })).toBeInTheDocument()

    await user.click(within(screen.getByRole('region', { name: 'Checkpoint 4 · Route 1' })).getByRole('button', { name: 'Close checkpoint details' }))

    expect(screen.queryByRole('region', { name: /· Route 1$/ })).not.toBeInTheDocument()
    expect(map().popups).toHaveLength(0)
    expect(checkpointButton('Checkpoint 4')).toHaveAttribute('aria-pressed', 'false')
    expect(lastData(MAP_IDS.selectedCheckpointSource).features).toHaveLength(0)
  })

  it('selecting a checkpoint on the map selects its table row; Escape closes the popup', async () => {
    const user = await planTripAndWait()
    await openDetails(user)

    act(() =>
      map().fire('click', { features: [{ properties: { id: 'route-1-cp-5', routeId: 'route-1' } }] }, MAP_IDS.checkpointsHit),
    )

    expect(checkpointButton('Checkpoint 5')).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('region', { name: 'Checkpoint 5 · Route 1' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Checkpoint 5 · Route 1' })).not.toBeInTheDocument()
  })

  it('a checkpoint click on the map does not also select the route underneath', async () => {
    const user = await planTripAndWait()
    await openDetails(user)
    map().renderedFeatures = [{ properties: { id: 'route-1-cp-1' } }]

    act(() => map().fire('click', { features: [{ properties: { id: 'route-2' } }] }, MAP_IDS.routesHit))

    expect(screen.getByRole('heading', { level: 1, name: 'Route 1 Details' })).toBeInTheDocument()
  })

  it('can show every route’s checkpoints on the map; a checkpoint of another route switches to it', async () => {
    const user = await planTripAndWait()
    await openDetails(user)

    await user.click(screen.getByRole('checkbox', { name: 'Show checkpoints for all routes on the map' }))

    const features = lastData(MAP_IDS.checkpointsSource).features
    expect(new Set(features.map((f) => f.properties.routeId))).toEqual(new Set(['route-1', 'route-2', 'route-3']))
    expect(features.filter((f) => f.properties.selectedRoute).every((f) => f.properties.routeId === 'route-1')).toBe(true)

    act(() =>
      map().fire('click', { features: [{ properties: { id: 'route-3-cp-1', routeId: 'route-3' } }] }, MAP_IDS.checkpointsHit),
    )

    expect(await screen.findByRole('heading', { level: 1, name: 'Route 3 Details' })).toBeInTheDocument()
    expect(checkpointButton('Checkpoint 1')).toHaveAttribute('aria-pressed', 'true')
  })

  it('pans to a selected checkpoint only when it is out of view', async () => {
    const user = await planTripAndWait()
    await openDetails(user)
    const easeCalls = map().easeTo.mock.calls.length

    await user.click(checkpointButton('Checkpoint 1'))
    expect(map().easeTo.mock.calls.length).toBe(easeCalls)

    map().visibleBounds = { contains: () => false }
    await user.click(checkpointButton('Checkpoint 6'))
    const [options] = map().easeTo.mock.calls.at(-1)
    const checkpoint = lastData(MAP_IDS.selectedCheckpointSource).features[0]
    expect(options.center).toEqual(checkpoint.geometry.coordinates)
  })

  it('switches routes with the route selector', async () => {
    const user = await planTripAndWait()
    await openDetails(user)

    await user.selectOptions(screen.getByRole('combobox', { name: 'Route' }), 'route-3')

    expect(await screen.findByRole('heading', { level: 1, name: 'Route 3 Details' })).toBeInTheDocument()
    expect(tile('Total Distance')).toHaveTextContent('299 mi')
  })

  it('changes the interval through the backend, without a new route search, and clears the selection', async () => {
    const pending = deferred()
    vi.mocked(recalculateCheckpoints).mockReturnValue(pending.promise)
    const user = await planTripAndWait()
    await openDetails(user)
    await user.click(checkpointButton('Checkpoint 2'))

    await user.click(screen.getByRole('radio', { name: '10 mi' }))

    expect(recalculateCheckpoints).toHaveBeenCalledWith(ROUTE_SET_ID, 10, { signal: expect.any(AbortSignal) })
    expect(screen.getByText('Recalculating checkpoints and weather…')).toBeInTheDocument()
    expect(screen.getByRole('table').parentElement).toHaveAttribute('aria-busy', 'true')
    expect(screen.queryByRole('region', { name: /· Route 1$/ })).not.toBeInTheDocument()

    await act(async () => pending.resolve(recalculationResult(10)))

    expect(tile('Total Checkpoints')).toHaveTextContent('30')
    expect(tile('Total Checkpoints')).toHaveTextContent('Every 10 mi')
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(31)
    expect(screen.queryByText('Recalculating checkpoints and weather…')).not.toBeInTheDocument()
    expect(planTrip).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Back to Routes' }))
    expect(screen.getAllByText('every 10 mi')).toHaveLength(3)
    await waitFor(() => expect(screen.getByRole('button', { name: 'View details for Route 1' })).toHaveFocus())
    await user.click(screen.getByRole('button', { name: /Edit Trip/ }))
    expect(screen.getByRole('radio', { name: '10 mi' })).toBeChecked()
  })

  it('ignores a slower response to an earlier interval change', async () => {
    const first = deferred()
    const second = deferred()
    vi.mocked(recalculateCheckpoints).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const user = await planTripAndWait()
    await openDetails(user)

    await user.click(screen.getByRole('radio', { name: '10 mi' }))
    await user.click(screen.getByRole('radio', { name: '50 mi' }))
    expect(vi.mocked(recalculateCheckpoints).mock.calls[0][2].signal.aborted).toBe(true)

    await act(async () => second.resolve(recalculationResult(50)))
    await act(async () => first.resolve(recalculationResult(10)))

    expect(tile('Total Checkpoints')).toHaveTextContent('7')
    expect(screen.getByRole('radio', { name: '50 mi' })).toBeChecked()
  })

  it('offers a retry when recalculation fails, keeping the previous checkpoints', async () => {
    vi.mocked(recalculateCheckpoints)
      .mockRejectedValueOnce(new ApiError('Too many requests.', { code: 'RATE_LIMITED', requestId: 'req-1' }))
      .mockResolvedValueOnce(recalculationResult(50))
    const user = await planTripAndWait()
    await openDetails(user)

    await user.click(screen.getByRole('radio', { name: '50 mi' }))

    expect(await screen.findByText('Checkpoints could not be recalculated')).toBeInTheDocument()
    expect(tile('Total Checkpoints')).toHaveTextContent('13')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(tile('Total Checkpoints')).toHaveTextContent('7'))
    expect(recalculateCheckpoints).toHaveBeenCalledTimes(2)
  })

  it('explains expired route data and finds routes again with the same inputs', async () => {
    vi.mocked(recalculateCheckpoints).mockRejectedValue(
      new ApiError('The stored route data for this trip has expired.', { status: 410, code: 'ROUTE_DATA_EXPIRED' }),
    )
    const user = await planTripAndWait()
    await openDetails(user, 'Route 2')
    const firstPayload = vi.mocked(planTrip).mock.calls[0][0]

    await user.click(screen.getByRole('radio', { name: '10 mi' }))

    expect(await screen.findByText('Please recalculate your trip')).toBeInTheDocument()

    const replan = deferred()
    vi.mocked(planTrip).mockReturnValue(replan.promise)
    await user.click(screen.getByRole('button', { name: 'Find routes again' }))

    expect(
      screen.getByText('Finding available truck routes and retrieving weather forecasts along your routes…'),
    ).toBeInTheDocument()
    expect(planTrip).toHaveBeenCalledTimes(2)
    expect(vi.mocked(planTrip).mock.calls[1][0]).toEqual({ ...firstPayload, sampling_interval_miles: 10 })

    await act(async () => replan.resolve(planResult({ interval: 10 })))

    expect(await screen.findByRole('heading', { level: 1, name: 'Route 2 Details' })).toBeInTheDocument()
    expect(tile('Total Checkpoints')).toHaveTextContent('Every 10 mi')
    expect(screen.queryByText('Please recalculate your trip')).not.toBeInTheDocument()
  })

  it('treats a route set the server did not store as expired', async () => {
    vi.mocked(planTrip).mockResolvedValue(planResult({ routeSet: null }))
    const user = await planTripAndWait()
    await openDetails(user)

    await user.click(screen.getByRole('radio', { name: '50 mi' }))

    expect(await screen.findByText('Please recalculate your trip')).toBeInTheDocument()
    expect(recalculateCheckpoints).not.toHaveBeenCalled()
  })

  it('shows a route whose checkpoints failed without inventing any', async () => {
    const result = planResult({
      warnings: [{ code: 'CHECKPOINT_ANALYSIS_FAILED', message: 'x', details: { route_ids: ['route-2'] } }],
    })
    Object.assign(result.routes[1], FAILED_CHECKPOINT_FIELDS)
    vi.mocked(planTrip).mockResolvedValue(result)
    const user = await planTripAndWait()

    expect(screen.getByText(/Checkpoints could not be calculated for some routes/)).toBeInTheDocument()
    expect(within(screen.getByRole('radio', { name: /^Route 2/ }).closest('label')).getByText('Unavailable')).toBeInTheDocument()

    await openDetails(user, 'Route 2')

    expect(screen.getByText('Checkpoints could not be calculated for this route')).toBeInTheDocument()
    expect(screen.getByText(/does not match the provider's route distance/)).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(tile('Total Checkpoints')).toHaveTextContent('Unavailable')
    expect(lastData(MAP_IDS.checkpointsSource).features).toHaveLength(0)
  })

  it('renders server text in the popup as text, never as HTML', async () => {
    const result = planResult()
    result.routes[0].label = '<img src=x onerror=alert(1)>'
    vi.mocked(planTrip).mockResolvedValue(result)
    await planTripAndWait()

    act(() =>
      map().fire('click', { features: [{ properties: { id: 'route-1-cp-1', routeId: 'route-1' } }] }, MAP_IDS.checkpointsHit),
    )

    const popup = await screen.findByRole('region', { name: 'Checkpoint 1 · <img src=x onerror=alert(1)>' })
    expect(popup.querySelector('img')).toBeNull()
  })
})
