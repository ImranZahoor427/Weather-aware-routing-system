import { ExternalLink, FlaskConical } from 'lucide-react'

export const WEATHER_ATTRIBUTION = 'Weather data by Open-Meteo.com'
export const WEATHER_ATTRIBUTION_URL = 'https://open-meteo.com/'

export default function WeatherAttribution({ className = '' }) {
  if (__DEMO_MODE__) {
    return (
      <span className={`inline-flex min-h-6 items-center gap-1 text-xs font-medium text-amber-800 ${className}`}>
        <FlaskConical className="size-3" aria-hidden="true" />
        Demo weather: synthetic sample values, not a forecast
      </span>
    )
  }
  return (
    <a
      href={WEATHER_ATTRIBUTION_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex min-h-6 items-center gap-1 text-xs text-muted underline decoration-line underline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-primary ${className}`}
    >
      {WEATHER_ATTRIBUTION}
      <ExternalLink className="size-3" aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  )
}
