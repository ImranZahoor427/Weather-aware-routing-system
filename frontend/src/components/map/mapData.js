import { getRiskLevel, levelForScore, riskLevelKey } from '../../constants/riskLevels'
import { routeColor } from '../../constants/routeColors'
import { checkpointRisk, riskSegments } from '../../utils/riskData'

export const MAP_IDS = Object.freeze({
  routesSource: 'trip-routes',
  endpointsSource: 'trip-endpoints',
  routesUnselected: 'trip-routes-unselected',
  routeSelectedCasing: 'trip-route-selected-casing',
  routeSelected: 'trip-route-selected',
  routesHit: 'trip-routes-hit',
  checkpointsSource: 'trip-checkpoints',
  selectedCheckpointSource: 'trip-checkpoint-selected',
  checkpointsNoTravel: 'trip-checkpoints-no-travel',
  checkpointsOther: 'trip-checkpoints-other-routes',
  checkpointsRoute: 'trip-checkpoints-selected-route',
  checkpointSelected: 'trip-checkpoint-selected',
  checkpointSelectedDot: 'trip-checkpoint-selected-dot',
  checkpointsHit: 'trip-checkpoints-hit',
  riskSegmentsSource: 'trip-risk-segments',
  riskSegments: 'trip-risk-segments',
  riskSegmentsUnknown: 'trip-risk-segments-unknown',
  weatherSource: 'trip-weather',
  weatherCells: 'trip-weather-cells',
  weatherNoData: 'trip-weather-no-data',
  endpointHalo: 'trip-endpoints-halo',
  endpointDot: 'trip-endpoints-dot',
  endpointLabels: 'trip-endpoints-labels',
})

export const EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] }

export function routesToGeoJson(routes, selectedRouteId) {
  return {
    type: 'FeatureCollection',
    features: routes.map((route) => ({
      type: 'Feature',
      id: route.index,
      properties: {
        id: route.id,
        label: route.label,
        color: routeColor(route.index).hex,
        selected: route.id === selectedRouteId,
        hasRisk: riskSegments(route).length > 0,
      },
      geometry: route.geometry,
    })),
  }
}

export function endpointsToGeoJson(origin, destination) {
  const features = []
  if (origin) features.push(endpointFeature(origin, 'origin', 'Origin'))
  if (destination) features.push(endpointFeature(destination, 'destination', 'Destination'))
  return { type: 'FeatureCollection', features }
}

function endpointFeature(location, role, title) {
  return {
    type: 'Feature',
    properties: { role, title },
    geometry: { type: 'Point', coordinates: [location.longitude, location.latitude] },
  }
}

export function boundsOf(routes, origin, destination) {
  const points = routes.flatMap((route) => route.geometry.coordinates)
  for (const location of [origin, destination]) if (location) points.push([location.longitude, location.latitude])
  if (points.length === 0) return null
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [lon, lat] of points) {
    west = Math.min(west, lon)
    east = Math.max(east, lon)
    south = Math.min(south, lat)
    north = Math.max(north, lat)
  }
  return [
    [west, south],
    [east, north],
  ]
}


export function checkpointsToGeoJson(routes, selectedRouteId, showAll = false) {
  const features = []
  for (const route of routes) {
    const onSelectedRoute = route.id === selectedRouteId
    if (!onSelectedRoute && !showAll) continue
    for (const checkpoint of route.checkpoints ?? []) {
      const risk = checkpointRisk(checkpoint)
      features.push({
        type: 'Feature',
        properties: {
          id: checkpoint.id,
          routeId: route.id,
          type: checkpoint.type,
          color: routeColor(route.index).hex,
          fill: risk ? getRiskLevel(risk.level).hex : '#ffffff',
          selectedRoute: onSelectedRoute,
          noTravel: risk?.level === 'NO_TRAVEL',
        },
        geometry: { type: 'Point', coordinates: [checkpoint.longitude, checkpoint.latitude] },
      })
    }
  }
  return { type: 'FeatureCollection', features }
}

export function selectedCheckpointToGeoJson(checkpoint) {
  if (!checkpoint) return EMPTY_COLLECTION
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { id: checkpoint.id },
        geometry: { type: 'Point', coordinates: [checkpoint.longitude, checkpoint.latitude] },
      },
    ],
  }
}

export function riskSegmentsToGeoJson(routes, selectedRouteId) {
  const route = routes.find((item) => item.id === selectedRouteId)
  if (!route) return EMPTY_COLLECTION
  return {
    type: 'FeatureCollection',
    features: riskSegments(route).map((segment) => {
      const level = riskLevelKey(segment.level)
      return {
        type: 'Feature',
        properties: { routeId: route.id, level, color: getRiskLevel(level).hex },
        geometry: segment.geometry,
      }
    }),
  }
}

export function weatherToGeoJson(points, values, mode) {
  if (!Array.isArray(points) || !Array.isArray(values)) return EMPTY_COLLECTION
  const features = []
  points.forEach((coordinates, index) => {
    const raw = values[index]
    const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
    const properties = { value, missing: value === null }
    if (mode === 'risk' && value !== null) properties.color = getRiskLevel(levelForScore(value)).hex
    features.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates } })
  })
  return { type: 'FeatureCollection', features }
}

const DEFAULT_WEATHER_RADIUS = ['interpolate', ['exponential', 2], ['zoom'], 3, 2, 6, 15, 9, 36]
const EARTH_CIRCUMFERENCE_M = 40_075_016.686
const METERS_PER_MILE = 1609.344
export const WEATHER_MIN_RADIUS_PX = 2.5
export const WEATHER_MAX_RADIUS_PX = 36

export function weatherRadiusMiles(corridor) {
  const across = corridor?.halfWidthMiles
  const along = corridor?.spacingMiles
  const gaps = [across, along].filter((value) => Number.isFinite(value) && value > 0)
  return gaps.length ? 0.45 * Math.min(...gaps) : null
}

export function weatherRadius(radiusMiles, latitude) {
  if (!Number.isFinite(radiusMiles) || radiusMiles <= 0 || !Number.isFinite(latitude)) return DEFAULT_WEATHER_RADIUS
  const metersPerPixelAtZoom0 = (EARTH_CIRCUMFERENCE_M * Math.cos((latitude * Math.PI) / 180)) / 512
  const pixelsAtZoom0 = (radiusMiles * METERS_PER_MILE) / metersPerPixelAtZoom0
  const stops = []
  for (let zoom = 0; zoom <= 22; zoom += 2) {
    stops.push(zoom, Math.min(WEATHER_MAX_RADIUS_PX, Math.max(WEATHER_MIN_RADIUS_PX, pixelsAtZoom0 * 2 ** zoom)))
  }
  return ['interpolate', ['exponential', 2], ['zoom'], ...stops]
}
