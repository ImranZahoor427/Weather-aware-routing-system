import { CalendarClock, CloudSun, History, Pencil, RotateCw } from 'lucide-react'
import Button from '../common/Button'

export default function TripStatusNotice({
  expired = false,
  onRegenerate,
  departurePassed = false,
  onChangeDeparture,
  weatherStale = false,
  weatherRetrievedLabel,
  onUpdateWeather,
  busy = false,
}) {
  let icon = History
  let title
  let message
  let action = null
  if (expired) {
    title = 'Please recalculate your trip'
    message = 'The routes for this trip are no longer stored on the server, so weather and risk cannot be updated. Find routes again; your trip details are kept.'
    if (onRegenerate) action = { label: 'Find routes again', icon: RotateCw, onClick: onRegenerate }
  } else if (departurePassed) {
    icon = CalendarClock
    title = 'Your planned departure time has passed'
    message = 'The weather, risk and recommendation shown are for that departure. Choose a new departure to update them.'
    if (onChangeDeparture) action = { label: 'Change departure', icon: Pencil, onClick: onChangeDeparture }
  } else if (weatherStale) {
    icon = CloudSun
    title = 'Weather may need updating'
    message = `${weatherRetrievedLabel ? `This weather was retrieved ${weatherRetrievedLabel}. ` : ''}Newer forecasts may be available.`
    if (onUpdateWeather) action = { label: busy ? 'Updating…' : 'Update weather and risk', icon: RotateCw, onClick: onUpdateWeather }
  } else {
    return null
  }
  const Icon = icon
  const ActionIcon = action?.icon
  return (
    <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4" role={expired ? 'alert' : undefined}>
      <Icon className="mt-0.5 size-5 shrink-0 text-amber-800" aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="mt-1 text-sm text-slate-700">{message}</p>
        {action && (
          <Button variant="outline" className="mt-3" onClick={action.onClick} disabled={busy}>
            <ActionIcon className={`size-4 ${busy ? 'motion-safe:animate-spin' : ''}`} aria-hidden="true" />
            {action.label}
          </Button>
        )}
      </div>
    </div>
  )
}
