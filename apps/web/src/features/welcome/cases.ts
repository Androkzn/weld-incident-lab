import type { CheckStatus } from '@weld/contracts'

/** What the drawing of a case shows. */
export type Picture =
  'drop' | 'lost' | 'contradiction' | 'camera_offset' | 'camera_unknown' | 'arrives_late' | 'calm'

export type Case = {
  weldNo: string
  picture: Picture
  title: string
  answer: string
  /** More than one when late data changed the answer. */
  statuses: CheckStatus[]
}

/** The shop that holds these welds. */
export const CASES_SHOP = 'northline'

/** The records of tools/synth/src/showcase.ts. A test compares the statuses with what the rules answer. */
export const CASES: Case[] = [
  {
    weldNo: 'W-990001',
    picture: 'drop',
    title: 'The current drops for 2.2 s',
    answer: 'Long enough to count. The weld goes to the top of the queue, with the moment marked.',
    statuses: ['out_of_window'],
  },
  {
    weldNo: 'W-990002',
    picture: 'lost',
    title: 'The readings of the drop are lost',
    answer: 'Nobody can say what happened in the gap, so the product does not guess.',
    statuses: ['not_verifiable'],
  },
  {
    weldNo: 'W-990003',
    picture: 'contradiction',
    title: 'The same seconds arrive twice, and differ',
    answer: 'Both versions are kept. As long as they contradict each other, nothing is confirmed.',
    statuses: ['not_verifiable'],
  },
  {
    weldNo: 'W-990004',
    picture: 'camera_offset',
    title: 'The camera clock is 180 ms off',
    answer:
      'The offset was measured, so clip and signals are lined up, and the page says how far they were apart.',
    statuses: ['out_of_window'],
  },
  {
    weldNo: 'W-990005',
    picture: 'camera_unknown',
    title: 'Nobody measured the camera clock',
    answer: 'The signals still count. The page warns that the clip may show another moment.',
    statuses: ['out_of_window'],
  },
  {
    weldNo: 'W-990006',
    picture: 'arrives_late',
    title: 'The missing readings arrive late',
    answer: 'The weld is checked again, and the decision made before is marked as outdated.',
    statuses: ['not_verifiable', 'out_of_window'],
  },
  {
    weldNo: 'W-990007',
    picture: 'calm',
    title: 'Nothing leaves the limits',
    answer: 'The weld is not flagged. That is no verdict on its quality, only on what was measured.',
    statuses: ['in_window'],
  },
]
