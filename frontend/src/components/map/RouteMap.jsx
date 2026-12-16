import { Map as MapLibreMap, NavigationControl, Popup, setWorkerUrl } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import mapLibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { MapPinOff } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MAP_PROVIDER_ATTRIBUTION, MAP_STYLE_URL } from '../../constants/appConfig'
import { getRiskLevel } from '../../constants/riskLevels'
import { weatherMode } from '../../constants/weatherLayers'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { noTravelCheckpoints } from '../../utils/riskData'
import { prefersReducedMotion } from '../../utils/scroll'
import BottomSheet from '../common/BottomSheet'
import Loader from '../common/Loader'
import CheckpointPopup from './CheckpointPopup'
import MapControls from './MapControls'
import MapLegend from './MapLegend'
import {
  boundsOf,
  checkpointsToGeoJson,
  EMPTY_COLLECTION,
  endpointsToGeoJson,
  MAP_IDS,
  riskSegmentsToGeoJson,
  routesToGeoJson,
  selectedCheckpointToGeoJson,
  weatherRadius,
  weatherToGeoJson,
} from './mapData'

const NAVY = '#0b2038'
const NO_TRAVEL_HEX = getRiskLevel('NO_TRAVEL').hex
const INITIAL_VIEW = { center: [-96.5, 38.5], zoom: 3.2 }
const STYLE_TIMEOUT_MS = 20_000
const PRIMARY = '#2563eb'
const NARROW_MAP_PX = 640
const SHEET_QUERY = '(max-width: 639px)'
const EMPTY_SET = new Set()
const UNKNOWN_GREY = '#64748b'

setWorkerUrl(mapLibreWorkerUrl)

function styleLabelFont(map) {
  const fonts = (map.getStyle()?.layers ?? [])
    .filter((layer) => layer.type === 'symbol')
    .map((layer) => layer.layout?.['text-font'])
    .filter((font) => Array.isArray(font) && font.length > 0 && font.every((name) => typeof name === 'string'))
  const withFace = (face) => fonts.find((font) => font.some((name) => name.includes(face)))
  return withFace('Bold') ?? withFace('Regular') ?? fonts[0] ?? null
}

function weatherColor(mode) {
  const definition = weatherMode(mode)
  if (definition.kind === 'levels') return ['coalesce', ['get', 'color'], UNKNOWN_GREY]
  return ['interpolate', ['linear'], ['get', 'value'], ...definition.stops.flat()]
}

