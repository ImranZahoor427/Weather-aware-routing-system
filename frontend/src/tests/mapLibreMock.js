import { vi } from 'vitest'

export class FakeMap {
  static instances = []
  static behavior = 'load'

  constructor(options) {
    if (FakeMap.behavior === 'throw') throw new Error('WebGL not supported')
    this.options = options
    this.handlers = []
    this.sources = new Map()
    this.layers = []
    this.fitBounds = vi.fn()
    this.easeTo = vi.fn()
    this.resize = vi.fn()
    this.remove = vi.fn()
    this.setPaintProperty = vi.fn()
    this.setLayoutProperty = vi.fn()
    this.addControl = vi.fn()
    this.touchZoomRotate = { disableRotation: vi.fn() }
    this.canvas = { style: {} }
    this.renderedFeatures = []
    this.visibleBounds = { contains: () => true }
    this.popups = []
    FakeMap.instances.push(this)
    const behavior = FakeMap.behavior
    queueMicrotask(() => {
      if (behavior === 'error') this.fire('error', { error: new Error('style failed') })
      else {
        this.fire('style.load')
        this.fire('load')
      }
    })
  }

  on(type, layerOrHandler, handler) {
    const layer = typeof layerOrHandler === 'string' ? layerOrHandler : null
    this.handlers.push({ type, layer, handler: handler ?? layerOrHandler })
    return this
  }

  fire(type, event = {}, layer = null) {
    for (const entry of this.handlers) if (entry.type === type && entry.layer === layer) entry.handler(event)
  }

  addSource(id) {
    this.sources.set(id, { setData: vi.fn() })
  }

  getSource(id) {
    return this.sources.get(id)
  }

  addLayer(layer) {
    this.layers.push(layer)
  }

  getLayer(id) {
    return this.layers.find((layer) => layer.id === id)
  }

  queryRenderedFeatures() {
    return this.renderedFeatures
  }

  getBounds() {
    return this.visibleBounds
  }

  getStyle() {
    return { layers: [{ id: 'place-label', type: 'symbol', layout: { 'text-font': ['Noto Sans Regular'] } }] }
  }

  getCanvas() {
    return this.canvas
  }
}

export class FakeNavigationControl {}

export class FakePopup {
  constructor(options) {
    this.options = options
    this.lngLat = null
    this.node = null
    this.map = null
  }

  setDOMContent(node) {
    this.node = node
    return this
  }

  setLngLat(lngLat) {
    this.lngLat = lngLat
    return this
  }

  addTo(map) {
    this.map = map
    map.popups.push(this)
    map.options.container.appendChild(this.node)
    return this
  }

  remove() {
    this.node?.remove()
    if (this.map) this.map.popups = this.map.popups.filter((popup) => popup !== this)
    return this
  }
}

export function resetFakeMaps() {
  FakeMap.instances = []
  FakeMap.behavior = 'load'
}
