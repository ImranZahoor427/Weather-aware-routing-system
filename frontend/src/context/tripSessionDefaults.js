import { initialTripForm, presetTripForm } from '../components/trip/tripFormModel'
import { DEFAULT_DEMO_SCENARIO, DEMO_SAMPLE } from '../mocks/demoSample'

export const DEFAULT_WEATHER_OPACITY = 0.6
export const UI_SAVE_DELAY_MS = 800

export function freshForm(demoScenario = DEFAULT_DEMO_SCENARIO) {
  if (!__DEMO_MODE__) return initialTripForm()
  return { ...presetTripForm(DEMO_SAMPLE, 'America/Chicago'), demoScenario }
}
