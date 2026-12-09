import { LoaderCircle } from 'lucide-react'
import ErrorState from './ErrorState'

export default function ServerStatusNotice({ status, onRetry }) {
  if (status === 'waking') {
    return (
      <div className="rounded-xl border border-line bg-surface p-3.5 shadow-sm" role="status" aria-live="polite">
        <p className="flex items-center gap-2 text-sm font-semibold text-ink">
          <LoaderCircle className="size-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
          Starting the planning server…
        </p>
        <p className="mt-1 text-sm text-muted">
          The free hosting service pauses when it has been idle, so the first request can take up to a minute. You can
          fill in the trip details meanwhile.
        </p>
      </div>
    )
  }
  if (status === 'unreachable') {
    return (
      <ErrorState
        title="The planning server is not responding"
        message="Location search and route planning will not work until it answers. Check your connection, then try again."
        onRetry={onRetry}
      />
    )
  }
  return null
}
