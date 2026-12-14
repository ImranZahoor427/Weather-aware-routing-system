import { Building2, CircleCheck, LoaderCircle, MapPin, Mountain, Route as RouteIcon, RotateCw, X } from 'lucide-react'
import { useId, useState } from 'react'
import { LOCATION_SEARCH_MIN_LENGTH } from '../../constants/appConfig'
import { useLocationSearch } from '../../hooks/useLocationSearch'
import { FIELD_CLASS, FieldMessage } from '../common/Input'

const RESULT_TYPES = {
  locality: 'City or town',
  localadmin: 'City or town',
  borough: 'District',
  neighbourhood: 'Neighbourhood',
  county: 'County · broad area',
  macrocounty: 'Region · broad area',
  region: 'Region · broad area',
  macroregion: 'Region · broad area',
  country: 'Country · broad area',
  postalcode: 'Postal code',
  address: 'Address',
  street: 'Street',
  venue: 'Place',
}

const UNSUITABLE_KINDS = new Set(['feature', 'region'])
const KIND_ICONS = { settlement: Building2, street: RouteIcon, address: MapPin, place: MapPin, feature: Mountain, region: MapPin }

function describeLocationType(location) {
  const type = typeof location?.place_type === 'string' ? location.place_type : RESULT_TYPES[location?.result_type]
  if (!type) return null
  if (location?.kind === 'feature') return `${type} · may not be reachable by truck`
  if (location?.kind === 'region') return `${type} · broad area, not a precise destination`
  return type
}

function searchErrorMessage(error) {
  if (error?.code === 'RATE_LIMITED') return 'Too many searches. Wait a moment, then try again.'
  if (error?.code === 'PROVIDER_NOT_CONFIGURED') return 'Location search is not configured on the server.'
  return 'Location search is unavailable right now.'
}

export default function LocationAutocomplete({ id: idProp, label, value, onChange, error, placeholder, icon: Icon = MapPin }) {
  const generatedId = useId()
  const id = idProp ?? generatedId
  const inputId = `${id}-input`
  const listId = `${id}-list`
  const messageId = `${id}-message`
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const search = useLocationSearch(value.text, { enabled: !value.location })

  const results = search.status === 'success' ? search.results : []
  const typed = value.text.trim()
  const showPanel = open && !value.location && typed.length > 0
  const tooShort = typed.length < LOCATION_SEARCH_MIN_LENGTH

  function select(location) {
    onChange({ text: location.label, location })
    setOpen(false)
    setActiveIndex(-1)
  }

  function handleKeyDown(event) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setOpen(true)
      if (results.length) setActiveIndex((index) => (index + 1) % results.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (results.length) setActiveIndex((index) => (index <= 0 ? results.length - 1 : index - 1))
    } else if (event.key === 'Enter' && showPanel) {
      event.preventDefault()
      if (results[activeIndex]) select(results[activeIndex])
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
      setActiveIndex(-1)
    }
  }

  const activeId = showPanel && results[activeIndex] ? `${id}-option-${activeIndex}` : undefined
  let status = null
  if (showPanel) {
    if (tooShort) status = `Type at least ${LOCATION_SEARCH_MIN_LENGTH} characters to search.`
    else if (search.status === 'loading') status = 'Searching locations…'
    else if (search.status === 'error') status = searchErrorMessage(search.error)
    else if (search.status === 'success' && results.length === 0)
      status = 'No matching locations. Try a city, full address or postal code.'
  }

  return (
    <div className="relative">
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        <Icon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <input
          id={inputId}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-autocomplete="list"
          aria-expanded={showPanel && results.length > 0}
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-invalid={error ? true : undefined}
          aria-describedby={messageId}
          placeholder={placeholder}
          value={value.text}
          maxLength={120}
          className={`${FIELD_CLASS} h-11 pl-9 ${value.text ? 'pr-20 sm:pr-16' : 'pr-3'} ${error ? 'border-red-600' : 'border-line'}`}
          onChange={(event) => {
            onChange({ text: event.target.value, location: null })
            setOpen(true)
            setActiveIndex(-1)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={handleKeyDown}
        />
        <div className="absolute inset-y-0 right-1 flex items-center gap-0.5">
          {search.status === 'loading' && !tooShort && (
            <LoaderCircle className="size-4 animate-spin text-muted motion-reduce:animate-none" aria-hidden="true" />
          )}
          {value.location && <CircleCheck className="size-4 text-primary" aria-hidden="true" />}
          {value.text && (
            <button
              type="button"
              className="flex size-11 items-center justify-center rounded-md text-muted sm:size-9 hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-primary"
              aria-label={`Clear ${label.toLowerCase()}`}
              onClick={() => {
                onChange({ text: '', location: null })
                document.getElementById(inputId)?.focus()
              }}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <ul
        id={listId}
        role="listbox"
        aria-label={`${label} suggestions`}
        className={
          showPanel && results.length > 0
            ? 'absolute z-30 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-line bg-surface py-1 shadow-lg'
            : 'hidden'
        }
      >
        {showPanel &&
          results.map((location, index) => {
            const type = describeLocationType(location)
            const unsuitable = UNSUITABLE_KINDS.has(location.kind)
            const KindIcon = KIND_ICONS[location.kind] ?? MapPin
            return (
            <li
              key={`${location.id}-${index}`}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={`flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-sm ${
                index === activeIndex ? 'bg-primary/10 text-ink' : 'text-ink hover:bg-surface-2'
              }`}
              onMouseDown={(event) => {
                event.preventDefault()
                select(location)
              }}
              onMouseEnter={() => setActiveIndex(index)}
            >
              <KindIcon className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block wrap-break-word">{location.label}</span>
                {type && <span className={`block text-xs ${unsuitable ? 'text-amber-800' : 'text-muted'}`}>{type}</span>}
              </span>
            </li>
            )
          })}
      </ul>

      {status && (
        <div className="absolute z-30 mt-1 flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-muted shadow-lg">
          <span>{status}</span>
          {search.status === 'error' && !tooShort && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 font-medium sm:min-h-9 text-primary hover:bg-primary/10"
              onMouseDown={(event) => {
                event.preventDefault()
                search.retry()
              }}
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              Try again
            </button>
          )}
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {showPanel && search.status === 'success' && results.length > 0
          ? `${results.length} suggestion${results.length === 1 ? '' : 's'} available. Use the up and down arrows to choose.`
          : (status ?? '')}
      </p>

      <FieldMessage
        id={messageId}
        error={error}
        hint={
          value.location
            ? UNSUITABLE_KINDS.has(value.location.kind)
              ? `Selected: ${describeLocationType(value.location)}. A nearby town or road usually routes better.`
              : 'Location selected. Truck access is checked when routes are found.'
            : 'Search for a city, address or postal code, then choose a suggestion.'
        }
      />
    </div>
  )
}
