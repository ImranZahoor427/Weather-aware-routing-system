const HOUR_MS = 3_600_000

const REFERENCE_MS = /* @__PURE__ */ Math.floor(/* @__PURE__ */ Date.now() / HOUR_MS) * HOUR_MS
const DEPARTURE_OFFSET_HOURS = 2

export const DEMO_SAMPLE = /* @__PURE__ */ Object.freeze({
  origin: /* @__PURE__ */ Object.freeze({
    id: 'demo:chicago',
    label: 'Chicago, IL, USA',
    latitude: 41.8781,
    longitude: -87.6298,
    result_type: 'locality',
  }),
  destination: /* @__PURE__ */ Object.freeze({
    id: 'demo:dallas',
    label: 'Dallas, TX, USA',
    latitude: 32.7767,
    longitude: -96.797,
    result_type: 'locality',
  }),
  loadWeightLbs: 42_000,
  referenceMs: REFERENCE_MS,
  departureMs: REFERENCE_MS + DEPARTURE_OFFSET_HOURS * HOUR_MS,
})

export const DEMO_SCENARIOS = /* @__PURE__ */ Object.freeze([
  /* @__PURE__ */ Object.freeze({
    id: 'mixed',
    label: 'Mixed conditions',
    description: 'Wind storm on one route, rain and gusty wind on the others; one route is recommended.',
  }),
  /* @__PURE__ */ Object.freeze({
    id: 'severe',
    label: 'Severe storm',
    description: 'No Travel conditions and missing forecasts: no route can be recommended.',
  }),
])

export const DEFAULT_DEMO_SCENARIO = 'mixed'
