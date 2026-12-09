const WHOLE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const ONE_DECIMAL = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const POUNDS = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

export function formatMiles(miles) {
  if (typeof miles !== 'number' || !Number.isFinite(miles)) return '—'
  return `${(miles >= 100 ? WHOLE : ONE_DECIMAL).format(miles)} mi`
}

export function formatPounds(pounds) {
  if (typeof pounds !== 'number' || !Number.isFinite(pounds)) return '—'
  return `${POUNDS.format(pounds)} lb`
}

export function formatCheckpointMiles(miles) {
  if (typeof miles !== 'number' || !Number.isFinite(miles)) return '—'
  return `${ONE_DECIMAL.format(miles)} mi`
}
