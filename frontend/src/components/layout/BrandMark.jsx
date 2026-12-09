import { Truck } from 'lucide-react'

export default function BrandMark({ compact = false }) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-white shadow-sm">
        <Truck className="size-5" aria-hidden="true" />
      </span>
      <span className={`font-bold tracking-tight text-white ${compact ? 'text-base' : 'text-lg'}`}>
        TruckRoute <span className="text-sky">Pro</span>
      </span>
    </span>
  )
}
