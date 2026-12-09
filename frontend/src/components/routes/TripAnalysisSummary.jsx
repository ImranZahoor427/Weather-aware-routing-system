import { CalendarClock, Clock, Columns3, Gauge, MapPinned, PlusCircle, Route as RouteIcon, ShieldAlert, TriangleAlert } from 'lucide-react'
import { routeColor } from '../../constants/routeColors'
import { formatEtaParts } from '../../utils/dateTime'
import { formatMiles } from '../../utils/formatDistance'
import { formatDuration } from '../../utils/formatDuration'
import { coverageText } from '../../utils/formatWeather'
import {
  DECIDING_TEXT,
  formatAverageRisk,
  formatRiskMiles,
  ineligibilityText,
  RANKING_CRITERIA,
  routeRiskSummary,
} from '../../utils/riskData'
import Button from '../common/Button'
import StatTile from '../common/StatTile'
import { NoTravelWarning, RecommendationBanner } from '../risk/RecommendationStatus'
import RiskDistributionBar from '../risk/RiskDistributionBar'
import TripSummary from '../trip/TripSummary'
import WeatherWarning from '../weather/WeatherWarning'

const CRITERION_VALUE = {
  severe_miles: (route, summary) => formatRiskMiles(summary?.riskMiles.SEVERE),
  high_miles: (route, summary) => formatRiskMiles(summary?.riskMiles.HIGH),
  average_risk: (route, summary) => formatAverageRisk(summary?.averageRisk),
  duration: (route) => formatDuration(route.duration_seconds),
}

