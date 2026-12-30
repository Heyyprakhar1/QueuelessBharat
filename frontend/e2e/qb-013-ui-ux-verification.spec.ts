import { expect, test, type Page, type Route } from '@playwright/test'
import {
  CONTRACT_FACILITY_ID,
  CONTRACT_SERVICE_ID,
  buildAdminAnalyticsFacilitiesResponse,
  buildAdminAnalyticsOverviewResponse,
  buildAdminDirectorySummary,
  buildAdminFacility,
  buildAdminService,
  buildAuditLogResponse,
  buildDirectoryCitySummary,
  buildDirectoryFacilityPublic,
  buildDirectoryServicePublic,
  buildFacilitySummaryResponse,
  buildHealthResponse,
  buildOperatorScopeResponse,
  buildQueueStatusResponse,
  buildSimulationLocation,
  buildSimulationService,
  buildVisitPlanResponse,
} from './fixtures/contractFixtures'

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1536, height: 864 },
  { width: 1920, height: 1080 },
]

const ADMIN_FAC = buildAdminFacility()
const ADMIN_SVC = buildAdminService()
const DIR_FAC = buildDirectoryFacilityPublic()
const DIR_SVC = buildDirectoryServicePublic()
const SIM_LOC = buildSimulationLocation()
const SIM_SVC = buildSimulationService()

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
}

async function assertCleanPage(page: Page, contextLabel: string) {
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const text = (document.body.innerText || '').trim()
          return text === 'Loading...' ? 0 : text.length
        }),
      { timeout: 10000, message: `route remained blank/loading on ${contextLabel}` }
    )
    .toBeGreaterThan(20)

  const result = await page.evaluate(() => {
    const text = document.body.innerText || ''
    const hasBadToken =
      /\bundefined\b/.test(text) || /\bNaN\b/.test(text) || text.includes('[object Object]')
    return {
      textLen: text.trim().length,
      hasBadToken,
      matchedBad:
        text.match(/\bundefined\b|\bNaN\b|\[object Object\]/)?.[0] ?? null,
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    }
  })
  expect(result.textLen, `blank screen on ${contextLabel}`).toBeGreaterThan(20)
  expect(
    result.hasBadToken,
    `unexpected literal "${result.matchedBad}" on ${contextLabel}`
  ).toBe(false)
  expect(
    result.scrollW,
    `horizontal overflow on ${contextLabel} (${result.scrollW}/${result.clientW})`
  ).toBeLessThanOrEqual(result.clientW + 1)
}

interface MockOptions {
  freshnessSeconds?: number | null
  staleReason?: boolean
}

