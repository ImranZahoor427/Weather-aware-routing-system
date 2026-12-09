import { ChevronDown, Layers, ListTree, Maximize2 } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { routeColor } from '../../constants/routeColors'

const BUTTON =
  'inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink shadow-md hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-primary'

function LayersMenu({ routes, hiddenRouteIds, onToggleRoute, weatherLayer, onToggleWeather }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const rootRef = useRef(null)
  const buttonRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    const onPointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-layers`}
        onClick={() => setOpen((value) => !value)}
        className={BUTTON}
      >
        <Layers className="size-4" aria-hidden="true" />
        Layers
        <ChevronDown className={`size-4 ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div
          id={`${id}-layers`}
          role="group"
          aria-label="Map layers"
          className="absolute top-full left-0 z-30 mt-1.5 w-56 rounded-lg border border-line bg-surface p-2 text-sm shadow-lg"
        >
          <p className="px-1 pb-1 text-xs font-semibold text-muted">Routes on map</p>
          {routes.map((route) => (
            <label key={route.id} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-1 hover:bg-surface-2">
              <input
                type="checkbox"
                checked={!hiddenRouteIds.has(route.id)}
                onChange={() => onToggleRoute(route.id)}
                className="size-4.5 shrink-0 accent-primary"
              />
              <span className={`h-1.5 w-5 shrink-0 rounded-full ${routeColor(route.index).swatchClass}`} aria-hidden="true" />
              {route.label}
            </label>
          ))}
          {weatherLayer && (
            <>
              <p className="mt-1 border-t border-line px-1 pt-2 pb-1 text-xs font-semibold text-muted">Weather</p>
              <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-1 hover:bg-surface-2">
                <input
                  type="checkbox"
                  checked={weatherLayer.visible}
                  onChange={onToggleWeather}
                  className="size-4.5 shrink-0 accent-primary"
                />
                Weather layer
              </label>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default function MapControls({
  onFitAll,
  canFit,
  hasRoutes,
  focused = false,
  routes = [],
  hiddenRouteIds,
  onToggleRoute,
  weatherLayer = null,
  onToggleWeather,
  legend = null,
  legendId,
  legendOpen = true,
  onLegendOpenChange,
}) {
  if (!canFit) return null
  return (
    <div
      data-map-overlay
      className="pointer-events-none absolute top-2.5 bottom-9 left-2.5 z-20 flex max-w-[calc(100%-4.5rem)] flex-col items-start gap-1.5"
    >
      <div data-map-controls className="pointer-events-auto flex flex-wrap gap-1.5">
        <button type="button" onClick={onFitAll} className={BUTTON}>
          <Maximize2 className="size-4" aria-hidden="true" />
          {focused ? 'Fit route' : hasRoutes ? 'Fit all routes' : 'Fit to locations'}
        </button>
        {routes.length > 1 && hiddenRouteIds && onToggleRoute && (
          <LayersMenu
            routes={routes}
            hiddenRouteIds={hiddenRouteIds}
            onToggleRoute={onToggleRoute}
            weatherLayer={weatherLayer}
            onToggleWeather={onToggleWeather}
          />
        )}
        {legend && (
          <button
            type="button"
            aria-expanded={legendOpen}
            aria-controls={legendId}
            onClick={() => onLegendOpenChange?.(!legendOpen)}
            className={BUTTON}
          >
            <ListTree className="size-4" aria-hidden="true" />
            Map Legend
            <ChevronDown className={`size-4 transition-transform motion-reduce:transition-none ${legendOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        )}
      </div>
      {legend && legendOpen && legend}
    </div>
  )
}