function addTripLayers(map) {
  map.addSource(MAP_IDS.weatherSource, { type: 'geojson', data: EMPTY_COLLECTION })
  map.addLayer({
    id: MAP_IDS.weatherCells,
    type: 'circle',
    source: MAP_IDS.weatherSource,
    filter: ['==', ['get', 'missing'], false],
    layout: { visibility: 'none' },
    paint: {
      'circle-radius': weatherRadius(null, null),
      'circle-color': weatherColor('risk'),
      'circle-opacity': 0.6,
      'circle-blur': 0.15,
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 1,
      'circle-stroke-opacity': 0.7,
    },
  })
  map.addLayer({
    id: MAP_IDS.weatherNoData,
    type: 'circle',
    source: MAP_IDS.weatherSource,
    filter: ['==', ['get', 'missing'], true],
    layout: { visibility: 'none' },
    paint: {
      'circle-radius': 3,
      'circle-color': '#ffffff',
      'circle-opacity': 0.6,
      'circle-stroke-color': UNKNOWN_GREY,
      'circle-stroke-width': 1.5,
    },
  })

  map.addSource(MAP_IDS.routesSource, { type: 'geojson', data: EMPTY_COLLECTION })
  map.addSource(MAP_IDS.endpointsSource, { type: 'geojson', data: EMPTY_COLLECTION })
  map.addSource(MAP_IDS.checkpointsSource, { type: 'geojson', data: EMPTY_COLLECTION })
  map.addSource(MAP_IDS.selectedCheckpointSource, { type: 'geojson', data: EMPTY_COLLECTION })
  map.addSource(MAP_IDS.riskSegmentsSource, { type: 'geojson', data: EMPTY_COLLECTION })

  map.addLayer({
    id: MAP_IDS.routesUnselected,
    type: 'line',
    source: MAP_IDS.routesSource,
    filter: ['==', ['get', 'selected'], false],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-opacity': 0.6 },
  })
  map.addLayer({
    id: MAP_IDS.routeSelectedCasing,
    type: 'line',
    source: MAP_IDS.routesSource,
    filter: ['==', ['get', 'selected'], true],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': '#ffffff', 'line-width': 10 },
  })
  map.addLayer({
    id: MAP_IDS.routeSelected,
    type: 'line',
    source: MAP_IDS.routesSource,
    filter: ['all', ['==', ['get', 'selected'], true], ['==', ['get', 'hasRisk'], false]],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 6 },
  })
  map.addLayer({
    id: MAP_IDS.riskSegments,
    type: 'line',
    source: MAP_IDS.riskSegmentsSource,
    filter: ['!=', ['get', 'level'], 'UNKNOWN'],
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 6 },
  })
  map.addLayer({
    id: MAP_IDS.riskSegmentsUnknown,
    type: 'line',
    source: MAP_IDS.riskSegmentsSource,
    filter: ['==', ['get', 'level'], 'UNKNOWN'],
    layout: { 'line-join': 'round', 'line-cap': 'butt' },
    paint: { 'line-color': UNKNOWN_GREY, 'line-width': 5, 'line-dasharray': [1.2, 1] },
  })
  map.addLayer({
    id: MAP_IDS.routesHit,
    type: 'line',
    source: MAP_IDS.routesSource,
    paint: { 'line-color': '#000000', 'line-width': 18, 'line-opacity': 0 },
  })

  map.addLayer({
    id: MAP_IDS.checkpointsNoTravel,
    type: 'circle',
    source: MAP_IDS.checkpointsSource,
    filter: ['==', ['get', 'noTravel'], true],
    paint: {
      'circle-radius': ['case', ['get', 'selectedRoute'], 9.5, 7],
      'circle-color': NO_TRAVEL_HEX,
      'circle-opacity': 0.15,
      'circle-stroke-color': NO_TRAVEL_HEX,
      'circle-stroke-width': 2,
    },
  })
  map.addLayer({
    id: MAP_IDS.checkpointsOther,
    type: 'circle',
    source: MAP_IDS.checkpointsSource,
    filter: ['==', ['get', 'selectedRoute'], false],
    paint: {
      'circle-radius': 3.5,
      'circle-color': ['coalesce', ['get', 'fill'], '#ffffff'],
      'circle-stroke-color': ['get', 'color'],
      'circle-stroke-width': 2,
      'circle-opacity': 0.85,
      'circle-stroke-opacity': 0.85,
    },
  })
  map.addLayer({
    id: MAP_IDS.checkpointsRoute,
    type: 'circle',
    source: MAP_IDS.checkpointsSource,
    filter: ['==', ['get', 'selectedRoute'], true],
    paint: {
      'circle-radius': 5.5,
      'circle-color': ['coalesce', ['get', 'fill'], '#ffffff'],
      'circle-stroke-color': ['get', 'color'],
      'circle-stroke-width': 2.5,
    },
  })
  map.addLayer({
    id: MAP_IDS.checkpointSelected,
    type: 'circle',
    source: MAP_IDS.selectedCheckpointSource,
    paint: {
      'circle-radius': 13,
      'circle-color': PRIMARY,
      'circle-opacity': 0.18,
      'circle-stroke-color': NAVY,
      'circle-stroke-width': 3,
    },
  })
  map.addLayer({
    id: MAP_IDS.checkpointSelectedDot,
    type: 'circle',
    source: MAP_IDS.selectedCheckpointSource,
    paint: { 'circle-radius': 4.5, 'circle-color': NAVY, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 },
  })
  map.addLayer({
    id: MAP_IDS.checkpointsHit,
    type: 'circle',
    source: MAP_IDS.checkpointsSource,
    paint: { 'circle-radius': 14, 'circle-color': '#000000', 'circle-opacity': 0 },
  })

  map.addLayer({
    id: MAP_IDS.endpointHalo,
    type: 'circle',
    source: MAP_IDS.endpointsSource,
    paint: { 'circle-radius': 11, 'circle-color': '#ffffff', 'circle-stroke-color': NAVY, 'circle-stroke-width': 1 },
  })
  map.addLayer({
    id: MAP_IDS.endpointDot,
    type: 'circle',
    source: MAP_IDS.endpointsSource,
    paint: {
      'circle-radius': ['match', ['get', 'role'], 'origin', 7, 6],
      'circle-color': ['match', ['get', 'role'], 'origin', NAVY, '#ffffff'],
      'circle-stroke-color': NAVY,
      'circle-stroke-width': ['match', ['get', 'role'], 'origin', 0, 4],
    },
  })
  const font = styleLabelFont(map)
  if (font) {
    map.addLayer({
      id: MAP_IDS.endpointLabels,
      type: 'symbol',
      source: MAP_IDS.endpointsSource,
      layout: {
        'text-field': ['get', 'title'],
        'text-font': font,
        'text-size': 13,
        'text-offset': [0, 1.4],
        'text-anchor': 'top',
        'text-allow-overlap': true,
      },
      paint: { 'text-color': NAVY, 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
    })
  }
}

