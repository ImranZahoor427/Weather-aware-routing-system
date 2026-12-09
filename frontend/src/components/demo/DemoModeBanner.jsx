import { RotateCcw } from 'lucide-react'
import { useId } from 'react'
import { DEMO_SCENARIOS } from '../../mocks/demoSample'
import DemoBadge from './DemoBadge'

export default function DemoModeBanner({ scenario, onScenarioChange, onReset, notice, compact = false, disabled = false }) {
  const id = useId()
  const current = DEMO_SCENARIOS.find((item) => item.id === scenario) ?? DEMO_SCENARIOS[0]

  if (compact) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
        <DemoBadge />
        <span>
          <span className="font-semibold">{current.label}:</span> {notice}
        </span>
      </p>
    )
  }

  return (
    <section aria-labelledby={`${id}-title`} className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950">
      <div className="flex flex-wrap items-center gap-2">
        <DemoBadge />
        <h2 id={`${id}-title`} className="font-semibold">
          Demo mode
        </h2>
      </div>
      <p className="mt-1.5">
        This build answers from a labelled sample, not the live API: one trip (Chicago, IL to Dallas, TX, 42,000 lb).
        The route shapes are a real captured route; all weather, risk and recommendation values are synthetic.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1 sm:max-w-sm">
          <label htmlFor={`${id}-scenario`} className="mb-1 block text-xs font-medium">
            Sample scenario
          </label>
          <select
            id={`${id}-scenario`}
            value={current.id}
            disabled={disabled}
            onChange={(event) => onScenarioChange(event.target.value)}
            aria-describedby={`${id}-scenario-text`}
            className="min-h-11 w-full rounded-lg border border-amber-400 bg-white px-2.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-primary sm:min-h-10"
          >
            {DEMO_SCENARIOS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={onReset}
          disabled={disabled}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 text-sm font-medium text-ink hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60 sm:min-h-10"
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          Reset to sample trip
        </button>
      </div>
      <p id={`${id}-scenario-text`} className="mt-1.5 text-xs">
        {current.description}
      </p>
    </section>
  )
}
