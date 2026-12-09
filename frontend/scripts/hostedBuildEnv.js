export function hostedBuildProblem(env) {
  if (env.VITE_ENABLE_DEMO_MODE === 'true') {
    return 'VITE_ENABLE_DEMO_MODE=true builds the labelled demo, which must not be deployed as the app. Unset it or set it to false.'
  }
  const raw = (env.VITE_API_BASE_URL ?? '').trim()
  let url
  try {
    url = new URL(raw)
  } catch {
    url = null
  }
  if (!url || url.protocol !== 'https:' || url.username || url.password || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    return 'VITE_API_BASE_URL must be the https URL of the deployed API, ending in /api/v1 (for example https://<service>.onrender.com/api/v1).'
  }
  if (!url.pathname.replace(/\/+$/, '').endsWith('/api/v1')) {
    return 'VITE_API_BASE_URL must end in /api/v1 (the API version prefix).'
  }
  return null
}
