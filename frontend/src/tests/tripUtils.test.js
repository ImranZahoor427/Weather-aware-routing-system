import { describe, expect, it } from 'vitest'
import {
  boundsOf,
  checkpointsToGeoJson,
  endpointsToGeoJson,
  routesToGeoJson,
  selectedCheckpointToGeoJson,
} from '../components/map/mapData'
import { checkpointName, checkpointShortName } from '../components/routes/checkpointLabels'
import { fieldErrorsFromApi, initialTripForm, tripFormKey, validateTripForm } from '../components/trip/tripFormModel'
import { ROUTE_COLORS } from '../constants/routeColors'
import {
  defaultDeparture,
  formatEtaParts,
  formatOffset,
  formatUtcOffset,
  isValidTimeZone,
  offsetMinutesAt,
  resolveWallTime,
  toOffsetIso,
  wallDateTime,
} from '../utils/dateTime'
import { formatCheckpointMiles, formatMiles, formatPounds } from '../utils/formatDistance'
import { formatDuration, formatElapsed } from '../utils/formatDuration'
import { parseLoadWeight } from '../utils/loadWeight'
import { CHICAGO, DETROIT, planResult } from './tripFixtures'

const NOW = Date.UTC(2026, 11, 8, 12, 0)

describe('dateTime', () => {
  it('validates IANA zones', () => {
    expect(isValidTimeZone('America/Chicago')).toBe(true)
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
    expect(isValidTimeZone('')).toBe(false)
  })

  it('computes offsets, including half-hour zones and daylight saving', () => {
    expect(offsetMinutesAt(Date.UTC(2026, 11, 10, 14), 'America/Chicago')).toBe(-360)
    expect(offsetMinutesAt(Date.UTC(2026, 6, 10, 14), 'America/Chicago')).toBe(-300)
    expect(offsetMinutesAt(Date.UTC(2026, 6, 10, 14), 'Asia/Kolkata')).toBe(330)
    expect(formatOffset(-360)).toBe('-06:00')
    expect(formatOffset(330)).toBe('+05:30')
    expect(formatOffset(0)).toBe('+00:00')
    expect(formatUtcOffset(-300)).toBe('UTC−05:00')
  })

  it('resolves an ordinary wall time to one instant', () => {
    const result = resolveWallTime('2026-12-10', '08:00', 'America/Chicago')
    expect(result.status).toBe('ok')
    expect(result.candidates).toEqual([{ instantMs: Date.UTC(2026, 11, 10, 14), offsetMinutes: -360 }])
  })

  it('reports a time skipped by spring-forward as nonexistent', () => {
    expect(resolveWallTime('2027-03-14', '02:30', 'America/Chicago')).toEqual({ status: 'nonexistent', candidates: [] })
  })

  it('reports a time repeated by fall-back as ambiguous, earliest first', () => {
    const result = resolveWallTime('2026-11-01', '01:30', 'America/Chicago')
    expect(result.status).toBe('ambiguous')
    expect(result.candidates.map((candidate) => candidate.offsetMinutes)).toEqual([-300, -360])
    expect(result.candidates[1].instantMs - result.candidates[0].instantMs).toBe(3_600_000)
  })

  it('rejects impossible dates, malformed times and unknown zones', () => {
    expect(resolveWallTime('2026-02-30', '08:00', 'UTC').status).toBe('invalid')
    expect(resolveWallTime('2026-12-10', '24:00', 'UTC').status).toBe('invalid')
    expect(resolveWallTime('10/12/2026', '08:00', 'UTC').status).toBe('invalid')
    expect(resolveWallTime('2026-12-10', '08:00', 'Nowhere/Zone').status).toBe('invalid')
  })

  it('serializes with the explicit offset, never a bare Z', () => {
    expect(toOffsetIso('2026-12-10', '08:00', -360)).toBe('2026-12-10T08:00:00-06:00')
    expect(toOffsetIso('2026-12-10', '08:00', 330)).toBe('2026-12-10T08:00:00+05:30')
  })

  it('defaults the departure to the next whole hour plus one, in the given zone', () => {
    expect(defaultDeparture('UTC', Date.UTC(2026, 11, 8, 12, 20))).toEqual({ date: '2026-12-08', time: '14:00' })
    expect(defaultDeparture('America/Chicago', Date.UTC(2026, 11, 8, 5, 10))).toEqual({ date: '2026-12-08', time: '01:00' })
    expect(wallDateTime(Date.UTC(2026, 11, 31, 23, 30), 'Asia/Tokyo')).toEqual({ date: '2027-01-01', time: '08:30' })
  })
})

