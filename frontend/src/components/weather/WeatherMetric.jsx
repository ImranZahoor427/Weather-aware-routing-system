export default function WeatherMetric({ icon: Icon, label, value, detail, compact = false }) {
  const missing = value === null || value === undefined
  return (
    <div className={`min-w-0 rounded-lg border border-line bg-surface ${compact ? 'px-2 py-1.5' : 'px-2.5 py-2'}`}>
      <dt className="flex items-center gap-1 text-xs text-muted">
        {Icon && <Icon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />}
        <span className="truncate">{label}</span>
      </dt>
      <dd
        className={`mt-0.5 font-semibold wrap-break-word tabular-nums ${missing ? 'text-muted' : 'text-ink'} ${
          compact ? 'text-[0.8125rem] leading-tight' : 'text-[0.95rem] leading-snug'
        }`}
      >
        {missing ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="block text-xs font-normal">Not available</span>
          </>
        ) : (
          value
        )}
      </dd>
      {detail && <dd className="text-xs wrap-break-word text-muted">{detail}</dd>}
    </div>
  )
}
