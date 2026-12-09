import { describe, expect, it } from 'vitest'
import { hostedBuildProblem } from '../../scripts/hostedBuildEnv.js'

describe('hostedBuildProblem (Vercel build guard)', () => {
  it('accepts the https API URL of the deployed backend', () => {
    expect(hostedBuildProblem({ VITE_API_BASE_URL: 'https://truckroute-pro-api.onrender.com/api/v1' })).toBeNull()
    expect(hostedBuildProblem({ VITE_API_BASE_URL: 'https://api.example.org/api/v1/', VITE_ENABLE_DEMO_MODE: 'false' })).toBeNull()
  })

  it.each([
    [undefined, 'missing'],
    ['', 'empty'],
    ['http://truckroute-pro-api.onrender.com/api/v1', 'plain http'],
    ['https://localhost:8000/api/v1', 'localhost'],
    ['https://user:secret@api.example.org/api/v1', 'credentials'],
    ['not a url', 'not a URL'],
  ])('refuses %s (%s)', (value) => {
    const message = hostedBuildProblem({ VITE_API_BASE_URL: value })
    expect(message).toMatch(/must be the https URL of the deployed API/)
    if (value) expect(message).not.toContain(value)
  })

  it('requires the /api/v1 prefix', () => {
    expect(hostedBuildProblem({ VITE_API_BASE_URL: 'https://api.example.org' })).toMatch(/must end in \/api\/v1/)
  })

  it('refuses a demo build', () => {
    expect(
      hostedBuildProblem({ VITE_API_BASE_URL: 'https://api.example.org/api/v1', VITE_ENABLE_DEMO_MODE: 'true' }),
    ).toMatch(/must not be deployed/)
  })
})
