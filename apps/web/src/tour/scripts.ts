import type { Role } from '@weld/contracts'

/** One stop of a tour: where the person looks, what they say about it, and whether they press it. */
export type Stop = {
  /** The element the pointer goes to: the first one on the page with this `data-tour` value. */
  mark: string
  /** The part of the page kept in the light, when it is more than the element itself. */
  show?: string
  /** Of several areas with this mark, the one that also holds this other mark comes first. */
  near?: string
  /** Said by the person. True for every shop and every record, so it names no figure. */
  text: string
  /**
   * The element is really pressed. Only for what changes the screen and nothing else: a decision is
   * recorded, and a file downloaded, by the visitor alone.
   */
  press?: true
  /** How long to watch what the press did, when it takes longer than a glance. */
  holdMs?: number
  /** Passed over when the page does not have it: a record without a clip has nothing to play. */
  optional?: true
}

/** The working day of each role, from the page it starts on (see LANDING). */
export const TOURS: Record<Role, readonly Stop[]> = {
  qa: [
    { mark: 'patterns', text: 'I start here: priority and severity say what comes first.' },
    {
      mark: 'pattern-wire',
      show: 'pattern',
      text: 'Several robots, one wire batch. The playbook says what to do first.',
      optional: true,
    },
    {
      mark: 'pattern-close',
      show: 'pattern',
      near: 'pattern-wire',
      text: 'Once it is fixed, I close the whole group.',
      optional: true,
    },
    {
      mark: 'weld-link',
      show: 'weld-row',
      text: 'Then single welds, the most severe first. I open the top one.',
      press: true,
    },
    { mark: 'weld-summary', text: 'This tells me what happened, how far and for how long.' },
    {
      mark: 'zoom',
      show: 'signals',
      text: 'I zoom in on the moment it crossed the limit.',
      press: true,
      optional: true,
    },
    {
      mark: 'infrared',
      show: 'player',
      text: 'I turn on false colours to see changes in the pool.',
      press: true,
      optional: true,
    },
    {
      mark: 'play',
      show: 'stage',
      text: 'I press play: what does the pool do at that moment?',
      press: true,
      // The clip runs from just before the excursion to its end.
      holdMs: 5000,
      optional: true,
    },
    {
      mark: 'decide-inspect',
      show: 'decision',
      text: 'I choose Inspect: a person checks the weld itself.',
      press: true,
    },
  ],
  manager: [
    { mark: 'patterns', text: 'I read this first: is one cause behind many of the flags?' },
    {
      mark: 'pattern-wire',
      show: 'pattern',
      text: 'Several robots, one wire batch: what to check, and what to expect.',
      optional: true,
    },
    {
      mark: 'early-warning-chart',
      show: 'early-warning',
      text: 'Early warning: still in window, but nearing a limit. I plan the part.',
      optional: true,
    },
    { mark: 'period-90d', text: 'Was it like this before? I switch to 90 days.', press: true },
    { mark: 'trend', text: 'I look at the whole shop by day: is the rate going up?' },
    {
      mark: 'by-procedure-rate',
      show: 'rankings',
      text: 'A cell or a procedure? The small line is the shop average.',
    },
    { mark: 'by-cell-rate', show: 'by-cell', text: 'I open the welds behind this number.', press: true },
    {
      mark: 'why-listed',
      show: 'weld-list',
      text: 'The same reason in most rows? Then I know where to look.',
    },
  ],
  auditor: [
    {
      mark: 'review-state',
      show: 'weld-row',
      text: 'I take one as a sample. What was decided, and by whom?',
    },
    {
      mark: 'weld-link',
      show: 'weld-row',
      text: 'Does the record support that decision? I open it.',
      press: true,
    },
    { mark: 'weld-facts', text: 'Joint, procedure revision, wire batch: can I trace it?' },
    {
      mark: 'zoom',
      show: 'signals',
      text: 'I look for myself: how far was it outside the limit?',
      press: true,
      optional: true,
    },
    {
      mark: 'rule',
      show: 'check-results',
      text: 'Rules change. This result keeps the version that was used.',
    },
    { mark: 'history', text: 'Who decided what, and when. Nothing is overwritten.' },
    { mark: 'evidence', text: 'What this record cannot prove is listed first.' },
    {
      mark: 'export',
      show: 'decision',
      text: 'One signed file for my report. A later change would show.',
    },
  ],
}

/** What the visitor can do next, on the page where the tour of the role ends. */
export const YOUR_TURN: Record<Role, string> = {
  qa: 'Record this decision, or go back and close a fixed cause.',
  manager: 'Open one of these welds, or go back to the overview.',
  auditor: 'Export the file, or check another weld.',
}
