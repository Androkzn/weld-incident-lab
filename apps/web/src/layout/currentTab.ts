import type { Role } from '@weld/contracts'
import { matchPath } from 'react-router-dom'
import { asksForDecided } from '../queue/filtersCodec.ts'

/** A tab, named by the role that starts there, and its aria-current: `true` on a page opened from it. */
export type CurrentTab = { role: Role; mark: 'page' | true }

/** The tab an address belongs to. Two tabs share a path, so the filters in the address decide. */
export function currentTab(pathname: string, search: string): CurrentTab | null {
  if (matchPath('/overview', pathname)) return { role: 'manager', mark: 'page' }
  const role = asksForDecided(search) ? 'auditor' : 'qa'
  if (matchPath('/queue', pathname)) return { role, mark: 'page' }
  // The address of a weld carries the filters of the list it was opened from.
  if (matchPath('/welds/:uid', pathname)) return { role, mark: true }
  return null
}
