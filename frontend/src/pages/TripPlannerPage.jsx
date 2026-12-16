import { ArrowLeft, ArrowRight, Info, Pencil } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Button from '../components/common/Button'
import ErrorState from '../components/common/ErrorState'
import Note from '../components/common/Note'
import Loader from '../components/common/Loader'
import ServerStatusNotice from '../components/common/ServerStatusNotice'
import DemoModeBanner from '../components/demo/DemoModeBanner'
import { NoTravelWarning, RecommendationBanner } from '../components/risk/RecommendationStatus'
import RouteComparison from '../components/routes/RouteComparison'
import RouteDetails, { TABLE_MEDIA_QUERY } from '../components/routes/RouteDetails'
import TripAnalysisSummary from '../components/routes/TripAnalysisSummary'
import TripStatusNotice from '../components/routes/TripStatusNotice'
import WorkspaceTabs from '../components/routes/WorkspaceTabs'
import { weatherRadiusMiles } from '../components/map/mapData'
import RouteList, { RouteListSkeleton } from '../components/trip/RouteList'
import TripForm from '../components/trip/TripForm'
import TripSummary from '../components/trip/TripSummary'
import WeatherAttribution from '../components/weather/WeatherAttribution'
import WeatherMapPanel from '../components/weather/WeatherMapPanel'
import WeatherWarning from '../components/weather/WeatherWarning'
import { fieldErrorsFromApi, tripFormKey, validateTripForm } from '../components/trip/tripFormModel'
import { APP_NAME } from '../constants/appConfig'
import { weatherMode } from '../constants/weatherLayers'
import { useTripSession } from '../context/tripSessionContext'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useServerWarmup } from '../hooks/useServerWarmup'
import { useTimeReached } from '../hooks/useTimeReached'
import { retryAfterSeconds } from '../services/api'
import { corridorIndices, forecastTimeLabel, heatmapValues, pickValues, readHeatmap } from '../utils/heatmapData'
import { readRecommendation } from '../utils/riskData'
import { formatEtaParts } from '../utils/dateTime'
import { prefersReducedMotion } from '../utils/scroll'
import { oldestWeatherFetchMs, WEATHER_FRESH_FOR_MS } from '../utils/tripFreshness'

const RouteMap = lazy(() => import('../components/map/RouteMap'))

const NO_ROUTE_TITLES = {
  origin_not_routable: 'No truck road near the origin',
  destination_not_routable: 'No truck road near the destination',
  route_too_long: 'This trip is too long to route',
}

const PLACE_KINDS = { feature: 'a geographical feature', region: 'a broad area such as a county or state' }

function noRouteDetails(error) {
  const reason = error.details?.reason
  const kind = PLACE_KINDS[error.details?.location_kind] ? error.details.location_kind : null
  let field = null
  if (reason === 'origin_not_routable') field = 'origin'
  else if (reason === 'destination_not_routable') field = 'destination'
  else if (reason === 'no_route' && ['origin', 'destination'].includes(error.details?.waypoint)) field = error.details.waypoint
  let message = NO_ROUTE_REASONS[reason] ?? NO_ROUTE_REASONS.no_route
  if (kind && field && reason === 'no_route') {
    message = `No truck route reaches this ${field}, which is ${PLACE_KINDS[kind]}. Select a nearby town, street or address.`
  } else if (kind === 'feature' && field) {
    message = `This ${field} is a geographical feature with no truck road nearby. Select a nearby town or road.`
  } else if (kind === 'region' && field) {
    message = `This ${field} is a broad area such as a county or state. Select a town, street or address in it.`
  }
  return { title: NO_ROUTE_TITLES[reason] ?? 'No truck route found', message, field }
}

const NO_ROUTE_REASONS = {
  origin_not_routable: "We couldn't find an accessible truck road near the origin. Try selecting a nearby street or town.",
  destination_not_routable:
    "We couldn't find an accessible truck road near the destination. Try selecting a nearby street or town.",
  no_route: 'No accessible truck route connects these locations. Try different locations.',
  route_too_long:
    'This trip is longer than the routing service supports (about 6,000 km or 3,700 mi). Choose closer locations.',
}

