import { expect, test, type Page } from '@playwright/test'

async function mockBaseCatalog(page: Page) {
  await page.route('**/api/v1/auth/google/config', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: false, client_id: null }),
    })
  )
  await page.route('**/api/v1/auth/csrf', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ csrf_token: 'mock-csrf-r2' }),
    })
  )
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Unauthenticated' }),
    })
  )
  await page.route('**/api/v1/locations/cities', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(['Pune']),
    })
  )
  await page.route(/\/api\/v1\/locations(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'loc-r2-pune',
          name: 'Pune Demo Civic Office',
          city: 'Pune',
          state: 'Maharashtra',
          address: '123 Shivaji Nagar, Pune',
          category: 'rto',
          status: 'active',
        },
      ]),
    })
  )
  await page.route(/\/api\/v1\/services(\?.*)?$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'svc-r2-dl',
          location_id: 'loc-r2-pune',
          name: 'Driving Licence Renewal',
          description: 'Renewal of existing permanent driving licence',
          avg_service_time_seconds: 600,
          is_active: true,
        },
      ]),
    })
  )
  await page.route('**/api/v1/queue/me/sessions**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], total: 0, limit: 20, offset: 0, has_more: false }),
    })
  )
}

test.describe('QB-013-R2 — Auth Fallback Consistency & Estimate Freshness Truthfulness', () => {
  test('1. Citizen auth modal provides working email sign-in fallback when Google is unavailable, preserves route/service, and never auto-issues a token', async ({
    page,
  }) => {
    await mockBaseCatalog(page)
    let checkInCalled = false
    await page.route('**/api/v1/queue/check-in', (route) => {
      checkInCalled = true
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
    })
    await page.route('**/api/v1/services/*/queue-status', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          service: { id: 'svc-r2-dl', location_id: 'loc-r2-pune', name: 'Driving Licence Renewal' },
          people_ahead: 3,
          active_counters: 2,
          queue_state: { waiting_count: 3, in_service_count: 1, active_counters: 2 },
          estimated_wait: {
            is_available: true,
            lower_minutes: 10,
            upper_minutes: 20,
            expected_minutes: 15,
            confidence: 'MEDIUM',
            sample_size: 12,
            freshness_seconds: 300,
            model_version: 'v1',
          },
          is_simulated: false,
        }),
      })
    )
    await page.route('**/api/v1/services/*/visit-plan', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          service_id: 'svc-r2-dl',
          service_name: 'Driving Licence Renewal',
          location_name: 'Pune Demo Civic Office',
          city: 'Pune',
          is_simulated: false,
          arrival_window: {
            is_recommended: false,
            data_freshness_seconds: 300,
            assumptions: [],
            reason: 'Low confidence.',
          },
          document_checklist: {
            service_id: 'svc-r2-dl',
            service_name: 'Driving Licence Renewal',
            has_verified_checklist: false,
            items: [],
          },
        }),
      })
    )
    await page.route('**/api/v1/auth/login', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-citizen-token-r2',
          token_type: 'bearer',
          expires_in: 900,
          user: {
            id: 'citizen-r2-id',
            email: 'citizen.r2@example.test',
            full_name: 'Priya Citizen',
            role: 'CITIZEN',
            is_active: true,
            created_at: '2026-01-01T00:00:00Z',
          },
        }),
      })
    )

    await page.goto('/simulation')
    // Provider-neutral CTA in English
    await expect(page.locator('#btn-desk-signin')).toHaveText('Sign in to continue')

    // Switch to Hindi inside Simulation and verify provider-neutral CTA
    await page.locator('#language-select').selectOption('hi')
    await expect(page.locator('#btn-desk-signin')).toHaveText('आगे बढ़ने के लिए साइन इन करें')

    // Open auth modal from Token Desk -> inline email sign-in visible in Hindi
    await page.locator('#btn-desk-signin').click()
    await expect(page.getByText('Google साइन इन उपलब्ध नहीं')).toBeVisible()
    await expect(page.locator('#form-citizen-email-login')).toBeVisible()
    await expect(page.locator('#btn-citizen-email-login')).toHaveText('ईमेल से साइन इन करें')

    // Switch back to English inside modal cleanly
    await page.locator('#language-select').selectOption('en')
    await expect(page.locator('#btn-citizen-email-login')).toHaveText('Sign in with email')

    // Sign in with email -> returns directly to /simulation, preserves service, does NOT issue token
    await page.locator('#input-citizen-login-email').fill('citizen.r2@example.test')
    await page.locator('#input-citizen-login-password').fill('SafePassword123!')
    await page.locator('#btn-citizen-email-login').click()

    await expect(page).toHaveURL(/\/simulation$/)
    await expect(page.locator('#desk-verified-identity')).toContainText('Priya Citizen')
    await expect(page.locator('#btn-join-queue')).toBeVisible()
    expect(checkInCalled).toBe(false)
  })

  test('2. Estimate presentation distinguishes fresh, historical/stale, missing freshness, simulated, and auto-expires live estimates past 1800s (EN & HI)', async ({
    page,
  }) => {
    const startMs = Date.now()
    await page.clock.install({ time: startMs })
    await mockBaseCatalog(page)

    let fakeNowMs = startMs
    const advanceClock = async (ms: number) => {
      fakeNowMs += ms
      await page.clock.runFor(ms)
    }
    let snapshotOriginMs = startMs
    let estPayload: Record<string, unknown> = {
      is_available: true,
      lower_minutes: 10,
      upper_minutes: 20,
      expected_minutes: 15,
      confidence: 'HIGH',
      sample_size: 20,
      freshness_seconds: 1795,
      model_version: 'v1',
    }
    let isSimulated = false

    await page.route('**/api/v1/services/*/queue-status', (route) => {
      const effectiveFreshness =
        typeof estPayload.freshness_seconds === 'number'
          ? estPayload.freshness_seconds + Math.max(0, Math.floor((fakeNowMs - snapshotOriginMs) / 1000))
          : estPayload.freshness_seconds
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          service: { id: 'svc-r2-dl', location_id: 'loc-r2-pune', name: 'Driving Licence Renewal' },
          people_ahead: 4,
          active_counters: 2,
          queue_state: { waiting_count: 4, in_service_count: 2, active_counters: 2 },
          estimated_wait: {
            ...estPayload,
            freshness_seconds: effectiveFreshness,
          },
          is_simulated: isSimulated,
        }),
      })
    })
    await page.route('**/api/v1/services/*/visit-plan', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          service_id: 'svc-r2-dl',
          service_name: 'Driving Licence Renewal',
          location_name: 'Pune Demo Civic Office',
          city: 'Pune',
          is_simulated: isSimulated,
          arrival_window: {
            is_recommended: true,
            confidence: 'HIGH',
            window_start_minutes: 10,
            window_end_minutes: 20,
            suggested_arrival_text: 'Within 10–20 minutes',
            data_freshness_seconds: null,
            assumptions: [],
          },
          document_checklist: {
            service_id: 'svc-r2-dl',
            service_name: 'Driving Licence Renewal',
            has_verified_checklist: false,
            items: [],
          },
        }),
      })
    )

    // 1. Fresh (1795s <= 1800s) -> shows "Estimated waiting time"
    await page.goto('/simulation')
    const waitCard = page.locator('#demo-wait-projection')
    await expect(waitCard).toContainText('Estimated waiting time')

    // Missing freshness in Smart Visit Planner suppresses arrival recommendation honestly
    await expect(page.locator('#smart-visit-planner-section')).toContainText(
      /freshness timestamp is missing/i
    )

    // 2. Advance controlled clock +20s -> 1795 + 20 = 1815s (> 1800s) transitions to Historical estimate!
    await advanceClock(20_000)
    await expect(waitCard).toContainText('Historical estimate')
    await expect(waitCard).not.toContainText('Estimate Available')

    // 3. Missing freshness timestamp on queue-status -> "Freshness unverified" (never assumed fresh)
    snapshotOriginMs = fakeNowMs
    estPayload = { ...estPayload, freshness_seconds: null }
    await page.locator('#btn-check-queue').click()
    await expect(waitCard).toContainText('Freshness unverified')
    await expect(waitCard).not.toContainText('Estimate Available')

    // 4. Stale simulated (1801s) in Hindi -> "पिछला अनुमान" & "सिमुलेटेड अनुमान"
    snapshotOriginMs = fakeNowMs
    estPayload = { ...estPayload, freshness_seconds: 1801 }
    isSimulated = true
    await page.locator('#language-select').selectOption('hi')
    await page.locator('#btn-check-queue').click()
    await expect(waitCard).toContainText('पिछला अनुमान')
    await expect(waitCard).toContainText('सिमुलेटेड अनुमान')
    await expect(waitCard).not.toContainText('अनुमान उपलब्ध')
  })
})
