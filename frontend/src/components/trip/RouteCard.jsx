import { Award, Ban, CalendarClock, ChevronRight, CircleCheck, Clock, CloudSun, MapPinned, Route as RouteIcon, ShieldAlert } from 'lucide-react'
import { routeColor } from '../../constants/routeColors'
import { formatEtaParts } from '../../utils/dateTime'
import { formatMiles } from '../../utils/formatDistance'
import { formatDuration } from '../../utils/formatDuration'
import { assessedRiskMiles, averageRiskDisplay, ineligibilityText, riskCoverageText, routeRiskSummary } from '../../utils/riskData'
import NoTravelRouteNotice from '../risk/NoTravelRouteNotice'
import RiskBadge from '../risk/RiskBadge'
import RiskDistributionBar from '../risk/RiskDistributionBar'

function WeatherCoverage({ coverage }) {
  if (!coverage || !coverage.total_checkpoints) {
    return <span className="font-medium text-slate-700">Not available</span>
  }
  const { fully_evaluated: full, total_checkpoints: total } = coverage
  if (full === total) {
    return (
      <span className="font-medium text-ink tabular-nums">
        {full} / {total} weather forecasts available
      </span>
    )
  }
  const missing = total - full
  return (
    <>
      <span className="font-medium text-ink tabular-nums">
        {full} / {total} forecasts available
      </span>
      <span className="block text-slate-700">
        {missing} checkpoint{missing === 1 ? ' requires' : 's require'} additional weather data
      </span>
    </>
  )
}

function RiskFacts({ route }) {
  const summary = routeRiskSummary(route)
  if (!summary) {
    return (
      <div className="col-span-2 flex items-center justify-between gap-3 border-t border-line pt-2.5">
        <dt className="flex items-center gap-1 text-xs text-muted">
          <ShieldAlert className="size-3.5" aria-hidden="true" />
          Weather risk
        </dt>
        <dd>
          <RiskBadge notEvaluated />
        </dd>
      </div>
    )
  }
  const average = averageRiskDisplay(summary)
  const coverage = riskCoverageText(summary)
  return (
    <div className="col-span-2 border-t border-line pt-2.5">
      <dt className="sr-only">Weather risk</dt>
      <dd>
        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            ['Avg risk (0–4)', average?.value, average?.partial ? 'assessed part' : null],
            ['Severe', assessedRiskMiles(summary, 'SEVERE')],
            ['High', assessedRiskMiles(summary, 'HIGH')],
          ].map(([label, value, note]) => (
            <div key={label} className="rounded-lg bg-surface-2 px-1.5 py-1.5">
              <span className="block text-[0.6875rem] leading-tight text-muted">{label}</span>
              <span className="block text-sm font-semibold text-ink tabular-nums">{value ?? '—'}</span>
              {note && <span className="block text-[0.6875rem] leading-tight text-muted">{note}</span>}
            </div>
          ))}
        </div>
        <RiskDistributionBar summary={summary} className="mt-2.5" />
        {coverage && <p className="mt-1.5 text-xs text-slate-700">{coverage}</p>}
        <NoTravelRouteNotice route={route} compact className="mt-2" />
        {!summary.eligible && (
          <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-red-800">
            <Ban className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            Not recommended: {summary.ineligibilityReasons.map(ineligibilityText).join(', ') || 'see details'}
          </p>
        )}
        {summary.eligible && summary.maxRisk && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted">
            Highest checkpoint risk <RiskBadge level={summary.maxRisk} size="xs" />
          </p>
        )}
      </dd>
    </div>
  )
}

export default function RouteCard({ route, name, selected, onSelect, onViewDetails, timeZone, recommended = false }) {
  const color = routeColor(route.index)
  const arrival = formatEtaParts(route.estimated_arrival_time ?? route.arrival_time, timeZone)
  const analyzed = route.checkpoint_analysis_status === 'complete'
  return (
    <div
      className={`rounded-xl border bg-surface transition-colors has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-primary ${
        selected ? `border-2 ${color.borderClass} bg-primary/5 shadow-sm` : 'border-line hover:border-slate-300'
      }`}
    >
      <label className={`group relative block cursor-pointer ${selected ? 'p-3.75 pb-3' : 'p-4 pb-3'}`}>
        <input
          type="radio"
          name={name}
          value={route.id}
          checked={selected}
          onChange={() => onSelect(route.id)}
          className="sr-only"
          aria-describedby={`${route.id}-facts`}
        />
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2.5">
            <span className={`h-1.5 w-6 shrink-0 rounded-full ${color.swatchClass}`} aria-hidden="true" />
            <span className="font-semibold text-ink">{route.label}</span>
            <span className="sr-only">({color.name} line on the map)</span>
          </span>
          {recommended && (
            <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-xs font-semibold text-green-800 ring-1 ring-green-600/25 ring-inset">
              <Award className="size-3.5" aria-hidden="true" />
              Recommended
            </span>
          )}
          {selected ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
              <CircleCheck className="size-4" aria-hidden="true" />
              Selected
            </span>
          ) : (
            <span className="text-xs text-muted group-hover:text-ink">Select</span>
          )}
        </div>
        {route.option?.label && (
          <p className="mt-1 pl-8.5 text-xs text-muted">
            <span className="sr-only">Generated as: </span>
            {route.option.label}
          </p>
        )}
        <dl id={`${route.id}-facts`} className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 text-sm">
          <div>
            <dt className="flex items-center gap-1 text-xs text-muted">
              <RouteIcon className="size-3.5" aria-hidden="true" />
              Distance
            </dt>
            <dd className="mt-0.5 font-semibold text-ink tabular-nums">{formatMiles(route.distance_miles)}</dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 text-xs text-muted">
              <Clock className="size-3.5" aria-hidden="true" />
              Est. travel time
            </dt>
            <dd className="mt-0.5 font-semibold text-ink tabular-nums">{formatDuration(route.duration_seconds)}</dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 text-xs text-muted">
              <CalendarClock className="size-3.5" aria-hidden="true" />
              Est. arrival
            </dt>
            <dd className="mt-0.5 font-semibold text-ink tabular-nums">
              {arrival ? (
                <>
                  {arrival.time} <span className="text-xs font-normal text-muted">{arrival.zone}</span>
                  <span className="block text-xs font-normal text-muted">{arrival.date}</span>
                </>
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 text-xs text-muted">
              <MapPinned className="size-3.5" aria-hidden="true" />
              Checkpoints
            </dt>
            <dd className="mt-0.5 font-semibold text-ink tabular-nums">
              {analyzed ? (
                <>
                  {route.checkpoint_count}
                  <span className="block text-xs font-normal text-muted">every {route.sampling_interval_miles} mi</span>
                </>
              ) : (
                <span className="font-normal text-slate-700">Unavailable</span>
              )}
            </dd>
          </div>
          <div className="col-span-2 flex items-start justify-between gap-3 border-t border-line pt-2.5">
            <dt className="flex items-center gap-1 text-xs text-muted">
              <CloudSun className="size-3.5" aria-hidden="true" />
              Weather
            </dt>
            <dd className="text-right text-xs">
              <WeatherCoverage coverage={route.weather_coverage} />
            </dd>
          </div>
          <RiskFacts route={route} />
        </dl>
      </label>
      <div className={selected ? 'px-3.75 pb-3.75' : 'px-4 pb-4'}>
        <button
          type="button"
          id={`${route.id}-details-button`}
          onClick={() => onViewDetails(route.id)}
          aria-label={`View details for ${route.label}`}
          className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-primary hover:bg-app focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:min-h-10"
        >
          View details
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
