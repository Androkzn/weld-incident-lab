import { combineReducers, configureStore, createListenerMiddleware, isAnyOf } from '@reduxjs/toolkit'
import { api } from '../api/api.ts'
import { sessionEnded, sessionReducer, signedIn } from '../session/sessionSlice.ts'
import { loadSession, saveSession } from '../session/storage.ts'
import { rememberSkip } from '../tour/skipped.ts'
import { tourReducer, tourSkipped } from '../tour/tourSlice.ts'

const reducer = combineReducers({
  session: sessionReducer,
  tour: tourReducer,
  [api.reducerPath]: api.reducer,
})

export type RootState = ReturnType<typeof reducer>

export function createStore() {
  const listener = createListenerMiddleware()
  // Cached rows belong to the tenant and role that fetched them; none may outlive the session, whether
  // it ends or another takes its place. Before a first sign-in there is only public data to keep.
  listener.startListening({
    matcher: isAnyOf(signedIn, sessionEnded),
    effect: (_action, { dispatch, getOriginalState }) => {
      const { session } = (getOriginalState() as RootState).session
      if (session) dispatch(api.util.resetApiState())
    },
  })
  listener.startListening({
    actionCreator: tourSkipped,
    effect: ({ payload }) => rememberSkip(payload),
  })

  const store = configureStore({
    reducer,
    preloadedState: { session: { session: loadSession(), endedBy: null } },
    middleware: (getDefault) => getDefault().prepend(listener.middleware).concat(api.middleware),
  })

  let saved = store.getState().session.session
  store.subscribe(() => {
    const current = store.getState().session.session
    if (current === saved) return
    saved = current
    saveSession(current)
  })
  return store
}

export type AppStore = ReturnType<typeof createStore>
export type AppDispatch = AppStore['dispatch']
