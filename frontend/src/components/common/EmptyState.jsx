import { Info } from 'lucide-react'

export default function EmptyState({ icon: Icon = Info, title, description, badge, action, className = '' }) {
  return (
    <div
      className={`flex flex-col items-center rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center ${className}`}
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Icon className="size-6" aria-hidden="true" />
      </span>
      {badge && (
        <span className="mt-4 rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
          {badge}
        </span>
      )}
      <h2 className="mt-3 text-lg font-semibold text-ink">{title}</h2>
      {description && <p className="mt-2 max-w-md text-sm text-muted">{description}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  )
}
