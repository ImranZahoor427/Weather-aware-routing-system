import { useCallback, useEffect, useState } from 'react'
import { checkServerHealth } from '../services/healthApi'

export const WARMUP = Object.freeze({
  noticeDelayMs: 3_000,
  retryDelayMs: 5_000,
  maxWaitMs: 120_000,
})

export function useServerWarmup({ enabled = true } = {}) {
  const [status, setStatus] = useState(enabled ? 'checking' : 'ready')
  const [run, setRun] = useState(0)

  useEffect(() => {
    if (!enabled) return undefined
    const controller = new AbortController()
    const started = Date.now()
    let retryTimer
    const noticeTimer = setTimeout(
      () => setStatus((current) => (current === 'checking' ? 'waking' : current)),
      WARMUP.noticeDelayMs,
    )

    async function probe() {
      let ready
      try {
        ready = await checkServerHealth({ signal: controller.signal })
      } catch (error) {
        ready = error?.status === 429
      }
      if (controller.signal.aborted) return
      if (ready) {
        clearTimeout(noticeTimer)
        setStatus('ready')
        return
      }
      if (Date.now() - started >= WARMUP.maxWaitMs) {
        clearTimeout(noticeTimer)
        setStatus('unreachable')
        return
      }
      setStatus('waking')
      retryTimer = setTimeout(probe, WARMUP.retryDelayMs)
    }

    probe()
    return () => {
      controller.abort()
      clearTimeout(noticeTimer)
      clearTimeout(retryTimer)
    }
  }, [enabled, run])

  const retry = useCallback(() => {
    setStatus('checking')
    setRun((count) => count + 1)
  }, [])

  return { status, retry }
}
