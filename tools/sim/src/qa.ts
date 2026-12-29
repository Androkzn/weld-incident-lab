/** What a quality engineer does through the normal API. Not on the shop floor, so no link faults. */
import { Review, ROUTES, Session, WeldDetail, WeldListPage } from '@weld/contracts'
import { RefusedError } from './client.ts'
import type { Fetch } from './link.ts'

export type QualityEngineer = {
  weld: (uid: string) => Promise<WeldDetail>
  accept: (uid: string, evaluationNo: number) => Promise<Review>
  /** Whether the weld is listed among those without a current decision. */
  awaits: (weldNo: string) => Promise<boolean>
}

export async function signInQualityEngineer(
  baseUrl: string,
  send: Fetch,
  tenant: string,
): Promise<QualityEngineer> {
  let token: string | null = null

  async function request(path: string, body?: unknown): Promise<unknown> {
    const headers: Record<string, string> = {}
    if (token !== null) headers.authorization = `Bearer ${token}`
    if (body !== undefined) headers['content-type'] = 'application/json'
    const response = await send(`${baseUrl}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      throw new RefusedError(response.status, `${path} answered ${response.status}`)
    }
    return response.json()
  }

  token = Session.parse(await request(ROUTES.demoSession, { tenant, role: 'qa' })).accessToken

  return {
    weld: async (uid) => WeldDetail.parse(await request(ROUTES.weld.replace(':uid', uid))),
    accept: async (uid, evaluationNo) =>
      Review.parse(
        await request(ROUTES.reviews.replace(':uid', uid), {
          decision: 'accept',
          note: 'Cell simulator: accepted the record before the late data arrived.',
          evaluationNo,
          idempotencyKey: `sim-${uid}-${evaluationNo}`,
        }),
      ),
    awaits: async (weldNo) => {
      const query = new URLSearchParams({ find: weldNo, review: 'unreviewed' })
      const page = WeldListPage.parse(await request(`${ROUTES.welds}?${query.toString()}`))
      return page.items.some((item) => item.weldNo === weldNo)
    },
  }
}
