import { useId } from 'react'
import Skeleton from '../common/Skeleton'
import RouteCard from './RouteCard'

export function RouteListSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      {[0, 1, 2].map((key) => (
        <div key={key} className="rounded-xl border border-line bg-surface p-4">
          <Skeleton className="h-5 w-24" />
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
          </div>
        </div>
      ))}
    </div>
  )
}

export default function RouteList({ routes, selectedRouteId, onSelect, onViewDetails, timeZone, recommendedRouteId = null }) {
  const id = useId()
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold text-ink">
        {routes.length} available route{routes.length === 1 ? '' : 's'}
      </legend>
      <div className="flex flex-col gap-3">
        {routes.map((route) => (
          <RouteCard
            key={route.id}
            name={`${id}-route`}
            route={route}
            selected={route.id === selectedRouteId}
            onSelect={onSelect}
            onViewDetails={onViewDetails}
            timeZone={timeZone}
            recommended={route.id === recommendedRouteId}
          />
        ))}
      </div>
    </fieldset>
  )
}
