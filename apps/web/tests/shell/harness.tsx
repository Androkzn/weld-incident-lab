import { Role } from '@weld/contracts'
import { render } from '@testing-library/react'
import { setupServer } from 'msw/node'
import { Provider } from 'react-redux'
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { useEffect } from 'react'
import { AppRoutes } from '../../src/App.tsx'
import { createStore } from '../../src/app/store.ts'
import { createDataset, TIME_ZONES, USER_NAMES, type MockDataset } from '../../src/mocks/dataset.ts'
import { createHandlers, mockToken } from '../../src/mocks/handlers.ts'
import { SESSION_KEY } from '../../src/session/storage.ts'
import { SKIPPED_KEY } from '../../src/tour/skipped.ts'

export const server = setupServer()

/** A fresh dataset for every test, and every request the app made. */
export function setUpMockApi() {
  const api: { dataset: MockDataset; requests: Request[] } = { dataset: new Map(), requests: [] }
  beforeAll(() => {
    server.listen({ onUnhandledFrame: 'error' })
    server.events.on('request:start', ({ request }) => {
      api.requests.push(request.clone())
    })
  })
  beforeEach(() => {
    api.dataset = createDataset()
    api.requests = []
    server.resetHandlers(...createHandlers(api.dataset))
    // No tour starts by itself over a test about something else. A test about tours removes the key.
    sessionStorage.setItem(SKIPPED_KEY, Role.options.join(','))
  })
  afterEach(() => sessionStorage.clear())
  afterAll(() => server.close())
  return api
}

export function seedSession(role: Role, tenant = 'northline') {
  const expiresMs = Date.now() + 3_600_000
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      accessToken: mockToken(tenant, role, expiresMs),
      expiresAt: new Date(expiresMs).toISOString(),
      user: {
        name: USER_NAMES[role],
        role,
        tenant: { slug: tenant, name: tenant, timeZone: TIME_ZONES[tenant] },
      },
    }),
  )
}

export function renderApp(entry: string) {
  const router: { url: string; navigate: NavigateFunction | null } = { url: '', navigate: null }
  function Probe() {
    const location = useLocation()
    const navigate = useNavigate()
    useEffect(() => {
      router.url = `${location.pathname}${location.search}`
      router.navigate = navigate
    })
    return null
  }
  const store = createStore()
  const view = render(
    <Provider store={store}>
      <MemoryRouter initialEntries={[entry]}>
        <AppRoutes />
        <Probe />
      </MemoryRouter>
    </Provider>,
  )
  return { ...view, router, store }
}
