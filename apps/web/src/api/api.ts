import { createApi } from '@reduxjs/toolkit/query/react'
import {
  DemoDataset,
  DemoOptions,
  EarlyWarnings,
  FilterOptions,
  PatternClosed,
  PatternReport,
  Playbook,
  PlaybookEntry,
  Review,
  ROUTES,
  Session,
  SignedEvidencePackage,
  Signals,
  Summary,
  Totals,
  User,
  WeldDetail,
  WeldListPage,
  type ClosePattern,
  type CreateReview,
  type DemoSessionRequest,
  type EditPlaybook,
  type SignalsQuery,
  type SummaryQuery,
} from '@weld/contracts'
import { z } from 'zod'
import { filtersToSearchParams, type UrlFilters } from '../queue/filtersCodec.ts'
import { baseQuery } from './baseQuery.ts'

// The contract has no schema for health; only the fact that it answered with an object is used.
const Health = z.looseObject({})

// Checked against the contract but kept as text, so the download is byte for byte what was signed.
const SignedPackageText = z.string().superRefine((text, context) => {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    context.addIssue({ code: 'custom', message: 'not a JSON document' })
    return
  }
  const issue = SignedEvidencePackage.safeParse(body).error?.issues[0]
  if (issue) {
    context.addIssue({ code: 'custom', message: `${issue.path.map(String).join('.')}: ${issue.message}` })
  }
})

export type SignalsArg = { uid: string } & Partial<Pick<SignalsQuery, 'fromMs' | 'toMs'>>

const weldPath = (route: string, uid: string): string => route.replace(':uid', encodeURIComponent(uid))

