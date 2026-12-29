import { useState, type ReactNode } from 'react'
import apiGateway from '../../assets/tech/aws-api-gateway.svg'
import cloudFront from '../../assets/tech/aws-cloudfront.svg'
import cloudWatch from '../../assets/tech/aws-cloudwatch.svg'
import eventBridge from '../../assets/tech/aws-eventbridge.svg'
import lambda from '../../assets/tech/aws-lambda.svg'
import rds from '../../assets/tech/aws-rds.svg'
import s3 from '../../assets/tech/aws-s3.svg'
import sqs from '../../assets/tech/aws-sqs.svg'
import aws from '../../assets/tech/aws.svg'
import styles from './Architecture.module.css'
import { SectionHeading } from './SectionHeading.tsx'

const LIMITS_URL =
  'https://github.com/Androkzn/weld-incident-lab/blob/main/infra/README.md#what-a-production-deployment-would-change'

/** The two states of the map, each with its text for a screen reader: the picture is one image there. */
const VIEWS = {
  today: {
    label: 'Today',
    legend: 'This is what runs now.',
    map:
      'The browser talks only to CloudFront. CloudFront serves the site from S3 and passes requests for data ' +
      'through API Gateway to a Lambda function, which reads and writes PostgreSQL on RDS. A second Lambda ' +
      'function migrates the database on every deployment and does the upkeep that EventBridge schedules.',
  },
  company: {
    label: 'At a company',
    legend: 'What is blue is new.',
    map:
      'All parts of today stay, and five are new. People sign in with their company account. A gateway at ' +
      'each robot cell keeps the data while it is offline and puts samples and clips on S3. SQS, a queue, ' +
      'hands them to the Lambda function with the rules. The database has a standby in a second data centre, ' +
      'and CloudWatch raises alarms. CloudFront also gets a web firewall, and the database daily totals.',
  },
}

type View = keyof typeof VIEWS

type Part = {
  /** Its grid area. */
  place: string
  name: string
  /** What it does today. Without it, the part exists only at a company. */
  today?: string
  /** What it does at a company, or what it does there in addition. */
  company?: string
} & ({ service: string } | { drawing: ReactNode })

const PARTS: Part[] = [
  {
    place: 'signin',
    name: 'Company sign-in',
    company: 'Everyone by name',
    drawing: (
      <>
        <circle cx="8" cy="15.5" r="4.2" />
        <path d="m11 12.5 8.5-8.5M15.5 8l3 3" />
      </>
    ),
  },
  {
    place: 'browser',
    name: 'Browser',
    today: 'The React app',
    drawing: <path d="M3 5h18v14H3zM3 9h18M6 7h.01M9 7h.01" />,
  },
  {
    place: 'cell',
    name: 'Gateway at the cell',
    company: 'Keeps data while offline',
    drawing: (
      <>
        <path d="M2.5 20.5h8M6.5 20.5v-4M7.7 12.8l3.9-5.6M14.8 5.8l4.7 2.4v4.3" />
        <circle cx="6.5" cy="14.5" r="2" />
        <circle cx="12.9" cy="5.3" r="2" />
      </>
    ),
  },
  { place: 'watch', name: 'CloudWatch', company: 'Alarms, day and night', service: cloudWatch },
  {
    place: 'cdn',
    name: 'CloudFront',
    today: 'One address, HTTPS',
    company: 'Plus a web firewall',
    service: cloudFront,
  },
  {
    place: 'files',
    name: 'S3',
    today: 'The site and the clip',
    company: 'Plus samples and clips',
    service: s3,
  },
  { place: 'events', name: 'EventBridge', today: 'The clock for upkeep', service: eventBridge },
  { place: 'gate', name: 'API Gateway', today: 'Limits the request rate', service: apiGateway },
  { place: 'upkeep', name: 'Lambda', today: 'Scheduled upkeep', service: lambda },
  { place: 'api', name: 'Lambda', today: 'The API and the rules', service: lambda },
  { place: 'queue', name: 'SQS', company: 'The queue for new data', service: sqs },
  {
    place: 'db',
    name: 'RDS',
    today: 'PostgreSQL 17, private',
    company: 'Plus daily totals',
    service: rds,
  },
  { place: 'standby', name: 'RDS standby', company: 'In a second data centre', service: rds },
]

/**
 * Each is named after the place it leaves and the one it reaches; the name is its grid area too. `across`
 * leads from one lane of the map to the next, `back` against the direction of the others.
 */
const ARROWS: { name: string; isNew?: true; across?: true; back?: true }[] = [
  { name: 'browser-cdn' },
  { name: 'cdn-files', across: true },
  { name: 'cdn-gate' },
  { name: 'gate-api' },
  { name: 'api-db' },
  { name: 'events-upkeep' },
  { name: 'upkeep-db' },
  { name: 'signin-browser', isNew: true, across: true },
  { name: 'cell-files', isNew: true },
  { name: 'files-queue', isNew: true },
  { name: 'queue-api', isNew: true, across: true, back: true },
  { name: 'db-standby', isNew: true, across: true },
]

