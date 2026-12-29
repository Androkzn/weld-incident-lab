import aws from '../../assets/tech/aws.svg'
import fastify from '../../assets/tech/fastify.svg'
import githubActions from '../../assets/tech/github-actions.svg'
import nodejs from '../../assets/tech/nodejs.svg'
import playwright from '../../assets/tech/playwright.svg'
import postgresql from '../../assets/tech/postgresql.svg'
import react from '../../assets/tech/react.svg'
import redux from '../../assets/tech/redux.svg'
import typescript from '../../assets/tech/typescript.svg'
import vite from '../../assets/tech/vite.svg'
import vitest from '../../assets/tech/vitest.svg'
import zod from '../../assets/tech/zod.svg'
import { FACTS } from './facts.ts'
import { SectionHeading } from './SectionHeading.tsx'
import styles from './Technology.module.css'

type Part = { name: string; logos: string[]; role: string; done: string[] }

/** Only what the code and the documents show. A figure here has its measurement in docs/performance.md. */
const PARTS: Part[] = [
  {
    name: 'AWS',
    logos: [aws],
    role: 'The infrastructure, with no server to patch.',
    done: [
      'Described as code: one command creates everything, another removes it',
      'The database has no public address, and the API answers only through CloudFront',
      'Passwords and keys are generated on the first deployment, never kept in the code',
    ],
  },
  {
    name: 'Node.js and Fastify',
    logos: [nodejs, fastify],
    role: 'Takes records in, checks them, answers the screens.',
    done: [
      'One contract: the server and the browser are both checked against it',
      'Repeated data changes nothing, late data corrects the result',
      'Signed evidence packages that anyone can verify with the published key',
    ],
  },
  {
    name: 'PostgreSQL 17',
    logos: [postgresql],
    role: 'Holds the samples, the results and the decisions.',
    done: [
      'Row-level security: the database itself keeps the two shops apart',
      'Results and decisions can be added, never rewritten',
      'Every queue query under 35 ms: p95, 210,000 welds, database on a laptop',
    ],
  },
  {
    name: 'React and TypeScript',
    logos: [react, typescript],
    role: 'Everything a person sees and clicks.',
    done: [
      'Clip and signals share one clock: click the chart and the clip jumps there',
      'Zoomed out, the chart keeps the extremes, so a short spike stays visible',
      'Filters live in the address, so any view can be sent as a link',
    ],
  },
  {
    name: 'Tests and delivery',
    logos: [vitest, playwright],
    role: 'Show on every push that it still works.',
    done: [
      `${FACTS.tests} automated tests, named after the requirements they prove`,
      'API and database tests run on a real PostgreSQL, not on an imitation',
      `A simulator replays ${FACTS.faults} shop-floor faults, such as a lost network`,
    ],
  },
  {
    name: 'Working method',
    logos: [],
    role: 'The specification comes first.',
    done: [
      'More than 50 numbered acceptance criteria that the tests refer to',
      'Built with AI coding assistants working from the specification',
      'Decisions on record, with what was rejected and why',
    ],
  },
]

/** What the live product is built with. Tools that only help during development stay out. */
const TOOLS: { name: string; logo: string; use: string }[] = [
  { name: 'Vite', logo: vite, use: 'builds the site' },
  { name: 'Redux Toolkit', logo: redux, use: 'loads and caches data' },
  { name: 'Zod', logo: zod, use: 'checks the contract' },
  { name: 'GitHub Actions', logo: githubActions, use: 'checks every push' },
]

/** For a reader who wants more than the map: the parts one by one. Brings its own width: a full band. */
export function Technology() {
  return (
    <section className={styles.band} aria-labelledby="technology">
      <div className={styles.inner}>
        <SectionHeading id="technology" title="The details, part by part">
          What I built with each tool, for a closer look.
        </SectionHeading>
        <ul className={styles.parts}>
          {PARTS.map((part) => (
            <li key={part.name}>
              <div className={styles.logos}>
                {part.logos.map((logo) => (
                  <img key={logo} src={logo} alt="" height="44" />
                ))}
                {part.logos.length === 0 && (
                  <svg className={styles.method} viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M6 3h9l4 4v14H6zM15 3v4h4M9 12l1.5 1.5L13 11M9 17l1.5 1.5L13 16M15.5 12.5h1M15.5 17.5h1" />
                  </svg>
                )}
              </div>
              <h3>{part.name}</h3>
              <p>{part.role}</p>
              <ul className={styles.done}>
                {part.done.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <ul className={styles.tools} aria-label="Smaller tools">
          {TOOLS.map((tool) => (
            <li key={tool.name}>
              <img src={tool.logo} alt="" width="32" height="26" />
              <span>
                <strong>{tool.name}</strong>
                <span>{tool.use}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className={styles.owners}>Names and logos belong to their owners.</p>
      </div>
    </section>
  )
}
