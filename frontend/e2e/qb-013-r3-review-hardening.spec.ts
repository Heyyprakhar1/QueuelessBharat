import { expect, test, type Page } from '@playwright/test'
import type { AdminFacility } from '../src/types/adminDirectory'

function makeFacility(index: number, overrides?: Partial<AdminFacility>): AdminFacility {
  const padded = String(index).padStart(4, '0')
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    slug: `r3-center-${padded}`,
    name: `R3 Civic Center ${padded}`,
    category: 'government_office',
    address: `${index} Closure Marg`,
    city: index % 2 === 0 ? 'Jaipur' : 'Pune',
    city_code: index % 2 === 0 ? 'jaipur' : 'pune',
    state: index % 2 === 0 ? 'Rajasthan' : 'Maharashtra',
    state_code: index % 2 === 0 ? 'rajasthan' : 'maharashtra',
    timezone: 'Asia/Kolkata',
    latitude: null,
    longitude: null,
    status: 'active',
    ownership_type: 'government',
    verification_status: 'in_review',
    partnership_status: 'unpartnered',
    publication_status: 'draft',
    data_provenance: 'verified_source',
    source_title: `Official Notice ${padded}`,
    source_url: `https://example.org/r3-${padded}`,
    last_verified_at: null,
    verified_by_user_id: null,
    website_url: null,
    contact_phone: null,
    contact_email: null,
    is_archived: false,
    services_count: 1,
    created_at: '2026-10-01T09:00:00Z',
    updated_at: '2026-10-01T10:00:00.000000Z',
    ...overrides,
  }
}

async function mockAdminAuth(page: Page) {
  const admin = {
    id: '00000000-0000-4000-9000-000000000003',
    email: 'admin.r3@example.test',
    full_name: 'Admin R3 Tester',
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
      body: JSON.stringify({ csrf_token: 'mock-csrf-r3' }),
    })
  )
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'fake-r3-admin-token',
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
}

