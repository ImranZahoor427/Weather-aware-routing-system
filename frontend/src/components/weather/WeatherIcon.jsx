import { createElement } from 'react'
import {
  CircleHelp,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudHail,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Sun,
} from 'lucide-react'

const ICONS = {
  clear: Sun,
  mostly_clear: CloudSun,
  partly_cloudy: CloudSun,
  overcast: Cloud,
  fog: CloudFog,
  drizzle: CloudDrizzle,
  rain: CloudRain,
  freezing_rain: CloudHail,
  snow: CloudSnow,
  thunderstorm: CloudLightning,
}

export default function WeatherIcon({ condition, className = 'size-4', decorative = false }) {
  const icon = (condition && ICONS[condition.group]) || CircleHelp
  if (decorative) return createElement(icon, { className, 'aria-hidden': 'true' })
  return createElement(icon, {
    className,
    role: 'img',
    'aria-label': condition?.description ?? 'Condition not available',
  })
}
