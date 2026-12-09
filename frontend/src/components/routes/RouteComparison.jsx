import { Award, ChevronRight, Info } from 'lucide-react'
import { routeColor } from '../../constants/routeColors'
import { formatEtaParts } from '../../utils/dateTime'
import { formatMiles } from '../../utils/formatDistance'
import { formatDuration } from '../../utils/formatDuration'
import { coverageText } from '../../utils/formatWeather'
import {
  assessedRiskMiles,
  averageRiskDisplay,
  formatRiskMiles,
  ineligibilityText,
  RANKING_CRITERIA,
  routeRiskSummary,
} from '../../utils/riskData'
import RiskBadge from '../risk/RiskBadge'
import RiskDistributionBar from '../risk/RiskDistributionBar'

function Missing({ text = 'Not evaluated' }) {
  return <span className="text-xs font-normal text-muted">{text}</span>
}

function standing(route, recommendation, summary) {
  if (!summary) return <RiskBadge notEvaluated size="xs" />
  if (recommendation.status === 'recommended' && recommendation.routeId === route.id) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-xs font-semibold text-green-800 ring-1 ring-green-600/25 ring-inset">
        <Award className="size-3.5" aria-hidden="true" />
        Recommended
      </span>
    )
  }
  if (!summary.eligible) return <span className="text-xs font-semibold text-red-800">Not recommended</span>
  const rank = recommendation.ranking?.indexOf(route.id) ?? -1
  return <span className="text-xs font-medium text-slate-700">{rank >= 0 ? `Ranked ${rank + 1} of ${recommendation.ranking.length} eligible` : 'Eligible'}</span>
}