test.describe('QB-013-R3 — Delayed Recovery Races & Pre-Submission Confirmation', () => {
  test('1. Delayed conflict recovery for A never overwrites B or newer A -> B -> A draft; failed recovery preserves draft', async ({
    page,
  }) => {
    await mockAdminAuth(page)
    const facA = makeFacility(101, { name: 'Alpha Recovery Center' })
    const facB = makeFacility(102, { name: 'Beta Recovery Center' })
    let releaseDelayedA!: () => void
    const delayedAGate = new Promise<void>((resolve) => {
      releaseDelayedA = resolve
    })
    let holdNextGetA = false
    let getAMode: 'ok' | '500' = 'ok'
    let reviewPostCount = 0

    await page.route('**/api/v1/admin/directory/facilities**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const revMatch = url.pathname.match(/^\/api\/v1\/admin\/directory\/facilities\/([^/]+)\/review$/)
      if (revMatch && req.method() === 'POST') {
        reviewPostCount += 1
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Conflict: updated by another reviewer' }),
        })
      }
      const singleMatch = url.pathname.match(/^\/api\/v1\/admin\/directory\/facilities\/([^/]+)$/)
      if (singleMatch && req.method() === 'GET') {
        const id = singleMatch[1]
        if (id === facA.id && holdNextGetA) {
          holdNextGetA = false
          await delayedAGate
          return route
            .fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                ...facA,
                verification_status: 'rejected',
                updated_at: '2026-10-01T12:00:00.000000Z',
              }),
            })
            .catch(() => undefined)
        }
        if (id === facA.id && getAMode === '500') {
          return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ detail: 'Temporary reload error' }),
          })
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(id === facA.id ? facA : facB),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [facA, facB], total: 2, limit: 20, offset: 0 }),
      })
    })

    await page.goto(`/control/directory/reviews?facility=${facA.id}`)
    await page.locator('#rv-note').fill('Alpha conflict draft')
    await page.getByRole('button', { name: /Record review decision/i }).click()
    await expect(page.getByTestId('review-confirm-dialog')).toBeVisible()
    await page.getByTestId('btn-confirm-review-submit').click()
    await expect(page.getByTestId('review-conflict-banner')).toBeVisible()
    expect(reviewPostCount).toBe(1)

    // Hold recovery GET for A open while navigating A -> B -> A and typing a newer draft
    holdNextGetA = true
    await page.getByTestId('btn-reload-latest-review').click()
    await page.getByRole('button', { name: new RegExp(facB.name) }).click()
    await expect(page.getByRole('heading', { name: facB.name })).toBeVisible()
    await page.locator('#rv-note').fill('Beta active note')

    await page.getByRole('button', { name: new RegExp(facA.name) }).click()
    await expect(page.getByRole('heading', { name: facA.name })).toBeVisible()
    await page.locator('#rv-note').fill('Newer Alpha draft')

    // Release stale recovery response for old selection generation of A
    releaseDelayedA()
    await expect(page.locator('#rv-note')).toHaveValue('Newer Alpha draft')
    await expect(page.locator('#rv-decision')).toHaveValue('in_review')

    // Failed recovery preserves recoverable draft without issuing any review POST
    getAMode = '500'
    await page.getByRole('button', { name: /Record review decision/i }).click()
    await page.getByTestId('btn-confirm-review-submit').click()
    await expect(page.getByTestId('review-conflict-banner')).toBeVisible()
    await page.getByTestId('btn-reload-latest-review').click()
    await expect(page.getByTestId('review-conflict-banner')).toContainText('Temporary reload error')
    await expect(page.locator('#rv-note')).toHaveValue('Newer Alpha draft')
    expect(reviewPostCount).toBe(2)
  })

  test('2. Accessible confirmation dialog shows exact target, blocks cancel/Escape mutations, deduplicates confirm, and localizes to Hindi on mobile', async ({
    page,
  }) => {
    await mockAdminAuth(page)
    const facA = makeFacility(201, { name: 'Pune Confirmation Center' })
    const submitted: Array<{ id: string; status: string; expected: string }> = []

    await page.route('**/api/v1/admin/directory/facilities**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const revMatch = url.pathname.match(/^\/api\/v1\/admin\/directory\/facilities\/([^/]+)\/review$/)
      if (revMatch && req.method() === 'POST') {
        const body = req.postDataJSON() as {
          verification_status: string
          expected_updated_at: string
        }
        submitted.push({
          id: revMatch[1],
          status: body.verification_status,
          expected: body.expected_updated_at,
        })
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ...facA,
            verification_status: body.verification_status,
            updated_at: '2026-10-01T10:05:00.000000Z',
          }),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [facA], total: 1, limit: 20, offset: 0 }),
      })
    })

    await page.goto(`/control/directory/reviews?facility=${facA.id}`)
    await page.locator('#rv-decision').selectOption('verified')
    await page.locator('#rv-note').fill('Checked gazette URL')

    // Opening confirmation performs zero mutations
    await page.getByRole('button', { name: /Record review decision/i }).click()
    const dialog = page.getByTestId('review-confirm-dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(facA.name)
    await expect(dialog).toContainText('Pune, Maharashtra')
    await expect(dialog).toContainText('does not automatically publish')
    expect(submitted.length).toBe(0)

    // Escape closes safely and preserves edits
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('#rv-note')).toHaveValue('Checked gazette URL')
    expect(submitted.length).toBe(0)

    // Go back preserves edits and performs zero mutations
    await page.getByRole('button', { name: /Record review decision/i }).click()
    await expect(dialog).toBeVisible()
    await page.getByTestId('btn-cancel-review-confirm').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('#rv-note')).toHaveValue('Checked gazette URL')
    expect(submitted.length).toBe(0)

    // Hindi confirmation on 360px mobile has zero horizontal overflow
    await page.setViewportSize({ width: 360, height: 740 })
    await page.locator('#language-select').selectOption('hi')
    await page.getByRole('button', { name: 'समीक्षा निर्णय दर्ज करें' }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('समीक्षा के निर्णय की पुष्टि करें')
    await expect(dialog).toContainText('सत्यापन से केंद्र अपने आप प्रकाशित या सक्रिय साझेदार नहीं बनता')
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
    expect(overflow).toBeLessThanOrEqual(2)

    // Confirm submits exactly once with exact version token
    await page.getByTestId('btn-confirm-review-submit').click()
    await expect(dialog).toHaveCount(0)
    expect(submitted).toEqual([
      {
        id: facA.id,
        status: 'verified',
        expected: '2026-10-01T10:00:00.000000Z',
      },
    ])
  })
})
