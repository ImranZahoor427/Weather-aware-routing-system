const PLAIN = /^\d+(\.\d+)?$/
const GROUPED = /^\d{1,3}(,\d{3})+(\.\d+)?$/

export function parseLoadWeight(text) {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return { error: 'Enter the load weight in pounds (0 if empty).' }
  if (trimmed.startsWith('-')) return { error: 'Load weight cannot be negative.' }
  if (!PLAIN.test(trimmed) && !GROUPED.test(trimmed)) return { error: 'Enter a number of pounds, such as 40000.' }
  const value = Number(trimmed.replaceAll(',', ''))
  return Number.isFinite(value) ? { value } : { error: 'Enter a number of pounds, such as 40000.' }
}
