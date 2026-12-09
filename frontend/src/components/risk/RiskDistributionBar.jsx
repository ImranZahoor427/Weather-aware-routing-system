import { getRiskLevel, RISK_LEVEL_ORDER } from '../../constants/riskLevels'

export default function RiskDistributionBar({ summary, showLegend = false, className = '' }) {
  const parts = [
    ...RISK_LEVEL_ORDER.map((level) => ({ level, miles: summary.riskMiles[level] ?? 0 })),
    { level: 'UNKNOWN', miles: summary.unassessedMiles ?? 0 },
  ]
  const total = parts.reduce((sum, part) => sum + part.miles, 0)
  const name = (part) => (part.level === 'UNKNOWN' ? 'Unassessed' : getRiskLevel(part.level).label)
  const description = parts
    .filter((part) => part.miles > 0)
    .map((part) => `${name(part)} ${part.miles.toFixed(1)} mi`)
    .join(', ')
  return (
    <div className={className}>
      <div
        role="img"
        aria-label={total > 0 ? `Risk distribution: ${description}` : 'Risk distribution: no assessed distance'}
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-2"
      >
        {total > 0 &&
          parts
            .filter((part) => part.miles > 0)
            .map((part) => (
              <span
                key={part.level}
                className={`h-full ${getRiskLevel(part.level).dotClass} ${part.level === 'UNKNOWN' ? 'opacity-50' : ''}`}
                style={{ width: `${(part.miles / total) * 100}%` }}
              />
            ))}
      </div>
      {showLegend && (
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-700" aria-hidden="true">
          {parts
            .filter((part) => part.miles > 0)
            .map((part) => (
              <li key={part.level} className="flex items-center gap-1 tabular-nums">
                <span className={`size-2 rounded-full ${getRiskLevel(part.level).dotClass}`} />
                {name(part)} {part.miles.toFixed(1)} mi
              </li>
            ))}
        </ul>
      )}
    </div>
  )
}
