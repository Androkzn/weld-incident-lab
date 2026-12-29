import { RoleAvatar } from '../../ui/RoleAvatar.tsx'
import { ROLE_LABEL, ROLE_QUESTION } from '../../ui/vocabulary.ts'
import type { WelcomeViewProps } from './contract.ts'
import { EntryPanel } from './EntryPanel.tsx'
import styles from './Roles.module.css'

type Props = Pick<WelcomeViewProps, 'tenants' | 'tenant' | 'onTenantChange' | 'roles' | 'busy' | 'onEnter'>

/** The three people the product is made for. Each is a way in. */
export function Roles({ tenants, tenant, onTenantChange, roles, busy, onEnter }: Props) {
  return (
    <section className={styles.section} aria-labelledby="roles">
      <EntryPanel tenants={tenants} tenant={tenant} onTenantChange={onTenantChange} />
      <div className={styles.heading}>
        <h2 id="roles">Step in as one of three people</h2>
        <p>Each opens with a 30-second tour. Skip it whenever you like.</p>
      </div>
      <ul className={styles.roles}>
        {roles.map((role) => (
          <li key={role}>
            <button
              type="button"
              aria-label={`Sign in as ${ROLE_LABEL[role]}`}
              aria-describedby={`question-${role}`}
              disabled={busy}
              onClick={() => onEnter(role)}
            >
              <RoleAvatar role={role} size={72} />
              <span className={styles.person}>
                <span className={styles.role}>{ROLE_LABEL[role]}</span>
                <span className={styles.question} id={`question-${role}`}>
                  {ROLE_QUESTION[role]}
                </span>
              </span>
              <svg className={styles.arrow} width="18" height="18" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3 8h9M8.5 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="2" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
