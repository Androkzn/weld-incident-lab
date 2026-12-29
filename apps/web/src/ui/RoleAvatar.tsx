import type { Role } from '@weld/contracts'
import auditor from '../assets/roles/auditor.svg'
import manager from '../assets/roles/manager.svg'
import qa from '../assets/roles/qa.svg'
import { ROLE_LABEL } from './vocabulary.ts'

const PORTRAITS: Record<Role, string> = { qa, manager, auditor }

type Props = {
  role: Role
  size: number
  /** False beside a text that already names the role. */
  labelled?: boolean
}

/** A drawn person for each role. Nobody real is shown. */
export function RoleAvatar({ role, size, labelled = false }: Props) {
  return (
    <img
      src={PORTRAITS[role]}
      alt={labelled ? ROLE_LABEL[role] : ''}
      width={size}
      height={size}
      style={{ flex: 'none', borderRadius: '50%' }}
    />
  )
}