export default function RouteComparison({ routes, recommendation, timeZone, onViewDetails, onSelectRoute, selectedRouteId }) {
  const summaries = Object.fromEntries(routes.map((route) => [route.id, routeRiskSummary(route)]))
  const evaluated = Object.values(summaries).some(Boolean)
  const decidingCriterion = recommendation.status === 'recommended' ? recommendation.decidingCriterion : null
  const deciding = decidingCriterion === 'only_eligible' ? 'eligibility' : decidingCriterion

  const rows = [
    { id: 'distance', label: 'Total distance', render: (route) => formatMiles(route.distance_miles) },
    { id: 'duration', label: 'Est. travel time', ranking: 4, render: (route) => formatDuration(route.duration_seconds) },
    {
      id: 'arrival',
      label: 'Est. arrival',
      render: (route) => {
        const arrival = formatEtaParts(route.estimated_arrival_time ?? route.arrival_time, timeZone)
        return arrival ? (
          <>
            {arrival.time} <span className="text-xs font-normal text-muted">{arrival.zone}</span>
            <span className="block text-xs font-normal text-muted">{arrival.date}</span>
          </>
        ) : (
          '—'
        )
      },
    },
    {
      id: 'checkpoints',
      label: 'Checkpoints',
      render: (route) =>
        route.checkpoint_analysis_status === 'complete' ? (
          <>
            {route.checkpoint_count}
            <span className="block text-xs font-normal text-muted">every {route.sampling_interval_miles} mi</span>
          </>
        ) : (
          <Missing text="Unavailable" />
        ),
    },
    {
      id: 'coverage',
      label: 'Forecast coverage',
      render: (route) => (route.weather_coverage ? coverageText(route.weather_coverage) : <Missing text="Not available" />),
    },
    {
      id: 'risk_coverage',
      label: 'Risk coverage (distance)',
      render: (route) => {
        const summary = summaries[route.id]
        if (!summary) return <Missing />
        if (!(summary.unassessedMiles > 0)) return summary.assessedMiles !== null ? 'Full route' : <Missing text="Not available" />
        return (
          <span className="text-amber-900">
            {formatRiskMiles(summary.assessedMiles) ?? '—'}
            <span className="block text-xs font-normal">
              of {formatRiskMiles(summary.totalDistanceMiles) ?? '—'}
              {summary.riskCoveragePercent !== null && ` (${summary.riskCoveragePercent.toFixed(1)} %)`}
            </span>
          </span>
        )
      },
    },
    { id: 'severe_miles', label: 'Severe miles', ranking: 1, render: (route) => assessedRiskMiles(summaries[route.id], 'SEVERE') ?? <Missing text={summaries[route.id] ? 'Not assessed' : undefined} /> },
    { id: 'high_miles', label: 'High miles', ranking: 2, render: (route) => assessedRiskMiles(summaries[route.id], 'HIGH') ?? <Missing text={summaries[route.id] ? 'Not assessed' : undefined} /> },
    {
      id: 'average_risk',
      label: 'Average risk (0–4)',
      ranking: 3,
      render: (route) => {
        const average = averageRiskDisplay(summaries[route.id])
        if (!average) return <Missing />
        return average.partial ? (
          <>
            {average.value}
            <span className="block text-xs font-normal text-muted">assessed part only</span>
          </>
        ) : (
          average.value
        )
      },
    },
    {
      id: 'no_travel',
      label: 'No Travel conditions',
      render: (route) => {
        const summary = summaries[route.id]
        if (!summary) return <Missing />
        const miles = summary.riskMiles.NO_TRAVEL ?? 0
        const count = summary.noTravelCheckpointCount ?? 0
        return miles > 0 || count > 0 ? (
          <span className="text-red-800">
            {formatRiskMiles(miles)}
            {count > 0 && <span className="block text-xs font-normal">{count} checkpoint{count === 1 ? '' : 's'}</span>}
          </span>
        ) : (
          'None'
        )
      },
    },
    {
      id: 'max_risk',
      label: 'Highest checkpoint risk',
      render: (route) => <RiskBadge level={summaries[route.id]?.maxRisk} notEvaluated={!summaries[route.id]} size="xs" />,
    },
    {
      id: 'eligibility',
      label: 'Eligibility',
      render: (route) => {
        const summary = summaries[route.id]
        if (!summary) return <Missing />
        return summary.eligible ? (
          'Eligible'
        ) : (
          <span className="text-xs font-semibold text-red-800">{summary.ineligibilityReasons.map(ineligibilityText).join(', ')}</span>
        )
      },
    },
    { id: 'status', label: 'Recommendation', render: (route) => standing(route, recommendation, summaries[route.id]) },
    {
      id: 'distribution',
      label: 'Risk distribution',
      render: (route) =>
        summaries[route.id] ? <RiskDistributionBar summary={summaries[route.id]} showLegend className="min-w-36" /> : <Missing />,
    },
  ]

  return (
    <section aria-labelledby="compare-heading" className="flex flex-col gap-3">
      <h2 id="compare-heading" className="sr-only">
        Route comparison
      </h2>
      <div className="relative overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[34rem] border-separate border-spacing-0 text-sm">
          <caption className="sr-only">
            Comparison of {routes.length} routes. Ranking rows are marked 1 to 4 in the order the recommendation uses.
          </caption>
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 border-b border-line bg-surface-2 px-3 py-2.5 text-left text-xs font-medium text-muted">
                Metric
              </th>
              {routes.map((route) => {
                const recommended = recommendation.status === 'recommended' && recommendation.routeId === route.id
                return (
                  <th
                    key={route.id}
                    scope="col"
                    className={`border-b border-line px-3 py-2.5 text-left align-top ${recommended ? 'bg-green-50' : 'bg-surface-2'}`}
                  >
                    <span className="flex items-center gap-2">
                      <span className={`h-1.5 w-5 shrink-0 rounded-full ${routeColor(route.index).swatchClass}`} aria-hidden="true" />
                      <span className="font-semibold text-ink">{route.label}</span>
                      {route.id === selectedRouteId && <span className="sr-only">(selected)</span>}
                    </span>
                    {route.option?.label && <span className="mt-0.5 block text-xs font-normal text-muted">{route.option.label}</span>}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const highlight = deciding && row.id === deciding
              return (
                <tr key={row.id} className={highlight ? 'bg-primary/5' : undefined}>
                  <th
                    scope="row"
                    className={`sticky left-0 z-10 border-b border-line px-3 py-2 text-left text-xs font-medium whitespace-nowrap ${
                      highlight ? 'bg-blue-50 text-ink shadow-[inset_3px_0_0_var(--color-primary)]' : 'bg-surface text-slate-700'
                    }`}
                  >
                    {row.ranking && (
                      <span
                        className="mr-1.5 inline-flex size-4.5 items-center justify-center rounded-full bg-navy text-[0.625rem] font-bold text-white"
                        aria-label={`Ranking criterion ${row.ranking}:`}
                      >
                        {row.ranking}
                      </span>
                    )}
                    {row.label}
                    {highlight && <span className="block text-[0.6875rem] font-semibold text-primary">Deciding criterion</span>}
                  </th>
                  {routes.map((route) => {
                    const recommended = recommendation.status === 'recommended' && recommendation.routeId === route.id
                    return (
                      <td
                        key={route.id}
                        className={`border-b border-line px-3 py-2 align-top font-semibold text-ink tabular-nums ${recommended ? 'bg-green-50/60' : ''}`}
                      >
                        {row.render(route)}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
            <tr>
              <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-2.5 text-left text-xs font-medium text-slate-700">
                Actions
              </th>
              {routes.map((route) => (
                <td key={route.id} className="px-3 py-2.5">
                  <div className="flex flex-col items-start gap-1">
                    <button
                      type="button"
                      onClick={() => onViewDetails(route.id)}
                      aria-label={`View details for ${route.label}`}
                      className="inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary sm:min-h-8"
                    >
                      View details
                      <ChevronRight className="size-4" aria-hidden="true" />
                    </button>
                    {route.id !== selectedRouteId && (
                      <button
                        type="button"
                        onClick={() => onSelectRoute(route.id)}
                        aria-label={`Show ${route.label} on the map`}
                        className="inline-flex min-h-11 items-center rounded-md text-xs font-medium text-slate-700 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-primary sm:min-h-7"
                      >
                        Show on map
                      </button>
                    )}
                  </div>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {recommendation.status === 'recommended' && recommendation.explanation && (
        <p className="rounded-xl border border-green-600/30 bg-green-50 p-3 text-sm wrap-break-word text-slate-800">
          <span className="font-semibold text-ink">Why: </span>
          {recommendation.explanation}
        </p>
      )}
      <div className="flex gap-2 text-xs text-muted">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        <p>
          {evaluated ? (
            <>
              Routes with No Travel conditions or incomplete forecasts are not recommended. The other routes are ranked by{' '}
              {RANKING_CRITERIA.map((criterion, index) => `${index + 1}. ${criterion.label.toLowerCase()}`).join(', ')}.
            </>
          ) : (
            'Risk values are not evaluated yet, so the risk rows show "Not evaluated" and no route is ranked or recommended.'
          )}
        </p>
      </div>
    </section>
  )
}
