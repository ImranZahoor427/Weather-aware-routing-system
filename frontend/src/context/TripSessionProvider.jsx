import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMatch } from 'react-router'
import { ROUTES } from '../constants/appConfig'
import { DEFAULT_WEATHER_MODE } from '../constants/weatherLayers'
import { useCheckpointRecalculation } from '../hooks/useCheckpointRecalculation'
import { forecastKey, useCorridorForecast } from '../hooks/useCorridorForecast'
import { useTripPlanner } from '../hooks/useTripPlanner'
import { clearForecast, clearTrip, readTripSession, saveForecast, saveTrip, saveUi } from '../utils/tripSession'
import { TripSessionContext } from './tripSessionContext'
import { DEFAULT_WEATHER_OPACITY, freshForm, UI_SAVE_DELAY_MS } from './tripSessionDefaults'

const EMPTY_SET = new Set()

export default function TripSessionProvider({ children }) {
  const [restored] = useState(() => (__DEMO_MODE__ ? null : readTripSession()))
  const restoredUi = restored?.planner ? restored.ui : null
  const plannerOpen = Boolean(useMatch(ROUTES.plan))

  const planner = useTripPlanner(restored?.planner)
  const result = planner.status === 'success' ? planner.result : null
  const recalc = useCheckpointRecalculation(planner.version, result?.route_set, planner.trip, restored?.recalc)
  const tripUpdating = recalc.status === 'loading' && recalc.kind === 'trip'
  const trip = tripUpdating ? recalc.requestedTrip : (recalc.shown?.trip ?? planner.trip)

  const [form, setForm] = useState(() => restored?.ui?.form ?? freshForm())
  const [view, setView] = useState(() => (restoredUi ? restoredUi.view : restored?.planner ? 'results' : 'form'))
  const [submittedKey, setSubmittedKey] = useState(() => restoredUi?.submittedKey ?? null)
  const [selection, setSelection] = useState(() => ({ result: restored?.planner?.result ?? null, routeId: restoredUi?.routeId ?? null }))
  const [hidden, setHidden] = useState(() => ({
    result: restored?.planner?.result ?? null,
    ids: restoredUi?.hiddenRouteIds?.length ? new Set(restoredUi.hiddenRouteIds) : EMPTY_SET,
  }))
  const [showAllCheckpoints, setShowAllCheckpoints] = useState(() => restoredUi?.showAllCheckpoints ?? false)
  const [weatherModeId, setWeatherModeId] = useState(() => restored?.ui?.weather.mode ?? DEFAULT_WEATHER_MODE)
  const [weatherHour, setWeatherHour] = useState(() => restoredUi?.weather.hour ?? 0)
  const [weatherVisible, setWeatherVisible] = useState(() => restored?.ui?.weather.visible ?? true)
  const [weatherOpacity, setWeatherOpacity] = useState(() => restored?.ui?.weather.opacity ?? DEFAULT_WEATHER_OPACITY)
  const [weatherScope, setWeatherScope] = useState(() => restoredUi?.weather.scope ?? 'route')
  const [legendOpen, setLegendOpen] = useState(() => restored?.ui?.legendOpen ?? null)

  const routeSetId = __DEMO_MODE__ ? null : (result?.route_set?.id ?? null)
  const forecast = useCorridorForecast(
    routeSetId,
    trip?.loadWeightLbs,
    plannerOpen && view === 'weather' && Boolean(result) && !tripUpdating,
    restored?.forecast,
  )
  const currentForecastKey = forecastKey(routeSetId, trip?.loadWeightLbs)

  const [tripStorage, setTripStorage] = useState(null)
  const savedTripRef = useRef(
    restored?.planner ? [restored.planner.result, restored.planner.trip, restored.planner.version, restored.recalc?.shown ?? null] : null,
  )
  const savedForecastRef = useRef(restored?.forecast?.data ?? null)
  useEffect(() => {
    if (__DEMO_MODE__ || planner.status === 'loading') return
    if (planner.status !== 'success') {
      clearTrip()
      savedTripRef.current = null
      savedForecastRef.current = null
      queueMicrotask(() => setTripStorage(null))
      return
    }
    const identity = [planner.result, planner.trip, planner.version, recalc.shown ?? null]
    if (savedTripRef.current?.every((item, index) => item === identity[index])) return
    savedTripRef.current = identity
    const snapshot = {
      result: planner.result,
      trip: planner.trip,
      version: planner.version,
      recalc: recalc.shown ? { key: planner.version, kind: recalc.kind, shown: recalc.shown } : null,
    }
    let outcome = saveTrip(snapshot)
    if (!outcome.saved && outcome.reason === 'quota') {
      clearForecast()
      savedForecastRef.current = null
      outcome = saveTrip(snapshot)
    }
    queueMicrotask(() => setTripStorage(outcome))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planner.status, planner.result, planner.trip, planner.version, recalc.shown])

  useEffect(() => {
    if (__DEMO_MODE__ || planner.status === 'loading') return
    if (forecast.data && currentForecastKey) {
      if (savedForecastRef.current === forecast.data) return
      savedForecastRef.current = forecast.data
      saveForecast(currentForecastKey, forecast.data)
    } else if (forecast.status !== 'loading') {
      savedForecastRef.current = null
      clearForecast()
    }
  }, [forecast.data, forecast.status, currentForecastKey, planner.status])

  const uiSnapshot = useMemo(
    () => ({
      form,
      submittedKey,
      view,
      routeId: selection.result === result ? selection.routeId : null,
      hiddenRouteIds: hidden.result === result ? [...hidden.ids] : [],
      showAllCheckpoints,
      weather: { mode: weatherModeId, hour: weatherHour, visible: weatherVisible, opacity: weatherOpacity, scope: weatherScope },
      legendOpen,
    }),
    [form, submittedKey, view, selection, hidden, result, showAllCheckpoints, weatherModeId, weatherHour, weatherVisible, weatherOpacity, weatherScope, legendOpen],
  )
  const pendingUiRef = useRef(null)
  useEffect(() => {
    if (__DEMO_MODE__) return undefined
    pendingUiRef.current = uiSnapshot
    const timer = setTimeout(() => {
      saveUi(uiSnapshot)
      pendingUiRef.current = null
    }, UI_SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [uiSnapshot])
  useEffect(() => {
    if (__DEMO_MODE__) return undefined
    const flush = () => {
      if (!pendingUiRef.current) return
      saveUi(pendingUiRef.current)
      pendingUiRef.current = null
    }
    const onVisibility = () => document.visibilityState === 'hidden' && flush()
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  const plannerReset = planner.reset
  const startNewTrip = useCallback(() => {
    plannerReset()
    clearTrip()
    setForm((current) => freshForm(current.demoScenario))
    setView('form')
    setSubmittedKey(null)
    setSelection({ result: null, routeId: null })
    setHidden({ result: null, ids: EMPTY_SET })
    setShowAllCheckpoints(false)
    setWeatherHour(0)
    setWeatherScope('route')
  }, [plannerReset])

  const value = useMemo(
    () => ({
      planner,
      recalc,
      forecast,
      result,
      trip,
      tripUpdating,
      form,
      setForm,
      view,
      setView,
      submittedKey,
      setSubmittedKey,
      selection,
      setSelection,
      hidden,
      setHidden,
      showAllCheckpoints,
      setShowAllCheckpoints,
      weather: {
        modeId: weatherModeId,
        setModeId: setWeatherModeId,
        hour: weatherHour,
        setHour: setWeatherHour,
        visible: weatherVisible,
        setVisible: setWeatherVisible,
        opacity: weatherOpacity,
        setOpacity: setWeatherOpacity,
        scope: weatherScope,
        setScope: setWeatherScope,
      },
      legendOpen,
      setLegendOpen,
      startNewTrip,
      tripStorage,
    }),
    [planner, recalc, forecast, result, trip, tripUpdating, form, view, submittedKey, selection, hidden, showAllCheckpoints, weatherModeId, weatherHour, weatherVisible, weatherOpacity, weatherScope, legendOpen, startNewTrip, tripStorage],
  )

  return <TripSessionContext.Provider value={value}>{children}</TripSessionContext.Provider>
}
