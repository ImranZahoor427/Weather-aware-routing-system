import { getRiskLevel, RISK_LEVEL_ORDER } from '../../constants/riskLevels'
import { routeColor } from '../../constants/routeColors'
import { scaleGradient, weatherMode } from '../../constants/weatherLayers'

const SECTION = 'border-t border-line pt-2 first:border-t-0 first:pt-0'
const HEADING = 'mb-1 text-[0.6875rem] font-semibold tracking-wide text-muted uppercase'
const ITEM = 'flex min-w-0 items-center gap-1.5 text-ink'

function UnavailableItem({ line, dot }) {
  return (
    <li className={ITEM}>
      {line && <span className="inline-block w-4 shrink-0 border-t-[3px] border-dashed border-risk-unknown" aria-hidden="true" />}
      {dot && <span className="inline-block size-2.5 shrink-0 rounded-full border-[1.5px] border-risk-unknown bg-white" aria-hidden="true" />}
      <span className="min-w-0">Unavailable</span>
    </li>
  )
}

function RiskKey({ route, weather }) {
  let caption = 'Line colours on the selected route: weather risk at your estimated arrival.'
  if (route && weather) caption = 'Route line: risk at your estimated arrival. Weather dots: forecast risk at the selected hour.'
  else if (weather) caption = 'Weather dots: forecast risk at the selected hour.'
  return (
    <div className={SECTION}>
      <p className={HEADING}>Risk levels</p>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
        {RISK_LEVEL_ORDER.map((level) => (
          <li key={level} className={ITEM}>
            <span className={`inline-block size-2.5 shrink-0 rounded-full ${getRiskLevel(level).dotClass}`} aria-hidden="true" />
            <span className="min-w-0">{getRiskLevel(level).label}</span>
          </li>
        ))}
        <UnavailableItem line={route} dot={weather} />
      </ul>
      <p className="mt-1 text-muted">{caption}</p>
    </div>
  )
}

function ScaleKey({ mode }) {
  const [min, max] = [mode.stops[0][0], mode.stops.at(-1)[0]]
  return (
    <div className={SECTION}>
      <p className={HEADING}>
        {mode.label} ({mode.unit})
      </p>
      <div className="h-2 rounded-full ring-1 ring-line" style={{ backgroundImage: scaleGradient(mode) }} aria-hidden="true" />
      <div className="relative mt-0.5 h-3.5 text-[0.6875rem] text-muted tabular-nums" aria-hidden="true">
        {mode.ticks.map((tick) => (
          <span
            key={tick}
            className="absolute -translate-x-1/2 first:translate-x-0 last:-translate-x-full"
            style={{ left: `${((tick - min) / (max - min)) * 100}%` }}
          >
            {tick}
            {tick === max ? '+' : ''}
          </span>
        ))}
      </div>
      <p className="sr-only">
        Lighter is lower, darker is higher, from {mode.ticks[0]} to {max} {mode.unit} or more.
      </p>
      <ul className="mt-1">
        <li className={`${ITEM} text-muted`}>
          <span className="inline-block size-2.5 shrink-0 rounded-full border-[1.5px] border-risk-unknown bg-white" aria-hidden="true" />
          No forecast at this location
        </li>
      </ul>
    </div>
  )
}

export default function MapLegend({
  id,
  routes,
  selectedRouteId,
  showEndpoints,
  showCheckpoints = false,
  showNoTravelCheckpoints = false,
  showSelectedCheckpoint = false,
  showRisk = false,
  weather = null,
}) {
  const mode = weather ? weatherMode(weather.mode) : null
  const weatherRisk = mode?.kind === 'levels'
  return (
    <div
      id={id}
      role="group"
      aria-label="Map legend"
      data-map-legend-panel
      className="pointer-events-auto relative flex max-h-[45%] min-h-0 w-72 max-w-full flex-col gap-2 overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface/95 px-3 py-2.5 text-xs shadow-md sm:max-h-none"
    >
      {routes.length > 0 && (
        <div className={SECTION}>
          <p className={HEADING}>Routes</p>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
            {routes.map((route) => (
              <li key={route.id} className={ITEM}>
                <span
                  className={`inline-block w-5 shrink-0 rounded-full ${routeColor(route.index).swatchClass} ${
                    route.id === selectedRouteId ? 'h-1.5' : 'h-1 opacity-60'
                  }`}
                  aria-hidden="true"
                />
                <span className={`min-w-0 ${route.id === selectedRouteId ? 'font-semibold' : ''}`}>
                  {route.label}
                  {route.id === selectedRouteId && <span className="sr-only"> (selected)</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(showEndpoints || showCheckpoints || showSelectedCheckpoint) && (
        <div className={SECTION}>
          <p className={HEADING}>Markers</p>
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1">
            {showEndpoints && (
              <>
                <li className={ITEM}>
                  <span className="inline-block size-2.5 shrink-0 rounded-full bg-navy" aria-hidden="true" />
                  Origin
                </li>
                <li className={ITEM}>
                  <span className="inline-block size-2.5 shrink-0 rounded-full border-[3px] border-navy bg-white" aria-hidden="true" />
                  Destination
                </li>
              </>
            )}
            {showCheckpoints && (
              <li className={ITEM}>
                <span className="inline-block size-2.5 shrink-0 rounded-full border-2 border-slate-500 bg-white" aria-hidden="true" />
                Checkpoint
              </li>
            )}
            {showNoTravelCheckpoints && (
              <li className={ITEM}>
                <span
                  className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full border-2 border-risk-no-travel bg-risk-no-travel/15"
                  aria-hidden="true"
                >
                  <span className="size-1.5 rounded-full bg-risk-no-travel" />
                </span>
                <span className="min-w-0">No Travel checkpoint</span>
              </li>
            )}
            {showSelectedCheckpoint && (
              <li className={ITEM}>
                <span
                  className="relative inline-flex size-3.5 shrink-0 items-center justify-center rounded-full border-2 border-navy bg-primary/20"
                  aria-hidden="true"
                >
                  <span className="size-1 rounded-full bg-navy" />
                </span>
                <span className="min-w-0">Selected checkpoint</span>
              </li>
            )}
          </ul>
        </div>
      )}
      {(showRisk || weatherRisk) && <RiskKey route={showRisk} weather={weatherRisk} />}
      {mode && !weatherRisk && <ScaleKey mode={mode} />}
      {weather && (
        <p className={`${SECTION} text-muted`}>
          Weather forecast at selected locations along the routes{weather.timeLabel ? `, ${weather.timeLabel}` : ''}.
        </p>
      )}
    </div>
  )
}
