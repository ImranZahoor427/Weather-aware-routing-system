import { ArrowRight, CloudSun } from 'lucide-react'
import { Link } from 'react-router'
import truckHero from '../../assets/images/truck-hero.svg'
import { HOW_IT_WORKS_ID, ROUTES } from '../../constants/appConfig'
import { scrollToSection } from '../../utils/scroll'
import Button from '../common/Button'

export default function HeroSection() {
  return (
    <section aria-labelledby="hero-heading" className="relative isolate overflow-hidden bg-navy text-white">
      <div className="container-page relative py-12 sm:py-16 lg:flex lg:min-h-120 lg:items-center lg:py-20">
        <div className="relative z-10 max-w-xl lg:max-w-136">
          <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold tracking-[0.14em] text-sky uppercase">
            <CloudSun className="size-4" aria-hidden="true" />
            Weather-aware routing
          </p>
          <h1
            id="hero-heading"
            className="mt-5 text-[2.25rem] leading-[1.1] font-bold tracking-tight sm:text-5xl lg:text-hero"
          >
            Safer Truck Routes <span className="text-sky">with Weather Intelligence</span>
          </h1>
          <p className="mt-5 max-w-lg text-base leading-relaxed text-on-navy-muted sm:text-lg">
            Plan your journey using forecasted weather, truck load weight, and travel time to compare routes and make
            informed travel decisions.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button as={Link} to={ROUTES.plan} size="lg">
              Plan a Trip
              <ArrowRight className="size-5" aria-hidden="true" />
            </Button>
            <Button
              as={Link}
              to={ROUTES.howItWorks}
              size="lg"
              variant="outline-inverse"
              onClick={() => scrollToSection(HOW_IT_WORKS_ID)}
            >
              How it works
            </Button>
          </div>
        </div>
      </div>

      <div className="container-page pb-10 lg:absolute lg:inset-y-0 lg:right-0 lg:-z-10 lg:w-[64%] lg:max-w-none lg:p-0">
        <img
          src={truckHero}
          width="960"
          height="540"
          alt="Illustration of a semi-truck driving along a highway at dusk"
          fetchPriority="high"
          decoding="async"
          className="aspect-video w-full rounded-xl object-cover ring-1 ring-white/10 lg:aspect-auto lg:h-full lg:rounded-none lg:object-[75%_center] lg:ring-0"
        />
        <div
          className="pointer-events-none absolute inset-0 hidden bg-linear-to-r from-navy via-navy/50 via-25% to-transparent to-60% lg:block"
          aria-hidden="true"
        />
      </div>
    </section>
  )
}
