import { useCallback, useEffect, useRef, useState } from 'react'
import { loadTripApi } from '../services/loadTripApi'

const WEATHER_STATUS_RANK = { unavailable: 0, partial: 1, complete: 2 }

export const WEATHER_REFRESH_INCOMPLETE = {
  code: 'WEATHER_REFRESH_INCOMPLETE',
  message: 'New forecasts could not be retrieved for every checkpoint, so the previous weather is kept.',
}

const INITIAL = {
  key: null,
  status: 'idle',
  kind: null,
  requestedInterval: null,
  requestedTrip: null,
  shown: null,
  error: null,
}

export function useCheckpointRecalculation(planKey, routeSet, baseTrip, initial = null) {
  const [state, setState] = useState(() =>
    initial?.shown
      ? {
          ...INITIAL,
          key: initial.key,
          status: 'success',
          kind: initial.kind ?? 'interval',
          requestedInterval: initial.shown.interval,
          requestedTrip: initial.shown.trip,
          shown: initial.shown,
        }
      : INITIAL,
  )
  const controllerRef = useRef(null)
  const latestRef = useRef(0)
  const shownTripRef = useRef(initial?.shown?.trip ?? null)
  const planKeyRef = useRef(planKey)

  useEffect(() => () => controllerRef.current?.abort(), [])

  useEffect(() => {
    if (planKeyRef.current === planKey) return
    planKeyRef.current = planKey
    latestRef.current += 1
    controllerRef.current?.abort()
    shownTripRef.current = null
  }, [planKey])

  const recalculate = useCallback(
    async (interval, { kind = 'interval', trip = null, refreshWeather = false, minimumStatus = null } = {}) => {
      controllerRef.current?.abort()
      const requestNumber = ++latestRef.current
      const keep = (previous) => (previous.key === planKey ? previous.shown : null)
      const target = { ...(trip ?? shownTripRef.current ?? baseTrip), samplingIntervalMiles: interval }
      if (!routeSet?.id) {
        const error = { code: 'ROUTE_DATA_EXPIRED', message: 'The route data for this trip is not available.' }
        setState((previous) => ({
          key: planKey, status: 'expired', kind, requestedInterval: interval, requestedTrip: target, shown: keep(previous), error: null,
        }))
        return { error }
      }
      const controller = new AbortController()
      controllerRef.current = controller
      setState((previous) => ({
        key: planKey, status: 'loading', kind, requestedInterval: interval, requestedTrip: target, shown: keep(previous), error: null,
      }))
      const options = { signal: controller.signal }
      if (refreshWeather) options.refreshWeather = true
      if (baseTrip && target.departureInstantMs !== baseTrip.departureInstantMs) options.departureTime = target.departureTime
      if (baseTrip && target.loadWeightLbs !== baseTrip.loadWeightLbs) options.loadWeightLbs = target.loadWeightLbs
      try {
        const { recalculateCheckpoints } = await loadTripApi()
        const data = await recalculateCheckpoints(routeSet.id, interval, options)
        if (requestNumber !== latestRef.current) return null
        if (refreshWeather && (WEATHER_STATUS_RANK[data.weather_analysis_status] ?? 0) < (WEATHER_STATUS_RANK[minimumStatus] ?? 0)) {
          const error = WEATHER_REFRESH_INCOMPLETE
          setState((previous) => ({
            key: planKey, status: 'error', kind, requestedInterval: interval, requestedTrip: target, shown: keep(previous), error,
          }))
          return { error }
        }
        const routes = Object.fromEntries((data.routes ?? []).map((route) => [route.id, route]))
        const shownTrip = { ...target, samplingIntervalMiles: data.sampling_interval_miles }
        shownTripRef.current = shownTrip
        setState({
          key: planKey,
          status: 'success',
          kind,
          requestedInterval: data.sampling_interval_miles,
          requestedTrip: shownTrip,
          shown: {
            interval: data.sampling_interval_miles,
            trip: shownTrip,
            routes,
            weather: data.weather ?? null,
            warnings: data.warnings ?? [],
            recommendation: data.recommendation ?? null,
          },
          error: null,
        })
        return { data }
      } catch (error) {
        if (requestNumber !== latestRef.current || error.code === 'CANCELLED') return null
        setState((previous) => ({
          key: planKey,
          status: error.code === 'ROUTE_DATA_EXPIRED' ? 'expired' : 'error',
          kind,
          requestedInterval: interval,
          requestedTrip: target,
          shown: keep(previous),
          error,
        }))
        return { error }
      }
    },
    [planKey, routeSet, baseTrip],
  )

  const cancel = useCallback(() => {
    latestRef.current += 1
    controllerRef.current?.abort()
    setState((previous) =>
      previous.status === 'loading'
        ? {
            ...previous,
            status: previous.shown ? 'success' : 'idle',
            requestedInterval: previous.shown?.interval ?? null,
            requestedTrip: previous.shown?.trip ?? null,
          }
        : previous,
    )
  }, [])

  const current = state.key === planKey ? state : INITIAL
  return { ...current, recalculate, cancel }
}
