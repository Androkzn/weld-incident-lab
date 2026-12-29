import type { Parameter, ProcessWindow, WeldState } from '@weld/contracts'
import type { ReferenceData } from './index.ts'

/** Order of the Parameter enum. */
export const PARAMETERS: readonly Parameter[] = ['current', 'voltage', 'wire_feed_speed', 'travel_speed']

/** [min, max] per parameter, in the order of PARAMETERS. */
type Limits = [[number, number], [number, number], [number, number], [number, number]]

function windows(limits: Record<WeldState, Limits>): ProcessWindow[] {
  const states: WeldState[] = ['steady', 'tack', 'gap']
  return states.flatMap((state) =>
    PARAMETERS.map((parameter, position) => {
      const [min, max] = limits[state][position] ?? [0, 1]
      return { state, parameter, min, max }
    }),
  )
}

// A tack crossing raises energy and travel speed; bridging a wider root lowers both.
const PROCEDURES: ReferenceData['procedures'] = [
  {
    tenant: 'northline',
    code: 'WPS-N-101',
    revision: 2,
    process: 'GMAW',
    description: 'Cooling skid header, pipe butt joint',
    windows: windows({
      steady: [
        [210, 240],
        [22, 27],
        [7.2, 9.2],
        [4.5, 6.5],
      ],
      tack: [
        [212, 268],
        [23, 29],
        [7.8, 10],
        [5, 7.5],
      ],
      gap: [
        [180, 228],
        [21, 26],
        [6.4, 8.6],
        [3.5, 5.5],
      ],
    }),
  },
  {
    tenant: 'northline',
    code: 'WPS-N-204',
    revision: 1,
    process: 'FCAW',
    description: 'Cooling skid branch, pipe butt joint',
    windows: windows({
      steady: [
        [185, 225],
        [24, 28],
        [7, 9],
        [3.8, 5.8],
      ],
      tack: [
        [200, 250],
        [25, 30],
        [7.6, 9.8],
        [4.4, 6.8],
      ],
      gap: [
        [160, 210],
        [23, 27],
        [6, 8.2],
        [3, 5],
      ],
    }),
  },
  {
    tenant: 'northline',
    code: 'WPS-N-310',
    revision: 3,
    process: 'GMAW',
    description: 'Cooling skid header, pipe to flange fillet',
    windows: windows({
      steady: [
        [230, 270],
        [25, 29],
        [8.4, 10.4],
        [5, 7],
      ],
      tack: [
        [245, 295],
        [26, 31],
        [9, 11.2],
        [5.6, 8],
      ],
      gap: [
        [205, 255],
        [24, 28],
        [7.4, 9.6],
        [4, 6],
      ],
    }),
  },
  {
    tenant: 'harbour',
    code: 'WPS-H-11',
    revision: 1,
    process: 'GMAW',
    description: 'Ship pipe spool, straight butt joint',
    windows: windows({
      steady: [
        [200, 236],
        [23, 27],
        [7, 9],
        [4.2, 6.2],
      ],
      tack: [
        [215, 262],
        [24, 29],
        [7.6, 9.8],
        [4.8, 7],
      ],
      gap: [
        [175, 218],
        [22, 26],
        [6.2, 8.2],
        [3.4, 5.2],
      ],
    }),
  },
  {
    tenant: 'harbour',
    code: 'WPS-H-22',
    revision: 4,
    process: 'FCAW',
    description: 'Ship pipe spool, tee to pipe butt joint',
    windows: windows({
      steady: [
        [195, 235],
        [24.5, 28.5],
        [7.4, 9.4],
        [4, 6],
      ],
      tack: [
        [210, 260],
        [25.5, 30.5],
        [8, 10.2],
        [4.6, 6.8],
      ],
      gap: [
        [170, 218],
        [23.5, 27.5],
        [6.4, 8.6],
        [3.2, 5],
      ],
    }),
  },
  {
    tenant: 'harbour',
    code: 'WPS-H-35',
    revision: 2,
    process: 'GMAW',
    description: 'Ship pipe spool, elbow to pipe butt joint',
    windows: windows({
      steady: [
        [160, 200],
        [19, 23],
        [5.4, 7.4],
        [3.4, 5.4],
      ],
      tack: [
        [175, 225],
        [20, 25],
        [6, 8.2],
        [4, 6.2],
      ],
      gap: [
        [138, 184],
        [18, 22],
        [4.6, 6.6],
        [2.6, 4.4],
      ],
    }),
  },
]

