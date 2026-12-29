import type { Excursion, ParameterCheck, WeldDetail } from '@weld/contracts'
import { formatDuration, formatPercent } from '../../ui/format.ts'
import { PARAMETER_LABEL, STATE_LABEL, STATUS_MEANING } from '../../ui/vocabulary.ts'
import { REASON_CLAUSE, spanWhen } from './spans.ts'
import { formatValue } from './values.ts'

const MAX_SENTENCES = 2

function excursionSentence(excursion: Excursion, total: number): string {
  const { parameter, direction, state } = excursion
  const extreme = direction === 'below' ? 'lowest' : 'highest'
  const others = total > 1 ? ` (${total} excursions; this is the longest)` : ''
  return (
    `${PARAMETER_LABEL[parameter]} was ${direction} its window for ` +
    `${formatDuration(excursion.endMs - excursion.startMs)} while ${STATE_LABEL[state].toLowerCase()}: ` +
    `${extreme} ${formatValue(excursion.extreme, parameter)}, ` +
    `limit ${formatValue(excursion.limit, parameter)}${others}.`
  )
}

/** AC2.11: a parameter flagged by its share outside alone (D8a) has no excursion to describe. */
function shareSentence(check: ParameterCheck): string {
  const share = check.outsidePct === null ? 'part' : formatPercent(check.outsidePct)
  return (
    `${PARAMETER_LABEL[check.parameter]} was outside its window ${share} of the time, ` +
    'in bursts too short to count one by one.'
  )
}

function unverifiedSentence(check: ParameterCheck, detail: WeldDetail): string {
  const lead = `${PARAMETER_LABEL[check.parameter]} could not be verified`
  const places = detail.unverifiedSpans.filter(
    (span) => span.parameter === check.parameter && span.reason === check.reason,
  )
  const longest = [...places].sort((a, b) => b.endMs - b.startMs - (a.endMs - a.startMs))[0]
  if (longest) {
    const others = places.length > 1 ? ` (${places.length} places; this is the longest)` : ''
    return `${lead} ${spanWhen(longest)}: ${REASON_CLAUSE[longest.reason]}${others}.`
  }
  if (check.reason === 'insufficient_coverage') {
    return (
      `${lead}: ${formatPercent(check.coveragePct ?? 0)} of expected samples are valid, ` +
      `below the ${formatPercent(detail.evaluation.thresholds.minCoveragePct)} required.`
    )
  }
  return `${lead}: ${check.reason ? REASON_CLAUSE[check.reason] : 'the record cannot rule out an excursion'}.`
}

/** Why the weld is listed, built from its checks and excursions. Findings out of window come first. */
export function summarySentences(detail: WeldDetail): string[] {
  const outside = detail.checks.flatMap((check) => {
    const found = detail.excursions.filter((excursion) => excursion.parameter === check.parameter)
    const longest = [...found].sort((a, b) => b.endMs - b.startMs - (a.endMs - a.startMs))[0]
    if (longest) return [excursionSentence(longest, found.length)]
    return check.status === 'out_of_window' ? [shareSentence(check)] : []
  })
  const unverified = detail.checks
    .filter((check) => check.status === 'not_verifiable')
    .map((check) => unverifiedSentence(check, detail))
  const sentences = [...outside, ...unverified]
  if (sentences.length === 0) {
    const nothingChecked = detail.checks.every((check) => check.status === 'not_in_scope')
    return [
      nothingChecked
        ? 'Nothing was checked: this source measures none of the checked parameters.'
        : STATUS_MEANING[detail.status],
    ]
  }
  if (sentences.length <= MAX_SENTENCES) return sentences
  const rest = sentences.length - 1
  return [...sentences.slice(0, 1), `${rest} more findings are listed in the check results.`]
}
