import { FlaskConical } from 'lucide-react'

// The Open-Meteo credit lives in the map's attribution control (constants/appConfig.js,
// MAP_PROVIDER_ATTRIBUTION). In demo mode this still labels the synthetic weather wherever it is shown.
export default function WeatherAttribution({ className = '' }) {
  if (!__DEMO_MODE__) return null
  return (
    <span className={`inline-flex min-h-6 items-center gap-1 text-xs font-medium text-amber-800 ${className}`}>
      <FlaskConical className="size-3" aria-hidden="true" />
      Demo weather: synthetic sample values, not a forecast
    </span>
  )
}
