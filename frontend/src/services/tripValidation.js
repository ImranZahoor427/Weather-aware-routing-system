const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

export function isTripResponse(data) {
  return (
    isObject(data) &&
    Array.isArray(data.routes) &&
    data.routes.every((route) => isObject(route) && typeof route.id === 'string' && route.id.length > 0) &&
    new Set(data.routes.map((route) => route.id)).size === data.routes.length
  )
}

export function isForecastResponse(data) {
  return (
    isObject(data) &&
    typeof data.reference_time === 'string' &&
    Array.isArray(data.points) &&
    isObject(data.layers) &&
    typeof data.status === 'string'
  )
}
