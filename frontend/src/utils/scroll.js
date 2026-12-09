export function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

export function scrollToSection(id) {
  const element = document.getElementById(id)
  if (!element) return false
  element.scrollIntoView?.({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
  element.focus?.({ preventScroll: true })
  return true
}
