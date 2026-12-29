import type { Role } from '@weld/contracts'
import { queuePath } from '../queue/filtersCodec.ts'

/** The page each role starts on. It answers the role's question (see ROLE_QUESTION). */
export const LANDING: Record<Role, string> = {
  qa: '/queue',
  manager: '/overview',
  auditor: queuePath({ review: 'reviewed' }),
}
