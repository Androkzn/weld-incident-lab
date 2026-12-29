/**
 * What the demo says about its two fictional shops. The server knows only their names. Limits and time
 * zones repeat tools/synth/src/reference.ts, and a test compares the two.
 */
export type ShopProfile = {
  industry: string
  makes: string
  /** Current allowed in the steady state of one of its procedures, in amperes. */
  current: { procedure: string; weld: string; min: number; max: number }
  timeZone: string
  /** Its midnight on the UTC clock, in summer. */
  midnight: number
}

const PROFILES: Record<string, ShopProfile> = {
  northline: {
    industry: 'Data-centre cooling',
    makes: 'Builds the pipe skids that carry cooling water through data centres.',
    current: { procedure: 'WPS-N-310', weld: 'Pipe to flange', min: 230, max: 270 },
    timeZone: 'America/Vancouver',
    midnight: 7,
  },
  harbour: {
    industry: 'Shipbuilding',
    makes: 'Prefabricates the pipe spools that are fitted into ships.',
    current: { procedure: 'WPS-H-35', weld: 'Elbow to pipe', min: 160, max: 200 },
    timeZone: 'America/Halifax',
    midnight: 3,
  },
}

/** Undefined for a shop this page knows nothing about. */
export const shopProfile = (slug: string): ShopProfile | undefined => PROFILES[slug]
