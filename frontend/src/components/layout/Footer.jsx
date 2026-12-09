import { Link } from 'react-router'
import { APP_TAGLINE, ROUTES } from '../../constants/appConfig'
import BrandMark from './BrandMark'

const LINK =
  'inline-flex min-h-11 items-center rounded text-sm text-on-navy-muted hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'

export default function Footer() {
  return (
    <footer className="bg-navy-dark text-on-navy-muted">
      <div className="container-page flex flex-col gap-6 py-8 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <BrandMark compact />
          <p className="mt-2 text-sm">{APP_TAGLINE}</p>
        </div>
        <nav aria-label="Footer">
          <ul className="flex gap-6">
            <li>
              <Link to={ROUTES.home} className={LINK}>
                Home
              </Link>
            </li>
            <li>
              <Link to={ROUTES.plan} className={LINK}>
                Plan Trip
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  )
}