describe('formatters', () => {
  it('formats miles, pounds and durations for display only', () => {
    expect(formatMiles(282.719)).toBe('283 mi')
    expect(formatMiles(42.66)).toBe('42.7 mi')
    expect(formatMiles(Number.NaN)).toBe('—')
    expect(formatPounds(40000)).toBe('40,000 lb')
    expect(formatPounds(0)).toBe('0 lb')
    expect(formatDuration(16200)).toBe('4 h 30 min')
    expect(formatDuration(7200)).toBe('2 h')
    expect(formatDuration(2700)).toBe('45 min')
    expect(formatDuration(20)).toBe('< 1 min')
    expect(formatDuration(-1)).toBe('—')
  })
})

describe('parseLoadWeight', () => {
  it('accepts plain, decimal, comma-grouped and zero loads', () => {
    expect(parseLoadWeight('40000')).toEqual({ value: 40000 })
    expect(parseLoadWeight(' 30,000.5 ')).toEqual({ value: 30000.5 })
    expect(parseLoadWeight('0')).toEqual({ value: 0 })
  })

  it('rejects empty, negative and non-numeric input', () => {
    expect(parseLoadWeight('').error).toMatch(/Enter the load weight/)
    expect(parseLoadWeight('-5').error).toBe('Load weight cannot be negative.')
    expect(parseLoadWeight('40k').error).toMatch(/Enter a number/)
    expect(parseLoadWeight('4,00,000').error).toMatch(/Enter a number/)
    expect(parseLoadWeight('1e5').error).toMatch(/Enter a number/)
  })
})

function completeForm(overrides = {}) {
  const form = initialTripForm(NOW, 'America/Chicago')
  return {
    ...form,
    origin: { text: CHICAGO.label, location: CHICAGO },
    destination: { text: DETROIT.label, location: DETROIT },
    departure: { date: '2026-12-10', time: '08:00', timeZone: 'America/Chicago', ambiguityChoice: null },
    loadWeight: '40,000',
    ...overrides,
  }
}

