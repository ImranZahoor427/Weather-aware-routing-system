import { ArrowRight, CloudRain, MapPinned, Route } from 'lucide-react'
import { Link } from 'react-router'
import { HOW_IT_WORKS_ID, ROUTES } from '../../constants/appConfig'
import Button from '../common/Button'

const STEPS = [
  {
    icon: MapPinned,
    title: 'Plan Your Trip',
    description: 'Enter origin, destination, departure time, and truck load.',
  },
  {
    icon: CloudRain,
    title: 'Analyze Weather',
    description: 'Evaluate forecasted weather at estimated checkpoint arrival times.',
  },
  {
    icon: Route,
    title: 'Compare Routes',
    description:
      "Compare available routes and identify the recommended option according to the assessment's risk rules.",
  },
]

export default function HowItWorks() {
  return (
    <section
      id={HOW_IT_WORKS_ID}
      aria-labelledby="how-it-works-heading"
      tabIndex={-1}
      className="scroll-mt-16 bg-app py-14 outline-none sm:py-16"
    >
      <div className="container-page">
        <div className="mx-auto max-w-2xl text-center">
          <h2 id="how-it-works-heading" className="text-2xl font-bold tracking-tight text-ink sm:text-[1.75rem]">
            How It Works
          </h2>
          <p className="mt-2 text-base text-muted">From trip details to a recommended route in three steps.</p>
        </div>

        <ol className="mt-10 grid gap-4 md:grid-cols-3 md:gap-6">
          {STEPS.map(({ icon: Icon, title, description }, index) => (
            <li key={title} className="rounded-xl border border-line bg-surface p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <span
                  className="flex size-10 items-center justify-center rounded-full bg-primary text-sm font-bold text-white tabular-nums"
                  aria-hidden="true"
                >
                  {String(index + 1).padStart(2, '0')}
                </span>
                <Icon className="size-6 text-primary" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-lg font-semibold text-ink">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{description}</p>
            </li>
          ))}
        </ol>

        <div className="mt-10 flex justify-center">
          <Button as={Link} to={ROUTES.plan} size="lg">
            Plan a Trip
            <ArrowRight className="size-5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </section>
  )
}
