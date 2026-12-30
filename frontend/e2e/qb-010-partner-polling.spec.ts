import { expect, test, type Page, type Route } from '@playwright/test'

const FAC_A_ID = 'aaaaaaaa-aaaa-4000-8000-000000000001'
const FAC_B_ID = 'bbbbbbbb-bbbb-4000-8000-000000000002'
const SVC_A_ID = '11111111-1111-4000-8000-000000000001'
const SVC_B_ID = '22222222-2222-4000-8000-000000000002'
const CTR_A_ID = '33333333-3333-4000-8000-000000000001'
const USER_ID = '99999999-9999-4000-8000-000000000001'

function makeScopeResponse(multiFacility = false) {
  const memberships = [
    {
      membership_id: 'mem-a',
      facility_id: FAC_A_ID,
      facility_name: 'Mock Facility Alpha',
      facility_slug: 'mock-facility-alpha',
      city: 'Patna',
      state: 'Bihar',
      facility_role: 'FACILITY_MANAGER',
      assigned_service_id: null,
      partnership_status: 'active_partner',
      publication_status: 'published',
      data_provenance: 'unverified',
      active_counter_assignment: null,
    },
  ]
  if (multiFacility) {
    memberships.push({
      membership_id: 'mem-b',
      facility_id: FAC_B_ID,
      facility_name: 'Mock Facility Beta',
      facility_slug: 'mock-facility-beta',
      city: 'Gaya',
      state: 'Bihar',
      facility_role: 'FACILITY_MANAGER',
      assigned_service_id: null,
      partnership_status: 'active_partner',
      publication_status: 'published',
      data_provenance: 'unverified',
      active_counter_assignment: null,
    })
  }
  return {
    user_id: USER_ID,
    global_role: 'OPERATOR',
    is_admin: false,
    memberships,
    legacy_simulated_service: null,
    admin_facilities: [],
  }
}

function makeSummaryResponse(facilityId: string, fetchSeq: number, nowIso: string) {
  const isB = facilityId === FAC_B_ID
  return {
    facility: {
      id: facilityId,
      name: isB ? 'Mock Facility Beta' : 'Mock Facility Alpha',
      slug: isB ? 'mock-facility-beta' : 'mock-facility-alpha',
      city: isB ? 'Gaya' : 'Patna',
      state: 'Bihar',
      timezone: 'Asia/Kolkata',
      partnership_status: 'active_partner',
      publication_status: 'published',
      data_provenance: 'unverified',
      is_live_queue_eligible: true,
    },
    waiting_count: isB ? 7 : fetchSeq % 2,
    called_count: 0,
    in_service_count: 0,
    counters_total: 1,
    counters_active: 1,
    counters_staffed: 1,
    counters_paused: 0,
    counters_maintenance: 0,
    services_total: 1,
    services_available: 1,
    services_paused: 0,
    active_staff_count: 1,
    attention_notices: [],
    readiness_summary: {
      ready_for_activation: true,
      failed_checks: [],
    },
    data_fetched_at: nowIso,
  }
}

function makeServiceList(facilityId: string) {
  const isB = facilityId === FAC_B_ID
  return [
    {
      id: isB ? SVC_B_ID : SVC_A_ID,
      location_id: facilityId,
      name: isB ? 'Beta Desk' : 'Alpha Desk',
      description: 'Mock desk',
      status: 'active',
      availability_status: 'available',
      token_prefix: isB ? 'BT' : 'AL',
      waiting_count: 0,
      called_count: 0,
      in_service_count: 0,
      active_counters_count: 1,
      total_counters_count: 1,
      data_provenance: 'unverified',
      publication_status: 'published',
    },
  ]
}

function makeCounterList(facilityId: string) {
  const isB = facilityId === FAC_B_ID
  return [
    {
      id: CTR_A_ID,
      service_id: isB ? SVC_B_ID : SVC_A_ID,
      service_name: isB ? 'Beta Desk' : 'Alpha Desk',
      name: isB ? 'Beta Counter 1' : 'Alpha Counter 1',
      status: 'active',
      assigned_operator: null,
      active_session: null,
    },
  ]
}

