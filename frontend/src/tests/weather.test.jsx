import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import CheckpointPopup from '../components/map/CheckpointPopup'
import CheckpointTimeline from '../components/routes/CheckpointTimeline'
import WeatherIcon from '../components/weather/WeatherIcon'
import WeatherSummary from '../components/weather/WeatherSummary'
import WeatherWarning from '../components/weather/WeatherWarning'
import { searchLocations } from '../services/geocodingApi'
import { planTrip, recalculateCheckpoints } from '../services/tripApi'
import {
  coverageText,
  formatRate,
  formatRateValue,
  formatWind,
  formatWindValue,
  weatherReason,
  weatherStatusText,
} from '../utils/formatWeather'
import { resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'
import {
  allProviderErrors,
  fakeSearch,
  lastOutsideRange,
  planResult,
  recalculationResult,
  testCheckpointFields,
  testWeather,
} from './tripFixtures'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn(), recalculateCheckpoints: vi.fn() }))

const ROUTE_SET_ID = 'A'.repeat(32)
const ETA = '2026-12-10T14:30:00Z'

function route(weatherMode, { miles = 100, seconds = 7200 } = {}) {
  return { id: 'route-1', label: 'Route 1', ...testCheckpointFields('route-1', miles, seconds, 25, weatherMode) }
}

describe('weather formatting', () => {
  it('never shows a missing value as zero', () => {
    for (const missing of [null, undefined, Number.NaN, Infinity, '12']) {
      expect(formatWind(missing)).toBeNull()
      expect(formatRate(missing)).toBeNull()
      expect(formatWindValue(missing)).toBeNull()
      expect(formatRateValue(missing)).toBeNull()
    }
    expect(formatWind(0)).toBe('0.0 mph')
    expect(formatRate(0)).toBe('0.00 in/hr')
  })

  it('keeps light precipitation visible instead of rounding it to zero', () => {
    expect(formatRate(0.003)).toBe('<0.01 in/hr')
    expect(formatRateValue(0.003)).toBe('<0.01')
    expect(formatRate(0.005)).toBe('0.01 in/hr')
    expect(formatRate(0.181102)).toBe('0.18 in/hr')
    expect(formatWind(24.96)).toBe('25.0 mph')
  })

  it('labels statuses and reasons; unknown statuses are never available', () => {
    expect(weatherStatusText('available')).toBe('Available')
    expect(weatherStatusText('outside_forecast_range')).toBe('Outside forecast range')
    expect(weatherStatusText('something_new')).toBe('Unavailable')
    expect(weatherReason(testWeather(0, ETA))).toBeNull()
    expect(weatherReason(testWeather(0, ETA, 'outside'))).toBe('The arrival time is beyond the available forecast.')
    expect(weatherReason(testWeather(0, ETA, 'partial'))).toBe('The forecast has no value for snowfall.')
    expect(weatherReason(testWeather(0, ETA, 'provider_error'))).toBe('The weather service took too long to respond.')
    expect(coverageText({ fully_evaluated: 34, total_checkpoints: 38 })).toBe('34 / 38')
  })
})

