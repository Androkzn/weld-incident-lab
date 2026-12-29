import type { ReactNode } from 'react'
import { ShopLogo } from '../../ui/ShopLogo.tsx'
import { shopProfile, type ShopProfile } from '../../ui/shops.ts'
import type { WelcomeViewProps } from './contract.ts'
import styles from './ShopReasons.module.css'

type Reason = {
  title: string
  text: string
  icon: ReactNode
  /** The reason in one line per shop: a picture and what it says. */
  proof: (profile: ShopProfile, slug: string) => [picture: ReactNode, value: string]
}

/** The showcase weld of the first shop. The second one cannot see it. */
const WELD = { no: 'W-990001', shop: 'northline' }

/** A stretch of a scale that all shops share, so that the lines can be compared. */
function Band({ from, to, scale }: { from: number; to: number; scale: [start: number, end: number] }) {
  const position = (value: number) => ((value - scale[0]) / (scale[1] - scale[0])) * 100
  return (
    <span className={styles.scale}>
      <span style={{ left: `${position(from)}%`, width: `${position(to) - position(from)}%` }} />
    </span>
  )
}

const REASONS: Reason[] = [
  {
    title: 'Their limits differ',
    text: 'A current of 250 A is inside the limits of a flange weld at Northline and far above those of an elbow weld at Harbour. So limits are data of the shop, not code.',
    icon: (
      <>
        <path d="M4 7h16M4 17h16" />
        <circle cx="15.5" cy="7" r="2.6" />
        <circle cx="8" cy="17" r="2.6" />
      </>
    ),
    proof: ({ current }) => [
      <Band key="current" from={current.min} to={current.max} scale={[140, 290]} />,
      `${current.min} to ${current.max} A`,
    ],
  },
  {
    title: 'Their records must never mix',
    text: 'The database returns only the rows of the shop that asks, even if a query forgets to filter. For Harbour, a weld of Northline does not exist.',
    icon: (
      <>
        <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
        <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.2v2.2" />
      </>
    ),
    proof: (_profile, slug) => {
      const own = slug === WELD.shop
      return [
        <span key="record" className={own ? styles.reached : styles.refused} />,
        own ? `finds ${WELD.no}` : 'not found',
      ]
    },
  },
  {
    title: 'Their days differ',
    text: 'Midnight comes hours earlier in Halifax than in Vancouver. So each day on the overview is counted in the time of the shop, not of the server or the viewer.',
    icon: (
      <>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7v5l3.3 2" />
      </>
    ),
    proof: ({ midnight, timeZone }) => [
      <Band key="day" from={midnight} to={midnight + 24} scale={[2, 32]} />,
      `${timeZone.split('/')[1]} time`,
    ],
  },
]

/** Why there are two shops: what differs between customers, and what must be kept apart. */
export function ShopReasons({ tenants }: Pick<WelcomeViewProps, 'tenants'>) {
  return (
    <ul className={styles.reasons}>
      {REASONS.map(({ title, text, icon, proof }) => (
        <li key={title}>
          <span className={styles.icon}>
            <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">
              {icon}
            </svg>
          </span>
          <h3>{title}</h3>
          <p>{text}</p>
          <dl className={styles.proof}>
            {tenants.map(({ slug, name }) => {
              const profile = shopProfile(slug)
              if (!profile) return null
              const [picture, value] = proof(profile, slug)
              return (
                <div key={slug}>
                  <dt>
                    <ShopLogo shop={slug} size={22} />
                    {name.split(' ')[0]}
                  </dt>
                  <dd>
                    {picture}
                    {value}
                  </dd>
                </div>
              )
            })}
          </dl>
        </li>
      ))}
    </ul>
  )
}
