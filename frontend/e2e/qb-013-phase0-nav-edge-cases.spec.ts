import { expect, test, type Page } from '@playwright/test'

const FAC_A_ID = 'fac-edge-a'
const FAC_B_ID = 'fac-edge-b'

const FAC_A = {
  id: FAC_A_ID,
  facility_id: FAC_A_ID,
  name: 'Alpha Civic Center',
  facility_name: 'Alpha Civic Center',
  slug: 'alpha-civic',
  city: 'Pune',
  state: 'Maharashtra',
  timezone: 'Asia/Kolkata',
  category: 'government_office',
  ownership_type: 'government',
  verification_status: 'verified',
  publication_status: 'published',
  partnership_status: 'active_partner',
  data_provenance: 'official',
  is_archived: false,
}

const FAC_B = {
  id: FAC_B_ID,
  facility_id: FAC_B_ID,
  name: 'Beta Municipal Office',
  facility_name: 'Beta Municipal Office',
  slug: 'beta-municipal',
  city: 'Jaipur',
  state: 'Rajasthan',
  timezone: 'Asia/Kolkata',
  category: 'government_office',
  ownership_type: 'government',
  verification_status: 'verified',
  publication_status: 'published',
  partnership_status: 'active_partner',
  data_provenance: 'official',
  is_archived: false,
}

async function mockAuthUser(page: Page, role: 'ADMIN' | 'OPERATOR' = 'ADMIN') {
  const user = {
    id: `user-${role.toLowerCase()}-p0`,
    email: `${role.toLowerCase()}.p0@example.org`,
    full_name: role === 'ADMIN' ? 'Admin Edge' : 'Operator Edge',
    role,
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
      body: JSON.stringify({ csrf_token: 'mock-csrf-p0' }),
    })
  )
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(user) })
  )
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'fake-p0-token',
        token_type: 'bearer',
        expires_in: 3600,
        user,
      }),
    })
  )
  await page.route('**/api/v1/auth/google/config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, client_id: null }),
    })
  )
  await page.route('**/api/v1/auth/admin/users**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  )
}

async function mockSummaryAndStaff(page: Page) {
  await page.route('**/api/v1/operations/facilities/*/summary', (route) => {
    const isB = route.request().url().includes(`/${FAC_B_ID}/`)
    const fac = isB ? FAC_B : FAC_A
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        facility: fac,
        caller_role: 'ADMIN',
        can_manage_facility: true,
        services_total: 1,
        services_available: 1,
        services_paused: 0,
        counters_total: 1,
        counters_active: 1,
        counters_staffed: 1,
        counters_paused: 0,
        counters_maintenance: 0,
        counters_inactive: 0,
        waiting_count: 0,
        called_count: 0,
        in_service_count: 0,
      }),
    })
  })
  await page.route('**/api/v1/facilities/*/memberships**', (route) => {
    const isB = route.request().url().includes(`/${FAC_B_ID}/`)
    const items = [
      {
        id: isB ? 'm-b' : 'm-a',
        location_id: isB ? FAC_B_ID : FAC_A_ID,
        user_id: isB ? 'u-b' : 'u-a',
        user_full_name: isB ? 'Beta Staff Member' : 'Alpha Staff Member',
        user_email: isB ? 'beta@example.org' : 'alpha@example.org',
        facility_role: 'FACILITY_MANAGER',
        assigned_service_id: null,
        is_active: true,
        revoked_at: null,
        created_at: '2026-01-01T00:00:00Z',
      },
    ]
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items, total: 1, limit: 100, offset: 0 }),
    })
  })
  await page.route('**/api/v1/facilities/*/counter-assignments**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], total: 0, limit: 100, offset: 0 }),
    })
  )
  await page.route('**/api/v1/operations/facilities/*/services', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  )
  await page.route('**/api/v1/operations/facilities/*/counters', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  )
}