const withQuery = (path: string, params: URLSearchParams): string => {
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

export const api = createApi({
  reducerPath: 'api',
  baseQuery,
  // Drift between client and server is reported, never rendered.
  catchSchemaFailure: (error, info) => {
    const issue = error.issues[0]
    const where = issue?.path?.map((part) => String(typeof part === 'object' ? part.key : part)).join('.')
    return {
      code: 'contract_mismatch',
      message: `The server's answer to "${info.endpoint}" does not match this app's contract (${where || 'body'}: ${issue?.message ?? 'invalid'}).`,
      requestId: null,
      status: 200,
    }
  },
  tagTypes: ['Weld', 'Signals', 'Queue', 'Patterns', 'Playbook'],
  endpoints: (build) => ({
    health: build.query<z.infer<typeof Health>, void>({
      query: () => ({ url: ROUTES.health }),
      responseSchema: Health,
    }),
    demoOptions: build.query<DemoOptions, void>({
      query: () => ({ url: ROUTES.demoOptions }),
      responseSchema: DemoOptions,
    }),
    demoDataset: build.query<DemoDataset, void>({
      query: () => ({ url: ROUTES.demoDataset }),
      responseSchema: DemoDataset,
    }),
    demoSession: build.mutation<Session, DemoSessionRequest>({
      query: (body) => ({ url: ROUTES.demoSession, method: 'POST', body }),
      responseSchema: Session,
    }),
    me: build.query<User, void>({
      query: () => ({ url: ROUTES.me }),
      responseSchema: User,
    }),
    filters: build.query<FilterOptions, void>({
      query: () => ({ url: ROUTES.filters }),
      providesTags: ['Queue'],
      responseSchema: FilterOptions,
    }),
    summary: build.query<Summary, SummaryQuery>({
      query: ({ from, to }) => ({ url: withQuery(ROUTES.summary, filtersToSearchParams({ from, to })) }),
      providesTags: ['Queue'],
      responseSchema: Summary,
    }),
    totals: build.query<Totals, SummaryQuery>({
      query: ({ from, to }) => ({ url: withQuery(ROUTES.totals, filtersToSearchParams({ from, to })) }),
      providesTags: ['Queue'],
      responseSchema: Totals,
    }),
    patterns: build.query<PatternReport, SummaryQuery>({
      query: ({ from, to }) => ({ url: withQuery(ROUTES.patterns, filtersToSearchParams({ from, to })) }),
      // Not 'Queue': a decision changes what is waiting, not what was found.
      providesTags: ['Patterns'],
      responseSchema: PatternReport,
    }),
    earlyWarnings: build.query<EarlyWarnings, void>({
      query: () => ({ url: ROUTES.earlyWarnings }),
      // A closed cause is shown with the warnings as experience.
      providesTags: ['Patterns'],
      responseSchema: EarlyWarnings,
    }),
    playbook: build.query<Playbook, void>({
      query: () => ({ url: ROUTES.playbook }),
      providesTags: ['Playbook'],
      responseSchema: Playbook,
    }),
    editPlaybook: build.mutation<PlaybookEntry, EditPlaybook>({
      query: (body) => ({ url: ROUTES.playbook, method: 'POST', body }),
      // The answer is the entry as it is now: without this the old text comes back until the next answer.
      async onQueryStarted(_edit, { dispatch, queryFulfilled }) {
        const saved = await queryFulfilled.catch(() => null)
        if (!saved) return
        const isSaved = (entry: PlaybookEntry) =>
          entry.dimension === saved.data.dimension &&
          entry.status === saved.data.status &&
          entry.finding === saved.data.finding
        dispatch(
          api.util.updateQueryData('playbook', undefined, ({ entries }) => ({
            entries: entries.map((entry) => (isSaved(entry) ? saved.data : entry)),
          })),
        )
      },
      invalidatesTags: (_result, error) => (error ? [] : ['Playbook']),
      responseSchema: PlaybookEntry,
    }),
    welds: build.infiniteQuery<WeldListPage, UrlFilters, string | null>({
      infiniteQueryOptions: {
        initialPageParam: null,
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
      },
      query: ({ queryArg, pageParam }) => {
        const params = filtersToSearchParams(queryArg)
        if (pageParam !== null) params.set('cursor', pageParam)
        return { url: withQuery(ROUTES.welds, params) }
      },
      providesTags: ['Queue'],
      responseSchema: WeldListPage,
    }),
    weld: build.query<WeldDetail, string>({
      query: (uid) => ({ url: weldPath(ROUTES.weld, uid) }),
      providesTags: (_result, _error, uid) => [{ type: 'Weld', id: uid }],
      responseSchema: WeldDetail,
    }),
    signals: build.query<Signals, SignalsArg>({
      query: ({ uid, fromMs, toMs }) => {
        const params = new URLSearchParams()
        if (fromMs !== undefined) params.set('fromMs', String(fromMs))
        if (toMs !== undefined) params.set('toMs', String(toMs))
        return { url: withQuery(weldPath(ROUTES.signals, uid), params) }
      },
      providesTags: (_result, _error, { uid }) => [{ type: 'Signals', id: uid }],
      responseSchema: Signals,
    }),
    createReview: build.mutation<Review, CreateReview & { uid: string }>({
      query: ({ uid, ...body }) => ({ url: weldPath(ROUTES.reviews, uid), method: 'POST', body }),
      invalidatesTags: (_result, error, { uid }) => (error ? [] : [{ type: 'Weld', id: uid }, 'Queue']),
      responseSchema: Review,
    }),
    closePattern: build.mutation<PatternClosed, ClosePattern>({
      query: (body) => ({ url: ROUTES.patternClosings, method: 'POST', body }),
      invalidatesTags: (_result, error) => (error ? [] : ['Patterns']),
      responseSchema: PatternClosed,
    }),
    // A mutation so that every export is a new request: each one is audited (AC6.4).
    evidencePackage: build.mutation<string, string>({
      query: (uid) => ({ url: weldPath(ROUTES.evidencePackage, uid), asText: true }),
      responseSchema: SignedPackageText,
    }),
  }),
})

export const {
  useClosePatternMutation,
  useDemoDatasetQuery,
  useDemoOptionsQuery,
  useDemoSessionMutation,
  useEarlyWarningsQuery,
  useEditPlaybookMutation,
  useFiltersQuery,
  usePatternsQuery,
  usePlaybookQuery,
  useSummaryQuery,
  useTotalsQuery,
  useWeldsInfiniteQuery,
  useWeldQuery,
  useSignalsQuery,
  useCreateReviewMutation,
  useEvidencePackageMutation,
} = api
