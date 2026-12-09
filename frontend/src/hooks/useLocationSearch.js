import { useCallback, useEffect, useState } from 'react'
import { LOCATION_SEARCH_DEBOUNCE_MS, LOCATION_SEARCH_MIN_LENGTH } from '../constants/appConfig'
import { searchLocations } from '../services/geocodingApi'

const IDLE = { status: 'idle', query: '', results: [], error: null }

export function useLocationSearch(query, { enabled = true } = {}) {
  const [state, setState] = useState(IDLE)
  const [attempt, setAttempt] = useState(0)
  const trimmed = (query ?? '').trim()
  const active = enabled && trimmed.length >= LOCATION_SEARCH_MIN_LENGTH

  useEffect(() => {
    if (!active) return undefined
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setState((previous) => ({ ...previous, status: 'loading', query: trimmed, error: null }))
      searchLocations(trimmed, { signal: controller.signal })
        .then((results) => {
          if (!controller.signal.aborted) setState({ status: 'success', query: trimmed, results, error: null })
        })
        .catch((error) => {
          if (controller.signal.aborted || error.code === 'CANCELLED') return
          setState({ status: 'error', query: trimmed, results: [], error })
        })
    }, LOCATION_SEARCH_DEBOUNCE_MS)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [trimmed, active, attempt])

  const retry = useCallback(() => setAttempt((value) => value + 1), [])

  if (!active) return { ...IDLE, retry }
  if (state.query !== trimmed) return { status: 'loading', query: trimmed, results: [], error: null, retry }
  return { ...state, retry }
}