const SOURCE_CLASSES: ReferenceData['sourceClasses'] = [
  {
    code: 'adaptive_robot',
    label: 'Adaptive welding robot',
    parameters: [...PARAMETERS],
    hasStateTimeline: true,
    hasVideo: true,
    assumptionNote:
      'Assumption to confirm: an adaptive robot can export all four parameters, its adaptive state and a weld-pool clip.',
  },
  {
    code: 'pipe_cobot',
    label: 'Pipe welding cobot',
    parameters: [...PARAMETERS],
    hasStateTimeline: false,
    hasVideo: true,
    assumptionNote:
      'Assumption to confirm: a pipe cobot can export all four parameters and a clip, but no adaptive state timeline.',
  },
  {
    code: 'sensor_package',
    label: 'Retrofit sensor package',
    parameters: ['current', 'voltage', 'wire_feed_speed'],
    hasStateTimeline: false,
    hasVideo: false,
    assumptionNote:
      'Assumption to confirm: a retrofit sensor package measures current, voltage and wire feed speed only, with no state or video.',
  },
]

/** Two invented shops from two industries: pipe skids for data-centre cooling, and pipe spools for ships. */
const TENANTS: ReferenceData['tenants'] = [
  { slug: 'northline', name: 'Northline Fabrication', timeZone: 'America/Vancouver' },
  { slug: 'harbour', name: 'Harbour Pipe Works', timeZone: 'America/Halifax' },
]

const CELLS: ReferenceData['cells'] = [
  { tenant: 'northline', name: 'R-01', site: 'North Yard', sourceClass: 'adaptive_robot' },
  { tenant: 'northline', name: 'R-02', site: 'North Yard', sourceClass: 'adaptive_robot' },
  { tenant: 'northline', name: 'R-03', site: 'East Shop', sourceClass: 'adaptive_robot' },
  { tenant: 'northline', name: 'C-01', site: 'North Yard', sourceClass: 'pipe_cobot' },
  { tenant: 'northline', name: 'C-02', site: 'East Shop', sourceClass: 'pipe_cobot' },
  { tenant: 'northline', name: 'S-01', site: 'North Yard', sourceClass: 'sensor_package' },
  { tenant: 'northline', name: 'S-02', site: 'East Shop', sourceClass: 'sensor_package' },
  { tenant: 'harbour', name: 'H-R1', site: 'Dock Hall', sourceClass: 'adaptive_robot' },
  { tenant: 'harbour', name: 'H-C1', site: 'Dock Hall', sourceClass: 'pipe_cobot' },
  { tenant: 'harbour', name: 'H-C2', site: 'Annex', sourceClass: 'pipe_cobot' },
  { tenant: 'harbour', name: 'H-S1', site: 'Annex', sourceClass: 'sensor_package' },
]

/** A fresh copy each time, so a caller cannot change what later records are generated from. */
export function buildReferenceData(): ReferenceData {
  return {
    sourceClasses: SOURCE_CLASSES.map((row) => ({ ...row, parameters: [...row.parameters] })),
    tenants: TENANTS.map((row) => ({ ...row })),
    cells: CELLS.map((row) => ({ ...row })),
    procedures: PROCEDURES.map((row) => ({ ...row, windows: row.windows.map((window) => ({ ...window })) })),
  }
}
