import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import Header from '../components/layout/Header'

function renderHeader(url = '/') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Header />
    </MemoryRouter>,
  )
}

const desktopNav = () => within(screen.getAllByRole('navigation', { name: 'Main' })[0])

describe('Header', () => {
  it('shows the TruckRoute Pro brand linking home', () => {
    renderHeader()
    const brand = screen.getByRole('link', { name: 'TruckRoute Pro home' })

    expect(brand).toHaveAttribute('href', '/')
    expect(brand).toHaveTextContent('TruckRoute Pro')
  })

  it('has Home, Plan Trip and How It Works links and nothing account-related', () => {
    renderHeader()
    const nav = desktopNav()

    expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/')
    expect(nav.getByRole('link', { name: 'Plan Trip' })).toHaveAttribute('href', '/plan')
    expect(nav.getByRole('link', { name: 'How It Works' })).toHaveAttribute('href', '/#how-it-works')
    expect(screen.queryByText(/log ?in|sign ?in|register|history|profile/i)).not.toBeInTheDocument()
  })

  it.each([
    ['/', 'Home', 'page'],
    ['/plan', 'Plan Trip', 'page'],
    ['/#how-it-works', 'How It Works', 'location'],
  ])('marks the active item on %s', (url, activeLabel, currentValue) => {
    renderHeader(url)
    const links = desktopNav().getAllByRole('link')

    for (const link of links) {
      if (link.textContent === activeLabel) expect(link).toHaveAttribute('aria-current', currentValue)
      else expect(link).not.toHaveAttribute('aria-current')
    }
  })

  it('opens and closes the mobile menu with an accessible toggle', async () => {
    const user = userEvent.setup()
    renderHeader()
    const toggle = screen.getByRole('button', { name: 'Open menu' })

    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(document.getElementById('mobile-navigation')).toBeNull()

    await user.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveAccessibleName('Close menu')
    const menu = within(document.getElementById('mobile-navigation'))
    expect(menu.getAllByRole('link').map((link) => link.textContent)).toEqual(['Home', 'Plan Trip', 'How It Works'])

    await user.click(toggle)
    expect(document.getElementById('mobile-navigation')).toBeNull()
  })

  it('works from the keyboard and closes on Escape, returning focus to the toggle', async () => {
    const user = userEvent.setup()
    renderHeader()
    const toggle = screen.getByRole('button', { name: 'Open menu' })

    toggle.focus()
    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    await user.tab()
    await user.keyboard('{Escape}')

    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
  })

  it('closes the mobile menu after choosing a link', async () => {
    const user = userEvent.setup()
    renderHeader()

    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    await user.click(within(document.getElementById('mobile-navigation')).getByRole('link', { name: 'Plan Trip' }))

    expect(document.getElementById('mobile-navigation')).toBeNull()
    expect(desktopNav().getByRole('link', { name: 'Plan Trip' })).toHaveAttribute('aria-current', 'page')
  })
})
