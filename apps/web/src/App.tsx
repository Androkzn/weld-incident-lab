import { useState } from 'react'
import { Provider } from 'react-redux'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { createStore } from './app/store.ts'
import { Layout } from './layout/Layout.tsx'
import { FindPage } from './pages/FindPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { OverviewPage } from './pages/OverviewPage.tsx'
import { PlaybookPage } from './pages/PlaybookPage.tsx'
import { QueuePage } from './pages/QueuePage.tsx'
import { WelcomePage } from './pages/WelcomePage.tsx'
import { WeldPage } from './pages/WeldPage.tsx'
import { RequireSession } from './session/RequireSession.tsx'
import { useSessionExpiry } from './session/useSessionExpiry.ts'

/** Routes without a router, so tests can supply an in-memory one. */
export function AppRoutes() {
  useSessionExpiry()
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<WelcomePage />} />
        <Route path="/sign-in" element={<Navigate to="/" replace />} />
        <Route element={<RequireSession />}>
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/queue" element={<QueuePage />} />
          <Route path="/playbook" element={<PlaybookPage />} />
          <Route path="/find/:weldNo" element={<FindPage />} />
          <Route path="/welds/:uid" element={<WeldPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}

export function App() {
  const [store] = useState(createStore)
  return (
    <Provider store={store}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </Provider>
  )
}