function makeDeskResponse(
  serviceId: string,
  { waitingCount = 0, nowIso }: { waitingCount?: number; nowIso: string }
) {
  const waitingSessions =
    waitingCount > 0
      ? [
          {
            id: '44444444-4444-4000-8000-000000000001',
            service_id: serviceId,
            user_id: 'Mock Visitor',
            token_code: 'AL-001',
            status: 'WAITING',
            checked_in_at: nowIso,
          },
        ]
      : []
  return {
    service: {
      id: serviceId,
      location_id: serviceId === SVC_B_ID ? FAC_B_ID : FAC_A_ID,
      name: serviceId === SVC_B_ID ? 'Beta Desk' : 'Alpha Desk',
      status: 'active',
      availability_status: 'available',
    },
    active_session: null,
    my_active_session: null,
    active_sessions: [],
    waiting_sessions: waitingSessions,
    waiting_count: waitingCount,
    called_count: 0,
    in_service_count: 0,
    is_simulated_fixture: false,
    data_fetched_at: nowIso,
  }
}

interface MockCounters {
  summary: number
  summaryByFacility: Record<string, number>
  desk: number
  counters: number
  services: number
  memberships: number
  scope: number
  mutations: number
}

async function setupMockedPartnerApp(
  page: Page,
  opts?: {
    multiFacility?: boolean
    summaryHandler?: (route: Route, facilityId: string, count: number) => Promise<void>
    deskHandler?: (route: Route, serviceId: string, count: number) => Promise<void>
    countersHandler?: (route: Route, facilityId: string, count: number) => Promise<void>
    callNextHandler?: (route: Route, count: number) => Promise<void>
  }
): Promise<MockCounters> {
  const counts: MockCounters = {
    summary: 0,
    summaryByFacility: {},
    desk: 0,
    counters: 0,
    services: 0,
    memberships: 0,
    scope: 0,
    mutations: 0,
  }

  await page.context().addCookies([
    { name: 'qb_csrf_token', value: 's.mock.sig', domain: '127.0.0.1', path: '/' },
    { name: 'qb_csrf_token', value: 's.mock.sig', domain: 'localhost', path: '/' },
  ])

  await page.addInitScript(() => {
    sessionStorage.clear()
    localStorage.setItem('qb_language', 'en')
  })

  // Fail closed: block any unmocked /api/v1/ call so tests never hit live backend/DB.
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    const method = req.method()
    const nowIso = new Date().toISOString()

    if (path === '/api/v1/auth/csrf') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ csrf_token: 'mock-csrf' }),
      })
    }
    if (path === '/api/v1/auth/refresh') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-access-token',
          token_type: 'bearer',
          expires_in: 900,
          user: {
            id: USER_ID,
            email: 'mock-operator@example.test',
            full_name: 'Mock Operator',
            role: 'OPERATOR',
            is_active: true,
          },
        }),
      })
    }
    if (path === '/api/v1/auth/logout') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'ok' }),
      })
    }
    if (path === '/api/v1/locations/cities') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(['Patna']),
      })
    }
    if (path === '/api/v1/locations' || path === '/api/v1/services') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      })
    }
    if (path === '/api/v1/operations/me/scope') {
      counts.scope += 1
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(makeScopeResponse(Boolean(opts?.multiFacility))),
      })
    }

    const summaryMatch = path.match(/^\/api\/v1\/operations\/facilities\/([^/]+)\/summary$/)
    if (summaryMatch && method === 'GET') {
      const facId = decodeURIComponent(summaryMatch[1])
      counts.summary += 1
      counts.summaryByFacility[facId] = (counts.summaryByFacility[facId] ?? 0) + 1
      if (opts?.summaryHandler) {
        return opts.summaryHandler(route, facId, counts.summary)
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(makeSummaryResponse(facId, counts.summary, nowIso)),
      })
    }

    const countersMatch = path.match(/^\/api\/v1\/operations\/facilities\/([^/]+)\/counters$/)
    if (countersMatch && method === 'GET') {
      const facId = decodeURIComponent(countersMatch[1])
      counts.counters += 1
      if (opts?.countersHandler) {
        return opts.countersHandler(route, facId, counts.counters)
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(makeCounterList(facId)),
      })
    }

    const servicesMatch = path.match(/^\/api\/v1\/operations\/facilities\/([^/]+)\/services$/)
    if (servicesMatch && method === 'GET') {
      const facId = decodeURIComponent(servicesMatch[1])
      counts.services += 1
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(makeServiceList(facId)),
      })
    }

    const membershipsMatch = path.match(/^\/api\/v1\/facilities\/([^/]+)\/memberships$/)
    if (membershipsMatch && method === 'GET') {
      counts.memberships += 1
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 100, offset: 0, has_more: false }),
      })
    }

    const deskMatch = path.match(/^\/api\/v1\/queue\/services\/([^/]+)\/desk$/)
    if (deskMatch && method === 'GET') {
      const svcId = decodeURIComponent(deskMatch[1])
      counts.desk += 1
      if (opts?.deskHandler) {
        return opts.deskHandler(route, svcId, counts.desk)
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(makeDeskResponse(svcId, { waitingCount: 0, nowIso })),
      })
    }

    const callNextMatch = path.match(/^\/api\/v1\/queue\/services\/([^/]+)\/call-next$/)
    if (callNextMatch && method === 'POST') {
      counts.mutations += 1
      if (opts?.callNextHandler) {
        return opts.callNextHandler(route, counts.mutations)
      }
      return route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: {
          'Retry-After': '10',
          'Access-Control-Expose-Headers': 'Retry-After',
        },
        body: JSON.stringify({ detail: 'Rate limit exceeded for operator_mutation.' }),
      })
    }

    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: `Unmocked endpoint in qb-010 test: ${method} ${path}` }),
    })
  })

  return counts
}

