import { House, SearchX } from 'lucide-react'
import { Link } from 'react-router'
import Button from '../components/common/Button'
import { APP_NAME, ROUTES } from '../constants/appConfig'

export default function NotFoundPage() {
  return (
    <>
      <title>{`Page not found · ${APP_NAME}`}</title>
      <div className="container-page flex flex-1 flex-col items-center justify-center py-16 text-center">
        <span className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
          <SearchX className="size-7" aria-hidden="true" />
        </span>
        <h1 className="mt-5 text-[1.75rem] font-bold tracking-tight text-ink sm:text-3xl">Page not found</h1>
        <p className="mt-2 max-w-md text-base text-muted">The page you are looking for doesn’t exist or has moved.</p>
        <Button as={Link} to={ROUTES.home} className="mt-8">
          <House className="size-4" aria-hidden="true" />
          Back to home
        </Button>
      </div>
    </>
  )
}
