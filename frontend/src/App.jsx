import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router'
import Loader from './components/common/Loader'
import AppLayout from './components/layout/AppLayout'
import TripSessionProvider from './context/TripSessionProvider'
import HomePage from './pages/HomePage'
import NotFoundPage from './pages/NotFoundPage'

const TripPlannerPage = lazy(() => import('./pages/TripPlannerPage'))

function PageFallback() {
  return (
    <div className="container-page py-16">
      <Loader label="Loading…" />
    </div>
  )
}

export default function App() {
  return (
    <TripSessionProvider>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<HomePage />} />
          <Route
            path="plan"
            element={
              <Suspense fallback={<PageFallback />}>
                <TripPlannerPage />
              </Suspense>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </TripSessionProvider>
  )
}
