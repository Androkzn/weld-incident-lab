import { ApiError } from '@weld/contracts'
import { z } from 'zod'

export const errorResponses = { '4xx': ApiError, '5xx': ApiError } as const
export const bearer = [{ bearerAuth: [] }]
export const WeldParams = z.object({ uid: z.uuid() })
