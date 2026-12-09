import { Clock, CloudSun, ShieldCheck, Truck } from 'lucide-react'

const FEATURES = [
  {
    icon: CloudSun,
    title: 'Weather-Aware Routing',
    description: 'Compare forecasted weather conditions along alternative routes.',
  },
  {
    icon: ShieldCheck,
    title: 'Risk Analysis',
    description: 'Evaluate wind, rain, and snowfall using defined risk thresholds.',
  },
  {
    icon: Truck,
    title: 'Load-Aware Assessment',
    description: 'Account for truck load weight when evaluating wind-related risk.',
  },
  {
    icon: Clock,
    title: '48-Hour Forecast',
    description: 'Explore forecast weather along your routes for the next 48 hours.',
  },
]

export default function FeatureStrip() {
  return (
    <section aria-labelledby="features-heading" className="border-t border-white/10 bg-navy-dark">
      <h2 id="features-heading" className="sr-only">
        Key capabilities
      </h2>
      <ul className="container-page grid gap-x-8 py-4 sm:grid-cols-2 lg:grid-cols-4 lg:gap-x-0 lg:py-0">
        {FEATURES.map(({ icon: Icon, title, description }) => (
          <li key={title} className="flex items-start gap-3 py-4 lg:border-white/10 lg:px-6 lg:py-7 lg:not-first:border-l lg:first:pl-0">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/5 text-sky ring-1 ring-white/10">
              <Icon className="size-5" aria-hidden="true" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-white">{title}</h3>
              <p className="mt-1 text-sm leading-snug text-on-navy-muted">{description}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