function describeError(error) {
  const wait = retryAfterSeconds(error)
  switch (error.code) {
    case 'VALIDATION_ERROR':
      return { title: 'Some trip details need attention', message: 'Check the highlighted fields.', retry: false }
    case 'NO_ROUTE_FOUND':
      return { ...noRouteDetails(error), retry: false }
    case 'RATE_LIMITED':
      return {
        title: 'Too many requests',
        message: wait ? `Please wait ${wait} seconds, then try again.` : 'Please wait a moment, then try again.',
        retry: true,
      }
    case 'UPSTREAM_RATE_LIMITED':
      return {
        title: 'Weather or routing service temporarily busy',
        message: 'The service has reached its usage limit for now. Please try again shortly.',
        retry: true,
      }
    case 'TIMEOUT':
      return {
        title: 'The analysis took too long',
        message:
          'The server did not answer in time. It may still be busy with the routing and weather services; please try again in a moment.',
        retry: true,
      }
    case 'NETWORK_ERROR':
      return { title: 'The planning service could not be reached', message: error.message, retry: true }
    case 'INVALID_RESPONSE':
      return { title: 'The results could not be read', message: error.message, retry: true }
    case 'SERVICE_UNAVAILABLE':
    case 'UPSTREAM_UNAVAILABLE':
    case 'UPSTREAM_TIMEOUT':
    case 'UPSTREAM_ERROR':
    case 'INVALID_UPSTREAM_RESPONSE':
      return { title: 'Weather or routing service temporarily unavailable', message: error.message, retry: true }
    case 'DEMO_SAMPLE_ONLY':
      return { title: 'Demo mode uses one sample trip', message: error.message, retry: false }
    case 'PROVIDER_NOT_CONFIGURED':
    case 'PROVIDER_AUTH_FAILED':
      return { title: 'Route planning is unavailable', message: error.message, retry: false }
    default:
      return { title: 'Routes could not be loaded', message: error.message, retry: true }
  }
}

function focusField(id) {
  const field = document.getElementById(id)
  if (!field) return
  field.focus()
  field.select?.()
  field.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' })
}

function warningText(warning) {
  if (warning.code === 'FEWER_ROUTES_AVAILABLE') {
    const available = warning.details?.available
    return available === 1
      ? 'Only one truck route is available between these locations.'
      : `Only ${available} distinct truck routes are available between these locations, not three.`
  }
  if (warning.code === 'LOCATION_ADJUSTED') return locationAdjustedText(warning)
  if (warning.code === 'DUPLICATE_ROUTES_REMOVED')
    return 'Routes that were identical or nearly identical to another route are shown once.'
  if (warning.code === 'CHECKPOINT_ANALYSIS_FAILED')
    return 'Checkpoints could not be calculated for some routes. Their route, distance and travel time are still shown.'
  if (warning.code === 'PROVIDER_ROUTE_NOTICES')
    return 'The routing service added notes to some routes (for example restricted or toll sections). Check local truck regulations before travel.'
  return null
}

function locationAdjustedText(warning) {
  const locations = Array.isArray(warning.details?.locations) ? warning.details.locations : []
  const parts = locations
    .filter((item) => ['origin', 'destination'].includes(item?.waypoint) && Number.isFinite(item?.distance_meters))
    .map(
      (item) =>
        `The ${item.waypoint} is ${formatDistance(item.distance_meters)} from the nearest truck road, so the route ${item.waypoint === 'origin' ? 'starts' : 'ends'} there.`,
    )
  if (parts.length === 0) return null
  return `${parts.join(' ')} If that is not the right place, edit the trip and choose a nearby street or town.`
}

function formatDistance(meters) {
  const miles = meters / 1609.344
  return `${Math.round(meters).toLocaleString('en-US')} m (${miles < 0.1 ? '<0.1' : miles.toFixed(1)} mi)`
}

const isWeatherWarning = (warning) => warning.code?.startsWith('WEATHER_')

// Informational warnings shown in the Notes box under the route list instead of as banners above it.
const NOTE_WARNING_CODES = new Set(['FEWER_ROUTES_AVAILABLE', 'DUPLICATE_ROUTES_REMOVED'])
const TRUCK_RESTRICTIONS_NOTE = 'Truck height, weight and hazardous-cargo restrictions are not checked on these routes.'

function endpointKey(location) {
  return location ? `${location.latitude},${location.longitude}` : '-'
}

function sameEndpoint(a, b) {
  return Boolean(a && b) && a.label === b.label && a.latitude === b.latitude && a.longitude === b.longitude
}

function routeSetUsable(result, nowMs = Date.now()) {
  const expires = Date.parse(result?.route_set?.expires_at ?? '')
  return Boolean(result?.route_set?.id) && Number.isFinite(expires) && expires - nowMs > 5_000
}

function weatherStatusOf(routes) {
  const statuses = new Set((routes ?? []).map((route) => route.weather_analysis_status).filter(Boolean))
  if (statuses.size === 0) return null
  if (statuses.size === 1 && statuses.has('complete')) return 'complete'
  if (statuses.size === 1 && statuses.has('unavailable')) return 'unavailable'
  return 'partial'
}

const VIEW_TITLES = {
  results: 'Route Options',
  compare: 'Route Comparison',
  weather: 'Weather Map',
  summary: 'Trip Summary',
}

const EMPTY_SET = new Set()

