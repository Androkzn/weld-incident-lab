import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { Session } from '@weld/contracts'

export type SessionEnd = 'signed_out' | 'expired' | 'unauthorized'

export type SessionState = {
  session: Session | null
  /** Why the last session ended; decides what the first page says and where it returns to. */
  endedBy: SessionEnd | null
}

const initialState: SessionState = { session: null, endedBy: null }

const sessionSlice = createSlice({
  name: 'session',
  initialState,
  reducers: {
    signedIn(state, action: PayloadAction<Session>) {
      state.session = action.payload
      state.endedBy = null
    },
    sessionEnded(state, action: PayloadAction<SessionEnd>) {
      state.session = null
      state.endedBy = action.payload
    },
  },
})

export const { signedIn, sessionEnded } = sessionSlice.actions
export const sessionReducer = sessionSlice.reducer