test.describe('QB-013 Phase 0 — Navigation Edge Cases & Scope Failure Handling', () => {
  test('1. Empty, malformed, whitespace, and conflicting duplicate ?facility= fail safely in EN & HI', async ({
    page,
  }) => {
    await page.addInitScript(({ facA }) => {
      sessionStorage.setItem('qb_partner_selected_facility_id', facA)
      localStorage.setItem('queless_language', 'hi')
    }, { facA: FAC_A_ID })
    await mockAuthUser(page, 'ADMIN')
    await page.route('**/api/v1/operations/me/scope**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: 'user-admin-p0',
          global_role: 'ADMIN',
          is_admin: true,
          memberships: [],
          legacy_simulated_service: null,
          admin_facilities: [FAC_A, FAC_B],
        }),
      })
    )
    await mockSummaryAndStaff(page)

    for (const { query, expectedReason, hiSubstring } of [
      { query: '?facility=', expectedReason: 'empty', hiSubstring: 'अमान्य या रिक्त केंद्र चयन' },
      { query: '?facility', expectedReason: 'empty', hiSubstring: 'अमान्य या रिक्त केंद्र चयन' },
      { query: '?facility=%20%20', expectedReason: 'empty', hiSubstring: 'अमान्य या रिक्त केंद्र चयन' },
      {
        query: `?facility=${FAC_A_ID}&facility=${FAC_B_ID}`,
        expectedReason: 'conflict',
        hiSubstring: 'परस्पर विरोधी केंद्र चयन',
      },
    ]) {
      await page.goto(`/partner/staff${query}`)
      const banner = page.getByTestId('invalid-facility-banner')
      await expect(banner).toBeVisible()
      await expect(banner).toHaveAttribute('data-reason', expectedReason)
      await expect(banner).toContainText(hiSubstring)
      // Must NOT fall back to stored Facility A data
      await expect(page.getByText('Alpha Staff Member')).toHaveCount(0)
      await expect(page.getByText('Beta Staff Member')).toHaveCount(0)
    }

    // Duplicate identical facility param resolves cleanly (no conflict!)
    await page.goto(`/partner/staff?facility=${FAC_B_ID}&facility=${FAC_B_ID}`)
    await expect(page.getByTestId('invalid-facility-banner')).toHaveCount(0)
    await expect(page.getByText('Beta Staff Member')).toBeVisible()
  })

  test('2. Scope API failures (500, 429, 401, network) never hang indefinitely in resolving state & support recovery', async ({
    page,
  }) => {
    await mockAuthUser(page, 'ADMIN')
    await mockSummaryAndStaff(page)

    let mode: '500' | '429' | '401' | 'ok' = '500'
    let scopeCalls = 0
    await page.route('**/api/v1/operations/me/scope**', (route) => {
      scopeCalls++
      if (mode === '500') {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Scope database temporarily offline' }),
        })
      }
      if (mode === '429') {
        return route.fulfill({
          status: 429,
          headers: {
            'Retry-After': '12',
            'Access-Control-Expose-Headers': 'Retry-After',
          },
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Too many requests' }),
        })
      }
      if (mode === '401') {
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Session expired' }),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: 'user-admin-p0',
          global_role: 'ADMIN',
          is_admin: true,
          memberships: [],
          legacy_simulated_service: null,
          admin_facilities: [FAC_A, FAC_B],
        }),
      })
    })

    // 500 server failure
    await page.goto(`/partner/staff?facility=${FAC_B_ID}`)
    const errorBanner = page.getByTestId('scope-error-banner')
    await expect(errorBanner).toBeVisible()
    await expect(errorBanner).toHaveAttribute('data-error-kind', 'server')
    await expect(page.getByTestId('facility-context-resolving')).toHaveCount(0)
    await expect(page.getByTestId('btn-retry-scope')).toBeEnabled()

    // Manual retry recovers cleanly into Facility B
    mode = 'ok'
    await page.getByTestId('btn-retry-scope').click()
    await expect(page.getByText('Beta Staff Member')).toBeVisible()
    expect(scopeCalls).toBe(2)

    // 429 cooldown respects Retry-After and disables retry button (no retry storm)
    mode = '429'
    await page.goto(`/partner/staff?facility=${FAC_B_ID}`)
    await expect(errorBanner).toBeVisible()
    await expect(errorBanner).toHaveAttribute('data-error-kind', 'rate_limited')
    await expect(page.getByTestId('btn-retry-scope')).toBeDisabled()
    await expect(page.getByTestId('btn-retry-scope')).toContainText(/Retry in \d+s/)

    // 401 expired session offers sign-in action
    mode = '401'
    await page.goto(`/partner/staff?facility=${FAC_B_ID}`)
    await expect(errorBanner).toBeVisible()
    await expect(errorBanner).toHaveAttribute('data-error-kind', 'auth_expired')
    await expect(page.getByTestId('btn-scope-signin')).toBeVisible()
  })

  test('3. Restores pre-QB-012B default admin precedence when no ?facility= param exists & explicit param still wins', async ({
    page,
  }) => {
    // Seed sessionStorage with Facility A (stale stored selection)
    await page.addInitScript(({ facA }) => {
      sessionStorage.setItem('qb_partner_selected_facility_id', facA)
    }, { facA: FAC_A_ID })

    await mockAuthUser(page, 'ADMIN')
    // Populate AppStateContext preference with Facility B via catalog APIs
    await page.route('**/api/v1/cities', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(['Jaipur']),
      })
    )
    await page.route('**/api/v1/locations**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([FAC_B]),
      })
    )
    await page.route('**/api/v1/services**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'svc-edge-b',
            location_id: FAC_B_ID,
            name: 'Birth Certificate',
            service_code: 'BC',
            description: 'Mock service',
            avg_service_time_minutes: 10,
            is_active: true,
          },
        ]),
      })
    )
    await page.route('**/api/v1/operations/me/scope**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: 'user-admin-p0',
          global_role: 'ADMIN',
          is_admin: true,
          memberships: [],
          legacy_simulated_service: null,
          admin_facilities: [FAC_A, FAC_B],
        }),
      })
    )
    await page.route('**/api/v1/admin/overview**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
    )
    await mockSummaryAndStaff(page)

    // Load /control first so AppStateContext settles with Facility B before mounting /partner/staff
    const servicesLoaded = page.waitForResponse((res) =>
      res.url().includes('/api/v1/services') && res.status() === 200
    )
    await page.goto('/control')
    await servicesLoaded

    // Navigate client-side to /partner/staff without ?facility= param so AppStateContext state persists
    await page.evaluate(() => {
      window.history.pushState({}, '', '/partner/staff')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_B_ID)
    await expect(page.getByText('Beta Staff Member')).toBeVisible()

    // Explicit authorized ?facility=A overrides ALL preferences
    await page.goto(`/partner/staff?facility=${FAC_A_ID}`)
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_A_ID)
    await expect(page.getByText('Alpha Staff Member')).toBeVisible()
  })

  test('4. Deterministic slow-request race check: late Facility A response never overwrites Facility B', async ({
    page,
  }) => {
    await page.addInitScript(({ facA }) => {
      sessionStorage.setItem('qb_partner_selected_facility_id', facA)
    }, { facA: FAC_A_ID })
    await mockAuthUser(page, 'ADMIN')
    await page.route('**/api/v1/operations/me/scope**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: 'user-admin-p0',
          global_role: 'ADMIN',
          is_admin: true,
          memberships: [],
          legacy_simulated_service: null,
          admin_facilities: [FAC_A, FAC_B],
        }),
      })
    )
    await page.route('**/api/v1/operations/facilities/*/summary', (route) => {
      const isB = route.request().url().includes(`/${FAC_B_ID}/`)
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          facility: isB ? FAC_B : FAC_A,
          caller_role: 'ADMIN',
          can_manage_facility: true,
          services_total: 1,
          services_available: 1,
          services_paused: 0,
          counters_total: 1,
          counters_active: 1,
          counters_staffed: 1,
          counters_paused: 0,
          counters_maintenance: 0,
          counters_inactive: 0,
          waiting_count: 0,
          called_count: 0,
          in_service_count: 0,
        }),
      })
    })
    await page.route('**/api/v1/facilities/*/counter-assignments**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, limit: 100, offset: 0 }),
      })
    )
    await page.route('**/api/v1/operations/facilities/*/services', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )
    await page.route('**/api/v1/operations/facilities/*/counters', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    )

    let releaseFacARequest!: () => void
    const facAGate = new Promise<void>((resolve) => {
      releaseFacARequest = resolve
    })
    let facARequested = false

    await page.route('**/api/v1/facilities/*/memberships**', async (route) => {
      const isB = route.request().url().includes(`/${FAC_B_ID}/`)
      if (!isB && !facARequested) {
        facARequested = true
        await facAGate
      }
      try {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [
              {
                id: isB ? 'm-b' : 'm-a',
                location_id: isB ? FAC_B_ID : FAC_A_ID,
                user_id: isB ? 'u-b' : 'u-a',
                user_full_name: isB ? 'Beta Staff Deterministic' : 'Alpha Staff Stale',
                user_email: isB ? 'beta@example.org' : 'alpha@example.org',
                facility_role: 'FACILITY_MANAGER',
                assigned_service_id: null,
                is_active: true,
                revoked_at: null,
                created_at: '2026-01-01T00:00:00Z',
              },
            ],
            total: 1,
            limit: 100,
            offset: 0,
          }),
        })
      } catch {
        // Request may be aborted when switching facilities
      }
    })

    // Start on Facility A while its first memberships response is deterministically held open
    await page.goto(`/partner/staff?facility=${FAC_A_ID}`)
    await expect.poll(() => facARequested).toBe(true)

    // Switch to Facility B before Facility A resolves
    await page.locator('#partner-facility-select').selectOption(FAC_B_ID)
    await expect(page.getByText('Beta Staff Deterministic')).toBeVisible()

    // Now release the stale Facility A response and verify Facility B remains intact
    releaseFacARequest()
    await expect(page.getByText('Beta Staff Deterministic')).toBeVisible()
    await expect(page.getByText('Alpha Staff Stale')).toHaveCount(0)
  })

  test('5. Genuine network abort, HTTP 403, and HTTP 503 fail safely without stale data or auto-retry loops (EN & HI)', async ({
    page,
  }) => {
    await page.addInitScript(({ facA }) => {
      sessionStorage.setItem('qb_partner_selected_facility_id', facA)
      localStorage.setItem('queless_language', 'en')
    }, { facA: FAC_A_ID })
    await mockAuthUser(page, 'ADMIN')
    await mockSummaryAndStaff(page)

    let mode: 'abort' | '403' | '503' | 'ok' = 'abort'
    let scopeCalls = 0
    await page.route('**/api/v1/operations/me/scope**', (route) => {
      scopeCalls++
      if (mode === 'abort') return route.abort('failed')
      if (mode === '403') {
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Forbidden scope' }),
        })
      }
      if (mode === '503') {
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Service temporarily unavailable' }),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: 'user-admin-p0',
          global_role: 'ADMIN',
          is_admin: true,
          memberships: [],
          legacy_simulated_service: null,
          admin_facilities: [FAC_A, FAC_B],
        }),
      })
    })

    // 1. Genuine network abort WITHOUT explicit ?facility= query
    await page.goto('/partner/staff')
    const errorBanner = page.getByTestId('scope-error-banner')
    await expect(errorBanner).toBeVisible()
    await expect(errorBanner).toHaveAttribute('data-error-kind', 'network')
    await expect(page.getByText('Alpha Staff Member')).toHaveCount(0)
    await expect(page.getByText('Beta Staff Member')).toHaveCount(0)
    const callsAfterAbort = scopeCalls
    expect(callsAfterAbort).toBe(1)

    // Switch to Hindi and confirm localized recovery heading
    await page.locator('#language-select').selectOption('hi')
    await expect(errorBanner).toContainText('केंद्र जानकारी लोड नहीं हो सकी')

    // Recover cleanly without explicit ?facility= query
    mode = 'ok'
    await page.getByTestId('btn-retry-scope').click()
    await expect(page.getByText('Alpha Staff Member')).toBeVisible()
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_A_ID)
    expect(scopeCalls).toBe(callsAfterAbort + 1)

    // 2. HTTP 403 unauthorized scope (Hindi)
    mode = '403'
    scopeCalls = 0
    await page.goto(`/partner/staff?facility=${FAC_B_ID}`)
    await expect(errorBanner).toBeVisible()
    await expect(errorBanner).toHaveAttribute('data-error-kind', 'unauthorized')
    await page.locator('#language-select').selectOption('hi')
    await expect(errorBanner).toContainText('केंद्र अनुमति सत्यापित नहीं हो सकी')
    await expect(page.getByText('Alpha Staff Member')).toHaveCount(0)
    await expect(page.getByText('Beta Staff Member')).toHaveCount(0)
    expect(scopeCalls).toBe(1)

    // 3. HTTP 503 service unavailable (English) + clean recovery into Facility B
    mode = '503'
    scopeCalls = 0
    await page.goto(`/partner/staff?facility=${FAC_B_ID}`)
    await expect(errorBanner).toBeVisible()
    await expect(errorBanner).toHaveAttribute('data-error-kind', 'unavailable')
    await page.locator('#language-select').selectOption('en')
    await expect(errorBanner).toContainText('Facility service is temporarily unavailable')
    await expect(page.getByText('Alpha Staff Member')).toHaveCount(0)
    expect(scopeCalls).toBe(1)

    mode = 'ok'
    await page.getByTestId('btn-retry-scope').click()
    await expect(page.getByText('Beta Staff Member')).toBeVisible()
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_B_ID)
    expect(scopeCalls).toBe(2)
  })

  test('6. HTTP 429 cooldown completes deterministically (controlled clock), enables manual retry, and prevents auto-retry storm', async ({
    page,
  }) => {
    await page.clock.install()
    await mockAuthUser(page, 'ADMIN')
    await mockSummaryAndStaff(page)

    let mode: '429' | 'ok' = '429'
    let scopeCalls = 0
    await page.route('**/api/v1/operations/me/scope**', (route) => {
      scopeCalls++
      if (mode === '429') {
        return route.fulfill({
          status: 429,
          headers: {
            'Retry-After': '3',
            'Access-Control-Expose-Headers': 'Retry-After',
          },
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Rate limit exceeded' }),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: 'user-admin-p0',
          global_role: 'ADMIN',
          is_admin: true,
          memberships: [],
          legacy_simulated_service: null,
          admin_facilities: [FAC_A, FAC_B],
        }),
      })
    })

    await page.goto(`/partner/staff?facility=${FAC_B_ID}`)
    const errorBanner = page.getByTestId('scope-error-banner')
    const retryBtn = page.getByTestId('btn-retry-scope')
    await expect(errorBanner).toBeVisible()
    await expect(errorBanner).toHaveAttribute('data-error-kind', 'rate_limited')
    await expect(retryBtn).toBeDisabled()
    await expect(retryBtn).toContainText(/Retry in \d+s/)
    expect(scopeCalls).toBe(1)

    // Advance controlled clock past Retry-After cooldown (no real sleep, zero auto-retries)
    await page.clock.runFor(4000)
    await expect(errorBanner).toContainText('Cooldown complete. You can retry now.')
    await expect(retryBtn).toBeEnabled()
    expect(scopeCalls).toBe(1)

    // Manual retry succeeds and loads Facility B cleanly
    mode = 'ok'
    await retryBtn.click()
    await expect(page.getByText('Beta Staff Member')).toBeVisible()
    await expect(page.locator('#partner-facility-select')).toHaveValue(FAC_B_ID)
    expect(scopeCalls).toBe(2)
  })
})