const MIN_AREA_BESIDE_LEGEND_PX = 260
// The legend starts collapsed where it would cover much of the map: phone widths and short screens.
const COMPACT_SCREEN_QUERIES = ['(max-width: 639.98px)', '(max-height: 599.98px)']

function fitPadding(container) {
  const region = container?.parentElement
  const padding = { top: 56, right: 56, bottom: 56, left: 56 }
  if (!region) return padding
  const box = region.getBoundingClientRect()
  const controls = region.querySelector('[data-map-controls]')?.getBoundingClientRect()
  const legend = region.querySelector('[data-map-legend-panel]')?.getBoundingClientRect()
  if (controls) padding.top = controls.bottom - box.top + 16
  if (legend) {
    const besideLeft = legend.right - box.left + 16
    if (box.width - besideLeft - padding.right >= MIN_AREA_BESIDE_LEGEND_PX) padding.left = besideLeft
    else padding.top = legend.bottom - box.top + 16
  }
  padding.top = Math.round(Math.min(Math.max(56, padding.top), region.clientHeight / 2 || 56))
  padding.left = Math.round(Math.min(Math.max(56, padding.left), region.clientWidth / 2 || 56))
  return padding
}

function findCheckpoint(routes, checkpointId) {
  if (!checkpointId) return null
  for (const route of routes) {
    const checkpoint = (route.checkpoints ?? []).find((item) => item.id === checkpointId)
    if (checkpoint) return { route, checkpoint }
  }
  return null
}

