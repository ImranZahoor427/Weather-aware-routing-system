import { useCallback, useEffect, useRef, useState } from 'react'
import { loadTripApi } from '../services/loadTripApi'

const IDLE = { status: 'idle', result: null, error: null, trip: null, version: 0 }

export function useTripPlanner(initial = null) {
  const [state, setState] = useState(() =>
    initial ? { status: 'success', result: initial.result, error: null, trip: initial.trip, version: initial.version } : IDLE,
  )
  const controllerRef = useRef(null)
  const latestRef = useRef(0)

  useEffect(() => () => controllerRef.current?.abort(), [])

  const submit = useCallback(async (payload, trip, options = {}) => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const requestNumber = ++latestRef.current

    setState((previous) => ({ ...previous, status: 'loading', error: null, trip }))
    try {
      const { planTrip } = await loadTripApi()
      const result = await planTrip(payload, { signal: controller.signal, demoScenario: options.demoScenario })
      if (requestNumber !== latestRef.current) return null
      setState((previous) => ({ status: 'success', result, error: null, trip, version: previous.version + 1 }))
      return { result }
    } catch (error) {
      if (requestNumber !== latestRef.current || error.code === 'CANCELLED') return null
      setState((previous) => ({ ...previous, status: 'error', result: null, error, trip }))
      return { error }
    }
  }, [])

  const cancel = useCallback(() => {
    latestRef.current += 1
    controllerRef.current?.abort()
    setState((previous) => (previous.status === 'loading' ? { ...previous, status: 'idle' } : previous))
  }, [])

  const reset = useCallback(() => {
    latestRef.current += 1
    controllerRef.current?.abort()
    setState((previous) => ({ ...IDLE, version: previous.version + 1 }))
  }, [])

  return { ...state, submit, cancel, reset }
}
