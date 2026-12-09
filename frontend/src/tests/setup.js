import '@testing-library/jest-dom/vitest'
import { configure } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

beforeEach(() => window.sessionStorage.clear())
afterEach(() => window.sessionStorage.clear())

configure({ asyncUtilTimeout: 5000 })

window.scrollTo = vi.fn()
Element.prototype.scrollIntoView = vi.fn()
window.matchMedia ??= vi.fn().mockImplementation((query) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}))

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.mock('../services/healthApi', async (importOriginal) => ({
  ...(await importOriginal()),
  checkServerHealth: vi.fn(async () => true),
}))

vi.mock('maplibre-gl', async () => {
  const { FakeMap, FakeNavigationControl, FakePopup } = await import('./mapLibreMock')
  return { Map: FakeMap, NavigationControl: FakeNavigationControl, Popup: FakePopup, setWorkerUrl: vi.fn() }
})
