import type { ReactNode } from 'react'
import apiGateway from '../../assets/tech/aws-api-gateway.svg'
import cloudFront from '../../assets/tech/aws-cloudfront.svg'
import lambda from '../../assets/tech/aws-lambda.svg'
import rds from '../../assets/tech/aws-rds.svg'
import s3 from '../../assets/tech/aws-s3.svg'
import aws from '../../assets/tech/aws.svg'
import { ShopLogo } from '../../ui/ShopLogo.tsx'
import { shopProfile } from '../../ui/shops.ts'
import type { WelcomeViewProps } from './contract.ts'
import styles from './EntryPanel.module.css'

/** In the order in which a request passes them. The site itself comes from S3. */
const SERVICES = [
  { name: 'CloudFront', role: 'delivery', icon: cloudFront },
  { name: 'S3', role: 'the site', icon: s3 },
  { name: 'API Gateway', role: 'the gate', icon: apiGateway },
  { name: 'Lambda', role: 'the API', icon: lambda },
  { name: 'RDS', role: 'PostgreSQL', icon: rds },
]

const PREVIEW = ['Speed', 'Shop-floor faults', 'Signed evidence', 'Access rights']

function CheckPreview() {
  return (
    <>
      <p>A preview of what your browser will test.</p>
      <ul className={styles.tested}>
        {PREVIEW.map((subject) => (
          <li key={subject}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="10" cy="10" r="8" />
              <circle className={styles.spinner} cx="10" cy="10" r="8" strokeDasharray="34 17" />
              <path d="m6 10 2.7 2.7 5.4-5.4" strokeLinecap="butt" pathLength="1" />
            </svg>
            {subject}
          </li>
        ))}
      </ul>
    </>
  )
}

/** Leads to the section further down that explains the part. */
function More({ section, children }: { section: string; children: ReactNode }) {
  return (
    <a className={styles.more} href={`#${section}`}>
      {children}
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 3v9M4 8.5l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" />
      </svg>
    </a>
  )
}

type Props = Pick<WelcomeViewProps, 'tenants' | 'tenant' | 'onTenantChange'>

/** Three things to know before stepping in: whose welds these are, that all of it is live, and how to test that. */
export function EntryPanel({ tenants, tenant, onTenantChange }: Props) {
  return (
    <div className={styles.panel}>
      <div className={styles.part}>
        <fieldset className={styles.shops}>
          <legend className={styles.title}>Choose a shop</legend>
          {tenants.map(({ slug, name }) => (
            <label key={slug}>
              <input
                type="radio"
                name="shop"
                value={slug}
                checked={slug === tenant}
                onChange={() => onTenantChange(slug)}
              />
              <ShopLogo shop={slug} size={36} />
              <span className={styles.shop}>
                {name} <span>{shopProfile(slug)?.industry}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <More section="shops">Why we have two shops</More>
      </div>
      <div className={styles.part}>
        <strong className={styles.title}>
          Live on AWS
          <span className={styles.running}>Running Now</span>
          <img src={aws} alt="" height="26" />
        </strong>
        <p>The complete system: site, API and database.</p>
        <ul className={styles.services}>
          {SERVICES.map(({ name, role, icon }) => (
            <li key={name}>
              <img src={icon} alt="" width="44" height="44" />
              <strong>{name}</strong>
              <span>{role}</span>
            </li>
          ))}
        </ul>
        <More section="architecture">How I architected it</More>
      </div>
      <div className={styles.part}>
        <strong className={styles.title}>
          <svg
            className={styles.flask}
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M8 3h8M10 3v6L3.8 18.3A1.75 1.75 0 0 0 5.25 21h13.5a1.75 1.75 0 0 0 1.45-2.7L14 9V3" />
            <path d="M6.5 14.25c4-2.5 7 2.5 11 0" />
          </svg>
          Test it yourself
        </strong>
        <CheckPreview />
        <a className={styles.run} href="#live-test">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3v9M4 8.5l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
          Go to live test
        </a>
      </div>
    </div>
  )
}
