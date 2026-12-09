export const RISK_LEVELS = Object.freeze({
  LOW: { label: 'Low', score: 0, hex: '#16a34a', dotClass: 'bg-risk-low', badgeClass: 'bg-green-50 text-green-800 ring-green-600/25' },
  MODERATE: { label: 'Moderate', score: 1, hex: '#eab308', dotClass: 'bg-risk-moderate', badgeClass: 'bg-yellow-50 text-yellow-800 ring-yellow-600/30' },
  HIGH: { label: 'High', score: 2, hex: '#f97316', dotClass: 'bg-risk-high', badgeClass: 'bg-orange-50 text-orange-800 ring-orange-600/25' },
  SEVERE: { label: 'Severe', score: 3, hex: '#dc2626', dotClass: 'bg-risk-severe', badgeClass: 'bg-red-50 text-red-800 ring-red-600/25' },
  NO_TRAVEL: { label: 'No Travel', score: 4, hex: '#7f1d1d', dotClass: 'bg-risk-no-travel', badgeClass: 'bg-risk-no-travel text-white ring-risk-no-travel' },
  UNKNOWN: { label: 'Unavailable', score: null, hex: '#64748b', dotClass: 'bg-risk-unknown', badgeClass: 'bg-slate-100 text-slate-700 ring-slate-400/30' },
})

export const RISK_LEVEL_ORDER = Object.freeze(['LOW', 'MODERATE', 'HIGH', 'SEVERE', 'NO_TRAVEL'])

export const UNKNOWN_RISK_DESCRIPTION = 'weather data unavailable'

export function getRiskLevel(level) {
  return RISK_LEVELS[level] ?? RISK_LEVELS.UNKNOWN
}

export function riskLevelKey(level) {
  return RISK_LEVELS[level] ? level : 'UNKNOWN'
}

export function levelForScore(score) {
  return RISK_LEVEL_ORDER[score] ?? 'UNKNOWN'
}
