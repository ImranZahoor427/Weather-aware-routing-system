export default function BottomSheet({ label, children }) {
  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-label={label}
      className="fixed inset-x-0 bottom-0 z-50 max-h-[min(70svh,34rem)] overflow-y-auto rounded-t-2xl border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_32px_-8px_rgb(15_23_42/0.35)]"
    >
      <div className="sticky top-0 z-10 flex justify-center bg-surface pt-2 pb-1" aria-hidden="true">
        <span className="h-1 w-10 rounded-full bg-slate-300" />
      </div>
      <p className="sr-only" aria-live="polite">
        {label} shown at the bottom of the screen.
      </p>
      {children}
    </div>
  )
}