export default function RouteMap({
  routes = [],
  selectedRouteId,
  onSelectRoute,
  origin,
  destination,
  fitKey,
  focusRouteId = null,
  showAllCheckpoints = false,
  selectedCheckpointId = null,
  onSelectCheckpoint,
  timeZone = 'UTC',
  hiddenRouteIds = EMPTY_SET,
  onToggleRoute,
  weatherLayer = null,
  onToggleWeather,
  legendOpen: legendOpenProp,
  onLegendOpenChange,
}) {
  const containerRef = useRef(null)
  const legendId = useId()
  const [compactScreen] = useState(() =>
    COMPACT_SCREEN_QUERIES.some((query) => window.matchMedia?.(query)?.matches === true),
  )
  const [localLegendOpen, setLocalLegendOpen] = useState(null)
  const legendOpen = legendOpenProp ?? localLegendOpen ?? !compactScreen
  const setLegendOpen = onLegendOpenChange ?? setLocalLegendOpen
  const mapRef = useRef(null)
  const popupRef = useRef(null)
  const [popupNode] = useState(() => document.createElement('div'))
  const onSelectRef = useRef(onSelectRoute)
  const onSelectCheckpointRef = useRef(onSelectCheckpoint)
  const [status, setStatus] = useState('loading')
  const sheet = useMediaQuery(SHEET_QUERY)
  const visibleRoutes = useMemo(
    () => (hiddenRouteIds.size ? routes.filter((route) => !hiddenRouteIds.has(route.id)) : routes),
    [routes, hiddenRouteIds],
  )

  useEffect(() => {
    onSelectRef.current = onSelectRoute
    onSelectCheckpointRef.current = onSelectCheckpoint
  }, [onSelectRoute, onSelectCheckpoint])

  const selected = useMemo(() => findCheckpoint(routes, selectedCheckpointId), [routes, selectedCheckpointId])

  useEffect(() => {
    let map
    try {
      map = new MapLibreMap({
        container: containerRef.current,
        style: MAP_STYLE_URL,
        ...INITIAL_VIEW,
        attributionControl: __DEMO_MODE__
          ? { compact: true }
          : { compact: true, customAttribution: MAP_PROVIDER_ATTRIBUTION },
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
      })
    } catch {
      queueMicrotask(() => setStatus('failed'))
      return undefined
    }
    mapRef.current = map
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    map.touchZoomRotate.disableRotation()

    let loaded = false
    let styleLoaded = false
    const timeout = setTimeout(() => !loaded && setStatus('failed'), STYLE_TIMEOUT_MS)
    map.on('style.load', () => {
      styleLoaded = true
    })
    map.on('load', () => {
      loaded = true
      clearTimeout(timeout)
      addTripLayers(map)
      setStatus('ready')
    })
    map.on('error', () => {
      if (!styleLoaded && !loaded) {
        clearTimeout(timeout)
        setStatus('failed')
      }
    })
    map.on('click', MAP_IDS.routesHit, (event) => {
      if (map.getLayer(MAP_IDS.checkpointsHit) && map.queryRenderedFeatures(event.point, { layers: [MAP_IDS.checkpointsHit] }).length > 0) return
      const id = event.features?.[0]?.properties?.id
      if (id) onSelectRef.current?.(id)
    })
    map.on('click', MAP_IDS.checkpointsHit, (event) => {
      const properties = event.features?.[0]?.properties
      if (properties?.id) onSelectCheckpointRef.current?.(properties.id, properties.routeId)
    })
    for (const layer of [MAP_IDS.routesHit, MAP_IDS.checkpointsHit]) {
      map.on('mouseenter', layer, () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', layer, () => {
        map.getCanvas().style.cursor = ''
      })
    }

    const observer = new ResizeObserver(() => map.resize())
    observer.observe(containerRef.current)

    return () => {
      clearTimeout(timeout)
      observer.disconnect()
      popupRef.current?.remove()
      popupRef.current = null
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (status !== 'ready' || !map) return
    map.getSource(MAP_IDS.routesSource)?.setData(routesToGeoJson(visibleRoutes, selectedRouteId))
    map.getSource(MAP_IDS.riskSegmentsSource)?.setData(riskSegmentsToGeoJson(visibleRoutes, selectedRouteId))
    map.getSource(MAP_IDS.endpointsSource)?.setData(endpointsToGeoJson(origin, destination))
    map
      .getSource(MAP_IDS.checkpointsSource)
      ?.setData(checkpointsToGeoJson(visibleRoutes, selectedRouteId, showAllCheckpoints))
  }, [status, visibleRoutes, selectedRouteId, origin, destination, showAllCheckpoints])

  const weatherVisible = Boolean(weatherLayer?.visible)
  const weatherModeId = weatherLayer?.mode ?? 'risk'
  const weatherOpacity = weatherLayer?.opacity ?? 0.55
  const weatherRadiusMiles = weatherLayer?.radiusMiles ?? null
  const weatherLatitude = weatherLayer?.latitude ?? null
  useEffect(() => {
    const map = mapRef.current
    if (status !== 'ready' || !map) return
    map.setPaintProperty?.(MAP_IDS.weatherCells, 'circle-radius', weatherRadius(weatherRadiusMiles, weatherLatitude))
  }, [status, weatherRadiusMiles, weatherLatitude])
  useEffect(() => {
    const map = mapRef.current
    if (status !== 'ready' || !map) return
    const visibility = weatherVisible ? 'visible' : 'none'
    map.setLayoutProperty?.(MAP_IDS.weatherCells, 'visibility', visibility)
    map.setLayoutProperty?.(MAP_IDS.weatherNoData, 'visibility', visibility)
    if (!weatherVisible) return
    map.setPaintProperty?.(MAP_IDS.weatherCells, 'circle-color', weatherColor(weatherModeId))
    map.setPaintProperty?.(MAP_IDS.weatherCells, 'circle-opacity', weatherOpacity)
  }, [status, weatherVisible, weatherModeId, weatherOpacity])
  const weatherPoints = weatherLayer?.points
  const weatherValues = weatherLayer?.values
  useEffect(() => {
    const map = mapRef.current
    if (status !== 'ready' || !map) return
    map
      .getSource(MAP_IDS.weatherSource)
      ?.setData(weatherVisible ? weatherToGeoJson(weatherPoints, weatherValues, weatherModeId) : EMPTY_COLLECTION)
  }, [status, weatherVisible, weatherPoints, weatherValues, weatherModeId])

  const selectedLngLat = selected ? [selected.checkpoint.longitude, selected.checkpoint.latitude] : null
  const selectedKey = selectedLngLat ? `${selected.checkpoint.id}@${selectedLngLat.join(',')}` : null
  useEffect(() => {
    const map = mapRef.current
    if (status !== 'ready' || !map) return
    map.getSource(MAP_IDS.selectedCheckpointSource)?.setData(selectedCheckpointToGeoJson(selected?.checkpoint))
    if (!selectedLngLat || sheet) {
      popupRef.current?.remove()
      popupRef.current = null
      if (selectedLngLat && !map.getBounds().contains(selectedLngLat)) {
        map.easeTo({ center: selectedLngLat, duration: prefersReducedMotion() ? 0 : 500 })
      }
      return
    }
    if (!popupRef.current) {
      popupRef.current = new Popup({
        closeButton: false,
        closeOnClick: false,
        focusAfterOpen: false,
        maxWidth: '18rem',
        offset: 16,
        className: 'checkpoint-popup',
      }).setDOMContent(popupNode)
      popupRef.current.setLngLat(selectedLngLat).addTo(map)
    } else {
      popupRef.current.setLngLat(selectedLngLat)
    }
    const duration = prefersReducedMotion() ? 0 : 500
    const { clientWidth: width, clientHeight: height } = map.getContainer?.() ?? { clientWidth: 1024, clientHeight: 0 }
    if (width < NARROW_MAP_PX && height > 0) {
      map.resize()
      map.easeTo({ center: selectedLngLat, offset: [0, -(height / 2 - fitPadding(containerRef.current).top)], duration })
    } else if (!map.getBounds().contains(selectedLngLat)) {
      map.easeTo({ center: selectedLngLat, duration })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, selectedKey, popupNode, sheet])

  useEffect(() => {
    if (!selectedKey) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') onSelectCheckpointRef.current?.(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selectedKey])

  const fitAll = useCallback(() => {
    const map = mapRef.current
    if (!map) return
    map.resize()
    const duration = prefersReducedMotion() ? 0 : 600
    const framed = focusRouteId ? routes.filter((route) => route.id === focusRouteId) : routes
    const bounds = boundsOf(framed, origin, destination)
    if (!bounds) return
    const [[west, south], [east, north]] = bounds
    if (west === east && south === north) {
      map.easeTo({ center: [west, south], zoom: 9, duration })
    } else {
      map.fitBounds(bounds, { padding: fitPadding(containerRef.current), maxZoom: 12, duration })
    }
  }, [routes, origin, destination, focusRouteId])

  const fitAllRef = useRef(fitAll)
  useEffect(() => {
    fitAllRef.current = fitAll
  }, [fitAll])
  useEffect(() => {
    if (status === 'ready' && fitKey) fitAllRef.current()
  }, [status, fitKey])

  return (
    <div className="relative h-full w-full" role="region" aria-label="Route map">
      <div ref={containerRef} className="h-full w-full" data-testid="map-canvas" />
      {status === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center bg-surface-2/80">
          <Loader label="Loading map…" />
        </div>
      )}
      {status === 'failed' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface-2 p-6 text-center" role="status">
          <MapPinOff className="size-8 text-muted" aria-hidden="true" />
          <p className="font-semibold text-ink">The map could not be loaded</p>
          <p className="max-w-sm text-sm text-muted">
            Route options and trip details still work. Check your connection or try again later.
          </p>
        </div>
      )}
      {status === 'ready' && (
        <>
          <MapControls
            onFitAll={fitAll}
            canFit={routes.length > 0 || Boolean(origin || destination)}
            hasRoutes={routes.length > 0}
            focused={Boolean(focusRouteId)}
            routes={routes}
            hiddenRouteIds={hiddenRouteIds}
            onToggleRoute={onToggleRoute}
            weatherLayer={weatherLayer}
            onToggleWeather={onToggleWeather}
            legendId={legendId}
            legendOpen={legendOpen}
            onLegendOpenChange={setLegendOpen}
            legend={
              <MapLegend
                id={legendId}
                routes={visibleRoutes}
                selectedRouteId={selectedRouteId}
                showEndpoints={Boolean(origin || destination)}
                showCheckpoints={visibleRoutes.some((route) => (route.checkpoints ?? []).length > 0)}
                showNoTravelCheckpoints={visibleRoutes.some(
                  (route) => (showAllCheckpoints || route.id === selectedRouteId) && noTravelCheckpoints(route).length > 0,
                )}
                showSelectedCheckpoint={Boolean(selected)}
                showRisk={visibleRoutes.some((route) => route.id === selectedRouteId && route.risk_segments?.length > 0)}
                weather={weatherVisible ? weatherLayer : null}
              />
            }
          />
          {selected &&
            !sheet &&
            createPortal(
              <CheckpointPopup
                checkpoint={selected.checkpoint}
                routeLabel={selected.route.label}
                timeZone={timeZone}
                onClose={() => onSelectCheckpointRef.current?.(null)}
              />,
              popupNode,
            )}
          {selected &&
            sheet &&
            createPortal(
              <BottomSheet label={`${selected.route.label} checkpoint details`}>
                <CheckpointPopup
                  checkpoint={selected.checkpoint}
                  routeLabel={selected.route.label}
                  timeZone={timeZone}
                  onClose={() => onSelectCheckpointRef.current?.(null)}
                  variant="sheet"
                />
              </BottomSheet>,
              document.body,
            )}
        </>
      )}
    </div>
  )
}
