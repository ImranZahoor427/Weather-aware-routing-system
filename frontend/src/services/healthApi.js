import { apiClient } from './api'

export const HEALTH_TIMEOUT_MS = 10_000

export async function checkServerHealth({ signal, timeout = HEALTH_TIMEOUT_MS } = {}) {
  const { data } = await apiClient.get('/health/', { signal, timeout })
  return Boolean(data && typeof data === 'object' && data.status === 'ok')
}
