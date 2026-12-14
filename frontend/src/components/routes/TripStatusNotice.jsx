import { CalendarClock, CircleCheck, CloudSun, History, Pencil, RotateCw, X } from 'lucide-react'
import Button from '../common/Button'

const TONES = {
  warning: { box: 'border-amber-200 bg-amber-50', icon: 'text-amber-800' },
  success: { box: 'border-green-200 bg-green-50', icon: 'text-green-700' },
}

export default function TripStatusNotice({
  expired = false,
  onRegenerate,
  departurePassed = false,
  onChangeDeparture,
  weatherStale = false,
  weatherUpdated = false,
  weatherRetrievedLabel,
  onUpdateWeather,
  onDismiss,
  busy = false,
}) {
  let icon = History
  let tone = 'warning'
  let title
  let message
  let action = null
  if (expired) {
    title = 'Please recalculate your trip'
    message = 'The routes are no longer stored on the server. Find routes again; your trip details are kept.'
    if (onRegenerate) action = { label: 'Find routes again', icon: RotateCw, onClick: onRegenerate }
  } else if (departurePassed) {
    icon = CalendarClock
    title = 'Your planned departure time has passed'
    message = 'Weather and risk are for that departure. Choose a new departure to update them.'
    if (onChangeDeparture) action = { label: 'Change departure', icon: Pencil, onClick: onChangeDeparture }
  } else if (weatherStale) {
    icon = CloudSun
    title = 'Weather may be outdated'
    message = weatherRetrievedLabel ? `Last updated: ${weatherRetrievedLabel}` : null
    if (onUpdateWeather) action = { label: busy ? 'Updating…' : 'Update weather', icon: RotateCw, onClick: onUpdateWeather }
  } else if (weatherUpdated) {
    icon = CircleCheck
    tone = 'success'
    title = 'Weather updated'
    message = weatherRetrievedLabel ? `Last updated: ${weatherRetrievedLabel}` : null
  } else {
    return null
  }
  const Icon = icon
  const ActionIcon = action?.icon
  const colors = TONES[tone]
  return (
    <div
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2 ${colors.box}`}
      role={expired ? 'alert' : tone === 'success' ? 'status' : undefined}
      data-trip-status
    >
      <Icon className={`size-5 shrink-0 ${colors.icon}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-sm font-semibold text-ink">{title}</p>
        {message && <p className="text-xs text-slate-700">{message}</p>}
      </div>
      {action && (
        <Button variant="outline" size="sm" className="shrink-0" onClick={action.onClick} disabled={busy}>
          <ActionIcon className={`size-4 ${busy ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
          {action.label}
        </Button>
      )}
      {!action && onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-slate-600 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-primary sm:size-8"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
