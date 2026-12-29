import { setupWorker } from 'msw/browser'
import { createHandlers } from './handlers.ts'

export const worker = setupWorker(...createHandlers())
