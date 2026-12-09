import { Ban, CircleCheck, CircleDashed, CircleHelp, Info, OctagonAlert, TriangleAlert } from 'lucide-react'
import { createElement } from 'react'
import { getRiskLevel, riskLevelKey, UNKNOWN_RISK_DESCRIPTION } from '../../constants/riskLevels'

const ICONS = {
  LOW: CircleCheck,
  MODERATE: Info,
  HIGH: TriangleAlert,
  SEVERE: OctagonAlert,
  NO_TRAVEL: Ban,
  UNKNOWN: CircleHelp,
}

export default function RiskBadge({ level, notEvaluated = false, size = 'sm', className = '' }) {
  const padding = size === 'xs' ? 'px-1.5 py-px text-[0.6875rem]' : 'px-2 py-0.5 text-xs'
  if (notEvaluated || level === undefined || level === null) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full bg-surface-2 font-medium whitespace-nowrap text-slate-700 ring-1 ring-slate-300/60 ring-inset ${padding} ${className}`}
      >
        {createElement(CircleDashed, { className: 'size-3.5 shrink-0', 'aria-hidden': 'true' })}
        Not evaluated
      </span>
    )
  }
  const key = riskLevelKey(level)
  const meta = getRiskLevel(key)
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full font-semibold whitespace-nowrap ring-1 ring-inset ${meta.badgeClass} ${padding} ${className}`}
    >
      {createElement(ICONS[key], { className: 'size-3.5 shrink-0', 'aria-hidden': 'true' })}
      <span className="sr-only">Risk: </span>
      {meta.label}
      {key === 'UNKNOWN' && <span className="sr-only"> ({UNKNOWN_RISK_DESCRIPTION})</span>}
    </span>
  )
}
