import { WeldListQuery } from '@weld/contracts'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_QUEUE_FILTERS,
  filtersFromSearchParams,
  filtersToSearchParams,
  queueSearch,
  type UrlFilters,
} from '../../src/queue/filtersCodec.ts'

const all: UrlFilters = {
  status: ['out_of_window', 'not_verifiable'],
  cellId: 2,
  wpsId: 1,
  software: '4.3.0',
  wire: 'WB-7741',
  from: '2026-12-01T00:00:00Z',
  to: '2026-12-28T23:59:59+02:00',
  review: 'unreviewed',
  hasVideo: false,
  scope: 'partial',
  procedureLinked: false,
  find: 'W-990001',
}

describe('filter query string', () => {
  it('AC1.2 round trips every filter through the contract schema', () => {
    const params = filtersToSearchParams(all)
    const { limit, ...parsed } = WeldListQuery.parse(Object.fromEntries(params))
    expect(limit).toBe(50)
    expect(parsed).toEqual(all)
    expect(filtersFromSearchParams(new URLSearchParams(params.toString()))).toEqual(all)
  })

  it('AC1.2 no filters give an empty query string', () => {
    expect(filtersToSearchParams({}).toString()).toBe('')
    expect(filtersFromSearchParams(new URLSearchParams(''))).toEqual({})
  })

  it('AC1.2 "show everything" is written out, because an empty address is the default view', () => {
    expect(queueSearch({})).toBe('view=all')
    expect(filtersFromSearchParams(new URLSearchParams('view=all'))).toEqual({})
    expect(filtersFromSearchParams(new URLSearchParams(queueSearch(DEFAULT_QUEUE_FILTERS)))).toEqual({
      status: ['out_of_window', 'not_verifiable'],
      review: 'unreviewed',
    })
  })

  it('AC1.2 drops a value that does not parse and keeps the others', () => {
    const params = new URLSearchParams(
      'status=nope,in_window&cellId=x&wpsId=&from=yesterday&hasVideo=true&scope=half&procedureLinked=2',
    )
    expect(filtersFromSearchParams(params)).toEqual({ status: ['in_window'], hasVideo: true })
  })

  it('AC1.2 drops a wire batch that is empty or longer than a batch number can be', () => {
    expect(filtersFromSearchParams(new URLSearchParams('wire=&hasVideo=true'))).toEqual({ hasVideo: true })
    const tooLong = new URLSearchParams({ wire: 'W'.repeat(33), hasVideo: 'true' })
    expect(filtersFromSearchParams(tooLong)).toEqual({ hasVideo: true })
  })

  it('AC16.3 the address of a wire batch pattern keeps status, batch, findings and period', () => {
    const pattern: UrlFilters = {
      status: ['out_of_window'],
      wire: 'WB-7741',
      finding: ['current'],
      from: '2026-12-01T00:00:00Z',
      to: '2026-12-28T23:59:59Z',
    }
    expect(filtersFromSearchParams(new URLSearchParams(queueSearch(pattern)))).toEqual(pattern)
  })
})
