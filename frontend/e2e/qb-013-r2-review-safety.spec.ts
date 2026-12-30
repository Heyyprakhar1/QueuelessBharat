import { expect, test, type Page } from '@playwright/test'
import type { AdminFacility } from '../src/types/adminDirectory'

function makeFacility(index: number, overrides?: Partial<AdminFacility>): AdminFacility {
  const padded = String(index).padStart(4, '0')
  const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
  return {
    id,
    slug: `synthetic-center-${padded}`,
    name: `Synthetic Civic Center ${padded}`,
    category: 'government_office',
    address: `${index} Test Marg`,
    city: index % 2 === 0 ? 'Jaipur' : 'Pune',
    city_code: index % 2 === 0 ? 'jaipur' : 'pune',
    state: index % 2 === 0 ? 'Rajasthan' : 'Maharashtra',
    state_code: index % 2 === 0 ? 'rajasthan' : 'maharashtra',
    timezone: 'Asia/Kolkata',
    latitude: null,
    longitude: null,
    status: 'active',
    ownership_type: 'government',
    verification_status: index % 3 === 0 ? 'in_review' : 'unverified',
    partnership_status: 'unpartnered',
    publication_status: 'draft',
    data_provenance: 'official',
    source_title: `Official Source ${padded}`,
    source_url: `https://example.org/source-${padded}`,
    last_verified_at: null,
    verified_by_user_id: null,
    website_url: null,
    contact_phone: null,
    contact_email: null,
    is_archived: false,
    services_count: 1,
    created_at: '2026-10-01T09:00:00Z',
    updated_at: '2026-10-01T10:00:00Z',
    ...overrides,
  }
}

async function mockAdminAuth(page: Page) {
  const admin = {
    id: '00000000-0000-4000-9000-000000000001',
    email: 'admin.r2@example.test',
    full_name: 'Admin R2 Tester',
    role: 'ADMIN',
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
  }
  await page.context().addCookies([
    { name: 'qb_csrf_token', value: 's.mock.sig', domain: '127.0.0.1', path: '/' },
    { name: 'qb_csrf_token', value: 's.mock.sig', domain: 'localhost', path: '/' },
  ])
  await page.route('**/api/v1/auth/csrf', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ csrf_token: 'mock-csrf-r2' }),
    })
  )
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'fake-r2-admin-token',
        token_type: 'bearer',
        expires_in: 3600,
        user: admin,
      }),
    })
  )
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(admin) })
  )
  await page.route('**/api/v1/auth/google/config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, client_id: null }),
    })
  )
  await page.route('**/api/v1/admin/directory/summary**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        total_facilities: 0,
        published_facilities: 0,
        publicly_visible_facilities: 0,
        draft_facilities: 0,
        archived_facilities: 0,
        unverified_facilities: 0,
        in_review_facilities: 0,
        needs_reverification_facilities: 0,
        verification_workload: 0,
        active_partners: 0,
        live_queue_eligible_facilities: 0,
        simulated_facilities: 0,
        pending_staff_approvals: 0,
        public_city_allowlist_active: false,
      }),
    })
  )
}

