const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^(\d{2}):(\d{2})$/

const partsFormatters = new Map()

function partsFormatter(timeZone) {
  let formatter = partsFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    partsFormatters.set(timeZone, formatter)
  }
  return formatter
}

function wallParts(instantMs, timeZone) {
  const parts = {}
  for (const { type, value } of partsFormatter(timeZone).formatToParts(new Date(instantMs))) parts[type] = value
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
  }
}

export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

export function getBrowserTimeZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return isValidTimeZone(zone) ? zone : 'UTC'
}

export function listTimeZones(extra = []) {
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC']
  return [...new Set([...extra.filter(isValidTimeZone), ...zones])].sort()
}

export function offsetMinutesAt(instantMs, timeZone) {
  const p = wallParts(instantMs, timeZone)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return Math.round((asUtc - Math.floor(instantMs / 1000) * 1000) / MINUTE)
}

export function formatOffset(minutes) {
  const sign = minutes < 0 ? '-' : '+'
  const absolute = Math.abs(minutes)
  const hours = String(Math.floor(absolute / 60)).padStart(2, '0')
  return `${sign}${hours}:${String(absolute % 60).padStart(2, '0')}`
}

export function formatUtcOffset(minutes) {
  return `UTC${formatOffset(minutes).replace('-', '−')}`
}

function parseWallTime(date, time) {
  const d = DATE_PATTERN.exec(date ?? '')
  const t = TIME_PATTERN.exec(time ?? '')
  if (!d || !t) return null
  const [year, month, day, hour, minute] = [d[1], d[2], d[3], t[1], t[2]].map(Number)
  if (hour > 23 || minute > 59) return null
  const wallMs = Date.UTC(year, month - 1, day, hour, minute)
  const check = new Date(wallMs)
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null
  return wallMs
}

export function resolveWallTime(date, time, timeZone) {
  const wallMs = parseWallTime(date, time)
  if (wallMs === null || !isValidTimeZone(timeZone)) return { status: 'invalid', candidates: [] }

  const offsets = new Set([wallMs - DAY, wallMs, wallMs + DAY].map((ms) => offsetMinutesAt(ms, timeZone)))
  const candidates = []
  for (const offset of offsets) {
    const instantMs = wallMs - offset * MINUTE
    if (offsetMinutesAt(instantMs, timeZone) === offset && !candidates.some((c) => c.instantMs === instantMs)) {
      candidates.push({ instantMs, offsetMinutes: offset })
    }
  }
  candidates.sort((a, b) => a.instantMs - b.instantMs)
  if (candidates.length === 0) return { status: 'nonexistent', candidates }
  return { status: candidates.length === 1 ? 'ok' : 'ambiguous', candidates }
}

export function toOffsetIso(date, time, offsetMinutes) {
  return `${date}T${time}:00${formatOffset(offsetMinutes)}`
}

export function wallDateTime(instantMs, timeZone) {
  const p = wallParts(instantMs, timeZone)
  const pad = (value) => String(value).padStart(2, '0')
  return { date: `${p.year}-${pad(p.month)}-${pad(p.day)}`, time: `${pad(p.hour)}:${pad(p.minute)}` }
}

export function defaultDeparture(timeZone, nowMs = Date.now()) {
  const nextHour = Math.ceil(nowMs / HOUR) * HOUR + HOUR
  return wallDateTime(nextHour, timeZone)
}

export function shortZoneName(instantMs, timeZone) {
  const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
    .formatToParts(new Date(instantMs))
    .find((item) => item.type === 'timeZoneName')
  return part?.value ?? timeZone
}

export function formatDateTimeInZone(value, timeZone) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date)
}

const etaFormatters = new Map()

function etaFormatter(timeZone) {
  let formatter = etaFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    })
    etaFormatters.set(timeZone, formatter)
  }
  return formatter
}

export function formatEtaParts(value, timeZone) {
  if (value === null || value === undefined) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const parts = {}
  for (const { type, value: text } of etaFormatter(timeZone).formatToParts(date)) parts[type] = text
  const time = `${parts.hour}:${parts.minute} ${parts.dayPeriod}`
  return {
    date: `${parts.weekday}, ${parts.month} ${parts.day}`,
    shortDate: `${parts.month} ${parts.day}`,
    time,
    zone: parts.timeZoneName,
    full: `${parts.weekday}, ${parts.month} ${parts.day}, ${parts.year}, ${time} ${parts.timeZoneName}`,
  }
}