export default function TripPlannerPage() {
  const server = useServerWarmup({ enabled: !__DEMO_MODE__ })
  const session = useTripSession()
  const {
    planner,
    recalc,
    forecast,
    result,
    trip,
    tripUpdating,
    form,
    setForm,
    view,
    submittedKey,
    setSubmittedKey,
    selection,
    setSelection,
    hidden,
    setHidden,
    showAllCheckpoints,
    setShowAllCheckpoints,
    legendOpen,
    setLegendOpen,
    startNewTrip,
  } = session
  const setViewState = session.setView
  const {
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
  } = session.weather
  const [errors, setErrors] = useState({})
  const [checkpointSelection, setCheckpointSelection] = useState({ key: null, id: null })
  const [weatherPlaying, setWeatherPlaying] = useState(false)
  const [updateError, setUpdateError] = useState(null)
  const [weatherUpdated, setWeatherUpdated] = useState(null)
  const updatingWeatherRef = useRef(false)
  const headingRef = useRef(null)
  const alertRef = useRef(null)
  const mapAreaRef = useRef(null)
  const returnFocusRef = useRef(null)
  const wide = useMediaQuery(TABLE_MEDIA_QUERY)

  const setView = useCallback((next) => {
    setWeatherPlaying(false)
    setViewState(next)
  }, [setViewState])

  const inResults = view !== 'form'
  const showingResults = inResults && (planner.status === 'loading' || planner.status === 'success')
  const busy = planner.status === 'loading' || tripUpdating
  const overrides = recalc.shown?.routes
  const departureChanged =
    Boolean(recalc.shown?.trip && planner.trip) && recalc.shown.trip.departureInstantMs !== planner.trip.departureInstantMs
  const routes = useMemo(() => {
    const base = showingResults && result && !tripUpdating ? result.routes : []
    if (!overrides) return base
    return base.map((route) => {
      const override = overrides[route.id]
      if (!override) return route
      return departureChanged ? { ...route, ...override, arrival_time: null } : { ...route, ...override }
    })
  }, [showingResults, result, overrides, tripUpdating, departureChanged])
  const selectedRouteId =
    selection.result === result && routes.some((route) => route.id === selection.routeId)
      ? selection.routeId
      : (routes[0]?.id ?? null)
  const detailsRoute = view === 'details' ? routes.find((route) => route.id === selectedRouteId) : null
  const showingDetails = Boolean(detailsRoute)
  const shownInterval = recalc.shown?.interval ?? routes[0]?.sampling_interval_miles ?? trip?.samplingIntervalMiles
  const requestedInterval = recalc.requestedInterval ?? shownInterval
  const checkpointKey = `${planner.version}:${shownInterval}`
  const selectedCheckpointId = checkpointSelection.key === checkpointKey ? checkpointSelection.id : null
  const timeZone = trip?.timeZone ?? 'UTC'
  const canReturnToResults = planner.status === 'success' && submittedKey === tripFormKey(form)

  const recommendation = useMemo(
    () => readRecommendation(recalc.shown ? recalc.shown.recommendation : result?.recommendation, routes),
    [recalc.shown, result, routes],
  )
  const recommendedRouteId = recommendation.status === 'recommended' ? recommendation.routeId : null
  const hiddenForResult = hidden.result === result ? hidden.ids : EMPTY_SET
  const hiddenRouteIds = useMemo(
    () =>
      showingDetails && hiddenForResult.has(selectedRouteId)
        ? new Set([...hiddenForResult].filter((id) => id !== selectedRouteId))
        : hiddenForResult,
    [showingDetails, hiddenForResult, selectedRouteId],
  )

  const toggleRouteOnMap = useCallback(
    (routeId) =>
      setHidden((current) => {
        const ids = new Set(current.result === result ? current.ids : [])
        if (ids.has(routeId)) ids.delete(routeId)
        else ids.add(routeId)
        return { result, ids }
      }),
    [result, setHidden],
  )

  const selectRoute = useCallback((routeId) => setSelection({ result, routeId }), [result, setSelection])

  const handleFormChange = useCallback(
    (next) => {
      setErrors((current) => {
        const remaining = { ...current }
        for (const key of Object.keys(next)) if (next[key] !== form[key]) delete remaining[key]
        return remaining
      })
      setForm(next)
    },
    [form, setForm],
  )

  const plan = useCallback(
    async (formToPlan, { keepRouteId = null } = {}) => {
      const validation = validateTripForm(formToPlan)
      if (validation.errors) {
        setErrors(validation.errors)
        setView('form')
        return { error: { code: 'VALIDATION_ERROR' } }
      }
      setErrors({})
      setUpdateError(null)
      if (
        !__DEMO_MODE__ &&
        !keepRouteId &&
        planner.status === 'success' &&
        routeSetUsable(planner.result) &&
        sameEndpoint(planner.trip?.origin, validation.trip.origin) &&
        sameEndpoint(planner.trip?.destination, validation.trip.destination)
      ) {
        setCheckpointSelection({ key: null, id: null })
        setView('results')
        const update = await recalc.recalculate(validation.trip.samplingIntervalMiles, { kind: 'trip', trip: validation.trip })
        if (update === null) return
        if (update.data) {
          setSubmittedKey(tripFormKey(formToPlan))
          return
        }
        if (update.error.code !== 'ROUTE_DATA_EXPIRED') {
          setView('form')
          setUpdateError(update.error)
          if (update.error.code === 'VALIDATION_ERROR') setErrors(fieldErrorsFromApi(update.error.details))
          return
        }
      }
      setSubmittedKey(tripFormKey(formToPlan))
      if (!keepRouteId) setView('results')
      const outcome = await planner.submit(validation.payload, validation.trip, { demoScenario: formToPlan.demoScenario })
      if (outcome?.error) {
        setView('form')
        if (outcome.error.code === 'VALIDATION_ERROR') setErrors(fieldErrorsFromApi(outcome.error.details))
      } else if (outcome?.result && keepRouteId) {
        setSelection({ result: outcome.result, routeId: keepRouteId })
      }
      return outcome
    },
    [planner, recalc, setView, setSubmittedKey, setSelection],
  )

  const handleSubmit = useCallback(() => plan(form), [plan, form])

  const newTrip = useCallback(() => {
    setErrors({})
    setUpdateError(null)
    setCheckpointSelection({ key: null, id: null })
    setWeatherPlaying(false)
    startNewTrip()
  }, [startNewTrip])

  const handleIntervalChange = useCallback(
    (interval) => {
      const next = { ...form, samplingInterval: interval }
      setForm(next)
      setSubmittedKey(tripFormKey(next))
      setCheckpointSelection({ key: null, id: null })
      recalc.recalculate(interval)
    },
    [form, recalc, setForm, setSubmittedKey],
  )

  const handleRetryWeather = useCallback(
    () => recalc.recalculate(shownInterval, { kind: 'weather' }),
    [recalc, shownInterval],
  )

  const handleChangeDeparture = useCallback(() => {
    setCheckpointSelection({ key: null, id: null })
    setView('form')
    requestAnimationFrame(() => {
      const field = document.getElementById('departure-date')
      field?.focus()
      field?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' })
    })
  }, [setView])

  const handleRegenerate = useCallback(
    () => plan({ ...form, samplingInterval: requestedInterval ?? form.samplingInterval }, { keepRouteId: selectedRouteId }),
    [plan, form, requestedInterval, selectedRouteId],
  )

  const selectCheckpoint = useCallback(
    (checkpointId, routeId) => {
      setCheckpointSelection({ key: checkpointKey, id: checkpointId })
      if (routeId && routeId !== selectedRouteId) setSelection({ result, routeId })
    },
    [checkpointKey, selectedRouteId, result, setSelection],
  )

  const selectCheckpointFromList = useCallback(
    (checkpointId) => {
      selectCheckpoint(checkpointId)
      if (checkpointId && !wide) {
        mapAreaRef.current?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' })
      }
    },
    [selectCheckpoint, wide],
  )

  const openDetails = useCallback(
    (routeId) => {
      selectRoute(routeId)
      setView('details')
    },
    [selectRoute, setView],
  )

  const reviewRoute = useCallback(
    (routeId, checkpointId = null) => {
      openDetails(routeId)
      setCheckpointSelection({ key: checkpointKey, id: checkpointId })
    },
    [openDetails, checkpointKey],
  )

  const backToRoutes = useCallback(() => {
    returnFocusRef.current = selectedRouteId
    setCheckpointSelection({ key: null, id: null })
    setView('results')
  }, [selectedRouteId, setView])

  const changeView = useCallback(
    (next) => {
      setCheckpointSelection({ key: null, id: null })
      setView(next)
    },
    [setView],
  )

  const editTrip = useCallback(() => {
    if (planner.status === 'loading') planner.cancel()
    if (tripUpdating) recalc.cancel()
    setView('form')
  }, [planner, recalc, tripUpdating, setView])


  useEffect(() => {
    if (view === 'form') return
    window.scrollTo({ top: 0, behavior: 'instant' })
    const returnTo = view === 'results' && returnFocusRef.current
    returnFocusRef.current = null
    const button = returnTo && document.getElementById(`${returnTo}-details-button`)
    if (button) button.focus({ preventScroll: true })
    else headingRef.current?.focus({ preventScroll: true })
  }, [planner.version, view])

  useEffect(() => {
    if ((planner.status === 'error' || updateError) && view === 'form') alertRef.current?.focus()
  }, [planner.status, planner.error, updateError, view])

  const mapOrigin = showingResults ? trip?.origin : form.origin.location
  const mapDestination = showingResults ? trip?.destination : form.destination.location
  const fitKey = showingResults
    ? result
      ? showingDetails
        ? `details-${planner.version}-${selectedRouteId}`
        : `results-${planner.version}`
      : `pending-${endpointKey(mapOrigin)}|${endpointKey(mapDestination)}`
    : `form-${endpointKey(mapOrigin)}|${endpointKey(mapDestination)}`

  const formError = planner.status === 'error' ? planner.error : updateError
  let alert = null
  if (!showingResults && formError) {
    const described = describeError(formError)
    alert = (
      <div ref={alertRef} tabIndex={-1} className="scroll-mt-24 focus:outline-none">
        <ErrorState
          title={described.title}
          message={described.message}
          requestId={formError.requestId}
          onRetry={described.retry ? handleSubmit : undefined}
          action={
            described.field
              ? {
                  label: described.field === 'origin' ? 'Change origin' : 'Change destination',
                  onClick: () => focusField(`${described.field}-input`),
                }
              : null
          }
        />
      </div>
    )
  } else if (Object.keys(errors).length > 0) {
    alert = (
      <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
        Please correct the highlighted {Object.keys(errors).length === 1 ? 'field' : 'fields'}.
      </p>
    )
  }

  const warnings = (result?.warnings ?? [])
    .filter((warning) => !isWeatherWarning(warning))
    .map((warning) => ({ ...warning, text: warningText(warning) }))
    .filter((warning) => warning.text)
  const bannerWarnings = warnings.filter((warning) => !NOTE_WARNING_CODES.has(warning.code))
  const resultNotes = [...warnings.filter((warning) => NOTE_WARNING_CODES.has(warning.code)).map((warning) => warning.text), TRUCK_RESTRICTIONS_NOTE]
  const tripWeather = recalc.shown?.weather ?? result?.weather ?? null
  const weatherBusy = recalc.status === 'loading'
  const weatherFetchedMs = useMemo(() => oldestWeatherFetchMs(routes), [routes])
  const weatherStale = useTimeReached(weatherFetchedMs === null ? null : weatherFetchedMs + WEATHER_FRESH_FOR_MS)
  const departurePassed = useTimeReached(result ? trip?.departureInstantMs : null)
  const retrievedParts = weatherFetchedMs === null ? null : formatEtaParts(weatherFetchedMs, trip?.timeZone ?? 'UTC')
  const retrievedLabel = retrievedParts ? `${retrievedParts.shortDate}, ${retrievedParts.time} ${retrievedParts.zone}` : null
  const showWeatherUpdated = weatherUpdated !== null && weatherUpdated === weatherFetchedMs && !weatherStale

  const updateWeather = useCallback(async () => {
    if (updatingWeatherRef.current || busy || weatherBusy) return
    updatingWeatherRef.current = true
    setWeatherUpdated(null)
    try {
      let outcome = null
      if (routeSetUsable(planner.result)) {
        outcome = await recalc.recalculate(shownInterval, {
          kind: 'weather',
          refreshWeather: true,
          minimumStatus: weatherStatusOf(routes),
        })
      }
      if (!outcome || outcome.error?.code === 'ROUTE_DATA_EXPIRED') outcome = await handleRegenerate()
      const fresh = outcome?.data?.routes ?? outcome?.result?.routes
      if (!fresh) return
      const fetchedMs = oldestWeatherFetchMs(fresh)
      if (fetchedMs === null || (weatherFetchedMs !== null && fetchedMs <= weatherFetchedMs)) return
      setWeatherPlaying(false)
      setWeatherHour(0)
      if (outcome.data && forecast.data) forecast.refresh({ force: true })
      setWeatherUpdated(fetchedMs)
    } finally {
      updatingWeatherRef.current = false
    }
  }, [busy, weatherBusy, planner.result, recalc, shownInterval, routes, handleRegenerate, weatherFetchedMs, setWeatherHour, forecast])

  const regenerating = view === 'details' && planner.status === 'loading'
  const resultsReady = showingResults && planner.status === 'success' && !tripUpdating
  const workspaceView = resultsReady && VIEW_TITLES[view] ? view : 'results'
  const viewTitle = VIEW_TITLES[workspaceView]
  const pageTitle = showingDetails ? `${detailsRoute.label} Details` : showingResults ? viewTitle : 'Plan a Trip'
  const demoInfo = __DEMO_MODE__ && result?.demo ? result.demo : null

  const routeSetId = result?.route_set?.id ?? null
  const heatmap = useMemo(() => readHeatmap(__DEMO_MODE__ ? result?.heatmap : forecast.data), [result, forecast.data])
  const shownHour = Math.min(weatherHour, heatmap?.maxHour ?? weatherHour)
  let forecastState = 'ready'
  if (__DEMO_MODE__) forecastState = heatmap ? 'ready' : 'none'
  else if (!routeSetId) forecastState = 'none'
  else if (forecast.status === 'idle' || forecast.status === 'loading') forecastState = 'loading'
  else if (forecast.status === 'error') forecastState = 'error'
  else if (!heatmap || heatmap.status === 'unavailable' || heatmap.points.length === 0) forecastState = 'unavailable'
  const forecastWarnings = Array.isArray(forecast.data?.warnings)
    ? forecast.data.warnings.filter((warning) => typeof warning?.code === 'string' && typeof warning?.message === 'string')
    : []
  const corridorRouteId = weatherScope === 'route' ? selectedRouteId : null
  const corridorPoints = useMemo(() => {
    const indices = corridorIndices(heatmap, corridorRouteId)
    const points = pickValues(heatmap?.points, indices) ?? []
    const latitude = points.length ? points.reduce((sum, point) => sum + point[1], 0) / points.length : null
    return { indices, points, latitude }
  }, [heatmap, corridorRouteId])
  const weatherKey = weatherMode(weatherModeId).key
  const hourValues = heatmap ? heatmapValues(heatmap, weatherKey, shownHour) : null
  const corridorValues = useMemo(() => pickValues(hourValues, corridorPoints.indices), [hourValues, corridorPoints])
  const weatherDotMiles = weatherRadiusMiles(heatmap?.corridor)
  const selectedRouteLabel = routes.find((route) => route.id === selectedRouteId)?.label

  let heading
  if (showingDetails || regenerating) {
    heading = (
      <div className="min-w-0">
        <h1 ref={headingRef} tabIndex={-1} className="text-xl font-bold tracking-tight text-ink focus:outline-none sm:text-2xl">
          {detailsRoute ? `${detailsRoute.label} Details` : 'Route Details'}
        </h1>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
          <span className="wrap-break-word">{trip?.origin.label}</span>
          <ArrowRight className="size-3.5 shrink-0" aria-label="to" />
          <span className="wrap-break-word">{trip?.destination.label}</span>
          {detailsRoute?.option?.label && <span className="w-full text-xs sm:w-auto">· {detailsRoute.option.label}</span>}
        </p>
      </div>
    )
  } else if (showingResults) {
    heading = (
      <div className="min-w-0">
        <h1 ref={headingRef} tabIndex={-1} className="text-xl font-bold tracking-tight text-ink focus:outline-none sm:text-2xl">
          {viewTitle}
        </h1>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
          <span className="wrap-break-word">{trip?.origin.label}</span>
          <ArrowRight className="size-3.5 shrink-0" aria-label="to" />
          <span className="wrap-break-word">{trip?.destination.label}</span>
        </p>
      </div>
    )
  } else {
    heading = (
      <div>
        <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Plan Your Trip</h1>
        <p className="mt-1 text-sm text-muted">Enter your trip details to find available truck routes.</p>
      </div>
    )
  }

  let panel
  if (regenerating) {
    panel = <Loader label="Finding available truck routes and retrieving weather forecasts along your routes…" />
  } else if (showingDetails) {
    panel = (
      <RouteDetails
        route={detailsRoute}
        routes={routes}
        onSelectRoute={(routeId) => {
          selectRoute(routeId)
          setCheckpointSelection({ key: null, id: null })
        }}
        timeZone={timeZone}
        interval={requestedInterval}
        onIntervalChange={handleIntervalChange}
        recalc={recalc}
        onRetryRecalc={() => recalc.recalculate(requestedInterval)}
        onRegenerate={handleRegenerate}
        selectedCheckpointId={selectedCheckpointId}
        onSelectCheckpoint={selectCheckpointFromList}
        showAllCheckpoints={showAllCheckpoints}
        onShowAllCheckpointsChange={setShowAllCheckpoints}
        forecastHorizonEnd={tripWeather?.forecast_horizon_end}
        onRetryWeather={handleRetryWeather}
        onChangeDeparture={handleChangeDeparture}
        recommendedRouteId={recommendedRouteId}
      />
    )
  } else if (resultsReady && workspaceView === 'compare') {
    panel = (
      <RouteComparison
        routes={routes}
        recommendation={recommendation}
        timeZone={timeZone}
        onViewDetails={openDetails}
        onSelectRoute={selectRoute}
        selectedRouteId={selectedRouteId}
      />
    )
  } else if (resultsReady && workspaceView === 'weather') {
    panel = (
      <WeatherMapPanel
        heatmap={heatmap}
        forecast={{
          state: forecastState,
          error: forecast.error,
          warnings: forecastWarnings,
          onRetry: forecastState === 'unavailable' ? forecast.refresh : forecast.retry,
          onRefresh: __DEMO_MODE__ ? undefined : () => forecast.refresh({ force: true }),
          onRegenerate: handleRegenerate,
          refreshing: forecast.refreshing,
          refreshError: forecast.status === 'success' ? forecast.error : null,
          stale: forecast.stale && !weatherStale && !departurePassed,
        }}
        indices={corridorPoints.indices}
        scope={weatherScope}
        onScopeChange={setWeatherScope}
        routeLabel={selectedRouteLabel}
        mode={weatherModeId}
        onModeChange={setWeatherModeId}
        visible={weatherVisible}
        onVisibleChange={setWeatherVisible}
        opacity={weatherOpacity}
        onOpacityChange={setWeatherOpacity}
        hour={shownHour}
        onHourChange={setWeatherHour}
        playing={weatherPlaying}
        onPlayingChange={setWeatherPlaying}
        timeZone={timeZone}
      />
    )
  } else if (resultsReady && workspaceView === 'summary') {
    panel = (
      <TripAnalysisSummary
        trip={{ ...trip, samplingIntervalMiles: shownInterval }}
        routes={routes}
        recommendation={recommendation}
        timeZone={timeZone}
        forecastHorizonEnd={tripWeather?.forecast_horizon_end}
        onViewDetails={openDetails}
        onCompare={() => changeView('compare')}
        onPlanAnother={newTrip}
        onChangeDeparture={handleChangeDeparture}
        onEditTrip={editTrip}
        onRetryWeather={handleRetryWeather}
        onReviewRoute={reviewRoute}
        onSelectRoute={openDetails}
        weatherBusy={weatherBusy}
      />
    )
  } else if (showingResults) {
    panel = (
      <>
        {trip && (
          <TripSummary trip={tripUpdating ? trip : { ...trip, samplingIntervalMiles: shownInterval }} />
        )}
        {busy ? (
          <div className="flex flex-col gap-3">
            <Loader
              label={
                tripUpdating
                  ? 'Updating checkpoints, weather forecasts and risk for the changed trip details on the same routes…'
                  : 'Finding available truck routes and retrieving weather forecasts along your routes…'
              }
            />
            <RouteListSkeleton />
          </div>
        ) : (
          <>
            <p className="sr-only" role="status">
              {routes.length} route{routes.length === 1 ? '' : 's'} found.
            </p>
            {bannerWarnings.map((warning) => (
              <div
                key={warning.code}
                className="flex gap-2.5 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-slate-800"
              >
                <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                <p>{warning.text}</p>
              </div>
            ))}
            {weatherBusy && <Loader label="Retrieving weather forecasts along your routes…" />}
            <RecommendationBanner
              collapsible
              recommendation={recommendation}
              routes={routes}
              onViewRoute={openDetails}
              onCompare={() => changeView('compare')}
              onReviewCheckpoints={reviewRoute}
              onChangeDeparture={handleChangeDeparture}
              onEditTrip={editTrip}
            />
            <NoTravelWarning
              routes={routes}
              timeZone={timeZone}
              onReviewRoute={reviewRoute}
              onChooseRoute={openDetails}
              alternativeRouteId={recommendedRouteId}
              onChangeDeparture={handleChangeDeparture}
            />
            <WeatherWarning
              routes={routes}
              horizonEnd={tripWeather?.forecast_horizon_end}
              timeZone={timeZone}
              onRetry={handleRetryWeather}
              onChangeDeparture={handleChangeDeparture}
              busy={weatherBusy}
            />
            <RouteList
              routes={routes}
              selectedRouteId={selectedRouteId}
              onSelect={selectRoute}
              onViewDetails={openDetails}
              timeZone={timeZone}
              recommendedRouteId={recommendedRouteId}
            />
            <Note items={resultNotes} />
            {session.tripStorage && !session.tripStorage.saved && (
              <p className="text-xs text-muted">
                This browser cannot keep this trip for a page refresh (its storage is full or turned off). It stays
                available while you move between pages.
              </p>
            )}
            <WeatherAttribution />
          </>
        )}
      </>
    )
  } else {
    panel = (
      <TripForm
        form={form}
        onChange={handleFormChange}
        errors={errors}
        onSubmit={handleSubmit}
        submitting={busy}
        alert={alert}
        onShowResults={canReturnToResults ? () => setView('results') : undefined}
        onReset={newTrip}
        hasTrip={planner.status === 'success'}
      />
    )
  }

  const detailsLayout = showingDetails || regenerating
  const compareLayout = !detailsLayout && resultsReady && workspaceView === 'compare'
  const summaryLayout = !detailsLayout && resultsReady && workspaceView === 'summary'
  const weatherView = !detailsLayout && resultsReady && workspaceView === 'weather'
  let gridColumns = 'lg:grid-cols-[minmax(22rem,42fr)_58fr]'
  if (detailsLayout || summaryLayout) gridColumns = 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:grid-cols-[minmax(26rem,44fr)_56fr]'
  else if (compareLayout) gridColumns = 'lg:grid-cols-1'
  else if (weatherView) gridColumns = 'lg:grid-cols-[minmax(22rem,42fr)_58fr]'

  const weatherLayer =
    weatherView && heatmap && forecastState === 'ready'
      ? {
          visible: weatherVisible,
          mode: weatherModeId,
          opacity: weatherOpacity,
          points: corridorPoints.points,
          values: corridorValues,
          radiusMiles: weatherDotMiles,
          latitude: corridorPoints.latitude,
          timeLabel: forecastTimeLabel(heatmap.referenceMs, shownHour, timeZone),
        }
      : null

  return (
    <>
      <title>{`${pageTitle} · ${APP_NAME}`}</title>
      <div className="container-page py-4 lg:py-5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {heading}
          {(showingDetails || regenerating) && (
            <Button variant="outline" size="sm" onClick={backToRoutes} disabled={regenerating}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              Back to Routes
            </Button>
          )}
          {showingResults && !detailsLayout && (
            <Button variant="outline" size="sm" onClick={editTrip}>
              <Pencil className="size-4" aria-hidden="true" />
              {busy ? 'Cancel' : 'Edit Trip'}
            </Button>
          )}
        </div>

        {(server.status === 'waking' || server.status === 'unreachable') && (
          <div className="mt-4">
            <ServerStatusNotice status={server.status} onRetry={server.retry} />
          </div>
        )}
        {__DEMO_MODE__ && !showingResults && (
          <div className="mt-4">
            <DemoModeBanner
              scenario={form.demoScenario}
              onScenarioChange={(demoScenario) => setForm((current) => ({ ...current, demoScenario }))}
              onReset={newTrip}
              disabled={planner.status === 'loading'}
            />
          </div>
        )}
        {showingResults && (demoInfo || !detailsLayout) && (
          <div className="mt-3 flex flex-col gap-3">
            {demoInfo && <DemoModeBanner compact scenario={demoInfo.scenario} notice={demoInfo.notice} />}
            {!detailsLayout && (
              <WorkspaceTabs view={workspaceView} onChange={changeView} disabled={planner.status !== 'success' || tripUpdating} />
            )}
          </div>
        )}

        {(resultsReady || regenerating) &&
          (departurePassed || weatherStale || showWeatherUpdated || (recalc.status === 'expired' && !detailsLayout)) && (
          <div className="mt-3">
            <TripStatusNotice
              expired={recalc.status === 'expired' && !detailsLayout}
              onRegenerate={handleRegenerate}
              departurePassed={departurePassed}
              onChangeDeparture={handleChangeDeparture}
              weatherStale={weatherStale}
              weatherUpdated={showWeatherUpdated}
              weatherRetrievedLabel={retrievedLabel}
              onUpdateWeather={updateWeather}
              onDismiss={() => setWeatherUpdated(null)}
              busy={weatherBusy || regenerating}
            />
          </div>
        )}

        {resultsReady && !detailsLayout && recalc.status === 'error' && recalc.kind === 'weather' && (
          <div className="mt-3">
            <ErrorState
              title="Weather forecasts could not be retrieved"
              message={`${recalc.error?.message ?? 'Please try again.'} The weather shown is from the previous request.`}
              requestId={recalc.error?.requestId}
              onRetry={handleRetryWeather}
            />
          </div>
        )}

        <div className={`mt-3 grid grid-cols-1 gap-4 lg:items-start ${gridColumns}`}>
          <section
            aria-label={detailsLayout ? 'Route details' : showingResults ? viewTitle : 'Trip details'}
            className={
              detailsLayout || showingResults
                ? 'flex min-w-0 flex-col gap-3'
                : 'rounded-xl border border-line bg-surface p-4 shadow-sm sm:p-5'
            }
          >
            {panel}
          </section>

          <div
            ref={mapAreaRef}
            className={`relative scroll-mt-20 overflow-hidden rounded-xl border border-line bg-surface-2 shadow-sm ${
              compareLayout ? 'h-88 sm:h-112' : 'lg:sticky lg:top-20 lg:order-none lg:h-[calc(100svh-6rem)] lg:min-h-120'
            } ${
              detailsLayout ? 'order-first h-128 sm:h-136' : weatherView ? 'order-first h-104 sm:h-112' : compareLayout ? '' : 'h-88 sm:h-112'
            }`}
          >
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center">
                  <Loader label="Loading map…" />
                </div>
              }
            >
              <RouteMap
                routes={routes}
                selectedRouteId={selectedRouteId}
                onSelectRoute={(routeId) => {
                  selectRoute(routeId)
                  if (routeId !== selectedRouteId) setCheckpointSelection({ key: null, id: null })
                }}
                origin={mapOrigin}
                destination={mapDestination}
                fitKey={fitKey}
                focusRouteId={showingDetails ? selectedRouteId : null}
                showAllCheckpoints={showingDetails && showAllCheckpoints}
                selectedCheckpointId={selectedCheckpointId}
                onSelectCheckpoint={selectCheckpoint}
                timeZone={timeZone}
                hiddenRouteIds={hiddenRouteIds}
                onToggleRoute={showingResults && result ? toggleRouteOnMap : undefined}
                weatherLayer={weatherLayer}
                onToggleWeather={weatherLayer ? () => setWeatherVisible((value) => !value) : undefined}
                legendOpen={legendOpen}
                onLegendOpenChange={setLegendOpen}
              />
            </Suspense>
            {!mapOrigin && !mapDestination && (
              <p className="pointer-events-none absolute inset-x-0 top-3 z-10 mx-auto w-fit max-w-[calc(100%-7.5rem)] rounded-lg border border-line bg-surface/95 px-3 py-2 text-center text-sm text-muted shadow-md">
                Choose an origin and destination to see them here.
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
