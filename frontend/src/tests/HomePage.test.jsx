import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { searchLocations } from '../services/geocodingApi'
import { planTrip } from '../services/tripApi'
import { FakeMap, resetFakeMaps } from './mapLibreMock'
import { renderApp } from './renderApp'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn() }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn() }))

describe('Home page', () => {
  beforeEach(() => {
    vi.mocked(searchLocations).mockReset()
    vi.mocked(planTrip).mockReset()
    resetFakeMaps()
  })

  it('shows the hero with heading, description and imagery', () => {
    renderApp('/')

    expect(
      screen.getByRole('heading', { level: 1, name: 'Safer Truck Routes with Weather Intelligence' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Weather-aware routing')).toBeInTheDocument()
    expect(screen.getByText(/forecasted weather, truck load weight, and travel time/)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /semi-truck driving along a highway/ })).toHaveAttribute('width', '960')
  })

  it('lists the four capabilities', () => {
    renderApp('/')
    const features = within(screen.getByRole('region', { name: 'Key capabilities' }))

    const titles = features.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)
    expect(titles).toEqual(['Weather-Aware Routing', 'Risk Analysis', 'Load-Aware Assessment', '48-Hour Forecast'])
    expect(features.getByText(/wind, rain, and snowfall/)).toBeInTheDocument()
  })

  it('explains the three steps in order', () => {
    renderApp('/')
    const section = within(screen.getByRole('region', { name: 'How It Works' }))

    const steps = section.getAllByRole('listitem')
    expect(steps).toHaveLength(3)
    expect(steps.map((step) => within(step).getByRole('heading').textContent)).toEqual([
      'Plan Your Trip',
      'Analyze Weather',
      'Compare Routes',
    ])
  })

  it('does not make the product sound like AI or claim live results', () => {
    const { container } = renderApp('/')
    expect(container.textContent).not.toMatch(/\bAI\b|AI-powered|real-time/i)
  })

  it('has a footer with links and no disclaimer text', () => {
    renderApp('/')
    const footer = within(screen.getByRole('contentinfo'))

    expect(footer.getByRole('link', { name: 'Plan Trip' })).toHaveAttribute('href', '/plan')
    expect(footer.queryByText(/guarantee|advisories/)).not.toBeInTheDocument()
  })

  it('makes no API calls and never creates a map, so it works while the API is down', () => {
    renderApp('/')
    expect(searchLocations).not.toHaveBeenCalled()
    expect(planTrip).not.toHaveBeenCalled()
    expect(FakeMap.instances).toHaveLength(0)
  })

  it('navigates to the trip planner from the Plan a Trip call to action', async () => {
    renderApp('/')
    const hero = within(screen.getByRole('region', { name: /Safer Truck Routes/ }))

    await userEvent.click(hero.getByRole('link', { name: 'Plan a Trip' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })).toBeInTheDocument()
  })
})
