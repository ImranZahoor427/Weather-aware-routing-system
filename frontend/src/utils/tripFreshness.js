export const WEATHER_FRESH_FOR_MS = 15 * 60_000

export function oldestWeatherFetchMs(routes) {
  let oldest = null
  for (const route of routes ?? []) {
    for (const checkpoint of route?.checkpoints ?? []) {
      const ms = Date.parse(checkpoint?.weather?.fetched_at ?? '')
      if (Number.isFinite(ms) && (oldest === null || ms < oldest)) oldest = ms
    }
  }
  return oldest
}