describe('validateTripForm', () => {
  it('starts with the default 25-mile interval, empty locations and a future departure', () => {
    const form = initialTripForm(NOW, 'America/Chicago')
    expect(form.samplingInterval).toBe(25)
    expect(form.origin).toEqual({ text: '', location: null })
    expect(form.departure).toMatchObject({ date: '2026-12-08', time: '07:00', timeZone: 'America/Chicago' })
  })

  it('builds the API payload with an offset departure and numeric load', () => {
    const { payload, trip, errors } = validateTripForm(completeForm(), NOW)
    expect(errors).toBeUndefined()
    expect(payload).toEqual({
      origin: { label: CHICAGO.label, latitude: CHICAGO.latitude, longitude: CHICAGO.longitude, result_type: 'locality' },
      destination: { label: DETROIT.label, latitude: DETROIT.latitude, longitude: DETROIT.longitude, result_type: 'locality' },
      departure_time: '2026-12-10T08:00:00-06:00',
      load_weight_lbs: 40000,
      sampling_interval_miles: 25,
    })
    expect(trip).toMatchObject({ departureInstantMs: Date.UTC(2026, 11, 10, 14), timeZone: 'America/Chicago' })
  })

  it('requires chosen suggestions, not just typed text', () => {
    const { errors } = validateTripForm(
      completeForm({ origin: { text: 'Chicago', location: null }, destination: { text: '', location: null } }),
      NOW,
    )
    expect(errors.origin).toBe('Choose a location from the suggestions.')
    expect(errors.destination).toBe('Enter a destination.')
  })

  it('rejects the same origin and destination', () => {
    const { errors } = validateTripForm(completeForm({ destination: { text: CHICAGO.label, location: CHICAGO } }), NOW)
    expect(errors.destination).toBe('Choose a destination different from the origin.')
  })

  it('rejects past, missing and nonexistent departures', () => {
    const departure = (date, time) => ({ date, time, timeZone: 'America/Chicago', ambiguityChoice: null })
    expect(validateTripForm(completeForm({ departure: departure('2026-12-01', '08:00') }), NOW).errors.departure).toBe(
      'Departure time must be in the future.',
    )
    expect(validateTripForm(completeForm({ departure: departure('', '08:00') }), NOW).errors.departure).toBe(
      'Enter a departure date and time.',
    )
    expect(validateTripForm(completeForm({ departure: departure('2027-03-14', '02:30') }), NOW).errors.departure).toMatch(
      /does not exist/,
    )
  })

  it('makes the user choose between the two instants of an ambiguous time', () => {
    const later = Date.UTC(2026, 9, 1)
    const ambiguous = { date: '2026-11-01', time: '01:30', timeZone: 'America/Chicago', ambiguityChoice: null }
    expect(validateTripForm(completeForm({ departure: ambiguous }), later).errors.departure).toMatch(/occurs twice/)

    const second = validateTripForm(completeForm({ departure: { ...ambiguous, ambiguityChoice: -360 } }), later)
    expect(second.payload.departure_time).toBe('2026-11-01T01:30:00-06:00')
    const first = validateTripForm(completeForm({ departure: { ...ambiguous, ambiguityChoice: -300 } }), later)
    expect(first.payload.departure_time).toBe('2026-11-01T01:30:00-05:00')
  })

  it('validates load weight and sampling interval', () => {
    const { errors } = validateTripForm(completeForm({ loadWeight: '-1', samplingInterval: 30 }), NOW)
    expect(errors.loadWeight).toBe('Load weight cannot be negative.')
    expect(errors.samplingInterval).toBe('Choose 10, 25 or 50 miles.')
    for (const interval of [10, 25, 50]) {
      expect(validateTripForm(completeForm({ samplingInterval: interval }), NOW).payload.sampling_interval_miles).toBe(interval)
    }
  })

  it('changes the form key when any submitted input changes', () => {
    const form = completeForm()
    expect(tripFormKey(form)).toBe(tripFormKey(completeForm()))
    expect(tripFormKey({ ...form, loadWeight: '40001' })).not.toBe(tripFormKey(form))
    expect(tripFormKey({ ...form, samplingInterval: 10 })).not.toBe(tripFormKey(form))
    expect(tripFormKey({ ...form, origin: { text: 'Chic', location: null } })).not.toBe(tripFormKey(form))
  })

  it('maps backend validation details onto form fields', () => {
    expect(
      fieldErrorsFromApi({
        load_weight_lbs: ['Ensure this value is less than or equal to 200000.'],
        origin: { latitude: ['Latitude must be between -90 and 90.'] },
        departure_time: ['Departure time must include a timezone.'],
        unknown_field: ['ignored'],
      }),
    ).toEqual({
      loadWeight: 'Ensure this value is less than or equal to 200000.',
      origin: 'Latitude must be between -90 and 90.',
      departure: 'Departure time must include a timezone.',
    })
    expect(fieldErrorsFromApi(null)).toEqual({})
  })
})

describe('map data', () => {
  it('converts routes to GeoJSON with fixed identity colours and the selection flag', () => {
    const { routes } = planResult()
    const collection = routesToGeoJson(routes, 'route-2')
    expect(collection.features.map((feature) => feature.properties)).toEqual([
      { id: 'route-1', label: 'Route 1', color: ROUTE_COLORS[0].hex, selected: false, hasRisk: false },
      { id: 'route-2', label: 'Route 2', color: ROUTE_COLORS[1].hex, selected: true, hasRisk: false },
      { id: 'route-3', label: 'Route 3', color: ROUTE_COLORS[2].hex, selected: false, hasRisk: false },
    ])
    expect(collection.features[0].geometry).toBe(routes[0].geometry)
  })

  it('places endpoints as [lon, lat] points', () => {
    const { features } = endpointsToGeoJson(CHICAGO, DETROIT)
    expect(features.map((feature) => feature.properties.role)).toEqual(['origin', 'destination'])
    expect(features[0].geometry.coordinates).toEqual([CHICAGO.longitude, CHICAGO.latitude])
    expect(endpointsToGeoJson(null, null).features).toEqual([])
  })

  it('computes bounds around routes and endpoints', () => {
    expect(boundsOf(planResult().routes, CHICAGO, DETROIT)).toEqual([
      [-87.66063, 41.6],
      [-83.04792, 42.6],
    ])
    expect(boundsOf([], null, null)).toBeNull()
  })
})


