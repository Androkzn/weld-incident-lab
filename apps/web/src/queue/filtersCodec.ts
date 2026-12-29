import { CheckStatus, Finding, WeldListQuery } from '@weld/contracts'
import type { QueueFilters } from '../features/review-queue/index.tsx'

/** Everything the queue URL can filter by (AC1.2). */
export type UrlFilters = QueueFilters

/** What the queue opens on: flagged welds that still need a decision (AC1.5). */
export const DEFAULT_QUEUE_FILTERS: UrlFilters = {
  status: ['out_of_window', 'not_verifiable'],
  review: 'unreviewed',
}

/**
 * An address with no query string means "the default view", so showing everything has to say so.
 */
export const SHOW_ALL = 'view=all'

const shape = WeldListQuery.shape

/**
 * Reads the filters from a query string. Each value is checked on its own with the contract schema,
 * so one mistyped value in a shared link does not discard the others.
 */
export function filtersFromSearchParams(params: URLSearchParams): UrlFilters {
  const filters: UrlFilters = {}
  const read = (name: string): string | undefined => params.get(name) || undefined

  const listed = params.getAll('status').join(',').split(',')
  const status = CheckStatus.options.filter((option) => listed.includes(option))
  if (status.length > 0) filters.status = status

  const cellId = shape.cellId.safeParse(read('cellId'))
  if (read('cellId') && cellId.success) filters.cellId = cellId.data
  const wpsId = shape.wpsId.safeParse(read('wpsId'))
  if (read('wpsId') && wpsId.success) filters.wpsId = wpsId.data

  const software = shape.software.safeParse(read('software'))
  if (software.success && software.data) filters.software = software.data
  const wire = shape.wire.safeParse(read('wire'))
  if (wire.success && wire.data) filters.wire = wire.data

  const named = params.getAll('finding').join(',').split(',')
  const finding = Finding.options.filter((option) => named.includes(option))
  if (finding.length > 0) filters.finding = finding

  const from = shape.from.safeParse(read('from'))
  if (from.success && from.data) filters.from = from.data
  const to = shape.to.safeParse(read('to'))
  if (to.success && to.data) filters.to = to.data

  const review = shape.review.safeParse(read('review'))
  if (review.success && review.data) filters.review = review.data

  const hasVideo = shape.hasVideo.safeParse(read('hasVideo'))
  if (hasVideo.success && hasVideo.data !== undefined) filters.hasVideo = hasVideo.data

  const scope = shape.scope.safeParse(read('scope'))
  if (scope.success && scope.data) filters.scope = scope.data

  const linked = shape.procedureLinked.safeParse(read('procedureLinked'))
  if (linked.success && linked.data !== undefined) filters.procedureLinked = linked.data

  const find = shape.find.safeParse(read('find'))
  if (find.success && find.data) filters.find = find.data

  return filters
}

/** Writes the filters in a fixed order, so equal filters always give the same link. */
export function filtersToSearchParams(filters: UrlFilters): URLSearchParams {
  const params = new URLSearchParams()
  if (filters.status?.length) params.set('status', filters.status.join(','))
  if (filters.cellId !== undefined) params.set('cellId', String(filters.cellId))
  if (filters.wpsId !== undefined) params.set('wpsId', String(filters.wpsId))
  if (filters.software) params.set('software', filters.software)
  if (filters.wire) params.set('wire', filters.wire)
  if (filters.finding?.length) params.set('finding', filters.finding.join(','))
  if (filters.from) params.set('from', filters.from)
  if (filters.to) params.set('to', filters.to)
  if (filters.review) params.set('review', filters.review)
  if (filters.hasVideo !== undefined) params.set('hasVideo', String(filters.hasVideo))
  if (filters.scope) params.set('scope', filters.scope)
  if (filters.procedureLinked !== undefined) params.set('procedureLinked', String(filters.procedureLinked))
  if (filters.find) params.set('find', filters.find)
  return params
}

/** Whether an address, of the list or of a weld opened from it, is about what people have decided. */
export const asksForDecided = (search: string): boolean =>
  filtersFromSearchParams(new URLSearchParams(search)).review === 'reviewed'

/** The query string of the queue page: never empty, because empty means the default view. */
export const queueSearch = (filters: UrlFilters): string =>
  filtersToSearchParams(filters).toString() || SHOW_ALL

export const queuePath = (filters: UrlFilters): string => `/queue?${queueSearch(filters)}`
