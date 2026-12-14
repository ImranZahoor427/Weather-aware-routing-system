import { isValidTimeZone } from './dateTime'

export async function timeZoneAt(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return null
  }
  try {
    const { default: lookup } = await import('@photostructure/tz-lookup')
    const zone = lookup(latitude, longitude)
    return isValidTimeZone(zone) ? zone : null
  } catch {
    return null
  }
}
