import { Menu, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { HOW_IT_WORKS_ID, ROUTES } from '../../constants/appConfig'
import { scrollToSection } from '../../utils/scroll'
import DemoBadge from '../demo/DemoBadge'
import BrandMark from './BrandMark'

const NAV_ITEMS = [
  { label: 'Home', to: ROUTES.home, isActive: ({ pathname, hash }) => pathname === '/' && hash !== `#${HOW_IT_WORKS_ID}` },
  { label: 'Plan Trip', to: ROUTES.plan, isActive: ({ pathname }) => pathname.startsWith(ROUTES.plan) },
  {
    label: 'How It Works',
    to: ROUTES.howItWorks,
    sectionId: HOW_IT_WORKS_ID,
    isActive: ({ pathname, hash }) => pathname === '/' && hash === `#${HOW_IT_WORKS_ID}`,
  },
]

const LINK_BASE =
  'rounded-lg font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'

function NavLinks({ location, onNavigate, className, linkClassName }) {
  return (
    <ul className={className}>
      {NAV_ITEMS.map((item) => {
        const active = item.isActive(location)
        return (
          <li key={item.label}>
            <Link
              to={item.to}
              aria-current={active ? (item.sectionId ? 'location' : 'page') : undefined}
              onClick={() => {
                if (item.sectionId && location.pathname === '/') scrollToSection(item.sectionId)
                onNavigate?.()
              }}
              className={`${LINK_BASE} ${linkClassName} ${
                active ? 'bg-primary text-white' : 'text-on-navy-muted hover:bg-navy-light hover:text-white'
              }`}
            >
              {item.label}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

export default function Header() {
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButtonRef = useRef(null)

  useEffect(() => {
    if (!menuOpen) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        menuButtonRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [menuOpen])

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-navy">
      <div className="container-page flex h-16 items-center justify-between gap-4">
        <Link
          to={ROUTES.home}
          aria-label="TruckRoute Pro home"
          className="-mx-1 flex min-h-11 items-center rounded-lg px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <BrandMark />
        </Link>
        {__DEMO_MODE__ && <DemoBadge className="mr-auto" />}

        <nav aria-label="Main" className="hidden md:block">
          <NavLinks location={location} className="flex items-center gap-1" linkClassName="px-3.5 py-2 text-sm" />
        </nav>

        <button
          ref={menuButtonRef}
          type="button"
          className="flex size-11 items-center justify-center rounded-lg text-white hover:bg-navy-light focus-visible:outline-2 focus-visible:outline-white md:hidden"
          aria-expanded={menuOpen}
          aria-controls="mobile-navigation"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? <X className="size-6" aria-hidden="true" /> : <Menu className="size-6" aria-hidden="true" />}
        </button>
      </div>

      {menuOpen && (
        <nav id="mobile-navigation" aria-label="Main" className="border-t border-white/10 bg-navy md:hidden">
          <NavLinks
            location={location}
            onNavigate={() => setMenuOpen(false)}
            className="container-page flex flex-col gap-1 py-3"
            linkClassName="flex min-h-11 items-center px-3 text-base"
          />
        </nav>
      )}
    </header>
  )
}
