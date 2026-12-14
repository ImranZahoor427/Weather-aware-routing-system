import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { NO_ELIGIBLE_MESSAGE, NoTravelWarning, RecommendationBanner } from '../components/risk/RecommendationStatus'
import RiskBadge from '../components/risk/RiskBadge'
import RiskDistributionBar from '../components/risk/RiskDistributionBar'
import RouteComparison from '../components/routes/RouteComparison'
import TripAnalysisSummary from '../components/routes/TripAnalysisSummary'
import ForecastTimeline, { PLAYBACK_STEP_MS } from '../components/weather/ForecastTimeline'
import WeatherMapPanel from '../components/weather/WeatherMapPanel'
import { demoPlanTrip } from '../mocks/demoApi'
import { DEMO_SAMPLE } from '../mocks/demoSample'
import { readHeatmap, summarizeHour } from '../utils/heatmapData'
import { readRecommendation, routeRiskSummary } from '../utils/riskData'
import { planResult } from './tripFixtures'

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

afterEach(() => vi.useRealTimers())

const TZ = 'America/Chicago'

describe('risk presentation', () => {
  it('labels every level in words, separates Unavailable from Not evaluated, and never shows percentages', () => {
    const { container } = render(
      <div>
        {['LOW', 'MODERATE', 'HIGH', 'SEVERE', 'NO_TRAVEL', 'UNAVAILABLE'].map((level) => (
          <RiskBadge key={level} level={level} />
        ))}
        <RiskBadge notEvaluated />
      </div>,
    )
    for (const label of ['Low', 'Moderate', 'High', 'Severe', 'No Travel', 'Unavailable', 'Not evaluated']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    expect(container).not.toHaveTextContent('%')
  })

  it('describes the risk distribution in miles for screen readers', () => {
    const summary = routeRiskSummary(demo.mixed.routes[0])
    render(<RiskDistributionBar summary={summary} showLegend />)
    expect(screen.getByRole('img', { name: /^Risk distribution: Low \d+\.\d mi/ })).toBeInTheDocument()
  })

  it('reads the recommendation defensively', () => {
    const routes = demo.mixed.routes
    expect(readRecommendation(undefined, routes)).toEqual({ status: 'not_evaluated' })
    expect(readRecommendation({ route_id: 'route-99', status: 'recommended' }, routes)).toEqual({
      status: 'not_evaluated',
      inconsistent: true,
    })
    expect(readRecommendation(demo.mixed.recommendation, routes)).toMatchObject({
      status: 'recommended',
      routeId: demo.mixed.recommendation.route_id,
      decidingCriterion: demo.mixed.recommendation.deciding_criterion,
    })
    expect(readRecommendation(demo.severe.recommendation, demo.severe.routes).status).toBe('no_eligible_route')
    expect(routeRiskSummary(planResult().routes[0])).toBeNull()
  })
})

describe('recommendation states', () => {
  it('shows the backend recommendation and explanation', () => {
    const { routes, recommendation } = demo.mixed
    const recommended = routes.find((route) => route.id === recommendation.route_id)
    render(<RecommendationBanner recommendation={readRecommendation(recommendation, routes)} routes={routes} />)
    expect(screen.getByRole('heading', { name: new RegExp(`Recommended route: ${recommended.label}`) })).toBeInTheDocument()
    expect(screen.getByText(recommendation.explanation)).toBeInTheDocument()
    expect(screen.queryByText(/safe route|safest/i)).not.toBeInTheDocument()
  })

  it('collapsible recommendation starts compact and expands to show the explanation', async () => {
    const user = userEvent.setup()
    const { routes, recommendation } = demo.mixed
    const recommended = routes.find((route) => route.id === recommendation.route_id)
    const onViewRoute = vi.fn()
    render(
      <RecommendationBanner
        collapsible
        recommendation={readRecommendation(recommendation, routes)}
        routes={routes}
        onViewRoute={onViewRoute}
      />,
    )
    const heading = screen.getByRole('heading', { name: new RegExp(`Recommended route: ${recommended.label}`) })
    const toggle = within(heading).getByRole('button')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText(recommendation.explanation)).not.toBeVisible()
    expect(screen.queryByRole('button', { name: 'View route details' })).not.toBeInTheDocument()

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(recommendation.explanation)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'View route details' }))
    expect(onViewRoute).toHaveBeenCalledWith(recommended.id)

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows the exact no-eligible-route message with reasons and next steps', async () => {
    const user = userEvent.setup()
    const onChangeDeparture = vi.fn()
    const { routes, recommendation } = demo.severe
    render(
      <RecommendationBanner
        recommendation={readRecommendation(recommendation, routes)}
        routes={routes}
        onCompare={vi.fn()}
        onChangeDeparture={onChangeDeparture}
      />,
    )
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(NO_ELIGIBLE_MESSAGE)
    expect(NO_ELIGIBLE_MESSAGE).toBe(
      'No route can currently be recommended based on the available weather and risk information.',
    )
    expect(within(alert).getAllByRole('listitem')).toHaveLength(3)
    await user.click(within(alert).getByRole('button', { name: 'Change departure time' }))
    expect(onChangeDeparture).toHaveBeenCalled()
  })

  it('says risk is not evaluated when the backend sent none', () => {
    const { routes } = planResult()
    render(<RecommendationBanner recommendation={readRecommendation(undefined, routes)} routes={routes} />)
    expect(screen.getByRole('heading', { name: 'Weather risk not evaluated yet' })).toBeInTheDocument()
  })

  it('warns about No Travel checkpoints and can open one', async () => {
    const user = userEvent.setup()
    const onReviewRoute = vi.fn()
    const { routes } = demo.severe
    render(<NoTravelWarning routes={routes} timeZone={TZ} onReviewRoute={onReviewRoute} />)
    const affected = routes.find((route) => route.risk_summary.no_travel_checkpoint_count > 0)
    expect(screen.getByText(new RegExp(affected.label))).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: /Review/ })[0])
    expect(onReviewRoute).toHaveBeenCalledWith(affected.id, expect.stringContaining(affected.id))
  })
})