function SystemMap({ view }: { view: View }) {
  return (
    <div className={styles.map} role="img" aria-label={VIEWS[view].map} data-view={view}>
      <div className={styles.provider}>
        <img src={aws} alt="" height="22" />
      </div>
      {PARTS.map((part) => (
        <div
          key={part.place}
          className={styles.part}
          style={{ gridArea: part.place }}
          data-new={part.today === undefined || undefined}
        >
          {'service' in part ? (
            <img src={part.service} alt="" />
          ) : (
            <svg viewBox="0 0 24 24">{part.drawing}</svg>
          )}
          <span>
            <strong>{part.name}</strong>
            <span className={styles.job}>
              {part.today && <span data-job="today">{part.today}</span>}
              {part.company && <span data-job="company">{part.company}</span>}
            </span>
          </span>
        </div>
      ))}
      {ARROWS.map(({ name, isNew, across, back }) => (
        <div
          key={name}
          className={styles.arrow}
          style={{ gridArea: name }}
          data-new={isNew}
          data-across={across}
          data-back={back}
        />
      ))}
    </div>
  )
}

/** Both times are in docs/scaling.md, the 45 days too. */
const CHANGES: { name: string; today: string; company: string; icon: ReactNode }[] = [
  {
    name: 'Data',
    today: 'Generated',
    company: 'From real robot cells',
    icon: <path d="M9 3v5M15 3v5M6 8h12v2.5a6 6 0 0 1-12 0zM12 16.5V21" />,
  },
  {
    name: 'Storage',
    today: 'Full after 45\u00a0days',
    company: 'Years, on S3',
    icon: <path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8zM3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5" />,
  },
  {
    name: '10× the welds',
    today: 'Overview takes 0.7\u00a0s',
    company: '0.03\u00a0s with daily totals',
    icon: <path d="M17.5 7.5v-3h-11l6 7.5-6 7.5h11v-3" />,
  },
  {
    name: 'Late data',
    today: 'The robot cell waits',
    company: 'A queue takes it',
    icon: (
      <path d="M6.5 3.5h11M6.5 20.5h11M8 3.5c0 5 8 5.5 8 8.5s-8 3.5-8 8.5M16 3.5c0 5-8 5.5-8 8.5s8 3.5 8 8.5" />
    ),
  },
  {
    name: 'Sign-in',
    today: 'Pick a role',
    company: 'Company account',
    icon: (
      <>
        <circle cx="8" cy="15.5" r="4.2" />
        <path d="m11 12.5 8.5-8.5M15.5 8l3 3" />
      </>
    ),
  },
  {
    name: 'Outage',
    today: 'Down until repaired',
    company: 'A standby takes over',
    icon: <path d="M12 3.5v8M7.2 6.8a7.5 7.5 0 1 0 9.6 0" />,
  },
]

/** The system as it runs, and what a company would add to it: one map in two states, then six lines. */
export function Architecture() {
  const [view, setView] = useState<View>('today')
  return (
    <section className={styles.section} aria-labelledby="architecture">
      <SectionHeading id="architecture" title="How I architected it">
        It runs on real AWS infrastructure. Switch to see what I would add for a company.
      </SectionHeading>
      <div className={styles.head}>
        <fieldset className={styles.switch}>
          <legend className="visually-hidden">Show the system</legend>
          {(['today', 'company'] as const).map((option) => (
            <label key={option}>
              <input type="radio" name="system" checked={option === view} onChange={() => setView(option)} />
              {VIEWS[option].label}
            </label>
          ))}
        </fieldset>
        <p className={styles.legend} data-view={view} aria-live="polite">
          {VIEWS[view].legend}
        </p>
      </div>
      <SystemMap view={view} />
      <div className={styles.changes}>
        <h3>Six limits, and what removes them</h3>
        {/* Once above each half of the list. A narrow screen shows the words in the lines instead. */}
        <div className={styles.titles} aria-hidden="true">
          {['left', 'right'].map((half) => (
            <div key={half}>
              <span>Today</span>
              <b>At a company</b>
            </div>
          ))}
        </div>
        <ul>
          {CHANGES.map((change) => (
            <li key={change.name}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                {change.icon}
              </svg>
              <strong>{change.name}</strong>
              <span>
                <span className={styles.who}>Today: </span>
                {change.today}
              </span>
              <b>
                <span className={styles.who}>At a company: </span>
                {change.company}
              </b>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.foot}>
        <p>45 days: with eleven robots welding four hours a day. Times: measured on a laptop.</p>
        <a href={LIMITS_URL} target="_blank" rel="noopener">
          All limits and what they mean
        </a>
        <p>
          Thresholds for patterns and warnings are the same for all shops today, and set per company later.
          Next step: playbook drafts from the repair history, approved by an engineer.
        </p>
      </div>
    </section>
  )
}
