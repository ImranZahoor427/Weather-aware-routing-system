import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAP_IDS } from '../components/map/mapData'
import { getRiskLevel } from '../constants/riskLevels'
import { ALL_NO_TRAVEL_MESSAGE } from '../components/risk/RecommendationStatus'
import { NO_TRAVEL_ROUTE_TEXT } from '../components/risk/NoTravelRouteNotice'
import { ApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { fetchCorridorForecast, planTrip, recalculateCheckpoints } from '../services/tripApi'
import { noTravelCauses } from '../utils/riskData'
import forecastMixed from './fixtures/forecast-mixed.json'
import planAllNoTravel from './fixtures/plan-all-no-travel.json'
import planMixed from './fixtures/plan-mixed.json'
import planOneSafe from './fixtures/plan-one-safe-two-no-travel.json'
import planPartial from './fixtures/plan-partial.json'
import planSingle from './fixtures/plan-single-route-low-and-no-travel.json'
import { FakeMap, resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'
import { fakeSearch } from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn(), recalculateCheckpoints: vi.fn(), fetchCorridorForecast: vi.fn() }))

function fresh(response) {
  const copy = structuredClone(response)
  if (copy.route_set) copy.route_set.expires_at = new Date(Date.now() + 20 * 60_000).toISOString()
  const now = new Date().toISOString()
  for (const route of copy.routes ?? []) for (const checkpoint of route.checkpoints ?? []) if (checkpoint.weather?.fetched_at) checkpoint.weather.fetched_at = now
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

async function planWith(response) {
  vi.mocked(planTrip).mockResolvedValue(fresh(response))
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

const card = (label) => screen.getByRole('radio', { name: new RegExp(`^${label}`) }).closest('label')
const tabs = () => within(screen.getByRole('navigation', { name: 'Trip results views' }))
const map = () => FakeMap.instances[0]
const lastData = (source) => map().getSource(source).setData.mock.calls.at(-1)[0]
const drawnRouteIds = () => lastData(MAP_IDS.routesSource).features.map((feature) => feature.properties.id)
const recommendedBadges = () => screen.queryAllByText('Recommended', { selector: 'span' })

describe('No Travel routes stay visible and are never recommended', () => {
  beforeEach(() => {
    resetFakeMaps()
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset()
    vi.mocked(recalculateCheckpoints).mockReset()
    vi.mocked(fetchCorridorForecast).mockReset().mockResolvedValue(current(forecastMixed))
  })

  it('1. a Low route and a No Travel route: both drawn, only the Low one recommended', async () => {
    await planWith(planMixed)
    await waitFor(() => expect(drawnRouteIds()).toEqual(['route-1', 'route-2', 'route-3']))
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
    expect(card('Route 2')).toHaveTextContent(NO_TRAVEL_ROUTE_TEXT)
    expect(recommendedBadges()).toHaveLength(1)
    expect(within(card('Route 2')).queryByText('Recommended')).not.toBeInTheDocument()
  })

  it('2. one recommended route and two No Travel routes: three cards, three map lines, one recommendation', async () => {
    await planWith(planOneSafe)
    await waitFor(() => expect(drawnRouteIds()).toEqual(['route-1', 'route-2', 'route-3']))
    expect(screen.getAllByRole('radio', { name: /^Route \d/ })).toHaveLength(3)
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
    for (const label of ['Route 2', 'Route 3']) {
      expect(card(label)).toHaveTextContent(NO_TRAVEL_ROUTE_TEXT)
      expect(card(label)).toHaveTextContent('Not recommended: No Travel conditions')
    }
    expect(card('Route 3')).toHaveTextContent(noTravelCauses(planOneSafe.routes[2])[0].text)
  })

  it('3. every route No Travel: all drawn and inspectable, the all-routes warning, no recommendation', async () => {
    const { user } = await planWith(planAllNoTravel)
    await waitFor(() => expect(drawnRouteIds()).toEqual(['route-1', 'route-2', 'route-3']))
    const banner = screen.getByRole('heading', { name: 'No recommended route' }).closest('section')
    expect(banner).toHaveTextContent(ALL_NO_TRAVEL_MESSAGE)
    expect(banner).toHaveTextContent('Try a different departure time and recalculate the trip.')
    expect(within(banner).getByRole('button', { name: 'Change departure time' })).toBeInTheDocument()
    expect(recommendedBadges()).toHaveLength(0)
    expect(screen.queryByRole('heading', { name: /^Recommended route/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'View details for Route 3' }))
    await screen.findByRole('heading', { level: 1, name: 'Route 3 Details' })
    expect(screen.getByText(NO_TRAVEL_ROUTE_TEXT)).toBeInTheDocument()
  })

  it('4 and 5. a single available route with Low and No Travel segments: each segment keeps its own level', async () => {
    await planWith(planSingle)
    await waitFor(() => expect(drawnRouteIds()).toEqual(['route-1']))
    const levels = lastData(MAP_IDS.riskSegmentsSource).features.map((feature) => feature.properties.level)
    expect(levels).toEqual(planSingle.routes[0].risk_segments.map((segment) => segment.level))
    expect(levels).toContain('LOW')
    expect(levels).toContain('NO_TRAVEL')
    const colours = new Set(lastData(MAP_IDS.riskSegmentsSource).features.map((feature) => feature.properties.color))
    expect(colours).toEqual(new Set([getRiskLevel('LOW').hex, getRiskLevel('NO_TRAVEL').hex]))
    expect(getRiskLevel('NO_TRAVEL').hex).toBe('#7f1d1d')
    expect(screen.getByRole('heading', { name: 'No recommended route' })).toBeInTheDocument()
    expect(card('Route 1')).toHaveTextContent(NO_TRAVEL_ROUTE_TEXT)
    const checkpoints = lastData(MAP_IDS.checkpointsSource).features
    const flagged = checkpoints.filter((feature) => feature.properties.noTravel).map((feature) => feature.properties.id)
    const expected = planSingle.routes[0].checkpoints.filter((cp) => cp.risk.level === 'NO_TRAVEL').map((cp) => cp.id)
    expect(flagged).toEqual(expected)
    expect(flagged.length).toBeLessThan(checkpoints.length)
  })

  it('6. incomplete weather is not shown as No Travel', async () => {
    await planWith(planPartial)
    expect(card('Route 3')).toHaveTextContent('Not recommended: Incomplete weather forecasts')
    expect(card('Route 3')).not.toHaveTextContent(NO_TRAVEL_ROUTE_TEXT)
    expect(screen.queryByRole('heading', { name: 'No recommended route' })).not.toBeInTheDocument()
    expect(lastData(MAP_IDS.checkpointsSource).features.some((feature) => feature.properties.noTravel)).toBe(false)
  })

  it('7 and 8. selecting a No Travel route inspects it without recommending it; its checkpoints show the reasons', async () => {
    const { user } = await planWith(planMixed)
    await user.click(screen.getByRole('radio', { name: /^Route 2/ }))
    expect(screen.getByRole('radio', { name: /^Route 2/ })).toBeChecked()
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
    await waitFor(() =>
      expect(lastData(MAP_IDS.riskSegmentsSource).features.every((feature) => feature.properties.routeId === 'route-2')).toBe(true),
    )
    expect(lastData(MAP_IDS.riskSegmentsSource).features.some((feature) => feature.properties.level === 'NO_TRAVEL')).toBe(true)

    await user.click(screen.getByRole('button', { name: 'View details for Route 2' }))
    await screen.findByRole('heading', { level: 1, name: 'Route 2 Details' })
    const notice = screen.getByText(NO_TRAVEL_ROUTE_TEXT).closest('[data-no-travel-notice]')
    const loadRule = planMixed.routes[1].checkpoints.find((cp) => cp.risk.level === 'NO_TRAVEL').risk.load_adjustment
    expect(notice).toHaveTextContent(loadRule.description)
    expect(screen.queryByText('This is the recommended route.')).not.toBeInTheDocument()

    const checkpoint = planMixed.routes[1].checkpoints.find((cp) => cp.risk.level === 'NO_TRAVEL')
    const list = screen.getByRole('list', { name: /^Checkpoints for/ })
    await user.click(within(list).getByRole('button', { name: `Details for Checkpoint ${checkpoint.index}`, exact: true }))
    const item = within(list).getAllByRole('listitem')[checkpoint.index]
    expect(item).toHaveTextContent('No Travel')
    for (const reason of checkpoint.risk.reasons) expect(item).toHaveTextContent(reason.message)
  })

  it('9. route comparison lists every route, with No Travel routes marked not recommended', async () => {
    const { user } = await planWith(planOneSafe)
    await user.click(tabs().getByRole('button', { name: 'Compare' }))
    const table = await screen.findByRole('table')
    expect(within(table).getAllByRole('columnheader')).toHaveLength(4)
    expect(within(table).getAllByText('Not recommended')).toHaveLength(2)
  })

  it('10 and 11. the weather map covers No Travel routes; the slider never changes the recommendation or calls the API', async () => {
    const { user } = await planWith(planMixed)
    await user.click(tabs().getByRole('button', { name: 'Weather Map' }))
    await screen.findByRole('heading', { level: 1, name: 'Weather Map' })
    const slider = screen.getByRole('slider', { name: 'Forecast hour' })
    await waitFor(() => expect(slider).toBeEnabled())
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
    expect(forecastMixed.corridor.route_ids).toContain('route-2')
    expect(drawnRouteIds()).toContain('route-2')
    fireEvent.change(slider, { target: { value: '30' } })
    await waitFor(() => expect(slider).toHaveValue('30'))
    expect(fetchCorridorForecast).toHaveBeenCalledTimes(1)
    expect(planTrip).toHaveBeenCalledTimes(1)
    await user.click(tabs().getByRole('button', { name: 'Routes' }))
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
  })

  it('12. the legend explains No Travel checkpoints and the layers menu can hide and show a No Travel route', async () => {
    const { user } = await planWith(planMixed)
    await user.click(screen.getByRole('radio', { name: /^Route 2/ }))
    const legend = await screen.findByRole('group', { name: 'Map legend' })
    expect(within(legend).getByText('No Travel checkpoint')).toBeInTheDocument()
    expect(within(legend).getByText('No Travel')).toBeInTheDocument()
    expect(map().getLayer(MAP_IDS.checkpointsNoTravel)).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Layers' }))
    const layers = screen.getByRole('group', { name: 'Map layers' })
    await user.click(within(layers).getByRole('checkbox', { name: 'Route 2' }))
    await waitFor(() => expect(drawnRouteIds()).toEqual(['route-1', 'route-3']))
    await user.click(within(layers).getByRole('checkbox', { name: 'Route 2' }))
    await waitFor(() => expect(drawnRouteIds()).toEqual(['route-1', 'route-2', 'route-3']))
  })

  it('13. a refresh keeps the No Travel routes, the selection and the warning without new requests', async () => {
    const { user, view } = await planWith(planOneSafe)
    await user.click(screen.getByRole('radio', { name: /^Route 3/ }))
    act(() => window.dispatchEvent(new Event('pagehide')))
    view.unmount()
    resetFakeMaps()
    vi.mocked(planTrip).mockClear()
    renderApp('/plan')
    await screen.findByRole('heading', { level: 1, name: 'Route Options' })
    expect(planTrip).not.toHaveBeenCalled()
    expect(screen.getAllByRole('radio', { name: /^Route \d/ })).toHaveLength(3)
    expect(screen.getByRole('radio', { name: /^Route 3/ })).toBeChecked()
    expect(card('Route 3')).toHaveTextContent(NO_TRAVEL_ROUTE_TEXT)
    await waitFor(() => expect(drawnRouteIds()).toEqual(['route-1', 'route-2', 'route-3']))
    expect(screen.getByRole('heading', { name: /^Recommended route: Route 1/ })).toBeInTheDocument()
  })

  it('14. a routing failure shows an error and no invented routes', async () => {
    vi.mocked(planTrip).mockRejectedValue(
      new ApiError('The route service returned data that could not be used.', { code: 'INVALID_UPSTREAM_RESPONSE', status: 502 }),
    )
    const user = userEvent.setup()
    renderApp('/plan')
    await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
    await choose(user, 'Origin', 'Chic', 'Chicago, IL')
    await choose(user, 'Destination', 'Detr', 'Detroit, MI')
    await user.type(screen.getByRole('textbox', { name: 'Load Weight (lbs)' }), '42000')
    await user.click(screen.getByRole('button', { name: 'Find Routes' }))
    await screen.findByRole('alert')
    expect(screen.queryAllByRole('radio', { name: /^Route \d/ })).toHaveLength(0)
    expect(screen.queryByText(NO_TRAVEL_ROUTE_TEXT)).not.toBeInTheDocument()
  })
})