describe('checkpoint display helpers', () => {
  it('formats ETAs with date, time and zone in the trip time zone', () => {
    expect(formatEtaParts('2026-12-10T14:00:00Z', 'America/Chicago')).toEqual({
      date: 'Thu, Dec 10',
      shortDate: 'Dec 10',
      time: '8:00 AM',
      zone: 'CST',
      full: 'Thu, Dec 10, 2026, 8:00 AM CST',
    })
    expect(formatEtaParts('2027-01-01T05:30:00Z', 'America/Chicago').full).toBe('Thu, Dec 31, 2026, 11:30 PM CST')
    expect(formatEtaParts('2026-12-10T14:00:00Z', 'Asia/Kolkata').full).toBe('Thu, Dec 10, 2026, 7:30 PM GMT+5:30')
    expect(formatEtaParts('2027-03-14T07:30:00Z', 'America/Chicago').time).toBe('1:30 AM')
    expect(formatEtaParts('2027-03-14T08:30:00Z', 'America/Chicago')).toMatchObject({ time: '3:30 AM', zone: 'CDT' })
    expect(formatEtaParts(null, 'UTC')).toBeNull()
    expect(formatEtaParts('not a date', 'UTC')).toBeNull()
  })

  it('formats checkpoint distances and elapsed times', () => {
    expect(formatCheckpointMiles(0)).toBe('0.0 mi')
    expect(formatCheckpointMiles(25)).toBe('25.0 mi')
    expect(formatCheckpointMiles(1239.94)).toBe('1,239.9 mi')
    expect(formatCheckpointMiles(null)).toBe('—')
    expect(formatElapsed(0)).toBe('0 min')
    expect(formatElapsed(5400)).toBe('1 h 30 min')
    expect(formatElapsed(undefined)).toBe('—')
  })

  it('names checkpoints', () => {
    expect(checkpointName({ type: 'origin', index: 0 })).toBe('Origin')
    expect(checkpointName({ type: 'intermediate', index: 4 })).toBe('Checkpoint 4')
    expect(checkpointName({ type: 'destination', index: 9 })).toBe('Destination')
    expect(checkpointShortName({ type: 'origin', index: 0 })).toBe('Start')
    expect(checkpointShortName({ type: 'intermediate', index: 4 })).toBe('4')
    expect(checkpointShortName({ type: 'destination', index: 9 })).toBe('End')
  })

  it('builds checkpoint GeoJSON in [lon, lat] order for the selected route or all routes', () => {
    const { routes } = planResult()
    const selectedOnly = checkpointsToGeoJson(routes, 'route-2')
    expect(selectedOnly.features).toHaveLength(routes[1].checkpoints.length)
    expect(selectedOnly.features[0]).toMatchObject({
      properties: { id: 'route-2-cp-0', routeId: 'route-2', type: 'origin', selectedRoute: true, color: ROUTE_COLORS[1].hex },
      geometry: { type: 'Point', coordinates: [routes[1].checkpoints[0].longitude, routes[1].checkpoints[0].latitude] },
    })
    const all = checkpointsToGeoJson(routes, 'route-2', true)
    expect(all.features).toHaveLength(routes.reduce((sum, route) => sum + route.checkpoints.length, 0))
    expect(all.features.filter((f) => f.properties.selectedRoute)).toHaveLength(routes[1].checkpoints.length)
    expect(checkpointsToGeoJson([{ ...routes[0], checkpoints: [] }], 'route-1').features).toEqual([])
    expect(selectedCheckpointToGeoJson(null).features).toEqual([])
    expect(selectedCheckpointToGeoJson(routes[0].checkpoints[1]).features[0].properties.id).toBe('route-1-cp-1')
  })
})

describe('location type in the plan request', () => {
  it('sends a valid result type and drops a malformed one', () => {
    const form = completeForm()
    const odd = { ...form, origin: { ...form.origin, location: { ...form.origin.location, result_type: 'Bad Type!' } } }
    expect(validateTripForm(form, NOW).payload.origin.result_type).toBe('locality')
    expect(validateTripForm(odd, NOW).payload.origin).not.toHaveProperty('result_type')
  })
})
