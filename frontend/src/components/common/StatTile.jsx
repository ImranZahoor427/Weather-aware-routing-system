export default function StatTile({ icon: Icon, label, value, detail }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5 rounded-xl border border-line bg-surface p-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="size-4.5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <dt className="text-xs text-muted">{label}</dt>
        <dd className="mt-0.5 text-[0.95rem] leading-snug font-semibold wrap-break-word text-ink tabular-nums">{value}</dd>
        {detail && <dd className="text-xs wrap-break-word text-muted">{detail}</dd>}
      </div>
    </div>
  )
}
