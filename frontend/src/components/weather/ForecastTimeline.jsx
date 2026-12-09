import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from 'lucide-react'
import { useEffect, useId } from 'react'
import { FORECAST_TIMELINE_HOURS } from '../../constants/appConfig'
import { useMediaQuery } from '../../hooks/useMediaQuery'
import { forecastTimeLabel } from '../../utils/heatmapData'

const TICKS = [0, 6, 12, 18, 24, 36, 48]
const NARROW_TICKS = new Set([0, 12, 24, 36, 48])
export const PLAYBACK_STEP_MS = 700
export const REDUCED_MOTION_STEP_MS = 1400

const CONTROL =
  'inline-flex size-11 items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 sm:size-10'

export default function ForecastTimeline({
  hour,
  onHourChange,
  playing,
  onPlayingChange,
  referenceMs,
  timeZone,
  disabled = false,
  maxHour = FORECAST_TIMELINE_HOURS,
  frameStatus = null,
}) {
  const id = useId()
  const label = forecastTimeLabel(referenceMs, hour, timeZone)
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const stepMs = reducedMotion ? REDUCED_MOTION_STEP_MS : PLAYBACK_STEP_MS
  const frameNote = frameStatus === 'unavailable' ? 'no forecast' : frameStatus === 'partial' ? 'partial forecast' : null

  useEffect(() => {
    if (!playing || disabled) return undefined
    if (hour >= maxHour) {
      onPlayingChange(false)
      return undefined
    }
    const timer = setTimeout(() => onHourChange(Math.min(maxHour, hour + 1)), stepMs)
    return () => clearTimeout(timer)
  }, [playing, disabled, hour, maxHour, onHourChange, onPlayingChange, stepMs])

  const step = (delta) => {
    onPlayingChange(false)
    onHourChange(Math.max(0, Math.min(maxHour, hour + delta)))
  }

  return (
    <section aria-labelledby={`${id}-title`} className="rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={`${id}-title`} className="text-sm font-semibold text-ink">
          Forecast timeline (0–{maxHour} h)
        </h3>
        <p className="text-xs text-muted" aria-live="polite">
          {disabled ? (
            'Not available'
          ) : (
            <>
              <span className="mr-1.5 rounded-md bg-primary px-1.5 py-0.5 font-semibold text-white tabular-nums">+{hour} h</span>
              <span className="font-medium text-ink">{label ?? '—'}</span>
              {frameNote && <span className="ml-1.5 text-amber-800">({frameNote})</span>}
            </>
          )}
        </p>
      </div>

      <div className="mt-3">
        <label htmlFor={`${id}-slider`} className="sr-only">
          Forecast hour
        </label>
        <input
          id={`${id}-slider`}
          type="range"
          min={0}
          max={maxHour}
          step={1}
          value={hour}
          disabled={disabled}
          aria-valuetext={
            disabled ? 'Not available' : `${hour} hours ahead${label ? `, ${label}` : ''}${frameNote ? `, ${frameNote}` : ''}`
          }
          onChange={(event) => {
            onPlayingChange(false)
            onHourChange(Number(event.target.value))
          }}
          className="h-11 w-full cursor-pointer accent-primary disabled:cursor-not-allowed"
        />
        <div className="relative mx-2.5 h-4 text-[0.6875rem] text-muted tabular-nums" aria-hidden="true">
          {TICKS.map((tick) => (
            <span
              key={tick}
              className={`absolute -translate-x-1/2 ${NARROW_TICKS.has(tick) ? '' : 'hidden sm:inline'} ${
                tick === hour && !disabled ? 'font-semibold text-primary' : ''
              }`}
              style={{ left: `${(tick / maxHour) * 100}%` }}
            >
              {tick === 0 ? 'Now' : `${tick}h`}
            </span>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={CONTROL} onClick={() => step(-1)} disabled={disabled || hour <= 0} aria-label="Previous hour">
          <ChevronLeft className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`${CONTROL} w-auto! px-3.5 font-semibold`}
          onClick={() => {
            if (!playing && hour >= maxHour) onHourChange(0)
            onPlayingChange(!playing)
          }}
          disabled={disabled}
          aria-pressed={playing}
        >
          {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
          <span className="ml-1.5 text-sm">{playing ? 'Pause' : 'Play'}</span>
        </button>
        <button type="button" className={CONTROL} onClick={() => step(1)} disabled={disabled || hour >= maxHour} aria-label="Next hour">
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`${CONTROL} w-auto! px-3 text-sm font-medium`}
          onClick={() => {
            onPlayingChange(false)
            onHourChange(0)
          }}
          disabled={disabled || hour === 0}
        >
          <RotateCcw className="size-4" aria-hidden="true" />
          <span className="ml-1.5">Reset to hour 0</span>
        </button>
      </div>
      <p className="mt-2 text-xs text-muted">Explore upcoming weather without changing your planned trip.</p>
    </section>
  )
}
