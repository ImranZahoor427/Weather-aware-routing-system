import { CircleAlert, RotateCw } from 'lucide-react'
import Button from './Button'

export default function ErrorState({
  title = 'Something went wrong',
  message,
  requestId,
  onRetry,
  retryLabel = 'Try again',
  className = '',
}) {
  return (
    <div className={`flex gap-3 rounded-xl border border-red-200 bg-red-50 p-4 ${className}`} role="alert">
      <CircleAlert className="mt-0.5 size-5 shrink-0 text-red-700" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">{title}</p>
        {message && <p className="mt-1 text-sm wrap-break-word text-slate-700">{message}</p>}
        {requestId && <p className="mt-1 text-xs text-muted">Reference: {requestId}</p>}
        {onRetry && (
          <Button variant="outline" className="mt-3" onClick={onRetry}>
            <RotateCw className="size-4" aria-hidden="true" />
            {retryLabel}
          </Button>
        )}
      </div>
    </div>
  )
}
