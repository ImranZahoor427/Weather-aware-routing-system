import { CalendarDays, Gauge, MapPin, Navigation, Weight } from 'lucide-react'
import { formatDateTimeInZone } from '../../utils/dateTime'
import { formatPounds } from '../../utils/formatDistance'

function Row({ icon: Icon, label, children }) {
  return (
    <div className="flex gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-xs text-muted">{label}</dt>
        <dd className="text-sm font-medium wrap-break-word text-ink">{children}</dd>
      </div>
    </div>
  )
}

export default function TripSummary({ trip }) {
  return (
    <section aria-labelledby="trip-details-heading" className="rounded-xl border border-line bg-surface p-4">
      <h2 id="trip-details-heading" className="text-sm font-semibold text-ink">
        Trip details
      </h2>
      <dl className="mt-3 grid gap-3">
        <Row icon={MapPin} label="Origin">
          {trip.origin.label}
        </Row>
        <Row icon={Navigation} label="Destination">
          {trip.destination.label}
        </Row>
        <Row icon={CalendarDays} label="Departure">
          {formatDateTimeInZone(trip.departureInstantMs, trip.timeZone)}
          <span className="block text-xs font-normal text-muted">{trip.timeZone.replaceAll('_', ' ')} time</span>
        </Row>
        <div className="grid grid-cols-2 gap-3">
          <Row icon={Weight} label="Load weight">
            {formatPounds(trip.loadWeightLbs)}
          </Row>
          <Row icon={Gauge} label="Sampling interval">
            Every {trip.samplingIntervalMiles} mi
          </Row>
        </div>
      </dl>
    </section>
  )
}
