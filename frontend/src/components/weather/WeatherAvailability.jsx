import { CalendarX2, CircleCheck, CircleDashed, CircleSlash, CloudOff } from 'lucide-react'
import { weatherStatusText } from '../../utils/formatWeather'

const ICONS = {
  available: CircleCheck,
  partial: CircleDashed,
  unavailable: CircleSlash,
  outside_forecast_range: CalendarX2,
  provider_error: CloudOff,
}

export default function WeatherAvailability({ status, wrap = false, className = '' }) {
  const Icon = ICONS[status] ?? CircleSlash
  const available = status === 'available'
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full py-0.5 text-xs font-medium ${
        wrap ? 'px-1.5 leading-tight' : 'px-2 whitespace-nowrap'
      } ${
        available ? 'bg-primary/10 text-primary' : 'bg-surface-2 text-slate-700'
      } ${className}`}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {weatherStatusText(status)}
    </span>
  )
}
