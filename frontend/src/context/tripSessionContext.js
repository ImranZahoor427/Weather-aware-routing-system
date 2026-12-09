import { createContext, useContext } from 'react'

export const TripSessionContext = createContext(null)

export function useTripSession() {
  const session = useContext(TripSessionContext)
  if (!session) throw new Error('useTripSession must be used inside TripSessionProvider.')
  return session
}
