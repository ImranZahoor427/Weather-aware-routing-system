import axios from 'axios'
import { API_BASE_URL, API_TIMEOUT_MS } from '../constants/appConfig'

const GENERIC_MESSAGE = 'Something went wrong. Please try again.'
const MAX_MESSAGE_LENGTH = 300

export class ApiError extends Error {
  constructor(message, { status = null, code = 'UNKNOWN_ERROR', details = null, requestId = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.requestId = requestId
  }
}

function safeText(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_MESSAGE_LENGTH ? value : null
}

function codeForStatus(status) {
  if (status === 404) return 'NOT_FOUND'
  if (status === 429) return 'RATE_LIMITED'
  if (status === 502 || status === 503 || status === 504) return 'SERVICE_UNAVAILABLE'
  if (status >= 500) return 'SERVER_ERROR'
  return 'HTTP_ERROR'
}

const FALLBACK_MESSAGES = {
  NOT_FOUND: 'The requested resource was not found.',
  RATE_LIMITED: 'Too many requests. Please wait before trying again.',
  SERVICE_UNAVAILABLE: 'The planning service is temporarily unavailable. Please try again shortly.',
  SERVER_ERROR: 'The server could not complete the request. Please try again.',
}

function messageForCode(code) {
  return FALLBACK_MESSAGES[code] ?? GENERIC_MESSAGE
}

function retryAfterHeader(value) {
  if (typeof value !== 'string' || !/^\d{1,5}$/.test(value.trim())) return null
  const seconds = Number(value.trim())
  return seconds > 0 && seconds <= 3600 ? seconds : null
}

export function toApiError(error) {
  if (error instanceof ApiError) return error

  if (axios.isCancel(error)) {
    return new ApiError('The request was cancelled.', { code: 'CANCELLED' })
  }

  if (error?.response) {
    const { status, data, headers } = error.response
    const body = data && typeof data === 'object' ? data.error : null
    const details = body?.details && typeof body.details === 'object' ? { ...body.details } : null
    const headerWait = retryAfterHeader(headers?.['retry-after'])
    const withWait =
      headerWait && !Number.isInteger(details?.retry_after_seconds)
        ? { ...(details ?? {}), retry_after_seconds: headerWait }
        : details
    const code = safeText(body?.code) ?? codeForStatus(status)
    return new ApiError(safeText(body?.message) ?? messageForCode(code), {
      status,
      code,
      details: withWait,
      requestId: safeText(body?.request_id) ?? safeText(headers?.['x-request-id']),
    })
  }

  if (error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT') {
    return new ApiError('The server took too long to respond. Please try again.', { code: 'TIMEOUT' })
  }

  return new ApiError('Unable to reach the server. Check your connection and try again.', {
    code: 'NETWORK_ERROR',
  })
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: API_TIMEOUT_MS,
  withCredentials: false,
  headers: { Accept: 'application/json' },
})

apiClient.interceptors.response.use(
  (response) => response,
  (error) => Promise.reject(toApiError(error)),
)

export function retryAfterSeconds(error) {
  const value = error?.details?.retry_after_seconds
  return Number.isInteger(value) && value > 0 ? value : null
}