async function mockContractApis(
  page: Page,
  role: 'GUEST' | 'OPERATOR' | 'ADMIN' = 'GUEST',
  opts: MockOptions = {}
) {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  const unexpectedRequests: string[] = []
  const user =
    role === 'GUEST'
      ? null
      : {
          id: `u-qb013-${role.toLowerCase()}`,
          email: `${role.toLowerCase()}.qb013@example.org`,
          full_name: role === 'ADMIN' ? 'Aarav Kulkarni' : 'Priya Deshmukh',
          role,
          is_active: true,
          created_at: '2026-01-01T00:00:00Z',
        }

  if (user) {
    await page.context().addCookies([
      { name: 'qb_csrf_token', value: 's.mock.sig', domain: '127.0.0.1', path: '/' },
      { name: 'qb_csrf_token', value: 's.mock.sig', domain: 'localhost', path: '/' },
    ])
  } else {
    await page.context().clearCookies()
  }

  const basePlan = buildVisitPlanResponse()
  const visitPlan = buildVisitPlanResponse({
    arrival_window: {
      ...basePlan.arrival_window,
      data_freshness_seconds:
        opts.freshnessSeconds !== undefined ? opts.freshnessSeconds : basePlan.arrival_window.data_freshness_seconds,
      is_recommended: opts.staleReason ? false : basePlan.arrival_window.is_recommended,
      reason: opts.staleReason
        ? 'Counter telemetry is stale (over 30 minutes old); estimate temporarily paused.'
        : basePlan.arrival_window.reason,
    },
  })

  await page.route('**/api/v1/**', (route) => {
    const req = route.request()
    const method = req.method().toUpperCase()
    const pathname = new URL(req.url()).pathname

    // Auth endpoints
    if (method === 'GET' && pathname === '/api/v1/auth/csrf') {
      return json(route, { csrf_token: 'mock-csrf-qb013' })
    }
    if (method === 'GET' && pathname === '/api/v1/auth/google/config') {
      return json(route, { enabled: false, client_id: null })
    }
    if (method === 'POST' && pathname === '/api/v1/auth/refresh') {
      return user
        ? json(route, { access_token: 'mock-qb013', token_type: 'bearer', expires_in: 3600, user })
        : json(route, { detail: 'Unauthenticated' }, 401)
    }
    if (method === 'GET' && pathname === '/api/v1/auth/me') {
      return user ? json(route, user) : json(route, { detail: 'Unauthenticated' }, 401)
    }
    if (method === 'GET' && pathname === '/api/v1/auth/admin/users') {
      return json(route, [])
    }

    // Public directory endpoints (exact pathname & pattern matching)
    if (method === 'GET' && pathname === '/api/v1/directory/cities') {
      return json(route, [buildDirectoryCitySummary()])
    }
    if (method === 'GET' && pathname === '/api/v1/directory/facilities') {
      return json(route, { items: [DIR_FAC], total: 1, limit: 20, offset: 0 })
    }
    if (method === 'GET' && /^\/api\/v1\/directory\/facilities\/[^/]+\/services$/.test(pathname)) {
      return json(route, { items: [DIR_SVC], total: 1, limit: 20, offset: 0 })
    }
    if (method === 'GET' && /^\/api\/v1\/directory\/facilities\/[^/]+$/.test(pathname)) {
      return json(route, DIR_FAC)
    }

    // Admin directory endpoints (NEVER shadowed by public directory matchers)
    if (method === 'GET' && pathname === '/api/v1/admin/directory/summary') {
      return json(route, buildAdminDirectorySummary())
    }
    if (method === 'GET' && pathname === '/api/v1/admin/directory/facilities') {
      return json(route, { items: [ADMIN_FAC], total: 1, limit: 20, offset: 0 })
    }
    if (method === 'GET' && /^\/api\/v1\/admin\/directory\/facilities\/[^/]+\/services$/.test(pathname)) {
      return json(route, { items: [ADMIN_SVC], total: 1, limit: 20, offset: 0 })
    }
    if (method === 'GET' && /^\/api\/v1\/admin\/directory\/facilities\/[^/]+$/.test(pathname)) {
      return json(route, ADMIN_FAC)
    }
    if (method === 'GET' && /^\/api\/v1\/admin\/directory\/services\/[^/]+$/.test(pathname)) {
      return json(route, ADMIN_SVC)
    }
    if (method === 'GET' && pathname === '/api/v1/admin/directory/audit-logs') {
      return json(route, buildAuditLogResponse())
    }

    // Admin analytics & partnerships
    if (method === 'GET' && pathname === '/api/v1/admin/analytics/overview') {
      return json(route, buildAdminAnalyticsOverviewResponse())
    }
    if (method === 'GET' && pathname === '/api/v1/admin/analytics/facilities') {
      return json(route, buildAdminAnalyticsFacilitiesResponse())
    }
    if (method === 'GET' && pathname === '/api/v1/admin/partnerships/applications') {
      return json(route, { items: [], total: 0, limit: 20, offset: 0 })
    }

    // Partner operations endpoints
    if (method === 'GET' && pathname === '/api/v1/operations/me/scope') {
      return json(
        route,
        buildOperatorScopeResponse(role === 'ADMIN' ? 'ADMIN' : 'OPERATOR', user?.id || 'u-op')
      )
    }
    if (method === 'GET' && /^\/api\/v1\/operations\/facilities\/[^/]+\/summary$/.test(pathname)) {
      return json(route, buildFacilitySummaryResponse())
    }
    if (method === 'GET' && /^\/api\/v1\/operations\/facilities\/[^/]+\/(services|counters)$/.test(pathname)) {
      return json(route, [])
    }
    if (method === 'GET' && /^\/api\/v1\/facilities\/[^/]+\/(memberships|counter-assignments)$/.test(pathname)) {
      return json(route, { items: [], total: 0, limit: 100, offset: 0 })
    }

    // Queue / Citizen / Simulation endpoints
    if (method === 'GET' && pathname === '/api/v1/queue/me/sessions') {
      return json(route, {
        items: [],
        total: 0,
        limit: 20,
        offset: 0,
        has_more: false,
        data_fetched_at: '2026-12-30T08:00:00Z',
      })
    }
    if (method === 'GET' && /^\/api\/v1\/queue\/services\/[^/]+\/desk$/.test(pathname)) {
      return json(route, {
        service: SIM_SVC,
        active_session: null,
        waiting_sessions: [],
        waiting_count: 0,
        called_count: 0,
        in_service_count: 0,
        data_fetched_at: '2026-12-30T08:00:00Z',
      })
    }
    if (method === 'GET' && pathname === '/api/v1/locations/cities') {
      return json(route, ['Pune'])
    }
    if (method === 'GET' && pathname === '/api/v1/locations') {
      return json(route, [SIM_LOC])
    }
    if (method === 'GET' && pathname === '/api/v1/services') {
      return json(route, [SIM_SVC])
    }
    if (method === 'GET' && /^\/api\/v1\/services\/[^/]+\/queue-status$/.test(pathname)) {
      return json(route, buildQueueStatusResponse())
    }
    if (method === 'GET' && /^\/api\/v1\/services\/[^/]+\/visit-plan$/.test(pathname)) {
      return json(route, visitPlan)
    }

    // Health endpoint
    if (method === 'GET' && pathname === '/api/v1/health') {
      return json(route, buildHealthResponse())
    }

    unexpectedRequests.push(`${method} ${pathname}`)
    return json(route, { detail: `Unmocked endpoint: ${method} ${pathname}` }, 501)
  })

  return { unexpectedRequests }
}