function RankingExplanation({ routes, recommendation }) {
  const byId = Object.fromEntries(routes.map((route) => [route.id, route]))
  const ranked = recommendation.ranking.map((id) => byId[id]).filter(Boolean)
  const ineligible = routes.filter((route) => routeRiskSummary(route) && !routeRiskSummary(route).eligible)
  return (
    <section aria-labelledby="why-heading" className="rounded-xl border border-line bg-surface p-4">
      <h2 id="why-heading" className="text-base font-semibold text-ink">
        Why this route
      </h2>
      <p className="mt-1 text-sm text-slate-700">
        Routes are compared in this order; the first criterion where they differ decides.
        {recommendation.decidingCriterion && (
          <>
            {' '}
            Here: <span className="font-semibold text-ink">{DECIDING_TEXT[recommendation.decidingCriterion]}</span>.
          </>
        )}
      </p>
      <div className="relative mt-3 overflow-x-auto">
        <table className="w-full min-w-[22rem] text-sm">
          <caption className="sr-only">Ranking criteria for the eligible routes, best first</caption>
          <thead>
            <tr className="text-left text-xs text-muted">
              <th scope="col" className="py-1.5 pr-3 font-medium">Criterion</th>
              {ranked.map((route, index) => (
                <th key={route.id} scope="col" className="px-2 py-1.5 font-medium">
                  <span className="flex items-center gap-1.5 text-ink">
                    <span className={`h-1.5 w-4 rounded-full ${routeColor(route.index).swatchClass}`} aria-hidden="true" />
                    {index + 1}. {route.label}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {RANKING_CRITERIA.map((criterion, index) => {
              const deciding = criterion.id === recommendation.decidingCriterion
              return (
                <tr key={criterion.id} className={deciding ? 'bg-primary/5' : undefined}>
                  <th
                    scope="row"
                    className={`border-t border-line py-1.5 pr-3 text-left text-xs font-medium ${deciding ? 'text-primary' : 'text-slate-700'}`}
                  >
                    {index + 1}. {criterion.label}
                    {deciding && <span className="sr-only"> (deciding criterion)</span>}
                  </th>
                  {ranked.map((route) => (
                    <td key={route.id} className={`border-t border-line px-2 py-1.5 tabular-nums ${deciding ? 'font-semibold text-ink' : 'text-slate-700'}`}>
                      {CRITERION_VALUE[criterion.id](route, routeRiskSummary(route)) ?? '—'}
                    </td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {ineligible.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-line pt-3 text-sm text-slate-700">
          {ineligible.map((route) => (
            <li key={route.id}>
              <span className="font-semibold text-ink">{route.label}</span> is not recommended:{' '}
              {routeRiskSummary(route).ineligibilityReasons.map(ineligibilityText).join(', ').toLowerCase()}.
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default function TripAnalysisSummary({
  trip,
  routes,
  recommendation,
  timeZone,
  forecastHorizonEnd,
  onViewDetails,
  onCompare,
  onPlanAnother,
  onChangeDeparture,
  onEditTrip,
  onRetryWeather,
  onReviewRoute,
  onSelectRoute,
  weatherBusy,
}) {
  const recommended = recommendation.status === 'recommended' ? routes.find((route) => route.id === recommendation.routeId) : null
  const summary = recommended ? routeRiskSummary(recommended) : null
  const arrival = recommended ? formatEtaParts(recommended.estimated_arrival_time ?? recommended.arrival_time, timeZone) : null

  return (
    <div className="flex flex-col gap-4">
      <RecommendationBanner
        recommendation={recommendation}
        routes={routes}
        onCompare={onCompare}
        onReviewCheckpoints={onReviewRoute}
        onChangeDeparture={onChangeDeparture}
        onEditTrip={onEditTrip}
      />

      {recommended && summary && (
        <section aria-labelledby="recommended-facts-heading" className="@container flex flex-col gap-2.5">
          <h2 id="recommended-facts-heading" className="text-base font-semibold text-ink">
            {recommended.label} at a glance
          </h2>
          <dl className="grid grid-cols-2 gap-2.5 @3xl:grid-cols-4">
            <StatTile icon={RouteIcon} label="Total distance" value={formatMiles(recommended.distance_miles)} />
            <StatTile icon={Clock} label="Est. travel time" value={formatDuration(recommended.duration_seconds)} />
            <StatTile
              icon={CalendarClock}
              label="Est. arrival"
              value={arrival ? `${arrival.time} ${arrival.zone}` : '—'}
              detail={arrival?.date}
            />
            <StatTile
              icon={MapPinned}
              label="Checkpoints"
              value={String(recommended.checkpoint_count ?? '—')}
              detail={recommended.weather_coverage ? `${coverageText(recommended.weather_coverage)} forecast` : undefined}
            />
            <StatTile icon={Gauge} label="Average risk (0–4)" value={formatAverageRisk(summary.averageRisk) ?? '—'} />
            <StatTile icon={ShieldAlert} label="Severe miles" value={formatRiskMiles(summary.riskMiles.SEVERE) ?? '—'} />
            <StatTile icon={TriangleAlert} label="High miles" value={formatRiskMiles(summary.riskMiles.HIGH) ?? '—'} />
            <StatTile
              icon={Gauge}
              label="Assessed distance"
              value={formatRiskMiles(summary.assessedMiles) ?? '—'}
              detail={summary.totalDistanceMiles !== null ? `of ${formatRiskMiles(summary.totalDistanceMiles)}` : undefined}
            />
          </dl>
          <div className="rounded-xl border border-line bg-surface p-4">
            <h3 className="text-sm font-semibold text-ink">Risk distribution along {recommended.label}</h3>
            <RiskDistributionBar summary={summary} showLegend className="mt-2" />
          </div>
        </section>
      )}

      {recommendation.status === 'recommended' && <RankingExplanation routes={routes} recommendation={recommendation} />}

      <NoTravelWarning
        routes={routes}
        timeZone={timeZone}
        onReviewRoute={onReviewRoute}
        onChooseRoute={onSelectRoute}
        alternativeRouteId={recommended?.id}
        onChangeDeparture={onChangeDeparture}
      />
      <WeatherWarning
        routes={routes}
        horizonEnd={forecastHorizonEnd}
        timeZone={timeZone}
        onRetry={onRetryWeather}
        onChangeDeparture={onChangeDeparture}
        busy={weatherBusy}
      />

      <TripSummary trip={trip} />

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onViewDetails(recommended?.id ?? routes[0]?.id)} disabled={routes.length === 0}>
          <MapPinned className="size-4" aria-hidden="true" />
          View route details
        </Button>
        <Button variant="outline" onClick={onCompare}>
          <Columns3 className="size-4" aria-hidden="true" />
          Compare routes
        </Button>
        <Button variant="outline" onClick={onPlanAnother}>
          <PlusCircle className="size-4" aria-hidden="true" />
          Plan another trip
        </Button>
      </div>
    </div>
  )
}
