import { createSlice, isAnyOf, type PayloadAction } from '@reduxjs/toolkit'
import type { Role } from '@weld/contracts'
import { sessionEnded, signedIn } from '../session/sessionSlice.ts'

/** `stop` is an index into the tour of the role. One past the last stop, it is the visitor's turn. */
export type RunningTour = { role: Role; stop: number }

export type TourState = { running: RunningTour | null }

const initialState: TourState = { running: null }

const tourSlice = createSlice({
  name: 'tour',
  initialState,
  reducers: {
    tourStarted(state, { payload }: PayloadAction<Role>) {
      state.running = { role: payload, stop: 0 }
    },
    tourAdvanced(state) {
      if (state.running) state.running.stop += 1
    },
    tourEnded(state) {
      state.running = null
    },
    /** Ended on purpose: it does not start by itself again for this role (AC15.1). */
    tourSkipped(state, _action: PayloadAction<Role>) {
      state.running = null
    },
  },
  extraReducers: (builder) => {
    // A tour shows the pages of one role: it does not outlive the session it was started in.
    builder.addMatcher(isAnyOf(signedIn, sessionEnded), (state) => {
      state.running = null
    })
  },
})

export const { tourStarted, tourAdvanced, tourEnded, tourSkipped } = tourSlice.actions
export const tourReducer = tourSlice.reducer
