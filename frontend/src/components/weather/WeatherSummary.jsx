import { Gauge, Snowflake, Umbrella, Wind } from 'lucide-react'
import { coverageText, formatRate, formatWind } from '../../utils/formatWeather'
import { checkpointName } from '../routes/checkpointLabels'
import WeatherMetric from './WeatherMetric'

export default function WeatherSummary({ route }) {
  const summary = route.weather_summary
  const coverage = route.weather_coverage
  if (!summary || !coverage) return null
  const complete = summary.complete_coverage
  const names = Object.fromEntries(route.checkpoints.map((checkpoint) => [checkpoint.id, checkpointName(checkpoint)]))

  const detail = (max, count) => {
    if (!max) return 'No forecast data'
    if (complete) return `at ${names[max.checkpoint_id] ?? 'a checkpoint'}`
    return `Highest of ${count} checkpoint${count === 1 ? '' : 's'} with data`
  }

  return (
    <section aria-labelledby="weather-summary-heading" className="@container">
      <h2 id="weather-summary-heading" className="mb-2 text-base font-semibold text-ink">
        Weather at checkpoint arrival times
      </h2>
      <dl className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
        <WeatherMetric
          icon={Wind}
          label={complete ? 'Max Wind' : 'Max Wind (observed)'}
          value={formatWind(summary.max_wind_speed_mph?.value)}
          detail={detail(summary.max_wind_speed_mph, summary.wind_speed_mph_checkpoints)}
        />
        <WeatherMetric
          icon={Umbrella}
          label={complete ? 'Max Rain' : 'Max Rain (observed)'}
          value={formatRate(summary.max_rain_rate_in_per_hour?.value)}
          detail={detail(summary.max_rain_rate_in_per_hour, summary.rain_rate_in_per_hour_checkpoints)}
        />
        <WeatherMetric
          icon={Snowflake}
          label={complete ? 'Max Snowfall' : 'Max Snowfall (observed)'}
          value={formatRate(summary.max_snowfall_rate_in_per_hour?.value)}
          detail={detail(summary.max_snowfall_rate_in_per_hour, summary.snowfall_rate_in_per_hour_checkpoints)}
        />
        <WeatherMetric
          icon={Gauge}
          label="Forecast Coverage"
          value={`${coverageText(coverage)} checkpoints`}
          detail={complete ? 'All checkpoints forecast' : `${coverage.coverage_percent}% fully forecast`}
        />
      </dl>
    </section>
  )
}