describe('route comparison', () => {
  it('compares the backend values and highlights the deciding criterion', () => {
    const { routes, recommendation } = demo.mixed
    render(
      <RouteComparison
        routes={routes}
        recommendation={readRecommendation(recommendation, routes)}
        timeZone={TZ}
        onViewDetails={vi.fn()}
        onSelectRoute={vi.fn()}
        selectedRouteId="route-1"
      />,
    )
    const table = screen.getByRole('table')
    expect(within(table).getAllByRole('columnheader').slice(1).map((th) => th.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Route 1')]),
    )
    const deciding = within(table).getByText('Deciding criterion').closest('tr')
    expect(deciding).toHaveTextContent('Severe miles')
    expect(within(table).getByText('Recommended')).toBeInTheDocument()
    expect(within(table).getAllByText('Not recommended').length).toBeGreaterThan(0)
  })

  it('shows Not evaluated instead of inventing risk values', () => {
    const { routes } = planResult()
    render(
      <RouteComparison
        routes={routes}
        recommendation={readRecommendation(undefined, routes)}
        timeZone={TZ}
        onViewDetails={vi.fn()}
        onSelectRoute={vi.fn()}
        selectedRouteId="route-1"
      />,
    )
    expect(screen.getAllByText('Not evaluated').length).toBeGreaterThanOrEqual(routes.length * 4)
    expect(screen.queryByText('Recommended')).not.toBeInTheDocument()
    expect(screen.queryByText('Deciding criterion')).not.toBeInTheDocument()
  })
})

describe('trip analysis summary', () => {
  const props = (response) => ({
    trip: {
      origin: DEMO_SAMPLE.origin,
      destination: DEMO_SAMPLE.destination,
      departureInstantMs: DEMO_SAMPLE.departureMs,
      timeZone: TZ,
      loadWeightLbs: 42_000,
      samplingIntervalMiles: 25,
    },
    routes: response.routes,
    recommendation: readRecommendation(response.recommendation, response.routes),
    timeZone: TZ,
    onViewDetails: vi.fn(),
    onCompare: vi.fn(),
    onPlanAnother: vi.fn(),
    onChangeDeparture: vi.fn(),
    onEditTrip: vi.fn(),
    onRetryWeather: vi.fn(),
    onReviewRoute: vi.fn(),
    onSelectRoute: vi.fn(),
  })

  it('summarises the recommended route and why it was chosen', () => {
    render(<TripAnalysisSummary {...props(demo.mixed)} />)
    expect(screen.getByRole('heading', { name: /Recommended route:/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Why this route' })).toBeInTheDocument()
    expect(screen.getByText(/at a glance$/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /download|save|share/i })).not.toBeInTheDocument()
  })

  it('recommends nothing when no route is eligible', () => {
    render(<TripAnalysisSummary {...props(demo.severe)} />)
    expect(screen.getByRole('alert')).toHaveTextContent(NO_ELIGIBLE_MESSAGE)
    expect(screen.queryByRole('heading', { name: 'Why this route' })).not.toBeInTheDocument()
    expect(screen.queryByText(/at a glance$/)).not.toBeInTheDocument()
  })

  it('recommends nothing when risk is not evaluated', () => {
    render(<TripAnalysisSummary {...props(planResult())} />)
    expect(screen.getByRole('heading', { name: 'Weather risk not evaluated yet' })).toBeInTheDocument()
    expect(screen.queryByText('Recommended')).not.toBeInTheDocument()
  })
})

function Timeline({ initialHour = 0, maxHour = 48, onHour = () => {} }) {
  const [hour, setHour] = useState(initialHour)
  const [playing, setPlaying] = useState(false)
  return (
    <ForecastTimeline
      hour={hour}
      onHourChange={(next) => {
        onHour(next)
        setHour(next)
      }}
      playing={playing}
      onPlayingChange={setPlaying}
      referenceMs={Date.UTC(2026, 11, 8, 12)}
      timeZone="UTC"
      maxHour={maxHour}
    />
  )
}

describe('forecast timeline', () => {
  it('steps, resets and labels the forecast hour', async () => {
    const user = userEvent.setup()
    render(<Timeline />)
    const slider = screen.getByRole('slider', { name: 'Forecast hour' })
    expect(slider).toHaveAttribute('max', '48')
    expect(screen.getByRole('button', { name: 'Previous hour' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Next hour' }))
    await user.click(screen.getByRole('button', { name: 'Next hour' }))
    expect(slider).toHaveValue('2')
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringMatching(/^2 hours ahead, .*2:00 PM UTC/))
    await user.click(screen.getByRole('button', { name: 'Reset to hour 0' }))
    expect(slider).toHaveValue('0')
  })

  it('plays one hour per step and stops at the last hour', async () => {
    vi.useFakeTimers()
    const onHour = vi.fn()
    render(<Timeline initialHour={45} maxHour={48} onHour={onHour} />)
    act(() => screen.getByRole('button', { name: 'Play' }).click())
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveAttribute('aria-pressed', 'true')
    for (let step = 0; step < 5; step += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(PLAYBACK_STEP_MS)
      })
    }
    expect(onHour.mock.calls.map(([hour]) => hour)).toEqual([46, 47, 48])
    expect(screen.getByRole('slider', { name: 'Forecast hour' })).toHaveValue('48')
    expect(screen.getByRole('button', { name: 'Play' })).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('weather map panel', () => {
  const panelProps = {
    mode: 'risk',
    onModeChange: vi.fn(),
    visible: true,
    onVisibleChange: vi.fn(),
    opacity: 0.55,
    onOpacityChange: vi.fn(),
    hour: 0,
    onHourChange: vi.fn(),
    playing: false,
    onPlayingChange: vi.fn(),
    timeZone: TZ,
  }

  it('says the weather forecast is not available and disables its controls', () => {
    render(<WeatherMapPanel {...panelProps} heatmap={null} />)
    expect(screen.getByRole('heading', { name: 'Weather forecast not available' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Wind speed' })).toBeDisabled()
    expect(screen.getByRole('slider', { name: 'Forecast hour' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled()
  })

  it('offers the four layers and summarises the chosen hour', async () => {
    const user = userEvent.setup()
    const onModeChange = vi.fn()
    const heatmap = readHeatmap(demo.mixed.heatmap)
    render(<WeatherMapPanel {...panelProps} heatmap={heatmap} onModeChange={onModeChange} />)
    for (const name of ['Wind', 'Rain', 'Snow', 'Combined risk']) {
      expect(screen.getByRole('radio', { name: new RegExp(name) })).toBeEnabled()
    }
    expect(screen.getByRole('heading', { name: 'Weather Risk Overview' })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: /^Wind/ }))
    expect(onModeChange).toHaveBeenCalledWith('wind')
  })

  it('treats a malformed corridor forecast as not available', () => {
    expect(readHeatmap(null)).toBeNull()
    expect(readHeatmap({ reference_time: 'nope', points: [], layers: {} })).toBeNull()
    expect(
      readHeatmap({
        reference_time: '2026-12-08T12:00:00Z',
        points: [[-87.6, 41.8], [-88, 41]],
        layers: { wind_speed_mph: { values: [[10]] } },
      }),
    ).toBeNull()
    const data = readHeatmap({
      reference_time: '2026-12-08T12:00:00Z',
      points: [[-87.6, 41.8], [-88, 41]],
      layers: { risk: { values: [[0, null], [4, 2]] } },
    })
    expect(data.maxHour).toBe(1)
    expect(summarizeHour(data.layers.risk[0], 'levels')).toMatchObject({ missing: 1, counts: { LOW: 1 } })
    expect(summarizeHour(data.layers.risk[1], 'levels').counts).toMatchObject({ NO_TRAVEL: 1, HIGH: 1 })
  })
})
