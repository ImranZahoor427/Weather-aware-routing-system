import { AxiosError, AxiosHeaders, CanceledError } from 'axios'
import { describe, expect, it, vi } from 'vitest'
import { API_TIMEOUTS_MS, resolveApiBaseUrl } from '../constants/appConfig'
import { ApiError, apiClient, toApiError } from '../services/api'
import { searchLocations } from '../services/geocodingApi'
import { assertTripResponse, planTrip, recalculateCheckpoints } from '../services/tripApi'

function httpError(status, data, headers = {}) {
  return new AxiosError('Request failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
    status,
    data,
    headers: new AxiosHeaders(headers),
  })
}

describe('toApiError', () => {
  it('uses the backend error envelope', () => {
    const result = toApiError(
      httpError(400, {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Please provide valid input.',
          details: { load_weight_lbs: ['Load weight must be non-negative.'] },
          request_id: 'f00d',
        },
      }),
    )

    expect(result).toBeInstanceOf(ApiError)
    expect(result).toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Please provide valid input.',
      details: { load_weight_lbs: ['Load weight must be non-negative.'] },
      requestId: 'f00d',
    })
  })

  it('falls back to safe generic text for unexpected bodies', () => {
    const result = toApiError(httpError(502, '<html>Bad gateway</html>', { 'x-request-id': 'beef' }))

    expect(result).toMatchObject({ status: 502, code: 'SERVICE_UNAVAILABLE', requestId: 'beef' })
    expect(result.message).toBe('The planning service is temporarily unavailable. Please try again shortly.')
    expect(toApiError(httpError(418, '<html>teapot</html>'))).toMatchObject({
      code: 'HTTP_ERROR',
      message: 'Something went wrong. Please try again.',
    })
    expect(toApiError(httpError(500, null)).code).toBe('SERVER_ERROR')
    expect(toApiError(httpError(404, '')).code).toBe('NOT_FOUND')
  })

  it('reads Retry-After from the header when the envelope does not carry it', () => {
    const fromHeader = toApiError(httpError(429, '', { 'retry-after': '17' }))
    expect(fromHeader).toMatchObject({ code: 'RATE_LIMITED', details: { retry_after_seconds: 17 } })
    const fromEnvelope = toApiError(
      httpError(429, { error: { code: 'RATE_LIMITED', message: 'Slow down.', details: { retry_after_seconds: 5 } } }, { 'retry-after': '17' }),
    )
    expect(fromEnvelope.details.retry_after_seconds).toBe(5)
    for (const bad of ['-1', 'soon', '99999999', 'Wed, 21 Oct 2026 07:28:00 GMT']) {
      expect(toApiError(httpError(429, '', { 'retry-after': bad })).details).toBeNull()
    }
  })

  it('ignores oversized or non-text messages from the server', () => {
    const long = toApiError(httpError(500, { error: { code: 'X', message: 'x'.repeat(5000) } }))
    const object = toApiError(httpError(500, { error: { code: 'X', message: { html: '<b>' } } }))

    expect(long.message).toBe('Something went wrong. Please try again.')
    expect(object.message).toBe('Something went wrong. Please try again.')
  })

  it('distinguishes timeouts, network failures and cancellations', () => {
    expect(toApiError(new AxiosError('timeout', 'ECONNABORTED')).code).toBe('TIMEOUT')
    expect(toApiError(new AxiosError('Network Error', 'ERR_NETWORK')).code).toBe('NETWORK_ERROR')
    expect(toApiError(new CanceledError()).code).toBe('CANCELLED')
  })

  it('never sends credentials and only asks for JSON', () => {
    expect(apiClient.defaults.withCredentials).toBe(false)
    expect(apiClient.defaults.timeout).toBe(API_TIMEOUTS_MS.default)
    expect(apiClient.defaults.headers.Accept).toBe('application/json')
  })
})

describe('resolveApiBaseUrl', () => {
  it('accepts absolute http(s) URLs and trims trailing slashes', () => {
    expect(resolveApiBaseUrl('https://api.example.com/api/v1/')).toBe('https://api.example.com/api/v1')
  })

  it.each(['javascript:alert(1)', 'ftp://example.com', 'not a url', 'https://user:pass@example.com'])(
    'falls back to the local default for %s',
    (value) => {
      expect(resolveApiBaseUrl(value)).toBe('http://localhost:8000/api/v1')
    },
  )
})


describe('recalculateCheckpoints', () => {
  it('sends only the route-set id and the interval', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { routes: [] } })
    const controller = new AbortController()

    await expect(recalculateCheckpoints('A'.repeat(32), 10, { signal: controller.signal })).resolves.toEqual({ routes: [] })

    expect(post).toHaveBeenCalledWith(
      '/trips/checkpoints/',
      { route_set_id: 'A'.repeat(32), sampling_interval_miles: 10 },
      { signal: controller.signal, timeout: API_TIMEOUTS_MS.recalculation },
    )
    post.mockRestore()
  })

  it('adds a changed departure time and load weight, and only those', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { routes: [] } })
    await recalculateCheckpoints('A'.repeat(32), 25, { departureTime: '2026-12-10T08:00:00-06:00', loadWeightLbs: 0 })
    expect(post.mock.calls[0][1]).toEqual({
      route_set_id: 'A'.repeat(32),
      sampling_interval_miles: 25,
      departure_time: '2026-12-10T08:00:00-06:00',
      load_weight_lbs: 0,
    })
    post.mockRestore()
  })
})

describe('trip responses', () => {
  it('use endpoint-specific timeouts, longest for trip planning', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: { routes: [{ id: 'route-1' }] } })
    await planTrip({ any: 'payload' })
    expect(post.mock.calls[0][2].timeout).toBe(API_TIMEOUTS_MS.tripPlan)
    expect(API_TIMEOUTS_MS.tripPlan).toBeGreaterThan(API_TIMEOUTS_MS.recalculation)
    expect(API_TIMEOUTS_MS.recalculation).toBeGreaterThan(API_TIMEOUTS_MS.geocoding)
    for (const value of Object.values(API_TIMEOUTS_MS)) expect(Number.isFinite(value) && value > 0).toBe(true)
    post.mockRestore()
  })

  it.each([
    ['an HTML page', '<!doctype html><html></html>'],
    ['null', null],
    ['no routes', { recommendation: null }],
    ['routes that are not a list', { routes: { 'route-1': {} } }],
    ['a route without an id', { routes: [{ label: 'Route 1' }] }],
    ['duplicate route ids', { routes: [{ id: 'route-1' }, { id: 'route-1' }] }],
  ])('rejects %s as INVALID_RESPONSE instead of rendering it', async (_name, data) => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data })
    await expect(planTrip({})).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    await expect(recalculateCheckpoints('A'.repeat(32), 25)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    post.mockRestore()
  })

  it('accepts a valid response unchanged, including zero routes', () => {
    const data = { routes: [], recommendation: null }
    expect(assertTripResponse(data)).toBe(data)
  })
})

describe('searchLocations', () => {
  it('uses the geocoding timeout and drops results without valid coordinates', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: { results: [{ label: 'Chicago, IL', latitude: 41.9, longitude: -87.6 }, { label: 'No coordinates' }] },
    })
    await expect(searchLocations('Chic')).resolves.toEqual([{ label: 'Chicago, IL', latitude: 41.9, longitude: -87.6 }])
    expect(get).toHaveBeenCalledWith('/geocoding/search/', {
      params: { q: 'Chic' },
      signal: undefined,
      timeout: API_TIMEOUTS_MS.geocoding,
    })
    get.mockRestore()
  })
})
