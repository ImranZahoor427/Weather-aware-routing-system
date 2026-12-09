import { Ban } from 'lucide-react'
import { noTravelCauses } from '../../utils/riskData'
import { checkpointName } from '../routes/checkpointLabels'

export const NO_TRAVEL_ROUTE_TEXT = 'No Travel — hazardous weather conditions detected.'

function causeText(cause) {
  if (cause.generic) return `${cause.text} (${cause.count} checkpoint${cause.count === 1 ? '' : 's'})`
  const more = cause.count > 1 ? ` (and ${cause.count - 1} more checkpoint${cause.count === 2 ? '' : 's'})` : ''
  return `${checkpointName(cause.checkpoint)}: ${cause.text}${more}`
}

export default function NoTravelRouteNotice({ route, compact = false, className = '' }) {
  const causes = noTravelCauses(route)
  if (causes.length === 0) return null
  const shown = compact ? causes.slice(0, 1) : causes
  return (
    <div
      data-no-travel-notice
      className={`rounded-lg border border-risk-no-travel/40 bg-red-50 px-3 py-2 text-xs text-slate-800 ${className}`}
    >
      <p className="flex items-start gap-1.5 font-semibold text-risk-no-travel">
        <Ban className="mt-px size-3.5 shrink-0" aria-hidden="true" />
        {NO_TRAVEL_ROUTE_TEXT}
      </p>
      <ul className="mt-1 space-y-0.5 pl-5">
        {shown.map((cause) => (
          <li key={cause.key} className="wrap-break-word">
            {causeText(cause)}
          </li>
        ))}
      </ul>
      {compact && causes.length > 1 && (
        <p className="mt-0.5 pl-5 text-muted">
          {causes.length - 1} more cause{causes.length === 2 ? '' : 's'} in the route details.
        </p>
      )}
    </div>
  )
}