test.describe('QB-013-R2 — Precise Route Matching, Typed Fixtures & Complete Regression Coverage', () => {
  test('1. Public vs Admin directory endpoints receive distinct, properly typed contract responses', async ({
    page,
  }) => {
    const { unexpectedRequests } = await mockContractApis(page, 'ADMIN')
    await page.goto('/control')
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()

    const results = await page.evaluate(
      async ({ facId, slug }) => {
        const [pubList, pubDetail, pubSvcs, admList, admDetail, admSvcs] = await Promise.all([
          fetch('/api/v1/directory/facilities').then((r) => r.json()),
          fetch(`/api/v1/directory/facilities/${slug}`).then((r) => r.json()),
          fetch(`/api/v1/directory/facilities/${slug}/services`).then((r) => r.json()),
          fetch('/api/v1/admin/directory/facilities').then((r) => r.json()),
          fetch(`/api/v1/admin/directory/facilities/${facId}`).then((r) => r.json()),
          fetch(`/api/v1/admin/directory/facilities/${facId}/services`).then((r) => r.json()),
        ])
        return { pubList, pubDetail, pubSvcs, admList, admDetail, admSvcs }
      },
      { facId: CONTRACT_FACILITY_ID, slug: DIR_FAC.slug }
    )

    // Public shapes include is_simulated & live_queue_enabled (NOT publication_status)
    expect(results.pubList.items[0]).toHaveProperty('live_queue_enabled', true)
    expect(results.pubList.items[0]).toHaveProperty('is_simulated', false)
    expect(results.pubList.items[0]).not.toHaveProperty('publication_status')
    expect(results.pubDetail).toHaveProperty('live_queue_enabled', true)
    expect(results.pubSvcs.items[0]).toHaveProperty('live_queue_enabled', true)
    expect(results.pubSvcs.items[0]).not.toHaveProperty('is_archived')

    // Admin shapes include publication_status & is_archived (NOT is_simulated)
    expect(results.admList.items[0]).toHaveProperty('publication_status', 'published')
    expect(results.admList.items[0]).toHaveProperty('is_archived', false)
    expect(results.admList.items[0]).not.toHaveProperty('live_queue_enabled')
    expect(results.admDetail).toHaveProperty('verification_status', 'in_review')
    expect(results.admSvcs.items[0]).toHaveProperty('publication_status', 'published')
    expect(results.admSvcs.items[0]).toHaveProperty('is_archived', false)
    expect(results.admSvcs.items[0]).toHaveProperty('id', CONTRACT_SERVICE_ID)
    expect(unexpectedRequests).toEqual([])
  })

  test('2. Full 11-viewport matrix on Citizen, Partner & Control shells with local fonts and zero unexpected API requests', async ({
    page,
  }) => {
    const pageErrors: string[] = []
    const externalFontRequests: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('request', (req) => {
      if (req.url().includes('fonts.googleapis.com') || req.url().includes('fonts.gstatic.com')) {
        externalFontRequests.push(req.url())
      }
    })

    const guestMock = await mockContractApis(page, 'GUEST')
    await page.goto('/')
    await expect(page.locator('#home-search-input')).toBeVisible()
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp)
      await assertCleanPage(page, `/ @ ${vp.width}x${vp.height}`)
      const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily)
      expect(font).toContain('Noto Sans')
    }
    expect(guestMock.unexpectedRequests).toEqual([])

    const adminMock = await mockContractApis(page, 'ADMIN')
    await page.goto('/partner')
    await expect(page.getByRole('heading', { name: ADMIN_FAC.name })).toBeVisible()
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp)
      await assertCleanPage(page, `/partner @ ${vp.width}x${vp.height}`)
    }

    await page.goto('/control')
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp)
      await assertCleanPage(page, `/control @ ${vp.width}x${vp.height}`)
    }

    expect(adminMock.unexpectedRequests).toEqual([])
    expect(externalFontRequests).toEqual([])
    expect(pageErrors).toEqual([])
  })

  test('3. Control & Partner Overviews render exact contract KPIs and healthy DB status', async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))
    const { unexpectedRequests } = await mockContractApis(page, 'ADMIN')

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/control')
    const kpiStrip = page.getByRole('region', { name: 'Directory summary metrics' })
    await expect(kpiStrip).toBeVisible()
    await expect(kpiStrip).toContainText('8')
    await expect(kpiStrip).toContainText('7 publicly visible')
    await expect(kpiStrip).toContainText('5')
    await expect(kpiStrip).toContainText('4')
    await expect(kpiStrip).toContainText('3 live-queue eligible')
    await expect(kpiStrip).toContainText('Healthy')
    await expect(page.getByText('Database check degraded')).toHaveCount(0)
    await assertCleanPage(page, '/control KPIs')

    await page.goto('/partner')
    const pKpi = page.getByRole('region', { name: 'Facility operational summary' })
    await expect(pKpi).toBeVisible()
    await expect(pKpi).toContainText('11')
    await expect(pKpi).toContainText('3 / 4')
    await expect(pKpi).toContainText('2 / 2')
    await expect(pKpi).toContainText('Live eligible')
    await expect(pKpi).toContainText('5')
    await assertCleanPage(page, '/partner KPIs')

    await page.locator('#btn-theme-toggle').click()
    await page.locator('#language-select').selectOption('hi')
    await page.goto('/control')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.getByText('7 सार्वजनिक रूप से दृश्य')).toBeVisible()
    await expect(page.getByText('3 लाइव-कतार पात्र')).toBeVisible()
    await assertCleanPage(page, '/control hi-dark')

    expect(unexpectedRequests).toEqual([])
    expect(pageErrors).toEqual([])
  })

  test('4. AuthModal and standalone /auth preserve password visibility toggle, Escape close, and focus return', async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))
    const { unexpectedRequests } = await mockContractApis(page, 'GUEST')

    // Standalone /auth checks
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/auth')
    await assertCleanPage(page, '/auth @ 390x844')
    const pwd = page.locator('#auth-page-password')
    await expect(pwd).toHaveAttribute('type', 'password')
    await page.getByRole('button', { name: 'Show password' }).click()
    await expect(pwd).toHaveAttribute('type', 'text')
    await page.getByRole('button', { name: 'Hide password' }).click()
    await expect(pwd).toHaveAttribute('type', 'password')

    // AuthModal checks: open → email tab → masked → show → hide → Escape → focus returns to trigger
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')
    const trigger = page.locator('#btn-open-citizen-access')
    await expect(trigger).toBeVisible()
    await trigger.click()
    await expect(page.locator('#auth-modal-title')).toBeVisible()
    await page.locator('#tab-login').click()
    const modalPwd = page.locator('#input-login-password')
    await expect(modalPwd).toHaveAttribute('type', 'password')
    await page.getByRole('button', { name: 'Show password' }).click()
    await expect(modalPwd).toHaveAttribute('type', 'text')
    await page.getByRole('button', { name: 'Hide password' }).click()
    await expect(modalPwd).toHaveAttribute('type', 'password')
    await page.keyboard.press('Escape')
    await expect(page.locator('#auth-modal-title')).toHaveCount(0)
    await expect(trigger).toBeFocused()

    expect(unexpectedRequests).toEqual([])
    expect(pageErrors).toEqual([])
  })

  test('5. Simulation Sandbox responsive sweep (320, 390, 768, 1440) with nullable & stale freshness states (EN/HI, light/dark)', async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    // Nullable freshness across 320, 390, 768, 1440
    const nullableMock = await mockContractApis(page, 'GUEST', { freshnessSeconds: null })
    const matrix: Array<{ width: number; height: number; lang: 'en' | 'hi'; theme: 'light' | 'dark' }> = [
      { width: 320, height: 740, lang: 'en', theme: 'dark' },
      { width: 390, height: 844, lang: 'hi', theme: 'light' },
      { width: 768, height: 1024, lang: 'en', theme: 'light' },
      { width: 1440, height: 900, lang: 'hi', theme: 'dark' },
    ]
    for (const c of matrix) {
      await page.setViewportSize({ width: c.width, height: c.height })
      await page.addInitScript(
        ({ lang, theme }) => {
          localStorage.setItem('queless_language', lang)
          localStorage.setItem('queless_theme', theme)
          localStorage.setItem('qb-theme', theme)
        },
        { lang: c.lang, theme: c.theme }
      )
      await page.goto('/simulation')
      const simBanner = page.locator('#simulation-notice-banner')
      await expect(simBanner).toBeVisible()
      await expect(simBanner).toContainText(c.lang === 'hi' ? 'सिमुलेटेड डेमो डेटा' : 'DEMO / SIMULATED DATA')
      await expect(page.getByText('18–32', { exact: false }).first()).toBeVisible()
      await expect(page.getByText('Aadhaar Card / Identity Proof')).toBeVisible()
      await expect(page.locator('#citizen-token-desk-section')).toBeVisible()
      await assertCleanPage(page, `/simulation ${c.lang} ${c.theme} @ ${c.width}x${c.height}`)
    }
    expect(nullableMock.unexpectedRequests).toEqual([])

    // Stale freshness (> 1800s) warning verification
    const staleMock = await mockContractApis(page, 'GUEST', {
      freshnessSeconds: 3600,
      staleReason: true,
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => {
      localStorage.setItem('queless_language', 'en')
      localStorage.setItem('queless_theme', 'dark')
      localStorage.setItem('qb-theme', 'dark')
    })
    await page.goto('/simulation')
    await expect(page.locator('#simulation-notice-banner')).toBeVisible()
    await expect(page.getByText('Within 15–35 minutes')).toHaveCount(0)
    await expect(page.getByText(/stale/i).first()).toBeVisible()
    await assertCleanPage(page, '/simulation stale telemetry')
    expect(staleMock.unexpectedRequests).toEqual([])
    expect(pageErrors).toEqual([])
  })

  test('6. Internal workflow matrix verifies exact destination URL & route-specific landmarks across 390, 768, 1440 + guest zoom approx', async ({
    page,
  }) => {
    // 43 full page.goto() navigations (4 citizen x 3 + 1 zoom + 10 staff x 3) + drawer check
    // exceed the default 30s single-test timeout under unbundled Vite dev server on CI.
    test.setTimeout(90_000)
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    // Guest citizen routes & homepage 200% zoom approximation
    const guestMock = await mockContractApis(page, 'GUEST')
    const citizenChecks: Array<{ path: string; expected: RegExp; landmark: string }> = [
      { path: '/discover?q=Domicile', expected: /\/discover/, landmark: 'Find a service or facility' },
      { path: '/tokens', expected: /\/tokens/, landmark: 'My Tokens' },
      { path: '/help', expected: /\/help/, landmark: 'Help & Citizen Guide' },
      { path: '/privacy', expected: /\/privacy/, landmark: 'Privacy Notice' },
    ]
    for (const vp of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp)
      for (const c of citizenChecks) {
        await page.goto(c.path)
        await expect(page).toHaveURL(c.expected)
        await expect(page.getByRole('heading', { name: new RegExp(c.landmark, 'i') }).first()).toBeVisible()
        await assertCleanPage(page, `${c.path} @ ${vp.width}x${vp.height}`)
      }
    }

    // Guest homepage 200% zoom viewport approximation (must STAY on real homepage, never redirect!)
    await page.setViewportSize({ width: 640, height: 720 })
    await page.goto('/')
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('#home-search-input')).toBeVisible()
    await assertCleanPage(page, '/ guest 200% zoom viewport approx (640x720)')
    expect(guestMock.unexpectedRequests).toEqual([])

    // Admin/Partner routes with route-specific URL + heading verification
    const adminMock = await mockContractApis(page, 'ADMIN')
    const staffChecks: Array<{ path: string; expected: RegExp; heading: RegExp }> = [
      { path: '/partner/staff', expected: /\/partner\/staff/, heading: /Staff|Access/i },
      { path: '/control/directory/facilities', expected: /\/control\/directory\/facilities/, heading: /Facilities/i },
      { path: '/control/directory/facilities/new', expected: /\/control\/directory\/facilities\/new/, heading: /Create facility/i },
      { path: '/control/directory/reviews', expected: /\/control\/directory\/reviews/, heading: /Verification Queue/i },
      { path: '/control/directory/publication', expected: /\/control\/directory\/publication/, heading: /Publication/i },
      { path: '/control/directory/services', expected: /\/control\/directory\/services/, heading: /Services/i },
      { path: '/control/analytics', expected: /\/control\/analytics/, heading: /Analytics/i },
      { path: '/control/team', expected: /\/control\/team/, heading: /Staff/i },
      { path: '/control/audit-logs', expected: /\/control\/audit-logs/, heading: /Audit/i },
      { path: '/control/system-health', expected: /\/control\/system-health/, heading: /System Health/i },
    ]
    for (const vp of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp)
      for (const s of staffChecks) {
        await page.goto(s.path)
        await expect(page).toHaveURL(s.expected)
        await expect(page.getByRole('heading', { name: s.heading }).first()).toBeVisible()
        await assertCleanPage(page, `${s.path} @ ${vp.width}x${vp.height}`)
      }
    }

    // Collapsed sidebar tooltip + mobile drawer navigation
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/control')
    await page.locator('#btn-control-collapse').click()
    await expect(page.locator('aside [role="tooltip"]').first()).toBeAttached()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.locator('#btn-control-mobile-menu').click()
    await page.locator('aside a[href="/control/directory/reviews"]').click()
    await expect(page).toHaveURL(/\/control\/directory\/reviews/)
    await expect(page.getByRole('heading', { name: /Verification Queue/i })).toBeVisible()

    expect(adminMock.unexpectedRequests).toEqual([])
    expect(pageErrors).toEqual([])
  })
})
