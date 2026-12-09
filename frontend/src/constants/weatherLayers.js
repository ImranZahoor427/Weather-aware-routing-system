export const WEATHER_LAYER_MODES = Object.freeze([
  {
    id: 'risk',
    key: 'risk',
    label: 'Combined risk',
    shortLabel: 'Risk',
    unit: null,
    kind: 'levels',
    description: 'Weather risk level (wind with the trip’s load rules, rain, snowfall), from the backend.',
  },
  {
    id: 'wind',
    key: 'wind_speed_mph',
    label: 'Wind speed',
    shortLabel: 'Wind',
    unit: 'mph',
    kind: 'scale',
    stops: [
      [0, '#eef2ff'],
      [15, '#a5b4fc'],
      [30, '#6366f1'],
      [45, '#4338ca'],
      [60, '#1e1b4b'],
    ],
    ticks: [0, 15, 30, 45, 60],
    digits: 0,
    description: 'Sustained wind at 10 m, mph.',
  },
  {
    id: 'rain',
    key: 'rain_rate_in_per_hour',
    label: 'Rain rate',
    shortLabel: 'Rain',
    unit: 'in/hr',
    kind: 'scale',
    stops: [
      [0, '#f0f9ff'],
      [0.1, '#7dd3fc'],
      [0.3, '#0ea5e9'],
      [0.6, '#0369a1'],
      [1, '#0c4a6e'],
    ],
    ticks: [0, 0.25, 0.5, 1],
    digits: 2,
    description: 'Rain and showers, hourly average, in/hr.',
  },
  {
    id: 'snow',
    key: 'snowfall_rate_in_per_hour',
    label: 'Snowfall rate',
    shortLabel: 'Snow',
    unit: 'in/hr',
    kind: 'scale',
    stops: [
      [0, '#f8fafc'],
      [0.5, '#cbd5e1'],
      [1, '#94a3b8'],
      [2, '#475569'],
      [3, '#1e293b'],
    ],
    ticks: [0, 1, 2, 3],
    digits: 1,
    description: 'Snowfall (snow depth), hourly average, in/hr.',
  },
])

export const DEFAULT_WEATHER_MODE = 'risk'

export function weatherMode(id) {
  return WEATHER_LAYER_MODES.find((mode) => mode.id === id) ?? WEATHER_LAYER_MODES[0]
}

export function scaleGradient(mode) {
  const [min, max] = [mode.stops[0][0], mode.stops.at(-1)[0]]
  return `linear-gradient(to right, ${mode.stops.map(([value, color]) => `${color} ${((value - min) / (max - min)) * 100}%`).join(', ')})`
}
