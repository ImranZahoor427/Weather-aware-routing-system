import { ClipboardList, CloudSun, Columns3, Route as RouteIcon } from 'lucide-react'

const WORKSPACE_VIEWS = [
  { id: 'results', label: 'Routes', icon: RouteIcon },
  { id: 'compare', label: 'Compare', icon: Columns3 },
  { id: 'weather', label: 'Weather Map', icon: CloudSun },
  { id: 'summary', label: 'Summary', icon: ClipboardList },
]

export default function WorkspaceTabs({ view, onChange, disabled = false }) {
  const active = view === 'details' ? 'results' : view
  return (
    <nav aria-label="Trip results views" className="relative -mx-1 overflow-x-auto px-1 pb-1">
      <ul className="grid grid-cols-2 gap-1 rounded-xl bg-navy p-1 shadow-sm sm:flex sm:w-max sm:min-w-full">
        {WORKSPACE_VIEWS.map(({ id, label, icon: Icon }) => {
          const current = id === active
          return (
            <li key={id} className="sm:flex-1">
              <button
                type="button"
                aria-current={current ? 'page' : undefined}
                disabled={disabled}
                onClick={() => onChange(id)}
                className={`inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-10 ${
                  current ? 'bg-primary text-white shadow-sm' : 'text-on-navy-muted hover:bg-navy-light hover:text-white'
                }`}
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                {label}
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
