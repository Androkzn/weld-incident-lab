import type { DemoDataset } from '@weld/contracts'
import { formatLarge } from '../../ui/format.ts'
import { ShopLogo } from '../../ui/ShopLogo.tsx'
import { shopProfile } from '../../ui/shops.ts'
import type { WelcomeViewProps } from './contract.ts'
import { ShopReasons } from './ShopReasons.tsx'
import { SectionHeading } from './SectionHeading.tsx'
import styles from './Shops.module.css'

type Props = Pick<WelcomeViewProps, 'tenants' | 'dataset' | 'busy' | 'onEnter'>

function Records({ cells, welds, flagged }: DemoDataset['tenants'][number]) {
  const figures: [string, number][] = [
    ['welding cells', cells],
    ['weld records', welds],
    ['flagged', flagged],
  ]
  return (
    <dl className={styles.figures}>
      {figures.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{formatLarge(value)}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Why there are two tenants, and who they are. */
export function Shops({ tenants, dataset, busy, onEnter }: Props) {
  return (
    <section className={styles.section} aria-labelledby="shops">
      <SectionHeading id="shops" title="Why two shops?">
        Software for welding has to fit more than one customer. Here are two, from different industries, to
        show what must differ between them and what must never mix.
      </SectionHeading>
      <ShopReasons tenants={tenants} />
      <ul className={styles.shops}>
        {tenants.map(({ slug, name }) => {
          const profile = shopProfile(slug)
          const records = dataset?.tenants.find((tenant) => tenant.slug === slug)
          return (
            <li key={slug}>
              <div className={styles.company}>
                <ShopLogo shop={slug} size={64} />
                <div>
                  <h3 id={`shop-${slug}`}>{name}</h3>
                  {profile && <span className={styles.industry}>{profile.industry}</span>}
                </div>
              </div>
              {profile && <p>{profile.makes}</p>}
              <div className={styles.entry}>
                {records && <Records {...records} />}
                <button
                  type="button"
                  className="button"
                  aria-describedby={`shop-${slug}`}
                  disabled={busy}
                  onClick={() => onEnter('manager', { shop: slug })}
                >
                  Look into this shop
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      <p className={styles.note}>A third shop would be new rows in the database, not new code.</p>
    </section>
  )
}
