import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RouteMap from '../components/map/RouteMap'
import { MAP_IDS, weatherRadius } from '../components/map/mapData'
import { FakeMap, resetFakeMaps } from './mapLibreMock'
import { CHICAGO, DETROIT, planResult } from './tripFixtures'

const { routes } = planResult()

function renderMap(props = {}) {
  const all = { routes, selectedRouteId: 'route-1', onSelectRoute: vi.fn(), origin: CHICAGO, destination: DETROIT, fitKey: 'a', ...props }
  const view = render(<RouteMap {...all} />)
  return { ...view, props: all, rerenderWith: (next) => view.rerender(<RouteMap {...all} {...next} />) }
}

async function mapReady() {
  const legend = await screen.findByRole('group', { name: 'Map legend' })
  await waitFor(() => expect(FakeMap.instances[0].fitBounds).toHaveBeenCalled())
  return legend
}

const lastData = (map, sourceId) => map.getSource(sourceId).setData.mock.calls.at(-1)[0]

describe('RouteMap', () => {
  beforeEach(() => resetFakeMaps())

  it('creates one map, adds route and endpoint layers, and shows routes, legend and controls', async () => {
    renderMap()
    expect(await mapReady()).toHaveTextContent('Route 1')
    expect(FakeMap.instances).toHaveLength(1)

    const map = FakeMap.instances[0]
    expect(map.layers.map((layer) => layer.id)).toEqual([
      MAP_IDS.weatherCells,
      MAP_IDS.weatherNoData,
      MAP_IDS.routesUnselected,
      MAP_IDS.routeSelectedCasing,
      MAP_IDS.routeSelected,
      MAP_IDS.riskSegments,
      MAP_IDS.riskSegmentsUnknown,
      MAP_IDS.routesHit,
      MAP_IDS.checkpointsNoTravel,
      MAP_IDS.checkpointsOther,
      MAP_IDS.checkpointsRoute,
      MAP_IDS.checkpointSelected,
      MAP_IDS.checkpointSelectedDot,
      MAP_IDS.checkpointsHit,
      MAP_IDS.endpointHalo,
      MAP_IDS.endpointDot,
      MAP_IDS.endpointLabels,
    ])
    expect(lastData(map, MAP_IDS.routesSource).features.map((feature) => feature.properties.selected)).toEqual([
      true,
      false,
      false,
    ])
    expect(lastData(map, MAP_IDS.endpointsSource).features).toHaveLength(2)
    expect(map.fitBounds).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Fit all routes' })).toBeInTheDocument()
  })

  it('updates data with setData on selection, without a new map or a camera move', async () => {
    const { rerenderWith } = renderMap()
    await mapReady()
    const map = FakeMap.instances[0]

    rerenderWith({ selectedRouteId: 'route-3' })

    expect(FakeMap.instances).toHaveLength(1)
    expect(lastData(map, MAP_IDS.routesSource).features.map((feature) => feature.properties.selected)).toEqual([
      false,
      false,
      true,
    ])
    expect(map.fitBounds).toHaveBeenCalledTimes(1)

    rerenderWith({ selectedRouteId: 'route-3', fitKey: 'b' })
    expect(map.fitBounds).toHaveBeenCalledTimes(2)
  })

  it('selects a route clicked on the map and refits on request', async () => {
    const { props } = renderMap()
    await mapReady()
    const map = FakeMap.instances[0]

    act(() => map.fire('click', { features: [{ properties: { id: 'route-2' } }] }, MAP_IDS.routesHit))
    expect(props.onSelectRoute).toHaveBeenCalledWith('route-2')

    await userEvent.click(screen.getByRole('button', { name: 'Fit all routes' }))
    expect(map.fitBounds).toHaveBeenCalledTimes(2)
  })

  it('removes the map on unmount', async () => {
    const { unmount } = renderMap()
    await mapReady()
    unmount()
    expect(FakeMap.instances[0].remove).toHaveBeenCalledTimes(1)
  })

  it('shows a fallback when the map style fails to load', async () => {
    FakeMap.behavior = 'error'
    renderMap()
    expect(await screen.findByText('The map could not be loaded')).toBeInTheDocument()
    expect(screen.getByText(/Route options and trip details still work/)).toBeInTheDocument()
  })

  it('shows a fallback when WebGL is unavailable', async () => {
    FakeMap.behavior = 'throw'
    renderMap()
    expect(await screen.findByText('The map could not be loaded')).toBeInTheDocument()
    expect(FakeMap.instances).toHaveLength(0)
  })

  it('offers "Fit to locations" before routes exist, and nothing without locations', async () => {
    const { rerenderWith } = renderMap({ routes: [], selectedRouteId: null })
    expect(await screen.findByRole('button', { name: 'Fit to locations' })).toBeInTheDocument()
    rerenderWith({ routes: [], selectedRouteId: null, origin: null, destination: null })
    expect(screen.queryByRole('button', { name: /Fit/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Map legend' })).not.toBeInTheDocument()
  })

  it('draws the selected route’s checkpoints by default and every route’s on request', async () => {
    const { rerenderWith } = renderMap()
    await mapReady()
    const map = FakeMap.instances[0]
    const routeIds = () => new Set(lastData(map, MAP_IDS.checkpointsSource).features.map((f) => f.properties.routeId))

    expect(routeIds()).toEqual(new Set(['route-1']))
    expect(screen.getByRole('group', { name: 'Map legend' })).toHaveTextContent('Checkpoint')

    rerenderWith({ showAllCheckpoints: true })
    expect(routeIds()).toEqual(new Set(['route-1', 'route-2', 'route-3']))
    const first = lastData(map, MAP_IDS.checkpointsSource).features[0]
    expect(first.geometry.coordinates).toEqual([routes[0].checkpoints[0].longitude, routes[0].checkpoints[0].latitude])
    expect(FakeMap.instances).toHaveLength(1)
  })

  it('shows one popup for the selected checkpoint, with a legend entry, and removes it on unmount', async () => {
    const onSelectCheckpoint = vi.fn()
    const { rerenderWith, unmount } = renderMap({ selectedCheckpointId: 'route-1-cp-3', onSelectCheckpoint, timeZone: 'America/Chicago' })
    const popup = await screen.findByRole('region', { name: 'Checkpoint 3 · Route 1' })
    const map = FakeMap.instances[0]

    expect(popup).toHaveTextContent('75.0 mi')
    expect(popup).toHaveTextContent(/\d{1,2}:\d{2} [AP]M CST/)
    expect(map.popups).toHaveLength(1)
    expect(map.popups[0].lngLat).toEqual([routes[0].checkpoints[3].longitude, routes[0].checkpoints[3].latitude])
    expect(screen.getByRole('group', { name: 'Map legend' })).toHaveTextContent('Selected checkpoint')

    await userEvent.click(screen.getByRole('button', { name: 'Close checkpoint details' }))
    expect(onSelectCheckpoint).toHaveBeenCalledWith(null)

    rerenderWith({ selectedCheckpointId: 'route-1-cp-4' })
    expect(map.popups).toHaveLength(1)
    expect(await screen.findByRole('region', { name: 'Checkpoint 4 · Route 1' })).toBeInTheDocument()

    unmount()
    expect(map.popups).toHaveLength(0)
  })

  it('pans to an out-of-view checkpoint without animation when motion is reduced', async () => {
    const { rerenderWith } = renderMap()
    await mapReady()
    const map = FakeMap.instances[0]
    map.visibleBounds = { contains: () => false }
    const original = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }))
    try {
      rerenderWith({ selectedCheckpointId: 'route-1-cp-2' })
      expect(map.easeTo).toHaveBeenLastCalledWith({
        center: [routes[0].checkpoints[2].longitude, routes[0].checkpoints[2].latitude],
        duration: 0,
      })
    } finally {
      window.matchMedia = original
    }
  })

  it('frames only the route in details', async () => {
    renderMap({ focusRouteId: 'route-3', fitKey: 'details' })
    await mapReady()
    const map = FakeMap.instances[0]
    const [[west, south], [east, north]] = map.fitBounds.mock.calls.at(-1)[0]
    const lats = routes[2].geometry.coordinates.map(([, lat]) => lat)
    expect(north).toBe(Math.max(...lats, 41.87897, 42.33168))
    expect(south).toBe(Math.min(...lats, 41.87897, 42.33168))
    expect([west, east]).toEqual([-87.66063, -83.04792])
    expect(screen.getByRole('button', { name: 'Fit route' })).toBeInTheDocument()
  })

  it('shows the legend by default and collapses it from the Map Legend button, without moving the map', async () => {
    renderMap()
    const toggle = await screen.findByRole('button', { name: 'Map Legend' })
    const legend = screen.getByRole('group', { name: 'Map legend' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveAttribute('aria-controls', legend.id)
    const map = FakeMap.instances[0]
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalled())
    const fits = map.fitBounds.mock.calls.length
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('group', { name: 'Map legend' })).not.toBeInTheDocument()
    await userEvent.click(toggle)
    expect(screen.getByRole('group', { name: 'Map legend' })).toHaveTextContent('Route 1')
    expect(map.fitBounds).toHaveBeenCalledTimes(fits)
    expect(FakeMap.instances).toHaveLength(1)
  })

  it('starts with the legend closed on a phone-width screen, unless the user chose otherwise', async () => {
    const original = window.matchMedia
    window.matchMedia = (query) => ({
      matches: query === '(max-width: 639.98px)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    const { unmount } = renderMap({ legendOpen: null })
    const toggle = await screen.findByRole('button', { name: 'Map Legend' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(screen.getByRole('group', { name: 'Map legend' })).toBeInTheDocument()
    unmount()
    renderMap({ legendOpen: true })
    expect(await screen.findByRole('button', { name: 'Map Legend' })).toHaveAttribute('aria-expanded', 'true')
    window.matchMedia = original
  })

  it('starts with the legend closed on a short landscape screen', async () => {
    const original = window.matchMedia
    window.matchMedia = (query) => ({
      matches: query === '(max-height: 599.98px)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    try {
      renderMap({ legendOpen: null })
      expect(await screen.findByRole('button', { name: 'Map Legend' })).toHaveAttribute('aria-expanded', 'false')
    } finally {
      window.matchMedia = original
    }
  })

  it('follows a controlled legend preference', async () => {
    const onLegendOpenChange = vi.fn()
    renderMap({ legendOpen: false, onLegendOpenChange })
    const toggle = await screen.findByRole('button', { name: 'Map Legend' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('group', { name: 'Map legend' })).not.toBeInTheDocument()
    await userEvent.click(toggle)
    expect(onLegendOpenChange).toHaveBeenCalledWith(true)
  })

  it('shows one shared risk key when the route risk and the combined-risk weather layer are both drawn', async () => {
    const riskRoutes = [{ ...routes[0], risk_segments: [{ level: 'LOW', geometry: { type: 'LineString', coordinates: [[-87.6, 41.9], [-83.0, 42.3]] } }] }]
    renderMap({
      routes: riskRoutes,
      weatherLayer: { visible: true, mode: 'risk', opacity: 0.6, points: [[-87.6, 41.9]], values: [0], radiusMiles: 6, latitude: 42, timeLabel: 'Tue, Dec 8, 8:00 AM CST' },
    })
    const legend = await screen.findByRole('group', { name: 'Map legend' })
    expect(within(legend).getAllByText('Risk levels')).toHaveLength(1)
    expect(within(legend).getAllByText('Severe')).toHaveLength(1)
    expect(legend).toHaveTextContent('Route line: risk at your estimated arrival. Weather dots: forecast risk at the selected hour.')
    expect(legend).not.toHaveTextContent('radar')
  })
  it('shows checkpoint details in a bottom sheet instead of a map popup on phones', async () => {
    const original = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: query === '(max-width: 639px)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    try {
      const onSelectCheckpoint = vi.fn()
      renderMap({ selectedCheckpointId: 'route-1-cp-3', onSelectCheckpoint, timeZone: 'America/Chicago' })
      const sheet = await screen.findByRole('dialog', { name: /Route 1 checkpoint details/ })
      expect(sheet).toHaveAttribute('aria-modal', 'false')
      expect(sheet).toHaveTextContent('75.0 mi')
      expect(FakeMap.instances[0].popups).toHaveLength(0)
      await userEvent.click(within(sheet).getByRole('button', { name: 'Close checkpoint details' }))
      expect(onSelectCheckpoint).toHaveBeenCalledWith(null)
    } finally {
      window.matchMedia = original
    }
  })

  it('draws corridor weather on the one map: [lon, lat] points, Unavailable kept apart, ground-scale radius', async () => {
    const points = [
      [-87.6, 41.9],
      [-85.0, 42.2],
      [-83.1, 42.3],
    ]
    const layer = { visible: true, mode: 'risk', opacity: 0.6, points, values: [0, 4, null], radiusMiles: 10, latitude: 42.1 }
    const { rerenderWith } = renderMap({ weatherLayer: layer })
    await mapReady()
    const map = FakeMap.instances[0]
    await waitFor(() => expect(lastData(map, MAP_IDS.weatherSource).features).toHaveLength(3))
    const features = lastData(map, MAP_IDS.weatherSource).features
    expect(features.map((feature) => feature.geometry.coordinates)).toEqual(points)
    expect(features.map((feature) => feature.properties.value)).toEqual([0, 4, null])
    expect(features[2].properties).toEqual({ value: null, missing: true })
    expect(map.getLayer(MAP_IDS.weatherCells).filter).toEqual(['==', ['get', 'missing'], false])
    expect(map.getLayer(MAP_IDS.weatherNoData).filter).toEqual(['==', ['get', 'missing'], true])
    expect(map.setPaintProperty).toHaveBeenCalledWith(MAP_IDS.weatherCells, 'circle-radius', weatherRadius(10, 42.1))
    expect(map.setPaintProperty).toHaveBeenCalledWith(MAP_IDS.weatherCells, 'circle-opacity', 0.6)
    expect(map.setLayoutProperty).toHaveBeenCalledWith(MAP_IDS.weatherNoData, 'visibility', 'visible')

    const layerCount = map.layers.length
    rerenderWith({ weatherLayer: { ...layer, values: [3, 3, 0] } })
    await waitFor(() => expect(lastData(map, MAP_IDS.weatherSource).features.map((f) => f.properties.value)).toEqual([3, 3, 0]))
    expect(map.layers).toHaveLength(layerCount)
    expect(FakeMap.instances).toHaveLength(1)

    rerenderWith({ weatherLayer: { ...layer, visible: false } })
    await waitFor(() => expect(lastData(map, MAP_IDS.weatherSource).features).toHaveLength(0))
    expect(map.setLayoutProperty).toHaveBeenLastCalledWith(MAP_IDS.weatherNoData, 'visibility', 'none')
  })
})