const savedMatchMedia = window.matchMedia
const matchMediaWide = (wide) =>
  vi.fn().mockImplementation((query) => ({
    matches: wide && query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))

describe('weather components', () => {
  afterEach(() => {
    window.matchMedia = savedMatchMedia
  })

  it('uses a neutral icon with a text label when the condition is unknown', () => {
    render(
      <>
        <WeatherIcon condition={{ group: 'snow', description: 'Slight snowfall' }} />
        <WeatherIcon condition={{ group: 'not-a-group', description: 'Odd' }} />
        <WeatherIcon condition={null} />
      </>,
    )
    expect(screen.getByRole('img', { name: 'Slight snowfall' })).toHaveClass('lucide-cloud-snow')
    expect(screen.getByRole('img', { name: 'Odd' })).toHaveClass('lucide-circle-question-mark')
    expect(screen.getByRole('img', { name: 'Condition not available' })).toBeInTheDocument()
  })

  it('summarizes maximums and coverage; incomplete coverage is labelled as observed', () => {
    const { rerender } = render(<WeatherSummary route={route(() => 'available')} />)
    const metric = (label) => screen.getByText(label, { selector: 'dt span' }).closest('div')
    expect(metric('Max Wind')).toHaveTextContent('16.0 mph')
    expect(metric('Max Wind')).toHaveTextContent('at Destination')
    expect(metric('Max Rain')).toHaveTextContent('0.12 in/hr')
    expect(metric('Max Snowfall')).toHaveTextContent('<0.01 in/hr')
    expect(metric('Forecast Coverage')).toHaveTextContent('5 / 5 checkpoints')

    rerender(<WeatherSummary route={route(lastOutsideRange(2))} />)
    expect(metric('Max Wind (observed)')).toHaveTextContent('13.0 mph')
    expect(metric('Max Wind (observed)')).toHaveTextContent('Highest of 3 checkpoints with data')
    expect(metric('Forecast Coverage')).toHaveTextContent('3 / 5 checkpoints')
    expect(metric('Forecast Coverage')).toHaveTextContent('60% fully forecast')
  })

  it('explains partial coverage beyond the forecast range and offers to change the departure', async () => {
    const user = userEvent.setup()
    const onChangeDeparture = vi.fn()
    render(
      <WeatherWarning
        routes={[route(lastOutsideRange(2))]}
        horizonEnd="2026-12-23T09:00:00Z"
        timeZone="UTC"
        onRetry={vi.fn()}
        onChangeDeparture={onChangeDeparture}
      />,
    )
    const warning = screen.getByRole('region', { name: 'Weather forecasts are incomplete for this route' })
    expect(warning).toHaveTextContent(
      'Weather forecasts are available for 3 of 5 checkpoints. Some route conditions could not be evaluated.',
    )
    expect(warning).toHaveTextContent(
      'Weather forecasts are not available for the entire trip at the selected departure time',
    )
    expect(within(warning).queryByRole('button', { name: /Retry weather/ })).not.toBeInTheDocument()
    await user.click(within(warning).getByRole('button', { name: 'Change departure time' }))
    expect(onChangeDeparture).toHaveBeenCalledTimes(1)
  })

  it('offers Retry Weather for provider failures and renders nothing when weather is complete', async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    const { rerender } = render(<WeatherWarning routes={[route(allProviderErrors)]} timeZone="UTC" onRetry={onRetry} />)
    const warning = screen.getByRole('region', { name: 'Weather forecasts are not available for this route' })
    expect(warning).toHaveTextContent('The weather service could not be reached for 5 checkpoints.')
    await user.click(within(warning).getByRole('button', { name: 'Retry weather' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    rerender(<WeatherWarning routes={[route(() => 'available')]} timeZone="UTC" onRetry={onRetry} />)
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })

  it('popup (1024 px and wider) shows three metric cards, the condition, the hourly interval and the attribution', () => {
    window.matchMedia = matchMediaWide(true)
    const checkpoint = route(() => 'available').checkpoints[1]
    render(<CheckpointPopup checkpoint={checkpoint} routeLabel="Route 1" timeZone="UTC" onClose={vi.fn()} />)
    const popup = screen.getByRole('region', { name: 'Checkpoint 1 · Route 1' })
    expect(within(popup).getByText('11.5 mph')).toBeInTheDocument()
    expect(within(popup).getByText('0.12 in/hr')).toBeInTheDocument()
    expect(within(popup).getByText('0.00 in/hr')).toBeInTheDocument()
    expect(within(popup).getByText('Overcast')).toBeInTheDocument()
    expect(within(popup).getByText(/Rain and snow: hourly averages, \d{1,2}:\d{2} [AP]M–/)).toBeInTheDocument()
    expect(within(popup).getByText(/after departure/)).toBeInTheDocument()
    expect(within(popup).getByRole('link', { name: /Weather data by Open-Meteo\.com/ })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    )
    expect(popup).toHaveTextContent(/Risk\s*Not evaluated/)
    expect(popup).not.toHaveTextContent(/safe|recommend/i)
  })

  it('popup below 1024 px is compact: values as rows, rates labelled as hourly averages', () => {
    window.matchMedia = matchMediaWide(false)
    const checkpoint = route(() => 'available').checkpoints[2]
    render(<CheckpointPopup checkpoint={checkpoint} routeLabel="Route 1" timeZone="UTC" onClose={vi.fn()} />)
    const popup = screen.getByRole('region', { name: 'Checkpoint 2 · Route 1' })
    const value = (label) => within(popup).getByText(label, { selector: 'dt' }).nextElementSibling
    expect(value('Wind')).toHaveTextContent('13.0 mph')
    expect(value('Rain, hourly avg')).toHaveTextContent('0.00 in/hr')
    expect(value('Snow, hourly avg')).toHaveTextContent('<0.01 in/hr')
    expect(within(popup).getByRole('img', { name: 'Overcast' })).toBeInTheDocument()
    expect(within(popup).getByText('Available')).toBeInTheDocument()
    expect(within(popup).getByRole('link', { name: /Weather data by Open-Meteo\.com/ })).toBeInTheDocument()
  })

  it('popup shows missing values as unavailable, never as zero', () => {
    for (const wide of [true, false]) {
      window.matchMedia = matchMediaWide(wide)
      const checkpoint = route(lastOutsideRange(1)).checkpoints.at(-1)
      const { unmount } = render(
        <CheckpointPopup checkpoint={checkpoint} routeLabel="Route 1" timeZone="UTC" onClose={vi.fn()} />,
      )
      const popup = screen.getByRole('region', { name: 'Destination · Route 1' })
      expect(within(popup).getAllByText(/^not available$/i)).toHaveLength(3)
      expect(popup).not.toHaveTextContent(/\d (mph|in\/hr)/)
      expect(within(popup).getByText('Outside forecast range')).toBeInTheDocument()
      expect(within(popup).getByText('The arrival time is beyond the available forecast.')).toBeInTheDocument()
      unmount()
    }
  })

  it('timeline rows expand forecast details with a separate button', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(
      <CheckpointTimeline
        checkpoints={route(() => 'available').checkpoints}
        selectedId={null}
        onSelect={onSelect}
        timeZone="UTC"
        routeLabel="Route 1"
      />,
    )
    const toggle = screen.getByRole('button', { name: 'Details for Checkpoint 1' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const details = document.getElementById(toggle.getAttribute('aria-controls'))
    expect(details).toHaveTextContent('Interpolated between hours')
    expect(details).toHaveTextContent('Overcast')
    expect(onSelect).not.toHaveBeenCalled()
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })
})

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
  return user
}

function deferred() {
  let resolve
  const promise = new Promise((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('weather in the planner', () => {
  const originalMatchMedia = window.matchMedia
  beforeAll(() => import('../pages/TripPlannerPage'))

  beforeEach(() => {
    resetFakeMaps()
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query.includes('min-width'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    vi.mocked(searchLocations).mockReset().mockImplementation(fakeSearch)
    vi.mocked(planTrip).mockReset()
    vi.mocked(recalculateCheckpoints).mockReset()
  })

  afterEach(() => {
    window.matchMedia = originalMatchMedia
  })

  it('shows partial coverage on the cards and returns to the form to change the departure, inputs kept', async () => {
    vi.mocked(planTrip).mockResolvedValue(planResult({ weatherMode: lastOutsideRange(4) }))
    const user = await planTripAndWait()

    expect(screen.getAllByText('9 / 13 forecasts available')).toHaveLength(3)
    expect(screen.getAllByText('4 checkpoints require additional weather data')).toHaveLength(3)
    const warning = screen.getByRole('region', { name: 'Weather forecasts are incomplete for some routes' })
    expect(within(warning).getByText('Route 1: forecasts for 9 of 13 checkpoints')).toBeInTheDocument()
    expect(screen.queryByText(/Recommended/)).not.toBeInTheDocument()

    await user.click(within(warning).getByRole('button', { name: 'Change departure time' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })).toBeInTheDocument()
    await waitFor(() => expect(document.getElementById('departure-date')).toHaveFocus())
    expect(screen.getByRole('combobox', { name: 'Origin' })).toHaveValue('Chicago, IL, United States')
    expect(screen.getByRole('textbox', { name: 'Load Weight (lbs)' })).toHaveValue('40000')
  })

  it('retries weather through the stored route set, without a new route search', async () => {
    vi.mocked(planTrip).mockResolvedValue(planResult({ weatherMode: allProviderErrors }))
    const pending = deferred()
    vi.mocked(recalculateCheckpoints).mockReturnValue(pending.promise)
    const user = await planTripAndWait()

    const warning = screen.getByRole('region', { name: 'Weather forecasts are not available for these routes' })
    expect(screen.getAllByText('0 / 13 forecasts available')).toHaveLength(3)
    await user.click(within(warning).getByRole('button', { name: 'Retry weather' }))

    expect(recalculateCheckpoints).toHaveBeenCalledWith(ROUTE_SET_ID, 25, { signal: expect.any(AbortSignal) })
    expect(screen.getByText('Retrieving weather forecasts along your routes…')).toBeInTheDocument()

    await act(async () => pending.resolve(recalculationResult(25)))

    expect(screen.getAllByText('13 / 13 weather forecasts available')).toHaveLength(3)
    expect(screen.queryByRole('region', { name: /Weather forecasts are/ })).not.toBeInTheDocument()
    expect(planTrip).toHaveBeenCalledTimes(1)
  })

  it('shows the weather summary and a per-route warning in the details workspace', async () => {
    vi.mocked(planTrip).mockResolvedValue(planResult({ weatherMode: lastOutsideRange(2) }))
    const user = await planTripAndWait()
    await user.click(screen.getByRole('button', { name: 'View details for Route 1' }))
    await screen.findByRole('heading', { level: 1, name: 'Route 1 Details' })

    expect(screen.getByRole('heading', { name: 'Weather at checkpoint arrival times' })).toBeInTheDocument()
    expect(screen.getByText('11 / 13 checkpoints')).toBeInTheDocument()
    const warning = screen.getByRole('region', { name: 'Weather forecasts are incomplete for this route' })
    expect(warning).toHaveTextContent('Weather forecasts are available for 11 of 13 checkpoints.')
    const table = screen.getByRole('table')
    expect(within(table).getAllByText('Outside forecast range')).toHaveLength(2)
    const lastRow = within(table).getAllByRole('row').at(-1)
    expect(within(lastRow).getAllByText('—')).toHaveLength(3)
    expect(screen.getAllByRole('link', { name: /Weather data by Open-Meteo\.com/ }).length).toBeGreaterThan(0)
  })
})
