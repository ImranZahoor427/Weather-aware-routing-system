import { useCallback, useEffect, useRef, useState } from 'react'
import { loadTripApi } from '../services/loadTripApi'

const IDLE = { key: null, status: 'idle', data: null, error: null, refreshing: false }

export function forecastKey(routeSetId, loadWeightLbs) {
  return routeSetId ? `${routeSetId}:${loadWeightLbs ?? ''}` : null
}

export function useCorridorForecast(routeSetId, loadWeightLbs, enabled, initial = null) {
  const [state, setState] = useState(() =>
    initial?.data ? { key: initial.key, status: 'success', data: initial.data, error: null, refreshing: false } : IDLE,
  )
  const [staleData, setStaleData] = useState(null)
  const controllerRef = useRef(null)
  const latestRef = useRef(0)
  const inFlightRef = useRef(null)
  const key = forecastKey(routeSetId, loadWeightLbs)

  const request = useCallback((refresh = false) => {
    if (!key) return
    const id = ++latestRef.current
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    inFlightRef.current = key
    loadTripApi()
      .then(({ fetchCorridorForecast }) => fetchCorridorForecast(routeSetId, refresh ? { signal: controller.signal, loadWeightLbs, refresh } : { signal: controller.signal, loadWeightLbs }))
      .then(
        (data) => {
          if (id !== latestRef.current) return
          inFlightRef.current = null
          setState({ key, status: 'success', data, error: null, refreshing: false })
        },
        (error) => {
          if (id !== latestRef.current) return
          inFlightRef.current = null
          if (error?.code === 'CANCELLED') return
          setState((current) =>
            current.key === key && current.data
              ? { ...current, refreshing: false, error }
              : { key, status: 'error', data: null, error, refreshing: false },
          )
        },
      )
  }, [key, routeSetId, loadWeightLbs])

  const needsLoad = enabled && key !== null && state.key !== key
  useEffect(() => {
    if (needsLoad && inFlightRef.current !== key) request()
  }, [needsLoad, key, request])

  useEffect(
    () => () => {
      latestRef.current += 1
      inFlightRef.current = null
      controllerRef.current?.abort()
    },
    [key],
  )

  const loaded = state.data
  useEffect(() => {
    const staleAt = Date.parse(loaded?.stale_after)
    if (!Number.isFinite(staleAt)) return undefined
    const timer = setTimeout(() => setStaleData(loaded), Math.max(0, Math.min(staleAt - Date.now(), 2 ** 31 - 1)))
    return () => clearTimeout(timer)
  }, [loaded])

  const retry = useCallback(() => {
    if (!key) return
    setState({ key, status: 'loading', data: null, error: null, refreshing: false })
    request()
  }, [key, request])

  const refresh = useCallback(
    ({ force = false } = {}) => {
      if (!key) return
      setState((current) =>
        current.key === key && current.data
          ? { ...current, refreshing: true, error: null }
          : { key, status: 'loading', data: null, error: null, refreshing: false },
      )
      request(force)
    },
    [key, request],
  )

  let current = state.key === key ? state : IDLE
  if (state.key !== key && needsLoad) current = { ...IDLE, key, status: 'loading' }
  return {
    status: current.status,
    data: current.data,
    error: current.error,
    refreshing: current.refreshing,
    stale: current.data !== null && staleData === current.data,
    retry,
    refresh,
  }
}