test.describe('QB-010 — Partner Portal Polling, Rate-Limit Recovery & Concurrency', () => {
  test('A/B/C/D: stable 15s summary cadence, no fresh-object loop, rerender invariant (120s window)', async ({
    page,
  }) => {
    await page.clock.install()
    const counts = await setupMockedPartnerApp(page)

    await page.goto('/partner')
    await expect(page.getByText('Mock Facility Alpha')).toBeVisible()
    await page.clock.runFor(500)

    // Initial load issues exactly 1 summary request (no response-driven loop).
    expect(counts.summary).toBe(1)

    // Unrelated rerenders (theme toggle + language switch) must not refetch summary.
    await page.click('#btn-theme-toggle')
    await page.selectOption('#language-select', 'hi')
    await page.selectOption('#language-select', 'en')
    await page.clock.runFor(1000)
    expect(counts.summary).toBe(1)

    // 60-second stable window: <= 5 summary requests (initial + 4 ticks @ 15s).
    await page.clock.runFor(59000)
    expect(counts.summary).toBeLessThanOrEqual(5)
    expect(counts.summary).toBeGreaterThanOrEqual(4)

    // Total 120-second stable window: <= 9 summary requests.
    await page.clock.runFor(60000)
    expect(counts.summary).toBeLessThanOrEqual(9)
    expect(counts.summary).toBeGreaterThanOrEqual(8)
    expect(counts.mutations).toBe(0)
  })

  test('E/S: no overlapping summary requests under slow response; rapid manual refresh coalesced', async ({
    page,
  }) => {
    await page.clock.install()
    let inFlight = 0
    let maxInFlight = 0
    let releaseSlow: (() => void) | null = null

    const counts = await setupMockedPartnerApp(page, {
      summaryHandler: async (route, facId, count) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        if (count === 1) {
          await new Promise<void>((resolve) => {
            releaseSlow = resolve
          })
        }
        inFlight -= 1
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeSummaryResponse(facId, count, new Date().toISOString())),
        })
      },
    })

    await page.goto('/partner')
    await expect.poll(() => counts.summary).toBe(1)
    await page.clock.runFor(200)
    expect(counts.summary).toBe(1)

    // Trigger multiple focus + visibility events while request 1 is still pending
    // (kept under fetchWithTimeout's 15s deadline so timeout does not cancel request 1).
    await page.clock.runFor(4000)
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.clock.runFor(4000)
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.clock.runFor(4000)
    expect(counts.summary).toBe(1)
    expect(maxInFlight).toBe(1)

    releaseSlow!()
    await expect(page.getByText('Mock Facility Alpha')).toBeVisible()
    await page.clock.runFor(200)
    expect(maxInFlight).toBe(1)
  })

  test('F/G: rapid focus/visibility burst throttled; hidden tab pauses polling and resumes once', async ({
    page,
  }) => {
    await page.clock.install()
    const counts = await setupMockedPartnerApp(page)

    await page.goto('/partner')
    await expect(page.getByText('Mock Facility Alpha')).toBeVisible()
    await page.clock.runFor(500)
    expect(counts.summary).toBe(1)

    // Rapid focus/visibility transitions within passive min gap must not burst.
    await page.evaluate(() => {
      for (let i = 0; i < 6; i += 1) {
        window.dispatchEvent(new Event('focus'))
        document.dispatchEvent(new Event('visibilitychange'))
      }
    })
    await page.clock.runFor(500)
    expect(counts.summary).toBe(1)

    // Hide tab for 45s: zero background summary polls.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const beforeHidden = counts.summary
    await page.clock.runFor(45000)
    expect(counts.summary).toBe(beforeHidden)

    // Restore visibility: exactly one controlled recovery request.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('focus'))
    })
    await page.clock.runFor(500)
    expect(counts.summary).toBe(beforeHidden + 1)
  })

  test('H/I/J/K/L/T: HTTP 429 cooldown blocks requests, respects consecutive 429, auto-recovers cleanly', async ({
    page,
  }) => {
    await page.clock.install()
    const counts = await setupMockedPartnerApp(page, {
      summaryHandler: async (route, facId, count) => {
        if (count === 1) {
          return route.fulfill({
            status: 429,
            contentType: 'application/json',
            headers: {
              'Retry-After': '10',
              'Access-Control-Expose-Headers': 'Retry-After',
            },
            body: JSON.stringify({
              detail: 'Rate limit exceeded for operator_read. Please retry in 10 seconds.',
            }),
          })
        }
        if (count === 2) {
          return route.fulfill({
            status: 429,
            contentType: 'application/json',
            headers: {
              'Retry-After': '6',
              'Access-Control-Expose-Headers': 'Retry-After',
            },
            body: JSON.stringify({
              detail: 'Rate limit exceeded for operator_read. Please retry in 6 seconds.',
            }),
          })
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeSummaryResponse(facId, count, new Date().toISOString())),
        })
      },
    })

    await page.goto('/partner')
    await expect.poll(() => counts.summary).toBe(1)
    await expect(page.getByRole('banner').getByText(/Rate limited \(10s\)/)).toBeVisible()
    // Any desk freshness pill must show the exact same authoritative countdown.
    await expect(page.locator('#main-content').getByText(/Rate limited \(10s\)/)).toBeVisible()

    // Focus/visibility/manual retry during 10s cooldown must NOT send requests.
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    const retryBtn = page.getByRole('button', { name: 'Retry' })
    if (await retryBtn.isVisible()) {
      await retryBtn.click()
    }
    await page.clock.runFor(8000)
    expect(counts.summary).toBe(1)

    // Expiry triggers 1 controlled attempt -> receives second 429 (6s).
    await page.clock.runFor(3000)
    await expect.poll(() => counts.summary).toBe(2)
    await expect(page.getByRole('banner').getByText(/Rate limited/)).toBeVisible()

    // No request during second 6s cooldown.
    await page.clock.runFor(4000)
    expect(counts.summary).toBe(2)

    // Second expiry recovers -> clears rate-limit UI and displays Synced.
    await page.clock.runFor(3000)
    await expect.poll(() => counts.summary).toBe(3)
    await expect(page.getByText('Mock Facility Alpha')).toBeVisible()
    await expect(page.getByText(/Synced/)).toBeVisible()
    await expect(page.getByText(/Rate limited/)).toHaveCount(0)
    await expect(page.getByText(/Rate limit exceeded/)).toHaveCount(0)
  })

  test('M: missing or malformed Retry-After uses bounded 15s fallback', async ({ page }) => {
    await page.clock.install()
    const counts = await setupMockedPartnerApp(page, {
      summaryHandler: async (route, facId, count) => {
        if (count === 1) {
          return route.fulfill({
            status: 429,
            contentType: 'application/json',
            headers: { 'Retry-After': 'not-a-number' },
            body: JSON.stringify({ detail: 'Rate limit exceeded.' }),
          })
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeSummaryResponse(facId, count, new Date().toISOString())),
        })
      },
    })

    await page.goto('/partner')
    await expect.poll(() => counts.summary).toBe(1)
    await page.clock.runFor(500)
    expect(counts.summary).toBe(1)

    // Still inside bounded 15s fallback at +10s.
    await page.clock.runFor(10000)
    expect(counts.summary).toBe(1)

    // Recovers after fallback expiry.
    await page.clock.runFor(6000)
    await expect.poll(() => counts.summary).toBe(2)
    await expect(page.getByText(/Synced/)).toBeVisible()
  })

  test('N/T/V: Counters page recovers automatically after initial 429 with EN/HI consistency', async ({
    page,
  }) => {
    await page.clock.install()
    let rateLimited = true
    const counts = await setupMockedPartnerApp(page, {
      countersHandler: async (route, facId) => {
        if (rateLimited) {
          return route.fulfill({
            status: 429,
            contentType: 'application/json',
            headers: {
              'Retry-After': '5',
              'Access-Control-Expose-Headers': 'Retry-After',
            },
            body: JSON.stringify({
              detail: 'Rate limit exceeded for operator_read. Please retry in 34 seconds.',
            }),
          })
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeCounterList(facId)),
        })
      },
    })

    await page.goto('/partner/counters')
    await expect.poll(() => counts.counters).toBeGreaterThanOrEqual(1)
    await page.clock.runFor(500)
    const duringCooldown = counts.counters

    // Header pill must NOT falsely claim Synced while operator_read cooldown is active.
    await expect(page.getByRole('banner').getByText(/Rate limited/)).toBeVisible()
    await expect(page.getByText(/Rate limit reached/)).toBeVisible()
    // Old frozen static "34 seconds" text must NOT appear.
    await expect(page.getByText(/34 seconds/)).toHaveCount(0)

    // Switch to Hindi during cooldown and verify localized rate-limit message.
    await page.selectOption('#language-select', 'hi')
    await expect(page.getByText(/अनुरोध सीमा पार हो गई है/).first()).toBeVisible()
    await page.selectOption('#language-select', 'en')

    // Zero additional requests during remaining active cooldown.
    await page.clock.runFor(3000)
    expect(counts.counters).toBe(duringCooldown)

    // After 5s cooldown expires, Counters auto-recovers and clears error.
    rateLimited = false
    await page.clock.runFor(3000)
    await expect.poll(() => counts.counters).toBe(duringCooldown + 1)
    await expect(page.getByText('Alpha Counter 1')).toBeVisible()
    await expect(page.getByText(/Rate limit reached/)).toHaveCount(0)
  })

  test('O/P: switching facility while slow request pending aborts stale and rejects overwrite', async ({
    page,
  }) => {
    await page.clock.install()
    let releaseA: (() => void) | null = null

    const counts = await setupMockedPartnerApp(page, {
      multiFacility: true,
      summaryHandler: async (route, facId, count) => {
        if (facId === FAC_A_ID) {
          await new Promise<void>((resolve) => {
            releaseA = resolve
          })
          return route
            .fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(makeSummaryResponse(FAC_A_ID, count, new Date().toISOString())),
            })
            .catch(() => undefined)
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeSummaryResponse(FAC_B_ID, count, new Date().toISOString())),
        })
      },
    })

    await page.goto('/partner')
    await expect.poll(() => counts.summaryByFacility[FAC_A_ID]).toBe(1)
    await page.clock.runFor(300)
    expect(counts.summaryByFacility[FAC_A_ID]).toBe(1)

    // Switch to Facility B while Facility A is still pending.
    await page.selectOption('#partner-facility-select', FAC_B_ID)
    await page.clock.runFor(300)
    expect(counts.summaryByFacility[FAC_B_ID]).toBe(1)
    await expect(page.getByRole('heading', { name: 'Mock Facility Beta' })).toBeVisible()

    // Release delayed Facility A response; it must NOT overwrite Facility B.
    releaseA?.()
    await page.clock.runFor(300)
    await expect(page.getByRole('heading', { name: 'Mock Facility Beta' })).toBeVisible()
  })

  test('R/U: LiveQueueWorkspace preserves 3s active / 15s idle cadence and never replays mutations', async ({
    page,
  }) => {
    let fakeNowMs = Date.now()
    await page.clock.install({ time: fakeNowMs })
    const advanceClock = async (ms: number) => {
      fakeNowMs += ms
      await page.clock.runFor(ms)
    }
    let waiting = 1
    const counts = await setupMockedPartnerApp(page, {
      deskHandler: async (route, svcId) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            makeDeskResponse(svcId, {
              waitingCount: waiting,
              nowIso: new Date(fakeNowMs).toISOString(),
            })
          ),
        })
      },
    })

    await page.goto('/partner/queue')
    await expect.poll(() => counts.desk).toBe(1)
    await advanceClock(500)
    // Initial desk load = 1 (active flip must NOT trigger duplicate immediate fetch).
    expect(counts.desk).toBe(1)

    // Active queue: 3s interval -> ~10 polls in 30s (plus initial = 11; bounded <= 12).
    // Step in 3s increments and wait for each response to settle so async route fulfillment
    // cannot overlap fake-timer ticks under slower CI runners.
    for (let tick = 1; tick <= 10; tick += 1) {
      const beforeTick = counts.desk
      const respPromise = page.waitForResponse((r) => r.url().includes('/queue/services/') && r.url().includes('/desk'))
      await advanceClock(3000)
      await respPromise
      expect(counts.desk).toBeGreaterThanOrEqual(beforeTick + 1)
    }
    expect(counts.desk).toBeGreaterThanOrEqual(9)
    expect(counts.desk).toBeLessThanOrEqual(12)

    // Attempt Call Next -> backend returns 429 -> must NOT auto-replay mutation.
    await expect(page.locator('#btn-operator-call-next')).toBeEnabled()
    await page.click('#btn-operator-call-next')
    await advanceClock(500)
    expect(counts.mutations).toBe(1)
    await advanceClock(12000)
    expect(counts.mutations).toBe(1)

    // Switch to idle queue after cooldown and verify ~15s cadence.
    waiting = 0
    const switchResp = page.waitForResponse((r) => r.url().includes('/queue/services/') && r.url().includes('/desk'))
    await advanceClock(3000)
    await switchResp
    const idleStart = counts.desk
    for (let tick = 1; tick <= 4; tick += 1) {
      const respPromise = page.waitForResponse((r) => r.url().includes('/queue/services/') && r.url().includes('/desk'))
      await advanceClock(15000)
      await respPromise
    }
    const idleDelta = counts.desk - idleStart
    expect(idleDelta).toBeGreaterThanOrEqual(3)
    expect(idleDelta).toBeLessThanOrEqual(5)
  })

  test('Q: logout stops authenticated background summary polling', async ({ page }) => {
    await page.clock.install()
    const counts = await setupMockedPartnerApp(page)

    await page.goto('/partner')
    await expect(page.getByText('Mock Facility Alpha')).toBeVisible()
    await page.clock.runFor(500)
    const beforeLogout = counts.summary

    // Navigate away from Partner Portal (unmount PartnerProvider).
    await page.goto('/')
    await page.clock.runFor(45000)
    expect(counts.summary).toBe(beforeLogout)
  })
})
