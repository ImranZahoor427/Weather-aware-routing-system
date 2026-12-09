import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { renderApp } from './renderApp'

vi.mock('../services/geocodingApi', () => ({ searchLocations: vi.fn().mockResolvedValue([]) }))
vi.mock('../services/tripApi', () => ({ planTrip: vi.fn() }))

describe('Application routes', () => {
  it('offers a skip link to the main content', () => {
    renderApp('/')
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main-content')
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content')
  })

  it('renders the trip planner on /plan with no fabricated results', async () => {
    renderApp('/plan')

    expect(await screen.findByRole('heading', { level: 1, name: 'Plan Your Trip' })).toBeInTheDocument()
    expect(screen.getByRole('form', { name: 'Trip details' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Find Routes' })).toBeInTheDocument()
    expect(
      screen.queryByText(/Recommended|mph|in\/hr|Route 1/, { ignore: 'option, script, style' }),
    ).not.toBeInTheDocument()
  })

  it('shows a not-found page for unknown routes, with a way home', async () => {
    renderApp('/does-not-exist')

    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: 'Back to home' }))

    expect(
      screen.getByRole('heading', { level: 1, name: 'Safer Truck Routes with Weather Intelligence' }),
    ).toBeInTheDocument()
  })
})
