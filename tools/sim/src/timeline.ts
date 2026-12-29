/** The lines a person follows: what the cell did, what the link did to it, what the server answered. */

export type Actor = 'cell' | 'link' | 'server' | 'qa'

const COLOURS: Record<Actor, number> = { cell: 36, link: 33, server: 32, qa: 35 }

export type Timeline = {
  note: (actor: Actor, text: string) => void
  /** An unremarkable receipt: consecutive chunks share one line, so faults stand out. */
  stored: (seq: number, readings: number) => void
  /** A second copy that changed nothing: these share a line as well. */
  repeated: (seq: number, readings: number) => void
  /** Prints the lines still being collected. */
  end: () => void
}

type Run = { first: number; last: number; readings: number }

const chunksOf = ({ first, last }: Run) => (first === last ? `chunk ${first}` : `chunks ${first}-${last}`)

export function createTimeline(print: (line: string) => void, colour = false): Timeline {
  const runs: { stored: Run | null; repeated: Run | null } = { stored: null, repeated: null }

  const write = (actor: Actor, text: string) => {
    const label = actor.padEnd(6)
    print(`  ${colour ? `\u001b[${COLOURS[actor]}m${label}\u001b[0m` : label}  ${text}`)
  }
  const end = () => {
    const { stored, repeated } = runs
    runs.stored = null
    runs.repeated = null
    if (stored) write('server', `${chunksOf(stored)}: ${stored.readings} samples stored`)
    if (repeated) {
      write('link', `sent ${chunksOf(repeated)} a second time`)
      write('server', `second copies: ${repeated.readings} samples repeated, 0 stored, 0 conflicting`)
    }
  }
  const collect = (kind: keyof typeof runs, seq: number, readings: number) => {
    const current = runs[kind]
    if (current && seq !== current.last + 1) end()
    const run = runs[kind] ?? { first: seq, last: seq, readings: 0 }
    run.last = seq
    run.readings += readings
    runs[kind] = run
  }

  return {
    end,
    note: (actor, text) => {
      end()
      write(actor, text)
    },
    stored: (seq, readings) => collect('stored', seq, readings),
    repeated: (seq, readings) => collect('repeated', seq, readings),
  }
}