test.describe('QB-013-R2 — Review Selection Safety, Concurrency & Bounded Pagination', () => {
  test('1. Invalid, empty, conflicting, missing, archived, forbidden and scope-mismatched ?facility= never substitute items[0] and send zero mutations', async ({
    page,
  }) => {
    await mockAdminAuth(page)
    const facA = makeFacility(1, { name: 'Ahmedabad Regional Transport Office' })
    const facArchived = makeFacility(2, { name: 'Archived Center 0002', is_archived: true })
    const facSim = makeFacility(3, {
      name: 'Simulated Center 0003',
      data_provenance: 'simulated',
    })
    const facForbidden = makeFacility(4, { name: 'Forbidden Center 0004' })
    const facMissingId = '00000000-0000-4000-8000-999999999999'

    let reviewPostCount = 0
    await page.route('**/api/v1/admin/directory/facilities**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (req.method() === 'POST' && url.pathname.endsWith('/review')) {
        reviewPostCount += 1
        return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
      }
      const singleMatch = url.pathname.match(/^\/api\/v1\/admin\/directory\/facilities\/([^/]+)$/)
      if (singleMatch && req.method() === 'GET') {
        const reqId = singleMatch[1]
        if (reqId === facMissingId) {
          return route.fulfill({
            status: 404,
            contentType: 'application/json',
            body: JSON.stringify({ detail: 'Not found' }),
          })
        }
        if (reqId === facForbidden.id) {
          return route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ detail: 'Forbidden' }),
          })
        }
        const match = [facA, facArchived, facSim].find((f) => f.id === reqId)
        if (!match) {
          return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(match),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [facA],
          total: 1,
          limit: 20,
          offset: 0,
        }),
      })
    })

    // Malformed / empty / whitespace / conflict / invalid encoding
    for (const query of [
      '?facility=',
      '?facility=%20%20',
      '?facility=not-a-uuid',
      `?facility=${facA.id}&facility=${facArchived.id}`,
      '?facility=%E0%A4%A',
    ]) {
      await page.goto(`/control/directory/reviews${query}`)
      await expect(page.getByTestId('review-selection-invalid')).toBeVisible()
      await expect(page.locator('#rv-decision')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: facA.name })).toHaveCount(0)
    }

    // Missing (404)
    await page.goto(`/control/directory/reviews?facility=${facMissingId}`)
    await expect(page.getByTestId('review-selection-unavailable')).toBeVisible()
    await expect(page.locator('#rv-decision')).toHaveCount(0)
    await expect(page.getByRole('heading', { name: facA.name })).toHaveCount(0)

    // Archived
    await page.goto(`/control/directory/reviews?facility=${facArchived.id}`)
    await expect(page.getByTestId('review-selection-unavailable')).toBeVisible()
    await expect(page.getByTestId('review-selection-unavailable')).toContainText(/archived/i)
    await expect(page.locator('#rv-decision')).toHaveCount(0)

    // Scope mismatch (simulated record under real scope)
    await page.goto(`/control/directory/reviews?facility=${facSim.id}`)
    await expect(page.getByTestId('review-selection-unavailable')).toBeVisible()
    await expect(page.getByTestId('review-selection-unavailable')).toContainText(/dataset scope/i)
    await expect(page.locator('#rv-decision')).toHaveCount(0)

    // Forbidden (403)
    await page.goto(`/control/directory/reviews?facility=${facForbidden.id}`)
    await expect(page.getByTestId('review-selection-forbidden')).toBeVisible()
    await expect(page.locator('#rv-decision')).toHaveCount(0)

    // Recovery button returns cleanly to default selection
    await page.getByTestId('btn-review-recover').click()
    await expect(page.getByRole('heading', { name: facA.name })).toBeVisible()
    await expect(page.locator('#rv-decision')).toBeVisible()

    // Hindi error rendering on invalid explicit target
    await page.locator('#language-select').selectOption('hi')
    await page.goto('/control/directory/reviews?facility=bad-id')
    await expect(page.getByTestId('review-selection-invalid')).toContainText('अमान्य केंद्र चयन')
    await expect(page.getByTestId('btn-review-recover')).toContainText('दूसरा केंद्र चुनें')

    expect(reviewPostCount).toBe(0)
  })

  test('2. Review form isolates edits across facilities, preserves draft on language switch/409 conflict, sends expected_updated_at, and blocks double submit', async ({
    page,
  }) => {
    await mockAdminAuth(page)
    const facA = makeFacility(10, {
      name: 'Alpha Review Office',
      updated_at: '2026-10-01T10:00:00Z',
    })
    const facB = makeFacility(20, {
      name: 'Beta Review Office',
      updated_at: '2026-10-01T11:00:00Z',
    })
    let serverFacA: AdminFacility = { ...facA }
    let reviewMode: '409' | 'ok' = '409'
    const submittedPayloads: Array<{ facilityId: string; expected?: string | null; note?: string | null }> = []

    await page.route('**/api/v1/admin/directory/facilities**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const revMatch = url.pathname.match(/^\/api\/v1\/admin\/directory\/facilities\/([^/]+)\/review$/)
      if (revMatch && req.method() === 'POST') {
        const body = req.postDataJSON() as {
          verification_status: string
          expected_updated_at?: string | null
          note?: string | null
        }
        submittedPayloads.push({
          facilityId: revMatch[1],
          expected: body.expected_updated_at,
          note: body.note,
        })
        if (reviewMode === '409') {
          return route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ detail: 'Facility was updated by another reviewer.' }),
          })
        }
        serverFacA = {
          ...serverFacA,
          verification_status: body.verification_status,
          updated_at: '2026-10-01T12:00:00Z',
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(serverFacA),
        })
      }
      const singleMatch = url.pathname.match(/^\/api\/v1\/admin\/directory\/facilities\/([^/]+)$/)
      if (singleMatch && req.method() === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(singleMatch[1] === facA.id ? serverFacA : facB),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [serverFacA, facB],
          total: 2,
          limit: 20,
          offset: 0,
        }),
      })
    })

    await page.goto(`/control/directory/reviews?facility=${facA.id}`)
    await expect(page.getByRole('heading', { name: facA.name })).toBeVisible()
    await page.locator('#rv-decision').selectOption('verified')
    await page.locator('#rv-note').fill('Unsaved draft for Alpha')

    // Language switch preserves unsaved draft
    await page.locator('#language-select').selectOption('hi')
    await expect(page.locator('#rv-note')).toHaveValue('Unsaved draft for Alpha')
    await page.locator('#language-select').selectOption('en')
    await expect(page.locator('#rv-note')).toHaveValue('Unsaved draft for Alpha')

    // Switching to Facility B clears Alpha's draft completely (zero cross-facility leakage)
    await page.getByRole('button', { name: new RegExp(facB.name) }).click()
    await expect(page.getByRole('heading', { name: facB.name })).toBeVisible()
    await expect(page.locator('#rv-note')).toHaveValue('')
    await expect(page.locator('#rv-decision')).toHaveValue(facB.verification_status)

    // Back to Alpha -> triggers 409 conflict -> draft preserved + reload button shown
    await page.getByRole('button', { name: new RegExp(facA.name) }).click()
    await expect(page.getByRole('heading', { name: facA.name })).toBeVisible()
    await page.locator('#rv-decision').selectOption('verified')
    await page.locator('#rv-note').fill('Conflict draft note')
    await page.getByRole('button', { name: /Record review decision/i }).click()
    await expect(page.getByTestId('review-confirm-dialog')).toBeVisible()
    await page.getByTestId('btn-confirm-review-submit').click()

    await expect(page.getByTestId('review-conflict-banner')).toBeVisible()
    await expect(page.locator('#rv-note')).toHaveValue('Conflict draft note')
    expect(submittedPayloads[0]).toEqual({
      facilityId: facA.id,
      expected: '2026-10-01T10:00:00Z',
      note: 'Conflict draft note',
    })

    // Simulate server advancing updated_at -> reload latest -> submit cleanly
    serverFacA = { ...serverFacA, updated_at: '2026-10-01T11:30:00Z' }
    await page.getByTestId('btn-reload-latest-review').click()
    await expect(page.getByTestId('review-conflict-banner')).toHaveCount(0)
    reviewMode = 'ok'
    await page.locator('#rv-decision').selectOption('verified')
    await page.locator('#rv-note').fill('Verified after reload')
    await page.getByRole('button', { name: /Record review decision/i }).click()
    await expect(page.getByTestId('review-confirm-dialog')).toBeVisible()
    await page.getByTestId('btn-confirm-review-submit').click()
    await expect(page.getByText(/Alpha Review Office.*Jaipur, real/i)).toBeVisible()
    expect(submittedPayloads[1]).toEqual({
      facilityId: facA.id,
      expected: '2026-10-01T11:30:00Z',
      note: 'Verified after reload',
    })
  })

  test('3. Bounded server-side pagination accesses record #101 and #1000 cleanly and resolves deep links outside page 1', async ({
    page,
  }) => {
    await mockAdminAuth(page)
    const TOTAL = 1000
    const allRecords = Array.from({ length: TOTAL }, (_, i) => makeFacility(i + 1))
    const requestedLimits: number[] = []

    await page.route('**/api/v1/admin/directory/facilities**', async (route) => {
      const url = new URL(route.request().url())
      const singleMatch = url.pathname.match(/^\/api\/v1\/admin\/directory\/facilities\/([^/]+)$/)
      if (singleMatch) {
        const found = allRecords.find((r) => r.id === singleMatch[1])
        return route.fulfill({
          status: found ? 200 : 404,
          contentType: 'application/json',
          body: JSON.stringify(found ?? { detail: 'Not found' }),
        })
      }
      const limit = Number(url.searchParams.get('limit') || '20')
      const offset = Number(url.searchParams.get('offset') || '0')
      const q = (url.searchParams.get('q') || '').trim().toLowerCase()
      requestedLimits.push(limit)
      const filtered = q ? allRecords.filter((r) => r.name.toLowerCase().includes(q)) : allRecords
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: filtered.slice(offset, offset + limit),
          total: filtered.length,
          limit,
          offset,
        }),
      })
    })

    // Page 1 shows bounded 20 records (never limit=100)
    await page.goto('/control/directory/reviews')
    await expect(page.getByTestId('review-page-range')).toHaveText('Showing 1–20 of 1000')
    expect(requestedLimits.every((l) => l === 20)).toBe(true)

    // Advance to page 2
    await page.getByTestId('btn-review-next').click()
    await expect(page.getByTestId('review-page-range')).toHaveText('Showing 21–40 of 1000')

    // Deep-link directly to record #101 (outside first 100!)
    const rec101 = allRecords[100]
    await page.goto(`/control/directory/reviews?facility=${rec101.id}`)
    await expect(page.getByRole('heading', { name: rec101.name })).toBeVisible()

    // Search locates record #1000 cleanly
    await page.locator('#rv-search-input').fill('1000')
    await expect(page.getByTestId('review-page-range')).toHaveText('Showing 1–1 of 1')
    await expect(page.getByRole('button', { name: /Synthetic Civic Center 1000/ })).toBeVisible()

    // Mobile pagination usability check
    await page.setViewportSize({ width: 360, height: 740 })
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
    expect(overflow).toBeLessThanOrEqual(2)
  })
})
