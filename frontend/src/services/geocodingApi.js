import { API_TIMEOUTS_MS } from '../constants/appConfig'
import { apiClient } from './api'

function isLocation(item) {
  return (
    item &&
    typeof item.label === 'string' &&
    item.label.length > 0 &&
    Number.isFinite(item.latitude) &&
    Number.isFinite(item.longitude) &&
    Math.abs(item.latitude) <= 90 &&
    Math.abs(item.longitude) <= 180
  )
}

export async function searchLocations(query, { signal } = {}) {
  if (__DEMO_MODE__) {
    const { demoSearchLocations } = await import('../mocks/demoApi')
    return (await demoSearchLocations(query, { signal })).filter(isLocation)
  }
  const { data } = await apiClient.get('/geocoding/search/', {
    params: { q: query },
    signal,
    timeout: API_TIMEOUTS_MS.geocoding,
  })
  return Array.isArray(data?.results) ? data.results.filter(isLocation) : []
}
