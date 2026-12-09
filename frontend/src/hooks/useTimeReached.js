import { useEffect, useState } from 'react'

export function useTimeReached(atMs) {
  const [reached, setReached] = useState(null)
  useEffect(() => {
    if (!Number.isFinite(atMs)) return undefined
    const timer = setTimeout(() => setReached(atMs), Math.max(0, Math.min(atMs - Date.now(), 2 ** 31 - 1)))
    return () => clearTimeout(timer)
  }, [atMs])
  return Number.isFinite(atMs) && reached === atMs
}
