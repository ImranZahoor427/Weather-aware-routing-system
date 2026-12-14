import { Award, Ban, CalendarClock, ChevronDown, Columns3, ListChecks, OctagonX, Pencil, ShieldQuestion } from 'lucide-react'
import { useId, useState } from 'react'
import { formatEtaParts } from '../../utils/dateTime'
import { formatCheckpointMiles } from '../../utils/formatDistance'
import { formatRate, formatWind } from '../../utils/formatWeather'
import {
  checkpointRisk,
  DECIDING_TEXT,
  ineligibilityText,
  NO_RECOMMENDATION_TEXT,
  noTravelCheckpoints,
  noTravelReasons,
  routeRiskSummary,
} from '../../utils/riskData'
import Button from '../common/Button'
import { checkpointName } from '../routes/checkpointLabels'

export const NO_ELIGIBLE_MESSAGE =
  'No route can currently be recommended based on the available weather and risk information.'
export const ALL_NO_TRAVEL_MESSAGE = 'Hazardous weather conditions affect all available routes.'

function RecommendedRouteBanner({ recommendation, route, Heading, onViewRoute, collapsible }) {
  const [open, setOpen] = useState(!collapsible)
  const bodyId = useId()

  const title = (
    <>
      Recommended route: {route.label}
      {route.option?.label && <span className="font-normal text-slate-700"> · {route.option.label}</span>}
    </>
  )
  const body = (
    <>
      {recommendation.explanation && <p className="mt-1 wrap-break-word">{recommendation.explanation}</p>}
      {recommendation.decidingCriterion && (
        <p className="mt-2 text-xs text-slate-700">
          Decided by:{' '}
          <span className="rounded-full bg-white px-2 py-0.5 font-semibold text-green-800 ring-1 ring-green-600/25">
            {DECIDING_TEXT[recommendation.decidingCriterion] ?? recommendation.decidingCriterion}
          </span>
        </p>
      )}
      {onViewRoute && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => onViewRoute(route.id)}>
            View route details
          </Button>
        </div>
      )}
    </>
  )

  if (!collapsible) {
    return (
      <section
        aria-labelledby="recommendation-heading"
        className="flex gap-3 rounded-xl border border-green-600/30 bg-green-50 p-4 text-sm text-slate-800"
      >
        <Award className="mt-0.5 size-5 shrink-0 text-green-700" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <Heading id="recommendation-heading" className="text-base font-semibold text-ink">
            {title}
          </Heading>
          {body}
        </div>
      </section>
    )
  }

  return (
    <section
      aria-labelledby="recommendation-heading"
      className="rounded-xl border border-green-600/30 bg-green-50 text-sm text-slate-800"
    >
      <Heading id="recommendation-heading" className="text-base font-semibold text-ink">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-11 w-full items-center gap-3 rounded-xl px-4 py-2.5 text-left hover:bg-green-100/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          <Award className="size-5 shrink-0 text-green-700" aria-hidden="true" />
          <span className="min-w-0 flex-1">{title}</span>
          <ChevronDown
            className={`size-5 shrink-0 text-slate-600 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
      </Heading>
      <div id={bodyId} hidden={!open} className="pr-4 pb-4 pl-12">
        {body}
      </div>
    </section>
  )
}

export function RecommendationBanner({
  recommendation,
  routes,
  headingLevel: Heading = 'h2',
  collapsible = false,
  onViewRoute,
  onCompare,
  onReviewCheckpoints,
  onChangeDeparture,
  onEditTrip,
}) {
  if (recommendation.status === 'recommended') {
    const route = routes.find((item) => item.id === recommendation.routeId)
    return (
      <RecommendedRouteBanner
        recommendation={recommendation}
        route={route}
        Heading={Heading}
        onViewRoute={onViewRoute}
        collapsible={collapsible}
      />
    )
  }

  if (recommendation.status === 'no_eligible_route') {
    const affected = routes.find((route) => routeRiskSummary(route)?.ineligibilityReasons.length)
    const weatherOnly = recommendation.noRecommendationReason === 'INSUFFICIENT_WEATHER_DATA'
    const allNoTravel = recommendation.noRecommendationReason === 'ALL_ROUTES_NO_TRAVEL'
    const excludedById = Object.fromEntries((recommendation.excludedRoutes ?? []).map((item) => [item.routeId, item]))
    const reasonsFor = (route) => {
      const summary = routeRiskSummary(route)
      const reasons = summary && !summary.eligible ? summary.ineligibilityReasons : (excludedById[route.id]?.reasons ?? [])
      return reasons.map(ineligibilityText)
    }
    return (
      <section
        aria-labelledby="recommendation-heading"
        role="alert"
        className={`flex gap-3 rounded-xl border p-4 text-sm text-slate-800 ${
          weatherOnly ? 'border-amber-300 bg-amber-50' : 'border-red-300 bg-red-50'
        }`}
      >
        {weatherOnly ? (
          <ShieldQuestion className="mt-0.5 size-5 shrink-0 text-amber-700" aria-hidden="true" />
        ) : (
          <OctagonX className="mt-0.5 size-5 shrink-0 text-red-700" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <Heading id="recommendation-heading" className="text-base font-semibold text-ink">
            {allNoTravel ? 'No recommended route' : 'No route recommended'}
          </Heading>
          <p className={allNoTravel ? 'mt-1 font-semibold text-red-900' : 'mt-1'}>
            {allNoTravel ? ALL_NO_TRAVEL_MESSAGE : NO_ELIGIBLE_MESSAGE}
          </p>
          {recommendation.noRecommendationReason && (
            <p className="mt-1 font-medium text-ink">{NO_RECOMMENDATION_TEXT[recommendation.noRecommendationReason]}</p>
          )}
          <ul className="mt-2 space-y-1">
            {routes.map((route) => {
              const reasons = reasonsFor(route)
              if (reasons.length === 0) return null
              return (
                <li key={route.id} className="flex items-start gap-1.5">
                  <Ban className={`mt-0.5 size-3.5 shrink-0 ${weatherOnly ? 'text-amber-700' : 'text-red-700'}`} aria-hidden="true" />
                  <span>
                    <span className="font-semibold">{route.label}:</span> {reasons.join(', ')}
                  </span>
                </li>
              )
            })}
          </ul>
          {!recommendation.noRecommendationReason && recommendation.explanation && (
            <p className="mt-2 text-xs wrap-break-word text-slate-700">{recommendation.explanation}</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {onCompare && (
              <Button variant="outline" onClick={onCompare}>
                <Columns3 className="size-4" aria-hidden="true" />
                Compare routes
              </Button>
            )}
            {onReviewCheckpoints && affected && (
              <Button variant="outline" onClick={() => onReviewCheckpoints(affected.id)}>
                <ListChecks className="size-4" aria-hidden="true" />
                Review affected checkpoints
              </Button>
            )}
            {onChangeDeparture && (
              <Button variant="outline" onClick={onChangeDeparture}>
                <CalendarClock className="size-4" aria-hidden="true" />
                Change departure time
              </Button>
            )}
            {onEditTrip && (
              <Button variant="outline" onClick={onEditTrip}>
                <Pencil className="size-4" aria-hidden="true" />
                Modify trip
              </Button>
            )}
          </div>
        </div>
      </section>
    )
  }

  return (
    <section
      aria-labelledby="recommendation-heading"
      className="flex gap-3 rounded-xl border border-line bg-surface p-4 text-sm text-slate-800"
    >
      <ShieldQuestion className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden="true" />
      <div className="min-w-0">
        <Heading id="recommendation-heading" className="font-semibold text-ink">
          {recommendation.inconsistent ? 'Recommendation could not be read' : 'Weather risk not evaluated yet'}
        </Heading>
        <p className="mt-1 text-slate-700">
          {recommendation.inconsistent
            ? 'The server’s recommendation did not match the routes shown, so no route is marked as recommended. Find routes again to get a new analysis; distances, travel times and checkpoint weather are shown as provided.'
            : 'Risk levels and a route recommendation are not available for these results. No route is recommended; distances, travel times and checkpoint weather are still shown.'}
        </p>
      </div>
    </section>
  )
}

export function NoTravelWarning({ routes, timeZone, onReviewRoute, onChooseRoute, alternativeRouteId, onChangeDeparture, limit = 3 }) {
  const affected = routes.map((route) => ({ route, checkpoints: noTravelCheckpoints(route) })).filter((item) => item.checkpoints.length)
  if (affected.length === 0) return null
  const alternative = routes.find((route) => route.id === alternativeRouteId)
  return (
    <section
      aria-labelledby="no-travel-heading"
      className="rounded-xl border-2 border-risk-no-travel/70 bg-red-50 p-4 text-sm text-slate-800"
    >
      <h2 id="no-travel-heading" className="flex items-center gap-2 text-base font-semibold text-ink">
        <Ban className="size-5 shrink-0 text-risk-no-travel" aria-hidden="true" />
        No Travel conditions forecast
      </h2>
      <p className="mt-1">
        These checkpoints have No Travel conditions at the truck&apos;s estimated arrival. A route with No Travel
        conditions is never recommended.
      </p>
      {affected.map(({ route, checkpoints }) => (
        <div key={route.id} className="mt-3 rounded-lg border border-red-200 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-ink">
              {route.label}: {checkpoints.length} No Travel checkpoint{checkpoints.length === 1 ? '' : 's'}
            </h3>
            {onReviewRoute && (
              <Button variant="outline" className="min-h-11 sm:min-h-9 sm:h-9" onClick={() => onReviewRoute(route.id, checkpoints[0].id)}>
                <ListChecks className="size-4" aria-hidden="true" />
                Review checkpoints
              </Button>
            )}
          </div>
          <ul className="mt-2 space-y-1.5">
            {checkpoints.slice(0, limit).map((checkpoint) => {
              const eta = formatEtaParts(checkpoint.eta, timeZone)
              const weather = checkpoint.weather
              const reasons = noTravelReasons(checkpointRisk(checkpoint))
              return (
                <li key={checkpoint.id} className="text-xs text-slate-700">
                  <span className="font-semibold text-ink">{checkpointName(checkpoint)}</span>
                  {' · '}
                  <span className="tabular-nums">{formatCheckpointMiles(checkpoint.distance_from_start_miles)}</span>
                  {eta && <span className="tabular-nums"> · ETA {eta.date}, {eta.time} {eta.zone}</span>}
                  <span className="block tabular-nums">
                    Wind {formatWind(weather?.wind_speed_mph) ?? 'not available'} · Rain{' '}
                    {formatRate(weather?.rain_rate_in_per_hour) ?? 'not available'} · Snow{' '}
                    {formatRate(weather?.snowfall_rate_in_per_hour) ?? 'not available'}
                  </span>
                  {reasons.map((reason) => (
                    <span key={reason} className="block text-slate-800">
                      {reason}
                    </span>
                  ))}
                </li>
              )
            })}
          </ul>
          {checkpoints.length > limit && (
            <p className="mt-1 text-xs text-muted">and {checkpoints.length - limit} more in the route&apos;s checkpoint list.</p>
          )}
        </div>
      ))}
      {(alternative || onChangeDeparture) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {alternative && onChooseRoute && (
            <Button variant="outline" onClick={() => onChooseRoute(alternative.id)}>
              Select {alternative.label} instead
            </Button>
          )}
          {onChangeDeparture && (
            <Button variant="outline" onClick={onChangeDeparture}>
              <CalendarClock className="size-4" aria-hidden="true" />
              Change departure time
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
