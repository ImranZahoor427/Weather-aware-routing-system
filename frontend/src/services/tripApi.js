import { API_TIMEOUTS_MS } from '../constants/appConfig'
import { ApiError, apiClient } from './api'
import { isForecastResponse, isTripResponse } from './tripValidation'

export function assertTripResponse(data) {
  if (!isTripResponse(data)) {
    throw new ApiError('The server sent a response this page cannot read. Please try again.', {
      code: 'INVALID_RESPONSE',
    })
  }
  return data
}

export async function planTrip(payload, { signal, demoScenario } = {}) {
  if (__DEMO_MODE__) {
    const { demoPlanTrip } = await import('../mocks/demoApi')
    return demoPlanTrip(payload, { signal, scenario: demoScenario })
  }
  const { data } = await apiClient.post('/trips/plan/', payload, { signal, timeout: API_TIMEOUTS_MS.tripPlan })
  return assertTripResponse(data)
}

export async function recalculateCheckpoints(
  routeSetId,
  samplingIntervalMiles,
  { signal, departureTime, loadWeightLbs, refreshWeather = false } = {},
) {
  if (__DEMO_MODE__) {
    const { demoRecalculateCheckpoints } = await import('../mocks/demoApi')
    return demoRecalculateCheckpoints(routeSetId, samplingIntervalMiles, { signal })
  }
  const body = { route_set_id: routeSetId, sampling_interval_miles: samplingIntervalMiles }
  if (departureTime !== undefined) body.departure_time = departureTime
  if (loadWeightLbs !== undefined) body.load_weight_lbs = loadWeightLbs
  if (refreshWeather) body.refresh_weather = true
  const { data } = await apiClient.post('/trips/checkpoints/', body, { signal, timeout: API_TIMEOUTS_MS.recalculation })
  return assertTripResponse(data)
}

export function assertForecastResponse(data) {
  if (!isForecastResponse(data)) {
    throw new ApiError('The server sent a forecast this page cannot read. Please try again.', {
      code: 'INVALID_RESPONSE',
    })
  }
  return data
}

export async function fetchCorridorForecast(routeSetId, { signal, loadWeightLbs, refresh = false } = {}) {
  const body = { route_set_id: routeSetId }
  if (loadWeightLbs !== undefined) body.load_weight_lbs = loadWeightLbs
  if (refresh) body.refresh = true
  const { data } = await apiClient.post('/trips/forecast/', body, { signal, timeout: API_TIMEOUTS_MS.forecast })
  return assertForecastResponse(data)
}
