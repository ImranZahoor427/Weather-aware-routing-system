import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import App from '../App'

export function renderApp(url = '/') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <App />
    </MemoryRouter>,
  )
}
