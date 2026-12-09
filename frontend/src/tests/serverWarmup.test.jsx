import { act, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WARMUP, useServerWarmup } from '../hooks/useServerWarmup'
import { ApiError, apiClient } from '../services/api'
import { checkServerHealth } from '../services/healthApi'
import { renderApp } from './renderApp'

const health = vi.mocked(checkServerHealth)
const networkError = () => new ApiError('Unable to reach the server.', { code: 'NETWORK_ERROR' })
const advance = (ms) => act(() => vi.advanceTimersByTimeAsync(ms))

describe('checkServerHealth (real implementation)', () => {
  let real
  beforeEach(async () => {
    real = (await vi.importActual('../services/healthApi')).checkServerHealth
  })
  afterEach(() => vi.restoreAllMocks())

  it('is ready only for the API’s own {"status": "ok"} answer', async () => {
    const get = vi.spyOn(apiClient, 'get')
    get.mockResolvedValueOnce({ data: { status: 'ok' } })
    expect(await real()).toBe(true)
    expect(get).toHaveBeenCalledWith('/health/', expect.objectContaining({ timeout: 10_000 }))

    get.mockResolvedValueOnce({ data: '<!doctype html><title>Service waking up</title>' })
    expect(await real()).toBe(false)
    get.mockResolvedValueOnce({ data: { status: 'starting' } })
    expect(await real()).toBe(false)
  })
})

describe('useServerWarmup', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    health.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it('is ready after one request when the API answers at once, and shows no notice', async () => {
    health.mockResolvedValue(true)
    const { result } = renderHook(() => useServerWarmup())
    await advance(0)
    expect(result.current.status).toBe('ready')
    await advance(WARMUP.maxWaitMs)
    expect(health).toHaveBeenCalledTimes(1)
  })

  it('reports "waking" when the first answer is slow, then "ready" when it arrives', async () => {
    let answer
    health.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { result } = renderHook(() => useServerWarmup())
    await advance(WARMUP.noticeDelayMs - 1)
    expect(result.current.status).toBe('checking')
    await advance(1)
    expect(result.current.status).toBe('waking')
    await act(async () => answer(true))
    expect(result.current.status).toBe('ready')
    expect(health).toHaveBeenCalledTimes(1)
  })

  it('repeats the check every 5 s while the host shows its start-up page or cannot be reached', async () => {
    health.mockResolvedValueOnce(false).mockRejectedValueOnce(networkError()).mockResolvedValue(true)
    const { result } = renderHook(() => useServerWarmup())
    await advance(0)
    expect(result.current.status).toBe('waking')
    expect(health).toHaveBeenCalledTimes(1)
    await advance(WARMUP.retryDelayMs)
    expect(health).toHaveBeenCalledTimes(2)
    expect(result.current.status).toBe('waking')
    await advance(WARMUP.retryDelayMs)
    expect(health).toHaveBeenCalledTimes(3)
    expect(result.current.status).toBe('ready')
    await advance(WARMUP.maxWaitMs)
    expect(health).toHaveBeenCalledTimes(3)
  })

  it('gives up after two minutes with a bounded number of requests, and can check again', async () => {
    health.mockRejectedValue(networkError())
    const { result } = renderHook(() => useServerWarmup())
    await advance(WARMUP.maxWaitMs + WARMUP.retryDelayMs)
    expect(result.current.status).toBe('unreachable')
    const calls = health.mock.calls.length
    expect(calls).toBeLessThanOrEqual(WARMUP.maxWaitMs / WARMUP.retryDelayMs + 1)
    await advance(WARMUP.maxWaitMs)
    expect(health).toHaveBeenCalledTimes(calls)

    health.mockResolvedValue(true)
    act(() => result.current.retry())
    expect(result.current.status).toBe('checking')
    await advance(0)
    expect(result.current.status).toBe('ready')
  })

  it('treats a rate-limit answer as a running API', async () => {
    health.mockRejectedValue(new ApiError('Too many requests.', { status: 429, code: 'RATE_LIMITED' }))
    const { result } = renderHook(() => useServerWarmup())
    await advance(0)
    expect(result.current.status).toBe('ready')
  })

  it('makes no request when disabled (demo builds)', async () => {
    const { result } = renderHook(() => useServerWarmup({ enabled: false }))
    await advance(WARMUP.maxWaitMs)
    expect(result.current.status).toBe('ready')
    expect(health).not.toHaveBeenCalled()
  })

  it('stops checking and cancels the request when the planner closes', async () => {
    health.mockResolvedValue(false)
    const { unmount } = renderHook(() => useServerWarmup())
    await advance(0)
    unmount()
    expect(health.mock.calls[0][0].signal.aborted).toBe(true)
    await advance(WARMUP.maxWaitMs)
    expect(health).toHaveBeenCalledTimes(1)
  })
})

describe('Planner page while the server starts', () => {
  beforeEach(() => health.mockReset())

  it('shows a starting notice while the API wakes and removes it once it answers', async () => {
    let wakeUp = false
    health.mockImplementation(async () => wakeUp)
    renderApp('/plan')
    await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
    expect(await screen.findByText('Starting the planning server…')).toBeInTheDocument()
    expect(screen.getByText(/first request can take up to a minute/)).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Origin' })).toBeEnabled()

    wakeUp = true
    await waitFor(() => expect(screen.queryByText('Starting the planning server…')).not.toBeInTheDocument(), {
      timeout: WARMUP.retryDelayMs + 2000,
    })
  }, 15_000)

  it('says when the server does not respond and offers to check again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      health.mockRejectedValue(networkError())
      renderApp('/plan')
      await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })
      await advance(WARMUP.maxWaitMs + WARMUP.retryDelayMs)
      expect(screen.getByText('The planning server is not responding')).toBeInTheDocument()

      health.mockResolvedValue(true)
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      await user.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(screen.queryByText('The planning server is not responding')).not.toBeInTheDocument())
    } finally {
      vi.useRealTimers()
    }
  })

  it('is never called on Home', async () => {
    renderApp('/')
    await screen.findByRole('heading', { level: 1 })
    expect(health).not.toHaveBeenCalled()
  })
})
